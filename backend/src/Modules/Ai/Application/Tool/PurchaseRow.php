<?php

declare(strict_types=1);

namespace App\Modules\Ai\Application\Tool;

/** One purchase order line that hasn't fully arrived. Days are `YYYY-MM-DD`, UTC. No money, and not who raised the order. */
final readonly class PurchaseRow
{
    /**
     * @param string|null $supplier null for a person who may not see suppliers
     * @param int|null    $daysLate 0 when it isn't late; null without an expected day
     */
    public function __construct(
        public string $orderNumber,
        public string $status,
        public ?string $supplier,
        public string $warehouse,
        public string $orderedDay,
        public ?string $expectedDay,
        public ?int $daysLate,
        public string $sku,
        public string $itemName,
        public string $quantityOutstanding,
        public string $unit,
    ) {
    }
}
