<?php

declare(strict_types=1);

namespace App\Modules\Ai\Application;

/** One lookup as the model asked for it. **Nothing in it is trusted**, not even that the lookup exists. */
final readonly class AskCall
{
    /** @param array<array-key, mixed>|false|null $arguments null when there were none, false when they couldn't be read */
    public function __construct(public string $name, public array|false|null $arguments)
    {
    }
}
