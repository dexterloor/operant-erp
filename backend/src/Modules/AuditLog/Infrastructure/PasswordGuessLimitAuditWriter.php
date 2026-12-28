<?php

declare(strict_types=1);

namespace App\Modules\AuditLog\Infrastructure;

use App\Platform\Tenancy\TenantContext;
use App\SharedKernel\ValueObject\AuditEvent;
use Doctrine\DBAL\Connection;
use Symfony\Component\Uid\Uuid;

/**
 * Records `auth.password.guess_limit`: every session of a person was ended after wrong current passwords in Change password
 * (BK-16). It joins the transaction that ends them, so neither stands without the other.
 *
 * As in `PasswordChangeAuditWriter`, there is no parameter for an event, a subject or metadata, so nothing about the
 * passwords tried can be written.
 */
final readonly class PasswordGuessLimitAuditWriter
{
    public function __construct(private TenantContext $tenants, private Connection $app)
    {
    }

    public function record(string $tenantId, string $actorUserId, string $actorLabel, ?string $ipAddress): void
    {
        $this->tenants->run($tenantId, function () use ($tenantId, $actorUserId, $actorLabel, $ipAddress): void {
            $this->app->executeStatement(<<<'SQL'
                INSERT INTO audit_log
                    (id, tenant_id, occurred_at, event_type, actor_user_id, actor_label,
                     subject_type, subject_id, ip_address, metadata)
                VALUES
                    (?::uuid, ?::uuid, now(), ?, ?::uuid, ?, NULL, NULL, ?::inet, '{}'::jsonb)
                SQL, [
                    Uuid::v4()->toRfc4122(),
                    $tenantId,
                    AuditEvent::AUTH_PASSWORD_GUESS_LIMIT,
                    $actorUserId,
                    $actorLabel,
                    $ipAddress,
                ]);
        });
    }
}
