<?php

declare(strict_types=1);

namespace App\Modules\Ai\Application\Tool;

/** How much of one item is on hand in one warehouse. No storage location, not even how many there are (`RESIDUAL_GAPS.md` G-47). */
final readonly class StockRow
{
    /**
     * @param string|null $warehouse null when none of the item is on hand anywhere
     * @param string      $onHand    everything in that warehouse, whether or not it can be picked
     */
    public function __construct(
        public string $sku,
        public string $itemName,
        public string $unit,
        public ?string $warehouse,
        public string $onHand,
    ) {
    }
}
