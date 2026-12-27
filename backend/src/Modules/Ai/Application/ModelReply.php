<?php

declare(strict_types=1);

namespace App\Modules\Ai\Application;

/** What the model asked for, unchecked, and what asking cost. Its prose is not kept. */
final readonly class ModelReply
{
    /** @param list<AskCall> $calls */
    public function __construct(
        public array $calls,
        public string $model,
        public int $tokensIn,
        public int $tokensOut,
        public int $costMicrousd,
    ) {
    }
}
