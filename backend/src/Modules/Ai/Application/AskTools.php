<?php

declare(strict_types=1);

namespace App\Modules\Ai\Application;

use App\Modules\Ai\Application\Tool\CannotAnswer;
use App\Modules\Ai\Application\Tool\ItemStock;
use App\Modules\Ai\Application\Tool\ItemsToReorder;
use App\Modules\Ai\Application\Tool\PurchasesOnTheWay;
use App\Modules\Ai\Application\Tool\SalesToShip;

/**
 * **Everything Ask can do, as a fixed list** (`ARCHITECTURE.md` AI-1). The name a model returns is only looked up here; it never
 * becomes a class, a method or a piece of SQL. The list equals `tests/Fixtures/ai/tools.json` (`AskToolsTest`), so what was
 * measured is what ships.
 */
final class AskTools
{
    /** @return array<string, AskToolDefinition> by name, in the order the model is told of them */
    public static function definitions(): array
    {
        return [
            ItemsToReorder::NAME => ItemsToReorder::definition(),
            ItemStock::NAME => ItemStock::definition(),
            PurchasesOnTheWay::NAME => PurchasesOnTheWay::definition(),
            SalesToShip::NAME => SalesToShip::definition(),
            CannotAnswer::NAME => CannotAnswer::definition(),
        ];
    }

    /** @return list<array{type: string, function: array<string, mixed>}> as the model is told of them */
    public static function schemas(): array
    {
        return array_map(static fn (AskToolDefinition $tool): array => $tool->schema(), array_values(self::definitions()));
    }
}
