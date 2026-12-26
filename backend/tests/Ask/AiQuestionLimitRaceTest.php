<?php

declare(strict_types=1);

namespace App\Tests\Ask;

use App\Modules\AuditLog\Application\Contract\AiQuestionLimit;
use App\Modules\AuditLog\Infrastructure\AiQuestionWriter;
use App\Platform\Security\Identity;
use App\Tests\Api\BulkRaceHolder;
use PHPUnit\Framework\Attributes\Test;
use Symfony\Component\Uid\Uuid;

/**
 * **Two questions at once, one place left**: each limit with two connections. Connection A (`support/hold_order_lock.php`)
 * takes the day's row with the writer's own statement, takes the last place, and commits only once PostgreSQL reports that
 * someone is waiting for it. Connection B is the real `reserve()`, which must wait, count A's question, and refuse.
 *
 * *Mutation for all:* count before `LOCK_THE_DAY` → B counts without A's question and is accepted → red.
 */
final class AiQuestionLimitRaceTest extends AiQuestionLogTestCase
{
    use BulkRaceHolder;

    #[Test]
    public function twoThirtiethQuestionsOfOnePerson(): void
    {
        $asker = $this->person();
        $this->seedQuestions($asker, AiQuestionWriter::PER_PERSON_PER_DAY - 1);
        $this->race(AiQuestionLimit::PersonDay, $asker, $this->asks($asker, "status = 'finished', parts = '[{}]', cost_microusd = 1, finished_at = now()"));
    }

    #[Test]
    public function twoSixtiethQuestionsOfOneWorkspace(): void
    {
        $others = [$this->person(), $this->person(), $this->person()];
        foreach ($others as $i => $other) {
            $this->seedQuestions($other, 0 === $i ? 19 : 20);
        }
        $this->race(AiQuestionLimit::WorkspaceDay, $this->person(), $this->asks($others[0]));
    }

    #[Test]
    public function twoQuestionsOfOnePersonAtOnce(): void
    {
        $asker = $this->person();
        $this->race(AiQuestionLimit::OneAtATime, $asker, $this->asks($asker));
    }

    #[Test]
    public function twoThirdQuestionsInOneMinute(): void
    {
        $asker = $this->person();
        $this->seedQuestions($asker, AiQuestionWriter::PER_PERSON_PER_MINUTE - 1, age: '5 seconds');
        $this->race(AiQuestionLimit::PersonMinute, $asker, $this->asks($asker, "status = 'finished', parts = '[{}]', cost_microusd = 1, finished_at = now()"));
    }

    /** Two workspaces, so only the installation's own row can keep them apart. */
    #[Test]
    public function twoQuestionsForTheLastOfTheAllowance(): void
    {
        $this->spend(self::CAP - self::WORST);
        $this->race(AiQuestionLimit::InstallationDay, $this->person(self::TENANT_B), [
            ['UPDATE ai_budget_day SET spent_microusd = spent_microusd + ?::bigint', [self::WORST]],
        ]);
        self::assertSame(self::CAP, $this->spent());
    }

    /** The first question of a day has no row to wait at: it waits for the other one's insert. */
    #[Test]
    public function theFirstTwoQuestionsOfADay(): void
    {
        $asker = $this->person();
        $holder = $this->raceAgainstAHolder(
            [[AiQuestionWriter::LOCK_THE_DAY, []], ...$this->asks($asker)],
            fn () => $this->assertRefused(AiQuestionLimit::OneAtATime, fn () => $this->questions()->reserve($asker, 'Me too', self::WORST)),
        );
        self::assertTrue($holder['waiter_seen'] && $holder['committed'], json_encode($holder, \JSON_THROW_ON_ERROR));
        self::assertSame(1, $this->stored());
    }

    /** @param list<array{0: string, 1: list<string|int|null>}> $takesTheLastPlace */
    private function race(AiQuestionLimit $limit, Identity $asker, array $takesTheLastPlace): void
    {
        if (null === $this->spent()) {
            $this->spend(0);
        }
        $before = $this->stored($asker->tenantId);

        $holder = $this->raceAgainstAHolder(
            [[AiQuestionWriter::LOCK_THE_DAY, []], ...$takesTheLastPlace],
            fn () => $this->assertRefused($limit, fn () => $this->questions()->reserve($asker, 'Me too', self::WORST)),
        );

        self::assertTrue($holder['waiter_seen'], 'Nobody waited, so this was no race: '.json_encode($holder, \JSON_THROW_ON_ERROR));
        self::assertTrue($holder['committed'], json_encode($holder, \JSON_THROW_ON_ERROR));
        // An upsert meets the row through its unique index, so it waits for A's transaction and holds no row lock of its own.
        self::assertContains($holder['holder_xid'], array_column(array_filter($holder['waiter_locks'], static fn (array $lock): bool => !$lock['granted']), 'xid'));
        self::assertSame($before + (AiQuestionLimit::InstallationDay === $limit ? 0 : 1), $this->stored($asker->tenantId));
    }

    /** @return list<array{0: string, 1: list<string|int|null>}> */
    private function asks(Identity $asker, ?string $then = null): array
    {
        $id = Uuid::v4()->toRfc4122();
        $statements = [[<<<'SQL'
            INSERT INTO ai_question (id, tenant_id, user_id, reserved_on, reserved_microusd, question)
            VALUES (?::uuid, ?::uuid, ?::uuid, (now() AT TIME ZONE 'UTC')::date, 1, 'First')
            SQL, [$id, $asker->tenantId, $asker->userId]]];
        if (null !== $then) {
            $statements[] = ['UPDATE ai_question SET '.$then.' WHERE id = ?::uuid', [$id]];
        }

        return $statements;
    }
}
