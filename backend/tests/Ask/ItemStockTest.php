<?php

declare(strict_types=1);

namespace App\Tests\Ask;

use App\Modules\Ai\Application\AskBlock;
use App\Modules\Ai\Application\AskNotice;
use App\Modules\Ai\Application\Tool\StockRow;
use App\Modules\AuditLog\Application\Contract\AiPartOutcome;
use App\Modules\Sales\Infrastructure\Entity\SalesOrder;
use App\Tests\Support\FakeModelClient;
use PHPUnit\Framework\Attributes\Test;

/** "How many Gadgets do we have?" */
final class ItemStockTest extends AskToolTestCase
{
    /**
     * The same person gets the same figures from Ask and from the stock screen's list, added up for each warehouse: with quarantine,
     * an archived bin and an archived warehouse. The reorder answer counts only what can be picked, so it differs, and is right too.
     *
     * *Mutations:* leave quarantine out; use the pickable figure → red.
     */
    #[Test]
    public function itAddsUpWhatTheStockScreenLists(): void
    {
        $main = $this->seedWarehouse(self::TENANT_A, 'Main');
        $overflow = $this->seedWarehouse(self::TENANT_A, 'Overflow');
        $closed = $this->seedWarehouse(self::TENANT_A, 'Closed');
        $old = $this->seedStorageLocation(self::TENANT_A, $main, 'OLD-1');
        $item = $this->managedItem('WID-002', '100', '0', name: 'Gadget');
        $this->stock($item, $this->seedStorageLocation(self::TENANT_A, $main, 'A-02'), '13');
        $this->stock($item, $this->seedStorageLocation(self::TENANT_A, $main, 'QUA-1', 'quarantine'), '2');
        $this->stock($item, $old, '0.25');
        $this->stock($item, $this->seedStorageLocation(self::TENANT_A, $main, 'EMPTY-1'), '0');
        $this->stock($item, $this->seedStorageLocation(self::TENANT_A, $overflow, 'B-01'), '5');
        $this->stock($item, $this->seedStorageLocation(self::TENANT_A, $closed, 'C-01'), '1');
        $this->stock($this->managedItem('SPR-1', name: 'Sprocket'), $old, '7');
        $this->archive('storage_location', $old);
        $this->archive('warehouse', $closed);

        $this->actAs(self::TENANT_A);
        $this->send('GET', '/stock?inventory_item_id='.$item);
        self::assertSame(200, $this->httpStatus(), $this->responseContent());
        $listed = [];
        foreach ($this->json()['items'] as $row) {
            $listed[$row['warehouse']['name']] = bcadd($listed[$row['warehouse']['name']] ?? '0', $row['qty_on_hand'], 6);
        }
        ksort($listed);
        self::assertSame(['Closed' => '1.000000', 'Main' => '15.250000', 'Overflow' => '5.000000'], $listed, 'Control: what the screen lists.');

        $this->actAs(self::TENANT_A);
        [$stock, $reorder] = $this->ask('How many Gadgets, and what do I reorder?', self::call('item_stock', ['item' => 'Gadgets']), self::call('items_to_reorder'));

        self::assertSame($listed, array_column($stock->rows, 'onHand', 'warehouse'));
        self::assertSame([['WID-002', 'Gadget', 'EA']], array_values(array_unique(array_map(static fn (StockRow $row): array => [$row->sku, $row->itemName, $row->unit], $stock->rows), \SORT_REGULAR)));
        self::assertSame([1, 3, '21.250000', 'EA'], array_values((array) $stock->stock));
        self::assertSame([AskNotice::Found, AiPartOutcome::Answered, 3, false], [$stock->notice, $stock->part->outcome, $stock->part->rowCount, $stock->part->cutOff]);
        self::assertSame(['18.000000'], array_column($reorder->rows, 'onHandPickable'));
    }

    /** Nothing left isn't "no such item". *Mutation:* an inner join → red. */
    #[Test]
    public function anItemWithNothingOnHandIsOneRowOfNone(): void
    {
        $bin = $this->seedStorageLocation(self::TENANT_A, $this->seedWarehouse(self::TENANT_A, 'Main'), 'A-01');
        $this->stock($this->managedItem('TIE-1', name: 'Cable tie'), $bin, '0');
        $this->managedItem('GLU-1', name: 'Glue');
        $this->actAs(self::TENANT_A);

        foreach (['Cable tie' => 'TIE-1', 'glue' => 'GLU-1'] as $typed => $sku) {
            $block = $this->stockOf($typed);
            self::assertSame([[$sku, null, '0.000000']], array_map(static fn (StockRow $row): array => [$row->sku, $row->warehouse, $row->onHand], $block->rows));
            self::assertSame([AiPartOutcome::Answered, 1, 1, 0, false], [$block->part->outcome, $block->part->rowCount, $block->stock?->items, $block->stock?->warehouses, $block->stock?->isAnyOnHand()]);
        }
        $none = $this->stockOf('Gleu');
        self::assertSame([AskNotice::NoItemMatches, AiPartOutcome::NothingFound, 0, []], [$none->notice, $none->part->outcome, $none->part->rowCount, $none->rows]);
    }

    /**
     * A customer can send back an item that was deleted, and then it is on the shelf again.
     *
     * *Mutations:* list every archived item; list none → red.
     */
    #[Test]
    public function anArchivedItemIsListedOnlyWhileSomeOfItIsLeft(): void
    {
        $bin = $this->seedStorageLocation(self::TENANT_A, $this->seedWarehouse(self::TENANT_A, 'Main'), 'A-01');
        foreach (['LMP-1' => '4', 'LMP-2' => '3', 'LMP-3' => '0'] as $sku => $quantity) {
            $item = $this->managedItem($sku, name: 'Lamp '.$sku);
            $this->stock($item, $bin, $quantity);
            if ('LMP-1' !== $sku) {
                $this->archive('inventory_item', $item);
            }
        }
        $this->archive('inventory_item', $this->managedItem('LMP-4', name: 'Lamp LMP-4'));
        $this->actAs(self::TENANT_A);
        $block = $this->stockOf('lamp');

        self::assertSame(['LMP-1' => '4.000000', 'LMP-2' => '3.000000'], array_column($block->rows, 'onHand', 'sku'));
        self::assertSame([2, 2], [$block->part->rowCount, $block->stock?->items]);
        self::assertSame(AskNotice::NoItemMatches, $this->stockOf('LMP-3')->notice, 'It is as good as gone.');
    }

    /** The total is of everything that matched, the rows that aren't sent included: it decides whether the caution is said. */
    #[Test]
    public function twentyFiveRowsAreShownAndTheTotalCoversTheRest(): void
    {
        for ($i = 1; $i <= 26; ++$i) {
            $last = $this->managedItem(\sprintf('M-%02d', $i), name: 'Mug '.$i);
        }
        $this->actAs(self::TENANT_A);
        $none = $this->stockOf('mug');
        self::assertCount(25, $none->rows);
        self::assertSame([26, true, 26, false], [$none->part->rowCount, $none->part->cutOff, $none->stock?->items, $none->stock?->isAnyOnHand()]);

        $this->stock($last, $this->seedStorageLocation(self::TENANT_A, $this->seedWarehouse(self::TENANT_A, 'Main'), 'A-01'), '1');
        $this->actAs(self::TENANT_A);
        $some = $this->stockOf('mug');
        self::assertSame(['0.000000'], array_values(array_unique(array_column($some->rows, 'onHand'))), 'Control: the one with stock is the 26th.');
        self::assertTrue($some->stock?->isAnyOnHand());
    }

    /**
     * What Ask says and sends doesn't show whether the stock is in quarantine or promised to somebody: the figures are the same, so
     * the whole answer is. Asked over HTTP, because the caution and the link are part of it.
     *
     * *Mutations:* build the caution from the data; add the location's code to a row → red.
     */
    #[Test]
    public function theAnswerDoesNotShowWhatKindOfStockItIs(): void
    {
        $this->owner()->executeStatement('TRUNCATE ai_budget_day');
        $warehouse = $this->seedWarehouse(self::TENANT_A, 'Main');
        $bodies = [];
        foreach (['neither' => ['bin', false], 'quarantine' => ['quarantine', false], 'promised' => ['bin', true], 'both' => ['quarantine', true]] as $case => [$kind, $isPromised]) {
            $item = $this->managedItem('ZQX-1', name: 'Vase');
            $this->stock($item, $this->seedStorageLocation(self::TENANT_A, $warehouse, 'BINCODE-'.$case, $kind), '6');
            if ($isPromised) {
                $this->seedSalesOrderLine(self::TENANT_A, $this->seedSalesOrder(self::TENANT_A, self::freshNumber('SO'), null, $warehouse, SalesOrder::STATUS_CONFIRMED, '2026-01-02T10:00:00Z'), $item, quantity: '6.000000');
            }
            $this->actAs(self::TENANT_A, ['ai_assistant.use', 'inventory_item.view', 'stock_level.view']);
            $model = self::getContainer()->get(FakeModelClient::class);
            \assert($model instanceof FakeModelClient);
            $model->willCall(self::call('item_stock', ['item' => 'vase']));
            $this->send('POST', '/ai/ask', ['question' => 'How many vases do we have? Any vase?']);
            self::assertSame(200, $this->httpStatus(), $this->responseContent());
            $bodies[$case] = $this->responseContent();
            $this->executeAsOwnerForTenant(self::TENANT_A, 'UPDATE stock_level SET qty_on_hand = 0');
            $this->insertAsOwnerForTenant(self::TENANT_A, "UPDATE inventory_item SET sku = ?, name = 'Used' WHERE id = ?::uuid", ['USED-'.$case, $item]);
        }

        self::assertCount(1, array_unique($bodies));
        $part = json_decode($bodies['both'], true, flags: \JSON_THROW_ON_ERROR)['parts'][0];
        self::assertSame(['6 EA on hand, in 1 warehouse.', AskWordingTest::STOCK_LINE, 'items'], [$part['answer'], $part['note'], $part['link']]);
        self::assertStringNotContainsString('BINCODE', $bodies['both']);
        self::assertDoesNotMatchRegularExpression('/available|reserved|pickable|location|place_status|archived/i', $bodies['both']);
        // The fixed line is the one place that says "quarantine", and it says it whether or not there is any.
        self::assertStringNotContainsStringIgnoringCase('quarantine', str_replace(AskWordingTest::STOCK_LINE, '', $bodies['both']));
    }

    private function stockOf(string $typed): AskBlock
    {
        return $this->askOne('How much '.$typed.' is there?', self::call('item_stock', ['item' => $typed]));
    }
}
