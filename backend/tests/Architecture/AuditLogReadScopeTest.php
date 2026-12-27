<?php

declare(strict_types=1);

namespace App\Tests\Architecture;

use App\Modules\AuditLog\Application\AuditRecordCriteria;
use App\Modules\AuditLog\Application\AuditRecordReader;
use App\Modules\AuditLog\Application\RecordHistorySubjects;
use App\Tests\Support\PhpSourceScan;
use PHPUnit\Framework\Attributes\Test;
use PHPUnit\Framework\TestCase;

/**
 * **Which tables AuditLog reads by SQL** (`ARCHITECTURE.md` §5.2, the paragraph on AuditLog; `RESIDUAL_GAPS.md` G-53;
 * `docs/session13/s97-g53-rulings.md` rulings 7 and 8). Deptrac does not see SQL and `WriteOwnershipTest` holds writes only, so
 * this is what holds the reads: `audit_log` and `app_user` everywhere, and in `AuditRecordReader` alone, when a record's parts
 * are asked for: a customer's, `customer_contact` and `customer_address`, columns `id` and `customer_id`; a supplier's,
 * `supplier_product`, columns `id` and `supplier_id`; and nothing else. Since 2026-12-26 two more classes, each its own names
 * only: Ask's question log reads `ai_question`, a table of this module, and its clearing command reads the ids in `tenant`, to
 * visit every workspace (`ARCH` to confirm).
 *
 * **What it misses:** a table name built from variables inside `AuditRecordReader`, outside the statements built here; a table
 * after a comma (`FROM audit_log a, invoice i`); and SQL in lower case.
 */
final class AuditLogReadScopeTest extends TestCase
{
    private const MODULE = __DIR__.'/../../src/Modules/AuditLog';

    /** Tables every reader of the module may name. */
    private const EVERYWHERE = ['app_user', 'audit_log'];

    /** What one class may name besides. `jsonb_array_elements` is a function over a column, not a table. */
    private const IN_ONE_CLASS = [
        'AiQuestionWriter.php' => ['tenant', 'ai_question', 'jsonb_array_elements'],
        'ClearAiQuestionsCommand.php' => ['tenant'],
    ];

    /** The one class that may fill a table name in, from `RecordHistorySubjects::PARTS`. */
    private const FILLS_NAMES_IN = 'AuditRecordReader.php';

    /** `FROM` or `JOIN`, then what it reads: a bracket, a filled-in name, a name, or nothing (the string ends there). */
    private const READS = '/\b(?:FROM|JOIN)\b(?:\s+LATERAL\b)?\s*(\(|%|[A-Za-z_][\w.]*|\z|.)/s';

    #[Test]
    public function theModulesSourceNamesNoOtherTable(): void
    {
        $offending = [];
        $seen = [];
        $seenInOne = [];
        foreach (PhpSourceScan::phpFilesUnder(self::MODULE) as $file) {
            foreach (self::readsIn((string) file_get_contents((string) $file)) as $read) {
                if (\in_array($read, self::EVERYWHERE, true)) {
                    $seen[$read] = true;
                } elseif (\in_array($read, self::IN_ONE_CLASS[basename((string) $file)] ?? [], true)) {
                    $seenInOne[basename((string) $file)][$read] = $read;
                } elseif ('(' !== $read && !(\in_array($read, ['%', ''], true) && self::FILLS_NAMES_IN === basename((string) $file))) {
                    $offending[] = basename((string) $file).' reads "'.$read.'"';
                }
            }
        }
        ksort($seen);

        self::assertSame(self::EVERYWHERE, array_keys($seen), 'Control: the scan does not find the two tables the module does read.');
        self::assertEquals(self::IN_ONE_CLASS, array_map(array_values(...), $seenInOne), 'A class no longer reads what it is allowed: take it off the list.');
        self::assertSame([], $offending, self::needsArch());
        self::assertSame(['invoice', 'supplier', '%', '', '('], self::readsIn(<<<'PHP'
            <?php
            /** FROM a_comment */
            $a = 'SELECT 1 FROM invoice i';
            $b = <<<'SQL'
                SELECT 1 FROM
                    supplier s
                SQL;
            $c = 'SELECT 1 FROM %s';
            $d = 'SELECT 1 FROM '.$table;
            $e = 'SELECT 1 CROSS JOIN LATERAL (SELECT 1) x';
            PHP), 'Control: the scan misses a planted table.');
    }

    /** The statements as built, for every type: without parts the two tables; with parts, that type's parts as well. */
    #[Test]
    public function aStatementReadsATypesPartsAndNothingElse(): void
    {
        $id = '0198a5d0-0000-7000-8000-000000000053';
        foreach (array_keys(RecordHistorySubjects::READ_CODES) as $type) {
            self::assertSame(self::EVERYWHERE, self::tablesOf(new AuditRecordCriteria($type, $id)), $type.': '.self::needsArch());
        }
        self::assertNotSame([], RecordHistorySubjects::PARTS);
        foreach (RecordHistorySubjects::PARTS as $type => $parts) {
            $expected = [...self::EVERYWHERE, ...array_keys($parts)];
            sort($expected);
            self::assertSame($expected, self::tablesOf(new AuditRecordCriteria($type, $id, includeParts: true)), $type.' with its parts: '.self::needsArch());
        }
    }

    /** A part's own table gives its id, found by its record's id, and no other column. */
    #[Test]
    public function aPartsTableIsReadForItsIdOnly(): void
    {
        foreach (RecordHistorySubjects::PARTS as $type => $parts) {
            [$sql] = AuditRecordReader::listStatement(new AuditRecordCriteria($type, '0198a5d0-0000-7000-8000-000000000053', includeParts: true));
            self::assertSame(1, preg_match('/FROM \(SELECT h\.\* FROM \((.*?)\) f CROSS JOIN LATERAL/s', $sql, $m), 'The list of subjects is not found in the statement.');
            $branches = explode(' UNION ', $m[1]);
            self::assertCount(1 + 2 * \count($parts), $branches);
            foreach ($parts as $part => [$column]) {
                self::assertSame([\sprintf("SELECT '%s', p.id FROM %s p WHERE p.%s = ?::uuid", $part, $part, $column)],
                    array_values(array_filter($branches, static fn (string $b): bool => 1 === preg_match('/\bFROM '.$part.'\b/', $b))),
                    self::needsArch());
            }
        }
    }

    /** Typed by hand on purpose: the list grows by a decision, not by an edit to the map. */
    #[Test]
    public function thePartTablesAreTheOnesThatWereAgreed(): void
    {
        $tables = array_merge(...array_values(array_map(array_keys(...), RecordHistorySubjects::PARTS)));
        sort($tables);

        self::assertSame(['customer_address', 'customer_contact', 'supplier_product'], $tables, self::needsArch());
    }

    /** @return list<string> */
    private static function tablesOf(AuditRecordCriteria $criteria): array
    {
        $tables = array_values(array_unique(array_diff(self::readsInSql(AuditRecordReader::listStatement($criteria)[0]), ['('])));
        sort($tables);

        return $tables;
    }

    /** @return list<string> what each string literal and heredoc reads, comments left out */
    private static function readsIn(string $source): array
    {
        $reads = [];
        foreach (\PhpToken::tokenize($source) as $token) {
            if ($token->is(\T_CONSTANT_ENCAPSED_STRING)) {
                $reads = [...$reads, ...self::readsInSql(substr($token->text, 1, -1))];
            } elseif ($token->is(\T_ENCAPSED_AND_WHITESPACE)) {
                $reads = [...$reads, ...self::readsInSql($token->text)];
            }
        }

        return $reads;
    }

    /** @return list<string> */
    private static function readsInSql(string $sql): array
    {
        preg_match_all(self::READS, $sql, $m);

        return $m[1];
    }

    private static function needsArch(): string
    {
        return 'AuditLog reads a new table. This needs ARCH, and a change to the paragraph on AuditLog in ARCHITECTURE.md §5.2.';
    }
}
