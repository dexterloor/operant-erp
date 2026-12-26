<?php

declare(strict_types=1);

namespace App\Modules\Purchasing\ApiResource;

use ApiPlatform\Metadata\ApiProperty;
use App\Platform\Http\Instant;
use Symfony\Component\Serializer\Attribute\SerializedName;

/**
 * `ApprovePurchaseOrder`'s accepted request fields, exhaustively (§4.2):
 * `expected_at` and `expected_version`.
 *
 * **The uninitialised declaration is load-bearing here rather than tidy.**
 * `PurchaseOrder::place(\DateTimeImmutable $orderedAt, ?\DateTimeImmutable
 * $expectedAt = null)` assigns `$this->expectedAt = $expectedAt` **unconditionally**,
 * so approving an order without naming a date would erase the date the buyer
 * entered at F-2 step 5 — silently, on the one transition F-2 calls
 * *"the moment the document stops being internal"*. Three cases, three
 * behaviours:
 *
 *   absent          → the order keeps the `expected_at` it already had
 *   sent as `null`  → the caller cleared it, and it is cleared
 *   sent with value → that value
 *
 * `ApprovePurchaseOrderProcessor` is where the first case reads the current row
 * and passes it back into `place()`.
 *
 * `expected_version` (BK-40) is `mixed` so that `PurchaseOrderApproval` refuses a
 * wrong type at its own pointer. Absent means no check; `null` is refused, so a
 * client that sends an undefined version does not skip the check unnoticed.
 */
final class ApprovePurchaseOrderInput
{
    use SubmittedFields;

    #[Instant(inRequest: true, meaning: 'The day the goods are expected. Send 12:00 UTC of that day: clients show the UTC day.')]

    #[SerializedName('expected_at')]
    public ?string $expectedAt;

    #[SerializedName('expected_version')]
    // The description sits in the schema: beside one, API Platform publishes the schema and drops the description.
    #[ApiProperty(required: false, schema: [
        'type' => 'integer',
        'description' => 'The `version` of the order you read. If the order or its lines have changed since, the approval is refused. Send it whenever the order was read before being approved: without it, the approval is not checked against what was read.',
    ])]
    public mixed $expectedVersion;
}
