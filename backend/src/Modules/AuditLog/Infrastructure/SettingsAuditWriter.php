<?php

declare(strict_types=1);

namespace App\Modules\AuditLog\Infrastructure;

use App\Platform\Tenancy\TenantContext;
use App\SharedKernel\ValueObject\AuditEvent;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\Uid\Uuid;

/**
 * **The writer of `tenant_settings.updated`** — G7b `UpdateSettings`, 2026-10-22 (owner ruling RO-S1;
 * `docs/session13/g3-g7b-reorder-settings-design.md` Revision 1 FINAL R1.2 M-5; final RED F-M3). `WarehouseAuditWriter`'s
 * shape, with the values as plain strings.
 *
 * `metadata` is exactly `{"fields": ["display_name"], "from": <the name on the locked row>, "to": <the stored name>}`
 * (`RESIDUAL_GAPS.md` G-62 closing work 2; `docs/design/settings-g62-sec.md` R2-1/R3-1, **reversing design M-5**, which
 * recorded the new value only). `from` is read from the row `SettingsWriter::LOCK` locked, never from an earlier audit row,
 * so a name changed outside the app (SQL) shows as the next rename's `from`, and a `from` that differs from the previous
 * row's `to` is that change. From a workspace's first rename after this change, that row's `from` is the name it replaced;
 * after a rename, no app path reads the starting name otherwise (`tenant.name` is SQL-only). Both stay plain strings, unlike the objects in `warehouse.updated`, so rows written before this
 * change (`{fields, to}`, kept as they are) and after it read alike. A workspace name may be a person's name; `SEC` and `PO`
 * accepted keeping it (`settings-g62-sec.md` R3-1, `settings-g62-po.md`). Not money.
 *
 * **Business** under PC-11 (4a) (confirmed by `SEC` 2026-12-18), so there is **no `$ipAddress`** and no `permission_code`.
 * Subject `('tenant_settings', id)` — the singleton's row id, which no operation serves: `owner` and `admin` see the
 * rows through `ListAuditLogEntries`; any holder of `tenant_settings.view` and `audit_log.view_record`, a `viewer` included, can
 * ask `ListAuditRecords` for this type without an id (2026-12-23, `RESIDUAL_GAPS.md` G-62 closing work 1).
 *
 * @see \App\SharedKernel\ValueObject\AuditEvent::TENANT_SETTINGS_UPDATED
 */
final readonly class SettingsAuditWriter
{
    /** The only field `UpdateSettings` accepts, and so the only field `tenant_settings.updated` can name. */
    public const FIELDS = ['display_name'];

    public function __construct(private TenantContext $tenants)
    {
    }

    /**
     * `tenant_settings.updated` — `UpdateSettings`, after its UPDATE, in its transaction and under the settings row lock. A
     * rename that changes nothing writes no row (the writer never calls this then).
     *
     * @param string $from the display name on the row the writer locked, before its UPDATE
     * @param string $to   the display name the UPDATE stored
     */
    public function recordUpdated(string $tenantId, string $actorUserId, string $actorLabel, string $settingsId, string $from, string $to): void
    {
        $metadata = json_encode(['fields' => self::FIELDS, 'from' => $from, 'to' => $to], \JSON_THROW_ON_ERROR);

        $this->tenants->run($tenantId, static function (EntityManagerInterface $em) use ($tenantId, $actorUserId, $actorLabel, $settingsId, $metadata): void {
            $em->getConnection()->executeStatement(<<<'SQL'
                INSERT INTO audit_log
                    (id, tenant_id, occurred_at, event_type, actor_user_id, actor_label,
                     subject_type, subject_id, ip_address, metadata)
                VALUES
                    (?::uuid, ?::uuid, now(), ?, ?::uuid, ?, ?, ?::uuid, NULL, ?::jsonb)
                SQL, [
                    Uuid::v4()->toRfc4122(),
                    $tenantId,
                    AuditEvent::TENANT_SETTINGS_UPDATED,
                    $actorUserId,
                    $actorLabel,
                    // Read off the catalogue: `audit_log_subject_pair` requires the pair to arrive together.
                    AuditEvent::SUBJECT_TYPES[AuditEvent::TENANT_SETTINGS_UPDATED],
                    $settingsId,
                    $metadata,
                ]);
        });
    }
}
