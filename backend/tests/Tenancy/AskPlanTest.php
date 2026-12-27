<?php

declare(strict_types=1);

namespace App\Tests\Tenancy;

use App\Modules\Ai\Application\AskStatement;
use PHPUnit\Framework\Attributes\Test;

/**
 * **Ask's sales lookup reads the open orders and not every order there ever was**, through one of the two indexes that hold only
 * those (`sales_order_tenant_open_idx`, or the pick queue's, which the planner takes when there are few warehouses): the statement itself, explained under row-level
 * security. It is explained as `erp_app`, whose row rule is the one `erp_ai` has. (Its purchase twin shares `ReorderPlanTest`'s predicate.)
 *
 * *Mutation:* write the statuses as `NOT IN ('draft', 'fulfilled', 'cancelled')`, from which the planner can't prove either index's
 * condition; make it join all the lines to the open orders instead of looking up each order's → red.
 */
final class AskPlanTest extends TenancyTestCase
{
    #[Test]
    public function whatIsStillToShipIsReadThroughTheOpenOrderIndex(): void
    {
        foreach ([self::TENANT_A, self::TENANT_B] as $tenant) {
            $this->insertAsOwnerForTenant($tenant, "INSERT INTO warehouse (id, tenant_id, code, name, country_code) VALUES (gen_random_uuid(), ?::uuid, 'W-PLAN', 'Plan WH', 'DE')", [$tenant]);
            $this->insertAsOwnerForTenant($tenant, "INSERT INTO customer (id, tenant_id, name, code, country_code, currency_code) VALUES (gen_random_uuid(), ?::uuid, 'Plan Customer', 'C-PLAN', 'GB', 'EUR')", [$tenant]);
            $this->insertAsOwnerForTenant($tenant, <<<'SQL'
                INSERT INTO inventory_item (id, tenant_id, sku, name, unit_of_measure_code, currency_code)
                SELECT gen_random_uuid(), ?::uuid, 'SKU-AP-' || g, 'Item ' || g, 'EA', 'EUR' FROM generate_series(1, 20) g
                SQL, [$tenant]);
            $this->insertAsOwnerForTenant($tenant, <<<'SQL'
                INSERT INTO sales_order (id, tenant_id, order_number, customer_id, warehouse_id, currency_code, status, ordered_at, ship_to_country_code,
                                         idempotency_key, request_digest)
                SELECT gen_random_uuid(), ?::uuid, 'SO-' || lpad(g::text, 6, '0'), (SELECT id FROM customer LIMIT 1), (SELECT id FROM warehouse LIMIT 1), 'EUR',
                       CASE WHEN g <= 5 THEN 'confirmed' WHEN g % 2 = 0 THEN 'fulfilled' ELSE 'cancelled' END, now() - (g || ' hours')::interval, 'GB',
                       encode(sha256(gen_random_uuid()::text::bytea), 'hex'), encode(sha256(gen_random_uuid()::text::bytea), 'hex')
                  FROM generate_series(1, 2000) g
                SQL, [$tenant]);
            $this->insertAsOwnerForTenant($tenant, <<<'SQL'
                INSERT INTO sales_order_line (id, tenant_id, sales_order_id, inventory_item_id, line_number, quantity, quantity_fulfilled, unit_price)
                SELECT gen_random_uuid(), so.tenant_id, so.id, (SELECT id FROM inventory_item ORDER BY sku LIMIT 1), 1, 10,
                       CASE WHEN so.status = 'fulfilled' THEN 10 ELSE 0 END, 1
                  FROM sales_order so
                SQL);
        }
        $this->owner()->executeStatement('ANALYZE warehouse, customer, inventory_item, sales_order, sales_order_line');

        $plan = $this->tenantContext()->run(self::TENANT_A, fn (): string => implode("\n", $this->app()->fetchFirstColumn(
            'EXPLAIN (ANALYZE, COSTS OFF) '.AskStatement::SalesLinesWithCustomer->value,
            ['customer' => null, 'customer_pattern' => null, 'item' => null, 'item_pattern' => null],
        )));

        self::assertDoesNotMatchRegularExpression('/Seq Scan on sales_order(_line)?\b/', $plan, "Every order or every line of the workspace is read:\n$plan");
        // Read through an index, all 2,000 lines would pass the check above. Only the five open orders' lines may be returned.
        self::assertGreaterThan(0, preg_match_all('/ on sales_order_line\b[^\n]*rows=([\d.]+) loops=(\d+)/', $plan, $scans, \PREG_SET_ORDER), $plan);
        foreach ($scans as [, $rows, $loops]) {
            self::assertLessThanOrEqual(5, (float) $rows * (int) $loops, "Lines of closed orders are read:\n$plan");
        }
        self::assertMatchesRegularExpression('/(sales_order_tenant_open_idx|sales_order_tenant_warehouse_awaiting_pick_idx)[^\n]*\n\s*Index Cond:[^\n]*tenant_id/', $plan, "The open orders are not reached by workspace through an index that holds only them:\n$plan");
    }
}
