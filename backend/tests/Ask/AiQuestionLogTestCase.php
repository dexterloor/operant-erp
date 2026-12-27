<?php

declare(strict_types=1);

namespace App\Tests\Ask;

use App\Modules\AuditLog\Application\Contract\AiPartOutcome;
use App\Modules\AuditLog\Application\Contract\AiQuestionLimit;
use App\Modules\AuditLog\Application\Contract\AiQuestionPart;
use App\Modules\AuditLog\Application\Contract\AiQuestionRefused;
use App\Modules\AuditLog\Application\Contract\AiQuestionResult;
use App\Modules\AuditLog\Infrastructure\AiQuestionAuditWriter;
use App\Modules\AuditLog\Infrastructure\AiQuestionWriter;
use App\Modules\AuditLog\Infrastructure\DenialAuditWriter;
use App\Platform\Security\Identity;
use App\Tests\Api\ApiTestCase;
use App\Tests\Support\UtcMidnight;
use Symfony\Component\Uid\Uuid;

/** What the question log's tests share: a writer with a small cap, people, and old questions written as the owner. */
abstract class AiQuestionLogTestCase extends ApiTestCase
{
    protected const CAP = 1_000;

    protected const WORST = 100;

    /** Longer than any test here takes, in seconds. */
    private const DAY_BUDGET_SECONDS = 30;

    protected function setUp(): void
    {
        parent::setUp();
        // Not a workspace's table, so the shared truncate doesn't reach it.
        $this->owner()->executeStatement('TRUNCATE ai_budget_day');

        // Nearly every test here reserves, seeds and reads "today" in separate transactions, so none may cross UTC midnight.
        $nowUtc = new \DateTimeImmutable((string) $this->owner()->fetchOne("SELECT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"+00:00\"')"));
        $wait = UtcMidnight::secondsToWaitClearOfUtcMidnight($nowUtc, self::DAY_BUDGET_SECONDS);
        if ($wait > 0) {
            sleep($wait);
        }
    }

    protected function questions(int $cap = self::CAP, string $workspaces = 'tenant-a,tenant-b'): AiQuestionWriter
    {
        return new AiQuestionWriter(
            $this->tenantContext(),
            new AiQuestionAuditWriter($this->tenantContext(), $this->em()),
            new DenialAuditWriter($this->tenantContext(), $this->app()),
            $cap,
            $workspaces,
        );
    }

    protected function person(string $tenantId = self::TENANT_A): Identity
    {
        return new Identity($tenantId, $this->seedPrincipal($tenantId, []), 'Fixture Actor', []);
    }

    protected function answered(int $cost = 40, AiQuestionPart ...$parts): AiQuestionResult
    {
        return AiQuestionResult::finished('a-model', 200, 30, $cost, ...([] === $parts ? [new AiQuestionPart(AiPartOutcome::NothingFound, 'purchases_on_the_way', rowCount: 0)] : $parts));
    }

    /**
     * Questions already in the table, written as the owner.
     *
     * @param string $age an interval, back from now
     * @param int    $day days from today, for the day they are counted in
     */
    protected function seedQuestions(Identity $asker, int $count, string $status = 'finished', string $age = '2 hours', int $day = 0, string $text = 'What is late?', string $typed = 'Northwind'): void
    {
        $parts = 'finished' !== $status ? null : json_encode([
            ['tool' => 'purchases_on_the_way', 'outcome' => 'answered', 'listed' => ['due' => 'late'], 'typed' => ['supplier' => $typed], 'row_count' => 2, 'cut_off' => false],
            ['tool' => null, 'outcome' => 'unclear', 'listed' => new \stdClass(), 'typed' => new \stdClass(), 'row_count' => null, 'cut_off' => false],
        ], \JSON_THROW_ON_ERROR);
        for ($i = 0; $i < $count; ++$i) {
            $this->insertAsOwnerForTenant($asker->tenantId, <<<'SQL'
                INSERT INTO ai_question (id, tenant_id, user_id, asked_at, status, reserved_on, reserved_microusd, question, parts, cost_microusd, finished_at)
                VALUES (?::uuid, ?::uuid, ?::uuid, now() - ?::interval, ?, (now() AT TIME ZONE 'UTC')::date + ?::int, 1, ?, ?::jsonb,
                        CASE WHEN ? = 'started' THEN NULL ELSE 1 END, CASE WHEN ? = 'started' THEN NULL ELSE now() END)
                SQL, [Uuid::v4()->toRfc4122(), $asker->tenantId, $asker->userId, $age, $status, $day, $text, $parts, $status, $status]);
        }
    }

    protected function spend(int $microusd, int $day = 0): void
    {
        $this->owner()->executeStatement(<<<'SQL'
            INSERT INTO ai_budget_day (day, spent_microusd) VALUES ((now() AT TIME ZONE 'UTC')::date + ?::int, ?)
            ON CONFLICT (day) DO UPDATE SET spent_microusd = EXCLUDED.spent_microusd
            SQL, [$day, $microusd]);
    }

    protected function spent(int $day = 0): ?int
    {
        $spent = $this->owner()->fetchOne("SELECT spent_microusd FROM ai_budget_day WHERE day = (now() AT TIME ZONE 'UTC')::date + ?::int", [$day]);

        return false === $spent ? null : (int) $spent;
    }

    /** @return array<string, mixed> */
    protected function row(string $id, string $tenantId = self::TENANT_A): array
    {
        return $this->fetchAsOwnerForTenant($tenantId, 'SELECT *, reserved_on::text AS reserved_day FROM ai_question WHERE id = ?::uuid', [$id])[0];
    }

    protected function stored(string $tenantId = self::TENANT_A): int
    {
        return $this->countAsOwnerForTenant($tenantId, 'SELECT count(*) FROM ai_question');
    }

    protected function assertRefused(AiQuestionLimit $limit, callable $ask): AiQuestionRefused
    {
        try {
            $ask();
        } catch (AiQuestionRefused $refused) {
            self::assertSame($limit, $refused->limit);

            return $refused;
        }
        self::fail('The question was accepted past the '.$limit->name.' limit.');
    }
}
