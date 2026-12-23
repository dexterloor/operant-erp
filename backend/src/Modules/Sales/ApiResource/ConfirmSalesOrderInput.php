<?php

declare(strict_types=1);

namespace App\Modules\Sales\ApiResource;

use ApiPlatform\Metadata\ApiProperty;
use Symfony\Component\Serializer\Attribute\SerializedName;

/**
 * `ConfirmSalesOrder`'s accepted request fields, exhaustively (§4.2): `expected_version` (BK-66).
 *
 * It is `mixed` so that `SalesOrderConfirmation` refuses a wrong type at its own pointer, and it has no default: absent means
 * no check, while `null` is refused, so a client that sends an undefined version does not skip the check unnoticed.
 */
final class ConfirmSalesOrderInput
{
    #[SerializedName('expected_version')]
    // The description sits in the schema: beside one, API Platform publishes the schema and drops the description.
    #[ApiProperty(required: false, schema: [
        'type' => 'integer',
        'description' => 'The `version` of the order you read. If the order or its lines have changed since, the confirmation is refused. Send it whenever the order was read before being confirmed: without it, the confirmation is not checked against what was read.',
    ])]
    public mixed $expectedVersion;
}
