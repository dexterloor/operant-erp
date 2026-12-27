<?php

declare(strict_types=1);

namespace App\Tests\Ask;

use App\Modules\AuditLog\Application\Contract\AiPartOutcome;
use App\Modules\AuditLog\Application\Contract\AiQuestionLimit;
use App\Modules\AuditLog\Application\Contract\AiQuestionPart;
use App\Modules\AuditLog\Application\Contract\AiQuestionResult;
use App\Modules\AuditLog\Application\Contract\AiWorkspaceNotIncluded;
use App\Modules\AuditLog\Infrastructure\AiQuestionWriter;
use Doctrine\DBAL\Exception\DriverException;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Test;
use Symfony\Component\Yaml\Yaml;

/**
 * **What Ask stores, what it may spend and what it leaves in the audit trail** (`docs/session13/ai-assistant-design.md` §6, §7).
 * The two-connection races are `AiQuestionLimitRaceTest`; the clearing is `ClearAiQuestionsTest`.
 */
final class AiQuestionLogTest extends AiQuestionLogTestCase
{
    #[Test]
    public function aQuestionIsReservedThenSettledAtItsRealCost(): void
    {
        $asker = $this->person();
        $id = $this->questions()->reserve($asker, 'What is late from Northwind?', self::WORST);

        $row = $this->row($id);
        self::assertSame(['started', 'What is late from Northwind?', self::WORST, null, null], [$row['status'], $row['question'], $row['reserved_microusd'], $row['cost_microusd'], $row['finished_at']]);
        self::assertSame($this->owner()->fetchOne("SELECT (now() AT TIME ZONE 'UTC')::date::text"), $row['reserved_day']);
        self::assertSame(self::WORST, $this->spent());

        $this->questions()->finish($asker, $id, $this->answered(40, new AiQuestionPart(AiPartOutcome::Answered, 'purchases_on_the_way', ['due' => 'late'], ['supplier' => 'Northwind'], 61, true)), '203.0.113.9');

        $row = $this->row($id);
        self::assertSame(['finished', 'a-model', 200, 30, 40], [$row['status'], $row['model'], $row['tokens_in'], $row['tokens_out'], $row['cost_microusd']]);
        self::assertNotNull($row['finished_at']);
        self::assertEquals(
            [['tool' => 'purchases_on_the_way', 'outcome' => 'answered', 'listed' => ['due' => 'late'], 'typed' => ['supplier' => 'Northwind'], 'row_count' => 61, 'cut_off' => true]],
            json_decode((string) $row['parts'], true),
        );
        self::assertSame(40, $this->spent(), 'The reservation was not replaced by the real cost.');
    }

    /** E-17. *Mutations:* put the question in `metadata`, or a typed filter's text → red. */
    #[Test]
    public function theAuditRowSaysWhatWasAskedAboutAndNeverTheWords(): void
    {
        $asker = $this->person();
        $id = $this->questions()->reserve($asker, 'ZQXquestion about ZQXname', self::WORST);
        $this->questions()->finish($asker, $id, $this->answered(40,
            new AiQuestionPart(AiPartOutcome::Answered, 'purchases_on_the_way', ['due' => 'late'], ['supplier' => 'ZQXname'], 3),
            new AiQuestionPart(AiPartOutcome::NotCovered, 'cannot_answer', ['reason' => 'forecast']),
        ), '203.0.113.9');

        $rows = $this->auditRowsOf('ai.question.asked');
        self::assertCount(1, $rows);
        self::assertSame([$asker->userId, 'Fixture Actor', null, null, '203.0.113.9/32', null],
            [$rows[0]['actor_user_id'], $rows[0]['actor_label'], $rows[0]['subject_type'], $rows[0]['subject_id'], $rows[0]['ip_address'], $rows[0]['permission_code']]);
        self::assertEquals([
            'status' => 'finished',
            'parts' => [
                ['tool' => 'purchases_on_the_way', 'outcome' => 'answered', 'filters' => ['due' => 'late', 'supplier' => true], 'row_count' => 3, 'cut_off' => false],
                ['tool' => 'cannot_answer', 'outcome' => 'not_covered', 'filters' => ['reason' => 'forecast'], 'row_count' => null, 'cut_off' => false],
            ],
            'cost_microusd' => 40,
        ], json_decode($rows[0]['metadata'], true));
        self::assertSame(0, $this->countAsOwnerForTenant(self::TENANT_A, "SELECT count(*) FROM audit_log a WHERE a::text LIKE '%ZQX%'"), 'Typed words reached the audit trail.');
    }

    /** E-3: a refused topic is a denial like any other. *Mutation:* drop the denial from `finish()` → red. */
    #[Test]
    public function aRefusedTopicAlsoWritesTheDenialRow(): void
    {
        $asker = $this->person();
        $refused = fn (string $code): AiQuestionPart => new AiQuestionPart(AiPartOutcome::NotAllowed, 'items_to_reorder', deniedPermission: $code);
        foreach ([1, 2] as $_) {
            $id = $this->questions()->reserve($asker, 'What is late, and what do I reorder?', self::WORST);
            $this->questions()->finish($asker, $id, $this->answered(40, $refused('purchase_order.view'), $refused('forecast.view')), '203.0.113.9');
        }

        $rows = $this->auditRowsOf('authz.permission.denied');
        $codes = array_column($rows, 'permission_code');
        sort($codes);
        self::assertSame(['forecast.view', 'purchase_order.view'], $codes, 'One row for each code; asking again adds none (E-3a).');
        foreach ($rows as $row) {
            self::assertSame([$asker->userId, null, null, '203.0.113.9/32', '{}'], [$row['actor_user_id'], $row['subject_type'], $row['subject_id'], $row['ip_address'], $row['metadata']]);
        }
        self::assertCount(2, $this->auditRowsOf('ai.question.asked'));
    }

    /** *Mutation:* write the audit row in a transaction of its own, or catch its failure → the question reads finished → red. */
    #[Test]
    public function aFailedAuditWriteLeavesTheQuestionUnfinishedAndItsReservationInPlace(): void
    {
        $asker = $this->person();
        $id = $this->questions()->reserve($asker, 'What is late?', self::WORST);
        try {
            $this->questions()->finish($asker, $id, $this->answered(), 'not an address');
            self::fail('A question was finished without its audit row.');
        } catch (DriverException $e) {
            self::assertSame('22P02', $e->getSQLState());
        }

        self::assertSame('started', $this->row($id)['status']);
        self::assertSame(self::WORST, $this->spent());
        self::assertSame([], $this->auditRowsOf('ai.question.asked'));
    }

    #[Test]
    public function aQuestionIsFinishedOnceAndOnlyByWhoeverAskedIt(): void
    {
        $asker = $this->person();
        $id = $this->questions()->reserve($asker, 'What is late?', self::WORST);
        $foreign = $this->person(self::TENANT_B);
        $colleague = $this->person();

        foreach ([$colleague, $foreign] as $other) {
            $this->assertCannotFinish(fn () => $this->questions()->finish($other, $id, $this->answered(), null));
            self::assertSame('started', $this->row($id)['status']);
            $this->freshEntityManager();
        }
        $this->questions()->finish($asker, $id, $this->answered(40), null);
        $this->assertCannotFinish(fn () => $this->questions()->finish($asker, $id, $this->answered(1), null));
        self::assertSame(40, $this->spent(), 'Finishing twice handed money back.');
        self::assertSame(40, $this->row($id)['cost_microusd']);
        self::assertCount(1, $this->auditRowsOf('ai.question.asked'));
    }

    /** *Mutation:* settle today's row instead of the reserved day's → red. */
    #[Test]
    public function aQuestionThatCrossesMidnightSettlesTheDayItReserved(): void
    {
        $asker = $this->person();
        $id = $this->questions()->reserve($asker, 'What is late?', self::WORST);
        // Midnight passes: what was today is yesterday, and today has spending of its own.
        $this->executeAsOwnerForTenant(self::TENANT_A, 'UPDATE ai_question SET reserved_on = reserved_on - 1 WHERE id = ?::uuid', [$id]);
        $this->spend(self::WORST + 5, -1);
        $this->spend(700);

        $this->questions()->finish($asker, $id, $this->answered(40), null);

        self::assertSame([45, 700], [$this->spent(-1), $this->spent()]);
    }

    #[Test]
    public function aCrashKeepsTheReservationAndBlocksNobodyForLong(): void
    {
        $asker = $this->person();
        $id = $this->questions()->reserve($asker, 'What is late?', self::WORST);

        $refused = $this->assertRefused(AiQuestionLimit::OneAtATime, fn () => $this->questions()->reserve($asker, 'And now?', self::WORST));
        self::assertSame($this->secondsAfter(AiQuestionWriter::IN_FLIGHT_SECONDS, 'id = ?::uuid', $id), $refused->resetsAt->getTimestamp());

        $this->executeAsOwnerForTenant(self::TENANT_A, "UPDATE ai_question SET asked_at = asked_at - interval '61 seconds' WHERE id = ?::uuid", [$id]);
        $this->questions()->reserve($asker, 'And now?', self::WORST);
        self::assertSame(2 * self::WORST, $this->spent(), 'The lost question no longer counts against the allowance.');
        self::assertSame('started', $this->row($id)['status']);
    }

    /** *Mutation:* count failed questions in the day → the 30th is refused → red. */
    #[Test]
    public function aProviderFailureIsNotHeldAgainstThePersonButIsPaidByTheInstallation(): void
    {
        $asker = $this->person();
        $id = $this->questions()->reserve($asker, 'What is late?', self::WORST);
        $this->questions()->finish($asker, $id, AiQuestionResult::providerFailed(null), '203.0.113.9');

        $row = $this->row($id);
        self::assertSame(['failed', null, self::WORST], [$row['status'], $row['parts'], $row['cost_microusd']]);
        self::assertSame(self::WORST, $this->spent(), 'An unknown cost must keep the reservation.');
        self::assertEquals(['status' => 'failed', 'parts' => [], 'cost_microusd' => self::WORST], json_decode($this->auditRowsOf('ai.question.asked')[0]['metadata'], true));

        $this->seedQuestions($asker, AiQuestionWriter::PER_PERSON_PER_DAY - 1);
        $this->questions()->reserve($asker, 'What is late?', self::WORST);
        self::assertSame(AiQuestionWriter::PER_PERSON_PER_DAY + 1, $this->stored());
    }

    #[Test]
    public function aKnownCostOfAFailureReplacesTheReservation(): void
    {
        $asker = $this->person();
        $id = $this->questions()->reserve($asker, 'What is late?', self::WORST);
        $this->questions()->finish($asker, $id, AiQuestionResult::providerFailed(0, 'a-model', 200), null);

        self::assertSame([0, 0], [$this->row($id)['cost_microusd'], $this->spent()]);
    }

    /** Both sides of the limit. *Mutations:* each figure up by one, or `>=` to `>` → red. */
    #[Test]
    public function aPersonGetsThirtyQuestionsADay(): void
    {
        $asker = $this->person();
        $this->seedQuestions($asker, 29);
        $this->seedQuestions($asker, 5, age: '30 hours', day: -1);
        $id = $this->questions()->reserve($asker, 'The thirtieth', self::WORST);
        $this->questions()->finish($asker, $id, $this->answered(), null);
        $before = [$this->stored(), $this->spent()];

        $refused = $this->assertRefused(AiQuestionLimit::PersonDay, fn () => $this->questions()->reserve($asker, 'The thirty-first', self::WORST));

        self::assertSame($this->nextUtcMidnight(), $refused->resetsAt->getTimestamp());
        self::assertSame($before, [$this->stored(), $this->spent()], 'A refused question was stored or paid for.');
        $this->questions()->reserve($this->person(), 'A colleague asks', self::WORST);
    }

    #[Test]
    public function aWorkspaceGetsSixtyQuestionsADay(): void
    {
        foreach ([1, 2, 3] as $_) {
            $this->seedQuestions($this->person(), 20 - (3 === $_ ? 1 : 0));
        }
        $this->seedQuestions($this->person(), 2, 'failed');
        $id = $this->questions()->reserve($this->person(), 'The sixtieth', self::WORST);
        $spent = $this->spent();

        $refused = $this->assertRefused(AiQuestionLimit::WorkspaceDay, fn () => $this->questions()->reserve($this->person(), 'The sixty-first', self::WORST));

        self::assertSame($this->nextUtcMidnight(), $refused->resetsAt->getTimestamp());
        self::assertSame([62, $spent, 'started'], [$this->stored(), $this->spent(), $this->row($id)['status']]);
        $this->questions()->reserve($this->person(self::TENANT_B), 'Another workspace asks', self::WORST);
    }

    /** A failed question counts here, so a provider that is down isn't asked over and over. */
    #[Test]
    public function aPersonGetsThreeQuestionsAMinute(): void
    {
        $asker = $this->person();
        $this->seedQuestions($asker, 1, age: '20 seconds');
        $this->seedQuestions($asker, 1, 'failed', age: '10 seconds');
        $this->seedQuestions($asker, 4, age: '61 seconds');
        $id = $this->questions()->reserve($asker, 'The third', self::WORST);
        $this->questions()->finish($asker, $id, $this->answered(), null);

        $refused = $this->assertRefused(AiQuestionLimit::PersonMinute, fn () => $this->questions()->reserve($asker, 'The fourth', self::WORST));

        self::assertSame($this->secondsAfter(60, "asked_at > now() - interval '1 minute' AND user_id = ?::uuid", $asker->userId), $refused->resetsAt->getTimestamp());
        $this->questions()->reserve($this->person(), 'A colleague asks', self::WORST);
    }

    /** *Mutation:* drop the cap from the statement that spends → red. */
    #[Test]
    public function theInstallationSpendsUpToItsCapAndNotPast(): void
    {
        $this->spend(self::CAP - self::WORST);
        $this->questions()->reserve($this->person(), 'The last one that fits', self::WORST);
        self::assertSame(self::CAP, $this->spent());

        $refused = $this->assertRefused(AiQuestionLimit::InstallationDay, fn () => $this->questions()->reserve($this->person(self::TENANT_B), 'One more', 1));

        self::assertSame($this->nextUtcMidnight(), $refused->resetsAt->getTimestamp());
        self::assertSame([self::CAP, 0], [$this->spent(), $this->stored(self::TENANT_B)]);
        $this->assertRefused(AiQuestionLimit::InstallationDay, fn () => $this->questions(0)->reserve($this->person(), 'A cap of nothing', 1));
    }

    /** Row security. *Mutation:* disable it on `ai_question` → red. */
    #[Test]
    public function aWorkspaceNeverSeesOrFollowsAnothersQuestions(): void
    {
        $asker = $this->person();
        $id = $this->questions()->reserve($asker, 'What is late?', self::WORST);
        $foreign = $this->person(self::TENANT_B);

        $seen = $this->tenantContext()->run(self::TENANT_B, fn (): int => (int) $this->app()->fetchOne('SELECT count(*) FROM ai_question'));
        self::assertSame(0, $seen);
        self::assertSame(0, (int) $this->app()->fetchOne('SELECT count(*) FROM ai_question'), 'With no workspace set, nothing may be read.');
        self::assertSame(1, $this->tenantContext()->run(self::TENANT_A, fn (): int => (int) $this->app()->fetchOne('SELECT count(*) FROM ai_question')));

        try {
            $this->questions()->reserve($foreign, 'And from Rhine?', self::WORST, $id);
            self::fail('A question followed one from another workspace.');
        } catch (DriverException $e) {
            self::assertSame('23503', $e->getSQLState());
        }
        self::assertSame(self::WORST, $this->spent());
    }

    #[Test]
    public function aFollowUpNamesTheQuestionItFollows(): void
    {
        $asker = $this->person();
        $first = $this->questions()->reserve($asker, 'What is late?', self::WORST);
        $this->questions()->finish($asker, $first, $this->answered(), null);

        self::assertSame($first, $this->row($this->questions()->reserve($asker, 'And from Rhine?', self::WORST, $first))['previous_question_id']);
    }

    /** On the login the tools will use. *Mutation:* `GRANT SELECT ON ai_question TO erp_ai` → red. */
    #[Test]
    #[DataProvider('tables')]
    public function theReadOnlyLoginReachesNeitherTable(string $table): void
    {
        $ai = self::getContainer()->get('test.doctrine.dbal.ai_connection');
        self::assertSame('erp_ai', $ai->fetchOne('SELECT current_user'));
        try {
            $ai->fetchOne('SELECT count(*) FROM '.$table);
            self::fail('erp_ai can read '.$table.'.');
        } catch (DriverException $e) {
            self::assertSame('42501', $e->getSQLState());
        }
    }

    /** @return iterable<string, array{string}> */
    public static function tables(): iterable
    {
        yield 'the questions' => ['ai_question'];
        yield 'the spending' => ['ai_budget_day'];
    }

    /** What a leaked application login could otherwise do to a limit. */
    #[Test]
    #[DataProvider('statementsRefused')]
    public function theApplicationLoginCannotRewriteWhatALimitCounts(string $sql): void
    {
        $this->questions()->reserve($this->person(), 'What is late?', self::WORST);
        try {
            $this->tenantContext()->run(self::TENANT_A, fn () => $this->app()->executeStatement($sql));
            self::fail('erp_app was allowed: '.$sql);
        } catch (DriverException $e) {
            self::assertSame('42501', $e->getSQLState());
        }
    }

    /** @return iterable<string, array{string}> */
    public static function statementsRefused(): iterable
    {
        yield 'delete a question' => ['DELETE FROM ai_question'];
        yield 'give it to someone else' => ['UPDATE ai_question SET user_id = user_id'];
        yield 'move it to another day' => ['UPDATE ai_question SET reserved_on = reserved_on'];
        yield 'move it out of the minute' => ['UPDATE ai_question SET asked_at = asked_at'];
        yield 'delete a day' => ['DELETE FROM ai_budget_day'];
        yield 'rename a day' => ['UPDATE ai_budget_day SET day = day'];
    }

    /**
     * Only in the workspaces that were switched on, whatever the capitals and spaces of the setting; an empty setting is nobody. What
     * a page is told and what happens to a question are the same.
     *
     * *Mutations:* compare as written; let an empty setting mean everybody; give the two their own statement → red.
     */
    #[Test]
    public function askIsOnlyForTheWorkspacesInTheSetting(): void
    {
        $asker = $this->person();
        foreach ([' Tenant-A , tenant-b' => true, 'tenant-a' => true, 'tenant-b' => false, 'tenant' => false, 'tenant-a tenant-b' => false, '%' => false, '' => false, ' , ' => false] as $setting => $isIncluded) {
            $before = $this->stored();
            $questions = $this->questions(workspaces: (string) $setting);
            self::assertSame($isIncluded, $questions->isIncluded($asker), '"'.$setting.'"');
            try {
                $questions->finish($asker, $questions->reserve($asker, 'What is late?', self::WORST), AiQuestionResult::providerFailed(0, 'a-model', 0, 0), null);
                self::assertTrue($isIncluded, '"'.$setting.'"');
            } catch (AiWorkspaceNotIncluded) {
                self::assertFalse($isIncluded, '"'.$setting.'"');
            }
            self::assertSame($before + ($isIncluded ? 1 : 0), $this->stored());
        }
    }

    /**
     * Somebody holds the day's row: both give up after 3 seconds and change nothing. About 6 seconds.
     *
     * *Mutation:* leave the limit out of either → this test waits for the other side to let go → red.
     */
    #[Test]
    public function aLockIsNotWaitedForLong(): void
    {
        $asker = $this->person();
        $id = $this->questions()->reserve($asker, 'What is late?', self::WORST);
        $other = $this->person();
        foreach ([fn () => $this->questions()->reserve($other, 'What is late?', self::WORST), fn () => $this->questions()->finish($asker, $id, $this->answered(), null)] as $work) {
            $blocker = $this->freshOwnerClient();
            $blocker->beginTransaction();
            $blocker->executeStatement("SET LOCAL idle_in_transaction_session_timeout = '8s'");
            $blocker->fetchOne('SELECT spent_microusd FROM ai_budget_day FOR UPDATE');
            $started = hrtime(true);
            try {
                $work();
                self::fail('It waited until the other side let go.');
            } catch (DriverException $refused) {
                self::assertSame('55P03', $refused->getSQLState());
            } finally {
                $blocker->close();
                $this->freshEntityManager();
            }
            $seconds = (hrtime(true) - $started) / 1e9;
            self::assertGreaterThan(2.5, $seconds);
            self::assertLessThan(8.0, $seconds);
        }
        self::assertSame([1, 'started', self::WORST], [$this->stored(), $this->row($id)['status'], $this->spent()]);
        self::assertSame([], $this->auditRowsOf('ai.question.asked'));
    }

    #[Test]
    public function theApplicationUsesThisWriterWithACap(): void
    {
        $log = self::getContainer()->get('test.ask.question_log');
        self::assertInstanceOf(AiQuestionWriter::class, $log);
        $this->assertRefused(AiQuestionLimit::InstallationDay, fn () => $log->reserve($this->person(), 'What is late?', \PHP_INT_MAX));
    }

    /** 90% of the free daily allowance. Ten times as much would be a bill. */
    #[Test]
    public function theDefaultCapIsTheOneThatWasAgreed(): void
    {
        $root = \dirname(__DIR__, 3);
        self::assertSame('99000', Yaml::parseFile($root.'/backend/config/services.yaml', Yaml::PARSE_CUSTOM_TAGS)['parameters']['env(AI_DAILY_CAP_MICROUSD)'] ?? null);
        self::assertSame(1, preg_match_all('/^AI_DAILY_CAP_MICROUSD=(.*)$/m', (string) file_get_contents($root.'/.env.example'), $m));
        self::assertSame('99000', $m[1][0]);
    }

    #[Test]
    #[DataProvider('unusable')]
    public function aCallerCannotReserveNonsense(string $question, int $worst): void
    {
        $asker = $this->person();
        $this->expectException(\InvalidArgumentException::class);
        try {
            $this->questions()->reserve($asker, $question, $worst);
        } finally {
            self::assertSame([0, null], [$this->stored(), $this->spent()]);
        }
    }

    /** @return iterable<string, array{string, int}> */
    public static function unusable(): iterable
    {
        yield 'no question' => ['', self::WORST];
        yield 'too long' => [str_repeat('é', 301), self::WORST];
        yield 'not text' => ["\xff", self::WORST];
        yield 'a null byte' => ["late\0", self::WORST];
        yield 'a free reservation' => ['What is late?', 0];
        yield 'a negative reservation' => ['What is late?', -1];
    }

    #[Test]
    public function threeHundredCharactersAreCountedAsPeopleCountThem(): void
    {
        $id = $this->questions()->reserve($this->person(), str_repeat('é', 300), self::WORST);
        self::assertSame(300, mb_strlen((string) $this->row($id)['question']));
    }

    private function assertCannotFinish(callable $finish): void
    {
        try {
            $finish();
        } catch (\LogicException $e) {
            self::assertStringContainsString('Only a started question', $e->getMessage());

            return;
        }
        self::fail('A question was finished that should not have been.');
    }

    /** A thrown failure closes the entity manager; the next request would have a new one. */
    private function freshEntityManager(): void
    {
        self::getContainer()->get('doctrine')->resetManager();
    }

    /** The first whole second this long after the oldest question that matches was asked. */
    private function secondsAfter(int $seconds, string $where, string $value): int
    {
        return (int) $this->fetchAsOwnerForTenant(self::TENANT_A,
            'SELECT ceil(extract(epoch FROM min(asked_at)) + ?::int)::bigint AS at FROM ai_question WHERE '.$where, [$seconds, $value])[0]['at'];
    }

    private function nextUtcMidnight(): int
    {
        return (int) $this->owner()->fetchOne("SELECT extract(epoch FROM ((now() AT TIME ZONE 'UTC')::date + 1)::timestamp AT TIME ZONE 'UTC')");
    }
}
