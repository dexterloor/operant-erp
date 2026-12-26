<?php

declare(strict_types=1);

namespace App\Modules\Ai\Application;

use App\Modules\Inventory\Application\Contract\ManagedItemsSql;
use App\Modules\Purchasing\Application\Contract\OpenPurchaseLinesSql;

/**
 * **Every statement Ask can run, and there is no other way to run one** (`ARCHITECTURE.md` AI-SQL-1). A case is text fixed in
 * code; what a person or the model supplies is a bound value, and each parameter is written with its cast.
 *
 * {@see self::reads()} says which tables and columns a statement touches, in any clause, and {@see self::permissions()} which codes
 * allow that. `AiReadMapTest` holds both to `SECURITY_MODEL.md` PC-8's map and to what PostgreSQL says the statement reads, so a
 * column can't be added here alone.
 *
 * A supplier or an item is found by its whole code or by any part of its name, capitals ignored ({@see Tool\TypedName}). Archived
 * ones count: an old order can still name one, and "no such supplier" would be untrue.
 */
enum AskStatement: string
{
    private const SUPPLIER_MATCHES = '(lower(s.code) = lower(CAST(:supplier AS text)) OR s.name ILIKE CAST(:supplier_like AS text))';

    private const ITEM_MATCHES = '(lower(i.sku) = lower(CAST(:item AS text)) OR i.name ILIKE CAST(:item_like AS text))';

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

    /** Purchase order lines that haven't fully arrived. It doesn't mention suppliers: it is for people who may not see them. */
    case PurchaseLines = self::PURCHASE_LINE.self::PURCHASE_LINE_FROM.self::PURCHASE_LINE_WHERE.self::PURCHASE_LINE_ORDER;

    /** The same lines with each order's supplier, all of them or one supplier's. */
    case PurchaseLinesWithSupplier = self::PURCHASE_LINE.', s.name AS supplier'.self::PURCHASE_LINE_FROM
        .' JOIN supplier s ON s.tenant_id = po.tenant_id AND s.id = po.supplier_id'
        .self::PURCHASE_LINE_WHERE
        .' AND (CAST(:supplier AS text) IS NULL OR '.self::SUPPLIER_MATCHES.')'
        .self::PURCHASE_LINE_ORDER;

    /** Whether any supplier has the name or code that was typed. */
    case FindSupplier = 'SELECT 1 AS found FROM supplier s WHERE '.self::SUPPLIER_MATCHES.' LIMIT 1';

    /** Whether any item has the name or code that was typed. */
    case FindItem = 'SELECT 1 AS found FROM inventory_item i WHERE '.self::ITEM_MATCHES.' LIMIT 1';

    /** @return non-empty-list<string> every code a person needs for this statement to be run for them */
    public function permissions(): array
    {
        return match ($this) {
            self::ManagedItems => ['inventory_item.view', 'stock_level.view'],
            self::OnOrder, self::PurchaseLines => ['purchase_order.view'],
            self::PreferredSuppliers => ['supplier.view', 'supplier_product.view'],
            self::PurchaseLinesWithSupplier => ['purchase_order.view', 'supplier.view'],
            self::FindSupplier => ['supplier.view'],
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
            self::PurchaseLines => $purchaseLines,
            self::PurchaseLinesWithSupplier => [
                'inventory_item' => $purchaseLines['inventory_item'],
                'purchase_order' => ['deleted_at', 'expected_at', 'id', 'order_number', 'ordered_at', 'status', 'supplier_id', 'tenant_id', 'warehouse_id'],
                'purchase_order_line' => $purchaseLines['purchase_order_line'],
                'supplier' => ['code', 'id', 'name', 'tenant_id'],
                'warehouse' => $purchaseLines['warehouse'],
            ],
            self::FindSupplier => ['supplier' => ['code', 'name']],
            self::FindItem => ['inventory_item' => ['name', 'sku']],
        };
    }
}
