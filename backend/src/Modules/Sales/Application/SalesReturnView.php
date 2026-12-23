<?php

declare(strict_types=1);

namespace App\Modules\Sales\Application;

/**
 * One sales return, as `SalesReturnReader` reads it. `SalesReturnResource` serializes it. **No money field.**
 *
 * `$creditBlockedByPayment` is `null` when the caller does not hold `invoice.view`: the field is then ABSENT from the
 * body, not null (`RED-4` M4-1; R-14's hold-test shape) — `SalesReturnResource` drops it.
 */
final readonly class SalesReturnView
{
    /**
     * @param list<SalesReturnLineView> $lines
     */
    public function __construct(
        public string $id,
        public string $salesReturnNumber,
        public string $reason,
        public string $returnedAt,
        public FulfilmentRef $fulfilment,
        public ?InvoiceNumberRef $invoice,
        public ?InvoiceNumberRef $creditTarget,
        public bool $deducts,
        public SalesActorRef $recordedBy,
        public string $createdAt,
        public array $lines,
        /** The shipment's order's customer, never read through an invoice (BK-68). */
        public SalesCustomerRef $customer,
        public ?bool $creditBlockedByPayment,
        /** G-29 / G-30 part 3 (design §5): a decision is owed on some line; `null` (absent) without `invoice.view`. */
        public ?bool $adjustmentDecisionOwed = null,
    ) {
    }
}
