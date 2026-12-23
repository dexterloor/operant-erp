<?php

declare(strict_types=1);

namespace App\Tests\Api;

use App\Modules\Purchasing\Infrastructure\Entity\PurchaseOrder;
use App\SharedKernel\ValueObject\AuditEvent;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Test;
use Symfony\Component\Uid\Uuid;

/**
 * **BK-40: an approver who sends `expected_version` approves the order they read, or nothing.**
 *
 * That the number moves on every change is {@see PurchaseOrderVersionTest}'s; the change that commits while the approval
 * waits for the order's lock is {@see PurchaseOrderRowLockTest}'s.
 */
final class PurchaseOrderApprovalVersionTest extends PurchaseOrderTestCase
{
    /** Spelled here on its own, so a reworded constant is not compared with itself. */
    private const REFUSAL = 'This purchase order has changed since you last checked it, so it hasn\'t been approved. Check it again before you approve it.';

    /**
     * T-5 (a): one request turns 10 × 3.0000 into 5 × 6.0000. The order row does not change at all, so only the line's
     * trigger can move the number.
     */
    #[Test]
    public function aLineChangedToTheSameTotalRefusesTheApproval(): void
    {
        [$order, $line] = $this->draftOfThirty();
        $read = $this->readOrder($order);

        $this->send('PATCH', '/purchase-orders/'.$order.'/lines/'.$line, ['quantity' => '5', 'unit_cost' => '6.0000']);
        self::assertSame(200, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());

        $this->assertTheOldVersionIsRefused($order, $read);
    }

    /** T-5 (b): a line is deleted and another added, two requests that end at the same total. */
    #[Test]
    public function aLineReplacedAtTheSameTotalRefusesTheApproval(): void
    {
        [$order, $line, $supplier] = $this->draftOfThirty();
        $item = $this->seedItem(self::TENANT_A, 'SKU-SWAP');
        $this->seedSupplierProduct(self::TENANT_A, $supplier, $item);
        $read = $this->readOrder($order);

        $this->send('DELETE', '/purchase-orders/'.$order.'/lines/'.$line);
        self::assertSame(204, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        $this->send('POST', '/purchase-orders/'.$order.'/lines', [
            'inventory_item_id' => $item, 'quantity' => '10', 'unit_cost' => '3.0000',
        ], ['Idempotency-Key' => Uuid::v4()->toRfc4122()]);
        self::assertSame(201, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());

        $this->assertTheOldVersionIsRefused($order, $read);
    }

    /** T-6, then T-8: a repeat of the same approval hears that it already happened, not that the order changed. */
    #[Test]
    public function theVersionTheApproverReadIsAcceptedOnceAndARepeatHearsItIsApproved(): void
    {
        [$order] = $this->draftOfThirty();
        $version = $this->readOrder($order)['version'];

        $this->approve($order, ['expected_version' => $version]);
        self::assertSame(200, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertSame(PurchaseOrder::STATUS_ORDERED, $this->json()['status']);
        self::assertGreaterThan($version, $this->json()['version'], 'The approval is itself a change, and its answer must carry the number it left.');

        $this->approve($order, ['expected_version' => $version]);
        self::assertSame(409, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertSame('purchase_order.status_transition_is_legal', $this->json()['rule']);
        self::assertSame('This purchase order has already been approved.', $this->json()['detail']);
    }

    /** T-7: the field is optional, and leaving it out checks nothing. */
    #[Test]
    public function withoutAVersionAChangedOrderIsStillApproved(): void
    {
        [$order] = $this->draftOfThirty();
        $read = $this->readOrder($order);
        $this->changeTheOrder($order);
        self::assertGreaterThan($read['version'], $this->readOrder($order)['version'], 'The premise: the order changed after it was read.');

        $this->approve($order, []);

        self::assertSame(200, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
    }

    /** T-9, first half: who may approve is settled before what they read. */
    #[Test]
    public function theCreatorWithAnOldVersionIsRefusedAsTheCreator(): void
    {
        [$order] = $this->draftOfThirty($this->actorId);
        $version = $this->readOrder($order)['version'];
        $this->changeTheOrder($order);

        $this->approve($order, ['expected_version' => $version]);

        self::assertSame(409, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertSame('purchase_order.approver_is_not_the_creator', $this->json()['rule']);
    }

    /** T-9, second half: an order that changed is reported as changed, whatever else would refuse it. */
    #[Test]
    #[DataProvider('laterRefusals')]
    public function anOldVersionIsRefusedBeforeEveryLaterPrecondition(string $statement, string $of): void
    {
        [$order, $line, $supplier, $warehouse] = $this->draftOfThirty();
        $version = $this->readOrder($order)['version'];
        $this->changeTheOrder($order);
        $this->executeAsOwnerForTenant(self::TENANT_A, $statement, [
            ['line' => $line, 'supplier' => $supplier, 'warehouse' => $warehouse][$of],
        ]);

        $this->approve($order, ['expected_version' => $version]);

        self::assertSame(409, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertSame('purchase_order.changed_since_read', $this->json()['rule']);
    }

    /** @return iterable<string, array{string, string}> */
    public static function laterRefusals(): iterable
    {
        yield 'no live line' => ['UPDATE purchase_order_line SET deleted_at = now() WHERE id = ?::uuid', 'line'];
        yield 'archived warehouse' => ['UPDATE warehouse SET deleted_at = now() WHERE id = ?::uuid', 'warehouse'];
        yield 'archived supplier' => ['UPDATE supplier SET deleted_at = now() WHERE id = ?::uuid', 'supplier'];
    }

    /** T-10. `null` is refused too: a client that lost the number must not skip the check unnoticed. */
    #[Test]
    #[DataProvider('notVersions')]
    public function aVersionThatIsNotAWholeNumberOfAtLeastOneIsRefused(mixed $version): void
    {
        [$order] = $this->draftOfThirty();

        $this->approve($order, ['expected_version' => $version]);
        self::assertSame(422, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertSame([['/expected_version', 'not_an_integer']], $this->refusedFields());

        $this->approve($order, ['expected_version' => $version, 'expected_at' => '2026-02-30T00:00:00Z']);
        self::assertSame(422, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertSame([['/expected_at', 'not_a_timestamp'], ['/expected_version', 'not_an_integer']], $this->refusedFields());

        self::assertSame(PurchaseOrder::STATUS_DRAFT, $this->readOrder($order)['status']);
    }

    /** @return iterable<string, array{mixed}> */
    public static function notVersions(): iterable
    {
        yield 'null' => [null];
        yield 'a string' => ['2'];
        yield 'a fraction' => [2.5];
        yield 'zero' => [0];
        yield 'negative' => [-1];
    }

    /** @param array<string, mixed> $read the order as the approver read it */
    private function assertTheOldVersionIsRefused(string $order, array $read): void
    {
        $now = $this->readOrder($order);
        self::assertSame($read['total_amount'], $now['total_amount'], 'The premise: the change left the total alone.');

        $this->approve($order, ['expected_version' => $read['version']]);

        self::assertSame(409, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertSame('purchase_order.changed_since_read', $this->json()['rule']);
        self::assertSame(self::REFUSAL, $this->json()['detail']);
        self::assertSame($now, $this->readOrder($order), 'A refused approval changed the order.');
        self::assertSame(PurchaseOrder::STATUS_DRAFT, $now['status']);
        self::assertNull($now['ordered_at']);
        self::assertSame([], $this->fetchAsOwnerForTenant(self::TENANT_A,
            'SELECT id FROM audit_log WHERE event_type = ?', [AuditEvent::PURCHASE_ORDER_PLACED]),
            'A refused approval wrote a trail row.');
    }

    /**
     * A draft someone else raised, with one line of 10 × 3.0000 and the total a write would have left.
     *
     * @return array{string, string, string, string} order, line, supplier, warehouse
     */
    private function draftOfThirty(?string $creator = null): array
    {
        $draft = $this->seedDraft(self::TENANT_A, 'PO-000001', $creator ?? $this->seedPrincipal(self::TENANT_A, []));
        $line = $this->seedLine(self::TENANT_A, $draft['order'], $draft['item'], unitCost: '3.0000');
        $this->executeAsOwnerForTenant(self::TENANT_A,
            'UPDATE purchase_order SET total_amount = 30 WHERE id = ?::uuid', [$draft['order']]);

        return [$draft['order'], $line, $draft['supplier'], $draft['warehouse']];
    }

    private function changeTheOrder(string $order): void
    {
        $this->executeAsOwnerForTenant(self::TENANT_A,
            "UPDATE purchase_order SET expected_at = '2026-05-01T00:00:00Z' WHERE id = ?::uuid", [$order]);
    }

    /** @return array<string, mixed> */
    private function readOrder(string $order): array
    {
        $this->send('GET', '/purchase-orders/'.$order);
        self::assertSame(200, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertIsInt($this->json()['version']);

        return $this->json();
    }

    /** @return list<array{string, string}> */
    private function refusedFields(): array
    {
        return array_map(static fn (array $e): array => [$e['pointer'], $e['code']], $this->json()['errors']);
    }

    /** @param array<string, mixed> $body */
    private function approve(string $order, array $body): void
    {
        $this->send('POST', '/purchase-orders/'.$order.'/approval', $body, ['Idempotency-Key' => Uuid::v4()->toRfc4122()]);
    }
}
