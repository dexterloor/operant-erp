<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * BK-69. `invoice.version`: a repeated payment or reversal can be refused if the invoice changed since it was read.
 *
 * The order's trigger of `Version20261223000100` and `...0200`, for one table and with no line half: a credit note, a return or an
 * adjustment decision writes nothing on the invoice and does not move it.
 *
 *   - any change to the invoice moves it; `updated_at` alone does not. A value a statement sets itself is overridden.
 *   - compare it for equality only: a first reversal moves it by two. `UPDATE ... RETURNING version` can be lower than the
 *     final value; read it with a later SELECT.
 *
 * No table grant is needed. `erp_app` can update five columns of `invoice` and `version` is not one of them: PostgreSQL checks
 * the columns a statement names, not those a trigger changes. So the application can move the number but never set it.
 * Existing rows start at 1. `down()` then `up()` starts every invoice at 1 again.
 */
final class Version20261223000300 extends AbstractMigration
{
    private const TRIGGER = 'invoice_version_moves';

    public function getDescription(): string
    {
        return 'BK-69: invoice.version, moved by a trigger on the invoice';
    }

    public function up(Schema $schema): void
    {
        $this->addSql('ALTER TABLE invoice ADD COLUMN version integer NOT NULL DEFAULT 1');

        $this->addSql(<<<'SQL'
            CREATE FUNCTION invoice_version_moves() RETURNS trigger
            LANGUAGE plpgsql AS $$
            DECLARE
                probe invoice%ROWTYPE;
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

        // A new function is executable by PUBLIC until revoked (`GrantFootprintTest`).
        $this->addSql(sprintf('REVOKE ALL ON FUNCTION %s() FROM PUBLIC', self::TRIGGER));
        $this->addSql(sprintf('GRANT EXECUTE ON FUNCTION %s() TO erp_app', self::TRIGGER));

        $this->addSql(<<<'SQL'
            CREATE TRIGGER invoice_version_moves
                BEFORE UPDATE ON invoice
                FOR EACH ROW EXECUTE FUNCTION invoice_version_moves()
            SQL);
    }

    public function down(Schema $schema): void
    {
        $this->addSql(sprintf('DROP TRIGGER %s ON invoice', self::TRIGGER));
        $this->addSql(sprintf('DROP FUNCTION %s()', self::TRIGGER));
        $this->addSql('ALTER TABLE invoice DROP COLUMN version');
    }
}
