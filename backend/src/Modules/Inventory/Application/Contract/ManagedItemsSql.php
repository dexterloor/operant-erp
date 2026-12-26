<?php

declare(strict_types=1);

namespace App\Modules\Inventory\Application\Contract;

/**
 * **Every managed item with its pickable on-hand total, as one statement** ({@see ReorderStock} says what *managed* and *on hand*
 * mean). Read by `ReorderStockReader` for the API and by Ask's reorder tool on its own login.
 *
 * One aggregate pass over the workspace's stock: it is grouped once and joined, never probed per item (`ReorderPlanTest` P-2
 * asserts no `SubPlan`).
 */
final class ManagedItemsSql
{
    public const STATEMENT = 'SELECT i.id::text AS id, i.sku, i.name, i.unit_of_measure_code, i.reorder_point::text AS reorder_point,'
        .' i.reorder_quantity::text AS reorder_quantity, i.supplier_id::text AS supplier_id, s.on_hand::text AS on_hand'
        .' FROM inventory_item i'
        .' LEFT JOIN (SELECT sl.tenant_id, sl.inventory_item_id, SUM(sl.qty_on_hand) AS on_hand'
        .' FROM stock_level sl '.PickableStockSql::FROM
        .' WHERE '.PickableStockSql::WHERE
        .' GROUP BY sl.tenant_id, sl.inventory_item_id) s ON s.tenant_id = i.tenant_id AND s.inventory_item_id = i.id'
        .' WHERE i.deleted_at IS NULL AND (i.reorder_point > 0 OR i.reorder_quantity > 0)'
        .' ORDER BY i.sku, i.id';
}
