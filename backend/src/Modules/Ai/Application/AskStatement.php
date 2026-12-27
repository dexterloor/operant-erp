<?php

declare(strict_types=1);

namespace App\Modules\Ai\Application;

use App\Modules\Inventory\Application\Contract\ManagedItemsSql;
use App\Modules\Purchasing\Application\Contract\OpenPurchaseLinesSql;
use App\Modules\Sales\Application\Contract\OpenSalesLinesSql;

/**
 * **Every statement Ask can run, and there is no other way to run one** (`ARCHITECTURE.md` AI-SQL-1). A case is text fixed in
 * code; what a person or the model supplies is a bound value, and each parameter is written with its cast.
 *
 * {@see self::reads()} says which tables and columns a statement touches, in any clause, and {@see self::permissions()} which codes
 * allow that. `AiReadMapTest` holds both to `SECURITY_MODEL.md` PC-8's map and to what PostgreSQL says the statement reads, so a
 * column can't be added here alone.
 *
 * A supplier, a customer or an item is found by its whole code or by any part of its name, capitals ignored ({@see Tool\TypedName}).
 * Archived ones count: an old order can still name one, and "no such supplier" would be untrue. Only the stock lookup leaves out an
 * archived item, and only when none of it is left.
 */
enum AskStatement: string
{
    private const SUPPLIER_MATCHES = '(lower(s.code) = lower(CAST(:supplier AS text)) OR s.name ~* CAST(:supplier_pattern AS text))';

    private const CUSTOMER_MATCHES = '(lower(c.code) = lower(CAST(:customer AS text)) OR c.name ~* CAST(:customer_pattern AS text))';

    private const ITEM_MATCHES = '(lower(i.sku) = lower(CAST(:item AS text)) OR i.name ~* CAST(:item_pattern AS text))';

    private const TODAY = "(now() AT TIME ZONE 'UTC')::date";

    private const EXPECTED_DAY = "(po.expected_at AT TIME ZONE 'UTC')::date";

    private const PURCHASE_LINE = 'SELECT po.order_number, po.status, w.name AS warehouse,'
        ." (po.ordered_at AT TIME ZONE 'UTC')::date::text AS ordered_day, ".self::EXPECTED_DAY.'::text AS expected_day,'
        .' CASE WHEN po.expected_at IS NOT NULL THEN GREATEST(0, '.self::TODAY.' - '.self::EXPECTED_DAY.') END AS days_late,'
        .' i.sku, i.name AS item_name, i.unit_of_measure_code, '.OpenPurchaseLinesSql::OUTSTANDING.'::text AS outstanding,'
        .' COUNT(*) OVER () AS matched';

    private const PURCHASE_LINE_FROM = OpenPurchaseLinesSql::FROM
        .' JOIN warehouse w ON w.tenant_id = po.tenant_id AND w.id = po.warehouse_id'
        .' JOIN inventory_item i ON i.tenant_id = pol.tenant_id AND i.id = pol.inventory_item_id';

    private const PURCHASE_LINE_WHERE = OpenPurchaseLinesSql::WHERE
        .' AND '.OpenPurchaseLinesSql::OUTSTANDING.' > 0'
        ." AND CASE CAST(:due AS text) WHEN 'any' THEN true WHEN 'no_date' THEN po.expected_at IS NULL"
        ." WHEN 'late' THEN ".self::EXPECTED_DAY.' < '.self::TODAY
        ." WHEN 'next_7_days' THEN ".self::EXPECTED_DAY.' BETWEEN '.self::TODAY.' AND '.self::TODAY.' + 7 ELSE false END'
        .' AND (CAST(:item AS text) IS NULL OR '.self::ITEM_MATCHES.')';

    private const PURCHASE_LINE_ORDER = ' ORDER BY po.expected_at NULLS LAST, po.order_number, pol.line_number, pol.id LIMIT '.AskRows::MAX_ROWS;

    private const SALES_LINE = 'SELECT so.order_number, so.status, w.name AS warehouse, i.sku, i.name AS item_name, i.unit_of_measure_code,'
        .' ('.OpenSalesLinesSql::REMAINING.')::text AS outstanding, COUNT(*) OVER () AS matched';

    private const SALES_LINE_FROM = OpenSalesLinesSql::FROM
        .' JOIN warehouse w ON w.tenant_id = so.tenant_id AND w.id = so.warehouse_id'
        .' JOIN inventory_item i ON i.tenant_id = sol.tenant_id AND i.id = sol.inventory_item_id';

    private const SALES_LINE_WHERE = OpenSalesLinesSql::WHERE
        .' AND ('.OpenSalesLinesSql::REMAINING.') > 0'
        .' AND (CAST(:item AS text) IS NULL OR '.self::ITEM_MATCHES.')';

    private const SALES_LINE_ORDER = ' ORDER BY so.ordered_at, so.order_number, sol.line_number, sol.id LIMIT '.AskRows::MAX_ROWS;

    /** Without its cast a zero would lose the six decimals every quantity has. */
    private const NONE = 'CAST(0 AS numeric(19,6))';

    /** The items whose stock is managed, with what can be picked of each. The reorder screen's own statement. */
    case ManagedItems = ManagedItemsSql::STATEMENT;

    /** What is on order of each item. The reorder screen's own statement. */
    case OnOrder = OpenPurchaseLinesSql::ON_ORDER;

    /** The preferred supplier of each item with its terms, and whether it is the one asked for. Never its cost. */
    case PreferredSuppliers = 'SELECT p.item_id::text AS item, s.name AS supplier, s.deleted_at IS NOT NULL AS archived,'
        .' sp.lead_time_days, sp.min_order_quantity::text AS min_order_quantity,'
        .' (CAST(:supplier AS text) IS NULL OR '.self::SUPPLIER_MATCHES.') AS asked_for'
        .' FROM unnest(CAST(:item_ids AS uuid[]), CAST(:supplier_ids AS uuid[])) AS p(item_id, supplier_id)'
        .' JOIN supplier s ON s.id = p.supplier_id'
        .' LEFT JOIN supplier_product sp ON sp.tenant_id = s.tenant_id AND sp.supplier_id = s.id AND sp.inventory_item_id = p.item_id';

    /**
     * Each item that matches, with what is on hand in each warehouse; one row of 0 when that is nothing. It counts what the stock
     * screen counts: quarantine, archived locations and archived warehouses too. An archived item is here only when some of it is on
     * hand, which a customer's return can do. The location is only the way from the stock to its warehouse.
     */
    case ItemStock = 'SELECT i.sku, i.name AS item_name, i.unit_of_measure_code, s.warehouse,'
        .' COALESCE(s.on_hand, '.self::NONE.')::text AS on_hand,'
        .' (SUM(COALESCE(s.on_hand, '.self::NONE.')) OVER ())::text AS all_on_hand,'
        .' COUNT(s.warehouse) OVER () AS warehouses, i.items, COUNT(*) OVER () AS matched'
        .' FROM (SELECT i.tenant_id, i.id, i.sku, i.name, i.unit_of_measure_code, COUNT(*) OVER () AS items'
        .' FROM inventory_item i'
        .' WHERE '.self::ITEM_MATCHES
        .' AND (i.deleted_at IS NULL OR EXISTS (SELECT 1 FROM stock_level x'
        .' WHERE x.tenant_id = i.tenant_id AND x.inventory_item_id = i.id AND x.qty_on_hand > 0))) i'
        .' LEFT JOIN LATERAL (SELECT w.id AS warehouse_id, w.name AS warehouse, SUM(sl.qty_on_hand) AS on_hand'
        .' FROM stock_level sl'
        .' JOIN storage_location loc ON loc.tenant_id = sl.tenant_id AND loc.id = sl.storage_location_id'
        .' JOIN warehouse w ON w.tenant_id = loc.tenant_id AND w.id = loc.warehouse_id'
        .' WHERE sl.tenant_id = i.tenant_id AND sl.inventory_item_id = i.id AND sl.qty_on_hand > 0'
        .' GROUP BY w.id, w.name) s ON true'
        .' ORDER BY i.sku, i.id, s.warehouse, s.warehouse_id LIMIT '.AskRows::MAX_ROWS;

    /** Purchase order lines that haven't fully arrived. It doesn't mention suppliers: it is for people who may not see them. */
    case PurchaseLines = self::PURCHASE_LINE.self::PURCHASE_LINE_FROM.self::PURCHASE_LINE_WHERE.self::PURCHASE_LINE_ORDER;

    /** The same lines with each order's supplier, all of them or one supplier's. */
    case PurchaseLinesWithSupplier = self::PURCHASE_LINE.', s.name AS supplier'.self::PURCHASE_LINE_FROM
        .' JOIN supplier s ON s.tenant_id = po.tenant_id AND s.id = po.supplier_id'
        .self::PURCHASE_LINE_WHERE
        .' AND (CAST(:supplier AS text) IS NULL OR '.self::SUPPLIER_MATCHES.')'
        .self::PURCHASE_LINE_ORDER;

    /** Sales order lines with something left to ship. It doesn't mention customers: it is for people who may not see them. */
    case SalesLines = self::SALES_LINE.self::SALES_LINE_FROM.self::SALES_LINE_WHERE.self::SALES_LINE_ORDER;

    /** The same lines with each order's customer, all of them or one customer's. */
    case SalesLinesWithCustomer = self::SALES_LINE.', c.code AS customer_code, c.name AS customer'.self::SALES_LINE_FROM
        .' JOIN customer c ON c.tenant_id = so.tenant_id AND c.id = so.customer_id'
        .self::SALES_LINE_WHERE
        .' AND (CAST(:customer AS text) IS NULL OR '.self::CUSTOMER_MATCHES.')'
        .self::SALES_LINE_ORDER;

    /** Whether any supplier has the name or code that was typed. */
    case FindSupplier = 'SELECT 1 AS found FROM supplier s WHERE '.self::SUPPLIER_MATCHES.' LIMIT 1';

    /** Whether any customer has the name or code that was typed. */
    case FindCustomer = 'SELECT 1 AS found FROM customer c WHERE '.self::CUSTOMER_MATCHES.' LIMIT 1';

    /** Whether any item has the name or code that was typed. */
    case FindItem = 'SELECT 1 AS found FROM inventory_item i WHERE '.self::ITEM_MATCHES.' LIMIT 1';

    /** @return non-empty-list<string> every code a person needs for this statement to be run for them */
    public function permissions(): array
    {
        return match ($this) {
            self::ManagedItems, self::ItemStock => ['inventory_item.view', 'stock_level.view'],
            self::OnOrder, self::PurchaseLines => ['purchase_order.view'],
            self::PreferredSuppliers => ['supplier.view', 'supplier_product.view'],
            self::PurchaseLinesWithSupplier => ['purchase_order.view', 'supplier.view'],
            self::SalesLines => ['sales_order.view'],
            self::SalesLinesWithCustomer => ['customer.view', 'sales_order.view'],
            self::FindSupplier => ['supplier.view'],
            self::FindCustomer => ['customer.view'],
            self::FindItem => ['inventory_item.view'],
        };
    }

    /** @return array<string, list<string>> table => columns, in the order `AiReadMapTest` compares them */
    public function reads(): array
    {
        $purchaseLines = [
            'inventory_item' => ['id', 'name', 'sku', 'tenant_id', 'unit_of_measure_code'],
            'purchase_order' => ['deleted_at', 'expected_at', 'id', 'order_number', 'ordered_at', 'status', 'tenant_id', 'warehouse_id'],
            'purchase_order_line' => ['deleted_at', 'id', 'inventory_item_id', 'line_number', 'purchase_order_id', 'quantity_ordered', 'quantity_received', 'tenant_id'],
            'warehouse' => ['id', 'name', 'tenant_id'],
        ];
        $salesLines = [
            'inventory_item' => ['id', 'name', 'sku', 'tenant_id', 'unit_of_measure_code'],
            'sales_order' => ['deleted_at', 'id', 'order_number', 'ordered_at', 'status', 'tenant_id', 'warehouse_id'],
            'sales_order_line' => ['deleted_at', 'id', 'inventory_item_id', 'line_number', 'quantity', 'quantity_fulfilled', 'sales_order_id', 'tenant_id'],
            'warehouse' => ['id', 'name', 'tenant_id'],
        ];

        return match ($this) {
            self::ManagedItems => [
                'inventory_item' => ['deleted_at', 'id', 'name', 'reorder_point', 'reorder_quantity', 'sku', 'supplier_id', 'tenant_id', 'unit_of_measure_code'],
                'stock_level' => ['inventory_item_id', 'qty_on_hand', 'storage_location_id', 'tenant_id'],
                // Only to decide which bins count, never to say which they are.
                'storage_location' => ['deleted_at', 'id', 'kind', 'tenant_id', 'warehouse_id'],
                'warehouse' => ['deleted_at', 'id', 'tenant_id'],
            ],
            self::OnOrder => [
                'purchase_order' => ['deleted_at', 'id', 'status', 'tenant_id'],
                'purchase_order_line' => ['deleted_at', 'inventory_item_id', 'purchase_order_id', 'quantity_ordered', 'quantity_received', 'tenant_id'],
            ],
            self::PreferredSuppliers => [
                'supplier' => ['code', 'deleted_at', 'id', 'name', 'tenant_id'],
                'supplier_product' => ['inventory_item_id', 'lead_time_days', 'min_order_quantity', 'supplier_id', 'tenant_id'],
            ],
            self::ItemStock => [
                'inventory_item' => ['deleted_at', 'id', 'name', 'sku', 'tenant_id', 'unit_of_measure_code'],
                'stock_level' => ['inventory_item_id', 'qty_on_hand', 'storage_location_id', 'tenant_id'],
                // Only to get from the stock to its warehouse, never to say where in it.
                'storage_location' => ['id', 'tenant_id', 'warehouse_id'],
                'warehouse' => ['id', 'name', 'tenant_id'],
            ],
            self::PurchaseLines => $purchaseLines,
            self::PurchaseLinesWithSupplier => [
                'inventory_item' => $purchaseLines['inventory_item'],
                'purchase_order' => ['deleted_at', 'expected_at', 'id', 'order_number', 'ordered_at', 'status', 'supplier_id', 'tenant_id', 'warehouse_id'],
                'purchase_order_line' => $purchaseLines['purchase_order_line'],
                'supplier' => ['code', 'id', 'name', 'tenant_id'],
                'warehouse' => $purchaseLines['warehouse'],
            ],
            self::SalesLines => $salesLines,
            self::SalesLinesWithCustomer => [
                'customer' => ['code', 'id', 'name', 'tenant_id'],
                'inventory_item' => $salesLines['inventory_item'],
                'sales_order' => ['customer_id', 'deleted_at', 'id', 'order_number', 'ordered_at', 'status', 'tenant_id', 'warehouse_id'],
                'sales_order_line' => $salesLines['sales_order_line'],
                'warehouse' => $salesLines['warehouse'],
            ],
            self::FindSupplier => ['supplier' => ['code', 'name']],
            self::FindCustomer => ['customer' => ['code', 'name']],
            self::FindItem => ['inventory_item' => ['name', 'sku']],
        };
    }
}
