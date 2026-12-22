<?php

declare(strict_types=1);

namespace App\Modules\Inventory\Application\Port\Sales;

/**
 * What {@see ItemOpenSalesOrders} answers (BK-62): how many open sales orders still need the item, and the first three
 * order numbers, ascending. The asker shows the numbers only to a holder of `sales_order.view` (`SEC` TO CONFIRM); the
 * count goes to whoever may delete the item (`RESIDUAL_GAPS.md` G-46).
 */
final readonly class OpenSalesOrders
{
    /** @param list<string> $firstNumbers at most three, ascending; empty only when `$count` is 0 */
    public function __construct(
        public int $count,
        public array $firstNumbers,
    ) {
    }
}
