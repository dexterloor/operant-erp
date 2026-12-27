<?php

declare(strict_types=1);

namespace App\Tests\Ask;

use App\Modules\Ai\Application\AskNotice;
use App\Modules\Ai\Application\Tool\ReorderRow;
use App\Modules\AuditLog\Application\Contract\AiPartOutcome;
use App\Modules\Purchasing\Infrastructure\Entity\PurchaseOrder;
use App\Tests\Api\ReorderSuggestionTest;
use PHPUnit\Framework\Attributes\Test;

/** "What do I need to reorder?" */
final class ItemsToReorderTest extends AskToolTestCase
{
    /**
     * The same person gets the same items and figures from Ask and from the reorder screen's list: every case of the rule at once,
     * with stock that doesn't count (quarantine, an archived bin, an archived warehouse).
     *
     * *Mutations:* sum every bin, or skip the minimum order → red.
     */
    #[Test]
    public function itSaysWhatTheScreenSays(): void
    {
        $northwind = $this->seedSupplier(self::TENANT_A, 'Northwind');
        $gone = $this->seedSupplier(self::TENANT_A, 'Gone Ltd');
        $warehouse = $this->seedWarehouse(self::TENANT_A, 'Main');
        $bin = $this->seedStorageLocation(self::TENANT_A, $warehouse, 'BIN-1');
        $quarantine = $this->seedStorageLocation(self::TENANT_A, $warehouse, 'QUA-1', 'quarantine');
        $oldBin = $this->seedStorageLocation(self::TENANT_A, $warehouse, 'OLD-1');
        $oldWarehouse = $this->seedWarehouse(self::TENANT_A, 'Old');
        $closedBin = $this->seedStorageLocation(self::TENANT_A, $oldWarehouse, 'CLO-1');

        $this->managedItem('R-01', '10', '0', $northwind);
        $minimum = $this->managedItem('R-02', '10', '5', $northwind);
        $this->seedSupplierProduct(self::TENANT_A, $northwind, $minimum, 12);
        $this->insertAsOwnerForTenant(self::TENANT_A, 'UPDATE supplier_product SET min_order_quantity = 40 WHERE inventory_item_id = ?::uuid', [$minimum]);
        $archivedSupplier = $this->managedItem('R-03', '4', '0', $gone);
        $this->seedSupplierProduct(self::TENANT_A, $gone, $archivedSupplier, 3);
        $elsewhere = $this->managedItem('R-04', '6', '2');
        $this->stock($elsewhere, $quarantine, '100');
        $this->stock($elsewhere, $oldBin, '100');
        $this->stock($elsewhere, $closedBin, '100');
        $this->stock($elsewhere, $bin, '1.5');
        $partly = $this->managedItem('R-05', '20', '0');
        $this->onTheWay('PO-900001', $northwind, $warehouse, $partly, quantity: '9', received: '4', status: PurchaseOrder::STATUS_PARTIALLY_RECEIVED);
        $covered = $this->managedItem('R-06', '5', '0');
        $this->onTheWay('PO-900002', $northwind, $warehouse, $covered, quantity: '6');
        $enough = $this->managedItem('R-07', '5', '0');
        $this->stock($enough, $bin, '6');
        $this->managedItem('R-08');
        $quantityOnly = $this->managedItem('R-09', '0', '7');
        $this->archive('inventory_item', $this->managedItem('R-10', '5', '5'));
        $this->archive('supplier', $gone);
        $this->archive('storage_location', $oldBin);
        $this->archive('warehouse', $oldWarehouse);

        $this->actAs(self::TENANT_A, ReorderSuggestionTest::DETAIL_CODES);
        $this->send('GET', '/forecast/reorder');
        self::assertSame(200, $this->httpStatus(), $this->responseContent());
        $screen = array_map(static fn (array $row): array => [
            $row['inventory_item']['sku'], $row['inventory_item']['name'], $row['unit_of_measure_code'], $row['qty_on_hand_total'], $row['qty_on_order'],
            $row['reorder_point'], $row['reorder_quantity'], $row['suggested_quantity'], $row['preferred_supplier']['name'] ?? null, $row['lead_time_days'],
        ], $this->json()['items']);

        $this->actAs(self::TENANT_A, ReorderSuggestionTest::DETAIL_CODES);
        $block = $this->askOne('What do I need to reorder?', self::call('items_to_reorder'));

        self::assertSame(['R-01', 'R-02', 'R-03', 'R-04', 'R-05', 'R-09'], array_column($screen, 0), 'Control: the screen lists these six.');
        self::assertSame($screen, array_map(static fn (ReorderRow $row): array => array_values((array) $row), $block->rows));
        self::assertSame([AskNotice::Found, AiPartOutcome::Answered, 6, false], [$block->notice, $block->part->outcome, $block->part->rowCount, $block->part->cutOff]);
        self::assertSame('1.500000', $block->rows[3]->onHandPickable, 'Stock in quarantine or in an archived place was counted.');
        self::assertSame('40.000000', $block->rows[1]->suggestedQuantity);
        self::assertNull($block->rows[2]->preferredSupplier, 'An archived supplier was suggested.');
        self::assertNotSame('', $quantityOnly);
    }

    #[Test]
    public function oneSuppliersItemsByNameByCodeAndInThePlural(): void
    {
        $widgets = $this->seedSupplier(self::TENANT_A, 'Blue Widget Company');
        $other = $this->seedSupplier(self::TENANT_A, 'Northwind');
        $this->managedItem('W-1', '5', '0', $widgets);
        $this->managedItem('N-1', '5', '0', $other);
        $this->managedItem('X-1', '5', '0');
        $code = (string) $this->fetchAsOwnerForTenant(self::TENANT_A, 'SELECT code FROM supplier WHERE id = ?::uuid', [$widgets])[0]['code'];
        $this->actAs(self::TENANT_A);

        foreach (['blue widget', 'WIDGETS', strtolower($code)] as $typed) {
            $block = $this->askOne('Reorder from '.$typed.'?', self::call('items_to_reorder', ['supplier' => $typed]));
            self::assertSame(['W-1'], array_column($block->rows, 'sku'), $typed);
            self::assertSame(['supplier' => $typed], $block->part->typedFilters, 'What was typed is recorded, never the stored name.');
        }
    }

    #[Test]
    public function anUnknownSupplierIsToldApartFromOneWithNothingToReorder(): void
    {
        $this->seedSupplier(self::TENANT_A, 'Northwind');
        $old = $this->seedSupplier(self::TENANT_A, 'Archived Ltd');
        $this->managedItem('A-1', '5', '0', $old);
        $this->archive('supplier', $old);
        $this->actAs(self::TENANT_A);
        $ask = fn (string $typed): array => [
            ($block = $this->askOne('Reorder from '.$typed.'?', self::call('items_to_reorder', ['supplier' => $typed])))->notice,
            $block->part->outcome, $block->part->rowCount, $block->rows,
        ];

        self::assertSame([AskNotice::NoSupplierMatches, AiPartOutcome::NothingFound, 0, []], $ask('Nortwind'));
        self::assertSame([AskNotice::NothingMatches, AiPartOutcome::NothingFound, 0, []], $ask('Northwind'));
        self::assertSame([AskNotice::NothingMatches, AiPartOutcome::NothingFound, 0, []], $ask('Archived Ltd'), 'An archived supplier exists, and is never suggested.');
        self::assertSame(AskNotice::NoSupplierMatches, $ask('%')[0], '% was read as "anything".');
        self::assertSame(AskNotice::NoSupplierMatches, $ask('N_rthwind')[0], '_ was read as "any letter".');
    }

    /**
     * *Mutations:* try the name without its "s" whenever nothing is found; leave out the end of the word → red.
     */
    #[Test]
    public function aSupplierThatExistsIsNeverSwappedForAnother(): void
    {
        $this->seedSupplier(self::TENANT_A, 'Atlas');
        $this->managedItem('A-1', '5', '0', $this->seedSupplier(self::TENANT_A, 'Atlantic Foods'));
        $coded = $this->seedSupplier(self::TENANT_A, 'Northwind Supplies');
        $this->insertAsOwnerForTenant(self::TENANT_A, "UPDATE supplier SET code = 'NWS' WHERE id = ?::uuid", [$coded]);
        $this->actAs(self::TENANT_A);
        $ask = fn (string $typed): array => [
            ($block = $this->askOne('Reorder from '.$typed.'?', self::call('items_to_reorder', ['supplier' => $typed])))->notice, array_column($block->rows, 'sku'),
        ];

        self::assertSame([AskNotice::NothingMatches, []], $ask('Atlas'));
        self::assertSame([AskNotice::NothingMatches, []], $ask('NWS'), 'The supplier exists by its code.');
        self::assertSame([AskNotice::Found, ['A-1']], $ask('Atlantic'), 'Control.');
        self::assertSame([AskNotice::NoSupplierMatches, []], $ask('Nobodys'));
        self::assertSame([AskNotice::NoSupplierMatches, []], $ask('Atlants'), 'The shortened form was found inside a longer word.');
    }

    #[Test]
    public function twentyFiveRowsAreShownAndAllAreCounted(): void
    {
        for ($i = 1; $i <= 26; ++$i) {
            $this->managedItem(\sprintf('M-%02d', $i), '5');
        }
        $this->actAs(self::TENANT_A);
        $block = $this->askOne('What do I reorder?', self::call('items_to_reorder'));

        self::assertCount(25, $block->rows);
        self::assertSame([26, true, 'M-01', 'M-25'], [$block->part->rowCount, $block->part->cutOff, $block->rows[0]->sku, $block->rows[24]->sku]);
    }
}
