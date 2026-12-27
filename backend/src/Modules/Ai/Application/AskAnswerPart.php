<?php

declare(strict_types=1);

namespace App\Modules\Ai\Application;

use App\Modules\Ai\Application\Tool\PurchaseRow;
use App\Modules\Ai\Application\Tool\ReorderRow;
use App\Modules\Ai\Application\Tool\SalesRow;
use App\Modules\Ai\Application\Tool\StockRow;
use App\Modules\AuditLog\Application\Contract\AiPartOutcome;

/** The finished answer to one topic, every sentence in it ours. */
final readonly class AskAnswerPart
{
    /**
     * @param string|null            $topic             the lookup's name; null when no lookup of ours was meant
     * @param string|null            $readAs            how the question was read, only when something was looked up
     * @param int|null               $total             how many matched; null when nothing was looked up
     * @param string|null            $link              one of {@see AskWording::LINKS}: a screen's name, never an address
     * @param list<ReorderRow>|null  $itemsToReorder    null unless this topic was looked up
     * @param list<StockRow>|null    $itemStock         null unless this topic was looked up
     * @param list<PurchaseRow>|null $purchasesOnTheWay null unless this topic was looked up
     * @param list<SalesRow>|null    $salesToShip       null unless this topic was looked up
     */
    public function __construct(
        public AiPartOutcome $outcome,
        public ?string $topic,
        public string $answer,
        public ?string $readAs = null,
        public ?string $note = null,
        public ?int $total = null,
        public bool $cutOff = false,
        public ?string $link = null,
        public ?array $itemsToReorder = null,
        public ?array $itemStock = null,
        public ?array $purchasesOnTheWay = null,
        public ?array $salesToShip = null,
    ) {
    }
}
