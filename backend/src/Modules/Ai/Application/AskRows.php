<?php

declare(strict_types=1);

namespace App\Modules\Ai\Application;

use App\Modules\Ai\Application\Tool\PurchaseRow;
use App\Modules\Ai\Application\Tool\ReorderRow;
use App\Modules\Ai\Application\Tool\SalesRow;
use App\Modules\Ai\Application\Tool\StockRow;
use App\Modules\Ai\Application\Tool\StockSummary;

/** What a lookup found. */
final readonly class AskRows
{
    /** The most rows one topic shows. The total is always exact. */
    public const MAX_ROWS = 25;

    /**
     * @param list<ReorderRow>|list<StockRow>|list<PurchaseRow>|list<SalesRow> $rows
     * @param int               $total  how many matched
     * @param AskNotice         $notice `Found`, or which kind of nothing
     * @param string|null       $hidden `supplier` or `customer` when the rows have one the person may not see, which the answer has to
     *                                  say: an empty cell would look like none
     * @param StockSummary|null $stock  only for stock that was found
     */
    public function __construct(public array $rows, public int $total, public AskNotice $notice, public ?string $hidden = null, public ?StockSummary $stock = null)
    {
        if (\count($rows) > self::MAX_ROWS || \count($rows) > $total || ([] === $rows) !== (0 === $total) || ([] === $rows) === (AskNotice::Found === $notice)) {
            throw new \LogicException('A lookup shows at most 25 rows, never more than it counted, and says why when it has none.');
        }
    }
}
