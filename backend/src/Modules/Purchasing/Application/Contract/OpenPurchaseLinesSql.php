<?php

declare(strict_types=1);

namespace App\Modules\Purchasing\Application\Contract;

/**
 * **What placed purchase orders still owe, as SQL** ({@see OpenPurchaseSupply} says which orders and lines count). Written once:
 * the API's reorder read uses it, and so do Ask's two tools, which read on their own login and can share the text but not the
 * reader.
 *
 * **The status predicate is written as the partial index's own**: `status IN ('ordered', 'partially_received')` with
 * `deleted_at IS NULL`, literals and not parameters, so the planner can prove the predicate implied and read
 * `purchase_order_tenant_open_idx`. A `NOT IN (…)` or a bound parameter spelling the same set defeats that (`ReorderPlanTest` P-1).
 */
final class OpenPurchaseLinesSql
{
    /**
     * What a `purchase_order_line pol` row still owes. The order page's `quantity_outstanding` is the same expression
     * (`PurchaseOrderLineRow::OUTSTANDING`), so "on order" can't drift from what a buyer sees on the line.
     */
    public const OUTSTANDING = '(pol.quantity_ordered - pol.quantity_received)';

    public const FROM = ' FROM purchase_order po'
        .' JOIN purchase_order_line pol ON pol.tenant_id = po.tenant_id AND pol.purchase_order_id = po.id';

    public const WHERE = " WHERE po.deleted_at IS NULL AND po.status IN ('ordered', 'partially_received') AND pol.deleted_at IS NULL";

    /** Each item's outstanding quantity, floored at 0. No item list is passed, so there is no large array parameter. */
    public const ON_ORDER = 'SELECT pol.inventory_item_id::text AS item, SUM(GREATEST(0, '.self::OUTSTANDING.'))::text AS on_order'
        .self::FROM.self::WHERE
        .' GROUP BY pol.inventory_item_id';
}
