<?php

declare(strict_types=1);

namespace App\Modules\Purchasing\ApiResource;

use ApiPlatform\Metadata\ApiProperty;
use App\Platform\Http\Instant;
use Symfony\Component\Serializer\Attribute\SerializedName;

/**
 * `ChangePurchaseOrderExpectedDate`'s accepted request fields, exhaustively (§4.2): `expected_at` and `expected_version`,
 * both required.
 *
 * The properties are uninitialised so that "not sent" and "sent as `null`" stay apart: a missing `expected_at` is refused,
 * and `null` clears the day. `expected_version` is `mixed` so that `PurchaseOrderExpectedDateChange` refuses a wrong type
 * at its own pointer, as `ApprovePurchaseOrder` does.
 */
final class ChangePurchaseOrderExpectedDateInput
{
    use SubmittedFields;

    #[Instant(inRequest: true, meaning: 'The day the goods are expected. Send 12:00 UTC of that day: clients show the UTC day. Null clears it.')]
    #[SerializedName('expected_at')]
    #[ApiProperty(required: true)]
    public ?string $expectedAt;

    #[SerializedName('expected_version')]
    // The description sits in the schema: beside one, API Platform publishes the schema and drops the description.
    #[ApiProperty(required: true, schema: [
        'type' => 'integer',
        'description' => 'The `version` of the order you read. If the order or its lines have changed since, a receipt included, the change is refused. While the order can still be changed, sending the day it already holds is answered with the order, whatever the version.',
    ])]
    public mixed $expectedVersion;
}
