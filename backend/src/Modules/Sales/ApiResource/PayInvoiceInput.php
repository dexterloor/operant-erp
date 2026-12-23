<?php

declare(strict_types=1);

namespace App\Modules\Sales\ApiResource;

use ApiPlatform\Metadata\ApiProperty;
use App\Platform\Http\Instant;
use Symfony\Component\Serializer\Attribute\SerializedName;

/**
 * `PayInvoice`'s body — §4.2's `Accepted request fields` cell is `paid_at`, `acknowledged_return_ids`
 * and `expected_version` (sales step 6 C5, sales step 7 C1, BK-69).
 *
 * `paid_at` is optional: absent and `null` mean the same thing, *now*, on the database's clock (`InvoicePayment` step 4). A string
 * that is not an RFC 3339 timestamp is 422 `not_a_timestamp`; its bounds (not in the future beyond a minute, not
 * before the invoice was issued) are decided under the invoice's lock. **There is no field for the payer:** it is the
 * authenticated caller (`SEC` §2), and API-9 refuses an unknown field rather than ignoring it.
 */
final class PayInvoiceInput
{
    #[Instant(inRequest: true)]
    #[SerializedName('paid_at')]
    public ?string $paidAt = null;

    /**
     * Sales step 7 C1 (owner ruling Q-P, restricted (α)): the returns of this invoice's shipment the payer has seen and
     * is recording payment PAST, uncredited — every such return must be named, by id, or the payment is refused
     * `invoice.has_no_uncredited_return`. Never a blanket flag; a `recorded_in_error` return can never be named.
     *
     * @var mixed list of uuids; checked by `InvoicePayment`
     */
    #[SerializedName('acknowledged_return_ids')]
    #[ApiProperty(schema: ['type' => ['array', 'null'], 'items' => ['type' => 'string', 'format' => 'uuid']])]
    public mixed $acknowledgedReturnIds = null;

    /** `mixed` and without a default (BK-69): a wrong type is refused at its own pointer, and `null` is not read as "not sent". */
    #[SerializedName('expected_version')]
    // The description sits in the schema: beside one, API Platform publishes the schema and drops the description.
    #[ApiProperty(required: false, schema: [
        'type' => 'integer',
        'description' => 'The `version` of the invoice you read. If the invoice has changed since, no payment is recorded. Send the same number again when you repeat a request whose answer was lost: without it, a repeat can undo what somebody else did in between.',
    ])]
    public mixed $expectedVersion;
}
