<?php

declare(strict_types=1);

namespace App\Tests\Api;

use App\Modules\UserManagement\Domain\DefaultRoles;
use App\Platform\Http\Idempotency\IdempotencyKeyGuard;
use PHPUnit\Framework\Attributes\Test;
use Symfony\Component\Uid\Uuid;

/**
 * **BK-41 and BK-42 — every stock movement and every stock row serves its item's current unit beside a reference that does
 * not** (`docs/session13/bk49-design.md`; `SECURITY_MODEL.md` PC-9's eleventh exception).
 *
 * Read as `warehouse_operator`, over two items in two units in one bin, neither the `EA` that `seedItem()` gives, so a
 * hard-coded, defaulted or crossed unit cannot pass. The exports are the lists in CSV, so they carry the unit as a column.
 */
final class StockRowUnitTest extends PurchaseOrderTestCase
{
    use ExportTestSupport;
    use InvoiceFixtures;

    #[Test]
    public function everyStockRowServesItsItemsUnitBesideAReferenceThatDoesNot(): void
    {
        $w = $this->stockedWorld();
        $this->actAsRole(DefaultRoles::WAREHOUSE_OPERATOR);

        $this->send('POST', '/stock-movements/adjustments', [
            'inventory_item_id' => $w['kg'], 'storage_location_id' => $w['bin'], 'counted_quantity' => '7', 'version' => 1, 'note' => 'Recount',
        ], self::key());
        $this->assertStatus(201, 'CreateStockAdjustment');
        $movement = (string) $this->json()['id'];
        $this->assertUnits($w, 'CreateStockAdjustment', [$this->json()]);

        $this->send('POST', '/stock-movements/transfers', [
            'inventory_item_id' => $w['box'], 'source_storage_location_id' => $w['bin'], 'destination_storage_location_id' => $w['other'], 'quantity' => '4',
        ], self::key());
        $this->assertStatus(201, 'CreateStockTransfer');
        $this->assertUnits($w, 'CreateStockTransfer', [$this->json()]);

        $this->send('GET', '/stock-movements/'.$movement);
        $this->assertStatus(200, 'GetStockMovement');
        $this->assertUnits($w, 'GetStockMovement', [$this->json()]);

        $this->send('GET', '/stock-movements');
        $this->assertStatus(200, 'ListStockMovements');
        $this->assertUnits($w, 'ListStockMovements', $this->json()['items'], both: true);

        $this->send('GET', '/stock?storage_location_id='.$w['bin']);
        $this->assertStatus(200, 'ListStockLevels (one bin)');
        $this->assertUnits($w, 'ListStockLevels (one bin)', $this->json()['items'], both: true);

        $this->send('GET', '/stock?inventory_item_id='.$w['box']);
        $this->assertStatus(200, 'ListStockLevels (one item)');
        self::assertCount(2, $this->json()['items'], 'Fixture: the transfer left the item in two bins.');
        $this->assertUnits($w, 'ListStockLevels (one item)', $this->json()['items']);
    }

    /** The joins name no `deleted_at`: stock of an archived item keeps its unit, on the screen's lists and in the exports. */
    #[Test]
    public function theStockExportsCarryTheUnitAndAnArchivedItemKeepsIt(): void
    {
        $w = $this->stockedWorld();
        $this->actAsRole(DefaultRoles::WAREHOUSE_OPERATOR);
        foreach (['kg', 'box'] as $item) {
            $this->send('POST', '/stock-movements/adjustments', [
                'inventory_item_id' => $w[$item], 'storage_location_id' => $w['bin'], 'counted_quantity' => '7', 'version' => 1, 'note' => 'Recount',
            ], self::key());
            $this->assertStatus(201, 'Fixture: the count of '.$item);
        }
        $this->executeAsOwnerForTenant(self::TENANT_A, 'UPDATE inventory_item SET deleted_at = now() WHERE id IN (?::uuid, ?::uuid)', [$w['kg'], $w['box']]);

        $this->send('GET', '/stock-movements');
        $this->assertStatus(200, 'ListStockMovements');
        $this->assertUnits($w, 'ListStockMovements', $this->json()['items'], both: true);
        $this->send('GET', '/stock?storage_location_id='.$w['bin']);
        $this->assertStatus(200, 'ListStockLevels');
        $this->assertUnits($w, 'ListStockLevels', $this->json()['items'], both: true);

        $this->assertExportedUnits($w, ['resource' => 'stock_movement']);
        $this->assertExportedUnits($w, ['resource' => 'stock_level', 'filters' => ['storage_location_id' => $w['bin']]]);
    }

    /** The three marks are the stock file's last columns, so a file read by column position still reads; a quarantined row carries its mark. */
    #[Test]
    public function theStockExportEndsWithWhetherThePlaceIsInQuarantineOrArchived(): void
    {
        $w = $this->stockedWorld();
        $warehouse = $this->seedWarehouse(self::TENANT_A, 'WH Marks');
        $held = $this->seedStorageLocation(self::TENANT_A, $warehouse, 'Q-01', 'quarantine');
        $this->insertAsOwnerForTenant(self::TENANT_A,
            'INSERT INTO stock_level (id, tenant_id, inventory_item_id, storage_location_id, qty_on_hand, version) VALUES (?::uuid, ?::uuid, ?::uuid, ?::uuid, 3, 1)',
            [Uuid::v4()->toRfc4122(), self::TENANT_A, $w['kg'], $held]);
        $this->actAsRole(DefaultRoles::WAREHOUSE_OPERATOR);

        $this->export(['resource' => 'stock_level', 'filters' => ['inventory_item_id' => $w['kg']]]);
        $rows = $this->exportRows();
        $header = array_shift($rows) ?? [];
        self::assertSame(['version', 'place_status.quarantine', 'place_status.location_archived', 'place_status.warehouse_archived'], \array_slice($header, -4));

        $code = array_search('storage_location.code', $header, true);
        self::assertIsInt($code);
        $marks = [];
        foreach ($rows as $row) {
            $marks[$row[$code]] = \array_slice($row, -3);
        }
        self::assertSame(['A-01' => ['false', 'false', 'false'], 'Q-01' => ['true', 'false', 'false']], $marks);
    }

    /**
     * One warehouse, two bins, and 10 of each of two items in the first: `kg` in KG, `box` in BOX.
     *
     * @return array{bin: string, other: string, kg: string, box: string}
     */
    private function stockedWorld(): array
    {
        $warehouse = $this->seedWarehouse(self::TENANT_A, 'WH Units');
        $bin = $this->seedStorageLocation(self::TENANT_A, $warehouse, 'A-01');
        $items = [];
        foreach (['kg' => 'KG', 'box' => 'BOX'] as $key => $unit) {
            $items[$key] = $this->seedItem(self::TENANT_A, 'SKU-UNIT-'.$unit);
            $this->executeAsOwnerForTenant(self::TENANT_A, 'UPDATE inventory_item SET unit_of_measure_code = ? WHERE id = ?::uuid', [$unit, $items[$key]]);
            $this->insertAsOwnerForTenant(self::TENANT_A,
                'INSERT INTO stock_level (id, tenant_id, inventory_item_id, storage_location_id, qty_on_hand, version) VALUES (?::uuid, ?::uuid, ?::uuid, ?::uuid, 10, 1)',
                [Uuid::v4()->toRfc4122(), self::TENANT_A, $items[$key], $bin]);
        }

        return ['bin' => $bin, 'other' => $this->seedStorageLocation(self::TENANT_A, $warehouse, 'B-01'), 'kg' => $items['kg'], 'box' => $items['box']];
    }

    /**
     * Each row serves the unit of ITS item, and the item reference stays `{id, sku, name}` (PC-15).
     *
     * @param array<string, string>      $w
     * @param list<array<string, mixed>> $rows
     */
    private function assertUnits(array $w, string $operation, array $rows, bool $both = false): void
    {
        self::assertNotSame([], $rows, $operation.' serves no row, so nothing was compared.');
        $unitOf = [$w['kg'] => 'KG', $w['box'] => 'BOX'];
        $seen = [];
        foreach ($rows as $row) {
            self::assertSame(['id', 'sku', 'name'], array_keys($row['inventory_item']), $operation.': the row\'s item reference grew (PC-15).');
            self::assertSame($unitOf[$row['inventory_item']['id']], $row['unit_of_measure_code'] ?? null, $operation.': the row does not serve its item\'s unit.');
            $seen[$row['unit_of_measure_code']] = true;
        }
        if ($both) {
            self::assertCount(2, $seen, $operation.' does not serve both items\' rows, so a crossed unit would not be seen.');
        }
    }

    /**
     * @param array<string, string> $w
     * @param array<string, mixed>  $request
     */
    private function assertExportedUnits(array $w, array $request): void
    {
        $this->export($request);
        $rows = $this->exportRows();
        $header = array_shift($rows) ?? [];
        self::assertCount(1, array_keys($header, 'unit_of_measure_code', true), $request['resource'].': the export must have exactly one unit column.');
        $unit = array_search('unit_of_measure_code', $header, true);
        $item = array_search('inventory_item.id', $header, true);
        self::assertIsInt($item, $request['resource'].': the export has no inventory_item.id column to match rows by.');

        $units = [];
        foreach ($rows as $row) {
            $units[$row[$item]] = $row[$unit];
        }
        ksort($units);
        $expected = [$w['kg'] => 'KG', $w['box'] => 'BOX'];
        ksort($expected);
        self::assertSame($expected, $units, $request['resource'].': the exported rows do not carry their items\' units.');
    }

    private function assertStatus(int $status, string $what): void
    {
        self::assertSame($status, $this->httpStatus(), $what.'. '.(string) $this->client()->getResponse()->getContent());
    }

    /** @return array<string, string> */
    private static function key(): array
    {
        return [IdempotencyKeyGuard::HEADER => Uuid::v4()->toRfc4122()];
    }
}
