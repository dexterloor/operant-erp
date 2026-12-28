<?php

declare(strict_types=1);

namespace App\Tests\Auth;

use App\Modules\UserManagement\Infrastructure\LockoutStore;
use App\Platform\Tenancy\Entity\Tenant;
use App\SharedKernel\ValueObject\AuditEvent;
use App\Tests\Support\ServedApi;
use Doctrine\DBAL\Connection;
use PHPUnit\Framework\Attributes\Test;

/**
 * G-120: passwords tried at the same moment are bounded like passwords tried one after another.
 *
 * Mutation: drop the `WHERE` from `reserve()`'s upsert → all 24 parallel sign-ins are answered as a wrong password. Moving
 * `reserve()` after the password check stays green: a try over the ten still learns nothing.
 */
final class SignInRaceTest extends AuthTestCase
{
    /** E-22's figure, not read from the code under test. */
    private const TRIES = 10;

    /** Two connections, and no result reported for any try: what a burst looks like from the counter's side. */
    #[Test]
    public function onlyTenTriesAreAdmittedBeforeAnyResult(): void
    {
        $second = $this->unpooled($this->rateLimit());
        $backend = static fn (Connection $c): mixed => $c->fetchOne('SELECT pg_backend_pid()');
        self::assertNotSame($backend($this->rateLimit()), $backend($second));
        $stores = [new LockoutStore($this->rateLimit()), new LockoutStore($second)];

        $admitted = [];
        for ($try = 0; $try < self::TRIES + 2; ++$try) {
            $admitted[] = $stores[$try % 2]->reserve('auth-burst', str_repeat("\1", 32));
        }
        $second->close();

        self::assertSame([...array_fill(0, self::TRIES, true), false, false], $admitted);
    }

    #[Test]
    public function signInsInFlightTogetherTestAtMostTenPasswords(): void
    {
        $slug = self::SLUG_PREFIX.'race';
        $tenant = $this->seedTenant($slug, Tenant::STATUS_ACTIVE);
        $this->seedUser($tenant, 'alice@example.com', 'correct horse battery staple');

        $api = ServedApi::onTheTestDatabase(12);
        try {
            $answers = $api->together(array_map(
                static fn (int $n): string => $api->request('POST', '/api/v1/auth/token', body: ['workspace' => $slug, 'email' => 'alice@example.com', 'password' => 'guess number '.$n]),
                range(1, 24),
            ));
        } finally {
            $api->stop();
        }

        $statuses = array_count_values(array_column($answers, 'status'));
        ksort($statuses);
        foreach ($answers as $answer) {
            self::assertContains($answer['status'], [401, 429], substr($answer['body'], 0, 500));
        }
        self::assertSame([401 => self::TRIES, 429 => 24 - self::TRIES], $statuses);
        self::assertSame(['failure_count' => self::TRIES, 'locked' => true], $this->lockoutFor($slug, 'alice@example.com'));
        self::assertSame(array_fill(0, self::TRIES, AuditEvent::AUTH_LOGIN_FAILURE), array_column($this->trailRows($tenant), 'event_type'));
    }
}
