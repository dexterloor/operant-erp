<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * **The supplier name, normalised, as a stored column with its index** — `customer.name_normalised`'s twin
 * (`Version20261125000100`, which records why an index on the expression alone is never used under row security).
 * `SupplierWriter::NAME_SHARED` compares a new name with every other supplier's, live or archived, on this column.
 *
 * The characters trimmed are written with `chr()`: space, tab, line feed, carriage return, vertical tab — the same as
 * `SharedNameSwitch::NAME_TRIM_CHARACTERS`, held equal by `SupplierSharedNameTest`. The index is not unique, so suppliers
 * that already differ only in capitals stay and nothing is refused here; it is not partial, because archived suppliers
 * count. Adding the column rewrites the table once under a full lock. No grant changes: SELECT on the table covers the
 * column, and nothing may write a generated one (`GrantFootprintTest`).
 *
 * After any change to the server's case mapping the stored values must be computed again, as for `customer`
 * (`docs/RESIDUAL_GAPS.md`, name order and the cluster's collation).
 */
final class Version20261230000100 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'supplier.name_normalised (generated) and supplier_tenant_name_normalised';
    }

    public function up(Schema $schema): void
    {
        $this->addSql("ALTER TABLE supplier ADD COLUMN name_normalised text GENERATED ALWAYS AS (lower(btrim(name, ' ' || chr(9) || chr(10) || chr(13) || chr(11)))) STORED");
        $this->addSql('CREATE INDEX supplier_tenant_name_normalised ON supplier (tenant_id, name_normalised)');
    }

    public function down(Schema $schema): void
    {
        $this->addSql('DROP INDEX supplier_tenant_name_normalised');
        $this->addSql('ALTER TABLE supplier DROP COLUMN name_normalised');
    }
}
