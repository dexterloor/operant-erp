<?php

declare(strict_types=1);

namespace App\Modules\Ai\Application\Tool;

/** One sales order line with something left to ship. No money, no address, and not who raised the order. */
final readonly class SalesRow
{
    /**
     * @param string|null $customerCode null, as the name is, for a person who may not see customers. It is there because two customers
     *                                  can have the same name
     */
    public function __construct(
        public string $orderNumber,
        public string $status,
        public ?string $customerCode,
        public ?string $customer,
        public string $warehouse,
        public string $sku,
        public string $itemName,
        public string $quantityOutstanding,
        public string $unit,
    ) {
    }
}
