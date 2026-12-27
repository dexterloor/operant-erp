<?php

declare(strict_types=1);

namespace App\Tests\Api;

use App\Modules\Purchasing\Application\PurchaseOrderViews;
use App\Modules\Purchasing\Infrastructure\Entity\PurchaseOrder;
use App\Modules\Sales\Application\InvoiceViews;
use App\Modules\Sales\Application\SalesOrderViews;
use App\Modules\Sales\Infrastructure\Entity\Invoice;
use App\Modules\Sales\Infrastructure\Entity\SalesOrder;
use App\Tests\Support\GeneratedSpec;
use App\Tests\Support\StatusMachines;
use PHPUnit\Framework\Attributes\Test;

/**
 * **BK-51, BK-37 and BK-55 — a sales order's, a purchase order's, a pick list's and an invoice's `status` are served as
 * enums** (`docs/design/owed-to-backend.md` BK-51, BK-37 and BK-55; design `docs/session13/s86-bk51-bk37-design.md` "Revision 1 —
 * FINAL" as amended by `s86-bk51-bk37-final-red.md`). `ItemUnitSchemaTest` is the shape this follows.
 *
 * Held here:
 *  - `SalesOrder.status`, `PurchaseOrder.status` and `Invoice.status` serve the entity's whole vocabulary, in declaration order, and that
 *    vocabulary is the live `*_status_values` CHECK — compared against reflection and the server, never only against the
 *    constant the attribute is generated from (first RED M-1: that comparison moves both sides at once);
 *  - `SalesOrderViews::STATUSES` / `PurchaseOrderViews::STATUSES` / `InvoiceViews::STATUSES` are those same lists, and each
 *    `SEGMENTS` partitions its list (an invoice's by status and credit condition), so a new status cannot be served in
 *    the enum and missing from every segment;
 *  - `PickList.status` serves exactly the statuses `GetPickList` answers 200 for, measured end to end over every status
 *    the live CHECK admits — and that set is "every status except `draft`" (final RED M-1: the read and the served enum
 *    come from one constant, so only this independent truth can see a change to its content);
 *  - `Invoice.status` serves exactly the statuses `GetInvoice` answers with, measured over every stored status the live
 *    CHECK admits: `overdue` is among them because an `issued` invoice past its due date reads it;
 *  - every `status` property in the regenerated spec is a pinned site of a pinned kind, two-way: a future plain-string
 *    `status` is red until somebody decides it, and so is a pinned enum whose attribute was removed (first RED M-2).
 */
final class OrderStatusSchemaTest extends PurchaseOrderTestCase
{
    use CreditFixtures;

    /**
     * Every `properties.status` under `components.schemas`, by path, with the kind it must be served as. The one
     * plain-string entry is a decided exception, not an oversight: `RoleGrantProposal` is not filed, and is another
     * module's (UserManagement); its list filter already serves `RoleGrantProposalCollectionProvider::STATUSES`, so a
     * later BK can type it in one line.
     * `Problem.status` is the HTTP integer, not a status vocabulary.
     */
    private const SITES = [
        'SalesOrder' => [['SalesOrder'], 'enum'],
        'PurchaseOrder' => [['PurchaseOrder'], 'enum'],
        'PickList' => [['PickList'], 'enum'],
        'PickQueueEntryCollection.items[]' => [['PickQueueEntryCollection', 'properties', 'items', 'items'], 'enum'],
        'Problem' => [['Problem'], 'integer'],
        'Invoice' => [['Invoice'], 'enum'],
        'RoleGrantProposal' => [['RoleGrantProposal'], 'plain'],
        'Assistant.parts[].purchases_on_the_way[]' => [self::ASK_PURCHASES, 'enum'],
        'Assistant.parts[].sales_to_ship[]' => [self::ASK_SALES, 'enum'],
    ];

    private const ASK_PURCHASES = ['Assistant', 'properties', 'parts', 'items', 'properties', 'purchases_on_the_way', 'items'];

    private const ASK_SALES = ['Assistant', 'properties', 'parts', 'items', 'properties', 'sales_to_ship', 'items'];

    /**
     * schema name => [entity, Views::STATUSES, table, CHECK name, a status the CHECK must admit, how many it admits at
     * least] — the last two are the controls that the CHECK was really read.
     */
    private const DOCUMENTS = [
        'SalesOrder' => [SalesOrder::class, SalesOrderViews::STATUSES, 'sales_order', 'sales_order_status_values', 'cancelled', 5],
        'PurchaseOrder' => [PurchaseOrder::class, PurchaseOrderViews::STATUSES, 'purchase_order', 'purchase_order_status_values', 'cancelled', 5],
        'Invoice' => [Invoice::class, InvoiceViews::STATUSES, 'invoice', 'invoice_status_values', 'void', 4],
    ];

    /** Any instant: `sales_order` carries no CHECK tying `ordered_at` to status, so every status accepts one. */
    private const ORDERED_AT = '2026-09-20T10:00:00Z';

    /**
     * Ask answers with orders' statuses, and its module may not name Purchasing or Sales, so it holds a copy of each list. For sales
     * it is only the open ones, because no other order has something left to ship.
     */
    #[Test]
    public function asksCopiesOfTheStatusesAreTheOrdersOwn(): void
    {
        foreach ([[self::ASK_PURCHASES, PurchaseOrderViews::STATUSES], [self::ASK_SALES, SalesOrderViews::SEGMENTS['open']]] as [$path, $statuses]) {
            $node = $this->spec()['components']['schemas'];
            foreach ($path as $key) {
                $node = $node[$key] ?? null;
                self::assertIsArray($node, 'Ask\'s orders are not served: '.$key.' is missing.');
            }
            self::assertSame($statuses, $node['properties']['status']['enum'] ?? null);
        }
    }

    /**
     * T-1. The served enum is the entity's vocabulary in declaration order and the live CHECK as a set — the truth, not
     * the constant the attribute is generated from (which is asserted only secondarily).
     */
    #[Test]
    public function theServedStatusIsTheEntitysVocabularyAndTheCheck(): void
    {
        $schemas = $this->spec()['components']['schemas'];

        foreach (self::DOCUMENTS as $name => [$entity, $statuses, $table, $constraint]) {
            self::assertArrayHasKey($name, $schemas, $name.' is not served.');
            $status = $schemas[$name]['properties']['status'] ?? null;
            self::assertIsArray($status, $name.'.status is not served.');
            self::assertSame('string', $status['type'] ?? null, $name.'.status is not served as a plain (non-null) string.');
            self::assertArrayNotHasKey('anyOf', $status, $name.'.status admits a second branch (null?).');
            self::assertArrayNotHasKey('oneOf', $status, $name.'.status admits a second branch (null?).');
            self::assertFalse($status['nullable'] ?? false, $name.'.status is marked nullable.');
            self::assertArrayNotHasKey('default', $status, $name.'.status serves a default; a response status has none.');

            $enum = $status['enum'] ?? null;
            self::assertIsArray($enum, $name.'.status serves no enum (BK-51, BK-55): the ApiProperty attribute is missing.');
            self::assertSame(StatusMachines::statusesOf($entity), $enum,
                $name.'.status does not serve '.$entity.'\'s STATUS_* constants, in declaration order.');

            $served = $enum;
            sort($served);
            self::assertSame($this->checkValues($table, $constraint), $served,
                $name.'.status does not serve the live '.$constraint.' CHECK, as a set.');

            self::assertSame($statuses, $enum, $name.'.status is not served from its Views::STATUSES constant.');
        }
    }

    /**
     * T-2. Each `Views::STATUSES` is its entity's `STATUS_*` constants in order, and the live CHECK as a set, with no
     * repeats. The CHECK is read off the server (`pg_constraint` is readable by any role; read as the owner).
     */
    #[Test]
    public function eachStatusListIsItsEntitysConstantsAndTheLiveCheck(): void
    {
        foreach (self::DOCUMENTS as $name => [$entity, $statuses, $table, $constraint, $known, $atLeast]) {
            $live = $this->checkValues($table, $constraint);
            self::assertNotSame([], $live, 'Control: '.$constraint.' read back no values, so the comparison below would be vacuous.');
            self::assertContains($known, $live, 'Control: '.$constraint.' does not admit '.$known.'; the read is not the real CHECK.');
            self::assertGreaterThanOrEqual($atLeast, \count($live), 'Control: '.$constraint.' read back fewer than '.$atLeast.' statuses.');

            self::assertSame(StatusMachines::statusesOf($entity), $statuses,
                $name.'Views::STATUSES is not '.$entity.'\'s STATUS_* constants, in declaration order.');

            $sorted = $statuses;
            sort($sorted);
            self::assertSame($live, $sorted,
                $name.'Views::STATUSES is not the live '.$constraint.' CHECK, as a set. A status added to the CHECK, the entity or '
                .'the list needs all three, and a segment, in one commit.');
            self::assertSame(\count($statuses), \count(array_unique($statuses)), $name.'Views::STATUSES repeats a status.');
        }
    }

    /** T-3. Each order's `SEGMENTS` partitions its `STATUSES`: every status in exactly one segment, no other value. */
    #[Test]
    public function theSegmentsPartitionTheStatuses(): void
    {
        foreach ([
            'SalesOrderViews' => [SalesOrderViews::SEGMENTS, SalesOrderViews::STATUSES],
            'PurchaseOrderViews' => [PurchaseOrderViews::SEGMENTS, PurchaseOrderViews::STATUSES],
        ] as $views => [$segments, $statuses]) {
            $flat = array_merge(...array_values($segments));
            $counts = array_count_values($flat);
            foreach ($statuses as $status) {
                self::assertSame(1, $counts[$status] ?? 0,
                    $views.'::SEGMENTS does not hold '.$status.' in exactly one segment: a served status must be reachable '
                    .'through exactly one segment of the list filter.');
            }

            $union = array_values(array_unique($flat));
            sort($union);
            $expected = $statuses;
            sort($expected);
            self::assertSame($expected, $union, $views.'::SEGMENTS is not a partition of '.$views.'::STATUSES, as a set.');
        }
    }

    /**
     * T-3b. The invoice segments partition `InvoiceViews::STATUSES` too, one level down: a status is either in one segment
     * with no credit condition, or in exactly two, one for each side of "credited in full" (TB-4). So no served status is
     * missing from the list filter, and none is held twice on the same side.
     */
    #[Test]
    public function theInvoiceSegmentsPartitionTheStatuses(): void
    {
        $conditions = [];
        foreach (InvoiceViews::SEGMENTS as $segment) {
            foreach ($segment['statuses'] as $status) {
                $conditions[$status][] = $segment['credit'];
            }
        }

        $held = array_keys($conditions);
        sort($held);
        $statuses = InvoiceViews::STATUSES;
        sort($statuses);
        self::assertSame($statuses, $held, 'InvoiceViews::SEGMENTS does not hold exactly InvoiceViews::STATUSES, as a set.');

        foreach ($conditions as $status => $credits) {
            sort($credits);
            self::assertContains($credits, [[null], [InvoiceViews::CREDIT_IN_FULL, InvoiceViews::CREDIT_NOT_IN_FULL]],
                'InvoiceViews::SEGMENTS holds '.$status.' neither once without a credit condition nor once on each side of it: '
                .json_encode($credits, \JSON_THROW_ON_ERROR));
        }
    }

    /**
     * T-4. `PickList.status` serves exactly the statuses `GetPickList` answers 200 for, measured over every status the
     * live `sales_order_status_values` CHECK admits, each seeded with an `ordered_at` (so only the status decides) — and
     * that set is every status except `draft` (final RED M-1: the independent truth; the read and the served enum share
     * `SalesOrderViews::PICK_LIST_RELEASED`, so equality between them alone cannot see a change to that constant).
     *
     * Owner seeding is sound here: the domain over-approximates what the shipped operations can produce (RED V-6).
     */
    #[Test]
    public function thePickListServesExactlyTheStatusesItsReadReturns(): void
    {
        // Read the spec first: the requests below go through the kernel's client.
        $enum = $this->spec()['components']['schemas']['PickList']['properties']['status']['enum'] ?? null;
        $domain = $this->checkValues('sales_order', 'sales_order_status_values');
        self::assertGreaterThanOrEqual(5, \count($domain), 'Control: the status domain read off the server is too small to be the real one.');

        $orders = [];
        foreach ($domain as $status) {
            $orders[$status] = $this->seedSalesOrder(self::TENANT_A, self::freshNumber('SO'), status: $status, orderedAt: self::ORDERED_AT);
        }
        $cancelledWhileDraft = $this->seedSalesOrder(self::TENANT_A, self::freshNumber('SO'), status: SalesOrder::STATUS_CANCELLED);

        $this->actAs(self::TENANT_A, ['fulfilment.view']);

        $readable = [];
        foreach ($orders as $status => $id) {
            $this->send('GET', '/sales-orders/'.$id.'/pick-list');
            $code = $this->httpStatus();
            self::assertContains($code, [200, 404], 'GetPickList answered '.$code.' for a '.$status.' order: '.$this->responseContent());
            if (200 === $code) {
                self::assertSame($status, $this->json()['status'] ?? null, 'GetPickList served a status other than the seeded '.$status.'.');
                $readable[] = $status;
            }
        }

        $this->send('GET', '/sales-orders/'.$cancelledWhileDraft.'/pick-list');
        self::assertSame(404, $this->httpStatus(), 'GetPickList answered for an order cancelled while still a draft (no ordered_at).');

        self::assertNotSame([], $readable, 'Anti-vacuity: GetPickList answered 200 for no status at all.');
        self::assertNotSame(\count($domain), \count($readable), 'Anti-vacuity: GetPickList answered 200 for every status, draft included.');

        // The decision, independent of every constant: every status the database admits except `draft`.
        self::assertNotContains(SalesOrder::STATUS_DRAFT, $readable, 'GetPickList answered 200 for a draft order.');
        $expected = array_values(array_diff($domain, [SalesOrder::STATUS_DRAFT]));
        sort($expected);
        sort($readable);
        self::assertSame($expected, $readable,
            'GetPickList must serve every sales_order status except draft (cancelled only once confirmed). '
            .'If a status was added to the CHECK, decide whether the warehouse sees it, in the read and the served enum together.');

        // The end-to-end binding: what the read returns is what the spec says it can return.
        self::assertIsArray($enum, 'PickList.status serves no enum (BK-37): the ApiProperty attribute is missing.');
        sort($enum);
        self::assertSame($readable, $enum, 'PickList.status\'s served enum is not the set of statuses GetPickList answers 200 for.');

        $constant = SalesOrderViews::PICK_LIST_STATUSES;
        sort($constant);
        self::assertSame($readable, $constant, 'SalesOrderViews::PICK_LIST_STATUSES is not the set of statuses GetPickList answers 200 for.');
    }

    /**
     * T-4b. `Invoice.status` serves exactly the statuses `GetInvoice` answers with (BK-55). Every stored status the live
     * CHECK admits, not yet due, reads as itself; an `issued` invoice past its due date reads `overdue`; and one credited
     * in full reads `issued` again. The union of those answers is the served enum, so `overdue` is in it because callers
     * receive it, not because the CHECK lists it.
     *
     * Rows are seeded as the owner: nothing in `src/` stores `overdue` (G-18), and the read must still be total over it.
     */
    #[Test]
    public function theInvoiceServesExactlyTheStatusesItsReadReturns(): void
    {
        // Read the spec first: the requests below go through the kernel's client.
        $enum = $this->spec()['components']['schemas']['Invoice']['properties']['status']['enum'] ?? null;
        $domain = $this->checkValues('invoice', 'invoice_status_values');
        self::assertGreaterThanOrEqual(4, \count($domain), 'Control: the status domain read off the server is too small to be the real one.');

        $order = $this->seedSalesOrder(self::TENANT_A, self::freshNumber('SO'), status: SalesOrder::STATUS_CONFIRMED, orderedAt: self::ORDERED_AT);
        $issuedOn = new \DateTimeImmutable('-10 days')->format('Y-m-d');
        $dueLater = new \DateTimeImmutable('+30 days')->format('Y-m-d');
        $dueBefore = new \DateTimeImmutable('-5 days')->format('Y-m-d');

        $expected = [];
        foreach ($domain as $status) {
            $expected[$this->seedInvoiceRow($this->seedBareFulfilment($order), self::freshNumber('INV'), $status, '10.0000', $issuedOn, $dueLater)] = $status;
        }
        $expected[$this->seedInvoiceRow($this->seedBareFulfilment($order), self::freshNumber('INV'), Invoice::STATUS_ISSUED, '10.0000', $issuedOn, $dueBefore)] = Invoice::STATUS_OVERDUE;
        $credited = $this->seedInvoiceRow($this->seedBareFulfilment($order), self::freshNumber('INV'), Invoice::STATUS_ISSUED, '10.0000', $issuedOn, $dueBefore);
        $this->seedCreditNote($credited, '10.0000');
        $expected[$credited] = Invoice::STATUS_ISSUED;

        $this->actAs(self::TENANT_A, ['invoice.view']);

        $served = [];
        foreach ($expected as $id => $status) {
            $this->send('GET', '/invoices/'.$id);
            self::assertSame(200, $this->httpStatus(), $this->responseContent());
            $served[$id] = $this->json()['status'] ?? null;
        }
        self::assertSame($expected, $served, 'GetInvoice did not answer with the status each seeded invoice must read.');

        self::assertIsArray($enum, 'Invoice.status serves no enum (BK-55): the ApiProperty attribute is missing.');
        $answers = array_values(array_unique($served));
        sort($answers);
        sort($enum);
        self::assertSame($answers, $enum, 'Invoice.status\'s served enum is not the set of statuses GetInvoice answers with.');
    }

    /**
     * T-5. Every `properties.status` in the regenerated spec is a pinned site of its pinned kind, two-way (first RED M-2:
     * removing an attribute leaves the property present as a plain string, so presence alone proves nothing). The walk
     * is `ItemUnitSchemaTest`'s: generic, over `components.schemas` AND `paths`, never following a `$ref`.
     */
    #[Test]
    public function everyServedStatusIsAPinnedSiteOfItsKind(): void
    {
        $spec = $this->spec();
        $found = self::sites($spec);

        $pinned = [];
        foreach (self::SITES as [$path, $kind]) {
            $pinned[json_encode($path, \JSON_THROW_ON_ERROR)] = $kind;
        }
        $served = [];
        foreach ($found['components'] as [$path, $kind]) {
            $served[json_encode($path, \JSON_THROW_ON_ERROR)] = $kind;
        }
        ksort($pinned);
        ksort($served);
        self::assertSame($pinned, $served,
            'The status properties under components.schemas, with their kinds, are not OrderStatusSchemaTest::SITES. A new '
            .'status property must be decided (an enum, or a named plain-string exception with its reason) and pinned in the '
            .'same commit; an enum site that went back to a plain string has lost its ApiProperty attribute.');
        self::assertSame([], $found['paths'], 'An inline schema under paths serves a status property; it is not a pinned site.');
        self::assertSame(\count(self::SITES), \count($found['components']) + \count($found['paths']),
            'Anti-vacuity: the walk did not record exactly the pinned number of sites.');

        // Positive control (components): a planted site beyond the pins is reported.
        $planted = $spec;
        self::assertArrayHasKey('Warehouse', $planted['components']['schemas'], 'Control: Warehouse is not served, so the plant below would prove nothing.');
        $planted['components']['schemas']['Warehouse']['properties']['status'] = ['type' => 'string'];
        self::assertContains([['Warehouse'], 'plain'], self::sites($planted)['components'],
            'Control: a status planted on Warehouse was not reported; the walk is blind to components.schemas.');

        // Positive control (paths): a planted inline response schema is reported, so the empty `paths` set above can fail.
        $planted = $spec;
        self::assertArrayHasKey('200', $planted['paths']['/api/v1/warehouses']['get']['responses'] ?? [],
            'Control: GET /api/v1/warehouses has no 200, so the plant below would prove nothing.');
        $planted['paths']['/api/v1/warehouses']['get']['responses']['200']['content']['application/json']['schema'] =
            ['type' => 'object', 'properties' => ['status' => ['type' => 'string']]];
        // PHP holds the response code key `200` as an int, so the recorded path does too.
        self::assertContains([['/api/v1/warehouses', 'get', 'responses', 200, 'content', 'application/json', 'schema'], 'plain'],
            self::sites($planted)['paths'],
            'Control: a status planted on an inline response schema under paths was not reported; the walk is blind to paths.');
    }

    /**
     * @param array<string, mixed> $spec
     *
     * @return array{components: list<array{0: list<int|string>, 1: string}>, paths: list<array{0: list<int|string>, 1: string}>}
     */
    private static function sites(array $spec): array
    {
        $components = [];
        self::walk($spec['components']['schemas'] ?? [], [], $components);
        $paths = [];
        self::walk($spec['paths'] ?? [], [], $paths);

        return ['components' => $components, 'paths' => $paths];
    }

    /**
     * @param list<int|string>                            $path
     * @param list<array{0: list<int|string>, 1: string}> $found
     */
    private static function walk(mixed $node, array $path, array &$found): void
    {
        if (!\is_array($node)) {
            return;
        }
        if (\is_array($node['properties'] ?? null) && \array_key_exists('status', $node['properties'])) {
            $found[] = [$path, self::kindOf($node['properties']['status'])];
        }
        foreach ($node as $key => $child) {
            if (\is_array($child)) {
                self::walk($child, [...$path, $key], $found);
            }
        }
    }

    /** `enum` = a string with a non-empty enum; `plain` = a string with no enum; `integer`; anything else is named. */
    private static function kindOf(mixed $schema): string
    {
        if (!\is_array($schema)) {
            return 'other: '.get_debug_type($schema);
        }
        $type = $schema['type'] ?? null;
        if ('integer' === $type) {
            return 'integer';
        }
        if ('string' === $type && !\array_key_exists('enum', $schema)) {
            return 'plain';
        }
        if ('string' === $type && \is_array($schema['enum']) && [] !== $schema['enum']) {
            return 'enum';
        }

        return 'other: '.json_encode($schema, \JSON_THROW_ON_ERROR);
    }

    /**
     * The values a `*_status_values` CHECK admits, read off the server, unique and sorted.
     *
     * @return list<string>
     */
    private function checkValues(string $table, string $constraint): array
    {
        $definition = (string) $this->owner()->fetchOne(
            'SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = ?::regclass AND conname = ?',
            [$table, $constraint],
        );
        self::assertNotSame('', $definition, $constraint.' is not on '.$table.', so this test has no domain.');

        preg_match_all("/'([a-z_]+)'/", $definition, $matches);
        $values = array_values(array_unique($matches[1]));
        sort($values);

        return $values;
    }

    /** @return array<string, mixed> */
    private function spec(): array
    {
        static $memo = null;

        return $memo ??= GeneratedSpec::regenerate(self::$kernel ?? throw new \LogicException('The kernel is booted in setUp().'));
    }
}
