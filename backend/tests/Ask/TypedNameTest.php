<?php

declare(strict_types=1);

namespace App\Tests\Ask;

use App\Modules\Ai\Application\AskNotice;
use App\Modules\Sales\Infrastructure\Entity\SalesOrder;
use PHPUnit\Framework\Attributes\Test;

/**
 * **Which record a typed name finds**, as PostgreSQL reads the pattern that is made of it. Items are asked for through the stock
 * lookup, and suppliers and customers through theirs, because each has its own statement.
 */
final class TypedNameTest extends AskToolTestCase
{
    private const SIGNS = 'a.b*c(d)e[f\\g+h?i|j$k^l%m_n-o#p/q:r{2}s&t<u>v=w!x"y~z';

    /**
     * *Mutations:* leave out the end of the word; compare every shortened form with codes, or none; take away only the "s" → red.
     */
    #[Test]
    public function aShortenedNameIsAWholeWordAndNeverHalfOfACode(): void
    {
        foreach (['NW' => 'Nutmeg grater', 'WID-001' => 'Widget', 'WID-009' => 'Blue Widget (large)', 'GT-1' => 'Glasgow tray', 'BOX-1' => 'Boss'] as $sku => $name) {
            $this->managedItem($sku, name: $name);
        }
        $this->actAs(self::TENANT_A);

        self::assertSame(['WID-001', 'WID-009'], $this->items('Widgets'));
        self::assertSame(['WID-001'], $this->items('WID-001s'));
        self::assertSame(['WID-001'], $this->items('wid-001'));
        self::assertSame([], $this->items('NWS'), 'A code without a digit was shortened.');
        self::assertSame(['NW'], $this->items('nw'), 'Control.');
        self::assertSame([], $this->items('Glass'), '"Glas" was found inside "Glasgow".');
        self::assertSame(['GT-1'], $this->items('Glas'), 'What is typed still matches any part of a name.');
        self::assertSame(['BOX-1'], $this->items("boss's"));
        self::assertSame(['BOX-1'], $this->items("BOSS\u{2019}S"));
    }

    /** One character of a name stands for itself. *Mutation:* don't quote the text → red. */
    #[Test]
    public function everySignStandsForItself(): void
    {
        $this->managedItem('SGN-1', name: self::SIGNS);
        $this->managedItem('SGN-2', name: 'aXbbcdeffgghiijkllmmnnoopqrssttuuvvwwxxyyz');
        $this->actAs(self::TENANT_A);

        self::assertSame(['SGN-1'], $this->items(self::SIGNS));
        foreach (mb_str_split(self::SIGNS) as $character) {
            if (1 !== preg_match('/[a-z0-9]/', $character)) {
                self::assertSame(['SGN-1'], $this->items($character), $character);
            }
        }
        self::assertSame([], $this->items('.*'));
        self::assertSame([], $this->items('***:.*'), 'The text gave PostgreSQL an instruction of its own.');
        self::assertSame([], $this->items('(?i)a'));
    }

    /**
     * An apostrophe finds the other kind, and an accented capital its small letter. The second depends on the language setting of the
     * database, so it has to be tried again on a hosted one.
     */
    #[Test]
    public function apostrophesAndAccentsDoNotHideAName(): void
    {
        $this->managedItem('OB-1', name: 'O\'Brien vase');
        $this->managedItem('OB-2', name: "O\u{2019}Brien lamp");
        $this->managedItem('CF-1', name: 'Café');
        $this->actAs(self::TENANT_A);

        self::assertSame(['OB-1', 'OB-2'], $this->items('o\'brien'));
        self::assertSame(['OB-1', 'OB-2'], $this->items("O\u{2019}Brien"));
        self::assertSame(['CF-1'], $this->items('CAFÉS'));
    }

    /** The other two kinds of record, each in its own statement. */
    #[Test]
    public function suppliersAndCustomersAreFoundTheSameWay(): void
    {
        foreach (['Atlantic Foods', "O\u{2019}Brien", 'Alder Hardware'] as $name) {
            $this->seedSupplier(self::TENANT_A, $name);
            $this->seedCustomer(self::TENANT_A, $name);
        }
        $this->actAs(self::TENANT_A);

        foreach ([['purchases_on_the_way', 'supplier', AskNotice::NoSupplierMatches], ['sales_to_ship', 'customer', AskNotice::NoCustomerMatches]] as [$tool, $argument, $nobody]) {
            foreach (['Atlas' => $nobody, 'Atlantic' => AskNotice::NothingMatches, 'O\'Brien' => AskNotice::NothingMatches, "Alder's" => AskNotice::NothingMatches, 'a_der' => $nobody, 'Al.er' => $nobody] as $typed => $notice) {
                self::assertSame($notice, $this->askOne('Anything for '.$typed.'?', self::call($tool, [$argument => $typed]))->notice, $argument.' '.$typed);
            }
        }
    }

    /**
     * **A deleted record is never answered with another one's figures.** Each deleted one here is a live one's name or code with an "s"
     * on the end, and only the live one has something to show, in all four lookups.
     *
     * *Mutations:* let the stock lookup try the shortened name when the typed one has no rows; look only among records that aren't
     * deleted, for items, suppliers or customers → red.
     */
    #[Test]
    public function aDeletedRecordIsNotAnsweredWithAnotherOne(): void
    {
        $warehouse = $this->seedWarehouse(self::TENANT_A, 'Main');
        $supplier = $this->seedSupplier(self::TENANT_A, 'Harbour Mill');
        $customer = $this->seedCustomer(self::TENANT_A, 'Harbour Mill');
        $item = $this->managedItem('SHIRT-10', '100', '0', $supplier, name: 'Linen shirt');
        $this->stock($item, $this->seedStorageLocation(self::TENANT_A, $warehouse, 'A-01'), '15');
        $this->onTheWay('PO-900001', $supplier, $warehouse, $item);
        $this->seedSalesOrderLine(self::TENANT_A, $this->seedSalesOrder(self::TENANT_A, 'SO-900001', $customer, $warehouse, SalesOrder::STATUS_CONFIRMED, '2026-02-01T10:00:00Z'), $item);
        $asked = [['item_stock', 'item', 'SHIRT-10S'], ['purchases_on_the_way', 'item', 'SHIRT-10S'], ['purchases_on_the_way', 'supplier', 'Harbour Mills'],
            ['sales_to_ship', 'item', 'SHIRT-10S'], ['sales_to_ship', 'customer', 'Harbour Mills'], ['items_to_reorder', 'supplier', 'Harbour Mills']];
        $rows = fn (): array => array_map(fn (array $ask): int => \count($this->askOne('Anything for '.$ask[2].'?', self::call($ask[0], [$ask[1] => $ask[2]]))->rows), $asked);

        $this->actAs(self::TENANT_A);
        self::assertSame([1, 1, 1, 1, 1, 1], $rows(), 'Control: while no record has the typed name, the shortened one is meant.');

        $this->archive('inventory_item', $this->managedItem('SHIRT-10S', name: 'Small cotton top'));
        $this->archive('supplier', $this->seedSupplier(self::TENANT_A, 'Harbour Mills'));
        $this->archive('customer', $this->seedCustomer(self::TENANT_A, 'Harbour Mills'));
        $this->actAs(self::TENANT_A);
        self::assertSame([0, 0, 0, 0, 0, 0], $rows());
        self::assertSame(AskNotice::NoItemMatches, $this->askOne('How many SHIRT-10S?', self::call('item_stock', ['item' => 'SHIRT-10S']))->notice);
    }

    /** @return list<string> the codes of the items it finds */
    private function items(string $typed): array
    {
        return array_column($this->askOne('How much '.$typed.' is there?', self::call('item_stock', ['item' => $typed]))->rows, 'sku');
    }
}
