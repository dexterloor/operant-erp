<?php

declare(strict_types=1);

namespace App\Tests\Api;

use App\Modules\Sales\Infrastructure\Entity\SalesOrder;
use App\Modules\UserManagement\Domain\DefaultRoles;
use Symfony\Component\Uid\Uuid;

/**
 * **An order line shipped from several locations** (BK-71), for the credit tests and the race beside the holder harness.
 * Needs `InvoiceFixtures` and `CreditNoteFixtures`.
 *
 * @phpstan-require-extends PurchaseOrderTestCase
 */
trait SplitShipmentFixtures
{
    /**
     * An order whose every line ships `$parts`, one quantity from each location, in one shipment; invoiced unless
     * `$issue` is false. `lines[n]` is part `n` of order line 1, then of order line 2. `$again` ships that much more of
     * order line 1 in a second, uninvoiced shipment, returned as `again`. The shipper is a warehouse operator.
     *
     * @param list<string> $parts
     *
     * @return array<string, mixed>
     */
    protected function split(string $tag, array $parts = ['5', '5'], string $price = '10.0000', bool $issue = true, int $orderLines = 1, ?string $again = null): array
    {
        $t = self::TENANT_A;
        $this->actAs($t);
        $warehouse = $this->seedWarehouse($t, 'WH '.$tag);
        $order = $this->seedSalesOrder($t, self::freshNumber('SO'), $this->seedCustomer($t, 'Customer '.$tag), $warehouse, SalesOrder::STATUS_CONFIRMED, '2026-09-20T10:00:00Z');
        $item = $this->seedItem($t, 'SKU-'.$tag);
        $shipped = array_reduce($parts, static fn (string $sum, string $q): string => bcadd($sum, $q, 6), $again ?? '0');
        $lines = [];
        for ($n = 1; $n <= $orderLines; ++$n) {
            $lines[] = $this->seedSalesOrderLine($t, $order, $item, lineNumber: $n, quantity: $shipped, unitPrice: $price);
        }
        $bins = [];
        foreach (array_keys($parts) as $part) {
            $bins[] = $bin = Uuid::v4()->toRfc4122();
            $this->insertAsOwnerForTenant($t, "INSERT INTO storage_location (id, tenant_id, warehouse_id, code, kind) VALUES (?::uuid, ?::uuid, ?::uuid, ?, 'bin')", [$bin, $t, $warehouse, \sprintf('%s-01', \chr(65 + $part))]);
            $this->insertAsOwnerForTenant($t, 'INSERT INTO stock_level (id, tenant_id, inventory_item_id, storage_location_id, qty_on_hand) VALUES (?::uuid, ?::uuid, ?::uuid, ?::uuid, 100)', [Uuid::v4()->toRfc4122(), $t, $item, $bin]);
        }
        $shipper = $this->actAsRole(DefaultRoles::WAREHOUSE_OPERATOR);
        $wanted = [];
        foreach ($lines as $line) {
            foreach ($parts as $part => $quantity) {
                $wanted[] = [$line, $quantity, $bins[$part]];
            }
        }
        $i = $this->ship($order, $wanted) + ['shipper' => $shipper];
        if (null !== $again) {
            $i['again'] = $this->ship($order, [[$lines[0], $again, $bins[0]]]) + ['shipper' => $shipper];
        }

        return $issue ? $this->issueOn($i) : $i;
    }

    /**
     * @param list<array{0: string, 1: string, 2: string}> $wanted `[order line, quantity, location]`
     *
     * @return array<string, mixed> with `lines` and `bins` in the order of `$wanted`
     */
    protected function ship(string $order, array $wanted): array
    {
        $this->send('POST', '/sales-orders/'.$order.'/fulfilments', ['lines' => array_map(
            static fn (array $w): array => ['sales_order_line_id' => $w[0], 'quantity' => $w[1], 'storage_location_id' => $w[2]], $wanted,
        )], ['Idempotency-Key' => Uuid::v4()->toRfc4122()]);
        self::assertSame(201, $this->httpStatus(), 'Fixture: the shipment. '.(string) $this->client()->getResponse()->getContent());
        $fulfilment = (string) $this->json()['id'];

        return ['invoice' => '', 'number' => '', 'fulfilment' => $fulfilment, 'order' => $order, 'bin' => $wanted[0][2], 'bins' => array_column($wanted, 2),
            'lines' => array_map(fn (array $w): string => (string) $this->fetchAsOwnerForTenant(self::TENANT_A,
                'SELECT id::text AS id FROM fulfilment_line WHERE fulfilment_id = ?::uuid AND sales_order_line_id = ?::uuid AND storage_location_id = ?::uuid',
                [$fulfilment, $w[0], $w[2]])[0]['id'], $wanted)];
    }
}
