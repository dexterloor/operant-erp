<?php

declare(strict_types=1);

namespace App\Tests\Api;

use App\Modules\Purchasing\Infrastructure\Entity\PurchaseOrder;
use App\Modules\Sales\Infrastructure\Entity\SalesOrder;
use App\Modules\UserManagement\Domain\DefaultRoles;
use App\Platform\Http\Idempotency\IdempotencyKeyGuard;
use App\SharedKernel\ValueObject\AuditEvent;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Test;
use Symfony\Component\Uid\Uuid;

/**
 * **BK-62 — `DeleteItem` refuses an item an open order still has to receive or ship** (owner ruling 2026-12-22).
 *
 * An open order counts when it is live, in an open status (drafts included) and has a live line for the item that is not
 * complete; a line received or shipped in full does not hold the item. Purchase orders are answered first, then sales
 * orders, then stock. The count goes to whoever may delete the item, the order numbers only to a holder of that order's
 * view. Each refusal leaves the item where it was and writes no trail row.
 *
 * **What stays possible:** a customer can still return an item deleted after its order was shipped, so a deleted item can
 * hold stock again (`RESIDUAL_GAPS.md` G-51); {@see self::aReturnStillPutsStockOnADeletedItem()} holds that as it is.
 *
 * Fixtures are seeded as the owner; every clearing step in {@see self::clearingRoutes()} goes through the API.
 */
final class ItemOpenOrdersDeleteTest extends PurchaseOrderTestCase
{
    use BulkRaceHolder;
    use CreditNoteFixtures;
    use InvoiceFixtures;

    private const PURCHASE = 'inventory_item.has_open_purchase_orders';
    private const SALES = 'inventory_item.has_open_sales_orders';
    private const AT = '2026-09-20T10:00:00Z';

    // -----------------------------------------------------------------------
    // Which orders count.
    // -----------------------------------------------------------------------

    /** @return iterable<string, array{string, string}> side, status */
    public static function openStatuses(): iterable
    {
        yield 'draft purchase order' => ['purchase', PurchaseOrder::STATUS_DRAFT];
        yield 'ordered purchase order' => ['purchase', PurchaseOrder::STATUS_ORDERED];
        yield 'partly received purchase order' => ['purchase', PurchaseOrder::STATUS_PARTIALLY_RECEIVED];
        yield 'draft sales order' => ['sales', SalesOrder::STATUS_DRAFT];
        yield 'confirmed sales order' => ['sales', SalesOrder::STATUS_CONFIRMED];
        yield 'partly shipped sales order' => ['sales', SalesOrder::STATUS_PARTIALLY_FULFILLED];
    }

    #[Test]
    #[DataProvider('openStatuses')]
    public function anOpenOrderWaitingForTheItemRefusesTheDelete(string $side, string $status): void
    {
        $item = $this->seedItem(self::TENANT_A, 'OPEN-1');
        [, $number] = $this->orderOf($side, $status, [$item]);

        $this->assertRefused($item, 'purchase' === $side ? self::PURCHASE : self::SALES,
            \sprintf('This item still has 1 open %s order waiting for it (%s), so it can\'t be deleted while it has any. Drafts count as open.', $side, $number));
    }

    /** @return iterable<string, array{string, string}> side, status */
    public static function closedStatuses(): iterable
    {
        yield 'received purchase order' => ['purchase', PurchaseOrder::STATUS_RECEIVED];
        yield 'cancelled purchase order' => ['purchase', PurchaseOrder::STATUS_CANCELLED];
        yield 'shipped sales order' => ['sales', SalesOrder::STATUS_FULFILLED];
        yield 'cancelled sales order' => ['sales', SalesOrder::STATUS_CANCELLED];
    }

    /** The line is left incomplete on purpose, so only the order's status can be what lets the delete through. */
    #[Test]
    #[DataProvider('closedStatuses')]
    public function aClosedOrderDoesNotHoldTheItem(string $side, string $status): void
    {
        $item = $this->seedItem(self::TENANT_A, 'CLOSED-1');
        $this->orderOf($side, $status, [$item]);

        $this->assertDeleted($item);
    }

    /** @return iterable<string, array{string}> */
    public static function sides(): iterable
    {
        yield 'purchase' => ['purchase'];
        yield 'sales' => ['sales'];
    }

    #[Test]
    #[DataProvider('sides')]
    public function aDeletedLineOnALiveDraftDoesNotHoldTheItem(string $side): void
    {
        $item = $this->seedItem(self::TENANT_A, 'GONE-LINE');
        [, , [$line]] = $this->orderOf($side, 'draft', [$item, $this->seedItem(self::TENANT_A, 'KEPT-LINE')]);
        $this->executeAsOwnerForTenant(self::TENANT_A, \sprintf('UPDATE %s_order_line SET deleted_at = now() WHERE id = ?::uuid', $side), [$line]);

        $this->assertDeleted($item);
    }

    #[Test]
    #[DataProvider('sides')]
    public function aDeletedDraftDoesNotHoldTheItem(string $side): void
    {
        $item = $this->seedItem(self::TENANT_A, 'GONE-ORDER');
        [$order] = $this->orderOf($side, 'draft', [$item]);
        $this->deleteOrder($side, $order);

        $this->assertDeleted($item);
    }

    /**
     * The order's own `deleted_at` is read, not only its lines'. Deleting a draft deletes its lines with it, so no request
     * leaves a live line on a deleted order: the line is brought back as the owner, to let one predicate be seen alone.
     */
    #[Test]
    #[DataProvider('sides')]
    public function aLiveLineOnADeletedDraftDoesNotHoldTheItem(string $side): void
    {
        $item = $this->seedItem(self::TENANT_A, 'GONE-HEADER');
        [$order, , [$line]] = $this->orderOf($side, 'draft', [$item]);
        $this->deleteOrder($side, $order);
        $this->executeAsOwnerForTenant(self::TENANT_A, \sprintf('UPDATE %s_order_line SET deleted_at = NULL WHERE id = ?::uuid', $side), [$line]);
        self::assertSame([['order_deleted' => true, 'line_deleted' => false]], $this->fetchAsOwnerForTenant(self::TENANT_A, \sprintf(
            'SELECT o.deleted_at IS NOT NULL AS order_deleted, l.deleted_at IS NOT NULL AS line_deleted
               FROM %1$s_order o JOIN %1$s_order_line l ON l.%1$s_order_id = o.id WHERE l.id = ?::uuid', $side), [$line]),
            'Fixture: the order is not deleted with its line live.');

        $this->assertDeleted($item);
    }

    #[Test]
    #[DataProvider('sides')]
    public function aCompleteLineOnAPartlyDoneOrderDoesNotHoldItsItem(string $side): void
    {
        $done = $this->seedItem(self::TENANT_A, 'DONE-LINE');
        $waiting = $this->seedItem(self::TENANT_A, 'WAITING-LINE');
        [, $number, [$doneLine]] = $this->orderOf($side, 'purchase' === $side ? PurchaseOrder::STATUS_PARTIALLY_RECEIVED : SalesOrder::STATUS_PARTIALLY_FULFILLED, [$done, $waiting]);
        $this->executeAsOwnerForTenant(self::TENANT_A, 'purchase' === $side
            ? 'UPDATE purchase_order_line SET quantity_received = quantity_ordered WHERE id = ?::uuid'
            : 'UPDATE sales_order_line SET quantity_fulfilled = quantity WHERE id = ?::uuid', [$doneLine]);

        $this->assertDeleted($done);
        $this->assertRefused($waiting, 'purchase' === $side ? self::PURCHASE : self::SALES,
            \sprintf('This item still has 1 open %s order waiting for it (%s), so it can\'t be deleted while it has any. Drafts count as open.', $side, $number));
    }

    #[Test]
    public function anotherWorkspacesOrderIsNotCounted(): void
    {
        $theirs = $this->seedItem(self::TENANT_B, 'SHARED-SKU');
        $this->seedSalesOrderLine(self::TENANT_B, $this->seedSalesOrder(self::TENANT_B, self::freshNumber('SO')), $theirs);
        $mine = $this->seedItem(self::TENANT_A, 'SHARED-SKU');

        $this->assertDeleted($mine);
    }

    // -----------------------------------------------------------------------
    // What the refusal says.
    // -----------------------------------------------------------------------

    /** Orders are counted, not lines: the first order carries the item twice. */
    #[Test]
    #[DataProvider('sides')]
    public function twoOrdersAreCountedOnceEachAndNamedInOrder(string $side): void
    {
        $item = $this->seedItem(self::TENANT_A, 'TWO-ORDERS');
        $numbers = [$this->orderOf($side, 'draft', [$item, $item])[1], $this->orderOf($side, 'draft', [$item])[1]];
        sort($numbers);

        $this->assertRefused($item, 'purchase' === $side ? self::PURCHASE : self::SALES, \sprintf(
            'This item still has 2 open %s orders waiting for it (%s and %s), so it can\'t be deleted while it has any. Drafts count as open.', $side, ...$numbers));
    }

    #[Test]
    #[DataProvider('sides')]
    public function threeOrdersAreAllNamed(string $side): void
    {
        $item = $this->seedItem(self::TENANT_A, 'THREE-ORDERS');
        $numbers = array_map(fn (): string => $this->orderOf($side, 'draft', [$item])[1], range(1, 3));
        sort($numbers);

        $this->assertRefused($item, 'purchase' === $side ? self::PURCHASE : self::SALES, \sprintf(
            'This item still has 3 open %s orders waiting for it (%s, %s and %s), so it can\'t be deleted while it has any. Drafts count as open.', $side, ...$numbers));
    }

    #[Test]
    #[DataProvider('sides')]
    public function ofFourOrdersTheFirstThreeAreNamed(string $side): void
    {
        $item = $this->seedItem(self::TENANT_A, 'FOUR-ORDERS');
        $numbers = array_map(fn (): string => $this->orderOf($side, 'draft', [$item])[1], range(1, 4));
        sort($numbers);
        array_pop($numbers);

        $this->assertRefused($item, 'purchase' === $side ? self::PURCHASE : self::SALES, \sprintf(
            'This item still has 4 open %s orders waiting for it (including %s, %s and %s), so it can\'t be deleted while it has any. Drafts count as open.', $side, ...$numbers));
    }

    /** The other side's view does not open this side's numbers. */
    #[Test]
    #[DataProvider('sides')]
    public function withoutTheOrdersViewTheCountIsGivenAndNoNumber(string $side): void
    {
        $item = $this->seedItem(self::TENANT_A, 'NO-VIEW');
        [, $number] = $this->orderOf($side, 'draft', [$item]);
        $this->actAs(self::TENANT_A, ['inventory_item.delete', 'purchase' === $side ? 'sales_order.view' : 'purchase_order.view']);

        $this->assertRefused($item, 'purchase' === $side ? self::PURCHASE : self::SALES,
            \sprintf('This item still has 1 open %s order waiting for it, so it can\'t be deleted while it has any. Drafts count as open.', $side));
        self::assertStringNotContainsString($number, (string) $this->client()->getResponse()->getContent());
    }

    #[Test]
    public function theRefusalsComeInOneOrderArchivedPurchaseSalesStock(): void
    {
        $bin = $this->seedStorageLocation(self::TENANT_A, $this->seedWarehouse(self::TENANT_A, 'WH ORDER OF REFUSALS'), 'OR-01');
        $items = [];
        foreach (['archived', 'purchase', 'sales', 'stock'] as $i => $first) {
            $items[$first] = $item = $this->seedItem(self::TENANT_A, 'FIRST-'.strtoupper($first));
            $this->stock($item, $bin, '1');
            if ($i < 3) {
                $this->orderOf('sales', 'draft', [$item]);
            }
            if ($i < 2) {
                $this->orderOf('purchase', 'draft', [$item]);
            }
        }
        $this->executeAsOwnerForTenant(self::TENANT_A, 'UPDATE inventory_item SET deleted_at = now() WHERE id = ?::uuid', [$items['archived']]);

        $rules = [];
        foreach ($items as $first => $item) {
            $this->send('DELETE', '/items/'.$item);
            self::assertSame(409, $this->httpStatus(), $first);
            $rules[$first] = $this->json()['rule'];
        }

        self::assertSame(['archived' => 'inventory_item.is_archived', 'purchase' => self::PURCHASE, 'sales' => self::SALES, 'stock' => 'inventory_item.holds_stock'], $rules);
    }

    // -----------------------------------------------------------------------
    // Clearing the refusal, through the API.
    // -----------------------------------------------------------------------

    /** @return iterable<string, array{string, string, string}> side, status, step */
    public static function clearingRoutes(): iterable
    {
        yield 'delete the line of a draft purchase order' => ['purchase', 'draft', 'delete line'];
        yield 'delete a draft purchase order' => ['purchase', 'draft', 'delete order'];
        yield 'cancel a purchase order' => ['purchase', PurchaseOrder::STATUS_ORDERED, 'cancel'];
        yield 'receive it all, then count it to nothing' => ['purchase', PurchaseOrder::STATUS_ORDERED, 'receive'];
        yield 'delete the line of a draft sales order' => ['sales', 'draft', 'delete line'];
        yield 'delete a draft sales order' => ['sales', 'draft', 'delete order'];
        yield 'cancel a sales order' => ['sales', SalesOrder::STATUS_CONFIRMED, 'cancel'];
        yield 'ship it all' => ['sales', SalesOrder::STATUS_CONFIRMED, 'ship'];
    }

    #[Test]
    #[DataProvider('clearingRoutes')]
    public function theRefusalIsClearedThroughTheApi(string $side, string $status, string $step): void
    {
        $item = $this->seedItem(self::TENANT_A, 'CLEAR-ME');
        [$order, , [$line], $warehouse] = $this->orderOf($side, $status, [$item]);
        $bin = $this->seedStorageLocation(self::TENANT_A, $warehouse, 'CL-01');
        if ('ship' === $step) {
            $this->stock($item, $bin, '10');
        }
        $path = '/'.$side.'-orders/'.$order;
        $key = [IdempotencyKeyGuard::HEADER => Uuid::v4()->toRfc4122()];

        $this->send('DELETE', '/items/'.$item);
        self::assertSame(409, $this->httpStatus());
        self::assertSame('purchase' === $side ? self::PURCHASE : self::SALES, $this->json()['rule']);

        match ($step) {
            'delete line' => $this->send('DELETE', $path.'/lines/'.$line),
            'delete order' => $this->send('DELETE', $path),
            'cancel' => $this->send('POST', $path.'/cancellation', 'sales' === $side ? ['reason' => 'No longer needed.'] : []),
            'receive' => $this->send('POST', $path.'/goods-receipts', ['lines' => [['purchase_order_line_id' => $line, 'quantity' => '10', 'storage_location_id' => $bin]]], $key),
            'ship' => $this->send('POST', $path.'/fulfilments', ['lines' => [['sales_order_line_id' => $line, 'quantity' => '10', 'storage_location_id' => $bin]]], $key),
        };
        self::assertContains($this->httpStatus(), [200, 201, 204], $step.': '.(string) $this->client()->getResponse()->getContent());

        if ('receive' === $step) {
            $this->send('DELETE', '/items/'.$item);
            self::assertSame('inventory_item.holds_stock', $this->json()['rule'] ?? null, 'Receiving the order should leave its stock as the next thing in the way.');
            $version = (int) $this->fetchAsOwnerForTenant(self::TENANT_A, 'SELECT version FROM stock_level WHERE inventory_item_id = ?::uuid', [$item])[0]['version'];
            $this->send('POST', '/stock-movements/adjustments', ['inventory_item_id' => $item, 'storage_location_id' => $bin,
                'counted_quantity' => '0', 'version' => $version, 'note' => 'Counted out'], [IdempotencyKeyGuard::HEADER => Uuid::v4()->toRfc4122()]);
            self::assertSame(201, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        }

        $this->assertDeleted($item);
    }

    // -----------------------------------------------------------------------
    // Two requests at once, and what stays open.
    // -----------------------------------------------------------------------

    /**
     * An order line being added at the same moment, uncommitted, holds the item `FOR KEY SHARE` (as every line writer does).
     * The delete waits on it and then sees the line. Meant to catch the orders being read before the lock, and the lock
     * weakened to `FOR NO KEY UPDATE`, under which the delete never waits.
     */
    #[Test]
    #[DataProvider('sides')]
    public function aDeleteWaitsForAnOrderLineBeingAddedAndIsRefused(string $side): void
    {
        $item = $this->seedItem(self::TENANT_A, 'RACE-LINE');
        [$order, $number] = $this->orderOf($side, 'draft', [$this->seedItem(self::TENANT_A, 'RACE-OTHER')]);
        $insert = 'purchase' === $side
            ? 'INSERT INTO purchase_order_line (id, tenant_id, purchase_order_id, inventory_item_id, line_number, quantity_ordered, unit_cost, lead_time_days)
               VALUES (?::uuid, ?::uuid, ?::uuid, ?::uuid, 2, 1, 1, 7)'
            : 'INSERT INTO sales_order_line (id, tenant_id, sales_order_id, inventory_item_id, line_number, quantity, unit_price)
               VALUES (?::uuid, ?::uuid, ?::uuid, ?::uuid, 2, 1, 1)';

        $holder = $this->raceAgainstAHolder([
            ['SELECT 1 FROM inventory_item WHERE id = ?::uuid FOR KEY SHARE', [$item]],
            [$insert, [Uuid::v4()->toRfc4122(), self::TENANT_A, $order, $item]],
        ], function () use ($item): void {
            $this->send('DELETE', '/items/'.$item);
        });

        self::assertTrue($holder['waiter_seen'], 'The delete never waited on the line being added. '.json_encode($holder));
        self::assertTrue($holder['committed'], 'The holder did not commit: '.json_encode($holder));
        self::assertSame(409, $this->httpStatus(), 'An item was deleted while an order line for it was being added. '.(string) $this->client()->getResponse()->getContent());
        self::assertSame('purchase' === $side ? self::PURCHASE : self::SALES, $this->json()['rule']);
        self::assertStringContainsString('('.$number.')', $this->json()['detail']);
        $this->assertNotDeleted($item);
    }

    /** **Held as it is, not as it should be** (G-51): the return of goods shipped before the delete still posts its stock. */
    #[Test]
    public function aReturnStillPutsStockOnADeletedItem(): void
    {
        $shipment = $this->invoicedShipment('RET-DEL', [['2', '10.0000', '2']], issue: false);
        $item = (string) $this->fetchAsOwnerForTenant(self::TENANT_A,
            'SELECT inventory_item_id::text AS i FROM sales_order_line WHERE sales_order_id = ?::uuid', [$shipment['order']])[0]['i'];
        $this->actAsRole(DefaultRoles::OWNER);
        $this->assertDeleted($item);

        $this->returnOf($shipment, [[0, '1']]);

        self::assertSame([['archived' => true, 'q' => '1.000000']], $this->fetchAsOwnerForTenant(self::TENANT_A,
            'SELECT i.deleted_at IS NOT NULL AS archived, (SELECT sum(qty_on_hand)::numeric(19,6)::text FROM stock_level s WHERE s.inventory_item_id = i.id) AS q
               FROM inventory_item i WHERE i.id = ?::uuid', [$item]));
    }

    // -----------------------------------------------------------------------

    /**
     * An order of `$side` in `$status`, one incomplete line of 10 per item.
     *
     * @param list<string> $items
     *
     * @return array{string, string, list<string>, string} order, its number, its lines, its warehouse
     */
    private function orderOf(string $side, string $status, array $items): array
    {
        $number = self::freshNumber('purchase' === $side ? 'PO' : 'SO');
        $warehouse = $this->seedWarehouse(self::TENANT_A, 'WH '.$number);
        $at = 'draft' === $status ? null : self::AT;
        $order = 'purchase' === $side
            ? $this->seedOrder(self::TENANT_A, $number, $this->seedSupplier(self::TENANT_A, 'Supplier '.$number), $warehouse, status: $status, orderedAt: $at)
            : $this->seedSalesOrder(self::TENANT_A, $number, null, $warehouse, $status, $at);
        $lines = [];
        foreach ($items as $i => $item) {
            $lines[] = 'purchase' === $side
                ? $this->seedLine(self::TENANT_A, $order, $item, lineNumber: $i + 1)
                : $this->seedSalesOrderLine(self::TENANT_A, $order, $item, lineNumber: $i + 1);
        }

        return [$order, $number, $lines, $warehouse];
    }

    private function deleteOrder(string $side, string $order): void
    {
        $this->send('DELETE', '/'.$side.'-orders/'.$order);
        self::assertSame(204, $this->httpStatus(), 'Fixture: deleting the draft. '.(string) $this->client()->getResponse()->getContent());
    }

    private function assertRefused(string $item, string $rule, string $detail): void
    {
        $before = $this->stamps($item);

        $this->send('DELETE', '/items/'.$item);

        self::assertSame(409, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertSame($rule, $this->json()['rule']);
        self::assertSame($detail, $this->json()['detail']);
        self::assertSame($before, $this->stamps($item), 'A refused delete moved the item.');
        $this->assertNotDeleted($item);
    }

    private function assertNotDeleted(string $item): void
    {
        self::assertNull($this->stamps($item)['deleted_at'], 'A refused delete deleted the item.');
        self::assertNotContains($item, array_column($this->auditRowsOf(AuditEvent::INVENTORY_ITEM_DELETED), 'subject_id'), 'A refused delete wrote a trail row.');
    }

    private function assertDeleted(string $item): void
    {
        $this->send('DELETE', '/items/'.$item);
        self::assertSame(204, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertNotNull($this->stamps($item)['deleted_at']);
    }

    /** @return array{deleted_at: ?string, updated_at: string} */
    private function stamps(string $item): array
    {
        return $this->fetchAsOwnerForTenant(self::TENANT_A,
            'SELECT deleted_at::text AS deleted_at, updated_at::text AS updated_at FROM inventory_item WHERE id = ?::uuid', [$item])[0];
    }

    private function stock(string $item, string $bin, string $quantity): void
    {
        $this->insertAsOwnerForTenant(self::TENANT_A,
            'INSERT INTO stock_level (id, tenant_id, inventory_item_id, storage_location_id, qty_on_hand) VALUES (?::uuid, ?::uuid, ?::uuid, ?::uuid, ?::numeric)',
            [Uuid::v4()->toRfc4122(), self::TENANT_A, $item, $bin, $quantity]);
    }
}
