<?php

declare(strict_types=1);

namespace App\SharedKernel\Display;

/**
 * **The two sentences that say how to type a number into a field** (BK-50 + BK-34, `docs/session13/bk50-bk34-design.md`).
 *
 * The wording is `UX`'s, written for a supplier's catalogue (BK-29, `SupplierProductWriter::MOQ_SHAPE` and
 * `::UNIT_COST_SHAPE`, which are now these two). Orders, shipments, returns, credits and receipts refuse the same two
 * shapes, so the sentence has ONE home and the writers cannot drift apart.
 *
 * Each sentence states a column's limits: a quantity is `numeric(19,6)` (at most 13 digits before the point, 6 after) and
 * an amount is `numeric(19,4)` (15 and 4). The pattern that refuses stays in each writer; only the words are shared. A
 * field whose rule differs (a stock count may be 0, a reorder point may be 0) keeps its own sentence.
 *
 * The names end in `_SENTENCE` on purpose: in `src/`, a constant called `QUANTITY`, `MONEY` or `DECIMAL` is a pattern, and
 * `RegexEndAnchorTest` fails one that no `preg_*` call reads or that does not end in `\z`.
 *
 * It lives in `SharedKernel` for `Counted`'s reason: every business `*Application` layer already lists `SharedKernel`, so
 * using it adds no layer edge, and it depends on nothing.
 */
final class FieldShape
{
    public const QUANTITY_SENTENCE = 'Enter a number greater than 0, for example 10 or 2.5. Use only digits and at most one decimal point, with 1 to 13 digits before the point and 1 to 6 after it.';

    public const MONEY_SENTENCE = 'Enter 0 or a positive amount, for example 12.50. Use only digits and at most one decimal point, with 1 to 15 digits before the point and 1 to 4 after it.';

    /** Not instantiable: two constants. */
    private function __construct()
    {
    }
}
