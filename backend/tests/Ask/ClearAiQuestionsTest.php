<?php

declare(strict_types=1);

namespace App\Tests\Ask;

use App\Platform\Security\Identity;
use PHPUnit\Framework\Attributes\Test;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Tester\CommandTester;

/** **The text of a question goes after 30 days** (`docs/session13/ai-assistant-design.md` §7), in workspaces nobody uses too. */
final class ClearAiQuestionsTest extends AiQuestionLogTestCase
{
    /** *Mutations:* clear only the question; read one workspace; 30 days to 300 or to 3 → red. */
    #[Test]
    public function theCommandClearsOldWordsInEveryWorkspaceAndKeepsTheRest(): void
    {
        $here = $this->person();
        $idle = $this->person(self::TENANT_B);
        foreach ([$here, $idle] as $person) {
            $this->seedQuestions($person, 1, age: '31 days', day: -31, text: 'ZQXold', typed: 'ZQXname');
            $this->seedQuestions($person, 1, 'started', age: '31 days', day: -31, text: 'ZQXold');
            $this->seedQuestions($person, 1, 'failed', age: '31 days', day: -31, text: 'ZQXold');
            $this->seedQuestions($person, 1, age: '29 days', day: -29, text: 'recent', typed: 'Recent name');
        }
        $this->owner()->executeStatement("UPDATE tenant SET status = 'suspended' WHERE id = ?::uuid", [self::TENANT_B]);
        try {
            [$code, $output] = $this->clear();
        } finally {
            $this->owner()->executeStatement("UPDATE tenant SET status = 'active' WHERE id = ?::uuid", [self::TENANT_B]);
        }

        self::assertSame(Command::SUCCESS, $code, $output);
        self::assertStringContainsString('Questions cleared: 6.', $output);
        self::assertStringNotContainsString('ZQX', $output);
        foreach ([$here, $idle] as $person) {
            self::assertSame([0, 4], [$this->holding($person, 'ZQX'), $this->stored($person->tenantId)], 'Old words are still there, or a row is gone.');
            self::assertSame(1, $this->holding($person, 'Recent name'), 'A question under 30 days old was cleared.');
            $parts = $this->fetchAsOwnerForTenant($person->tenantId, "SELECT parts FROM ai_question WHERE status = 'finished' AND question IS NULL")[0]['parts'];
            self::assertEquals([
                ['tool' => 'purchases_on_the_way', 'outcome' => 'answered', 'listed' => ['due' => 'late'], 'row_count' => 2, 'cut_off' => false],
                ['tool' => null, 'outcome' => 'unclear', 'listed' => [], 'row_count' => null, 'cut_off' => false],
            ], json_decode((string) $parts, true));
        }

        self::assertStringContainsString('Questions cleared: 0.', $this->clear()[1], 'A second run found something to do.');
    }

    /** *Mutation:* throw the failure instead of returning it → red. (Dropping the savepoint's rollback stays green: PostgreSQL
     * undoes a failed transaction when it is committed.) */
    #[Test]
    public function aWorkspaceThatFailsDoesNotKeepTheLaterOnesFromBeingCleared(): void
    {
        $broken = $this->person();
        $later = $this->person(self::TENANT_B);
        self::assertLessThan($later->tenantId, $broken->tenantId, 'The broken one must be read first.');
        foreach ([$broken, $later] as $person) {
            $this->seedQuestions($person, 1, age: '31 days', day: -31, text: 'ZQXold', typed: 'ZQXname');
        }
        // Allowed by the table's checks, and `1 - 'typed'` is an error.
        $this->executeAsOwnerForTenant(self::TENANT_A, "UPDATE ai_question SET parts = '[1]'");

        [$code, $output] = $this->clear();

        self::assertSame(Command::FAILURE, $code);
        self::assertSame([1, 0], [$this->holding($broken, 'ZQX'), $this->holding($later, 'ZQX')]);
        self::assertStringContainsString('Workspace '.self::TENANT_A.' was not cleared (', $output);
        self::assertMatchesRegularExpression('/Questions cleared: 1\. Workspaces checked: \d+\. Workspaces that failed: 1\./', $output);
        self::assertStringNotContainsString('SQLSTATE', $output);
    }

    /** *Mutation:* drop `SKIP LOCKED` → it waits, and the time limit set here ends it → red. */
    #[Test]
    public function aRowSomeoneElseHoldsIsLeftForTheNextRun(): void
    {
        $asker = $this->person();
        $this->seedQuestions($asker, 2, age: '31 days', day: -31, text: 'ZQXold', typed: 'ZQXname');
        $holder = $this->freshUnpooledClient();
        $holder->beginTransaction();
        try {
            $this->tenantContext()->establishOn($holder, self::TENANT_A);
            self::assertCount(1, $holder->fetchFirstColumn('SELECT id FROM ai_question ORDER BY id LIMIT 1 FOR NO KEY UPDATE'));

            $cleared = $this->tenantContext()->run(self::TENANT_A, function (): int {
                $this->app()->executeStatement("SET LOCAL lock_timeout = '500ms'");

                return $this->questions()->clearOldText(self::TENANT_A);
            });
        } finally {
            $holder->rollBack();
            $holder->close();
        }

        self::assertSame([1, 1], [$cleared, $this->holding($asker, 'ZQX')]);
        self::assertSame(1, $this->questions()->clearOldText(self::TENANT_A));
    }

    /** *Mutation:* drop the clearing from `reserve()` → red. */
    #[Test]
    public function aNewQuestionClearsItsOwnWorkspaceAndNoOther(): void
    {
        $asker = $this->person();
        $elsewhere = $this->person(self::TENANT_B);
        foreach ([$asker, $elsewhere] as $person) {
            $this->seedQuestions($person, 2, age: '31 days', day: -31, text: 'ZQXold', typed: 'ZQXname');
        }

        $this->questions()->reserve($asker, 'What is late?', self::WORST);

        self::assertSame([0, 2], [$this->holding($asker, 'ZQX'), $this->holding($elsewhere, 'ZQX')]);
    }

    /** The demo is cleared at each start, and an unreachable database doesn't stop the server from starting. */
    #[Test]
    public function makeServeClearsFirstAndServesAnyway(): void
    {
        $makefile = (string) file_get_contents(\dirname(__DIR__, 3).'/Makefile');
        self::assertSame(1, preg_match('/^serve:[^\n]*\n((?:\t[^\n]*\n)+)/m', $makefile, $recipe));
        $lines = explode("\n", trim($recipe[1]));
        self::assertCount(2, $lines);
        self::assertMatchesRegularExpression('/bin\/console app:ai:clear-questions \|\| echo "warning: /', $lines[0]);
        self::assertStringContainsString(' -S 127.0.0.1:', $lines[1]);
    }

    private function holding(Identity $person, string $words): int
    {
        return $this->countAsOwnerForTenant($person->tenantId, 'SELECT count(*) FROM ai_question q WHERE q::text LIKE ?', ['%'.$words.'%']);
    }

    /** @return array{int, string} */
    private function clear(): array
    {
        \assert(null !== self::$kernel);
        $tester = new CommandTester((new Application(self::$kernel))->find('app:ai:clear-questions'));

        return [$tester->execute([]), $tester->getDisplay()];
    }
}
