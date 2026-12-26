<?php

declare(strict_types=1);

namespace App\Modules\Ai\Application;

/**
 * Marks the one kind of free text a lookup may take: words the person typed, which reach the database only as a bound value
 * (`ARCHITECTURE.md` AI-3). Every other parameter is an int, a bool or an enum (`AiContainmentTest`).
 */
#[\Attribute(\Attribute::TARGET_PARAMETER)]
final readonly class BoundValue
{
}
