<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * **`password_change_attempt`**: how often a person's current password was tried in Change password (BK-16 / API-O-25). One row
 * a person, reused, so it grows with the people and not with the tries.
 *
 * **Grants (ADR-002 A4), exactly what `PasswordChangeAttempts` issues.** `erp_app`: SELECT, a column INSERT, and an UPDATE of
 * the three that move. **`erp_ai`: nothing**, by an explicit REVOKE, because the default privileges would give it SELECT. No
 * DELETE for anyone.
 *
 * No CHECK orders the two instants: a clock stepped back would then refuse a write.
 */
final class Version20261231000100 extends AbstractMigration
{
    private const POLICY = "tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid";

    private const UUID_V4 = "substring(id::text, 15, 1) = '4' AND substring(id::text, 20, 1) IN ('8', '9', 'a', 'b')";

    public function getDescription(): string
    {
        return 'Change password: password_change_attempt (row security, column grants to erp_app, nothing to erp_ai).';
    }

    public function up(Schema $schema): void
    {
        $this->addSql(<<<'SQL'
            CREATE TABLE password_change_attempt (
                id                 uuid         NOT NULL,
                tenant_id          uuid         NOT NULL,
                user_id            uuid         NOT NULL,
                window_started_at  timestamptz  NOT NULL,
                attempt_count      integer      NOT NULL,
                last_admitted_at   timestamptz  NOT NULL,
                CONSTRAINT password_change_attempt_pkey                PRIMARY KEY (id),
                CONSTRAINT password_change_attempt_tenant_id_id_key    UNIQUE (tenant_id, id),
                CONSTRAINT password_change_attempt_tenant_user_key     UNIQUE (tenant_id, user_id),
                CONSTRAINT password_change_attempt_user_fk             FOREIGN KEY (tenant_id, user_id) REFERENCES app_user (tenant_id, id),
                CONSTRAINT password_change_attempt_count_not_negative  CHECK (attempt_count >= 0)
            )
            SQL);

        // ENABLE alone leaves the owner unfiltered (ADR-002 §C-2), and migrations run as the owner.
        $this->addSql('ALTER TABLE password_change_attempt ENABLE ROW LEVEL SECURITY');
        $this->addSql('ALTER TABLE password_change_attempt FORCE  ROW LEVEL SECURITY');
        $policy = self::POLICY;
        $this->addSql(<<<SQL
            CREATE POLICY tenant_isolation ON password_change_attempt
                USING      ($policy)
                WITH CHECK ($policy)
            SQL);
        // Every tenant-scoped row names a tenant that exists (ARCHITECTURE O-8).
        $this->addSql('ALTER TABLE password_change_attempt ADD CONSTRAINT password_change_attempt_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenant (id)');
        // D-12: a UUIDv7 is also type uuid and is time-ordered.
        $this->addSql('ALTER TABLE password_change_attempt ADD CONSTRAINT password_change_attempt_id_is_uuid_v4 CHECK ('.self::UUID_V4.')');

        // REVOKE first, then GRANT: the footprint is independent of whatever default privileges stand.
        $this->addSql('REVOKE ALL ON password_change_attempt FROM erp_app, erp_ai, erp_auth, erp_authlog, erp_ratelimit, erp_worker');
        $this->addSql('GRANT SELECT ON password_change_attempt TO erp_app');
        $this->addSql('GRANT INSERT (id, tenant_id, user_id, window_started_at, attempt_count, last_admitted_at) ON password_change_attempt TO erp_app');
        $this->addSql('GRANT UPDATE (window_started_at, attempt_count, last_admitted_at) ON password_change_attempt TO erp_app');
    }

    public function down(Schema $schema): void
    {
        $this->addSql('DROP TABLE password_change_attempt');
    }
}
