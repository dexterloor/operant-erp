<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * **A purchase order counts its own changes** (BK-40; `docs/session13/bk40-design.md` Revision 1 F-1). An approver sends
 * back the number they read, and the approval is refused when the order has moved since.
 *
 * Two triggers move `purchase_order.version`, so no writer can forget to:
 *
 *   - any change to the order, or to one of its lines, moves it — the whole row is compared, so a column added later counts
 *     by default. `updated_at` alone does not move it. A value a statement sets itself is overridden.
 *   - one request may move it by more than one (a line and then the total), so compare it for equality only.
 *   - `UPDATE … RETURNING version` can be lower than the final value, because the line trigger runs after it. Read the
 *     version with a later SELECT.
 *   - **a write to `purchase_order_line` also locks its order.** Take the order's lock first (`PurchaseOrderRowLock`) or
 *     risk a deadlock (`40P01`).
 *
 * Both functions run as the writer (`SchemaGuardTest::theSchemaContainsNoSecurityDefinerObjects`). No table grant is
 * needed: `erp_app` already holds table-level SELECT, INSERT and UPDATE on both tables. Existing rows start at 1; a constant
 * default rewrites nothing. `down()` then `up()` starts every order at 1 again.
 */
final class Version20261223000100 extends AbstractMigration
{
    private const ORDER_TRIGGER = 'purchase_order_version_moves';

    private const LINE_TRIGGER = 'purchase_order_line_moves_order_version';

    public function getDescription(): string
    {
        return 'BK-40: purchase_order.version, moved by triggers on the order and its lines';
    }

    public function up(Schema $schema): void
    {
        $this->addSql('ALTER TABLE purchase_order ADD COLUMN version integer NOT NULL DEFAULT 1');

        $this->addSql(<<<'SQL'
            CREATE FUNCTION purchase_order_version_moves() RETURNS trigger
            LANGUAGE plpgsql AS $$
            DECLARE
                probe purchase_order%ROWTYPE;
            BEGIN
                probe := NEW;
                probe.updated_at := OLD.updated_at;
                IF probe IS DISTINCT FROM OLD THEN
                    NEW.version := OLD.version + 1;
                END IF;
                RETURN NEW;
            END;
            $$
            SQL);

        $this->addSql(<<<'SQL'
            CREATE FUNCTION purchase_order_line_moves_order_version() RETURNS trigger
            LANGUAGE plpgsql AS $$
            DECLARE
                probe purchase_order_line%ROWTYPE;
            BEGIN
                IF TG_OP = 'UPDATE' THEN
                    probe := NEW;
                    probe.updated_at := OLD.updated_at;
                    IF probe IS NOT DISTINCT FROM OLD THEN
                        RETURN NULL;
                    END IF;
                END IF;

                IF TG_OP IN ('UPDATE', 'DELETE') THEN
                    UPDATE purchase_order SET version = version + 1
                     WHERE tenant_id = OLD.tenant_id AND id = OLD.purchase_order_id;
                END IF;
                IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND NEW.purchase_order_id IS DISTINCT FROM OLD.purchase_order_id) THEN
                    UPDATE purchase_order SET version = version + 1
                     WHERE tenant_id = NEW.tenant_id AND id = NEW.purchase_order_id;
                END IF;
                RETURN NULL;
            END;
            $$
            SQL);

        // A new function is executable by PUBLIC until revoked (`GrantFootprintTest`).
        foreach ([self::ORDER_TRIGGER, self::LINE_TRIGGER] as $function) {
            $this->addSql(sprintf('REVOKE ALL ON FUNCTION %s() FROM PUBLIC', $function));
            $this->addSql(sprintf('GRANT EXECUTE ON FUNCTION %s() TO erp_app', $function));
        }

        $this->addSql(<<<'SQL'
            CREATE TRIGGER purchase_order_version_moves
                BEFORE UPDATE ON purchase_order
                FOR EACH ROW EXECUTE FUNCTION purchase_order_version_moves()
            SQL);
        $this->addSql(<<<'SQL'
            CREATE TRIGGER purchase_order_line_moves_order_version
                AFTER INSERT OR UPDATE OR DELETE ON purchase_order_line
                FOR EACH ROW EXECUTE FUNCTION purchase_order_line_moves_order_version()
            SQL);
    }

    public function down(Schema $schema): void
    {
        $this->addSql(sprintf('DROP TRIGGER %s ON purchase_order_line', self::LINE_TRIGGER));
        $this->addSql(sprintf('DROP TRIGGER %s ON purchase_order', self::ORDER_TRIGGER));
        $this->addSql(sprintf('DROP FUNCTION %s()', self::LINE_TRIGGER));
        $this->addSql(sprintf('DROP FUNCTION %s()', self::ORDER_TRIGGER));
        $this->addSql('ALTER TABLE purchase_order DROP COLUMN version');
    }
}
