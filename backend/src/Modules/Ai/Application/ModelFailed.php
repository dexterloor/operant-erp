<?php

declare(strict_types=1);

namespace App\Modules\Ai\Application;

/**
 * No usable reply. **It carries nothing from outside**: no message, no earlier exception, because an HTTP client's own message holds
 * the address, and the address holds the account.
 */
final class ModelFailed extends \RuntimeException
{
    public function __construct(
        public readonly int $costMicrousd,
        public readonly string $model,
        public readonly bool $allowanceUsedUp = false,
        public readonly int $tokensIn = 0,
        public readonly int $tokensOut = 0,
    ) {
        parent::__construct('The model gave no usable reply.');
    }
}
