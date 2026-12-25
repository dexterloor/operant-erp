<?php

declare(strict_types=1);

namespace App\Tests\Architecture;

use App\Modules\Sales\Application\SalesReturnReader;
use App\Tests\Support\PhpSourceScan;
use PHPUnit\Framework\Attributes\Test;
use PHPUnit\Framework\TestCase;

/**
 * **One copy of each adjustment-decision term** — G-29 / G-30 part 3 (design §7 test 20; RED §4's recommended scan; J-13).
 *
 * Behaviour tests cannot catch a private copy of `undecidedPair` / `sameOnReturnLine` / `billed(l)` that is CORRECT: it
 * passes every one of them, then drifts the day a term changes. So the table is read and written in exactly the classes
 * that own it, and the billed quantity is formed in exactly one place:
 *
 *  - SQL that reads or writes `adjustment_decision` (`FROM|JOIN|INTO|UPDATE adjustment_decision`) appears in `src/` only in
 *    `SalesReturnReader` (the named terms, the served members), `AdjustmentDecisionWriter` (the decision operation) and
 *    `CreditNoteWriter` (the adjust path's step-12 `distinct` INSERT, C2). Everything else goes through the reader's terms.
 *  - `returnedBeforeIssue(` is called **only inside `SalesReturnReader`** (since C5 C4b, 2026-10-14; `c5-red.md` RED round
 *    2 F-1, mutation M22): every consumer forms the billed quantity through `SalesReturnReader::billed()` —
 *    `CreditNoteWriter`'s inlined copy was replaced by it in C2 (J-13), and C4b rewrote the last two inline spellings
 *    (`InvoiceIssuer`'s `billable` count and total, `InvoiceReader`'s `quantity_billed`/`amount_billed`, both
 *    `fl.quantity - returnedBeforeIssue(…)`) so that the issuer, the credit and decision writers, the invoice read-back
 *    and `DeleteCustomer`'s unbilled-shipment count (`CustomerOpenSalesWork`) read ONE expression.
 *
 * **Controls, same test:** the patterns match planted copies in a string this test builds, under any alias, and none of the
 * allowed shapes; and the owning classes ARE found, so an empty result cannot be a blind scan.
 */
final class AdjustmentDecisionTermsTest extends TestCase
{
    private const TABLE_SQL = '/\b(?:FROM|JOIN|INTO|UPDATE)\s+adjustment_decision\b(?!_)/i';

    private const BILLED_CALL = '/\breturnedBeforeIssue\(/';

    private const OWNERS_OF_THE_TABLE = ['AdjustmentDecisionWriter.php', 'CreditNoteWriter.php', 'SalesReturnReader.php'];

    private const CALLERS_OF_THE_FORMULA = ['SalesReturnReader.php'];

    #[Test]
    public function theDecisionTableAndTheBilledQuantityHaveOneCopyEach(): void
    {
        foreach (['SELECT 1 FROM adjustment_decision x', 'JOIN adjustment_decision d ON', 'INSERT INTO adjustment_decision (id)', "update adjustment_decision SET kind = 'x'"] as $plant) {
            self::assertSame(1, preg_match(self::TABLE_SQL, $plant), 'A planted read or write was not matched: '.$plant);
        }
        foreach (['FROM adjustment_decisions', 'JOIN adjustment_decision_owed', '/adjustment-decisions', "'adjustment_decision_owed'", 'adjustment_decision.within_returned'] as $allowed) {
            self::assertSame(0, preg_match(self::TABLE_SQL, $allowed), 'An allowed shape was matched: '.$allowed);
        }
        self::assertSame(1, preg_match(self::BILLED_CALL, 'SalesReturnReader::returnedBeforeIssue(\'fl\')'));

        $tableHolders = [];
        $formulaHolders = [];
        foreach (PhpSourceScan::phpFilesUnder(\dirname(__DIR__, 2).'/src') as $path) {
            $source = (string) file_get_contents($path);
            if (1 === preg_match(self::TABLE_SQL, $source)) {
                $tableHolders[] = basename($path);
            }
            if (1 === preg_match(self::BILLED_CALL, $source)) {
                $formulaHolders[] = basename($path);
            }
        }
        sort($tableHolders);
        sort($formulaHolders);

        self::assertSame(self::OWNERS_OF_THE_TABLE, $tableHolders,
            'SQL on adjustment_decision is written outside the classes that own it. The named terms live in SalesReturnReader; a '
            .'second copy (undecidedPair, sameOnReturnLine, openOnReturnLine…) passes every behaviour test the day it is written '
            .'and drifts after. Use the reader\'s terms; a new WRITER of the table needs a grant review (ADR-002 A4.1) and a place here.');
        self::assertSame(self::CALLERS_OF_THE_FORMULA, $formulaHolders,
            'returnedBeforeIssue( is called outside SalesReturnReader: a second spelling of the billed quantity (`fl.quantity - '
            .'returnedBeforeIssue(…)`). Every consumer — the issuer, its read-back, the credit and decision writers, the customer '
            .'open-work count — forms it through SalesReturnReader::billed() (J-13; C5 RED round 2 F-1).');
    }

    /**
     * **S-1′ — the creditable room has one copy** (BK-58; `docs/session13/bk57-bk58-design.md` Revision 1 — FINAL R1-4).
     * The room is the smaller of what is open on the return line and what the shipped line billed less every credit on it.
     * It is spelled once, in `SalesReturnReader::room()`, and both the creditable predicate's line arm and the served
     * `quantity_creditable` read it through `creditTerms()`. Comments are stripped before matching (a docblock may name the
     * function; RED M-2), and the match is case-insensitive.
     *
     * Limit: a copy spelled `CASE WHEN a < b`, or a bccomp minimum in PHP, passes this. The reader–writer equality rests on
     * `SalesReturnCreditableQuantityTest`'s per-row 201/409 (T-1, T-4), not on this scan.
     */
    #[Test]
    public function theCreditableRoomHasOneCopy(): void
    {
        self::assertSame(1, self::leastCalls('<?php $sql = "least(a, b)";'), 'A planted lower-case copy was not matched.');
        self::assertSame(1, self::leastCalls('<?php $sql = "LEAST (a, b)";'), 'A planted copy with a space was not matched.');
        self::assertSame(0, self::leastCalls('<?php /** LEAST(a, b) */ $x = 1;'), 'A docblock naming the function was matched.');

        $holders = [];
        foreach (PhpSourceScan::phpFilesUnder(\dirname(__DIR__, 2).'/src') as $path) {
            $calls = self::leastCalls((string) file_get_contents($path));
            if ($calls > 0) {
                $holders[basename($path)] = $calls;
            }
        }
        ksort($holders);

        self::assertSame(['SalesReturnReader.php' => 1], $holders,
            'The creditable room is spelled outside SalesReturnReader::room(), or twice inside it. A second copy passes every '
            .'behaviour test the day it is written and drifts after: read it through SalesReturnReader::creditTerms() and room().');
    }

    /**
     * **"The same order line in the same shipment" has one definition** (BK-71): `SalesReturnReader::partOfOrderLine()`. The
     * pattern is two shipped lines compared by their order line, under any aliases or placeholders. A second copy that is
     * right today passes every behaviour test, and drifts after.
     */
    #[Test]
    public function thePartsOfAnOrderLineAreDefinedOnce(): void
    {
        self::assertSame(1, self::partComparisons('<?php $sql = "a.sales_order_line_id = b.sales_order_line_id";'), 'A planted copy was not matched.');
        self::assertSame(1, self::partComparisons('<?php $sql = "%1$s.sales_order_line_id=%2$s.sales_order_line_id";'), 'A planted copy with placeholders was not matched.');
        self::assertSame(0, self::partComparisons('<?php /** a.sales_order_line_id = b.sales_order_line_id */ $sql = "sol.id = fl.sales_order_line_id";'), 'An allowed shape was matched.');

        $holders = [];
        foreach (PhpSourceScan::phpFilesUnder(\dirname(__DIR__, 2).'/src') as $path) {
            $copies = self::partComparisons((string) file_get_contents($path));
            if ($copies > 0) {
                $holders[basename($path)] = $copies;
            }
        }
        ksort($holders);

        self::assertSame(['SalesReturnReader.php' => 1], $holders,
            'Shipped lines are compared by order line outside SalesReturnReader::partOfOrderLine(). Use that definition: it also '
            .'holds the shipment, without which two shipments of one order line would be compared.');
    }

    /**
     * **The undecided pairs are looked up in the order they are written** (BK-70). Two `OFFSET 0` steps keep the planner from
     * joining every shipped line of the workspace to its parts before it reads the return lines: a page of 200 took 454 ms
     * without them. The rows are the same either way, so no behaviour test can notice that one is gone.
     */
    #[Test]
    public function theUndecidedPairsKeepTheirTwoSteps(): void
    {
        self::assertSame(2, substr_count(SalesReturnReader::undecidedPairsSql(), 'OFFSET 0'),
            'A step of the undecided pairs lost its `OFFSET 0`. The answer stays right and a large page gets slow: measure '
            .'before changing it (SalesReturnReader::pairsSql()).');
    }

    private static function partComparisons(string $php): int
    {
        return (int) preg_match_all('/\bsales_order_line_id\s*=\s*[^\s.]+\.sales_order_line_id\b/i', self::withoutComments($php));
    }

    /** The number of `LEAST(` calls in `$php` with comments and docblocks removed. */
    private static function leastCalls(string $php): int
    {
        return (int) preg_match_all('/\bLEAST\s*\(/i', self::withoutComments($php));
    }

    private static function withoutComments(string $php): string
    {
        $code = '';
        foreach (token_get_all($php) as $token) {
            if (\is_array($token)) {
                if (\T_COMMENT !== $token[0] && \T_DOC_COMMENT !== $token[0]) {
                    $code .= $token[1];
                }
            } else {
                $code .= $token;
            }
        }

        return $code;
    }
}
