<?php

declare(strict_types=1);

namespace App\Tests\Api;

use App\Modules\Inventory\Application\ItemWriter;
use App\Modules\Purchasing\Application\PurchaseOrderWriter;
use App\Modules\Sales\Application\SalesOrderWriter;
use App\SharedKernel\ValueObject\AuditEvent;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Test;

/**
 * **BK-62 — an order or a line is not restored while its item is archived** (owner ruling 2026-12-22). `DeleteItem` refuses
 * while an open order still needs the item ({@see ItemOpenOrdersDeleteTest}); without this, deleting the draft first, then
 * the item, then restoring the draft would bring that state back.
 *
 * `RestorePurchaseOrder`, `RestoreSalesOrder`, `RestorePurchaseOrderLine` and `RestoreSalesOrderLine` answer 409
 * `purchase_order.item_is_live` / `sales_order.item_is_live`. The SKUs are named only to a holder of the order's view. Each
 * refusal leaves the order, its lines and the trail as they were, and the same request succeeds once the item is restored.
 *
 * Orders are seeded as the owner; the deletes and restores go through the API.
 */
final class ItemArchivedOrderRestoreTest extends PurchaseOrderTestCase
{
    use BulkRaceHolder;

    /** @return iterable<string, array{string}> */
    public static function sides(): iterable
    {
        yield 'purchase' => ['purchase'];
        yield 'sales' => ['sales'];
    }

    // -----------------------------------------------------------------------
    // The order
    // -----------------------------------------------------------------------

    /** @return iterable<string, array{string, int, string}> side, how many of the order's items are archived, the sentence */
    public static function archivedItemCounts(): iterable
    {
        foreach (['purchase', 'sales'] as $side) {
            yield $side.', one item' => [$side, 1, 'Item RST-1 on this order is archived, so the order can\'t be restored. That item has to be restored first.'];
            yield $side.', two items' => [$side, 2, 'Items RST-1 and RST-2 on this order are archived, so the order can\'t be restored. Those items have to be restored first.'];
            yield $side.', three items' => [$side, 3, 'Items RST-1, RST-2 and RST-3 on this order are archived, so the order can\'t be restored. Those items have to be restored first.'];
            yield $side.', four items' => [$side, 4, '4 items on this order are archived, including RST-1, RST-2 and RST-3, so the order can\'t be restored. Those items have to be restored first.'];
        }
    }

    /** The order also carries one live item, which is never named. The lines run in descending SKU, so the order named is the SKUs'. */
    #[Test]
    #[DataProvider('archivedItemCounts')]
    public function anOrderIsNotRestoredWhileItsItemsAreArchived(string $side, int $archived, string $detail): void
    {
        $gone = array_map(fn (int $n): string => $this->seedItem(self::TENANT_A, 'RST-'.$n), range($archived, 1));
        [$order] = $this->draftOf($side, [$this->seedItem(self::TENANT_A, 'RST-LIVE'), ...$gone]);
        $this->delete('/'.$side.'-orders/'.$order);
        foreach ($gone as $item) {
            $this->delete('/items/'.$item);
        }
        $before = $this->stamps($side, $order);

        $this->restoreOrder($side, $order);

        $this->assertRefused($side, $detail);
        self::assertSame($before, $this->stamps($side, $order), 'A refused restore moved the order or its lines.');
        self::assertSame([], $this->restoredRows($side, $order), 'A refused restore wrote a trail row.');

        foreach ($gone as $item) {
            $this->restoreItem($item);
        }
        $this->restoreOrder($side, $order);
        self::assertSame(200, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertCount(1, $this->restoredRows($side, $order));
    }

    #[Test]
    #[DataProvider('sides')]
    public function withoutTheOrdersViewTheOrderRestoreNamesNoItem(string $side): void
    {
        $item = $this->seedItem(self::TENANT_A, 'RST-SECRET');
        [$order] = $this->draftOf($side, [$item]);
        $this->delete('/'.$side.'-orders/'.$order);
        $this->delete('/items/'.$item);
        $this->actAs(self::TENANT_A, [$side.'_order.delete']);

        $this->restoreOrder($side, $order);

        $this->assertRefused($side, 'One or more items on this order are archived, so the order can\'t be restored. Those items have to be restored first.');
        self::assertStringNotContainsString('RST-SECRET', (string) $this->client()->getResponse()->getContent());
    }

    /** Only the lines that come back count: a line deleted on its own before the order stays deleted, so its item does not matter. */
    #[Test]
    #[DataProvider('sides')]
    public function aLineDeletedOnItsOwnDoesNotStopTheOrderComingBack(string $side): void
    {
        $gone = $this->seedItem(self::TENANT_A, 'RST-OWN');
        [$order, $lines] = $this->draftOf($side, [$this->seedItem(self::TENANT_A, 'RST-KEPT'), $gone]);
        $this->delete('/'.$side.'-orders/'.$order.'/lines/'.$lines[1]);
        $this->delete('/items/'.$gone);
        $this->delete('/'.$side.'-orders/'.$order);

        $this->restoreOrder($side, $order);

        self::assertSame(200, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertSame([$lines[0]], $this->liveLines($side, $order));
    }

    // -----------------------------------------------------------------------
    // The line
    // -----------------------------------------------------------------------

    #[Test]
    #[DataProvider('sides')]
    public function aLineIsNotRestoredWhileItsItemIsArchived(string $side): void
    {
        [$order, $line, $item] = $this->deletedLineOfADeletedItem($side);
        $before = $this->stamps($side, $order);

        $this->restoreLine($side, $order, $line);

        $this->assertRefused($side, 'This line\'s item, RST-LINE, is archived, so the line can\'t be restored. The item has to be restored first.');
        self::assertSame($before, $this->stamps($side, $order), 'A refused line restore moved the order or its lines.');

        $this->restoreItem($item);
        $this->restoreLine($side, $order, $line);
        self::assertSame(200, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertContains($line, $this->liveLines($side, $order));
    }

    #[Test]
    #[DataProvider('sides')]
    public function withoutTheOrdersViewTheLineRestoreNamesNoItem(string $side): void
    {
        [$order, $line] = $this->deletedLineOfADeletedItem($side);
        $this->actAs(self::TENANT_A, [$side.'_order.edit']);

        $this->restoreLine($side, $order, $line);

        $this->assertRefused($side, 'This line\'s item is archived, so the line can\'t be restored. The item has to be restored first.');
        self::assertStringNotContainsString('RST-LINE', (string) $this->client()->getResponse()->getContent());
    }

    /**
     * The item is asked before the line number. The number's refusal says to delete the other line first; given first, it would
     * cost the order a good line only for the item's refusal to come next.
     */
    #[Test]
    #[DataProvider('sides')]
    public function aDeletedItemIsNamedBeforeATakenLineNumber(string $side): void
    {
        [$order, $line, $item] = $this->deletedLineOfADeletedItem($side);
        $this->addLine($side, $order, $this->seedItem(self::TENANT_A, 'RST-TAKES-IT'), 2);

        $this->restoreLine($side, $order, $line);
        $this->assertRefused($side, 'This line\'s item, RST-LINE, is archived, so the line can\'t be restored. The item has to be restored first.');

        $this->restoreItem($item);
        $this->restoreLine($side, $order, $line);
        self::assertSame(409, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertSame($side.'_order_line.line_number_is_taken_by_a_live_line', $this->json()['rule']);
    }

    // -----------------------------------------------------------------------
    // Two requests at once
    // -----------------------------------------------------------------------

    /** @return iterable<string, array{string, string}> side, what is restored */
    public static function restores(): iterable
    {
        foreach (['purchase', 'sales'] as $side) {
            yield $side.' order' => [$side, 'order'];
            yield $side.' line' => [$side, 'line'];
        }
    }

    /**
     * The item's delete holds its lock, uncommitted: the restore waits, then reads the item as the delete left it. Meant to
     * catch the item read losing its lock, or filtering on `deleted_at` (which would be answered from before the wait).
     */
    #[Test]
    #[DataProvider('restores')]
    public function aRestoreWaitsForTheItemsDeleteAndIsRefused(string $side, string $what): void
    {
        [$order, $line, $item] = $this->deleted($side, $what);

        $holder = $this->raceAgainstAHolder([[ItemWriter::DELETE_LOCK, [$item]], [ItemWriter::ARCHIVE, [$item]]], function () use ($side, $what, $order, $line): void {
            'order' === $what ? $this->restoreOrder($side, $order) : $this->restoreLine($side, $order, $line);
        });

        self::assertTrue($holder['waiter_seen'], 'The restore never waited on the item\'s delete. '.json_encode($holder));
        self::assertTrue($holder['committed'], 'The holder did not commit: '.json_encode($holder));
        $this->assertRefused($side, 'order' === $what
            ? 'Item RST-RACE on this order is archived, so the order can\'t be restored. That item has to be restored first.'
            : 'This line\'s item, RST-RACE, is archived, so the line can\'t be restored. The item has to be restored first.');
        self::assertNotContains($line, $this->liveLines($side, $order), 'The line came back on a deleted item.');
    }

    /** The other way round: the restore's own statements first, uncommitted. The item's delete waits, then sees the order. */
    #[Test]
    #[DataProvider('restores')]
    public function anItemsDeleteWaitsForTheRestoreAndIsRefused(string $side, string $what): void
    {
        [$order, $line, $item] = $this->deleted($side, $what);
        $writer = 'purchase' === $side ? PurchaseOrderWriter::class : SalesOrderWriter::class;

        // The order's UPDATE before the item read: the other way round it reads no live line and locks nothing.
        $holder = $this->raceAgainstAHolder('order' === $what
            ? [[$writer::RESTORE, [$order]], [$writer::RESTORE_ITEMS_READ, [$order]]]
            : [[$writer::RESTORE_LINE_ITEM_READ, [$item]], [\sprintf('UPDATE %s_order_line SET deleted_at = NULL, updated_at = now() WHERE id = ?::uuid', $side), [$line]]],
            function () use ($item): void {
                $this->send('DELETE', '/items/'.$item);
            });

        self::assertTrue($holder['waiter_seen'], 'The delete never waited on the restore. '.json_encode($holder));
        self::assertTrue($holder['committed'], 'The holder did not commit: '.json_encode($holder));
        self::assertSame(409, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertSame('inventory_item.has_open_'.$side.'_orders', $this->json()['rule']);
        self::assertSame([['live' => true]], $this->fetchAsOwnerForTenant(self::TENANT_A,
            'SELECT deleted_at IS NULL AS live FROM inventory_item WHERE id = ?::uuid', [$item]));
    }

    // -----------------------------------------------------------------------

    /**
     * A draft with one line per item, numbered from 1.
     *
     * @param list<string> $items
     *
     * @return array{string, list<string>} order, lines
     */
    private function draftOf(string $side, array $items): array
    {
        $number = self::freshNumber('purchase' === $side ? 'PO' : 'SO');
        $order = 'purchase' === $side
            ? $this->seedOrder(self::TENANT_A, $number, $this->seedSupplier(self::TENANT_A, 'Supplier '.$number), $this->seedWarehouse(self::TENANT_A, 'WH '.$number))
            : $this->seedSalesOrder(self::TENANT_A, $number);
        $lines = [];
        foreach ($items as $i => $item) {
            $lines[] = $this->addLine($side, $order, $item, $i + 1);
        }

        return [$order, $lines];
    }

    private function addLine(string $side, string $order, string $item, int $number): string
    {
        return 'purchase' === $side
            ? $this->seedLine(self::TENANT_A, $order, $item, lineNumber: $number, quantity: '1')
            : $this->seedSalesOrderLine(self::TENANT_A, $order, $item, lineNumber: $number, quantity: '1');
    }

    /** @return array{string, string, string} a live draft, its deleted line 2, that line's deleted item (`RST-LINE`) */
    private function deletedLineOfADeletedItem(string $side): array
    {
        $item = $this->seedItem(self::TENANT_A, 'RST-LINE');
        [$order, $lines] = $this->draftOf($side, [$this->seedItem(self::TENANT_A, 'RST-FIRST'), $item]);
        $this->delete('/'.$side.'-orders/'.$order.'/lines/'.$lines[1]);
        $this->delete('/items/'.$item);

        return [$order, $lines[1], $item];
    }

    /** @return array{string, string, string} order, its line 1, the line's LIVE item (`RST-RACE`); the order or only the line is deleted */
    private function deleted(string $side, string $what): array
    {
        $item = $this->seedItem(self::TENANT_A, 'RST-RACE');
        [$order, $lines] = $this->draftOf($side, [$item]);
        $this->delete('/'.$side.'-orders/'.$order.('order' === $what ? '' : '/lines/'.$lines[0]));

        return [$order, $lines[0], $item];
    }

    private function delete(string $path): void
    {
        $this->send('DELETE', $path);
        self::assertSame(204, $this->httpStatus(), 'Fixture: DELETE '.$path.'. '.(string) $this->client()->getResponse()->getContent());
    }

    private function restoreItem(string $item): void
    {
        $this->send('POST', '/items/'.$item.'/restoration');
        self::assertSame(200, $this->httpStatus(), 'Fixture: restoring the item. '.(string) $this->client()->getResponse()->getContent());
    }

    private function restoreOrder(string $side, string $order): void
    {
        $this->send('POST', '/'.$side.'-orders/'.$order.'/restoration');
    }

    private function restoreLine(string $side, string $order, string $line): void
    {
        $this->send('POST', '/'.$side.'-orders/'.$order.'/lines/'.$line.'/restoration');
    }

    private function assertRefused(string $side, string $detail): void
    {
        self::assertSame(409, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertSame($side.'_order.item_is_live', $this->json()['rule']);
        self::assertSame($detail, $this->json()['detail']);
    }

    /** @return list<array<string, mixed>> the order's stamps and total, then each line's stamps */
    private function stamps(string $side, string $order): array
    {
        return array_merge(
            $this->fetchAsOwnerForTenant(self::TENANT_A, \sprintf(
                'SELECT deleted_at::text AS d, updated_at::text AS u, total_amount::text AS t FROM %s_order WHERE id = ?::uuid', $side), [$order]),
            $this->fetchAsOwnerForTenant(self::TENANT_A, \sprintf(
                'SELECT id::text AS id, deleted_at::text AS d, updated_at::text AS u FROM %1$s_order_line WHERE %1$s_order_id = ?::uuid ORDER BY id', $side), [$order]),
        );
    }

    /** @return list<string> */
    private function liveLines(string $side, string $order): array
    {
        return array_column($this->fetchAsOwnerForTenant(self::TENANT_A, \sprintf(
            'SELECT id::text AS id FROM %1$s_order_line WHERE %1$s_order_id = ?::uuid AND deleted_at IS NULL ORDER BY line_number', $side), [$order]), 'id');
    }

    /** @return list<array<string, mixed>> */
    private function restoredRows(string $side, string $order): array
    {
        return array_values(array_filter(
            $this->auditRowsOf('purchase' === $side ? AuditEvent::PURCHASE_ORDER_RESTORED : AuditEvent::SALES_ORDER_RESTORED),
            static fn (array $row): bool => $order === $row['subject_id'],
        ));
    }
}
