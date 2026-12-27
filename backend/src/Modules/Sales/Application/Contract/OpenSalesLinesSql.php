<?php

declare(strict_types=1);

namespace App\Modules\Sales\Application\Contract;

/**
 * **What confirmed sales orders still have to ship, as SQL.** The order page's `quantity_outstanding` takes its subtraction from here
 * (`SalesOrderLineRow::QUANTITY_OUTSTANDING`), and Ask's sales lookup takes the rest: it reads on its own login, so it can share the
 * text but not a reader.
 *
 * **The status predicate is written as the partial index's own**, literals and not parameters, so that the planner can prove it and
 * read `sales_order_tenant_open_idx`. `SalesOrderViews::SEGMENTS['open']` names the same statuses, and a test holds the two equal.
 */
final class OpenSalesLinesSql
{
    /**
     * What a `sales_order_line sol` row has left to ship. It is right only for an order that isn't cancelled, and none is in
     * {@see self::WHERE}. `sales_order_line_qty_sane` keeps it from going below 0.
     */
    public const REMAINING = 'sol.quantity - sol.quantity_fulfilled';

    public const FROM = ' FROM sales_order so'
        .' JOIN sales_order_line sol ON sol.tenant_id = so.tenant_id AND sol.sales_order_id = so.id';

    /** An order in these statuses has a day it was ordered; only SQL run by the owner can leave it out, and the pick queue skips it too. */
    public const WHERE = " WHERE so.deleted_at IS NULL AND so.status IN ('confirmed', 'partially_fulfilled') AND so.ordered_at IS NOT NULL AND sol.deleted_at IS NULL";
}
