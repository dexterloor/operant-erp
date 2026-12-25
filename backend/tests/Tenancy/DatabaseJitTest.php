<?php

declare(strict_types=1);

namespace App\Tests\Tenancy;

use App\Platform\Tenancy\DatabaseRoles;
use Doctrine\DBAL\Connection;
use PHPUnit\Framework\Attributes\Test;

/**
 * **This database runs without JIT, for every login** (BK-75, `Version20261226000100`): compiling slowed the reads it was meant
 * to speed up. The setting changes speed, never results, so no other test would notice it missing.
 *
 * *Mutations:* the migration's statement removed → red in both; set for one login instead of the database → red in both.
 */
final class DatabaseJitTest extends TenancyTestCase
{
    /** The service of each application login. */
    private const CONNECTIONS = [
        DatabaseRoles::APP => 'doctrine.dbal.app_connection',
        DatabaseRoles::AI => 'test.doctrine.dbal.ai_connection',
        DatabaseRoles::AUTH => 'doctrine.dbal.auth_connection',
        DatabaseRoles::AUTH_LOG => 'doctrine.dbal.authlog_connection',
        DatabaseRoles::RATE_LIMIT => 'test.doctrine.dbal.ratelimit_connection',
        DatabaseRoles::WORKER => 'test.doctrine.dbal.worker_connection',
    ];

    #[Test]
    public function theSettingIsTheDatabasesOwnAndNoLoginHasAnother(): void
    {
        $stored = $this->owner()->fetchAllAssociative(<<<'SQL'
            SELECT s.setrole::int AS login, c AS setting
              FROM pg_db_role_setting s CROSS JOIN LATERAL unnest(s.setconfig) c
             WHERE s.setdatabase IN (0, (SELECT oid FROM pg_database WHERE datname = current_database())) AND c LIKE 'jit=%'
            SQL);

        self::assertSame([['login' => 0, 'setting' => 'jit=off']], $stored,
            'The database must store jit = off, and no login its own value. A database restored from a plain dump lacks it: run Version20261226000100\'s statement again.');
    }

    /** `reset_val`, not the current value: it is what the connection started with, whatever a transaction has set since. */
    #[Test]
    public function everyApplicationLoginStartsWithoutJit(): void
    {
        self::assertSame(DatabaseRoles::APPLICATION_ROLES, array_keys(self::CONNECTIONS), 'An application login is missing here.');

        $seen = [];
        foreach (self::CONNECTIONS as $login => $service) {
            $connection = self::getContainer()->get($service);
            \assert($connection instanceof Connection);
            $seen[$login] = $connection->fetchNumeric("SELECT current_user, (SELECT reset_val FROM pg_settings WHERE name = 'jit')");
        }

        self::assertSame(array_map(static fn (string $login): array => [$login, 'off'], array_combine(array_keys(self::CONNECTIONS), array_keys(self::CONNECTIONS))), $seen,
            'A login starts with JIT on. After `make migrate` on a running stack, restart PgBouncer: it keeps older connections.');
    }
}
