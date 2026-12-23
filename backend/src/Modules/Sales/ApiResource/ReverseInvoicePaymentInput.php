<?php

declare(strict_types=1);

namespace App\Modules\Sales\ApiResource;

use ApiPlatform\Metadata\ApiProperty;
use Symfony\Component\Serializer\Attribute\SerializedName;

/**
 * `ReverseInvoicePayment`'s body — §4.2's `Accepted request fields` cell is `reason` and `expected_version`
 * (sales step 6 C6, BK-69).
 *
 * **`reason` is required** (§8.3, OI-2): a reversal without one is 422 `/reason` `required`, decided after the status guard so an
 * unpaid invoice is told it is not paid first. It lands in `audit_log.metadata` as `{"reason": …}` — `invoice` has no
 * free-text column — and API-9 refuses any other field rather than ignoring it.
 */
final class ReverseInvoicePaymentInput
{
    #[ApiProperty(required: true, schema: ['type' => 'string'])]
    public ?string $reason = null;

    /** `mixed` and without a default (BK-69): a wrong type is refused at its own pointer, and `null` is not read as "not sent". */
    #[SerializedName('expected_version')]
    // The description sits in the schema: beside one, API Platform publishes the schema and drops the description.
    #[ApiProperty(required: false, schema: [
        'type' => 'integer',
        'description' => 'The `version` of the invoice you read. If the invoice has changed since, no payment is reversed. Send the same number again when you repeat a request whose answer was lost: without it, a repeat can undo what somebody else did in between.',
    ])]
    public mixed $expectedVersion;
}
