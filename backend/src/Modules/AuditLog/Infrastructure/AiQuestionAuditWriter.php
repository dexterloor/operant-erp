<?php

declare(strict_types=1);

namespace App\Modules\AuditLog\Infrastructure;

use App\Modules\AuditLog\Application\Contract\AiQuestionPart;
use App\Modules\AuditLog\Application\Contract\AiQuestionResult;
use App\Platform\Tenancy\TenantContext;
use App\SharedKernel\ValueObject\AuditEvent;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\Uid\Uuid;

/**
 * **`ai.question.asked`, one row for each question that ended** (`ARCHITECTURE.md` AI-7), in `ExportAuditWriter`'s shape:
 * SECURITY, no subject, the request's address, written inside `AiQuestionWriter::finish()`'s transaction.
 *
 * `metadata` is exactly `{"status", "parts", "cost_microusd"}`, each part `{"tool", "outcome", "filters", "row_count",
 * "cut_off"}`. A filter the person typed is recorded as `true`, never as its text, and the question itself is never here
 * (E-17): this table can't be cleared, and `ai_question` can.
 */
final readonly class AiQuestionAuditWriter
{
    public function __construct(private TenantContext $tenants, private EntityManagerInterface $em)
    {
    }

    public function recordAsked(string $tenantId, string $actorUserId, string $actorLabel, AiQuestionResult $result, int $costMicrousd, ?string $ipAddress): void
    {
        if (!$this->em->getConnection()->isTransactionActive()) {
            throw new \LogicException('ai.question.asked is written in the transaction that finishes the question.');
        }

        $metadata = json_encode([
            'status' => $result->failed ? 'failed' : 'finished',
            'parts' => array_map(static fn (AiQuestionPart $part): array => [
                'tool' => $part->tool,
                'outcome' => $part->outcome->value,
                'filters' => (object) ($part->listedFilters + array_fill_keys(array_keys($part->typedFilters), true)),
                'row_count' => $part->rowCount,
                'cut_off' => $part->cutOff,
            ], $result->parts),
            'cost_microusd' => $costMicrousd,
        ], \JSON_THROW_ON_ERROR);

        $event = AuditEvent::AI_QUESTION_ASKED;

        $this->tenants->run($tenantId, static function (EntityManagerInterface $em) use ($tenantId, $actorUserId, $actorLabel, $event, $ipAddress, $metadata): void {
            $em->getConnection()->executeStatement(<<<'SQL'
                INSERT INTO audit_log
                    (id, tenant_id, occurred_at, event_type, actor_user_id, actor_label,
                     subject_type, subject_id, ip_address, metadata)
                VALUES
                    (?::uuid, ?::uuid, now(), ?, ?::uuid, ?, NULL, NULL, ?::inet, ?::jsonb)
                SQL, [Uuid::v4()->toRfc4122(), $tenantId, $event, $actorUserId, $actorLabel, $ipAddress, $metadata]);
        });
    }
}
