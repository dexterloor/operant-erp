<?php

declare(strict_types=1);

namespace App\Modules\Ai\Application\Tool;

/** What a stock answer says beside its rows. It covers everything that matched, the rows past the 25th included. */
final readonly class StockSummary
{
    /**
     * @param int    $items      how many items matched
     * @param int    $warehouses in how many warehouses the item is on hand; a figure only when one item matched
     * @param string $onHand     everything on hand, as the database adds it up. A figure only when one item matched, because the units
     *                           of two items can differ
     * @param string $unit       the first item's
     */
    public function __construct(public int $items, public int $warehouses, public string $onHand, public string $unit)
    {
    }

    public function isAnyOnHand(): bool
    {
        return 1 === preg_match('/[1-9]/', $this->onHand);
    }
}
