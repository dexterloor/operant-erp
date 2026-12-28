<?php

declare(strict_types=1);

namespace App\Tests\Tenancy;

use App\Modules\AuditLog\Application\AuditLogEntryReader;
use App\Modules\AuditLog\Application\AuditLogListCriteria;
use App\Modules\AuditLog\Application\AuditRecordCriteria;
use App\Modules\AuditLog\Application\AuditRecordReader;
use App\Modules\AuditLog\Application\RecordHistorySubjects;
use App\Modules\Customers\Application\CustomerListCriteria;
use App\Modules\Customers\Application\CustomerReader;
use App\Modules\Customers\Application\CustomerWriter;
use App\Modules\Inventory\Application\ItemListCriteria;
use App\Modules\Inventory\Application\ItemReader;
use App\Modules\Inventory\Application\ItemRow;
use App\Modules\Inventory\Application\StockLevelReader;
use App\Modules\Inventory\Application\StockMovementListCriteria;
use App\Modules\Inventory\Application\StockMovementReader;
use App\Modules\Purchasing\Application\GoodsReceiptListCriteria;
use App\Modules\Purchasing\Application\GoodsReceiptReader;
use App\Modules\Purchasing\Application\ItemOpenPurchaseOrdersAnswer;
use App\Modules\Purchasing\Application\ItemPurchaseLinesAnswer;
use App\Modules\Purchasing\Application\PurchaseOrderListCriteria;
use App\Modules\Purchasing\Application\PurchaseOrderReader;
use App\Modules\Purchasing\Application\PurchaseOrderViews;
use App\Modules\Purchasing\Application\PurchaseOrderWriter;
use App\Modules\Purchasing\Application\WarehouseOpenPurchaseOrdersCount;
use App\Modules\Sales\Application\FulfilmentListCriteria;
use App\Modules\Sales\Application\FulfilmentReader;
use App\Modules\Sales\Application\ItemOpenSalesOrdersAnswer;
use App\Modules\Sales\Application\ItemSalesLinesAnswer;
use App\Modules\Sales\Application\PickQueueCriteria;
use App\Modules\Sales\Application\PickQueueReader;
use App\Modules\Sales\Application\SalesOrderListCriteria;
use App\Modules\Sales\Application\SalesOrderReader;
use App\Modules\Sales\Application\SalesOrderViews;
use App\Modules\Sales\Application\SalesReturnReader;
use App\Modules\Sales\Application\WarehouseOpenSalesOrdersCount;
use App\Modules\Suppliers\Application\ItemCatalogueEntriesAnswer;
use App\Modules\Suppliers\Application\SupplierListCriteria;
use App\Modules\Suppliers\Application\SupplierReader;
use App\Modules\Suppliers\Application\SupplierWriter;
use App\Platform\Http\Pagination\Cursor;
use App\SharedKernel\ValueObject\SharedNameSwitch;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Test;

/**
 * Every index in the schema, against the query it was created for.
 *
 * The ledger's requirement for Output 2 is "indexes chosen from actual query
 * shapes, not guessed". An index list cannot demonstrate that; a plan can. Each
 * test below names the question a user asks, runs it against two tenants' worth
 * of data as `erp_app`, and asserts three things:
 *
 *   1. the intended index is used                    -- the index earns its cost
 *   2. no sequential scan                            -- it is actually reachable
 *   3. the RLS predicate is an `Index Cond`          -- ADR-002 §5, and ADR-007 §3's
 *      and not a post-scan `Filter`                     explicit re-verification
 *      requirement once the index also became partial
 *
 * (3) is the one that is easy to lose. `current_setting()` is STABLE, not
 * IMMUTABLE, and the predicate is injected by the policy rather than written by
 * the application, so whether the planner can use it as an index condition is
 * not obvious -- and if it cannot, every tenant-scoped read degrades to reading
 * the whole table and discarding other tenants' rows after the fact. W0-a
 * proved it holds for a total index. ADR-007 then made most of these indexes
 * partial, which is a different question.
 */
final class SchemaQueryPlanTest extends TenancyTestCase
{
    private const ITEMS = 500;
    private const ORDERS = 1000;
    private const EVENTS = 5000;

    /**
     * Stock reads C2 (`DATA` §1.4): a TIE GROUP of movements for one item at one instant, per tenant — what every document
     * back-dated to the same whole second produces, unbounded in size. The movement-ledger tests page inside it.
     */
    private const TIE = 5000;
    private const TIE_SKU = 'SKU-7';
    private const TIE_INSTANT = '2025-06-01 00:00:00+00';

    /**
     * Audit reads C1 (design §5.4 T-1/T-2): a TIE GROUP of trail rows at one instant, per tenant — what one transaction's
     * writes produce (every writer stamps `now()`, the transaction start — unless the transaction was raised by
     * `audit_log_monotonic_occurred_at`, which splits it), unbounded in size. All by the seeded user, all of
     * one event type, so the whole-trail, the actor and the event-type views each page inside the same group.
     */
    private const AUDIT_TIE = 5000;
    private const AUDIT_TIE_INSTANT = '2025-07-01 00:00:00+00';
    private const AUDIT_TIE_EVENT = 'purchase_order.cancelled';
    /**
     * Audit reads C2 (design §5.4 T-3): the tie group's rows all name ONE subject, so a record's History pages inside the same
     * group. The same id in both tenants (no FK on `subject_id`), so the tenant bound is part of what the plan must honour.
     */
    private const AUDIT_TIE_SUBJECT = '0198a5d0-0000-7000-8000-00000000c2c2';
    /**
     * Audit reads C2 (T-3): other records' rows AT THE SAME INSTANT, so the subject is a fifth of its tie group's instant — a
     * scan of the whole-trail index filtering on the subject would read past them, and only the History index pages the
     * subject's rows directly. Measured: with the subject alone at the instant, the planner (rightly) served the History
     * page from `audit_log_tenant_occurred_id_idx`, and the plan test could not tell the indexes apart.
     */
    private const AUDIT_TIE_NOISE = 20000;

    /**
     * Remaining-ops G1 (RED L-6 review, M-3 b): ONE purchase order with a deep run of receipts, a third of them back-dated to
     * one instant — the worst `ListGoodsReceipts?purchase_order_id=` page the schema allows (nothing caps receipts per order,
     * and `received_at` is the client's). Every other order carries one receipt, so the order filter is selective.
     */
    private const DEEP_RECEIPTS = 3000;
    private const DEEP_ORDER = 'PO-000001';
    private const RECEIPT_TIE_INSTANT = '2025-08-01 00:00:00+00';

    private bool $seeded = false;

    /**
     * Two tenants of comparable size. One tenant would make every plan trivially
     * correct: with nothing to exclude, an index scan and a sequential scan
     * return the same rows and the planner's choice says nothing.
     */
    private function seedWorld(): void
    {
        if ($this->seeded) {
            return;
        }

        foreach ([self::TENANT_A, self::TENANT_B] as $tenant) {
            $this->tenantContext()->run($tenant, function () use ($tenant): void {
                $c = $this->app();
                // ADR-002 Amendment 4: `erp_app` writes only what a `src/` caller
                // writes. warehouse, storage_location, supplier, customer,
                // sales_order and invoice have no such caller, so those six seeds
                // run as the owner in this tenant's context (committed, so the
                // `erp_app` INSERTs below that read them see them). `app_user` and
                // `fulfilment` (sales step 6 C2) are owner-seeded too: the first has
                // no `erp_app` INSERT, and the second must be committed before the
                // owner-seeded invoice reads it. The plans under test are all read
                // as `erp_app`.

                $this->insertAsOwnerForTenant($tenant, <<<'SQL'
                    INSERT INTO warehouse (id, tenant_id, code, name, country_code)
                    SELECT gen_random_uuid(), ?::uuid, 'WH' || g, 'Warehouse ' || g, 'DE'
                    FROM generate_series(1, 2) g
                    SQL, [$tenant]);

                $this->insertAsOwnerForTenant($tenant, <<<'SQL'
                    INSERT INTO storage_location (id, tenant_id, warehouse_id, code)
                    SELECT gen_random_uuid(), w.tenant_id, w.id, 'BIN' || g
                    FROM warehouse w CROSS JOIN generate_series(1, 2) g
                    SQL);

                $c->executeStatement(<<<'SQL'
                    INSERT INTO inventory_item (id, tenant_id, sku, name, unit_of_measure_code, currency_code)
                    SELECT gen_random_uuid(), ?::uuid, 'SKU-' || g, 'Item ' || g, 'EA', 'EUR'
                    FROM generate_series(1, ?) g
                    SQL, [$tenant, self::ITEMS]);

                $this->insertAsOwnerForTenant($tenant, <<<'SQL'
                    INSERT INTO supplier (id, tenant_id, name, code, country_code, currency_code)
                    SELECT gen_random_uuid(), ?::uuid, 'Supplier ' || lpad(g::text, 4, '0'), 'SUP' || g, 'GB', 'EUR'
                    FROM generate_series(1, 200) g
                    SQL, [$tenant]);

                $this->insertAsOwnerForTenant($tenant, <<<'SQL'
                    INSERT INTO customer (id, tenant_id, code, name, country_code, currency_code)
                    SELECT gen_random_uuid(), ?::uuid, 'CUS' || g, 'Customer ' || lpad(g::text, 4, '0'), 'GB', 'EUR'
                    FROM generate_series(1, 200) g
                    SQL, [$tenant]);

                // One purchase order in ten is still open. The rest are received,
                // which is what makes the partial index worth having: the query
                // that matters reads a tenth of the table.
                $c->executeStatement(<<<'SQL'
                    INSERT INTO purchase_order (id, tenant_id, order_number, supplier_id, warehouse_id, currency_code, status, ordered_at, idempotency_key, request_digest)
                    SELECT gen_random_uuid(), ?::uuid, 'PO-' || lpad(g::text, 6, '0'), -- six digits: `purchase_order_number_shape` (CD-7)
                           (SELECT id FROM supplier  ORDER BY code LIMIT 1 OFFSET (g % 20)),
                           (SELECT id FROM warehouse ORDER BY code LIMIT 1 OFFSET (g % 2)),
                           'EUR',
                           CASE WHEN g % 10 = 0 THEN 'ordered' ELSE 'received' END,
                           now() - (g || ' hours')::interval,
                           -- Per row, because the column is on a live-row unique
                           -- per tenant: one literal here would collide on the
                           -- second row. `Version20260911000200`'s BEFORE INSERT
                           -- trigger is what makes the column non-optional.
                           -- Since Version20260911000300 it is hex SHA-256, and
                           -- carries a digest beside it.
                           encode(sha256(gen_random_uuid()::text::bytea), 'hex'),
                           encode(sha256(gen_random_uuid()::text::bytea), 'hex')
                    FROM generate_series(1, ?) g
                    SQL, [$tenant, self::ORDERS]);

                // Remaining-ops G1: one receipt per purchase order, numbered after its order (six digits:
                // `goods_receipt_number_shape`), then DEEP_RECEIPTS more on DEEP_ORDER, numbered above ORDERS. As `erp_app`,
                // which holds INSERT on `goods_receipt` (`CreateGoodsReceipt`'s writer): the orders above are this
                // transaction's own uncommitted rows, which an owner connection could not see. No receiver (nullable).
                $c->executeStatement(<<<'SQL'
                    INSERT INTO goods_receipt (id, tenant_id, purchase_order_id, warehouse_id, receipt_number, received_at,
                                               idempotency_key, request_digest)
                    SELECT gen_random_uuid(), po.tenant_id, po.id, po.warehouse_id,
                           'GR-' || substring(po.order_number FROM 4), po.ordered_at,
                           encode(sha256(gen_random_uuid()::text::bytea), 'hex'),
                           encode(sha256(gen_random_uuid()::text::bytea), 'hex')
                    FROM purchase_order po
                    SQL);
                $c->executeStatement(<<<'SQL'
                    INSERT INTO goods_receipt (id, tenant_id, purchase_order_id, warehouse_id, receipt_number, received_at,
                                               idempotency_key, request_digest)
                    SELECT gen_random_uuid(), po.tenant_id, po.id, po.warehouse_id,
                           'GR-' || lpad((? + g)::text, 6, '0'),
                           CASE WHEN g % 3 = 0 THEN ?::timestamptz ELSE ?::timestamptz - (g || ' minutes')::interval END,
                           encode(sha256(gen_random_uuid()::text::bytea), 'hex'),
                           encode(sha256(gen_random_uuid()::text::bytea), 'hex')
                    FROM purchase_order po CROSS JOIN generate_series(1, ?) g
                    WHERE po.order_number = ?
                    SQL, [self::ORDERS, self::RECEIPT_TIE_INSTANT, self::RECEIPT_TIE_INSTANT, self::DEEP_RECEIPTS, self::DEEP_ORDER]);

                $this->insertAsOwnerForTenant($tenant, <<<'SQL'
                    INSERT INTO sales_order (id, tenant_id, order_number, customer_id, warehouse_id, currency_code, status, ordered_at, ship_to_country_code,
                                             idempotency_key, request_digest)
                    SELECT gen_random_uuid(), ?::uuid, 'SO-' || lpad(g::text, 6, '0'), -- six digits: `sales_order_number_shape` (CD-7)
                           (SELECT id FROM customer  ORDER BY code LIMIT 1 OFFSET (g % 200)),
                           (SELECT id FROM warehouse ORDER BY code LIMIT 1 OFFSET (g % 2)),
                           'EUR',
                           -- 'fulfilled' with nothing shipped: a state the API cannot produce (RED P9) -- volume
                           -- for the plan, not a behaviour claim.
                           CASE WHEN g % 10 = 0 THEN 'confirmed' ELSE 'fulfilled' END,
                           now() - (g || ' hours')::interval, 'DE',
                           -- NOT NULL since Version20260919000100, hex SHA-256 by CHECK. Per row,
                           -- because sales_order_tenant_idem_live is per tenant: one literal here
                           -- would collide on the second row, exactly as on the purchase side above.
                           encode(sha256(gen_random_uuid()::text::bytea), 'hex'),
                           encode(sha256(gen_random_uuid()::text::bytea), 'hex')
                    FROM generate_series(1, ?) g
                    SQL, [$tenant, self::ORDERS]);

                // Sales step 6 C2 (`Version20260923000100`): an invoice now bills a FULFILMENT and names its ISSUER,
                // both NOT NULL. One shipper, as the owner -- a fixture (erp_app's `app_user` INSERT, U-C1b, is CreateUser's six columns only) --
                // with a lower-case email (`app_user_email_normalised`).
                $this->insertAsOwnerForTenant($tenant, <<<'SQL'
                    INSERT INTO app_user (id, tenant_id, email, password_hash, display_name)
                    VALUES (gen_random_uuid(), ?::uuid, 'plan-seed@example.com', 'x', 'Plan Seed')
                    SQL, [$tenant]);

                // One fulfilment per order. **As the owner, not `erp_app`** (which does hold INSERT on `fulfilment`
                // since `Version20260922000200`): the owner-seeded invoice below JOINs these rows, and `erp_app`'s
                // insert would still be uncommitted inside this `run()` -- invisible to the owner's connection, so
                // the invoice seed would silently insert nothing (measured: the count assertion read `invoice => 0`
                // on the first run). The number reuses the order's own digits, padded to six: `g <= ORDERS`
                // (< 1,000,000), so SQL `lpad`'s truncation cannot bite (`ARCH` §2).
                $this->insertAsOwnerForTenant($tenant, <<<'SQL'
                    INSERT INTO fulfilment (id, tenant_id, sales_order_id, warehouse_id, fulfilment_number,
                                            shipped_by_user_id, idempotency_key, request_digest)
                    SELECT gen_random_uuid(), s.tenant_id, s.id, s.warehouse_id,
                           'FUL-' || lpad(substring(s.order_number FROM 4), 6, '0'),
                           (SELECT id FROM app_user WHERE email = 'plan-seed@example.com'),
                           encode(sha256(gen_random_uuid()::text::bytea), 'hex'),
                           encode(sha256(gen_random_uuid()::text::bytea), 'hex')
                    FROM sales_order s
                    SQL);

                // Joined to its fulfilment, so a dropped join shows in the count assertion below. The number
                // satisfies `invoice_number_shape` (`^INV-[0-9]{6}$`, owner ruling Q12); the due date sits inside
                // `invoice_due_window` in any session zone; the total is not negative.
                $this->insertAsOwnerForTenant($tenant, <<<'SQL'
                    INSERT INTO invoice (id, tenant_id, sales_order_id, customer_id, fulfilment_id, issued_by_user_id,
                                         invoice_number, status, currency_code, total_amount, issued_at, due_at, paid_at,
                                         paid_by_user_id)
                    SELECT gen_random_uuid(), s.tenant_id, s.id, s.customer_id, f.id, f.shipped_by_user_id,
                           'INV-' || lpad(substring(s.order_number FROM 4), 6, '0'),
                           CASE WHEN right(s.order_number, 1) = '0' THEN 'issued' ELSE 'paid' END,
                           'EUR', 100.00, s.ordered_at, s.ordered_at + interval '30 days',
                           -- invoice_paid_at_matches_status (was invoice_paid_at_set): a paid invoice must say when.
                           -- The constraint caught this seed the first time it ran.
                           CASE WHEN right(s.order_number, 1) = '0' THEN NULL ELSE s.ordered_at + interval '10 days' END,
                           -- invoice_paid_by_matches_status (sales step 6 C5): a paid invoice names who recorded it,
                           -- and an unpaid one names nobody.
                           CASE WHEN right(s.order_number, 1) = '0' THEN NULL ELSE f.shipped_by_user_id END
                    FROM sales_order s
                    JOIN fulfilment f ON f.tenant_id = s.tenant_id AND f.sales_order_id = s.id
                    SQL);

                $c->executeStatement(<<<'SQL'
                    INSERT INTO stock_level (id, tenant_id, inventory_item_id, storage_location_id, qty_on_hand)
                    SELECT gen_random_uuid(), i.tenant_id, i.id, l.id, 10
                    FROM inventory_item i CROSS JOIN storage_location l
                    WHERE l.code = 'BIN1'
                    SQL);

                $c->executeStatement(<<<'SQL'
                    INSERT INTO stock_movement (id, tenant_id, inventory_item_id, storage_location_id, quantity, reason, occurred_at)
                    SELECT gen_random_uuid(), ?::uuid,
                           (SELECT id FROM inventory_item ORDER BY sku LIMIT 1 OFFSET (g % ?)),
                           (SELECT id FROM storage_location ORDER BY code LIMIT 1),
                           1, 'adjustment', now() - (g || ' minutes')::interval
                    FROM generate_series(1, ?) g
                    SQL, [$tenant, self::ITEMS, self::EVENTS]);

                // Stock reads C2: the tie group — one item, one instant, TIE rows (`DATA` §1.4 item 1).
                $c->executeStatement(<<<'SQL'
                    INSERT INTO stock_movement (id, tenant_id, inventory_item_id, storage_location_id, quantity, reason, occurred_at)
                    SELECT gen_random_uuid(), ?::uuid,
                           (SELECT id FROM inventory_item WHERE sku = ?),
                           (SELECT id FROM storage_location ORDER BY code LIMIT 1),
                           1, 'adjustment', ?::timestamptz
                    FROM generate_series(1, ?) g
                    SQL, [$tenant, self::TIE_SKU, self::TIE_INSTANT, self::TIE]);

                $c->executeStatement(<<<'SQL'
                    INSERT INTO audit_log (id, tenant_id, event_type, actor_label, occurred_at)
                    SELECT gen_random_uuid(), ?::uuid,
                           -- B-4: both literals are now App\SharedKernel\ValueObject\AuditEvent values, because
                           -- audit_log_event_type_values constrains the column. The 1-in-50
                           -- distribution is unchanged, so the plan this file measures is
                           -- unchanged; 'purchase_order.updated' was a placeholder naming no
                           -- specified write path, and 'purchase_order.placed' is FLOWS.md's
                           -- F-2 -- Raise a purchase order, step 8.
                           CASE WHEN g % 50 = 0 THEN 'auth.login.failure' ELSE 'purchase_order.placed' END,
                           'system', now() - (g || ' seconds')::interval
                    FROM generate_series(1, ?) g
                    SQL, [$tenant, self::EVENTS]);

                // Audit reads C1: the audit tie group — one actor, one event type, one instant, AUDIT_TIE rows; since C2 also one
                // subject (T-3).
                $c->executeStatement(<<<'SQL'
                    INSERT INTO audit_log (id, tenant_id, event_type, actor_user_id, actor_label, subject_type, subject_id, occurred_at)
                    SELECT gen_random_uuid(), ?::uuid, ?,
                           (SELECT id FROM app_user WHERE email = 'plan-seed@example.com'), 'Plan Seed',
                           'purchase_order', ?::uuid, ?::timestamptz
                    FROM generate_series(1, ?) g
                    SQL, [$tenant, self::AUDIT_TIE_EVENT, self::AUDIT_TIE_SUBJECT, self::AUDIT_TIE_INSTANT, self::AUDIT_TIE]);

                // Audit reads C2 (T-3): other records' rows at the same instant — no actor, another event type and subject type.
                $c->executeStatement(<<<'SQL'
                    INSERT INTO audit_log (id, tenant_id, event_type, actor_label, subject_type, subject_id, occurred_at)
                    SELECT gen_random_uuid(), ?::uuid, 'sales_order.cancelled', 'system', 'sales_order', gen_random_uuid(), ?::timestamptz
                    FROM generate_series(1, ?) g
                    SQL, [$tenant, self::AUDIT_TIE_INSTANT, self::AUDIT_TIE_NOISE]);

                // Remaining-ops G-I (RED L-2): a few archived items at distinct instants, so the Archived view's plan reads a
                // non-empty `inventory_item_tenant_archived_idx` — after the stock seeds, which every item takes part in, so
                // no other count moves. As `erp_app`, which holds `DeleteItem`'s UPDATE.
                $c->executeStatement(<<<'SQL'
                    UPDATE inventory_item SET deleted_at = now() - (substring(sku FROM 5)::int || ' minutes')::interval
                    WHERE sku IN ('SKU-491', 'SKU-492', 'SKU-493', 'SKU-494', 'SKU-495')
                    SQL);
            });
        }

        // A seeder that silently seeds nothing is R-3 in its purest form: every
        // plan below would come back as a sequential scan over an empty table
        // and the assertions would be about nothing. Several of these INSERTs
        // read a parent table under RLS, so a lost tenant context makes them a
        // no-op rather than an error -- checked, not assumed.
        foreach ([self::TENANT_A, self::TENANT_B] as $tenant) {
            $counts = $this->tenantContext()->run($tenant, fn (): array => [
                'inventory_item' => (int) $this->app()->fetchOne('SELECT count(*) FROM inventory_item'),
                'archived inventory_item' => (int) $this->app()->fetchOne('SELECT count(*) FROM inventory_item WHERE deleted_at IS NOT NULL'),
                'storage_location' => (int) $this->app()->fetchOne('SELECT count(*) FROM storage_location'),
                'purchase_order' => (int) $this->app()->fetchOne('SELECT count(*) FROM purchase_order'),
                'goods_receipt' => (int) $this->app()->fetchOne('SELECT count(*) FROM goods_receipt'),
                'fulfilment' => (int) $this->app()->fetchOne('SELECT count(*) FROM fulfilment'),
                'invoice' => (int) $this->app()->fetchOne('SELECT count(*) FROM invoice'),
                'stock_level' => (int) $this->app()->fetchOne('SELECT count(*) FROM stock_level'),
                'stock_movement' => (int) $this->app()->fetchOne('SELECT count(*) FROM stock_movement'),
                'audit_log' => (int) $this->app()->fetchOne('SELECT count(*) FROM audit_log'),
            ]);

            self::assertSame(
                ['inventory_item' => self::ITEMS, 'archived inventory_item' => 5, 'storage_location' => 4, 'purchase_order' => self::ORDERS,
                    'goods_receipt' => self::ORDERS + self::DEEP_RECEIPTS,
                    'fulfilment' => self::ORDERS, 'invoice' => self::ORDERS, 'stock_level' => 2 * self::ITEMS,
                    'stock_movement' => self::EVENTS + self::TIE, 'audit_log' => self::EVENTS + self::AUDIT_TIE + self::AUDIT_TIE_NOISE],
                $counts,
                'The seed did not produce the world these plans are measured against.');
        }

        // ANALYZE is an owner operation. Without it the planner works from
        // defaults and every assertion below would be about a guess.
        $this->owner()->executeStatement(
            'ANALYZE warehouse, storage_location, inventory_item, supplier, customer, purchase_order, '
            .'sales_order, fulfilment, invoice, stock_level, stock_movement, audit_log, goods_receipt');

        $this->seeded = true;
    }

    private function plan(string $sql, array $params = []): string
    {
        $this->seedWorld();

        return $this->tenantContext()->run(self::TENANT_A, fn (): string => implode(
            "\n", $this->app()->fetchFirstColumn('EXPLAIN (ANALYZE, COSTS OFF) '.$sql, $params)));
    }

    /**
     * {@see self::plan()} with planner settings applied `SET LOCAL`, inside the same tenant transaction, so they end with it.
     * **A planner-size accommodation, never the thing under test:** this seeded world is small, and on a small table the
     * planner may prefer a plan that real volume would not (a bitmap scan plus a sort, or a sequential scan of an empty
     * table). Every caller says which setting it uses and why.
     *
     * @param array<string, 'off'> $settings
     */
    private function planWith(array $settings, string $sql, array $params = []): string
    {
        $this->seedWorld();

        return $this->tenantContext()->run(self::TENANT_A, function () use ($settings, $sql, $params): string {
            foreach ($settings as $name => $value) {
                self::assertMatchesRegularExpression('/^enable_[a-z]+$/', $name);
                $this->app()->executeStatement(\sprintf('SET LOCAL %s = %s', $name, $value));
            }

            return implode("\n", $this->app()->fetchFirstColumn('EXPLAIN (ANALYZE, COSTS OFF) '.$sql, $params));
        });
    }

    /**
     * **The archived page is served in index order, with no sort** (`docs/session13/owed-data-c5.md` follow-up 3, RED H-1):
     * `assertPlan()` alone passes a bitmap scan plus a sort, and a regression to `IA.md` D-a's two-column
     * `(tenant_id, deleted_at)` shape with the ORM attribute moved to match. Only a three-column index ending in `id` can
     * serve `ORDER BY deleted_at DESC, id DESC` with `(deleted_at, id) < (…)` as an index condition, read backward.
     */
    private function assertServedInIndexOrder(string $plan, string $index): void
    {
        self::assertStringContainsString('Index Scan Backward using '.$index, $plan,
            "The archived page is not read backward along $index, newest first:\n$plan");
        self::assertMatchesRegularExpression('/Index Cond:[^\n]*ROW\((?:\w+\.)?deleted_at, (?:\w+\.)?id\) < ROW\(/', $plan,
            "The keyset (deleted_at, id) < (…) is not an index condition, so the page is filtered, not sought:\n$plan");
        self::assertStringNotContainsString('Sort', $plan,
            "The archived page is sorted after it is read (this also catches an Incremental Sort, which a two-column "
            ."(tenant_id, deleted_at) index forces):\n$plan");
    }

    private function assertPlan(string $label, string $plan, string $expectedIndex): void
    {
        fwrite(STDERR, "\n  [EXPLAIN] $label\n    ".str_replace("\n", "\n    ", $plan)."\n");

        self::assertStringContainsString($expectedIndex, $plan,
            "The index this query exists for was not used, so it is cost without benefit:\n$plan");
        self::assertStringNotContainsString('Seq Scan', $plan);
        self::assertMatchesRegularExpression('/Index Cond:[^\n]*tenant_id/', $plan,
            "The RLS predicate is not an index condition. It is being applied after rows are read, which means "
            ."every tenant-scoped read of this table scans other tenants' rows and discards them:\n$plan");
    }

    /**
     * {@see self::assertPlan()} with its "no `Seq Scan`" narrowed to ONE table — for the stock reads' joined statements only
     * (stock reads C1/C2; final RED M-3: *"never to `assertPlan()` globally"*), each caller recording why: the display joins
     * read seeded reference tables small enough that a sequential scan of them is the right plan. Everything else is
     * `assertPlan()`'s: the intended index, and the RLS predicate an `Index Cond`.
     */
    private function assertPlanOn(string $table, string $label, string $plan, string $expectedIndex): void
    {
        fwrite(STDERR, "\n  [EXPLAIN] $label\n    ".str_replace("\n", "\n    ", $plan)."\n");

        self::assertStringContainsString($expectedIndex, $plan,
            "The index this query exists for was not used, so it is cost without benefit:\n$plan");
        self::assertDoesNotMatchRegularExpression('/Seq Scan on '.$table.'\\b/', $plan, "$table is read by a sequential scan:\n$plan");
        self::assertMatchesRegularExpression('/Index Cond:[^\n]*tenant_id/', $plan,
            "The RLS predicate is not an index condition:\n$plan");
    }

    /** Purchasing: "the purchase orders still waiting on a delivery, oldest first". */
    #[Test]
    public function theBuyersWorkQueueUsesThePartialOpenOrderIndex(): void
    {
        $this->assertPlan(
            'Purchasing — open purchase orders, oldest first',
            $this->plan(<<<'SQL'
                SELECT id, order_number FROM purchase_order
                WHERE deleted_at IS NULL AND status IN ('ordered', 'partially_received')
                ORDER BY ordered_at
                LIMIT 25
                SQL),
            'purchase_order_tenant_open_idx');
    }

    /** Inventory / ADR-004: "the movement history of this SKU", the forecast input. */
    #[Test]
    public function theForecastInputUsesTheItemHistoryIndex(): void
    {
        // Seeded outside the context on purpose: seedWorld() opens a unit of
        // work per tenant, and TenantContext refuses a tenant switch inside one
        // transaction -- which is A1.9 working exactly as intended, and is worth
        // knowing before a fixture builder is written for Output 16.
        $this->seedWorld();

        $itemId = $this->tenantContext()->run(self::TENANT_A, fn (): string =>
            (string) $this->app()->fetchOne("SELECT id FROM inventory_item WHERE sku = 'SKU-42'"));

        $this->assertPlan(
            'Inventory — movement history for one SKU (ADR-004 forecast input)',
            $this->plan(<<<'SQL'
                SELECT quantity, occurred_at FROM stock_movement
                WHERE inventory_item_id = ?::uuid
                ORDER BY occurred_at DESC
                LIMIT 100
                SQL, [$itemId]),
            // Stock reads C2 (`Version20261015000100`): the extended index, read on its `(tenant_id, inventory_item_id,
            // occurred_at)` prefix. Not a substring of the old name, so this pin cannot pass by accident.
            'stock_movement_tenant_item_occurred_id_idx');
    }

    /**
     * Customers: "the customer list, alphabetical" — the module's landing screen.
     *
     * ⚠ **Repointed 2026-10-09 (customers slice 1 C1, RED L-4).** Until then this explained a hand-written
     * `ORDER BY name LIMIT 50` that no code ran. It now explains the statement `ListCustomers` actually issues, taken from
     * {@see CustomerReader::listStatement()} — the keyset page `(name, id) > (?, ?)` ordered `name, id` — so the plan
     * pinned here cannot drift from the reader's. A second page (a cursor is present) is the harder case: the first page
     * is the same statement without the row comparison.
     */
    #[Test]
    public function theCustomerListUsesTheLiveNameIndex(): void
    {
        [$sql, $parameters] = CustomerReader::listStatement(new CustomerListCriteria(
            limit: CustomerListCriteria::DEFAULT_LIMIT,
            after: new Cursor('A', '00000000-0000-4000-8000-000000000000'),
        ));
        self::assertStringContainsString('(c.name, c.id) > (?, ?::uuid)', $sql, 'The statement explained is not the name keyset page.');
        self::assertStringContainsString('ORDER BY c.name ASC, c.id ASC', $sql);

        $this->assertPlan(
            'Customers — alphabetical list, live rows only (the reader\'s keyset page)',
            $this->plan($sql, $parameters),
            'customer_tenant_name_live');
    }

    /**
     * **BK-47 option A, P-2: the shared-name check is an index condition on `customer_tenant_name_normalised`**, run as
     * `erp_app` under row security with the tenant GUC set and NO planner setting (`bk47-option-a-design.md` Revision 1
     * item 6). The statement is {@see CustomerWriter::NAME_SHARED} itself, bound as the writer binds it. It must compare
     * the stored column bare (`name_normalised = …` in the Index Cond) and never apply a function to the column
     * (`btrim(name` nowhere in the plan): an expression index on `lower(btrim(name))` is never used under row security,
     * because `lower`/`btrim` are not leakproof. *Mutations:* functions back on the column, the index dropped, or the index
     * made partial on live rows → red.
     */
    #[Test]
    public function theSharedNameCheckUsesTheNormalisedNameIndex(): void
    {
        $plan = $this->plan(CustomerWriter::NAME_SHARED, ['Nobody Has This Name', SharedNameSwitch::NAME_TRIM_CHARACTERS, '00000000-0000-4000-8000-000000000000']);

        $this->assertPlan('Customers — the shared-name check (BK-47), live and archived', $plan, 'customer_tenant_name_normalised');
        self::assertMatchesRegularExpression('/Index Cond:[^\n]*name_normalised =/', $plan,
            "The normalised name is not an index condition:\n$plan");
        self::assertStringNotContainsString('btrim(name', $plan, "The plan applies a function to the stored name:\n$plan");
    }

    /**
     * Customers, the Archived view (C5 C4a; `IA.md` §5.6 / D-a): "what was archived, most recently first" — the statement
     * `ListCustomers?archived=true` issues, from {@see CustomerReader::listStatement()}, on its second page, with and without
     * `q` (design to-measure 5; `theSupplierArchivedViewUsesTheArchivedIndex`' twin). Mutation C4a-M6: drop
     * `customer_tenant_archived_idx` → red here and in `CustomerOperationContractTest`'s D-a tie.
     */
    #[Test]
    public function theCustomerArchivedViewUsesTheArchivedIndex(): void
    {
        foreach ([null, 'Acme'] as $search) {
            [$sql, $parameters] = CustomerReader::listStatement(new CustomerListCriteria(
                limit: CustomerListCriteria::DEFAULT_LIMIT,
                sort: CustomerListCriteria::SORT_ARCHIVED_AT,
                search: $search,
                after: new Cursor('2026-10-13 02:38:16.744164+00', '00000000-0000-4000-8000-000000000000'),
                archived: true,
            ));
            self::assertStringContainsString('c.deleted_at IS NOT NULL', $sql, 'The statement explained is not the Archived view.');
            self::assertStringContainsString('(c.deleted_at, c.id) < (?::timestamptz, ?::uuid)', $sql, 'The statement explained is not the archived keyset page.');
            self::assertStringContainsString('ORDER BY c.deleted_at DESC, c.id DESC', $sql);

            // The plain page also carries the plan-shape pin (follow-up 3). `enable_bitmapscan = off` is the planner-size
            // accommodation `planWith()` describes: the seeded world holds few archived rows, and a bitmap scan plus a
            // sort would be a fact about this world's size, not about the index.
            $plan = null === $search ? $this->planWith(['enable_bitmapscan' => 'off'], $sql, $parameters) : $this->plan($sql, $parameters);
            $this->assertPlan(
                'Customers — the Archived view, newest first (the reader\'s keyset page'.(null === $search ? '' : ', with q').')',
                $plan,
                'customer_tenant_archived_idx');
            if (null === $search) {
                $this->assertServedInIndexOrder($plan, 'customer_tenant_archived_idx');
            }
        }
    }

    /**
     * Sales orders, the Archived view (order restores C2, 2026-10-21; `IA.md` §5.6 / D-a): the statement
     * `ListSalesOrders?archived=true` issues, from {@see SalesOrderReader::listStatement()}, on its second page, with and
     * without `q` — `theCustomerArchivedViewUsesTheArchivedIndex`' twin. **Mutation:** drop `sales_order_tenant_archived_idx`
     * → red here (no index scan of it, or a sort node).
     */
    #[Test]
    public function theSalesOrderArchivedViewUsesTheArchivedIndex(): void
    {
        foreach ([null, 'SO-1'] as $search) {
            [$sql, $parameters] = SalesOrderReader::listStatement(new SalesOrderListCriteria(
                limit: 50,
                sort: SalesOrderViews::SORT_ARCHIVED_AT,
                search: $search,
                after: new Cursor('2026-10-13 02:38:16.744164+00', '00000000-0000-4000-8000-000000000000'),
                archived: true,
            ));
            self::assertStringContainsString('so.deleted_at IS NOT NULL', $sql, 'The statement explained is not the Archived view.');
            self::assertStringContainsString('(so.deleted_at, so.id) < (?::timestamptz, ?::uuid)', $sql, 'The statement explained is not the archived keyset page.');
            self::assertStringContainsString('ORDER BY so.deleted_at DESC, so.id DESC', $sql);

            // `assertPlanOn('sales_order', …)`, not `assertPlan()`: `SalesOrderRow::FROM` joins the customer, warehouse and
            // creator for display, and the seeded warehouse table is small enough that a sequential scan of it is the right
            // plan (the stock reads' reason, final RED M-3). `sales_order` itself must not be scanned.
            $plan = null === $search ? $this->planWith(['enable_bitmapscan' => 'off'], $sql, $parameters) : $this->plan($sql, $parameters);
            $this->assertPlanOn('sales_order',
                'Sales orders — the Archived view, newest first (the reader\'s keyset page'.(null === $search ? '' : ', with q').')',
                $plan,
                'sales_order_tenant_archived_idx');
            if (null === $search) {
                $this->assertServedInIndexOrder($plan, 'sales_order_tenant_archived_idx');
            }
        }
    }

    /**
     * Purchase orders, the Archived view (order restores C3, 2026-10-22; `IA.md` §5.6 / D-a): the statement
     * `ListPurchaseOrders?archived=true` issues, from {@see PurchaseOrderReader::listStatement()}, on its second page, with
     * and without `q` — `theSalesOrderArchivedViewUsesTheArchivedIndex`' twin. **Mutation:** drop
     * `purchase_order_tenant_archived_idx` → red here (no index scan of it, or a sort node).
     */
    #[Test]
    public function thePurchaseOrderArchivedViewUsesTheArchivedIndex(): void
    {
        foreach ([null, 'PO-1'] as $search) {
            [$sql, $parameters] = PurchaseOrderReader::listStatement(new PurchaseOrderListCriteria(
                limit: 50,
                sort: PurchaseOrderViews::SORT_ARCHIVED_AT,
                search: $search,
                after: new Cursor('2026-10-13 02:38:16.744164+00', '00000000-0000-4000-8000-000000000000'),
                archived: true,
            ));
            self::assertStringContainsString('po.deleted_at IS NOT NULL', $sql, 'The statement explained is not the Archived view.');
            self::assertStringContainsString('(po.deleted_at, po.id) < (?::timestamptz, ?::uuid)', $sql, 'The statement explained is not the archived keyset page.');
            self::assertStringContainsString('ORDER BY po.deleted_at DESC, po.id DESC', $sql);

            // `assertPlanOn('purchase_order', …)`: `PurchaseOrderRow::FROM` joins the supplier and warehouse for display
            // (the sales twin's reason). `purchase_order` itself must not be scanned.
            $plan = null === $search ? $this->planWith(['enable_bitmapscan' => 'off'], $sql, $parameters) : $this->plan($sql, $parameters);
            $this->assertPlanOn('purchase_order',
                'Purchase orders — the Archived view, newest first (the reader\'s keyset page'.(null === $search ? '' : ', with q').')',
                $plan,
                'purchase_order_tenant_archived_idx');
            if (null === $search) {
                $this->assertServedInIndexOrder($plan, 'purchase_order_tenant_archived_idx');
            }
        }
    }

    /**
     * Items, the Archived view (remaining-ops G-I; `IA.md` §5.6 / D-a, final RED H-1: *"a plan test that can go red"*): the
     * statement `ListItems?archived=true` issues, from {@see ItemReader::listStatement()}, on its second page, with and without
     * `q` (the customer twin's shape), over five archived items seeded by `seedWorld()` (RED L-2: not an empty index). The item statement LEFT JOINs `supplier` for the reference's name, so the "no
     * `Seq Scan`" half is narrowed to `inventory_item` ({@see self::assertPlanOn()}; the join's inner side is a small reference
     * table and is not what this index serves). Mutation GI-M6: drop `inventory_item_tenant_archived_idx` → red here and in
     * `ItemOperationContractTest`'s D-a tie; GI-M7: the index re-created two-column `(tenant_id, deleted_at)` → red on the
     * index-order half.
     */
    #[Test]
    public function theItemArchivedViewUsesTheArchivedIndex(): void
    {
        foreach ([null, 'SKU-49'] as $search) {
            [$sql, $parameters] = ItemReader::listStatement(new ItemListCriteria(
                limit: 50,
                search: $search,
                // A cursor after every seeded archive instant, so the page actually reads the five archived rows (RED L-2).
                after: new Cursor('2099-01-01 00:00:00+00', 'ffffffff-ffff-4fff-bfff-ffffffffffff'),
                archived: true,
            ));
            self::assertStringContainsString('i.deleted_at IS NOT NULL', $sql, 'The statement explained is not the Archived view.');
            self::assertStringContainsString('(i.deleted_at, i.id) < (?::timestamptz, ?::uuid)', $sql, 'The statement explained is not the archived keyset page.');
            self::assertStringContainsString('ORDER BY i.deleted_at DESC, i.id DESC', $sql);

            // `enable_bitmapscan = off` on the plain page: the planner-size accommodation `planWith()` describes (the seeded
            // world holds five archived items, and a bitmap scan plus a sort would be a fact about its size, not the index).
            $plan = null === $search ? $this->planWith(['enable_bitmapscan' => 'off'], $sql, $parameters) : $this->plan($sql, $parameters);
            $this->assertPlanOn('inventory_item',
                'Items — the Archived view, newest first (the reader\'s keyset page'.(null === $search ? '' : ', with q').')',
                $plan,
                'inventory_item_tenant_archived_idx');
            if (null === $search) {
                $this->assertServedInIndexOrder($plan, 'inventory_item_tenant_archived_idx');
            }
        }
    }

    /**
     * **Items: the `holds_stock` probe** (BK-27, items batch C2; design Revision 0 §3 C2 as corrected by its Response to RED
     * L-4). Every item body now carries {@see ItemRow::HOLDS_STOCK}, an `EXISTS` over `stock_level`. Asserted: the probe can
     * seek `stock_level_unique (tenant_id, inventory_item_id, storage_location_id)` with `inventory_item_id` an `Index Cond`
     * on that scan — a probe that read every stock row of the workspace and filtered by item would answer the same.
     *
     * **Measured 2026-11-09, and why the probe is planned on its own.** On the reader's own live page
     * ({@see ItemReader::listStatement()}, 50 rows) over this seeded world (1,000 stock rows), the planner takes the HASHED
     * alternative of the subplan: it reads the tenant's stock rows once (a bitmap scan on the tenant) and probes a hash per
     * row. **It is not only a fact about the seed's size:** the planner costs the subplan by the list's whole row estimate,
     * not by the page's `LIMIT`, and at 10,000 items × 2 bins per tenant (20,000 non-zero stock rows) the live page still
     * takes the hashed subplan — a sequential scan of `stock_level` reading 20,000 rows and discarding 20,000, 18.5 ms of a
     * 22.5 ms page (measured 2026-11-09, `docs/session13/items-c2-holds-stock-plan-10k.txt`). That page cost is accepted as
     * `RESIDUAL_GAPS.md` G-99, whose closing work is a live-page plan test at volume. An assertion on the page's plan here
     * could not tell a missing index from a hashed subplan. So, as
     * `theCreditedOnReturnLineSubqueryUsesTheReturnLineIndex` does, the probe is taken from the source (never transcribed)
     * and correlated to a one-row derived table carrying an item id and this tenant's id, where only the per-row seek can
     * win; **`enable_seqscan = off`** is the same planner-size accommodation. This proves the index CAN serve the probe, not
     * that the planner picks it at volume. The page statement is still checked to carry the probe.
     */
    #[Test]
    public function theItemHoldsStockProbeSeeksTheStockLevelUniqueIndex(): void
    {
        [$page] = ItemReader::listStatement(new ItemListCriteria(limit: 50));
        self::assertStringContainsString(ItemRow::HOLDS_STOCK, $page, 'The ListItems page no longer carries the holds_stock probe.');

        $plan = $this->planWith(['enable_seqscan' => 'off'], 'SELECT '.ItemRow::HOLDS_STOCK.' AS holds_stock FROM '
            ."(SELECT ?::uuid AS id, NULLIF(current_setting('app.tenant_id', true), '')::uuid AS tenant_id) i",
            ['00000000-0000-4000-8000-000000000000']);

        $this->assertPlan('Items — holds_stock, one item', $plan, 'stock_level_unique');
        self::assertMatchesRegularExpression(
            '/Index (?:Only )?Scan using stock_level_unique on stock_level\b[^\n]*\n\s+Index Cond: \(\(tenant_id = [^\n]*\bAND \(inventory_item_id = /',
            $plan,
            "stock_level_unique is not sought on (tenant_id, inventory_item_id):\n$plan");

        // An Index Cond on a non-leading column narrows nothing, and stock_level_tenant_location_idx also carries
        // inventory_item_id (third). Only the key order makes the seek a seek.
        self::assertStringContainsString(
            '(tenant_id, inventory_item_id, storage_location_id)',
            (string) $this->owner()->fetchOne("SELECT pg_get_indexdef('stock_level_unique'::regclass)"),
            'stock_level_unique no longer leads (tenant_id, inventory_item_id), so the holds_stock probe cannot seek by item.');
    }

    /**
     * Suppliers: "the supplier list, alphabetical" (suppliers slice 1 C1, design FINAL F-2) — the statement `ListSuppliers`
     * issues, taken from {@see SupplierReader::listStatement()} (customers' L-4 rule), on its harder second page.
     */
    #[Test]
    public function theSupplierListUsesTheLiveNameIndex(): void
    {
        [$sql, $parameters] = SupplierReader::listStatement(new SupplierListCriteria(
            limit: SupplierListCriteria::DEFAULT_LIMIT,
            after: new Cursor('A', '00000000-0000-4000-8000-000000000000'),
        ));
        self::assertStringContainsString('(s.name, s.id) > (?, ?::uuid)', $sql, 'The statement explained is not the name keyset page.');
        self::assertStringContainsString('ORDER BY s.name ASC, s.id ASC', $sql);

        $this->assertPlan(
            'Suppliers — alphabetical list, live rows only (the reader\'s keyset page)',
            $this->plan($sql, $parameters),
            'supplier_tenant_name_live');
    }

    /**
     * **The suppliers' shared-name check is an index condition on `supplier_tenant_name_normalised`**, live and archived
     * (`theSharedNameCheckUsesTheNormalisedNameIndex`'s twin, for its reasons). The statement is
     * {@see SupplierWriter::NAME_SHARED} itself, bound as the writer binds it. Red when the index is dropped or made partial,
     * or when a function is applied to the stored name.
     */
    #[Test]
    public function theSuppliersSharedNameCheckUsesTheNormalisedNameIndex(): void
    {
        $plan = $this->plan(SupplierWriter::NAME_SHARED, ['Nobody Has This Name', SharedNameSwitch::NAME_TRIM_CHARACTERS, '00000000-0000-4000-8000-000000000000']);

        $this->assertPlan('Suppliers — the shared-name check, live and archived', $plan, 'supplier_tenant_name_normalised');
        self::assertMatchesRegularExpression('/Index Cond:[^\n]*name_normalised =/', $plan,
            "The normalised name is not an index condition:\n$plan");
        self::assertStringNotContainsString('btrim(name', $plan, "The plan applies a function to the stored name:\n$plan");
    }

    /**
     * Suppliers, the Archived view (C5 C2a; `IA.md` §5.6 / D-a): "what was archived, most recently first" — the statement
     * `ListSuppliers?archived=true` issues, from {@see SupplierReader::listStatement()}, on its second page, with and without
     * `q` (design to-measure 5). Mutation M6: drop `supplier_tenant_archived_idx` → red here and in
     * `SupplierOperationContractTest`'s D-a tie.
     */
    #[Test]
    public function theSupplierArchivedViewUsesTheArchivedIndex(): void
    {
        foreach ([null, 'Acme'] as $search) {
            [$sql, $parameters] = SupplierReader::listStatement(new SupplierListCriteria(
                limit: SupplierListCriteria::DEFAULT_LIMIT,
                sort: SupplierListCriteria::SORT_ARCHIVED_AT,
                search: $search,
                after: new Cursor('2026-10-13 02:38:16.744164+00', '00000000-0000-4000-8000-000000000000'),
                archived: true,
            ));
            self::assertStringContainsString('s.deleted_at IS NOT NULL', $sql, 'The statement explained is not the Archived view.');
            self::assertStringContainsString('(s.deleted_at, s.id) < (?::timestamptz, ?::uuid)', $sql, 'The statement explained is not the archived keyset page.');
            self::assertStringContainsString('ORDER BY s.deleted_at DESC, s.id DESC', $sql);

            // The plain page also carries the plan-shape pin (follow-up 3). `enable_bitmapscan = off` is the planner-size
            // accommodation `planWith()` describes: the seeded world holds few archived rows, and a bitmap scan plus a
            // sort would be a fact about this world's size, not about the index.
            $plan = null === $search ? $this->planWith(['enable_bitmapscan' => 'off'], $sql, $parameters) : $this->plan($sql, $parameters);
            $this->assertPlan(
                'Suppliers — the Archived view, newest first (the reader\'s keyset page'.(null === $search ? '' : ', with q').')',
                $plan,
                'supplier_tenant_archived_idx');
            if (null === $search) {
                $this->assertServedInIndexOrder($plan, 'supplier_tenant_archived_idx');
            }
        }
    }

    /**
     * Sales: "what has already been credited against this return line" — `SalesReturnReader::creditedOnReturnLine()`, the
     * term `owesACredit()`, the return-line reads and `CreditNoteWriter` all embed (`docs/session13/owed-data-c5.md`
     * follow-up 2, `Version20261015120000`). Measured by `DATA` before the index: every evaluation read every workspace's
     * `credit_note_line` rows and applied RLS as a **Filter**; `assertPlan()`'s third assertion is that failure's refusal.
     *
     * The term is taken from the source, never transcribed, and correlated to a one-row derived table carrying this
     * tenant's id, so no outer table scan enters the plan. **`enable_seqscan = off`** is the planner-size accommodation
     * `planWith()` describes: this world seeds no credit notes, and on an empty table a sequential scan is the cheapest
     * plan whatever indexes exist. With it off, the planner still chooses between this index and the shipped
     * `credit_note_line_tenant_fulfilment_line_idx` / `(tenant_id, id)` unique, which can only take `tenant_id` as an
     * index condition — so **mutation: drop the index from the migration (and the ORM attribute) → red** on the index
     * name, and the plan shows `sales_return_line_id` as a Filter.
     */
    #[Test]
    public function theCreditedOnReturnLineSubqueryUsesTheReturnLineIndex(): void
    {
        $term = SalesReturnReader::creditedOnReturnLine('rl');
        self::assertStringContainsString('cnl.sales_return_line_id = rl.id', $term, 'The term explained is not the credited-on-return-line term.');

        $plan = $this->planWith(['enable_seqscan' => 'off'], 'SELECT '.$term.' AS credited FROM '
            ."(SELECT ?::uuid AS id, NULLIF(current_setting('app.tenant_id', true), '')::uuid AS tenant_id) rl",
            ['00000000-0000-4000-8000-000000000000']);

        $this->assertPlan('Sales — credited so far against one return line', $plan, 'credit_note_line_tenant_return_line_idx');
        self::assertMatchesRegularExpression('/Index Cond:[^\n]*sales_return_line_id/', $plan,
            "The return line is not an index condition, so every credit-note line of the workspace is read:\n$plan");
    }

    /**
     * **`DeleteWarehouse`'s open purchase-order count uses the warehouse index, `status` included** (warehouse/location
     * delete-restore C4; `DATA` `wh-loc-delete-roles.md` D-2/D-3, corrected by `wh-loc-delete-roles-red.md` L-2). The Port's
     * public `COUNT` statement, read from the class (never transcribed), with a real warehouse of the seeded world and the
     * Port's own status array. Asserted: the index name with `tenant_id` an `Index Cond` (`assertPlan()`); **`status = ANY`
     * inside an `Index Cond` line** — a two-column `(tenant_id, warehouse_id)` index, which `assertPlan()` alone would accept,
     * is red; and no `Filter:` line names `warehouse_id`. The scan node is NOT asserted (L-2 measured a Bitmap Index Scan):
     * index name and `Index Cond` lines only. **`enable_seqscan = off` is a planner-size accommodation**, never the thing under
     * test: this proves the index CAN serve the statement, not that the planner picks it at volume. Mutations D-M1 (drop the
     * index) and D-M2 (two columns) → red; D-M3 (literal statuses, no `deleted_at IS NULL`) → red (the partial index cannot be
     * proven implied).
     */
    #[Test]
    public function theOpenPurchaseOrderCountForAWarehouseUsesTheWarehouseIndex(): void
    {
        $this->assertTheOpenOrderCountUsesItsIndex('purchase_order', WarehouseOpenPurchaseOrdersCount::COUNT,
            WarehouseOpenPurchaseOrdersCount::OPEN_STATUSES, 'purchase_order_tenant_warehouse_open_idx');
    }

    /** The sales twin of {@see self::theOpenPurchaseOrderCountForAWarehouseUsesTheWarehouseIndex()} (D-2). */
    #[Test]
    public function theOpenSalesOrderCountForAWarehouseUsesTheWarehouseIndex(): void
    {
        $this->assertTheOpenOrderCountUsesItsIndex('sales_order', WarehouseOpenSalesOrdersCount::COUNT,
            WarehouseOpenSalesOrdersCount::OPEN_STATUSES, 'sales_order_tenant_warehouse_open_idx');
    }

    /**
     * **BK-24's line legs are sought by item, deleted lines included** (items batch C3, `Version20261110000100`; S-2: the
     * indexes ship now). Each Port's public `NAMES_ITEM`, read from the class, against an item id. Asserted: the
     * NON-PARTIAL index (the partial `*_line_tenant_item_idx` cannot answer a statement with no `deleted_at` predicate, so a
     * pass here cannot be the old index — M24, drop the migration, is red), `tenant_id` and `inventory_item_id` both `Index
     * Cond`. **`enable_seqscan = off` is a planner-size accommodation** (the seeded world holds no order lines): this proves
     * the index CAN serve the statement, not that the planner picks it at volume.
     *
     * @return iterable<string, array{string, string}>
     */
    public static function unitInUseLegStatements(): iterable
    {
        yield 'purchase_order_line' => [ItemPurchaseLinesAnswer::NAMES_ITEM, 'purchase_order_line_tenant_item_all_idx'];
        yield 'sales_order_line' => [ItemSalesLinesAnswer::NAMES_ITEM, 'sales_order_line_tenant_item_all_idx'];
        // The catalogue table hard-deletes; its shipped non-partial index serves the leg (no migration owed).
        yield 'supplier_product' => [ItemCatalogueEntriesAnswer::NAMES_ITEM, 'supplier_product_tenant_item_idx'];
    }

    #[Test]
    #[DataProvider('unitInUseLegStatements')]
    public function aUnitInUseLegIsSoughtByItemDeletedRowsIncluded(string $statement, string $index): void
    {
        $plan = $this->planWith(['enable_seqscan' => 'off'], $statement, ['00000000-0000-4000-8000-000000000001']);

        $this->assertPlan('Inventory — does any row name this item (UpdateItem unit rule, BK-24)', $plan, $index);
        self::assertMatchesRegularExpression('/Index Cond:[^\n]*inventory_item_id = /', $plan,
            "The item is not an index condition, so every row of the workspace is read:\n$plan");
    }

    /**
     * **BK-62 — `DeleteItem`'s two open-order questions seek the lines by item.** The statements are the answers' public
     * constants. The test seeds one line on every order of both tenants, spread over 400 items, and ANALYZEs, so a
     * sequential scan is a real alternative; no planner setting is changed.
     *
     * **Either of the item's two indexes is accepted, and only those two:** `…_tenant_item_idx` (live lines) and
     * `…_tenant_item_all_idx` (every line, BK-24). Their keys are equal and this fixture has no deleted lines, so nothing
     * separates them here. The name and the condition are read off one scan, so neither can be satisfied elsewhere in the plan.
     *
     * **It covers a selective item only.** Measured 2026-12-22 with 10,000 closed orders a side and three open ones: for the
     * item on those three the planner starts from the open orders instead, rightly.
     *
     * @return iterable<string, array{string, list<string>, string}> statement, its open statuses, line table
     */
    public static function itemOpenOrderStatements(): iterable
    {
        yield 'purchase orders' => [ItemOpenPurchaseOrdersAnswer::OPEN, WarehouseOpenPurchaseOrdersCount::OPEN_STATUSES,
            'purchase_order_line'];
        yield 'sales orders' => [ItemOpenSalesOrdersAnswer::OPEN, WarehouseOpenSalesOrdersCount::OPEN_STATUSES,
            'sales_order_line'];
    }

    /** @param list<string> $statuses */
    #[Test]
    #[DataProvider('itemOpenOrderStatements')]
    public function anItemsOpenOrdersAreSoughtByItem(string $statement, array $statuses, string $lines): void
    {
        $this->seedWorld();
        $seed = 'purchase_order_line' === $lines
            ? 'INSERT INTO purchase_order_line (id, tenant_id, purchase_order_id, inventory_item_id, line_number, quantity_ordered, unit_cost, lead_time_days)
               SELECT gen_random_uuid(), ?::uuid, o.id, i.id, 1, 1, 1, 7
                 FROM (SELECT id, row_number() OVER (ORDER BY order_number) AS n FROM purchase_order) o'
            : 'INSERT INTO sales_order_line (id, tenant_id, sales_order_id, inventory_item_id, line_number, quantity, unit_price)
               SELECT gen_random_uuid(), ?::uuid, o.id, i.id, 1, 1, 1
                 FROM (SELECT id, row_number() OVER (ORDER BY order_number) AS n FROM sales_order) o';
        $seed .= ' JOIN (SELECT id, row_number() OVER (ORDER BY sku) AS n FROM inventory_item WHERE deleted_at IS NULL) i ON i.n = o.n % 400 + 1';
        foreach ([self::TENANT_A, self::TENANT_B] as $tenant) {
            $this->tenantContext()->run($tenant, fn () => $this->app()->executeStatement($seed, [$tenant]));
        }
        $this->owner()->executeStatement('ANALYZE '.$lines);
        $item = $this->tenantContext()->run(self::TENANT_A, fn (): string => (string) $this->app()->fetchOne(
            \sprintf('SELECT inventory_item_id::text FROM %s ORDER BY inventory_item_id LIMIT 1', $lines)));
        self::assertNotSame('', $item, 'Fixture: no '.$lines.' row was seeded.');

        $plan = $this->plan($statement, ['{'.implode(',', $statuses).'}', $item]);

        $this->assertPlan('Inventory — the open orders still waiting for one item (DeleteItem, BK-62)', $plan, $lines.'_tenant_item_');
        self::assertMatchesRegularExpression(
            '/(?:using|Bitmap Index Scan on) '.$lines.'_tenant_item_(?:all_)?idx\b[^\n]*\n\s+Index Cond:[^\n]*tenant_id = [^\n]*inventory_item_id = /', $plan,
            "The lines are not sought by item in one of its two indexes, so lines of other items are read:\n$plan");
    }

    /**
     * **BK-36's two supplier-move probes each seek their own partial index** (`Version20261203000100`; `docs/design/bk7-bk36/
     * red.md` FL-2; DATA's bar, `confirms.md` D-1). The statements are `PurchaseOrderWriter`'s public constants, never a
     * transcription. **No planner accommodation:** this test seeds lines into both tenants' orders — four per order, none on
     * orders whose number ends in 0, the first two deleted on orders whose number ends in 5 — and ANALYZEs, so a sequential
     * scan is a real alternative the planner turns down. Probed on a line-less order of tenant A (the probe's worst case: it
     * must prove an absence). Asserted, per probe: the named index, `tenant_id` and `purchase_order_id` both `Index Cond`
     * (the tenant from RLS), no `Filter` on `purchase_order_id`; and, from the catalogue, that the new index is still partial
     * on deleted rows — a non-partial index under the same name would still serve probe two, so the plan alone cannot see
     * its `WHERE` removed.
     *
     * **Mutations, run (2026-12-03, migration executed down/up):** the index dropped → red (probe two becomes a bitmap scan
     * of `purchase_order_line_tenant_item_all_idx`, filtered); its `WHERE` removed → red, first on probe ONE, which the
     * planner moved onto the now non-partial index (`Filter: (deleted_at IS NULL)`). That first red depends on a planner
     * choice, so the catalogue assertion stays as the backstop that does not.
     */
    #[Test]
    public function theSupplierMoveLineProbesUseTheirPartialIndexes(): void
    {
        $this->seedWorld();
        foreach ([self::TENANT_A, self::TENANT_B] as $tenant) {
            $this->tenantContext()->run($tenant, function () use ($tenant): void {
                $this->app()->executeStatement(<<<'SQL'
                    INSERT INTO purchase_order_line
                        (id, tenant_id, purchase_order_id, inventory_item_id, line_number, quantity_ordered, unit_cost, lead_time_days, deleted_at)
                    SELECT gen_random_uuid(), ?::uuid, po.id, (SELECT id FROM inventory_item ORDER BY sku LIMIT 1), l, 1, 1, 7,
                           CASE WHEN po.order_number LIKE '%5' AND l <= 2 THEN now() END
                      FROM purchase_order po CROSS JOIN generate_series(1, 4) l
                     WHERE po.order_number NOT LIKE '%0'
                    SQL, [$tenant]);
            });
        }
        $this->owner()->executeStatement('ANALYZE purchase_order_line');

        $lineless = $this->tenantContext()->run(self::TENANT_A, fn (): string => (string) $this->app()->fetchOne(
            "SELECT id FROM purchase_order WHERE order_number LIKE '%0' ORDER BY order_number LIMIT 1"));
        // Per tenant: nine orders in ten carry four lines; one in ten (number ending in 5) has two of them deleted.
        // Read per tenant, through RLS: the owner sees no row of a forced-RLS table outside a tenant context.
        foreach ([self::TENANT_A, self::TENANT_B] as $tenant) {
            $counts = $this->tenantContext()->run($tenant, fn (): array => (array) $this->app()->fetchAssociative(
                'SELECT count(*) FILTER (WHERE deleted_at IS NULL) AS live, count(*) FILTER (WHERE deleted_at IS NOT NULL) AS deleted FROM purchase_order_line'));
            self::assertSame(['live' => self::ORDERS / 10 * 9 * 4 - self::ORDERS / 10 * 2, 'deleted' => self::ORDERS / 10 * 2],
                array_map(intval(...), $counts), 'The seed did not produce the lines this plan is measured against.');
        }

        foreach ([
            'live' => [PurchaseOrderWriter::LIVE_LINE_PROBE, 'purchase_order_line_unique'],
            'deleted' => [PurchaseOrderWriter::DELETED_LINE_PROBE, 'purchase_order_line_tenant_order_deleted_idx'],
        ] as $which => [$statement, $index]) {
            $plan = $this->plan($statement, [$lineless]);
            $this->assertPlan('Purchasing — has this draft had a '.$which.' line (UpdatePurchaseOrder supplier move, BK-36)', $plan, $index);
            self::assertMatchesRegularExpression(
                '/Index (?:Only )?Scan using '.$index.' on purchase_order_line\b[^\n]*\n\s+Index Cond: \(\(tenant_id = [^\n]*\bAND \(purchase_order_id = /',
                $plan, "The $which probe does not seek $index on (tenant_id, purchase_order_id):\n$plan");
            self::assertDoesNotMatchRegularExpression('/Filter:[^\n]*purchase_order_id/', $plan,
                "The $which probe filters on the order after reading, so it is not sought:\n$plan");
        }

        self::assertStringEndsWith('WHERE (deleted_at IS NOT NULL)', (string) $this->owner()->fetchOne(
            "SELECT indexdef FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'purchase_order_line_tenant_order_deleted_idx'"),
            'purchase_order_line_tenant_order_deleted_idx is no longer partial on deleted lines: it now indexes every line.');
    }

    /** @param list<string> $statuses */
    private function assertTheOpenOrderCountUsesItsIndex(string $table, string $statement, array $statuses, string $index): void
    {
        $this->seedWorld();
        $warehouse = (string) $this->tenantContext()->run(self::TENANT_A, fn (): string => (string) $this->app()->fetchOne(
            'SELECT warehouse_id::text FROM '.$table.' ORDER BY order_number LIMIT 1'));
        self::assertNotSame('', $warehouse, 'Fixture: the seeded world has no '.$table.' row to take a warehouse from.');

        $plan = $this->planWith(['enable_seqscan' => 'off'], $statement, [$warehouse, '{'.implode(',', $statuses).'}']);

        $this->assertPlan('Warehouses — open '.$table.' rows of one warehouse (DeleteWarehouse, API-O-34)', $plan, $index);
        self::assertMatchesRegularExpression('/Index Cond:[^\n]*status = ANY/', $plan,
            "The open-status set is not an index condition, so every live order of the warehouse — history included — is read:\n$plan");
        self::assertDoesNotMatchRegularExpression('/Filter:[^\n]*warehouse_id/', $plan,
            "The warehouse is a Filter, not an index condition, so every live order of the workspace is read:\n$plan");
    }

    /** AuditLog: "what happened in this tenant, newest first". */
    #[Test]
    public function theAuditTrailScreenUsesTheOccurredAtIndex(): void
    {
        $this->assertPlan(
            'AuditLog — the tenant trail, newest first',
            $this->plan('SELECT id, event_type FROM audit_log ORDER BY occurred_at DESC LIMIT 50'),
            // Audit reads C1: renamed, deliberately, with the rebuild (`Version20261021000100`); was `audit_log_tenant_occurred_idx`.
            'audit_log_tenant_occurred_id_idx');
    }

    /**
     * **T-P — the audit-order trigger's probe is one backward index probe** (`Version20261022004000`;
     * `docs/session13/audit-order-clock-design.md` R1.3, RED L-6). Every audited write runs it once per row, so a plan that
     * reads the tenant's trail would tax every write. Measured as plpgsql runs it: a GENERIC plan
     * (`plan_cache_mode = force_generic_plan`, `PREPARE` / `EXPLAIN EXECUTE`), as `erp_app` with the tenant GUC set, so the RLS
     * qual is in the plan (measured 2026-10-22: a One-Time Filter on a `Result` above the scan). The statement text is the
     * function's probe, which `AuditLogOrderTest::theTriggerAndItsFunctionAreAsDeclared()` pins by its tenant predicate.
     */
    #[Test]
    public function theAuditOrderProbeIsOneBackwardIndexProbe(): void
    {
        $this->seedWorld();

        // A generic plan, as plpgsql settles on one: `plan_cache_mode = force_generic_plan`, `PREPARE`, `EXPLAIN EXECUTE`. The
        // arguments are literals (a utility statement takes no bind parameters; the tenant id is this class's constant). A
        // prepared statement is SESSION state on the pooled backend every later test shares, so it carries a unique name and
        // is deallocated whether or not the plan was read.
        $name = 'audit_order_probe_'.bin2hex(random_bytes(4));
        try {
            $plan = $this->tenantContext()->run(self::TENANT_A, function () use ($name): string {
                $c = $this->app();
                $c->executeStatement('SET LOCAL plan_cache_mode = force_generic_plan');
                $c->executeStatement(<<<SQL
                    PREPARE $name (uuid, timestamptz) AS
                    SELECT max(a.occurred_at) FROM public.audit_log a
                     WHERE a.tenant_id = \$1 AND a.occurred_at <= \$2 + interval '60 seconds'
                    SQL);

                return implode("\n", $c->fetchFirstColumn(\sprintf("EXPLAIN (COSTS OFF) EXECUTE %s ('%s'::uuid, now())", $name, self::TENANT_A)));
            });
        } finally {
            $this->app()->executeStatement('DEALLOCATE '.$name);
        }
        fwrite(STDERR, "\n  [EXPLAIN] AuditLog — the audit-order trigger's probe (generic plan)\n    ".str_replace("\n", "\n    ", $plan)."\n");

        self::assertMatchesRegularExpression('/Index (Only )?Scan Backward using audit_log_tenant_occurred_id_idx/', $plan,
            "The probe is not a backward scan of audit_log_tenant_occurred_id_idx:\n$plan");
        self::assertStringContainsString('Limit', $plan, "The probe reads more than the newest row:\n$plan");
        self::assertMatchesRegularExpression('/Index Cond: \(\(tenant_id = \$1\) AND \(occurred_at <= /', $plan,
            "The tenant and the 60 s bound are not both index conditions:\n$plan");
        self::assertStringContainsString("current_setting('app.tenant_id'", $plan, "The RLS qual is not in the plan:\n$plan");
        self::assertStringNotContainsString('Seq Scan', $plan);
        self::assertStringNotContainsString('Sort', $plan);
    }

    /** AuditLog / ADR-006 §2.2: "every failed login", which is why event_type is indexed at all. */
    #[Test]
    public function theFailedLoginQueryUsesTheEventTypeIndex(): void
    {
        $this->assertPlan(
            'AuditLog — failed logins (ADR-006 §2.2)',
            $this->plan(<<<'SQL'
                SELECT id, occurred_at FROM audit_log
                WHERE event_type = 'auth.login.failure'
                ORDER BY occurred_at DESC
                LIMIT 50
                SQL),
            // Audit reads C1: renamed, deliberately, with the rebuild; was `audit_log_tenant_event_idx`.
            'audit_log_tenant_event_occurred_id_idx');
    }

    /**
     * AuditLog, `/audit-log` — **the trail pages inside a 5,000-row tie group without a sort** (audit reads C1, design §5.4
     * T-1/T-2; `Version20261021000100`). The statement is {@see AuditLogEntryReader::listStatement()}'s, for each of the
     * three views, with the cursor in the middle of the group; the assertions are the stock ledger's (a)–(d) under three
     * join strategies (`assertTieGroupPage()`'s docblock): the page's `Limit` is the backward index scan's direct parent,
     * the WHOLE row comparison is an index condition, the scan stops at `limit + 1`. The display join reads `app_user`
     * (seeded: one user per tenant), so "no `Seq Scan`" is narrowed to `audit_log` (`assertPlanOn()`). **Expected red under
     * mutation M1** (the old two-column index back): only `occurred_at <= ?` is indexable and every strategy must sort.
     */
    #[Test]
    public function theAuditTrailPagesInsideATieGroupWithoutASort(): void
    {
        $this->assertAuditTieGroupPage(null, 'audit_log_tenant_occurred_id_idx', 'AuditLog — the whole trail, page inside a tie group');
    }

    /** As above, for one actor's events — `ListAuditLogEntries?actor_user_id=` on the actor index (T-2). */
    #[Test]
    public function theAuditTrailForOneActorPagesInsideATieGroupWithoutASort(): void
    {
        $this->assertAuditTieGroupPage('actor', 'audit_log_tenant_actor_occurred_id_idx', 'AuditLog — one actor\'s events, page inside a tie group');
    }

    /** As above, for one event type — `ListAuditLogEntries?event_type=` on the event index (T-2). */
    #[Test]
    public function theAuditTrailForOneEventTypePagesInsideATieGroupWithoutASort(): void
    {
        $this->assertAuditTieGroupPage('event', 'audit_log_tenant_event_occurred_id_idx', 'AuditLog — one event type, page inside a tie group');
    }

    /**
     * `/audit-log/records`, the History section (L-7) — **one record's History pages inside a 5,000-row tie group without a
     * sort** (audit reads C2, design §5.4 T-3; `Version20261021000200`). The statement is
     * {@see AuditRecordReader::listStatement()}'s: `subject_type` and `subject_id` and the row comparison in the index
     * condition, the allowlist's `IN` a `Filter`. **Expected red under the old `audit_log_tenant_subject_idx`** (it ends
     * `occurred_at`, so only `occurred_at <= ?` is indexable and the group is sorted — measured before the migration).
     */
    #[Test]
    public function aRecordsHistoryPagesInsideATieGroupWithoutASort(): void
    {
        $this->seedWorld();

        [$key, $id] = $this->tenantContext()->run(self::TENANT_A, fn (): array => [
            (string) $this->app()->fetchOne('SELECT DISTINCT occurred_at::text FROM audit_log WHERE subject_id = ?::uuid AND occurred_at = ?::timestamptz', [self::AUDIT_TIE_SUBJECT, self::AUDIT_TIE_INSTANT]),
            (string) $this->app()->fetchOne('SELECT id FROM audit_log WHERE subject_id = ?::uuid AND occurred_at = ?::timestamptz ORDER BY id DESC OFFSET 2499 LIMIT 1', [self::AUDIT_TIE_SUBJECT, self::AUDIT_TIE_INSTANT]),
        ]);
        self::assertNotSame('', $id, 'The History tie group was not seeded on its subject, so the page would be over nothing.');

        $criteria = new AuditRecordCriteria(
            subjectType: 'purchase_order',
            subjectId: self::AUDIT_TIE_SUBJECT,
            limit: AuditLogListCriteria::DEFAULT_LIMIT,
            after: new Cursor($key, $id),
        );
        [$sql, $parameters] = AuditRecordReader::listStatement($criteria);
        self::assertStringContainsString('(a.occurred_at, a.id) < (?::timestamptz, ?::uuid)', $sql, 'The statement explained is not the History keyset page.');
        self::assertSame(2, substr_count($sql, 'ORDER BY a.occurred_at DESC, a.id DESC'),
            'The order must be applied inside the page AND after the join, or the page order rests on the join strategy.');

        $this->assertAuditTieScan($sql, $parameters, 'audit_log_tenant_subject_occurred_id_idx', 'AuditLog — one record\'s History, page inside a tie group', $criteria->limit);

        $plan = $this->planWith([], $sql, $parameters);
        self::assertMatchesRegularExpression('/Index Cond:[^\n]*subject_type[^\n]*subject_id/', $plan, "The subject bound is not an index condition:\n$plan");
        self::assertMatchesRegularExpression('/Filter:[^\n]*event_type = ANY/', $plan, "The allowlist is expected as a Filter on the index scan (design §5.3):\n$plan");
    }

    /**
     * `/audit-log/records?include_parts=true` — **a customer's History with its contacts and addresses** (`RESIDUAL_GAPS.md`
     * G-53): each subject's rows are read along the subject index with the cursor inside its index condition, and the removed
     * parts are found along the event index, so no step reads the trail from end to end. Explained as planned and with each other
     * join strategy forced. {@see self::assertAuditTieScan()} is not reused: it expects one scan with `loops=1`, and here there is
     * one per subject. The removed branch may be an index scan or a bitmap scan, so only the index's name is asserted.
     *
     * Its world is seeded here, after `seedWorld()`, whose row counts are asserted: one customer with 3 live and 2 removed parts
     * of each kind, 5 events on every part, and other customers' updates and removals around them. What many removals cost is
     * G-113, and is not asserted.
     */
    #[Test]
    public function aCustomersHistoryWithItsPartsIsReadAlongTheIndexes(): void
    {
        $this->seedWorld();
        $customer = '0198a5d0-0000-4000-8000-000000000053';
        $this->insertAsOwnerForTenant(self::TENANT_A,
            "INSERT INTO customer (id, tenant_id, code, name, country_code, currency_code) VALUES (?::uuid, ?::uuid, 'C-PARTS', 'Parts Customer', 'GB', 'EUR')",
            [$customer, self::TENANT_A]);
        $key = "encode(sha256(gen_random_uuid()::text::bytea), 'hex')";
        $this->insertAsOwnerForTenant(self::TENANT_A,
            "INSERT INTO customer_contact (id, tenant_id, customer_id, name, is_primary, idempotency_key, request_digest)
             SELECT gen_random_uuid(), ?::uuid, ?::uuid, 'Contact ' || g, false, $key, $key FROM generate_series(1, 3) g", [self::TENANT_A, $customer]);
        $this->insertAsOwnerForTenant(self::TENANT_A,
            "INSERT INTO customer_address (id, tenant_id, customer_id, kind, address_line, city, postal_code, country_code, idempotency_key, request_digest)
             SELECT gen_random_uuid(), ?::uuid, ?::uuid, 'shipping', g || ' High Street', 'London', 'EC2R 8AH', 'GB', $key, $key FROM generate_series(1, 3) g", [self::TENANT_A, $customer]);
        foreach (RecordHistorySubjects::partsOf('customer') as $part => [, $deleted]) {
            // 5 events on each live part; 4 and then the removal on each removed one.
            $this->insertAsOwnerForTenant(self::TENANT_A, <<<SQL
                INSERT INTO audit_log (id, tenant_id, event_type, actor_label, subject_type, subject_id, metadata, occurred_at)
                SELECT gen_random_uuid(), p.tenant_id, CASE WHEN p.gone AND g = 5 THEN '$deleted' ELSE '$part.updated' END, 'system', '$part', p.id,
                       CASE WHEN p.gone AND g = 5 THEN jsonb_build_object('customer_id', p.customer_id) ELSE '{}'::jsonb END,
                       '2025-08-01 00:00:00+00'::timestamptz + g * interval '1 hour'
                FROM (SELECT id, tenant_id, customer_id, false AS gone FROM $part WHERE customer_id = ?::uuid
                      UNION ALL SELECT gen_random_uuid(), ?::uuid, ?::uuid, true FROM generate_series(1, 2)) p, generate_series(1, 5) g
                SQL, [$customer, self::TENANT_A, $customer]);
            // Everyone else's: 2,000 updates and 100 removals.
            $this->insertAsOwnerForTenant(self::TENANT_A, <<<SQL
                INSERT INTO audit_log (id, tenant_id, event_type, actor_label, subject_type, subject_id, metadata, occurred_at)
                SELECT gen_random_uuid(), ?::uuid, CASE WHEN g > 2000 THEN '$deleted' ELSE '$part.updated' END, 'system', '$part', gen_random_uuid(),
                       CASE WHEN g > 2000 THEN jsonb_build_object('customer_id', gen_random_uuid()) ELSE '{}'::jsonb END,
                       '2025-08-02 00:00:00+00'::timestamptz - g * interval '1 minute'
                FROM generate_series(1, 2100) g
                SQL, [self::TENANT_A]);
        }
        $this->owner()->executeStatement('ANALYZE audit_log, customer_contact, customer_address');

        // The cursor sits in the middle of this customer's 50 rows.
        $rows = $this->tenantContext()->run(self::TENANT_A, fn (): array => $this->app()->fetchAllAssociative(
            ...AuditRecordReader::listStatement(new AuditRecordCriteria('customer', $customer, limit: AuditLogListCriteria::MAXIMUM_LIMIT, includeParts: true))));
        self::assertCount(50, $rows, 'The customer\'s parts were not seeded as described, so the plan would be over something else.');
        $criteria = new AuditRecordCriteria('customer', $customer, after: new Cursor((string) $rows[24]['occurred_at'], (string) $rows[24]['id']), includeParts: true);
        [$sql, $parameters] = AuditRecordReader::listStatement($criteria);

        $subject = 'audit_log_tenant_subject_occurred_id_idx';
        foreach ([
            'as planned' => [],
            'merge join forced' => ['enable_nestloop' => 'off', 'enable_hashjoin' => 'off'],
            'hash join forced' => ['enable_nestloop' => 'off', 'enable_mergejoin' => 'off'],
        ] as $strategy => $settings) {
            $plan = $this->planWith($settings, $sql, $parameters);
            $this->assertPlanOn('audit_log', 'AuditLog — a customer\'s History with its parts ('.$strategy.')', $plan, $subject);
            self::assertMatchesRegularExpression('/ using '.$subject.' on audit_log[^\n]*\n\s*Index Cond:[^\n]*ROW\((?:\w+\.)?occurred_at, (?:\w+\.)?id\) < ROW\(/', $plan,
                "[$strategy] The cursor is not an index condition of each subject's own scan:\n$plan");
            self::assertStringContainsString('audit_log_tenant_event_occurred_id_idx', $plan,
                "[$strategy] The removed parts are not found along the event index:\n$plan");
        }
    }

    /**
     * Each of C1's three (and C2's one) concurrently built indexes exists and is VALID (design R1.3; L-1): a failed `CREATE INDEX
     * CONCURRENTLY` leaves `indisvalid = false`, which an `IF NOT EXISTS` would have accepted as done. And the three indexes
     * they replace are gone (replace, not add: `audit_log` grows without bound). Read from `pg_index`, as the owner.
     */
    #[Test]
    public function theRebuiltAuditIndexesAreValidAndTheOldOnesAreGone(): void
    {
        $rows = $this->owner()->fetchAllKeyValue(<<<'SQL'
            SELECT c.relname, i.indisvalid FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
            WHERE c.relname IN ('audit_log_tenant_occurred_id_idx', 'audit_log_tenant_actor_occurred_id_idx', 'audit_log_tenant_event_occurred_id_idx',
                                'audit_log_tenant_subject_occurred_id_idx',
                                'audit_log_tenant_occurred_idx', 'audit_log_tenant_actor_idx', 'audit_log_tenant_event_idx', 'audit_log_tenant_subject_idx')
            ORDER BY c.relname
            SQL);

        self::assertSame([
            'audit_log_tenant_actor_occurred_id_idx' => true,
            'audit_log_tenant_event_occurred_id_idx' => true,
            'audit_log_tenant_occurred_id_idx' => true,
            // Audit reads C2: the History index, rebuilt the same way (`Version20261021000200`); the old one gone.
            'audit_log_tenant_subject_occurred_id_idx' => true,
        ], array_map(static fn (mixed $valid): bool => true === $valid || 't' === $valid || 1 === $valid || '1' === $valid, $rows));
    }

    /** Sales / ADR-004: "invoices past their due date" — collections, and the at-risk-account signal. */
    #[Test]
    public function theOverdueInvoiceQueryUsesThePartialStatusIndex(): void
    {
        $this->assertPlan(
            'Sales — unpaid invoices by due date (ADR-004 at-risk signal)',
            $this->plan(<<<'SQL'
                SELECT id, invoice_number, due_at FROM invoice
                WHERE status IN ('issued', 'overdue')
                ORDER BY due_at
                LIMIT 50
                SQL),
            'invoice_tenant_due_idx');
    }

    /** Warehouses / Inventory: "what is physically in this bin" — the pick list. */
    #[Test]
    public function thePickListUsesTheLocationLedStockIndex(): void
    {
        $this->seedWorld();

        $locationId = $this->tenantContext()->run(self::TENANT_A, fn (): string =>
            (string) $this->app()->fetchOne("SELECT id FROM storage_location WHERE code = 'BIN1' LIMIT 1"));

        $this->assertPlan(
            'Inventory — everything held in one bin',
            $this->plan(<<<'SQL'
                SELECT inventory_item_id, qty_on_hand FROM stock_level
                WHERE storage_location_id = ?::uuid
                LIMIT 100
                SQL, [$locationId]),
            'stock_level_tenant_location_idx');
    }

    /**
     * Inventory, `/stock` (stock reads C1, 2026-10-14; design §4.2, T-13; `DATA` §1.4 "C1 (optional, recommended)"): the
     * statements `ListStockLevels` actually issues, from {@see StockLevelReader::listStatement()}, one per scope — a bin's
     * stock on `stock_level_tenant_location_idx`, an item's on `stock_level_unique` (`tenant_id, inventory_item_id, …`).
     * Both scopes are bounded (TB-1c), so a Sort above the scan is allowed here and not asserted against.
     *
     * **T-13, measured 2026-10-15:** the plan seq-scans `storage_location` (8 rows) and `warehouse` (4 rows) for the
     * display joins and reaches `stock_level` through the intended index, so {@see self::assertPlan()}'s blanket "no
     * `Seq Scan`" cannot hold for a joined read of two tiny reference tables. This test alone uses
     * {@see self::assertPlanOn()} — `Seq Scan on stock_level` refused — and `assertPlan()` itself is untouched.
     */
    #[Test]
    public function theStockLevelListUsesItsScopeIndexes(): void
    {
        $this->seedWorld();

        [$locationId, $itemId] = $this->tenantContext()->run(self::TENANT_A, fn (): array => [
            (string) $this->app()->fetchOne("SELECT id FROM storage_location WHERE code = 'BIN1' LIMIT 1"),
            (string) $this->app()->fetchOne("SELECT id FROM inventory_item WHERE sku = 'SKU-42'"),
        ]);

        foreach ([
            [StockLevelReader::SCOPE_LOCATION, $locationId, 'stock_level_tenant_location_idx', 'one bin\'s stock'],
            [StockLevelReader::SCOPE_ITEM, $itemId, 'stock_level_unique', 'one item\'s stock'],
        ] as [$scope, $id, $index, $label]) {
            $sql = StockLevelReader::listStatement($scope);
            self::assertStringContainsString('WHERE sl.'.$scope.' = ?::uuid', $sql, 'The statement explained is not the '.$scope.' scope.');

            $this->assertPlanOn('stock_level', 'Inventory — /stock, '.$label.' (the reader\'s statement)', $this->plan($sql, [$id]), $index);

            // G6-C0 (`g6-c0-red.md` L-4): `CreateExport` runs the same statement with its cap's `LIMIT ?` appended.
            $limited = StockLevelReader::listStatement($scope, true);
            self::assertSame($sql.' LIMIT ?', $limited, 'The export\'s stock-level statement is no longer the list\'s plus LIMIT.');
            $this->assertPlanOn('stock_level', 'Inventory — /stock, '.$label.' (CreateExport, LIMIT cap + 1)', $this->plan($limited, [$id, 11]), $index);
        }
    }

    /**
     * Inventory, `/stock-movements` — **the movement ledger pages inside a 5,000-row tie group without a sort** (stock reads
     * C2; `DATA` §1.4; `Version20261015000100`). The statement is {@see StockMovementReader::listStatement()}'s, the cursor
     * sits in the middle of the group (its 2,500th row in `id DESC` order), and on top of the index and RLS checks:
     * (a) no `Sort` node of any kind (`Sort`, `Incremental Sort`, top-N); (b) a backward index scan on the new index — a
     * bitmap scan is unordered; (c) the WHOLE row comparison `ROW(occurred_at, id) < ROW(…)` is an index condition, not a
     * `Filter`; (d) the scan returns at most `limit + 1` rows, so `LIMIT` stops it inside the group.
     *
     * `assertPlan()`'s blanket "no `Seq Scan`" is narrowed to `stock_movement` for these two tests only, with this recorded
     * reason (final RED M-3; `DATA` §1.4 item 6): the display joins seq-scan the seeded `storage_location` (8 rows) —
     * measured on the first run of this test, plan in the build log. **Positive control, run (not predicted):** with the two
     * old indexes restored in place of the new ones, both tests go red on (a) and (d) (build log, C2 mutation DATA-1).
     *
     * **Every join strategy, not the one the planner happens to pick** (shipped-defect fix, 2026-10-16,
     * `docs/session13/ledger-plan-fix-progress.md`). The scan is estimated at ONE row inside a tie group (Postgres costs a
     * row comparison from its first column), so the planner's choice between a nested loop and a merge join with
     * `storage_location` was a coin toss decided by where the seed's random uuids fell: the per-item test failed 1 run in
     * 10 at `6339297`, the merge join reading and sorting all 2,500 cursor-matching rows. The statement now cuts the page
     * from `stock_movement` alone, so each test explains it three times — as planned, with a merge join forced
     * (`enable_nestloop` and `enable_hashjoin` off) and with a hash join forced (`enable_nestloop` and `enable_mergejoin` off). `planWith()`'s settings here force the
     * thing under test, a join strategy; they are not a size accommodation. **(a) is restated, not loosened:** the page's
     * `Limit` must be the index scan's DIRECT parent — no `Sort` of any kind between the scan and the `LIMIT` that stops it
     * — and with (d) bounding the scan to `limit + 1` rows, every node above that `Limit` handles at most one page of
     * movements: the only sorts a forced join may add are the re-ordering of that page and, for a merge join, of the parent
     * table it merges against (measured: the forced merge join sorts `inventory_item`), never of the tie group. The statement
     * must also carry the order TWICE (inside the page and outside the joins): without the outer `ORDER BY`, the page's
     * order would again rest on the join the planner chose. **Mutations, run (progress note):** with the old statement
     * restored, the order-twice assertion goes red; with that assertion also disabled, the as-planned pass goes red on (a)
     * on 5 runs of 5 (its scan's parent is a join, not the `LIMIT`), and the old statement under a forced merge or hash join
     * reads and sorts all 2,500 cursor-matching rows (probe) — the defect itself.
     */
    #[Test]
    public function theMovementLedgerPagesInsideATieGroupWithoutASort(): void
    {
        $this->assertTieGroupPage(null, 'stock_movement_tenant_occurred_id_idx', 'Inventory — the movement ledger, page inside a tie group');
    }

    /** As above, for one item's movements — `ListStockMovements?inventory_item_id=` on the item index. */
    #[Test]
    public function theMovementLedgerForOneItemPagesInsideATieGroupWithoutASort(): void
    {
        $this->assertTieGroupPage(true, 'stock_movement_tenant_item_occurred_id_idx', 'Inventory — one item\'s movements, page inside a tie group');
    }

    /** @param 'actor'|'event'|null $filter */
    private function assertAuditTieGroupPage(?string $filter, string $index, string $label): void
    {
        $this->seedWorld();

        [$actor, $key, $id] = $this->tenantContext()->run(self::TENANT_A, function (): array {
            $user = (string) $this->app()->fetchOne("SELECT id FROM app_user WHERE email = 'plan-seed@example.com'");

            return [
                $user,
                (string) $this->app()->fetchOne('SELECT DISTINCT occurred_at::text FROM audit_log WHERE occurred_at = ?::timestamptz', [self::AUDIT_TIE_INSTANT]),
                (string) $this->app()->fetchOne('SELECT id FROM audit_log WHERE occurred_at = ?::timestamptz ORDER BY id DESC OFFSET 2499 LIMIT 1', [self::AUDIT_TIE_INSTANT]),
            ];
        });
        self::assertNotSame('', $actor, 'The plan seed user was not found, so the actor view would page over nothing.');

        $criteria = new AuditLogListCriteria(
            limit: AuditLogListCriteria::DEFAULT_LIMIT,
            actorUserId: 'actor' === $filter ? $actor : null,
            eventType: 'event' === $filter ? self::AUDIT_TIE_EVENT : null,
            after: new Cursor($key, $id),
        );
        [$sql, $parameters] = AuditLogEntryReader::listStatement($criteria);
        self::assertStringContainsString('(a.occurred_at, a.id) < (?::timestamptz, ?::uuid)', $sql, 'The statement explained is not the trail\'s keyset page.');
        self::assertSame(2, substr_count($sql, 'ORDER BY a.occurred_at DESC, a.id DESC'),
            'The order must be applied inside the page AND after the join, or the page order rests on the join strategy.');

        $this->assertAuditTieScan($sql, $parameters, $index, $label, $criteria->limit);
    }

    /**
     * The four assertions every audit tie-group page owes, under three join strategies — C1's, shared with C2's History
     * page (T-3) rather than copied.
     *
     * @param list<mixed> $parameters
     */
    private function assertAuditTieScan(string $sql, array $parameters, string $index, string $label, int $limit): void
    {
        foreach ([
            'as planned' => [],
            'merge join forced' => ['enable_nestloop' => 'off', 'enable_hashjoin' => 'off'],
            'hash join forced' => ['enable_nestloop' => 'off', 'enable_mergejoin' => 'off'],
        ] as $strategy => $settings) {
            $plan = $this->planWith($settings, $sql, $parameters);
            $this->assertPlanOn('audit_log', $label.' ('.$strategy.')', $plan, $index);

            self::assertMatchesRegularExpression('/(^|->)\s*Limit \(actual[^\n]*\n\s*->\s+Index Scan Backward using '.$index.' /m', $plan,
                "(a) [$strategy] Something sits between the index scan and the LIMIT that stops it — the page is sorted, not read in index order inside the tie group:\n$plan");
            self::assertStringContainsString('Index Scan Backward using '.$index, $plan, "(b) [$strategy] Not an ordered backward scan of the new index:\n$plan");
            self::assertMatchesRegularExpression('/Index Cond:[^\n]*ROW\((a\.)?occurred_at, (a\.)?id\) < ROW\(/', $plan,
                "(c) [$strategy] The row comparison is not an index condition:\n$plan");
            self::assertMatchesRegularExpression('/Index Scan Backward using '.$index.'[^\n]*rows=(\d+) loops=1/', $plan);
            preg_match('/Index Scan Backward using '.$index.'[^\n]*rows=(\d+) loops=1/', $plan, $m);
            self::assertLessThanOrEqual($limit + 1, (int) $m[1], "(d) [$strategy] The scan read past LIMIT inside the tie group:\n$plan");
        }
    }

    private function assertTieGroupPage(?bool $byItem, string $index, string $label): void
    {
        $this->seedWorld();

        [$itemId, $key, $id] = $this->tenantContext()->run(self::TENANT_A, function (): array {
            $item = (string) $this->app()->fetchOne('SELECT id FROM inventory_item WHERE sku = ?', [self::TIE_SKU]);

            return [
                $item,
                (string) $this->app()->fetchOne('SELECT DISTINCT occurred_at::text FROM stock_movement WHERE inventory_item_id = ?::uuid AND occurred_at = ?::timestamptz', [$item, self::TIE_INSTANT]),
                (string) $this->app()->fetchOne('SELECT id FROM stock_movement WHERE inventory_item_id = ?::uuid AND occurred_at = ?::timestamptz ORDER BY id DESC OFFSET 2499 LIMIT 1', [$item, self::TIE_INSTANT]),
            ];
        });

        $criteria = new StockMovementListCriteria(
            limit: StockMovementListCriteria::DEFAULT_LIMIT,
            inventoryItemId: null === $byItem ? null : $itemId,
            after: new Cursor($key, $id),
        );
        [$sql, $parameters] = StockMovementReader::listStatement($criteria);
        self::assertStringContainsString('(m.occurred_at, m.id) < (?::timestamptz, ?::uuid)', $sql, 'The statement explained is not the ledger keyset page.');
        self::assertSame(2, substr_count($sql, 'ORDER BY m.occurred_at DESC, m.id DESC'),
            'The order must be applied inside the page AND after the joins, or the page order rests on the join strategy.');

        foreach ([
            'as planned' => [],
            'merge join forced' => ['enable_nestloop' => 'off', 'enable_hashjoin' => 'off'],
            'hash join forced' => ['enable_nestloop' => 'off', 'enable_mergejoin' => 'off'],
        ] as $strategy => $settings) {
            $plan = $this->planWith($settings, $sql, $parameters);
            $this->assertPlanOn('stock_movement', $label.' ('.$strategy.')', $plan, $index);

            self::assertMatchesRegularExpression('/(^|->)\s*Limit \(actual[^\n]*\n\s*->\s+Index Scan Backward using '.$index.' /m', $plan,
                "(a) [$strategy] Something sits between the index scan and the LIMIT that stops it — the page is sorted, not read in index order inside the tie group:\n$plan");
            self::assertStringContainsString('Index Scan Backward using '.$index, $plan, "(b) [$strategy] Not an ordered backward scan of the new index:\n$plan");
            self::assertMatchesRegularExpression('/Index Cond:[^\n]*ROW\((m\.)?occurred_at, (m\.)?id\) < ROW\(/', $plan,
                "(c) [$strategy] The row comparison is not an index condition:\n$plan");
            self::assertMatchesRegularExpression('/Index Scan Backward using '.$index.'[^\n]*rows=(\d+) loops=1/', $plan);
            preg_match('/Index Scan Backward using '.$index.'[^\n]*rows=(\d+) loops=1/', $plan, $m);
            self::assertLessThanOrEqual($criteria->limit + 1, (int) $m[1], "(d) [$strategy] The scan read past LIMIT inside the tie group:\n$plan");
        }
    }

    /**
     * Purchasing, `/goods-receipts` (remaining-ops G1; RED L-6 and its review) — **the receipt register, read backward along
     * `goods_receipt_number_unique`** on its second page. The statement is {@see GoodsReceiptReader::listStatement()}'s
     * (customers' L-4 rule), explained as planned and with each other join strategy forced (`5c183a4`'s rule: the planner's
     * join choice must not decide whether the page is cut). Asserted: (a) the scan is ordered and backward; (b) the cursor's
     * `receipt_number` bound is an index condition; (c) no plain `Sort` sits above it — an `Incremental Sort` presorted on
     * `receipt_number` is allowed, the stated cost of keeping API-18's `(sort key, id)` cursor on a unique key (review L-1);
     * (d) the scan stops near `LIMIT`. `assertPlanOn()` narrows "no `Seq Scan`" to `goods_receipt`: the display joins may
     * seq-scan the tiny seeded `app_user`.
     */
    #[Test]
    public function theReceiptRegisterIsReadBackwardAlongTheNumberIndex(): void
    {
        $criteria = new GoodsReceiptListCriteria(
            limit: GoodsReceiptListCriteria::DEFAULT_LIMIT,
            after: new Cursor('GR-000500', '00000000-0000-4000-8000-000000000000'),
        );
        [$sql, $parameters] = GoodsReceiptReader::listStatement($criteria);
        self::assertStringContainsString('(gr.receipt_number, gr.id) < (?, ?::uuid)', $sql, 'The statement explained is not the register keyset page.');
        self::assertSame(2, substr_count($sql, 'ORDER BY gr.receipt_number DESC, gr.id DESC'),
            'The order must be applied inside the page AND after the joins, or the page order rests on the join strategy.');

        $this->assertReceiptPage($sql, $parameters, 'goods_receipt_number_unique', 'receipt_number', 'Purchasing — the receipt register, second page', $criteria->limit);
    }

    /**
     * Purchasing, `/goods-receipts?purchase_order_id=` (remaining-ops G1; RED L-6) — **one order's receipts, read backward
     * along `goods_receipt_tenant_order_idx`, on a page inside a 1,000-row same-instant group of that order** (the review's
     * M-3: a deep single-order fixture, a cursor in the middle of the group). **No new index:** the index serves the order
     * and the `received_at` half of the keyset; the `id` half is an `Incremental Sort` over the tie group, which is the
     * accepted cost (`API.md` §15.1) — so (c) allows exactly that and refuses a plain `Sort`, and (d) is bounded by the tie
     * group plus a page, not by the page: inside a tie group the scan reads the group (measured 501), never the whole order. Mutations (progress note): reorder by `receipt_number`, or make the order
     * predicate unindexable, and this goes red.
     */
    #[Test]
    public function oneOrdersReceiptsAreReadBackwardAlongTheOrderIndexInsideATieGroup(): void
    {
        $this->seedWorld();

        [$order, $key, $id] = $this->tenantContext()->run(self::TENANT_A, function (): array {
            $order = (string) $this->app()->fetchOne('SELECT id FROM purchase_order WHERE order_number = ?', [self::DEEP_ORDER]);

            return [
                $order,
                (string) $this->app()->fetchOne('SELECT DISTINCT received_at::text FROM goods_receipt WHERE purchase_order_id = ?::uuid AND received_at = ?::timestamptz', [$order, self::RECEIPT_TIE_INSTANT]),
                (string) $this->app()->fetchOne('SELECT id FROM goods_receipt WHERE purchase_order_id = ?::uuid AND received_at = ?::timestamptz ORDER BY id DESC OFFSET 499 LIMIT 1', [$order, self::RECEIPT_TIE_INSTANT]),
            ];
        });

        $criteria = new GoodsReceiptListCriteria(
            limit: GoodsReceiptListCriteria::DEFAULT_LIMIT,
            purchaseOrderId: $order,
            after: new Cursor($key, $id),
        );
        [$sql, $parameters] = GoodsReceiptReader::listStatement($criteria);
        self::assertStringContainsString('gr.purchase_order_id = ?::uuid', $sql, 'The statement explained is not the order\'s view.');
        self::assertStringContainsString('(gr.received_at, gr.id) < (?::timestamptz, ?::uuid)', $sql, 'The statement explained is not the order\'s keyset page.');
        self::assertSame(2, substr_count($sql, 'ORDER BY gr.received_at DESC, gr.id DESC'),
            'The order must be applied inside the page AND after the joins, or the page order rests on the join strategy.');

        // (d), bounded by the accepted cost (RED review L-3): inside the tie group the scan may read the group, never the order.
        $this->assertReceiptPage($sql, $parameters, 'goods_receipt_tenant_order_idx', 'received_at', 'Purchasing — one order\'s receipts, page inside a tie group',
            intdiv(self::DEEP_RECEIPTS, 3) + $criteria->limit);
    }

    /**
     * Sales, `/fulfilments` (BK-53) — **the shipment register, read backward along `fulfilment_number_unique`** on its second
     * page: {@see self::theReceiptRegisterIsReadBackwardAlongTheNumberIndex()}'s twin, one module over, over
     * {@see FulfilmentReader::listStatement()}. The page is cut from `fulfilment` alone, so its four display joins (order,
     * shipper, customer, warehouse) cannot decide whether the scan stops at `LIMIT`, whichever join strategy is forced.
     */
    #[Test]
    public function theShipmentRegisterIsReadBackwardAlongTheNumberIndex(): void
    {
        $criteria = new FulfilmentListCriteria(
            limit: 50,
            after: new Cursor('FUL-000500', '00000000-0000-4000-8000-000000000000'),
        );
        [$sql, $parameters] = FulfilmentReader::listStatement($criteria);
        self::assertStringContainsString('(f.fulfilment_number, f.id) < (?, ?::uuid)', $sql, 'The statement explained is not the register keyset page.');
        self::assertSame(2, substr_count($sql, 'ORDER BY f.fulfilment_number DESC, f.id DESC'),
            'The order must be applied inside the page AND after the joins, or the page order rests on the join strategy.');

        $this->assertReceiptPage($sql, $parameters, 'fulfilment_number_unique', 'fulfilment_number', 'Sales — the shipment register, second page', $criteria->limit, 'fulfilment');
    }

    /**
     * **BK-21 — the pick queue, unfiltered, uses `sales_order_tenant_open_idx`** (`docs/design/bk21-final-red.md` M-1): the
     * statement `ListPickQueueEntries` issues, from {@see PickQueueReader::listStatement()}, on a SECOND page, without and
     * with `q` (where `order_number` is a Filter, not an Index Cond), under three join strategies. The page is cut from
     * `sales_order` alone, so the display joins cannot decide whether the scan stops at it. The index is
     * `(tenant_id, ordered_at)` with no `id`, so an Incremental Sort presorted on `ordered_at` is the one node allowed
     * between the page's LIMIT and the scan (the `ed3dede` precedent). **Its ground:** `seedWorld()` gives every order a
     * distinct `ordered_at` (`now() - g hours`), so each tie group is one row and the incremental sort sorts nothing. Real
     * data can tie: the ORM writes `ordered_at` at second precision, so orders confirmed in the same second share one; the
     * sort is then bounded by that group and the `(ordered_at, id)` keyset stays correct. **Mutations:** drop the index (M13′), drop
     * `deleted_at IS NULL` (M4), or join before cutting the page (M25) → red here.
     */
    #[Test]
    public function thePickQueueUsesTheOpenOrderIndex(): void
    {
        $this->seedWorld();
        [$key, $id] = $this->queueCursor(null);

        foreach ([null, 'SO-'] as $search) {
            $criteria = new PickQueueCriteria(limit: 20, search: $search, after: new Cursor($key, $id));
            [$sql, $parameters] = PickQueueReader::listStatement($criteria);
            self::assertStringContainsString('(so.ordered_at, so.id) > (?::timestamptz, ?::uuid)', $sql, 'The statement explained is not the queue\'s keyset page.');
            self::assertSame(1, substr_count($sql, 'ORDER BY so.ordered_at ASC, so.id ASC'), 'The page is not cut in index order inside the derived table.');
            self::assertSame(1, substr_count($sql, 'ORDER BY p.ordered_at ASC, p.id ASC'), 'The page is not ordered again after the joins.');

            $this->assertQueuePage($sql, $parameters, 'sales_order_tenant_open_idx', 'Sales — the pick queue, second page'.(null === $search ? '' : ', with q'),
                null === $search ? $criteria->limit : null, true);
        }
    }

    /**
     * **BK-21 — the pick queue for one warehouse uses `sales_order_tenant_warehouse_awaiting_pick_idx`**, with NO sort node at
     * all: `(tenant_id, warehouse_id, ordered_at, id)` serves the whole keyset. Its own seed (design R5): `seedWorld()` has
     * two warehouses, so a warehouse filter is ~50% selective and the planner may fairly choose either index; here tenant A
     * gains twenty more warehouses, each with a hundred open orders, and the test filters on one. **Mutations:** drop the
     * index (M13) or build it without the trailing `id` (M14) → red here.
     */
    #[Test]
    public function thePickQueueForOneWarehouseUsesTheWarehouseAwaitingPickIndex(): void
    {
        $this->seedWorld();
        $this->insertAsOwnerForTenant(self::TENANT_A, <<<'SQL'
            INSERT INTO warehouse (id, tenant_id, code, name, country_code)
            SELECT gen_random_uuid(), ?::uuid, 'QW' || lpad(g::text, 2, '0'), 'Queue warehouse ' || g, 'DE'
            FROM generate_series(1, 20) g
            SQL, [self::TENANT_A]);
        $this->insertAsOwnerForTenant(self::TENANT_A, <<<'SQL'
            INSERT INTO sales_order (id, tenant_id, order_number, customer_id, warehouse_id, currency_code, status, ordered_at, ship_to_country_code,
                                     idempotency_key, request_digest)
            SELECT gen_random_uuid(), ?::uuid, 'SO-' || lpad((700000 + g)::text, 6, '0'),
                   (SELECT id FROM customer ORDER BY code LIMIT 1),
                   (SELECT id FROM warehouse WHERE code LIKE 'QW%' ORDER BY code LIMIT 1 OFFSET (g % 20)),
                   'EUR', CASE WHEN g % 2 = 0 THEN 'confirmed' ELSE 'partially_fulfilled' END,
                   now() - (g || ' minutes')::interval, 'DE',
                   encode(sha256(gen_random_uuid()::text::bytea), 'hex'),
                   encode(sha256(gen_random_uuid()::text::bytea), 'hex')
            FROM generate_series(1, 2000) g
            SQL, [self::TENANT_A]);
        $this->owner()->executeStatement('ANALYZE warehouse, sales_order');

        $warehouse = $this->tenantContext()->run(self::TENANT_A, fn (): string => (string) $this->app()->fetchOne("SELECT id FROM warehouse WHERE code = 'QW07'"));
        [$key, $id] = $this->queueCursor($warehouse);

        foreach ([null, 'SO-7'] as $search) {
            $criteria = new PickQueueCriteria(limit: 20, warehouseId: $warehouse, search: $search, after: new Cursor($key, $id));
            [$sql, $parameters] = PickQueueReader::listStatement($criteria);
            self::assertStringContainsString('so.warehouse_id = ?::uuid', $sql, 'The statement explained is not the warehouse view.');
            self::assertSame(1, substr_count($sql, 'ORDER BY so.ordered_at ASC, so.id ASC'));
            self::assertSame(1, substr_count($sql, 'ORDER BY p.ordered_at ASC, p.id ASC'));

            $this->assertQueuePage($sql, $parameters, 'sales_order_tenant_warehouse_awaiting_pick_idx',
                'Sales — the pick queue for one warehouse, second page'.(null === $search ? '' : ', with q'),
                null === $search ? $criteria->limit : null, false,
                // `enable_bitmapscan = off`: the planner-size accommodation `planWith()` describes, measured 2026-11-05 — at
                // a hundred open orders per warehouse the planner reads the 80 rows past the cursor with a bitmap scan and a
                // top-N sort; real volume makes the ordered index scan cheaper. It never decides which index is chosen.
                ['enable_bitmapscan' => 'off']);
        }
    }

    /**
     * A real second-page cursor for the queue (the twentieth row's raw `ordered_at` text and id), read as `erp_app`.
     *
     * @return array{string, string}
     */
    private function queueCursor(?string $warehouse): array
    {
        return $this->tenantContext()->run(self::TENANT_A, function () use ($warehouse): array {
            $row = $this->app()->fetchAssociative(
                "SELECT ordered_at::text AS k, id::text AS i FROM sales_order WHERE deleted_at IS NULL AND status IN ('confirmed', 'partially_fulfilled')"
                .' AND ordered_at IS NOT NULL'.(null === $warehouse ? '' : ' AND warehouse_id = ?::uuid')
                .' ORDER BY ordered_at, id OFFSET 19 LIMIT 1',
                null === $warehouse ? [] : [$warehouse]);
            self::assertIsArray($row, 'The seed holds fewer than twenty queued orders, so there is no second page to explain.');

            return [(string) $row['k'], (string) $row['i']];
        });
    }

    /**
     * {@see self::assertReceiptPage()}'s forward twin (final review M-1): under each join strategy, an index scan (never
     * Backward) of `$index` on `sales_order`; the cursor's `ordered_at` bound an index condition; between the page's LIMIT and
     * the scan, only an Incremental Sort presorted on `ordered_at` — or, where `$sortAllowed` is false, nothing; and the scan
     * reads at most `$limit + 2` rows.
     *
     * @param list<int|string> $parameters
     */
    /** @param array<string, 'off'> $accommodation planner-size settings added to every strategy, each caller saying why */
    private function assertQueuePage(string $sql, array $parameters, string $index, string $label, ?int $limit, bool $sortAllowed, array $accommodation = []): void
    {
        foreach ([
            'as planned' => [],
            'merge join forced' => ['enable_nestloop' => 'off', 'enable_hashjoin' => 'off'],
            'hash join forced' => ['enable_nestloop' => 'off', 'enable_mergejoin' => 'off'],
        ] as $strategy => $settings) {
            $plan = $this->planWith($accommodation + $settings, $sql, $parameters);
            $this->assertPlanOn('sales_order', $label.' ('.$strategy.')', $plan, $index);

            self::assertStringContainsString('Index Scan using '.$index, $plan, "(a) [$strategy] Not an ordered forward scan of $index:\n$plan");
            self::assertMatchesRegularExpression('/Index Scan using '.$index.'[^\n]*\n(\s+[A-Z][^\n]*\n)*?\s+Index Cond:[^\n]*(\bordered_at >=? |ROW\((\w+\.)?ordered_at, (\w+\.)?id\) > ROW\()/', $plan,
                "(b) [$strategy] The cursor's ordered_at bound is not an index condition of the scan, so the page is filtered, not sought:\n$plan");
            $lines = explode("\n", $plan);
            $scanAt = null;
            foreach ($lines as $n => $line) {
                if (str_contains($line, 'Index Scan using '.$index)) {
                    $scanAt = $n;
                    break;
                }
            }
            self::assertNotNull($scanAt);
            $limitAt = null;
            for ($n = $scanAt - 1; $n >= 0; --$n) {
                if (1 === preg_match('/->\s+Limit \(actual/', $lines[$n])) {
                    $limitAt = $n;
                    break;
                }
            }
            self::assertNotNull($limitAt, "(c) [$strategy] No LIMIT above the scan, so nothing stops it:\n$plan");
            $between = \array_slice($lines, $limitAt + 1, $scanAt - $limitAt - 1);
            $nodes = array_values(array_filter($between, static fn (string $line): bool => str_contains($line, '->')));
            if (!$sortAllowed) {
                self::assertSame([], $nodes, "(c) [$strategy] A node sits between the scan and the page's LIMIT; this index serves the whole keyset:\n$plan");
            }
            foreach ($nodes as $node) {
                self::assertMatchesRegularExpression('/->\s+Incremental Sort \(actual/', $node,
                    "(c) [$strategy] Something other than an Incremental Sort sits between the scan and the page's LIMIT:\n$plan");
            }
            if ([] !== $nodes) {
                self::assertMatchesRegularExpression('/^\s+Presorted Key: (\w+\.)?ordered_at$/m', implode("\n", $between),
                    "(c) [$strategy] The Incremental Sort is not presorted on ordered_at:\n$plan");
            }
            if (null !== $limit) {
                preg_match('/Index Scan using '.$index.'[^\n]*rows=(\d+) loops=1/', $plan, $m);
                self::assertNotSame([], $m, "(d) [$strategy] No scan row count:\n$plan");
                self::assertLessThanOrEqual($limit + 2, (int) $m[1], "(d) [$strategy] The scan read past its bound ($limit + 2):\n$plan");
            }
        }
    }

    /**
     * One page of a document register: `goods_receipt`'s, or another table's by name (`fulfilment`, BK-53).
     *
     * @param list<int|string> $parameters
     */
    private function assertReceiptPage(string $sql, array $parameters, string $index, string $key, string $label, ?int $limit, string $table = 'goods_receipt'): void
    {
        foreach ([
            'as planned' => [],
            'merge join forced' => ['enable_nestloop' => 'off', 'enable_hashjoin' => 'off'],
            'hash join forced' => ['enable_nestloop' => 'off', 'enable_mergejoin' => 'off'],
        ] as $strategy => $settings) {
            $plan = $this->planWith($settings, $sql, $parameters);
            $this->assertPlanOn($table, $label.' ('.$strategy.')', $plan, $index);

            self::assertStringContainsString('Index Scan Backward using '.$index, $plan, "(a) [$strategy] Not an ordered backward scan of $index:\n$plan");
            self::assertMatchesRegularExpression('/Index Scan Backward using '.$index.'[^\n]*\n(\s+[A-Z][^\n]*\n)*?\s+Index Cond:[^\n]*\b'.$key.' <=? /', $plan,
                "(b) [$strategy] The cursor's $key bound is not an index condition of the scan, so the page is filtered, not sought:\n$plan");
            // (c): between the page's own LIMIT and the scan, the only node allowed is an Incremental Sort presorted on the key.
            $lines = explode("\n", $plan);
            $scanAt = null;
            foreach ($lines as $n => $line) {
                if (str_contains($line, 'Index Scan Backward using '.$index)) {
                    $scanAt = $n;
                    break;
                }
            }
            self::assertNotNull($scanAt);
            $limitAt = null;
            for ($n = $scanAt - 1; $n >= 0; --$n) {
                if (1 === preg_match('/->\s+Limit \(actual/', $lines[$n])) {
                    $limitAt = $n;
                    break;
                }
            }
            self::assertNotNull($limitAt, "(c) [$strategy] No LIMIT above the scan, so nothing stops it:\n$plan");
            $between = \array_slice($lines, $limitAt + 1, $scanAt - $limitAt - 1);
            $nodes = array_values(array_filter($between, static fn (string $line): bool => str_contains($line, '->')));
            foreach ($nodes as $node) {
                self::assertMatchesRegularExpression('/->\s+Incremental Sort \(actual/', $node,
                    "(c) [$strategy] Something other than an Incremental Sort sits between the scan and the page's LIMIT:\n$plan");
            }
            if ([] !== $nodes) {
                self::assertMatchesRegularExpression('/^\s+Presorted Key: (\w+\.)?'.$key.'$/m', implode("\n", $between),
                    "(c) [$strategy] The Incremental Sort is not presorted on $key, so the index order does not serve the page:\n$plan");
            }
            if (null !== $limit) {
                preg_match('/Index Scan Backward using '.$index.'[^\n]*rows=(\d+) loops=1/', $plan, $m);
                self::assertNotSame([], $m, "(d) [$strategy] No scan row count:\n$plan");
                self::assertLessThanOrEqual($limit + 2, (int) $m[1], "(d) [$strategy] The scan read past its bound ($limit + 2):\n$plan");
            }
        }
    }
}
