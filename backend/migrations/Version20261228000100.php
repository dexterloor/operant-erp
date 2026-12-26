<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * **Where Ask keeps its questions and its spending** (`docs/session13/ai-assistant-design.md` §6, §7).
 *
 * **`ai_question`**, one row for each question that passed the limits, in its workspace. `started` until it is `finished`, or
 * `failed` when the provider let it down. `reserved_on` is the UTC day it is counted and paid in, whatever day it ends.
 * `question` is nullable because it is cleared after 30 days; `parts` holds what became of each topic, with the words the
 * person typed under `typed`, cleared with it.
 *
 * **`ai_budget_day`**, one row for each UTC day, with no workspace: the free allowance is the installation's. It is on the list
 * of tables without row security beside the sign-in counters (`SchemaManifest`).
 *
 * **Grants (ADR-002 A4), exactly what `AiQuestionWriter` issues.** `erp_app`: SELECT on both; on `ai_question` a column INSERT
 * and a column UPDATE; on `ai_budget_day` INSERT and an UPDATE of the sum. **`erp_ai`: nothing on either**, by an explicit
 * REVOKE, because the default privileges would give it SELECT on the first. No DELETE for anyone.
 */
final class Version20261228000100 extends AbstractMigration
{
    private const POLICY = "tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid";

    private const UUID_V4 = "substring(id::text, 15, 1) = '4' AND substring(id::text, 20, 1) IN ('8', '9', 'a', 'b')";

    public function getDescription(): string
    {
        return 'Ask: ai_question (row security, column grants to erp_app, nothing to erp_ai) and ai_budget_day (no workspace).';
    }

    public function up(Schema $schema): void
    {
        $this->addSql(<<<'SQL'
            CREATE TABLE ai_question (
                id                    uuid         NOT NULL,
                tenant_id             uuid         NOT NULL,
                user_id               uuid         NOT NULL,
                asked_at              timestamptz  NOT NULL DEFAULT now(),
                status                text         NOT NULL DEFAULT 'started',
                reserved_on           date         NOT NULL,
                reserved_microusd     bigint       NOT NULL,
                question              text,
                previous_question_id  uuid,
                parts                 jsonb,
                model                 text,
                tokens_in             integer,
                tokens_out            integer,
                cost_microusd         bigint,
                finished_at           timestamptz,
                CONSTRAINT ai_question_pkey                PRIMARY KEY (id),
                CONSTRAINT ai_question_tenant_id_id_key    UNIQUE (tenant_id, id),
                CONSTRAINT ai_question_user_fk             FOREIGN KEY (tenant_id, user_id)              REFERENCES app_user    (tenant_id, id),
                CONSTRAINT ai_question_previous_fk         FOREIGN KEY (tenant_id, previous_question_id) REFERENCES ai_question (tenant_id, id),
                CONSTRAINT ai_question_status_values       CHECK (status IN ('started', 'finished', 'failed')),
                CONSTRAINT ai_question_question_length     CHECK (char_length(question) BETWEEN 1 AND 300),
                CONSTRAINT ai_question_reserves_something  CHECK (reserved_microusd > 0),
                CONSTRAINT ai_question_not_negative        CHECK (tokens_in >= 0 AND tokens_out >= 0 AND cost_microusd >= 0),
                CONSTRAINT ai_question_ended_or_started    CHECK ((status = 'started') = (finished_at IS NULL) AND (status = 'started') = (cost_microusd IS NULL)),
                CONSTRAINT ai_question_parts_iff_finished  CHECK ((status = 'finished') = (parts IS NOT NULL)),
                CONSTRAINT ai_question_one_or_two_parts    CHECK (CASE WHEN jsonb_typeof(parts) = 'array' THEN jsonb_array_length(parts) BETWEEN 1 AND 2 ELSE parts IS NULL END)
            )
            SQL);
        // The day's counts for a person and a workspace: at most two days of one workspace's rows are read.
        $this->addSql('CREATE INDEX ai_question_tenant_day_idx ON ai_question (tenant_id, reserved_on)');
        // The questions that still hold text, oldest first: nearly all rows leave it once they are cleared.
        $this->addSql('CREATE INDEX ai_question_tenant_text_idx ON ai_question (tenant_id, asked_at) WHERE question IS NOT NULL');

        // ENABLE alone leaves the owner unfiltered (ADR-002 §C-2), and migrations run as the owner.
        $this->addSql('ALTER TABLE ai_question ENABLE ROW LEVEL SECURITY');
        $this->addSql('ALTER TABLE ai_question FORCE  ROW LEVEL SECURITY');
        $policy = self::POLICY;
        $this->addSql(<<<SQL
            CREATE POLICY tenant_isolation ON ai_question
                USING      ($policy)
                WITH CHECK ($policy)
            SQL);
        // Every tenant-scoped row names a tenant that exists (ARCHITECTURE O-8).
        $this->addSql('ALTER TABLE ai_question ADD CONSTRAINT ai_question_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenant (id)');
        // D-12: a UUIDv7 is also type uuid and is time-ordered.
        $this->addSql('ALTER TABLE ai_question ADD CONSTRAINT ai_question_id_is_uuid_v4 CHECK ('.self::UUID_V4.')');

        $this->addSql(<<<'SQL'
            CREATE TABLE ai_budget_day (
                day             date    NOT NULL,
                spent_microusd  bigint  NOT NULL,
                CONSTRAINT ai_budget_day_pkey                PRIMARY KEY (day),
                CONSTRAINT ai_budget_day_spent_not_negative  CHECK (spent_microusd >= 0)
            )
            SQL);

        // REVOKE first, then GRANT: the footprint is independent of whatever default privileges stand.
        $this->addSql('REVOKE ALL ON ai_question, ai_budget_day FROM erp_app, erp_ai, erp_auth, erp_authlog, erp_ratelimit, erp_worker');
        $this->addSql('GRANT SELECT ON ai_question TO erp_app');
        $this->addSql('GRANT INSERT (id, tenant_id, user_id, reserved_on, reserved_microusd, question, previous_question_id) ON ai_question TO erp_app');
        $this->addSql('GRANT UPDATE (question, status, parts, model, tokens_in, tokens_out, cost_microusd, finished_at) ON ai_question TO erp_app');
        $this->addSql('GRANT SELECT, INSERT ON ai_budget_day TO erp_app');
        $this->addSql('GRANT UPDATE (spent_microusd) ON ai_budget_day TO erp_app');
    }

    public function down(Schema $schema): void
    {
        $this->addSql('DROP TABLE ai_question');
        $this->addSql('DROP TABLE ai_budget_day');
    }
}
