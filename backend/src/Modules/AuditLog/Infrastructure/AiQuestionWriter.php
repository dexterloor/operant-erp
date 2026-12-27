<?php

declare(strict_types=1);

namespace App\Modules\AuditLog\Infrastructure;

use App\Modules\AuditLog\Application\Contract\AiQuestionLimit;
use App\Modules\AuditLog\Application\Contract\AiQuestionLog;
use App\Modules\AuditLog\Application\Contract\AiQuestionPart;
use App\Modules\AuditLog\Application\Contract\AiQuestionRefused;
use App\Modules\AuditLog\Application\Contract\AiQuestionResult;
use App\Modules\AuditLog\Application\Contract\AiWorkspaceNotIncluded;
use App\Platform\Security\Identity;
use App\Platform\Tenancy\TenantContext;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\Uid\Uuid;

/**
 * **`ai_question` and `ai_budget_day`, on `erp_app`** (`docs/session13/ai-assistant-design.md` §6 and §7).
 *
 * **Every reservation of a day waits its turn at that day's `ai_budget_day` row**, taken BEFORE anything is counted, so two
 * questions sent together can't both be the last one allowed. Under READ COMMITTED the counts, a later statement, see what the
 * earlier transaction committed. The wait is short: no transaction is open while the provider is asked.
 *
 * **The day is the database's UTC day when the question arrived**, stored on the row (`reserved_on`), so a question that is
 * answered after midnight settles the day it was reserved in. Known and accepted: two questions sent either side of midnight
 * wait at different rows, so a person can then have two in flight. Both days' totals still hold.
 *
 * **Lock order:** a reservation takes the day's row, then only the key-share locks of its foreign keys, which nothing in the
 * application conflicts with; `finish()` takes its question's row, writes the audit rows, and takes the day's row last. Clearing
 * never waits: it skips rows another transaction holds. Both transactions give up a lock they have waited {@see self::LOCK_LIMIT}
 * for, and then nothing they did is kept.
 */
final readonly class AiQuestionWriter implements AiQuestionLog
{
    /** A started question older than this no longer blocks its person: its request must have died. */
    public const IN_FLIGHT_SECONDS = 60;

    public const TEXT_KEPT_DAYS = 30;

    /** How long one wait for a lock may take. Ends with the transaction. */
    public const LOCK_LIMIT = "SET LOCAL lock_timeout = '3s'";

    /** Is the workspace one of those Ask is switched on for? The codes come joined by commas; none is no workspace. */
    private const IS_INCLUDED = "SELECT 1 FROM tenant WHERE id = ?::uuid AND slug = ANY(string_to_array(?, ','))";

    public const LOCK_THE_DAY = <<<'SQL'
        INSERT INTO ai_budget_day (day, spent_microusd)
        VALUES ((now() AT TIME ZONE 'UTC')::date, 0)
        ON CONFLICT (day) DO UPDATE SET spent_microusd = ai_budget_day.spent_microusd
        RETURNING day::text
        SQL;

    /**
     * One read for four counts. A failed question isn't held against the person or the workspace for the day, but it does
     * count in the minute, so a provider that is down isn't asked over and over. Yesterday's rows are read because a minute
     * can cross midnight. `tenant_id` is the policy's.
     */
    private const COUNTS = <<<'SQL'
        SELECT count(*) FILTER (WHERE q.reserved_on = d.day AND q.status <> 'failed')                        AS workspace_day,
               count(*) FILTER (WHERE q.reserved_on = d.day AND q.status <> 'failed' AND q.user_id = d.person) AS person_day,
               count(*) FILTER (WHERE q.user_id = d.person AND q.asked_at > now() - interval '1 minute')      AS person_minute,
               count(*) FILTER (WHERE q.user_id = d.person AND q.status = 'started'
                                  AND q.asked_at > now() - make_interval(secs => d.in_flight))                AS in_flight,
               extract(epoch FROM (d.day + 1)::timestamp AT TIME ZONE 'UTC')                                  AS day_resets,
               extract(epoch FROM (min(q.asked_at) FILTER (WHERE q.user_id = d.person AND q.asked_at > now() - interval '1 minute')
                                  + interval '1 minute'))                                                     AS minute_resets,
               extract(epoch FROM (max(q.asked_at) FILTER (WHERE q.user_id = d.person AND q.status = 'started')
                                  + make_interval(secs => d.in_flight)))                                      AS in_flight_resets
          FROM (SELECT ?::date AS day, ?::uuid AS person, ?::int AS in_flight) d
          LEFT JOIN ai_question q ON q.reserved_on >= d.day - 1
         GROUP BY d.day, d.person, d.in_flight
        SQL;

    /** The cap is in the statement that spends, so no caller can add past it. */
    private const RESERVE = <<<'SQL'
        UPDATE ai_budget_day SET spent_microusd = spent_microusd + ?::bigint
         WHERE day = ?::date AND spent_microusd + ?::bigint <= ?::bigint
        SQL;

    /**
     * The question and every filter the person typed, once they are 30 days old. The listed filters, outcomes and counts stay.
     * `SKIP LOCKED`: the command and a new question may clear one workspace at the same time, in any order.
     */
    private const CLEAR = <<<'SQL'
        UPDATE ai_question
           SET question = NULL,
               parts = (SELECT jsonb_agg(p.part - 'typed' ORDER BY p.position)
                          FROM jsonb_array_elements(parts) WITH ORDINALITY AS p (part, position))
         WHERE id IN (SELECT id FROM ai_question
                       WHERE question IS NOT NULL AND asked_at < now() - make_interval(days => ?::int)
                         FOR NO KEY UPDATE SKIP LOCKED)
        SQL;

    public function __construct(
        private TenantContext $tenants,
        private AiQuestionAuditWriter $audit,
        private DenialAuditWriter $denials,
        private int $dailyCapMicrousd,
        /** Workspace codes joined by commas, as `AI_WORKSPACES` has them. */
        private string $workspaces,
    ) {
    }

    public function isIncluded(Identity $asker): bool
    {
        return $this->tenants->run($asker->tenantId, fn (EntityManagerInterface $em): bool => $this->includes($em, $asker));
    }

    public function reserve(Identity $asker, string $question, int $worstCaseMicrousd, ?string $previousQuestionId = null): string
    {
        $length = mb_check_encoding($question, 'UTF-8') && !str_contains($question, "\0") ? mb_strlen($question) : 0;
        if ($length < 1 || $length > self::QUESTION_MAX_LENGTH) {
            throw new \InvalidArgumentException('A question is 1 to 300 characters of text; the caller checks that first.');
        }
        if ($worstCaseMicrousd < 1) {
            // A reservation of nothing would pass the cap however much is spent.
            throw new \InvalidArgumentException('A question reserves what it could cost.');
        }

        // The refusal is returned, not thrown, so the transaction ends normally and the entity manager stays open.
        $outcome = $this->tenants->run($asker->tenantId, function (EntityManagerInterface $em) use ($asker, $question, $worstCaseMicrousd, $previousQuestionId): string|AiQuestionRefused|AiWorkspaceNotIncluded {
            $db = $em->getConnection();
            $db->executeStatement(self::LOCK_LIMIT);
            if (!$this->includes($em, $asker)) {
                return new AiWorkspaceNotIncluded();
            }
            $this->clear($em);

            $day = (string) $db->fetchOne(self::LOCK_THE_DAY);
            $counts = $db->fetchAssociative(self::COUNTS, [$day, $asker->userId, self::IN_FLIGHT_SECONDS]);
            \assert(\is_array($counts));

            // The limit that lasts longest is named first, except the installation's: testing that one is what spends, so it is last.
            $limit = match (true) {
                $counts['person_day'] >= self::PER_PERSON_PER_DAY => AiQuestionLimit::PersonDay,
                $counts['workspace_day'] >= self::PER_WORKSPACE_PER_DAY => AiQuestionLimit::WorkspaceDay,
                $counts['in_flight'] >= 1 => AiQuestionLimit::OneAtATime,
                $counts['person_minute'] >= self::PER_PERSON_PER_MINUTE => AiQuestionLimit::PersonMinute,
                1 !== (int) $db->executeStatement(self::RESERVE, [$worstCaseMicrousd, $day, $worstCaseMicrousd, $this->dailyCapMicrousd]) => AiQuestionLimit::InstallationDay,
                default => null,
            };
            if (null !== $limit) {
                $resets = match ($limit) {
                    AiQuestionLimit::OneAtATime => $counts['in_flight_resets'],
                    AiQuestionLimit::PersonMinute => $counts['minute_resets'],
                    default => $counts['day_resets'],
                };

                return new AiQuestionRefused($limit, new \DateTimeImmutable('@'.(int) ceil((float) $resets)));
            }

            $id = Uuid::v4()->toRfc4122();
            $db->executeStatement(<<<'SQL'
                INSERT INTO ai_question (id, tenant_id, user_id, reserved_on, reserved_microusd, question, previous_question_id)
                VALUES (?::uuid, ?::uuid, ?::uuid, ?::date, ?::bigint, ?, ?::uuid)
                SQL, [$id, $asker->tenantId, $asker->userId, $day, $worstCaseMicrousd, $question, $previousQuestionId]);

            return $id;
        });

        if (!\is_string($outcome)) {
            throw $outcome;
        }

        return $outcome;
    }

    public function finish(Identity $asker, string $questionId, AiQuestionResult $result, ?string $ipAddress): void
    {
        $this->tenants->run($asker->tenantId, function (EntityManagerInterface $em) use ($asker, $questionId, $result, $ipAddress): void {
            $db = $em->getConnection();
            $db->executeStatement(self::LOCK_LIMIT);
            $row = $db->fetchAssociative(<<<'SQL'
                UPDATE ai_question
                   SET status = ?, parts = ?::jsonb, model = ?, tokens_in = ?, tokens_out = ?,
                       cost_microusd = coalesce(?::bigint, reserved_microusd), finished_at = now()
                 WHERE id = ?::uuid AND user_id = ?::uuid AND status = 'started'
                RETURNING reserved_on::text AS reserved_on, reserved_microusd, cost_microusd
                SQL, [
                    $result->failed ? 'failed' : 'finished',
                    $result->failed ? null : json_encode(array_map(self::stored(...), $result->parts), \JSON_THROW_ON_ERROR),
                    $result->model,
                    $result->tokensIn,
                    $result->tokensOut,
                    $result->costMicrousd,
                    $questionId,
                    $asker->userId,
                ]);
            if (false === $row) {
                // Settling twice would hand back money that was spent.
                throw new \LogicException('Only a started question of this person, in this workspace, can be finished, and only once.');
            }

            $this->audit->recordAsked($asker->tenantId, $asker->userId, $asker->actorLabel, $result, (int) $row['cost_microusd'], $ipAddress);
            foreach ($result->parts as $part) {
                if (null !== $part->deniedPermission) {
                    // No subject: a topic is a list, and a denied list names no row (E-3).
                    $this->denials->record($asker->tenantId, $asker->userId, $asker->actorLabel, $part->deniedPermission, null, $ipAddress);
                }
            }

            // Last, so the other workspaces wait at the day's row for this update and the commit only.
            $settled = $db->executeStatement(
                'UPDATE ai_budget_day SET spent_microusd = spent_microusd - ?::bigint + ?::bigint WHERE day = ?::date',
                [$row['reserved_microusd'], $row['cost_microusd'], $row['reserved_on']],
            );
            if (1 !== (int) $settled) {
                throw new \LogicException('The day this question was reserved in is gone.');
            }
        });
    }

    /** Clears one workspace's old questions, and says how many. */
    public function clearOldText(string $tenantId): int
    {
        return $this->tenants->run($tenantId, $this->clear(...));
    }

    private function includes(EntityManagerInterface $em, Identity $asker): bool
    {
        // Trimmed and lower-cased, as sign-in does with the code a person types.
        $codes = array_filter(array_map(static fn (string $code): string => mb_strtolower(trim($code)), explode(',', $this->workspaces)), static fn (string $code): bool => '' !== $code);

        return false !== $em->getConnection()->fetchOne(self::IS_INCLUDED, [$asker->tenantId, implode(',', $codes)]);
    }

    private function clear(EntityManagerInterface $em): int
    {
        return (int) $em->getConnection()->executeStatement(self::CLEAR, [self::TEXT_KEPT_DAYS]);
    }

    /** @return array<string, mixed> */
    private static function stored(AiQuestionPart $part): array
    {
        return [
            'tool' => $part->tool,
            'outcome' => $part->outcome->value,
            'listed' => (object) $part->listedFilters,
            'typed' => (object) $part->typedFilters,
            'row_count' => $part->rowCount,
            'cut_off' => $part->cutOff,
        ];
    }
}
