<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * BK-66. `sales_order.version`: a confirmation can be refused if the order or a line changed since it was read.
 *
 * The same two triggers as `purchase_order` (`Version20261223000100`), under names of their own:
 *
 *   - any change to the order, or to one of its lines, moves it; `updated_at` alone does not. A value a statement sets itself
 *     is overridden.
 *   - compare it for equality only: one request may move it by more than one. `UPDATE ... RETURNING version` can be lower than
 *     the final value; read it with a later SELECT.
 *   - a second partial shipment leaves the order's status as it was, so only its line moves the number.
 *   - **a write to `sales_order_line` also locks its order.** Take the order's lock first (`SalesOrderRowLock`) or risk a
 *     deadlock (`40P01`).
 *
 * Both functions run as the writer. No table grant is needed: `erp_app` already holds table-level SELECT, INSERT and UPDATE on
 * both tables. Existing rows start at 1. `down()` then `up()` starts every order at 1 again.
 */
final class Version20261223000200 extends AbstractMigration
{
    private const ORDER_TRIGGER = 'sales_order_version_moves';

    private const LINE_TRIGGER = 'sales_order_line_moves_order_version';

    public function getDescription(): string
    {
        return 'BK-66: sales_order.version, moved by triggers on the order and its lines';
    }

    public function up(Schema $schema): void
    {
        $this->addSql('ALTER TABLE sales_order ADD COLUMN version integer NOT NULL DEFAULT 1');

        $this->addSql(<<<'SQL'
            CREATE FUNCTION sales_order_version_moves() RETURNS trigger
            LANGUAGE plpgsql AS $$
            DECLARE
                probe sales_order%ROWTYPE;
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
            CREATE FUNCTION sales_order_line_moves_order_version() RETURNS trigger
            LANGUAGE plpgsql AS $$
            DECLARE
                probe sales_order_line%ROWTYPE;
            BEGIN
                IF TG_OP = 'UPDATE' THEN
                    probe := NEW;
                    probe.updated_at := OLD.updated_at;
                    IF probe IS NOT DISTINCT FROM OLD THEN
                        RETURN NULL;
                    END IF;
                END IF;

                IF TG_OP IN ('UPDATE', 'DELETE') THEN
                    UPDATE sales_order SET version = version + 1
                     WHERE tenant_id = OLD.tenant_id AND id = OLD.sales_order_id;
                END IF;
                IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND NEW.sales_order_id IS DISTINCT FROM OLD.sales_order_id) THEN
                    UPDATE sales_order SET version = version + 1
                     WHERE tenant_id = NEW.tenant_id AND id = NEW.sales_order_id;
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
            CREATE TRIGGER sales_order_version_moves
                BEFORE UPDATE ON sales_order
                FOR EACH ROW EXECUTE FUNCTION sales_order_version_moves()
            SQL);
        $this->addSql(<<<'SQL'
            CREATE TRIGGER sales_order_line_moves_order_version
                AFTER INSERT OR UPDATE OR DELETE ON sales_order_line
                FOR EACH ROW EXECUTE FUNCTION sales_order_line_moves_order_version()
            SQL);
    }

    public function down(Schema $schema): void
    {
        $this->addSql(sprintf('DROP TRIGGER %s ON sales_order_line', self::LINE_TRIGGER));
        $this->addSql(sprintf('DROP TRIGGER %s ON sales_order', self::ORDER_TRIGGER));
        $this->addSql(sprintf('DROP FUNCTION %s()', self::LINE_TRIGGER));
        $this->addSql(sprintf('DROP FUNCTION %s()', self::ORDER_TRIGGER));
        $this->addSql('ALTER TABLE sales_order DROP COLUMN version');
    }
}
