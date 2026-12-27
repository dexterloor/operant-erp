<?php

declare(strict_types=1);

namespace App\Tests\Ask;

use App\Modules\Ai\Application\AskNotice;
use App\Modules\Ai\Application\Tool\SalesRow;
use App\Modules\AuditLog\Application\Contract\AiPartOutcome;
use App\Modules\Sales\Infrastructure\Entity\SalesOrder;
use PHPUnit\Framework\Attributes\Test;

/** "What still has to be shipped?" */
final class SalesToShipTest extends AskToolTestCase
{
    /**
     * The same person gets the same lines from Ask and from the order pages, oldest order first. An order that isn't open isn't
     * here, nor a line that is shipped in full or removed. (An open order can't be archived: the database refuses it.)
     *
     * *Mutations:* drop a status, or the removed or the shipped lines' condition; show `quantity` → red.
     */
    #[Test]
    public function itSaysWhatTheOrderPagesSay(): void
    {
        $customer = $this->seedCustomer(self::TENANT_A, 'Alder Hardware', code: 'CUS-001');
        $warehouse = $this->seedWarehouse(self::TENANT_A, 'Main');
        $widget = $this->managedItem('WID-001', name: 'Widget');
        $gadget = $this->managedItem('WID-002', name: 'Gadget');
        $later = $this->order('SO-900001', $customer, $warehouse, '2026-02-02T10:00:00Z');
        $this->seedSalesOrderLine(self::TENANT_A, $later, $widget, 1, '4.000000');
        $first = $this->order('SO-900002', $customer, $warehouse, '2026-02-01T10:00:00Z', SalesOrder::STATUS_PARTIALLY_FULFILLED);
        $this->seedSalesOrderLine(self::TENANT_A, $first, $widget, 1, '10.000000', quantityFulfilled: '7.500000');
        $this->seedSalesOrderLine(self::TENANT_A, $first, $gadget, 2, '3.000000', quantityFulfilled: '3.000000');
        $this->seedSalesOrderLine(self::TENANT_A, $first, $gadget, 3, '1.000000');
        $this->archive('sales_order_line', $this->seedSalesOrderLine(self::TENANT_A, $first, $gadget, 4));
        foreach ([SalesOrder::STATUS_DRAFT, SalesOrder::STATUS_FULFILLED, SalesOrder::STATUS_CANCELLED] as $i => $status) {
            $this->seedSalesOrderLine(self::TENANT_A, $this->order('SO-90001'.$i, $customer, $warehouse, '2026-01-01T10:00:00Z', $status), $widget);
        }

        $this->actAs(self::TENANT_A);
        $expected = [];
        foreach ([$first, $later] as $id) {
            $this->send('GET', '/sales-orders/'.$id);
            $order = $this->json();
            $this->send('GET', '/sales-orders/'.$id.'/lines');
            foreach ($this->json()['items'] as $line) {
                if (1 === bccomp($line['quantity_outstanding'], '0', 6)) {
                    $expected[] = [
                        $order['order_number'], $order['status'], $order['customer']['code'], $order['customer']['name'], $order['warehouse']['name'],
                        $line['inventory_item']['sku'], $line['inventory_item']['name'], $line['quantity_outstanding'], $line['unit_of_measure_code'],
                    ];
                }
            }
        }

        $this->actAs(self::TENANT_A);
        $block = $this->askOne('What is still to ship?', self::call('sales_to_ship'));

        self::assertSame(['2.500000', '1.000000', '4.000000'], array_column($expected, 7), 'Control: what the order pages show.');
        self::assertSame($expected, array_map(static fn (SalesRow $row): array => array_values((array) $row), $block->rows));
        self::assertSame([AskNotice::Found, AiPartOutcome::Answered, 3, false, null], [$block->notice, $block->part->outcome, $block->part->rowCount, $block->part->cutOff, $block->hidden]);
    }

    #[Test]
    public function oneCustomerOneItemOrBoth(): void
    {
        $warehouse = $this->seedWarehouse(self::TENANT_A, 'Main');
        $alder = $this->seedCustomer(self::TENANT_A, 'Alder Hardware', code: 'CUS-001');
        $birch = $this->seedCustomer(self::TENANT_A, 'Birch Building Supplies', code: 'CUS-002');
        $idle = $this->seedCustomer(self::TENANT_A, 'Cedar', code: 'CUS-003');
        $widget = $this->managedItem('WID-001', name: 'Widget');
        $gadget = $this->managedItem('WID-002', name: 'Gadget');
        foreach (['SO-900001' => [$alder, $widget], 'SO-900002' => [$birch, $widget], 'SO-900003' => [$alder, $gadget]] as $number => [$customer, $item]) {
            $this->seedSalesOrderLine(self::TENANT_A, $this->order($number, $customer, $warehouse, '2026-02-01T10:00:00Z'), $item);
        }
        $this->archive('customer', $birch);
        $ask = function (array $typed): array {
            $block = $this->askOne('To ship: '.implode(', ', $typed).'?', self::call('sales_to_ship', $typed));

            return [$block->notice, array_column($block->rows, 'orderNumber')];
        };
        $this->actAs(self::TENANT_A);

        self::assertSame([AskNotice::Found, ['SO-900001', 'SO-900003']], $ask(['customer' => 'alder']));
        self::assertSame([AskNotice::Found, ['SO-900001', 'SO-900003']], $ask(['customer' => "Alder's"]));
        self::assertSame([AskNotice::Found, ['SO-900002']], $ask(['customer' => 'cus-002']), 'An archived customer still has its order.');
        self::assertSame([AskNotice::Found, ['SO-900001', 'SO-900002']], $ask(['item' => 'Widgets']));
        self::assertSame([AskNotice::Found, ['SO-900001']], $ask(['customer' => 'Alder', 'item' => 'WID-001s']));
        self::assertSame([AskNotice::NothingMatches, []], $ask(['customer' => 'Cedar']));
        self::assertSame([AskNotice::NoCustomerMatches, []], $ask(['customer' => 'Cedra', 'item' => 'Widgets']));
        self::assertSame([AskNotice::NoItemMatches, []], $ask(['customer' => 'Alder', 'item' => 'Wigdet']));
        self::assertNotSame('', $idle);

        // Without permission to see items a real one and an invented one get the same answer.
        $this->actAs(self::TENANT_A, ['customer.view', 'sales_order.view']);
        self::assertSame([AskNotice::NothingMatches, []], $ask(['customer' => 'Cedar', 'item' => 'Widgets']));
        self::assertSame([AskNotice::NothingMatches, []], $ask(['customer' => 'Cedar', 'item' => 'Wigdets']));
    }

    /** *Mutation:* read the lines with their customer and drop it afterwards → red. */
    #[Test]
    public function aPersonWhoMayNotSeeCustomersGetsTheSameLinesFromAStatementThatDoesNotMentionThem(): void
    {
        $order = $this->order('SO-900001', $this->seedCustomer(self::TENANT_A, 'Alder Hardware', code: 'CUS-001'), $this->seedWarehouse(self::TENANT_A, 'Main'), '2026-02-01T10:00:00Z');
        $this->seedSalesOrderLine(self::TENANT_A, $order, $this->managedItem('WID-001', name: 'Widget'));
        $ask = fn () => $this->askOne('What is still to ship?', self::call('sales_to_ship'));

        $this->actAs(self::TENANT_A, ['customer.view', 'sales_order.view']);
        $with = $ask();
        $this->actAs(self::TENANT_A, ['sales_order.view']);
        $without = null;
        $sent = $this->sentWhile(function () use (&$without, $ask): void {
            $without = $ask();
        });

        self::assertSame(['CUS-001', 'Alder Hardware', null], [$with->rows[0]->customerCode, $with->rows[0]->customer, $with->hidden]);
        self::assertSame([null, null, 'customer'], [$without?->rows[0]->customerCode, $without?->rows[0]->customer, $without?->hidden]);
        $but = ['customerCode' => null, 'customer' => null];
        self::assertSame($but + (array) $without?->rows[0], $but + (array) $with->rows[0], 'The lines differ in more than the customer.');
        self::assertNotSame([], $sent);
        self::assertSame([], preg_grep('/customer/i', $sent) ?: [], 'A statement mentioned customers.');
    }

    /**
     * A customer named by a person who may not see customers: a real one and an invented one give the same answer, and nothing is
     * read. *Mutation:* look the name up first → red.
     */
    #[Test]
    public function aCustomerThePersonMayNotSeeIsRefusedWithoutAHint(): void
    {
        $this->seedCustomer(self::TENANT_A, 'Alder Hardware');
        $this->actAs(self::TENANT_A, ['sales_order.view', 'inventory_item.view']);
        $blocks = [];
        $sent = $this->sentWhile(function () use (&$blocks): void {
            foreach (['Alder', 'Nosuch'] as $typed) {
                $blocks[] = $this->askOne('What is left for '.$typed.'?', self::call('sales_to_ship', ['customer' => $typed]));
            }
        });

        self::assertSame([AskNotice::NotAllowed, 'customer.view', []], [$blocks[0]->notice, $blocks[0]->part->deniedPermission, $sent]);
        self::assertEquals($blocks[0], $blocks[1]);
        self::assertDoesNotMatchRegularExpression('/alder|nosuch/i', serialize($blocks));
    }

    #[Test]
    public function twentyFiveRowsAreShownAndAllAreCounted(): void
    {
        $order = $this->order('SO-900001', $this->seedCustomer(self::TENANT_A), $this->seedWarehouse(self::TENANT_A, 'Main'), '2026-02-01T10:00:00Z');
        $item = $this->managedItem('WID-001', name: 'Widget');
        for ($i = 1; $i <= 26; ++$i) {
            $this->seedSalesOrderLine(self::TENANT_A, $order, $item, $i, $i.'.000000');
        }
        $this->actAs(self::TENANT_A);
        $block = $this->askOne('What is still to ship?', self::call('sales_to_ship'));

        self::assertCount(25, $block->rows);
        self::assertSame([26, true, '1.000000', '25.000000'], [$block->part->rowCount, $block->part->cutOff, $block->rows[0]->quantityOutstanding, $block->rows[24]->quantityOutstanding]);
    }

    private function order(string $number, string $customer, string $warehouse, string $orderedAt, string $status = SalesOrder::STATUS_CONFIRMED): string
    {
        return $this->seedSalesOrder(self::TENANT_A, $number, $customer, $warehouse, $status, $orderedAt);
    }
}
