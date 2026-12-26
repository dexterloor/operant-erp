<?php

declare(strict_types=1);

namespace App\Tests\Ask;

use App\Modules\Ai\Application\AskNotice;
use App\Modules\Ai\Application\Tool\PurchaseRow;
use App\Modules\AuditLog\Application\Contract\AiPartOutcome;
use App\Modules\Purchasing\Infrastructure\Entity\PurchaseOrder;
use PHPUnit\Framework\Attributes\Test;

/** "What is late?" */
final class PurchasesOnTheWayTest extends AskToolTestCase
{
    /**
     * The same person gets the same lines from Ask and from the order pages: each open order's outstanding quantity, item, unit,
     * supplier, warehouse and days. An order that owes nothing isn't here: received, cancelled, a draft, or a line
     * that is complete or removed.
     */
    #[Test]
    public function itSaysWhatTheOrderPagesSay(): void
    {
        $supplier = $this->seedSupplier(self::TENANT_A, 'Northwind');
        $warehouse = $this->seedWarehouse(self::TENANT_A, 'Main');
        $item = $this->seedItem(self::TENANT_A, 'P-1');
        $second = $this->seedItem(self::TENANT_A, 'P-2');
        $late = $this->onTheWay('PO-900001', $supplier, $warehouse, $item, -4);
        $this->seedLine(self::TENANT_A, $late, $second, 2, '3.250000', quantityReceived: '1.000000');
        $this->seedLine(self::TENANT_A, $late, $second, 3, '2.000000', quantityReceived: '2.000000');
        $removed = $this->seedLine(self::TENANT_A, $late, $second, 4);
        $this->archive('purchase_order_line', $removed);
        $partly = $this->onTheWay('PO-900002', $supplier, $warehouse, $second, null, '8.000000', '5.500000', PurchaseOrder::STATUS_PARTIALLY_RECEIVED);
        foreach ([PurchaseOrder::STATUS_DRAFT, PurchaseOrder::STATUS_RECEIVED, PurchaseOrder::STATUS_CANCELLED] as $i => $status) {
            $this->onTheWay('PO-90001'.$i, $supplier, $warehouse, $item, -4, status: $status);
        }

        $this->actAs(self::TENANT_A);
        $expected = [];
        foreach ([$late, $partly] as $id) {
            $this->send('GET', '/purchase-orders/'.$id);
            $order = $this->json();
            $this->send('GET', '/purchase-orders/'.$id.'/lines');
            foreach ($this->json()['items'] as $line) {
                if (1 !== bccomp($line['quantity_outstanding'], '0', 6)) {
                    continue;
                }
                $expected[] = [
                    $order['order_number'], $order['status'], $order['supplier']['name'], $order['warehouse']['name'], substr($order['ordered_at'], 0, 10),
                    null === $order['expected_at'] ? null : substr($order['expected_at'], 0, 10), null === $order['expected_at'] ? null : 4,
                    $line['inventory_item']['sku'], $line['inventory_item']['name'], $line['quantity_outstanding'], $line['unit_of_measure_code'],
                ];
            }
        }

        $this->actAs(self::TENANT_A);
        $block = $this->askOne('What is on the way?', self::call('purchases_on_the_way', ['due' => 'any']));

        self::assertCount(3, $expected, 'Control: the order pages show three lines with something outstanding.');
        self::assertSame($expected, array_map(static fn (PurchaseRow $row): array => array_values((array) $row), $block->rows));
        self::assertSame([AskNotice::Found, AiPartOutcome::Answered, 3, false, false], [$block->notice, $block->part->outcome, $block->part->rowCount, $block->part->cutOff, $block->suppliersHidden]);
    }

    /** *Mutation:* `<=` in "late" → red. */
    #[Test]
    public function lateAndDueSoonAreUtcDays(): void
    {
        $supplier = $this->seedSupplier(self::TENANT_A, 'Northwind');
        $warehouse = $this->seedWarehouse(self::TENANT_A, 'Main');
        $item = $this->seedItem(self::TENANT_A, 'P-1');
        foreach (['PO-900001' => '-2 23:59:59', 'PO-900002' => '-1 23:59:59', 'PO-900003' => '0 00:00:00', 'PO-900004' => '7 23:59:59', 'PO-900005' => '8 00:00:00'] as $number => $when) {
            [$days, $time] = explode(' ', $when);
            $order = $this->seedOrder(self::TENANT_A, $number, $supplier, $warehouse, null, PurchaseOrder::STATUS_ORDERED, null, $this->day((int) $days).'T'.$time.'+00:00');
            $this->seedLine(self::TENANT_A, $order, $item);
        }
        $this->onTheWay('PO-900006', $supplier, $warehouse, $item, null);
        $this->actAs(self::TENANT_A);
        $ask = fn (string $due): array => array_map(static fn (PurchaseRow $row): array => [$row->orderNumber, $row->daysLate], $this->askOne('?', self::call('purchases_on_the_way', ['due' => $due]))->rows);

        self::assertSame([['PO-900001', 2], ['PO-900002', 1]], $ask('late'));
        self::assertSame([['PO-900003', 0], ['PO-900004', 0]], $ask('next_7_days'));
        self::assertSame([['PO-900006', null]], $ask('no_date'));
        self::assertSame(['PO-900001', 'PO-900002', 'PO-900003', 'PO-900004', 'PO-900005', 'PO-900006'], array_column($ask('any'), 0));
    }

    #[Test]
    public function oneSupplierOneItemOrBothByNameByCodeAndInThePlural(): void
    {
        $north = $this->seedSupplier(self::TENANT_A, 'Northwind Traders');
        $south = $this->seedSupplier(self::TENANT_A, 'Southwind');
        $warehouse = $this->seedWarehouse(self::TENANT_A, 'Main');
        $widget = $this->managedItem('BW-1', name: 'Blue Widget');
        $bolt = $this->managedItem('BO-50%', name: 'Bolt 50% zinc');
        $this->onTheWay('PO-900001', $north, $warehouse, $widget, 1);
        $this->onTheWay('PO-900002', $south, $warehouse, $widget, 2);
        $this->onTheWay('PO-900003', $north, $warehouse, $bolt, 3);
        $this->actAs(self::TENANT_A);
        $ask = fn (array $typed): array => array_column($this->askOne('Coming: '.implode(', ', $typed).'?', self::call('purchases_on_the_way', ['due' => 'any'] + $typed))->rows, 'orderNumber');

        self::assertSame(['PO-900001', 'PO-900003'], $ask(['supplier' => 'northwind']));
        self::assertSame(['PO-900001', 'PO-900002'], $ask(['item' => 'widget']));
        self::assertSame(['PO-900001', 'PO-900002'], $ask(['item' => 'blue widgets']), 'A plural finds the item.');
        self::assertSame(['PO-900001', 'PO-900002'], $ask(['item' => 'bw-1']));
        self::assertSame(['PO-900001'], $ask(['supplier' => 'Northwind', 'item' => 'Widgets']));
        self::assertSame(['PO-900003'], $ask(['item' => '50%']));
        self::assertSame([], $ask(['item' => '5%0']), '% was read as "anything".');
        self::assertSame([], $ask(['item' => 'b_w-1']), '_ was read as "any letter".');
    }

    /**
     * "Atlas" has nothing on the way and "Atlantic Foods" does; the same for "Glass" and "Glasgow tray". Each name is judged on its
     * own, so a plural item works beside a supplier's code that ends in "s".
     *
     * *Mutations:* try the names without their "s" whenever nothing is found; shorten both when one is unknown → red.
     */
    #[Test]
    public function aNameThatExistsIsNeverSwappedForAnother(): void
    {
        $warehouse = $this->seedWarehouse(self::TENANT_A, 'Main');
        $this->seedSupplier(self::TENANT_A, 'Atlas');
        $atlantic = $this->seedSupplier(self::TENANT_A, 'Atlantic Foods');
        $coded = $this->seedSupplier(self::TENANT_A, 'Northwind Supplies');
        $this->insertAsOwnerForTenant(self::TENANT_A, "UPDATE supplier SET code = 'NWS' WHERE id = ?::uuid", [$coded]);
        $this->managedItem('GL-1', name: 'Glass');
        $this->onTheWay('PO-900001', $atlantic, $warehouse, $this->managedItem('GT-1', name: 'Glasgow tray'), -1);
        $widget = $this->managedItem('BW-1', name: 'Blue Widget');
        $ask = function (array $typed, string $due = 'late'): array {
            $block = $this->askOne('Late: '.implode(', ', $typed).'?', self::call('purchases_on_the_way', ['due' => $due] + $typed));

            return [$block->notice, array_column($block->rows, 'orderNumber')];
        };
        $this->actAs(self::TENANT_A);

        self::assertSame([AskNotice::NothingMatches, []], $ask(['supplier' => 'Atlas']));
        self::assertSame([AskNotice::NothingMatches, []], $ask(['item' => 'Glass']));
        self::assertSame([AskNotice::NothingMatches, []], $ask(['supplier' => 'NWS']), 'The supplier exists by its code.');
        self::assertSame([AskNotice::NothingMatches, []], $ask(['supplier' => 'NWS', 'item' => 'widgets']));
        self::assertSame([AskNotice::NoSupplierMatches, []], $ask(['supplier' => 'Nobodys', 'item' => 'widgets']));
        self::assertSame([AskNotice::NoItemMatches, []], $ask(['supplier' => 'NWS', 'item' => 'gadgets']));

        $this->onTheWay('PO-900002', $coded, $warehouse, $widget, -1);
        $this->actAs(self::TENANT_A);
        self::assertSame([AskNotice::Found, ['PO-900002']], $ask(['supplier' => 'NWS', 'item' => 'widgets']));

        // Without permission to see items there is no second try, so nothing hints that "Widget" exists.
        $this->actAs(self::TENANT_A, ['purchase_order.view', 'supplier.view']);
        self::assertSame([AskNotice::NothingMatches, []], $ask(['item' => 'widgets']));
        self::assertSame([AskNotice::NothingMatches, []], $ask(['item' => 'gadgets']));
        self::assertSame([AskNotice::Found, ['PO-900002']], $ask(['item' => 'widget']), 'Control.');
    }

    /** "No item matches" is for people who may see items. Everyone else gets the same answer for a real and an invented item. */
    #[Test]
    public function whatIsSaidAboutAnUnknownNameDependsOnWhatThePersonMaySee(): void
    {
        $this->seedSupplier(self::TENANT_A, 'Northwind');
        $this->managedItem('BW-1', name: 'Blue Widget');
        $ask = function (string $argument, string $typed): array {
            $block = null;
            $sent = $this->sentWhile(function () use (&$block, $argument, $typed): void {
                $block = $this->askOne('Is '.$typed.' coming?', self::call('purchases_on_the_way', ['due' => 'any', $argument => $typed]));
            });
            $part = (array) $block?->part;
            unset($part['typedFilters']);

            return [$block?->notice, $block?->rows, $block?->about, $part, $sent];
        };

        $this->actAs(self::TENANT_A, ['purchase_order.view', 'supplier.view', 'inventory_item.view']);
        self::assertSame(AskNotice::NothingMatches, $ask('item', 'Blue Widget')[0]);
        self::assertSame(AskNotice::NoItemMatches, $ask('item', 'Red Widget')[0]);
        self::assertSame(AskNotice::NothingMatches, $ask('supplier', 'Northwind')[0]);
        self::assertSame(AskNotice::NoSupplierMatches, $ask('supplier', 'Nortwind')[0]);

        $this->actAs(self::TENANT_A, ['purchase_order.view', 'supplier.view']);
        self::assertSame(AskNotice::NothingMatches, $ask('item', 'Blue Widget')[0]);
        self::assertSame($ask('item', 'Blue Widget'), $ask('item', 'Red Widget'), 'A person who may not see items can tell a real one from an invented one.');
    }

    /** *Mutation:* read the lines with their supplier and drop it afterwards → red. */
    #[Test]
    public function aPersonWhoMayNotSeeSuppliersGetsTheSameLinesFromAStatementThatDoesNotMentionThem(): void
    {
        $this->onTheWay('PO-900001', $this->seedSupplier(self::TENANT_A, 'Northwind'), $this->seedWarehouse(self::TENANT_A, 'Main'), $this->seedItem(self::TENANT_A, 'P-1'), -1);
        $ask = fn () => $this->askOne('What is late?', self::call('purchases_on_the_way', ['due' => 'late']));

        $this->actAs(self::TENANT_A, ['purchase_order.view', 'supplier.view']);
        $with = $ask();
        $this->actAs(self::TENANT_A, ['purchase_order.view']);
        $without = null;
        $sent = $this->sentWhile(function () use (&$without, $ask): void {
            $without = $ask();
        });

        self::assertSame(['Northwind', false], [$with->rows[0]->supplier, $with->suppliersHidden]);
        self::assertSame([null, true], [$without?->rows[0]->supplier, $without?->suppliersHidden]);
        self::assertSame(['supplier' => null] + (array) $without?->rows[0], ['supplier' => null] + (array) $with->rows[0], 'The lines differ in more than the supplier.');
        self::assertNotSame([], $sent);
        self::assertSame([], preg_grep('/supplier/i', $sent) ?: [], 'A statement mentioned suppliers.');
    }

    #[Test]
    public function twentyFiveRowsAreShownAndAllAreCounted(): void
    {
        $order = $this->seedOrder(self::TENANT_A, 'PO-900001', $this->seedSupplier(self::TENANT_A, 'Northwind'), $this->seedWarehouse(self::TENANT_A, 'Main'), null, PurchaseOrder::STATUS_ORDERED);
        $item = $this->seedItem(self::TENANT_A, 'P-1');
        for ($i = 1; $i <= 26; ++$i) {
            $this->seedLine(self::TENANT_A, $order, $item, $i, $i.'.000000');
        }
        $this->actAs(self::TENANT_A);
        $block = $this->askOne('What is coming?', self::call('purchases_on_the_way', ['due' => 'any']));

        self::assertCount(25, $block->rows);
        self::assertSame([26, true, '1.000000', '25.000000'], [$block->part->rowCount, $block->part->cutOff, $block->rows[0]->quantityOutstanding, $block->rows[24]->quantityOutstanding]);
    }
}
