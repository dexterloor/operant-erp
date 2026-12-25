<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * **BK-75: this database runs without JIT** (2026-12-26).
 *
 * Postgres compiles a statement when its estimated cost passes 100,000. Several of this application's reads pass it and then
 * finish in well under a second, so compiling only adds to the wait. Whole requests on mains power, 10,000 returns, with JIT
 * and without: refusing to delete a customer with 2,500 returns, 1.2 and 0.1 seconds, under that customer's lock; the returns
 * blocked by a payment when there are none, 3.3 and 0.3; a page of 200 returns of 3 lines, 0.6 and 0.3; a page of 50 unpaid
 * invoices, 0.17 and 0.10.
 *
 * **What this does.** `ALTER DATABASE <current database> SET jit = off`, which the schema owner may do because it owns the
 * database. It changes speed, never results or privileges, and any session or transaction can turn JIT on for itself. The
 * name comes from `current_database()` through `format('%I')`, as in `Version20260916000100`.
 *
 * **It reaches new connections only.** After `make migrate` on a running stack, restart PgBouncer: a server connection it
 * already holds keeps the old value until it is replaced.
 *
 * **A plain `pg_dump` leaves database settings out** (`--create` includes them), so a database restored from one can lack
 * this while the migration counts as run: slower, never wrong. The returns export switches JIT off for itself as well.
 */
final class Version20261226000100 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'BK-75: ALTER DATABASE <current database> SET jit = off: compiling slowed the reads it is meant to speed up';
    }

    public function up(Schema $schema): void
    {
        $this->addSql(<<<'SQL'
            DO $$
            BEGIN
                EXECUTE format('ALTER DATABASE %I SET jit = off', current_database());
            END
            $$
            SQL);
    }

    public function down(Schema $schema): void
    {
        $this->addSql(<<<'SQL'
            DO $$
            BEGIN
                EXECUTE format('ALTER DATABASE %I RESET jit', current_database());
            END
            $$
            SQL);
    }
}
