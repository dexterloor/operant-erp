<?php

declare(strict_types=1);

namespace App\Tests\Api;

use App\Modules\Purchasing\Application\PurchaseOrderWriter;
use App\Modules\Purchasing\Infrastructure\Entity\PurchaseOrder;
use App\Modules\UserManagement\Domain\DefaultRoles;
use App\Platform\Http\Idempotency\IdempotencyKeyGuard;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Test;
use Symfony\Component\Uid\Uuid;

/**
 * `UpdatePurchaseOrder`, `DeletePurchaseOrder` and the three line operations.
 *
 * ---------------------------------------------------------------------------
 * The two rules every test here is about
 * ---------------------------------------------------------------------------
 * **L-5** — *"the detail page is the editor only while `status = 'draft'`. After
 * the first transition the page is read-only except for the transition actions
 * themselves. **The state machine, not a permission, is what closes editing.**"*
 *
 * **L-8** — *"A document is deletable only while `status = 'draft'`."* And L-8
 * says why it cannot be a permission test: `purchasing_manager` holds
 * `purchase_order.delete` **and** `.approve` **and** `.cancel`, so a permission
 * test alone would let it delete a placed order. Disposing of a draft and
 * repudiating a placed commitment are different acts with different permissions,
 * and it is the **status** that decides which is available.
 */
final class PurchaseOrderWriteTest extends PurchaseOrderTestCase
{
    // -----------------------------------------------------------------------
    // `UpdatePurchaseOrder`
    // -----------------------------------------------------------------------

    /** API-21 branch 2 — 200 with the updated resource. */
    #[Test]
    public function updatingADraftReturnsTheUpdatedResource(): void
    {
        $draft = $this->seedDraft(self::TENANT_A, 'PO-000001');
        $other = $this->seedSupplier(self::TENANT_A, 'Other');

        $this->send('PATCH', '/purchase-orders/'.$draft['order'], [
            'supplier_id' => $other,
            'expected_at' => '2026-04-02T00:00:00+00:00',
        ]);

        self::assertSame(200, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertSame($other, $this->json()['supplier']['id']);
        self::assertSame('2026-04-02T00:00:00.000+00:00', $this->json()['expected_at']);
        // Untouched by an absent field.
        self::assertSame($draft['warehouse'], $this->json()['warehouse']['id']);
    }

    /**
     * The `PATCH` three-way distinction: absent leaves the field alone, an
     * explicit `null` clears it. Without the uninitialised-property trick the
     * first two collapse and every `PATCH` would clear every field it omitted.
     */
    #[Test]
    public function anExplicitNullClearsTheExpectedDateAndAnAbsentFieldDoesNot(): void
    {
        $supplier = $this->seedSupplier(self::TENANT_A, 'Acme');
        $warehouse = $this->seedWarehouse(self::TENANT_A, 'Main');
        $order = $this->seedOrder(self::TENANT_A, 'PO-000001', $supplier, $warehouse, expectedAt: '2026-03-01T00:00:00+00:00');

        $this->send('PATCH', '/purchase-orders/'.$order, ['supplier_id' => $supplier]);
        self::assertSame('2026-03-01T00:00:00.000+00:00', $this->json()['expected_at'],
            'An absent field cleared the value, so "absent" and "sent as null" are the same case.');

        $this->send('PATCH', '/purchase-orders/'.$order, ['expected_at' => null]);
        self::assertNull($this->json()['expected_at']);
    }

    /** Both parent columns are `NOT NULL`, so neither may be cleared by a `PATCH`. */
    #[Test]
    public function aNotNullParentMayNotBeCleared(): void
    {
        $draft = $this->seedDraft(self::TENANT_A, 'PO-000001');

        $this->send('PATCH', '/purchase-orders/'.$draft['order'], ['supplier_id' => null]);

        self::assertSame(422, $this->httpStatus());
        self::assertSame('not_nullable', $this->json()['errors'][0]['code']);
        self::assertSame('/supplier_id', $this->json()['errors'][0]['pointer']);
    }

    /**
     * **ST-5's oracle.** A supplier id belonging to another tenant is refused as
     * a *field* defect, not as a `not-found` on a row the caller never addressed
     * — under RLS the application cannot tell it from an id that never existed,
     * and answering 404 would say the order is gone.
     */
    #[Test]
    public function aParentIdFromAnotherTenantIsAFieldDefectAndNotANotFound(): void
    {
        $draft = $this->seedDraft(self::TENANT_A, 'PO-000001');
        $inB = $this->seedSupplier(self::TENANT_B, 'Other');

        $this->send('PATCH', '/purchase-orders/'.$draft['order'], ['supplier_id' => $inB]);

        self::assertSame(422, $this->httpStatus());
        self::assertSame('urn:erp:problem:validation-failed', $this->json()['type']);
        self::assertContains('unknown_reference', array_column($this->json()['errors'], 'code'));
    }

    /**
     * **An edit may not point a draft at an archived supplier or warehouse** —
     * five-calls follow-up review, 2026-09-13. `CreatePurchaseOrder` refuses both
     * with `unknown_reference`; `UpdatePurchaseOrder` checked the shape only and
     * left the rest to the composite foreign key, which an archived row still
     * satisfies. So a draft could be moved onto a closed site, or a supplier the
     * workspace had retired, as a 200. Approval re-checks the warehouse
     * (`API.md` §8.1 step 6); nothing re-checks the supplier.
     *
     * The rejected id is asserted to be refused *as the create refuses it* — the
     * field named, `unknown_reference` — and the order is asserted to still point
     * where it did.
     */
    #[Test]
    #[DataProvider('editableParents')]
    public function anEditMayNotPointADraftAtAnArchivedParent(string $field, string $table): void
    {
        $draft = $this->seedDraft(self::TENANT_A, 'PO-000001');
        $archived = 'warehouse' === $table
            ? $this->seedWarehouse(self::TENANT_A, 'Closed')
            : $this->seedSupplier(self::TENANT_A, 'Retired');
        $this->insertAsOwnerForTenant(self::TENANT_A, "UPDATE $table SET deleted_at = now() WHERE id = ?::uuid", [$archived]);

        $this->send('PATCH', '/purchase-orders/'.$draft['order'], [$field => $archived]);

        self::assertSame(422, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertSame('urn:erp:problem:validation-failed', $this->json()['type']);
        self::assertSame(['/'.$field => 'unknown_reference'], array_column($this->json()['errors'], 'code', 'pointer'));

        $this->send('GET', '/purchase-orders/'.$draft['order']);
        self::assertSame($draft[$table], $this->json()[$table]['id'], 'The refused edit still moved the order.');
    }

    /** @return iterable<string, array{string, string}> */
    public static function editableParents(): iterable
    {
        yield 'warehouse' => ['warehouse_id', 'warehouse'];
        yield 'supplier' => ['supplier_id', 'supplier'];
    }

    // -----------------------------------------------------------------------
    // BK-36 — a draft's supplier is fixed once it has had a line
    // -----------------------------------------------------------------------

    /**
     * **BK-36 (a): a live line → moving to another live supplier is 409, and nothing moves.** `PurchaseOrderWriter::
     * SUPPLIER_FIXED_ONCE_LINES_EXIST`'s rule and sentence, the order's supplier, expected date and lines unchanged.
     *
     * **Mutations:** the check removed → red here, (b), (h), (i); `refuseASupplierMoveOnceLinesExist()` called before
     * `refuseParentsThatAreNotLive()` → (f) red.
     */
    #[Test]
    public function aDraftWithALiveLineCannotBeMovedToAnotherSupplier(): void
    {
        $draft = $this->seedDraft(self::TENANT_A, 'PO-000001');
        $line = $this->seedLine(self::TENANT_A, $draft['order'], $draft['item']);
        $other = $this->seedSupplier(self::TENANT_A, 'Other');
        $before = $this->orderAndLines($draft['order']);

        $this->send('PATCH', '/purchase-orders/'.$draft['order'], ['supplier_id' => $other]);

        $this->assertSupplierFixed();
        self::assertSame($before, $this->orderAndLines($draft['order']), 'A refused move changed the order or its lines.');
        self::assertSame([$line], array_column($this->orderAndLines($draft['order']), 'line_id'));
    }

    /**
     * **BK-36 (b): only a deleted line → still 409.** A deleted line can be restored, so it counts.
     * **Mutation:** the live-only predicate (the deleted probe removed) → red here and in (i).
     */
    #[Test]
    public function aDraftWhoseOnlyLineWasDeletedCannotBeMovedToAnotherSupplier(): void
    {
        $draft = $this->seedDraft(self::TENANT_A, 'PO-000001');
        $line = $this->seedLine(self::TENANT_A, $draft['order'], $draft['item']);
        $this->send('DELETE', '/purchase-orders/'.$draft['order'].'/lines/'.$line);
        self::assertSame(204, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        $other = $this->seedSupplier(self::TENANT_A, 'Other');

        $this->send('PATCH', '/purchase-orders/'.$draft['order'], ['supplier_id' => $other]);

        $this->assertSupplierFixed();
        $this->assertSupplierIs($draft['order'], $draft['supplier']);
    }

    /**
     * **BK-36 (d): re-sending the order's own supplier, with lines, is still the shipped 200 no-op.**
     * **Mutation:** the "differs" comparison removed → red here.
     */
    #[Test]
    public function reSendingTheSameSupplierOnALinedDraftIsAccepted(): void
    {
        $draft = $this->seedDraft(self::TENANT_A, 'PO-000001');
        $this->seedLine(self::TENANT_A, $draft['order'], $draft['item']);

        $this->send('PATCH', '/purchase-orders/'.$draft['order'], ['supplier_id' => $draft['supplier']]);

        self::assertSame(200, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertSame($draft['supplier'], $this->json()['supplier']['id']);
    }

    /**
     * **BK-36 (e): `supplier_id` with `expected_at`, on a lined draft → 409, and the date is NOT written either.** The refusal
     * is the whole request's.
     */
    #[Test]
    public function aRefusedSupplierMoveWritesNoOtherFieldOfTheRequest(): void
    {
        $supplier = $this->seedSupplier(self::TENANT_A, 'Acme');
        $warehouse = $this->seedWarehouse(self::TENANT_A, 'Main');
        $order = $this->seedOrder(self::TENANT_A, 'PO-000001', $supplier, $warehouse, expectedAt: '2026-03-01T00:00:00+00:00');
        $this->seedLine(self::TENANT_A, $order, $this->seedItem(self::TENANT_A, 'SKU-1'));
        $other = $this->seedSupplier(self::TENANT_A, 'Other');

        $this->send('PATCH', '/purchase-orders/'.$order, [
            'supplier_id' => $other,
            'expected_at' => '2026-04-02T00:00:00+00:00',
        ]);

        $this->assertSupplierFixed();
        $this->send('GET', '/purchase-orders/'.$order);
        self::assertSame('2026-03-01T00:00:00.000+00:00', $this->json()['expected_at'], 'The refused request still wrote expected_at.');
        self::assertSame($supplier, $this->json()['supplier']['id']);
    }

    /**
     * **BK-36 (f): an archived target, on a lined draft → 422 `unknown_reference`, not 409.** The liveness read comes first:
     * the caller is told the id names no live supplier, which is the more basic defect.
     * **Mutation:** the BK-36 check moved before the liveness read → red here (409).
     */
    #[Test]
    public function anArchivedTargetSupplierIsAFieldDefectBeforeTheLineRule(): void
    {
        $draft = $this->seedDraft(self::TENANT_A, 'PO-000001');
        $this->seedLine(self::TENANT_A, $draft['order'], $draft['item']);
        $archived = $this->seedSupplier(self::TENANT_A, 'Retired');
        $this->insertAsOwnerForTenant(self::TENANT_A, 'UPDATE supplier SET deleted_at = now() WHERE id = ?::uuid', [$archived]);

        $this->send('PATCH', '/purchase-orders/'.$draft['order'], ['supplier_id' => $archived]);

        self::assertSame(422, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertSame(['/supplier_id' => 'unknown_reference'], array_column($this->json()['errors'], 'code', 'pointer'));
        $this->assertSupplierIs($draft['order'], $draft['supplier']);
    }

    /**
     * **BK-36 (g), RED M-1: the order's own supplier id in upper case, on a lined draft → 200.** `refuseMalformedOrderFields()`
     * accepts an upper-case uuid and the stored id is lower-case, so the "differs" comparison must normalise.
     * **Mutation:** a raw string comparison → red here (409).
     */
    #[Test]
    public function theSameSupplierInUpperCaseIsNotAMove(): void
    {
        $draft = $this->seedDraft(self::TENANT_A, 'PO-000001');
        $this->seedLine(self::TENANT_A, $draft['order'], $draft['item']);

        $this->send('PATCH', '/purchase-orders/'.$draft['order'], ['supplier_id' => strtoupper($draft['supplier'])]);

        self::assertSame(200, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertSame($draft['supplier'], $this->json()['supplier']['id']);
    }

    /**
     * A key shaped like a path into the lines is an undeclared field. It must not reach the line beside it, whose quantity it names:
     * the line would then be saved with a number its own field never held. See `ItemWriteTest::aKeyShapedLikeAPathIsAnUndeclaredField`.
     */
    #[Test]
    public function aKeyShapedLikeAPathDoesNotReachALine(): void
    {
        $supplier = $this->seedSupplier(self::TENANT_A, 'Acme');
        $warehouse = $this->seedWarehouse(self::TENANT_A, 'Main');
        $item = $this->seedItem(self::TENANT_A, 'SKU-1');
        $this->seedSupplierProduct(self::TENANT_A, $supplier, $item);

        foreach (['lines[0]' => 'x', 'lines[0][quantity]' => '99'] as $key => $value) {
            $this->send('POST', '/purchase-orders', [
                'supplier_id' => $supplier,
                'warehouse_id' => $warehouse,
                'lines' => [['inventory_item_id' => $item, 'quantity' => '2', 'unit_cost' => '3.0000']],
                $key => $value,
            ], [IdempotencyKeyGuard::HEADER => Uuid::v4()->toRfc4122()]);

            self::assertSame(422, $this->httpStatus(), $key.': '.$this->responseContent());
            self::assertSame([['/'.$key, 'undeclared_field']], array_map(static fn (array $error): array => [$error['pointer'], $error['code']], $this->json()['errors']));
        }
        self::assertSame(0, $this->countAsOwnerForTenant(self::TENANT_A, 'SELECT count(*) FROM purchase_order'));
    }

    /**
     * **BK-36 (h), RED L-2: a draft whose lines arrived through `CreatePurchaseOrder`'s nested `lines[]` (the other insert
     * path, `insertLineInside()` with an index) → a move is 409.**
     */
    #[Test]
    public function aDraftCreatedWithNestedLinesCannotBeMovedToAnotherSupplier(): void
    {
        $supplier = $this->seedSupplier(self::TENANT_A, 'Acme');
        $warehouse = $this->seedWarehouse(self::TENANT_A, 'Main');
        $item = $this->seedItem(self::TENANT_A, 'SKU-1');
        $this->seedSupplierProduct(self::TENANT_A, $supplier, $item);

        $this->send('POST', '/purchase-orders', [
            'supplier_id' => $supplier,
            'warehouse_id' => $warehouse,
            'lines' => [['inventory_item_id' => $item, 'quantity' => '2', 'unit_cost' => '3.0000']],
        ], [IdempotencyKeyGuard::HEADER => Uuid::v4()->toRfc4122()]);
        self::assertSame(201, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        $order = $this->json()['id'];
        $other = $this->seedSupplier(self::TENANT_A, 'Other');

        $this->send('PATCH', '/purchase-orders/'.$order, ['supplier_id' => $other]);

        $this->assertSupplierFixed();
        $this->assertSupplierIs($order, $supplier);
    }

    /**
     * **BK-36 (i), RED L-1 / build item 0: delete → move → restore cannot carry a line to another supplier.** Under a
     * live-only rule the move was 200 and the restored line then sat on an order of a supplier that was never asked whether
     * it lists the item — measured red under a live-only predicate before the deleted probe was added (progress note).
     * Now the move is refused, the line restores, and the supplier is the one the line was added under.
     * **Mutation:** the live-only predicate → red here.
     */
    #[Test]
    public function aDeleteMoveRestoreCannotCarryALineToAnotherSupplier(): void
    {
        $draft = $this->seedDraft(self::TENANT_A, 'PO-000001');
        $line = $this->seedLine(self::TENANT_A, $draft['order'], $draft['item']);
        $other = $this->seedSupplier(self::TENANT_A, 'Other');

        $this->send('DELETE', '/purchase-orders/'.$draft['order'].'/lines/'.$line);
        self::assertSame(204, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());

        $this->send('PATCH', '/purchase-orders/'.$draft['order'], ['supplier_id' => $other]);
        $this->assertSupplierFixed();

        $this->send('POST', '/purchase-orders/'.$draft['order'].'/lines/'.$line.'/restoration');
        self::assertSame(200, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());

        $this->assertSupplierIs($draft['order'], $draft['supplier']);
        $this->send('GET', '/purchase-orders/'.$draft['order'].'/lines');
        self::assertSame([$line], array_column($this->json()['items'], 'id'));
    }

    /**
     * **BK-36 (j): a line-less draft may still be moved, and to a supplier with another currency it keeps its own — pinned as
     * accepted, `RESIDUAL_GAPS.md` G-108** (Low; the purchasing twin of G-107; `docs/design/bk7-bk36/confirms.md` P-2/P-3).
     * `update()` never writes `currency_code` (`ORDER_COLUMNS`), so the order stays in EUR after moving to a GBP supplier, and
     * nothing says they differ. When G-108's closing work lands (refuse a currency-changing move, or warn as S-4a does), this
     * test is the one that must change, deliberately.
     *
     * **Mutation, run:** `currency_code` written from the target supplier in `update()` (an `UPDATE purchase_order SET
     * currency_code = (SELECT currency_code FROM supplier …)` planted after the write) → red here (GBP).
     */
    #[Test]
    public function aLinelessDraftMovedToASupplierWithAnotherCurrencyKeepsItsCurrency(): void
    {
        $draft = $this->seedDraft(self::TENANT_A, 'PO-000001');
        $other = $this->seedSupplier(self::TENANT_A, 'Pound Supplier');
        $this->insertAsOwnerForTenant(self::TENANT_A, "UPDATE supplier SET currency_code = 'GBP' WHERE id = ?::uuid", [$other]);
        self::assertSame([['currency_code' => 'EUR']], $this->fetchAsOwnerForTenant(self::TENANT_A,
            'SELECT currency_code FROM purchase_order WHERE id = ?::uuid', [$draft['order']]), 'Premise: the draft is in EUR.');

        $this->send('PATCH', '/purchase-orders/'.$draft['order'], ['supplier_id' => $other]);

        self::assertSame(200, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertSame($other, $this->json()['supplier']['id']);
        self::assertSame('EUR', $this->json()['currency_code'], 'G-108: the moved draft no longer keeps its own currency.');
        self::assertSame([['currency_code' => 'EUR']], $this->fetchAsOwnerForTenant(self::TENANT_A,
            'SELECT currency_code FROM purchase_order WHERE id = ?::uuid', [$draft['order']]));
    }

    private function assertSupplierFixed(): void
    {
        self::assertSame(409, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertSame('urn:erp:problem:business-rule-violated', $this->json()['type']);
        self::assertSame(PurchaseOrderWriter::SUPPLIER_FIXED_RULE, $this->json()['rule']);
        self::assertSame('purchase_order.supplier_is_fixed_once_lines_exist', $this->json()['rule']);
        self::assertSame(PurchaseOrderWriter::SUPPLIER_FIXED_ONCE_LINES_EXIST, $this->json()['detail']);
        // The sentence UX confirmed, byte for byte, so the constant cannot drift from it unseen (as Approve's is pinned,
        // `PurchaseOrderApprovalTest`).
        self::assertSame('Lines have been added to this order, so its supplier can\'t be changed. To order from another '
            .'supplier, this draft can be deleted and a new one created.', $this->json()['detail']);
    }

    private function assertSupplierIs(string $order, string $supplier): void
    {
        self::assertSame([['supplier_id' => $supplier]], $this->fetchAsOwnerForTenant(self::TENANT_A,
            'SELECT supplier_id FROM purchase_order WHERE id = ?::uuid', [$order]), 'The order moved to another supplier.');
    }

    /** @return list<array<string, mixed>> */
    private function orderAndLines(string $order): array
    {
        return $this->fetchAsOwnerForTenant(self::TENANT_A, <<<'SQL'
            SELECT po.supplier_id, po.expected_at, po.total_amount, po.updated_at,
                   pol.id AS line_id, pol.inventory_item_id, pol.quantity_ordered, pol.unit_cost, pol.deleted_at
              FROM purchase_order po LEFT JOIN purchase_order_line pol ON pol.purchase_order_id = po.id
             WHERE po.id = ?::uuid ORDER BY pol.line_number
            SQL, [$order]);
    }

    /**
     * **L-5.** *"From here the document is read-only except for its
     * transitions."*
     *
     * *Mutation, run:* `refuseUnlessDraft()`'s body replaced by `return;`. Red
     * here, in `aPlacedOrderCannotBeDeleted` and in all three line tests — five
     * checks on one rule, which is what the rule being in one place buys.
     */
    #[Test]
    public function aPlacedOrderCannotBeEdited(): void
    {
        $supplier = $this->seedSupplier(self::TENANT_A, 'Acme');
        $warehouse = $this->seedWarehouse(self::TENANT_A, 'Main');
        $order = $this->seedOrder(self::TENANT_A, 'PO-000001', $supplier, $warehouse, status: PurchaseOrder::STATUS_ORDERED);

        $this->send('PATCH', '/purchase-orders/'.$order, ['expected_at' => '2026-04-02T00:00:00+00:00']);

        self::assertSame(409, $this->httpStatus());
        self::assertSame('urn:erp:problem:business-rule-violated', $this->json()['type']);
        self::assertSame('purchase_order.is_editable_only_while_draft', $this->json()['rule']);
        self::assertSame('This purchase order has been approved, so only its expected delivery can be changed.', $this->json()['detail']);
    }

    /** ST-9 / §5.2a — an archived row renders read-only, and the refusal is the business-rule branch. */
    #[Test]
    public function anArchivedOrderCannotBeEdited(): void
    {
        $supplier = $this->seedSupplier(self::TENANT_A, 'Acme');
        $warehouse = $this->seedWarehouse(self::TENANT_A, 'Main');
        $order = $this->seedOrder(self::TENANT_A, 'PO-000001', $supplier, $warehouse, archived: true);

        $this->send('PATCH', '/purchase-orders/'.$order, ['expected_at' => '2026-04-02T00:00:00+00:00']);

        self::assertSame(409, $this->httpStatus());
        self::assertSame('purchase_order.is_archived', $this->json()['rule']);
        self::assertSame('This purchase order is archived, so it can\'t be changed.', $this->json()['detail']);
    }

    /** API-9 / B-3 — an undeclared field is refused, and `status` is the tempting one. */
    #[Test]
    public function anUndeclaredFieldIsRefused(): void
    {
        $draft = $this->seedDraft(self::TENANT_A, 'PO-000001');

        foreach ([['status' => 'ordered'], ['id' => Uuid::v4()->toRfc4122()], ['currency_code' => 'USD']] as $body) {
            $this->send('PATCH', '/purchase-orders/'.$draft['order'], $body);

            self::assertSame(422, $this->httpStatus(), json_encode($body).' was accepted.');
            self::assertSame('urn:erp:problem:validation-failed', $this->json()['type']);
        }

        // And nothing moved.
        $this->send('GET', '/purchase-orders/'.$draft['order']);
        self::assertSame(PurchaseOrder::STATUS_DRAFT, $this->json()['status']);
    }

    // -----------------------------------------------------------------------
    // `DeletePurchaseOrder`
    // -----------------------------------------------------------------------

    /**
     * API-12 / API-21 branch 3 — 204, no body, and `deleted_at` set. And the
     * database's `purchase_order_cascade_deletion` trigger takes the lines with
     * it: *"an aggregate whose root is deleted and whose lines are not is the
     * defect this column exists to close"*.
     */
    #[Test]
    public function deletingADraftArchivesItAndItsLines(): void
    {
        $draft = $this->seedDraft(self::TENANT_A, 'PO-000001');
        $this->seedLine(self::TENANT_A, $draft['order'], $draft['item']);

        $this->send('DELETE', '/purchase-orders/'.$draft['order']);

        self::assertSame(204, $this->httpStatus());
        self::assertSame('', (string) $this->client()->getResponse()->getContent());

        // §5.2a: the row is still readable by direct hit, with its archive stamp.
        $this->send('GET', '/purchase-orders/'.$draft['order']);
        self::assertSame(200, $this->httpStatus());
        self::assertNotNull($this->json()['archived_at']);

        $this->send('GET', '/purchase-orders/'.$draft['order'].'/lines?archived=true');
        self::assertCount(1, $this->json()['items'], 'The cascade trigger did not take the line with the order.');
    }

    /**
     * **L-8, and it is the rule that keeps `.delete` and `.cancel` disjoint.**
     *
     * The acting principal holds every declared code — including
     * `purchase_order.delete` — so a 409 here is the *status* refusing and not
     * the permission set.
     */
    #[Test]
    public function aPlacedOrderCannotBeDeleted(): void
    {
        $supplier = $this->seedSupplier(self::TENANT_A, 'Acme');
        $warehouse = $this->seedWarehouse(self::TENANT_A, 'Main');
        $order = $this->seedOrder(self::TENANT_A, 'PO-000001', $supplier, $warehouse, status: PurchaseOrder::STATUS_ORDERED);

        $this->send('DELETE', '/purchase-orders/'.$order);

        self::assertSame(409, $this->httpStatus());
        self::assertSame('purchase_order.is_editable_only_while_draft', $this->json()['rule']);

        // And the row is untouched: a placed order leaves through the Cancelled
        // segment, which is `CancelPurchaseOrder`'s and does not exist yet.
        $this->send('GET', '/purchase-orders/'.$order);
        self::assertNull($this->json()['archived_at']);
    }

    /**
     * The refusal is true of the status the order is in (BK-34), and only an order that can still be cancelled is told so.
     * Until then every status read "has been placed", which is false of a draft that was cancelled.
     *
     * *Mutation, run:* BK-50 M-19 (`docs/session13/bk50-build-progress.md`).
     */
    #[Test]
    public function aDeleteRefusalNamesWhyTheOrderCannotBeDeleted(): void
    {
        $supplier = $this->seedSupplier(self::TENANT_A, 'Acme');
        $warehouse = $this->seedWarehouse(self::TENANT_A, 'Main');
        $orders = [];
        foreach ([
            PurchaseOrder::STATUS_ORDERED => 'This purchase order has been approved, so it can\'t be deleted. It can still be cancelled.',
            PurchaseOrder::STATUS_PARTIALLY_RECEIVED => 'This purchase order has been partly received, so it can\'t be deleted. It can still be cancelled.',
            PurchaseOrder::STATUS_RECEIVED => 'This purchase order has been received in full, so it can\'t be deleted.',
            PurchaseOrder::STATUS_CANCELLED => 'This purchase order has been cancelled, so it can\'t be deleted.',
        ] as $status => $sentence) {
            $orders[$this->seedOrder(self::TENANT_A, 'PO-00000'.(\count($orders) + 1), $supplier, $warehouse, status: $status)] = [$status, $sentence];
        }

        foreach ($orders as $order => [$status, $sentence]) {
            $this->send('DELETE', '/purchase-orders/'.$order);

            self::assertSame(409, $this->httpStatus(), $status.': '.(string) $this->client()->getResponse()->getContent());
            self::assertSame('purchase_order.is_editable_only_while_draft', $this->json()['rule']);
            self::assertSame($sentence, $this->json()['detail'], $status.': the refusal is not this status\'s sentence.');
        }
        self::assertSame(0, $this->countAsOwnerForTenant(self::TENANT_A, 'SELECT count(*) FROM purchase_order WHERE deleted_at IS NOT NULL'),
            'A refused delete archived an order anyway.');
    }

    /** Deleting twice is refused: the second call is told the first committed. */
    #[Test]
    public function deletingAnArchivedOrderIsRefused(): void
    {
        $draft = $this->seedDraft(self::TENANT_A, 'PO-000001');

        $this->send('DELETE', '/purchase-orders/'.$draft['order']);
        self::assertSame(204, $this->httpStatus());

        $this->send('DELETE', '/purchase-orders/'.$draft['order']);
        self::assertSame(409, $this->httpStatus());
        self::assertSame('purchase_order.is_archived', $this->json()['rule']);
        self::assertSame('This purchase order is already archived.', $this->json()['detail']);
    }

    // -----------------------------------------------------------------------
    // `CreatePurchaseOrderLine`
    // -----------------------------------------------------------------------

    /**
     * **API-21 branch 4 — 201, with a `Location` naming the row-level URI §4.2
     * declares for the created row, and the created resource as the body.**
     *
     * *Mutation, run:* the `CreatedRowLocation::OPERATION_URI_TEMPLATE` extra
     * property removed from the operation. The header reverts to API Platform's
     * own derivation, `/api/v1/purchase_order_lines/<uuid>` — a path that answers
     * 404 — and this is red. It is the defect that motivated the listener, and
     * measured before it existed.
     */
    #[Test]
    public function creatingALineAnswers201WithALocationNamingIt(): void
    {
        $draft = $this->seedDraft(self::TENANT_A, 'PO-000001');
        $this->seedSupplierProduct(self::TENANT_A, $draft['supplier'], $draft['item'], 9);

        $this->send('POST', '/purchase-orders/'.$draft['order'].'/lines', [
            'inventory_item_id' => $draft['item'],
            'quantity' => '3.500000',
            'unit_cost' => '4.5000',
        ], [IdempotencyKeyGuard::HEADER => Uuid::v4()->toRfc4122()]);

        self::assertSame(201, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());

        $body = $this->json();
        self::assertSame('3.500000', $body['quantity']);
        self::assertSame('4.5000', $body['unit_cost']);
        self::assertSame($draft['item'], $body['inventory_item']['id']);
        self::assertSame('0.000000', $body['quantity_received']);
        self::assertSame('3.500000', $body['quantity_outstanding']);

        self::assertSame(
            self::BASE.'/purchase-orders/'.$draft['order'].'/lines/'.$body['id'],
            $this->client()->getResponse()->headers->get('Location'),
        );
    }

    /**
     * **F-2 step 3 — the lead time is snapshotted onto the line from the
     * supplier's catalogue, not referenced.** `lead_time_days` is `NOT NULL`,
     * §4.2 accepts no field for it, and `supplier_product` is deletion class
     * `hard` *"precisely so current terms can change without rewriting a placed
     * order"*.
     *
     * Read back from the table because the column is not a field of the read
     * shape — §4.4.3's derivation does not produce it — so the response cannot
     * be the evidence.
     */
    #[Test]
    public function theLineSnapshotsTheSuppliersLeadTime(): void
    {
        $draft = $this->seedDraft(self::TENANT_A, 'PO-000001');
        $this->seedSupplierProduct(self::TENANT_A, $draft['supplier'], $draft['item'], 21);

        $this->send('POST', '/purchase-orders/'.$draft['order'].'/lines', [
            'inventory_item_id' => $draft['item'],
            'quantity' => '1',
            'unit_cost' => '1',
        ], [IdempotencyKeyGuard::HEADER => Uuid::v4()->toRfc4122()]);
        self::assertSame(201, $this->httpStatus());

        $rows = $this->fetchAsOwnerForTenant(self::TENANT_A,
            'SELECT lead_time_days, line_number FROM purchase_order_line WHERE id = ?::uuid', [$this->json()['id']]);

        self::assertSame(21, (int) $rows[0]['lead_time_days']);
        self::assertSame(1, (int) $rows[0]['line_number'], 'The first line on an order is line 1.');
    }

    /**
     * An item the order's supplier does not list has **no lead time to
     * snapshot**, and there is no field for the caller to supply one. It is a
     * rule about this order and this item — the supplier comes from the order,
     * not from the request — so E-2's second case rather than a field defect.
     */
    #[Test]
    public function anItemTheSupplierDoesNotListIsRefused(): void
    {
        $draft = $this->seedDraft(self::TENANT_A, 'PO-000001');

        $this->send('POST', '/purchase-orders/'.$draft['order'].'/lines', [
            'inventory_item_id' => $draft['item'],
            'quantity' => '1',
            'unit_cost' => '1',
        ], [IdempotencyKeyGuard::HEADER => Uuid::v4()->toRfc4122()]);

        self::assertSame(409, $this->httpStatus());
        self::assertSame('purchase_order_line.supplier_lists_the_item', $this->json()['rule']);
    }

    /** `line_number` is minted server-side and is the next free number on this order. */
    #[Test]
    public function lineNumbersAreMintedInSequence(): void
    {
        $draft = $this->seedDraft(self::TENANT_A, 'PO-000001');
        $this->seedSupplierProduct(self::TENANT_A, $draft['supplier'], $draft['item']);

        $ids = [];
        foreach (range(1, 3) as $ignored) {
            $this->send('POST', '/purchase-orders/'.$draft['order'].'/lines', [
                'inventory_item_id' => $draft['item'],
                'quantity' => '1',
                'unit_cost' => '1',
            ], [IdempotencyKeyGuard::HEADER => Uuid::v4()->toRfc4122()]);
            self::assertSame(201, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
            $ids[] = $this->json()['id'];
        }

        $rows = $this->fetchAsOwnerForTenant(self::TENANT_A,
            'SELECT line_number FROM purchase_order_line ORDER BY line_number');

        self::assertSame([1, 2, 3], array_map(intval(...), array_column($rows, 'line_number')));
        self::assertCount(3, array_unique($ids));
    }

    /**
     * `purchase_order_line_qty_sane` is `quantity_ordered > 0`. Refused here with
     * the field named rather than at the database, because a `CHECK` violation is
     * a 500 with no pointer and §5.2 wants the field.
     */
    #[Test]
    public function aNonPositiveOrMalformedQuantityIsRefusedWithTheFieldNamed(): void
    {
        $draft = $this->seedDraft(self::TENANT_A, 'PO-000001');
        $this->seedSupplierProduct(self::TENANT_A, $draft['supplier'], $draft['item']);

        foreach (['0', '0.000000', '-1', 'x', '1.1234567'] as $quantity) {
            $this->send('POST', '/purchase-orders/'.$draft['order'].'/lines', [
                'inventory_item_id' => $draft['item'],
                'quantity' => $quantity,
                'unit_cost' => '1',
            ], [IdempotencyKeyGuard::HEADER => Uuid::v4()->toRfc4122()]);

            self::assertSame(422, $this->httpStatus(), 'quantity='.$quantity.' was accepted.');
            self::assertSame('/quantity', $this->json()['errors'][0]['pointer']);
        }
    }

    /** An item id from another tenant is a field defect under ST-5, exactly as a supplier id is. */
    #[Test]
    public function anItemFromAnotherTenantIsAFieldDefect(): void
    {
        $draft = $this->seedDraft(self::TENANT_A, 'PO-000001');
        $itemInB = $this->seedItem(self::TENANT_B, 'SKU-B');

        $this->send('POST', '/purchase-orders/'.$draft['order'].'/lines', [
            'inventory_item_id' => $itemInB,
            'quantity' => '1',
            'unit_cost' => '1',
        ], [IdempotencyKeyGuard::HEADER => Uuid::v4()->toRfc4122()]);

        self::assertSame(422, $this->httpStatus());
        self::assertSame('/inventory_item_id', $this->json()['errors'][0]['pointer']);
        self::assertSame('unknown_reference', $this->json()['errors'][0]['code']);
        self::assertSame('This item is archived or isn\'t in this workspace, so it can\'t go on a purchase order.', $this->json()['errors'][0]['message']);
    }

    /** L-5 again, on the child: a placed order takes no new lines. */
    #[Test]
    public function aPlacedOrderTakesNoNewLine(): void
    {
        $draft = $this->seedDraft(self::TENANT_A, 'PO-000001');
        $this->seedSupplierProduct(self::TENANT_A, $draft['supplier'], $draft['item']);
        $this->insertAsOwnerForTenant(self::TENANT_A,
            "UPDATE purchase_order SET status = 'ordered', ordered_at = now() WHERE id = ?::uuid", [$draft['order']]);

        $this->send('POST', '/purchase-orders/'.$draft['order'].'/lines', [
            'inventory_item_id' => $draft['item'],
            'quantity' => '1',
            'unit_cost' => '1',
        ], [IdempotencyKeyGuard::HEADER => Uuid::v4()->toRfc4122()]);

        self::assertSame(409, $this->httpStatus());
        self::assertSame('purchase_order.is_editable_only_while_draft', $this->json()['rule']);
    }

    /**
     * **A purchase order line has no expected date (owner ruling Q2,
     * 2026-09-15), so `expected_at` on a line is refused as undeclared.**
     *
     * §4.2 no longer declares it on this operation. A client sending it is told,
     * loudly, rather than having the value silently discarded; the order's own
     * `expected_at` is the one date.
     */
    #[Test]
    public function aLineExpectedDateIsRefusedBecauseThereIsNowhereToPutIt(): void
    {
        $draft = $this->seedDraft(self::TENANT_A, 'PO-000001');
        $this->seedSupplierProduct(self::TENANT_A, $draft['supplier'], $draft['item']);

        $this->send('POST', '/purchase-orders/'.$draft['order'].'/lines', [
            'inventory_item_id' => $draft['item'],
            'quantity' => '1',
            'unit_cost' => '1',
            'expected_at' => '2026-04-02T00:00:00+00:00',
        ], [IdempotencyKeyGuard::HEADER => Uuid::v4()->toRfc4122()]);

        self::assertSame(422, $this->httpStatus(),
            'expected_at was accepted on a line. §4.2 does not declare it (owner ruling Q2, 2026-09-15), so accepting it '
            .'means discarding it -- and a field a client believes it set is worse than one it was refused.');
        self::assertSame('urn:erp:problem:validation-failed', $this->json()['type']);
    }

    // -----------------------------------------------------------------------
    // `UpdatePurchaseOrderLine` and `DeletePurchaseOrderLine`
    // -----------------------------------------------------------------------

    #[Test]
    public function updatingALineReturnsTheUpdatedResource(): void
    {
        $draft = $this->seedDraft(self::TENANT_A, 'PO-000001');
        $line = $this->seedLine(self::TENANT_A, $draft['order'], $draft['item']);

        $this->send('PATCH', '/purchase-orders/'.$draft['order'].'/lines/'.$line, ['quantity' => '7.000000']);

        self::assertSame(200, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertSame('7.000000', $this->json()['quantity']);
        self::assertSame('2.5000', $this->json()['unit_cost'], 'An absent field was changed.');
    }

    /**
     * **Every line write body serves the item's unit** (BK-33; PC-9's eighth exception: the `CreatePurchaseOrderLine`,
     * `UpdatePurchaseOrderLine` and `RestorePurchaseOrderLine` responses under `purchase_order.edit`, PC-17). The item is set
     * to `BOX` before its catalogue entry exists (after that `UpdateItem` refuses, BK-24), never the fixture's `EA`. Acts as
     * the default `buyer`, so the audience is a real role, not every declared code.
     */
    #[Test]
    public function theLineWriteBodiesServeTheItemsUnit(): void
    {
        $draft = $this->seedDraft(self::TENANT_A, 'PO-000001');
        $this->insertAsOwnerForTenant(self::TENANT_A, 'UPDATE inventory_item SET unit_of_measure_code = ? WHERE id = ?::uuid', ['BOX', $draft['item']]);
        $this->seedSupplierProduct(self::TENANT_A, $draft['supplier'], $draft['item']);
        $this->actAs(self::TENANT_A, DefaultRoles::codesFor(DefaultRoles::BUYER));

        $this->send('POST', '/purchase-orders/'.$draft['order'].'/lines', [
            'inventory_item_id' => $draft['item'],
            'quantity' => '3',
            'unit_cost' => '4.5000',
        ], [IdempotencyKeyGuard::HEADER => Uuid::v4()->toRfc4122()]);
        self::assertSame(201, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertSame('BOX', $this->json()['unit_of_measure_code'], 'CreatePurchaseOrderLine');
        $line = (string) $this->json()['id'];

        $this->send('PATCH', '/purchase-orders/'.$draft['order'].'/lines/'.$line, ['quantity' => '7.000000']);
        self::assertSame(200, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertSame(['7.000000', 'BOX'], [$this->json()['quantity'], $this->json()['unit_of_measure_code']], 'UpdatePurchaseOrderLine');

        $this->send('DELETE', '/purchase-orders/'.$draft['order'].'/lines/'.$line);
        self::assertSame(204, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        $this->send('POST', '/purchase-orders/'.$draft['order'].'/lines/'.$line.'/restoration');
        self::assertSame(200, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertSame('BOX', $this->json()['unit_of_measure_code'], 'RestorePurchaseOrderLine');
    }

    /**
     * §5.3 clause 2 applies to the **pair**: a `lineId` naming a line of a
     * different order is `not-found`, not an edit of somebody else's line.
     *
     * ---------------------------------------------------------------------
     * ⚠ Two sites carry this predicate and they MASK EACH OTHER. Measured.
     * ---------------------------------------------------------------------
     * `PurchaseOrderReader::getLine()` (behind `PurchaseOrderLineProvider`) and
     * `PurchaseOrderWriter::readLineInside()` both address the row by the pair,
     * and the second runs whatever the first did. **Mutating either one alone
     * left this test green** — measured, not assumed — and only the pair mutated
     * together is red.
     *
     * The third assertion is what makes the **provider's** half falsifiable on
     * its own. A `PATCH` resolves its row *before* the body is deserialized, so
     * a wrong-order `lineId` carrying an undeclared field must answer **404 and
     * not 422**: the provider decided before the deserializer ever saw the body.
     * That is `ItemResource`'s stated reason for wiring a provider onto a
     * `PATCH` at all — *"a `PATCH` at an id no row answers is `not-found`
     * before the body is even parsed"* — and with the provider's predicate
     * dropped it becomes a 422.
     *
     * **The writer's half stays unfalsifiable alone and that is stated rather
     * than claimed as covered.** There is no operation that reaches the writer
     * without passing the provider, so its predicate is defence against a future
     * change to the provider and nothing observable turns on it today.
     */
    #[Test]
    public function aLineOfAnotherOrderIsNotFoundAtThisOrdersAddress(): void
    {
        $first = $this->seedDraft(self::TENANT_A, 'PO-000001');
        $second = $this->seedDraft(self::TENANT_A, 'PO-000002');
        $lineOfSecond = $this->seedLine(self::TENANT_A, $second['order'], $second['item']);

        $this->send('PATCH', '/purchase-orders/'.$first['order'].'/lines/'.$lineOfSecond, ['quantity' => '7']);
        self::assertSame(404, $this->httpStatus());

        $this->send('DELETE', '/purchase-orders/'.$first['order'].'/lines/'.$lineOfSecond);
        self::assertSame(404, $this->httpStatus());

        // The row is resolved before the body is parsed, so this is 404 and not
        // the 422 an undeclared field would otherwise earn.
        $this->send('PATCH', '/purchase-orders/'.$first['order'].'/lines/'.$lineOfSecond, ['bogus' => 1]);
        self::assertSame(404, $this->httpStatus(),
            'The undeclared field was refused before the row was resolved, so the line was found at an '
            .'address that does not name it.');

        // And it is untouched at its own address.
        $this->send('GET', '/purchase-orders/'.$second['order'].'/lines');
        self::assertSame('10.000000', $this->json()['items'][0]['quantity']);
    }

    /** API-21 branch 3 — 204, no body, and the line leaves the live sub-list. */
    #[Test]
    public function deletingALineArchivesIt(): void
    {
        $draft = $this->seedDraft(self::TENANT_A, 'PO-000001');
        $line = $this->seedLine(self::TENANT_A, $draft['order'], $draft['item']);

        $this->send('DELETE', '/purchase-orders/'.$draft['order'].'/lines/'.$line);

        self::assertSame(204, $this->httpStatus());
        self::assertSame('', (string) $this->client()->getResponse()->getContent());

        $this->send('GET', '/purchase-orders/'.$draft['order'].'/lines');
        self::assertSame([], $this->json()['items']);

        $this->send('GET', '/purchase-orders/'.$draft['order'].'/lines?archived=true');
        self::assertSame([$line], array_column($this->json()['items'], 'id'));
    }

    /**
     * *"A discarded line number can be reused; a live one cannot be taken
     * twice"* — `purchase_order_line_unique` is partial on `deleted_at IS NULL`,
     * and the server's `MAX(line_number) + 1` is over the same live set.
     */
    #[Test]
    public function anArchivedLineNumberIsReused(): void
    {
        $draft = $this->seedDraft(self::TENANT_A, 'PO-000001');
        $this->seedSupplierProduct(self::TENANT_A, $draft['supplier'], $draft['item']);
        $line = $this->seedLine(self::TENANT_A, $draft['order'], $draft['item']);

        $this->send('DELETE', '/purchase-orders/'.$draft['order'].'/lines/'.$line);
        self::assertSame(204, $this->httpStatus());

        $this->send('POST', '/purchase-orders/'.$draft['order'].'/lines', [
            'inventory_item_id' => $draft['item'],
            'quantity' => '1',
            'unit_cost' => '1',
        ], [IdempotencyKeyGuard::HEADER => Uuid::v4()->toRfc4122()]);
        self::assertSame(201, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());

        $rows = $this->fetchAsOwnerForTenant(self::TENANT_A,
            'SELECT line_number FROM purchase_order_line WHERE deleted_at IS NULL');
        self::assertSame([1], array_map(intval(...), array_column($rows, 'line_number')));
    }

    /** L-5 on the two line writes as well. */
    #[Test]
    public function aPlacedOrdersLinesAreReadOnly(): void
    {
        $draft = $this->seedDraft(self::TENANT_A, 'PO-000001');
        $line = $this->seedLine(self::TENANT_A, $draft['order'], $draft['item']);
        $this->insertAsOwnerForTenant(self::TENANT_A,
            "UPDATE purchase_order SET status = 'ordered', ordered_at = now() WHERE id = ?::uuid", [$draft['order']]);

        $this->send('PATCH', '/purchase-orders/'.$draft['order'].'/lines/'.$line, ['quantity' => '7']);
        self::assertSame(409, $this->httpStatus());
        self::assertSame('purchase_order.is_editable_only_while_draft', $this->json()['rule']);

        $this->send('DELETE', '/purchase-orders/'.$draft['order'].'/lines/'.$line);
        self::assertSame(409, $this->httpStatus());
        self::assertSame('purchase_order.is_editable_only_while_draft', $this->json()['rule']);
    }

    /**
     * **An individually deleted line is read-only, and the refusal no longer says it "is restored with the order"**
     * (`owed-ux-c5.md` FINAL (a3)): it never is — the cascade's restore skips an individually deleted line (V2-R-12b, Q3),
     * true since `RestorePurchaseOrder` shipped (order restores C3) as before it; the line has its own restore
     * (`RestorePurchaseOrderLine`). Whether the literal should now point at Restore is `UX`'s L-6 answer — not changed here. The PATCH reaches `lineArchived()`; a repeat DELETE is told the line is
     * already archived (`lineAlreadyArchived()`, s34 RED N-1), so the loop is two literal checks.
     * **Mutation:** put the old sentence back in either method; red here on that method's `detail` literal.
     */
    #[Test]
    public function aDeletedLineIsReadOnlyAndNoRestoreIsPromised(): void
    {
        $draft = $this->seedDraft(self::TENANT_A, 'PO-000001');
        $line = $this->seedLine(self::TENANT_A, $draft['order'], $draft['item']);
        $this->send('DELETE', '/purchase-orders/'.$draft['order'].'/lines/'.$line);
        self::assertSame(204, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());

        foreach ([
            ['PATCH', ['quantity' => '7'], 'This line is archived, so it can\'t be changed.'],
            ['DELETE', null, 'This line is already archived.'],
        ] as [$method, $body, $detail]) {
            $this->send($method, '/purchase-orders/'.$draft['order'].'/lines/'.$line, $body);
            self::assertSame(409, $this->httpStatus(), $method.': '.(string) $this->client()->getResponse()->getContent());
            self::assertSame('purchase_order_line.is_archived', $this->json()['rule']);
            self::assertSame($detail, $this->json()['detail'], $method.' on a deleted line.');
        }
    }

    // -----------------------------------------------------------------------
    // `total_amount`
    // -----------------------------------------------------------------------

    /**
     * ⚠ **`total_amount` is recomputed on every line write, and no document says
     * who maintains it.** §4.4.3 declares it a field of the read shape and the
     * column defaults to `0`, so left alone it would report zero on an order with
     * lines — a number the screen would show and the database would not have
     * earned. **This is a decision taken in `PurchaseOrderWriter` and reported as
     * one, not a derivation.**
     */
    #[Test]
    public function theOrderTotalFollowsItsLiveLines(): void
    {
        $draft = $this->seedDraft(self::TENANT_A, 'PO-000001');
        $this->seedSupplierProduct(self::TENANT_A, $draft['supplier'], $draft['item']);

        $this->send('GET', '/purchase-orders/'.$draft['order']);
        self::assertSame('0.0000', $this->json()['total_amount']);

        $this->send('POST', '/purchase-orders/'.$draft['order'].'/lines', [
            'inventory_item_id' => $draft['item'], 'quantity' => '3', 'unit_cost' => '4.5000',
        ], [IdempotencyKeyGuard::HEADER => Uuid::v4()->toRfc4122()]);
        $line = $this->json()['id'];

        $this->send('GET', '/purchase-orders/'.$draft['order']);
        self::assertSame('13.5000', $this->json()['total_amount']);

        $this->send('PATCH', '/purchase-orders/'.$draft['order'].'/lines/'.$line, ['quantity' => '4']);
        $this->send('GET', '/purchase-orders/'.$draft['order']);
        self::assertSame('18.0000', $this->json()['total_amount']);

        $this->send('DELETE', '/purchase-orders/'.$draft['order'].'/lines/'.$line);
        $this->send('GET', '/purchase-orders/'.$draft['order']);
        self::assertSame('0.0000', $this->json()['total_amount'],
            'An archived line still counts toward the order total.');
    }
}
