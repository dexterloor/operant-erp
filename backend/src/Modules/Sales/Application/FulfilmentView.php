<?php

declare(strict_types=1);

namespace App\Modules\Sales\Application;

/** One fulfilment, as `FulfilmentReader` reads it. `FulfilmentResource` serializes it. No money field. */
final readonly class FulfilmentView
{
    /**
     * @param list<FulfilmentLineView> $lines
     */
    public function __construct(
        public string $id,
        public string $fulfilmentNumber,
        public string $shippedAt,
        public SalesOrderRef $salesOrder,
        public SalesActorRef $shippedBy,
        public array $lines,
        /** The order's customer (BK-53). */
        public SalesCustomerRef $customer,
        /** The shipment's own warehouse, never the order's (BK-53). */
        public SalesNamedRef $warehouse,
    ) {
    }
}
