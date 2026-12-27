<?php

declare(strict_types=1);

namespace App\Modules\Ai\Application;

use App\Modules\Ai\Application\Tool\PurchaseRow;
use App\Modules\Ai\Application\Tool\ReorderRow;
use App\Modules\Ai\Application\Tool\SalesRow;
use App\Modules\Ai\Application\Tool\StockRow;
use App\Modules\Ai\Application\Tool\StockSummary;
use App\Modules\AuditLog\Application\Contract\AiQuestionPart;

/** The answer to one topic. Two topics give two blocks, and nothing joins them: the person compares the lists. */
final readonly class AskBlock
{
    /**
     * @param AiQuestionPart                                                   $part   what is recorded, and how the question was read
     * @param list<ReorderRow>|list<StockRow>|list<PurchaseRow>|list<SalesRow> $rows
     * @param string|null                                                      $about  the argument the notice is about
     * @param string|null                                                      $hidden see {@see AskRows}
     * @param StockSummary|null                                                $stock  see {@see AskRows}
     */
    public function __construct(
        public AiQuestionPart $part,
        public AskNotice $notice,
        public array $rows = [],
        public ?string $about = null,
        public ?string $hidden = null,
        public ?StockSummary $stock = null,
    ) {
    }
}
