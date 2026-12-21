<?php

declare(strict_types=1);

namespace App\Tests\Api;

use App\Modules\Sales\Infrastructure\Entity\SalesOrder;
use App\Modules\UserManagement\Domain\DefaultRoles;
use App\Platform\Http\Idempotency\IdempotencyKeyGuard;
use PHPUnit\Framework\Attributes\Test;
use Symfony\Component\Uid\Uuid;

/**
 * **BK-49 — every sales line serves its item's current unit beside a reference that does not** (`docs/session13/bk49-red.md`
 * M-1; `SECURITY_MODEL.md` PC-9's second and tenth exceptions).
 *
 * `SalesOrderLine`, `PickList.lines[]` and `Fulfilment.lines[]` carry `unit_of_measure_code` on every serving response:
 * `CreateSalesOrderLine`, `UpdateSalesOrderLine`, `RestoreSalesOrderLine`, `ListSalesOrderLines` (live and archived),
 * `GetPickList`, `CreateFulfilment`, `GetFulfilment` and `ListFulfilments`. Two items in two units, neither the `EA` that
 * `seedItem()` gives, so a hard-coded, defaulted or crossed unit cannot pass.
 *
 * Everything goes THROUGH THE API as the default roles that do the work; only the fixture rows and, in the second test, the
 * archiving of the items are written as the owner.
 */
final class SalesLineUnitTest extends PurchaseOrderTestCase
{
    use InvoiceFixtures;

    #[Test]
    public function everySalesLineServesItsItemsUnitBesideAReferenceThatDoesNot(): void
    {
        $w = $this->stockedWorld();

        $this->actAsRole(DefaultRoles::SALES_REP);
        $order = $this->raise($w, [$w['kg']]);
        $lines = '/sales-orders/'.$order.'/lines';

        $this->send('POST', $lines, ['inventory_item_id' => $w['box'], 'quantity' => '4', 'unit_price' => '2'], self::key());
        $this->assertStatus(201, 'CreateSalesOrderLine');
        $line = (string) $this->json()['id'];
        $this->assertUnits($w, 'CreateSalesOrderLine', [$this->json()]);

        $this->send('PATCH', $lines.'/'.$line, ['quantity' => '5']);
        $this->assertStatus(200, 'UpdateSalesOrderLine');
        $this->assertUnits($w, 'UpdateSalesOrderLine', [$this->json()]);

        // The archived view is read while the line IS archived: after the restore it is empty and would prove nothing.
        $this->send('DELETE', $lines.'/'.$line);
        $this->assertStatus(204, 'DeleteSalesOrderLine');
        $this->send('GET', $lines.'?archived=true');
        $this->assertStatus(200, 'ListSalesOrderLines (archived)');
        self::assertSame(['BOX'], array_column($this->json()['items'], 'unit_of_measure_code'), 'The deleted line lost its unit.');
        $this->assertUnits($w, 'ListSalesOrderLines (archived)', $this->json()['items']);

        $this->send('POST', $lines.'/'.$line.'/restoration');
        $this->assertStatus(200, 'RestoreSalesOrderLine');
        $this->assertUnits($w, 'RestoreSalesOrderLine', [$this->json()]);

        $this->send('GET', $lines);
        $this->assertStatus(200, 'ListSalesOrderLines');
        $this->assertUnits($w, 'ListSalesOrderLines', $this->json()['items'], both: true);

        $this->confirm($order);

        $this->actAsRole(DefaultRoles::WAREHOUSE_OPERATOR);
        $this->send('GET', '/sales-orders/'.$order.'/pick-list');
        $this->assertStatus(200, 'GetPickList');
        $picks = $this->json()['lines'];
        $this->assertUnits($w, 'GetPickList', $picks, both: true);

        $shipment = $this->ship($w, $order, $picks);
        $this->assertUnits($w, 'CreateFulfilment', $this->json()['lines'], both: true);

        $this->send('GET', '/fulfilments/'.$shipment);
        $this->assertStatus(200, 'GetFulfilment');
        $this->assertUnits($w, 'GetFulfilment', $this->json()['lines'], both: true);

        $this->send('GET', '/fulfilments');
        $this->assertStatus(200, 'ListFulfilments');
        self::assertSame([$shipment], array_column($this->json()['items'], 'id'));
        $this->assertUnits($w, 'ListFulfilments', $this->json()['items'][0]['lines'], both: true);
    }

    /** The joins name no `deleted_at` and no status: what was ordered and shipped keeps its unit whatever happened since. */
    #[Test]
    public function anArchivedItemAndACancelledOrderKeepTheirLinesUnits(): void
    {
        $w = $this->stockedWorld();

        $this->actAsRole(DefaultRoles::SALES_REP);
        $order = $this->raise($w, [$w['kg'], $w['box']]);
        $this->confirm($order);

        $this->actAsRole(DefaultRoles::WAREHOUSE_OPERATOR);
        $this->send('GET', '/sales-orders/'.$order.'/pick-list');
        $this->assertStatus(200, 'Fixture: GetPickList');
        $shipment = $this->ship($w, $order, $this->json()['lines']);

        $this->actAsRole(DefaultRoles::SALES_REP);
        $this->send('POST', '/sales-orders/'.$order.'/cancellation', ['reason' => 'The customer took what shipped.']);
        $this->assertStatus(200, 'Fixture: the cancellation');
        self::assertSame(SalesOrder::STATUS_CANCELLED, $this->json()['status']);
        $this->executeAsOwnerForTenant(self::TENANT_A, 'UPDATE inventory_item SET deleted_at = now() WHERE id IN (?::uuid, ?::uuid)', [$w['kg'], $w['box']]);

        $this->send('GET', '/sales-orders/'.$order.'/lines');
        $this->assertStatus(200, 'ListSalesOrderLines');
        $this->assertUnits($w, 'ListSalesOrderLines', $this->json()['items'], both: true);

        $this->actAsRole(DefaultRoles::WAREHOUSE_OPERATOR);
        $this->send('GET', '/sales-orders/'.$order.'/pick-list');
        $this->assertStatus(200, 'GetPickList');
        $this->assertUnits($w, 'GetPickList', $this->json()['lines'], both: true);
        $this->send('GET', '/fulfilments/'.$shipment);
        $this->assertStatus(200, 'GetFulfilment');
        $this->assertUnits($w, 'GetFulfilment', $this->json()['lines'], both: true);
    }

    /**
     * A customer with a shipping address, a warehouse, one bin, and 10 of each of two items in it: `kg` in KG, `box` in BOX.
     *
     * @return array{customer: string, address: string, warehouse: string, bin: string, kg: string, box: string}
     */
    private function stockedWorld(): array
    {
        $customer = $this->seedCustomer(self::TENANT_A, 'Unit Retail');
        $warehouse = $this->seedWarehouse(self::TENANT_A, 'WH Units');
        $bin = $this->seedStorageLocation(self::TENANT_A, $warehouse, 'A-01');
        $items = [];
        foreach (['kg' => 'KG', 'box' => 'BOX'] as $key => $unit) {
            $items[$key] = $this->seedItem(self::TENANT_A, 'SKU-UNIT-'.$unit);
            $this->executeAsOwnerForTenant(self::TENANT_A, 'UPDATE inventory_item SET unit_of_measure_code = ? WHERE id = ?::uuid', [$unit, $items[$key]]);
            $this->insertAsOwnerForTenant(self::TENANT_A,
                'INSERT INTO stock_level (id, tenant_id, inventory_item_id, storage_location_id, qty_on_hand) VALUES (?::uuid, ?::uuid, ?::uuid, ?::uuid, 10)',
                [Uuid::v4()->toRfc4122(), self::TENANT_A, $items[$key], $bin]);
        }

        return [
            'customer' => $customer,
            'address' => $this->seedCustomerAddress(self::TENANT_A, $customer),
            'warehouse' => $warehouse,
            'bin' => $bin,
            'kg' => $items['kg'],
            'box' => $items['box'],
        ];
    }

    /**
     * @param array<string, string> $w
     * @param list<string>          $items
     */
    private function raise(array $w, array $items): string
    {
        $this->send('POST', '/sales-orders', [
            'customer_id' => $w['customer'], 'warehouse_id' => $w['warehouse'], 'currency_code' => 'EUR', 'ship_to_address_id' => $w['address'],
            'lines' => array_map(static fn (string $item): array => ['inventory_item_id' => $item, 'quantity' => '4', 'unit_price' => '2'], $items),
        ], self::key());
        $this->assertStatus(201, 'Fixture: the order');

        return (string) $this->json()['id'];
    }

    private function confirm(string $order): void
    {
        $this->send('POST', '/sales-orders/'.$order.'/confirmation');
        $this->assertStatus(200, 'Fixture: the confirmation');
    }

    /**
     * Ships 1 of every picked line, so the order is left partly shipped. The response body is left for the caller to read.
     *
     * @param array<string, string>      $w
     * @param list<array<string, mixed>> $picks
     */
    private function ship(array $w, string $order, array $picks): string
    {
        $this->send('POST', '/sales-orders/'.$order.'/fulfilments', ['lines' => array_map(static fn (array $pick): array => [
            'sales_order_line_id' => $pick['sales_order_line']['id'], 'quantity' => '1', 'storage_location_id' => $w['bin'],
        ], $picks)], self::key());
        $this->assertStatus(201, 'CreateFulfilment');

        return (string) $this->json()['id'];
    }

    /**
     * Each line serves the unit of ITS item, and the item reference stays `{id, sku, name}` (PC-15).
     *
     * @param array<string, string>      $w
     * @param list<array<string, mixed>> $lines
     */
    private function assertUnits(array $w, string $operation, array $lines, bool $both = false): void
    {
        self::assertNotSame([], $lines, $operation.' serves no line, so nothing was compared.');
        $unitOf = [$w['kg'] => 'KG', $w['box'] => 'BOX'];
        $seen = [];
        foreach ($lines as $line) {
            self::assertSame(['id', 'sku', 'name'], array_keys($line['inventory_item']), $operation.': the line\'s item reference grew (PC-15).');
            self::assertSame($unitOf[$line['inventory_item']['id']], $line['unit_of_measure_code'] ?? null, $operation.': the line does not serve its item\'s unit.');
            $seen[$line['unit_of_measure_code']] = true;
        }
        if ($both) {
            self::assertCount(2, $seen, $operation.' does not serve both items\' lines, so a crossed unit would not be seen.');
        }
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
