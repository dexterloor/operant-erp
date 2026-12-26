<?php

declare(strict_types=1);

namespace App\Modules\Ai\Application\Tool;

/** One item to reorder. Quantities are decimal strings at scale 6, in the item's own unit. No cost and no currency. */
final readonly class ReorderRow
{
    public function __construct(
        public string $sku,
        public string $itemName,
        public string $unit,
        public string $onHandPickable,
        public string $onOrder,
        public string $reorderPoint,
        public string $reorderQuantity,
        public string $suggestedQuantity,
        public ?string $preferredSupplier,
        public ?int $leadTimeDays,
    ) {
    }
}
