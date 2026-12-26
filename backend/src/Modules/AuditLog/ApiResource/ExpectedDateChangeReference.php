<?php

declare(strict_types=1);

namespace App\Modules\AuditLog\ApiResource;

use Symfony\Component\Serializer\Attribute\SerializedName;

/** The two days of a `purchase_order.expected_date_changed` row, as History serves them; null when no day was set. */
final readonly class ExpectedDateChangeReference
{
    public function __construct(
        #[SerializedName('old_expected_at')]
        public ?string $oldExpectedAt,
        #[SerializedName('new_expected_at')]
        public ?string $newExpectedAt,
    ) {
    }
}
