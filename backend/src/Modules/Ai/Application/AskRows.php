<?php

declare(strict_types=1);

namespace App\Modules\Ai\Application;

use App\Modules\Ai\Application\Tool\PurchaseRow;
use App\Modules\Ai\Application\Tool\ReorderRow;

/** What a lookup found. */
final readonly class AskRows
{
    /** The most rows one topic shows. The total is always exact. */
    public const MAX_ROWS = 25;

    /**
     * @param list<ReorderRow>|list<PurchaseRow> $rows
     * @param int                                $total           how many matched
     * @param AskNotice                          $notice          `Found`, or which kind of nothing
     * @param bool                               $suppliersHidden whether the rows have suppliers the person may not see, which
     *                                                            the answer has to say: an empty cell would look like none
     */
    public function __construct(public array $rows, public int $total, public AskNotice $notice, public bool $suppliersHidden = false)
    {
        if (\count($rows) > self::MAX_ROWS || \count($rows) > $total || ([] === $rows) !== (0 === $total) || ([] === $rows) === (AskNotice::Found === $notice)) {
            throw new \LogicException('A lookup shows at most 25 rows, never more than it counted, and says why when it has none.');
        }
    }
}
