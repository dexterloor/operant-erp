<?php

declare(strict_types=1);

namespace App\Tests\Auth;

use App\Modules\UserManagement\Application\ChangePassword;
use App\Modules\UserManagement\Domain\SealsIdentities;
use App\Modules\UserManagement\Infrastructure\AccessTokenIssuer;
use App\Modules\UserManagement\Infrastructure\PasswordChangeAttempts;
use App\Platform\Tenancy\Entity\Tenant;
use App\SharedKernel\ValueObject\AuditEvent;
use App\Tests\Support\ArmableKdf;
use App\Tests\Support\ServedApi;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Exception\DriverException;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Test;
use Symfony\Component\Clock\MockClock;
use Symfony\Component\Clock\Test\ClockSensitiveTrait;
use Symfony\Component\Uid\Uuid;

/**
 * **BK-16 / API-O-25: wrong current passwords in Change password are bounded.** The fifth in fifteen minutes ends every session of
 * the person, and a right one is never refused for the wrong ones before it.
 *
 * The clock is mocked 10 s behind, as in `PasswordChangeSessionTest`; the window is on the database's, so a test moves the row.
 */
final class PasswordGuessLimitTest extends AuthTestCase
{
    use ClockSensitiveTrait;

    private const SLUG = self::SLUG_PREFIX.'guess-limit';

    private const EMAIL = 'dana@example.test';

    private const OLD = 'the-password-dana-starts-with';

    private const NEW = 'a-new-passphrase-for-dana';

    /** `SECURITY_MODEL.md` §5.1's figure, not read from the code under test. */
    private const TRIES = 5;

    private string $tenant;

    private string $user;

    private ?Connection $freshOwner = null;

    private MockClock $clock;

    protected function setUp(): void
    {
        parent::setUp();
        $this->tenant = $this->seedTenant(self::SLUG, Tenant::STATUS_ACTIVE);
        $this->user = $this->seedUser($this->tenant, self::EMAIL, self::OLD);
        $this->hasher()->reset();
    }

    protected function tearDown(): void
    {
        $this->kdf()->disarm();
        $this->freshOwner?->close();
        parent::tearDown();
    }

    /**
     * Each of the five is answered as an ordinary wrong password and checked; the fifth ends every session, the calling one and
     * another, and one row records it. Mutations: `MAXIMUM` 6; no `endSessions()`; no audit row → red.
     */
    #[Test]
    public function theFifthWrongPasswordEndsEverySession(): void
    {
        [$token, $other] = $this->twoTokens();

        for ($try = 1; $try <= self::TRIES; ++$try) {
            self::assertSame(200, $this->me($token), 'The session ended before try '.$try.'.');
            $this->change($token, 'guess '.$try, self::NEW);
            self::assertSame(422, $this->httpStatus(), $this->responseContent());
            self::assertSame([ChangePassword::CURRENT_PASSWORD_INVALID], array_column((array) $this->json()['errors'], 'code'));
        }
        self::assertSame(self::TRIES, $this->hasher()->invocations());

        self::assertSame(401, $this->me($token), 'The guessing session survived.');
        self::assertSame(401, $this->me($other), 'Another session survived.');
        $this->change($token, 'guess 6', self::NEW);
        self::assertSame(401, $this->httpStatus());
        self::assertSame(self::TRIES, $this->hasher()->invocations(), 'A password was checked for a session that had ended.');

        $rows = $this->limitRows();
        self::assertCount(1, $rows);
        self::assertSame(['actor_user_id' => $this->user, 'actor_label' => 'Fixture User', 'subject_type' => null, 'subject_id' => null, 'ip_address' => '198.51.100.9', 'metadata' => '{}'], $rows[0]);
        self::assertSame(0, $this->attempts());

        // The person signs in again and is not held to the guesses.
        $this->clock->sleep(1);
        $this->signIn(self::SLUG, self::EMAIL, self::OLD);
        self::assertSame(200, $this->httpStatus(), $this->responseContent());
        $this->change((string) $this->json()['access_token'], self::OLD, self::NEW);
        self::assertSame(200, $this->httpStatus(), $this->responseContent());
    }

    /**
     * A right current password starts the count again whatever becomes of the change. Mutation: drop the `forget()` after the
     * check → the sessions end on a person's own mistakes → red.
     */
    #[Test]
    public function aRightPasswordStartsTheCountAgain(): void
    {
        [$token] = $this->twoTokens();
        $this->guess($token, self::TRIES - 1);
        self::assertSame(self::TRIES - 1, $this->attempts());

        $this->change($token, self::OLD, 'short');
        self::assertSame(422, $this->httpStatus());
        self::assertSame(0, $this->attempts());

        $this->guess($token, self::TRIES - 1);
        self::assertSame(200, $this->me($token));
        self::assertSame([], $this->limitRows());
    }

    /** The password is replaced while the new one is hashed: refused with the wrong-password sentence, but it was right. */
    #[Test]
    public function aRightPasswordReplacedMeanwhileLeavesNoCount(): void
    {
        [$token] = $this->twoTokens();
        $this->guess($token, 2);
        $other = $this->hasher()->hash('a-password-set-behind-the-change');
        $this->kdf()->arm(function () use ($other): void {
            self::assertSame(1, $this->asFreshOwner('UPDATE app_user SET password_hash = ? WHERE id = ?::uuid', [$other, $this->user]));
        });

        $this->change($token, self::OLD, self::NEW);

        self::assertSame(422, $this->httpStatus(), $this->responseContent());
        self::assertSame(0, $this->attempts());
    }

    /** Mutation: drop the expired arm → the fifth ends the sessions → red. */
    #[Test]
    public function theCountStartsAgainAfterFifteenMinutes(): void
    {
        [$token] = $this->twoTokens();
        $this->guess($token, self::TRIES - 1);
        $this->age(901);

        $this->guess($token, self::TRIES - 1);

        self::assertSame(self::TRIES - 1, $this->attempts());
        self::assertSame(200, $this->me($token));
    }

    /** Four a window, four in the next: the window runs from its first try, not its last. */
    #[Test]
    public function theWindowRunsFromItsFirstTry(): void
    {
        [$token] = $this->twoTokens();
        $this->guess($token, 1);
        $this->age(800);
        $this->guess($token, 2);
        $this->age(101);
        $this->guess($token, 1);

        self::assertSame(1, $this->attempts());
    }

    /**
     * The transaction that ends the sessions fails: nothing of it stands, and for a minute even the right password is refused
     * unchecked. Then one try is let in, however many were refused meanwhile. Mutations: drop the 60-second arm; move
     * `last_admitted_at` on a refused try → 429 → red.
     */
    #[Test]
    #[DataProvider('triesAfterAFailedCrossing')]
    public function aTryIsLetInAMinuteAfterEndingTheSessionsFailed(string $password, int $status, int $sessions): void
    {
        [$token] = $this->twoTokens();
        $this->guess($token, self::TRIES - 1);
        $this->whileTheAuditRowFails(function () use ($token): void {
            $this->change($token, 'guess 5', self::NEW);
            self::assertSame(500, $this->httpStatus());
        });
        self::assertSame(200, $this->me($token), 'The sessions ended without their row.');
        self::assertSame(self::TRIES, $this->attempts());
        $checked = $this->hasher()->invocations();

        $this->age(40);
        $this->change($token, self::OLD, self::NEW);
        self::assertSame(429, $this->httpStatus(), $this->responseContent());
        self::assertSame('urn:erp:problem:too-many-attempts', $this->json()['type']);
        self::assertSame($checked, $this->hasher()->invocations());

        $this->age(21);
        $this->change($token, $password, self::NEW);

        self::assertSame($status, $this->httpStatus(), $this->responseContent());
        self::assertCount($sessions, $this->limitRows());
        self::assertSame(401, $this->me($token));
        self::assertSame(0, $this->attempts());
    }

    /** @return iterable<string, array{string, int, int}> */
    public static function triesAfterAFailedCrossing(): iterable
    {
        yield 'the right password' => [self::OLD, 200, 0];
        yield 'a wrong one' => ['guess 6', 422, 1];
    }

    /**
     * Someone switched off, deleted or signed out after the gate let the request through is refused before the check. Driven on
     * the store: the gate would refuse the request itself. Mutations: drop any of the three conditions; keep the refused
     * try in the count → red.
     */
    #[Test]
    #[DataProvider('endings')]
    public function someoneNoLongerSignedInIsNotCheckedAt(string $set, ?int $issuedAt, bool $live): void
    {
        self::assertSame(1, $this->attemptsStore()->reserve($this->tenant, $this->user, 1_000));
        $this->executeAsOwnerForTenant($this->tenant, 'UPDATE app_user SET '.$set.' WHERE id = ?::uuid', [$this->user]);

        self::assertSame($live ? 2 : null, $this->attemptsStore()->reserve($this->tenant, $this->user, $issuedAt));
        self::assertSame($live ? 2 : 1, $this->attempts(), 'A try refused unchecked is held against the person.');
    }

    /** @return iterable<string, array{string, ?int, bool}> */
    public static function endings(): iterable
    {
        yield 'switched off' => ['is_active = false', 1_000, false];
        yield 'deleted' => ['deleted_at = now()', 1_000, false];
        yield 'signed out in the token\'s second' => ['sessions_valid_after = to_timestamp(1000)', 1_000, false];
        yield 'signed out before it' => ['sessions_valid_after = to_timestamp(999)', 1_000, true];
        yield 'no token second, switched off' => ['is_active = false', null, false];
        yield 'no token second, signed out' => ['sessions_valid_after = to_timestamp(1000)', null, true];
    }

    /**
     * Two connections: the sessions are being ended and not yet committed, and a first try arrives. Its insert needs a key lock
     * on the same person, which it takes at once. Mutation: `FOR UPDATE` before the update in `endSessions()` → it waits
     * → red.
     */
    #[Test]
    public function aFirstTryDoesNotWaitForTheSessionsToEnd(): void
    {
        $ending = $this->freshUnpooledClient();
        $ending->beginTransaction();
        try {
            $ending->executeStatement("SELECT set_config('app.tenant_id', ?, true)", [$this->tenant]);
            (new PasswordChangeAttempts($this->tenantContext(), $ending))->endSessions($this->tenant, $this->user, new \DateTimeImmutable('@1000'));

            self::assertSame(1, $this->tenantContext()->run($this->tenant, function (): ?int {
                $this->app()->executeStatement("SET LOCAL lock_timeout = '2s'");

                return $this->attemptsStore()->reserve($this->tenant, $this->user, 1_000);
            }));
        } finally {
            $ending->rollBack();
        }
    }

    /**
     * A try that waits at the counter for the sessions to end is told that they did, and its password isn't checked. Mutation: ask
     * whether the person is signed in before counting → 422 → red.
     */
    #[Test]
    public function aTryThatWaitedForTheSessionsToEndIsNotChecked(): void
    {
        $this->attemptsStore()->reserve($this->tenant, $this->user, null);
        $api = ServedApi::onTheTestDatabase(1);
        $ending = $this->freshUnpooledClient();
        try {
            $token = $this->tokenFrom($api);
            $ending->beginTransaction();
            $ending->executeStatement("SELECT set_config('app.tenant_id', ?, true)", [$this->tenant]);
            $ending->executeStatement('UPDATE app_user SET sessions_valid_after = to_timestamp(?) WHERE id = ?::uuid', [time() + 1, $this->user]);
            $ending->executeStatement('UPDATE password_change_attempt SET attempt_count = 0 WHERE user_id = ?::uuid', [$this->user]);

            $socket = $api->connect();
            fwrite($socket, $api->request('POST', '/api/v1/me/password', ['Authorization' => 'Bearer '.$token], ['current_password' => 'a wrong guess', 'new_password' => self::NEW]));
            $waiting = 0;
            for ($deadline = microtime(true) + 60; 0 === $waiting && microtime(true) < $deadline; usleep(100_000)) {
                $waiting = (int) $this->app()->fetchOne("SELECT count(*) FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE '%INTO password_change_attempt%'");
            }
            self::assertSame(1, $waiting, 'The try did not wait at the counter.');
            $ending->commit();

            self::assertSame(401, ServedApi::answer($socket)['status']);
            self::assertSame(0, $this->attempts(), 'The next session starts with a try already counted.');
        } finally {
            $ending->close();
            $api->stop();
        }
    }

    /** A clock that stepped back can't bring an ended session back. Mutation: write the floor without `GREATEST` → red. */
    #[Test]
    public function theFloorNeverGoesBack(): void
    {
        $this->executeAsOwnerForTenant($this->tenant, 'UPDATE app_user SET sessions_valid_after = to_timestamp(2000) WHERE id = ?::uuid', [$this->user]);

        $this->tenantContext()->run($this->tenant, function (): void {
            $this->attemptsStore()->endSessions($this->tenant, $this->user, new \DateTimeImmutable('@1000'));
        });

        self::assertSame('2000', (string) $this->fetchAsOwnerForTenant($this->tenant, 'SELECT extract(epoch FROM sessions_valid_after)::bigint AS f FROM app_user WHERE id = ?::uuid', [$this->user])[0]['f']);
    }

    /**
     * Sixteen wrong passwords at once on one session: at most five are checked and answered, one row, and the session is over.
     * Mutations: `MAXIMUM` 6; let a refused try through → more than five are answered 422 → red.
     */
    #[Test]
    public function guessesInFlightTogetherAreBounded(): void
    {
        $api = ServedApi::onTheTestDatabase(12);
        try {
            $token = $this->tokenFrom($api);
            $answers = $api->together(array_map(
                static fn (int $n): string => $api->request('POST', '/api/v1/me/password', ['Authorization' => 'Bearer '.$token], ['current_password' => 'guess '.$n, 'new_password' => self::NEW]),
                range(1, 16),
            ));
            $me = $api->together([$api->request('GET', '/api/v1/me', ['Authorization' => 'Bearer '.$token])]);
        } finally {
            $api->stop();
        }

        $statuses = array_count_values(array_column($answers, 'status'));
        self::assertSame(self::TRIES, $statuses[422] ?? 0, 'Passwords checked: '.json_encode($statuses));
        self::assertSame(16 - self::TRIES, ($statuses[429] ?? 0) + ($statuses[401] ?? 0), (string) json_encode($statuses));
        self::assertSame(401, $me[0]['status'], 'The session survived.');
        self::assertSame(0, $this->attempts(), 'The next session pays for the burst.');
        self::assertCount(1, $this->limitRows());
    }

    /** A redeemed reset link starts the count again and is never refused by it. Mutation: drop its `forget()` → red. */
    #[Test]
    public function aRedeemedLinkStartsTheCountAgain(): void
    {
        [$token] = $this->twoTokens();
        $this->guess($token, 1);
        $this->executeAsOwnerForTenant($this->tenant, 'UPDATE password_change_attempt SET attempt_count = 9');

        $this->send('POST', '/auth/password-resets/redemption', ['token' => $this->mint(), 'password' => 'a passphrase set from a link']);

        self::assertSame(200, $this->httpStatus(), $this->responseContent());
        self::assertSame(0, $this->attempts());
    }

    /** The fifth wrong try also ends an unused reset link sent before it, as every new session floor does. */
    #[Test]
    public function theFifthWrongPasswordEndsAnUnusedLink(): void
    {
        $link = $this->mint();
        [$token] = $this->twoTokens();
        $this->guess($token, self::TRIES);

        $this->send('POST', '/auth/password-resets/redemption', ['token' => $link, 'password' => 'a passphrase set from a link']);

        self::assertSame(401, $this->httpStatus(), $this->responseContent());
    }

    /** Row security and the grants, on the application's own login. */
    #[Test]
    public function anotherWorkspaceSeesNothingAndNobodyDeletes(): void
    {
        $this->attemptsStore()->reserve($this->tenant, $this->user, null);
        $other = $this->seedTenant(self::SLUG.'-other', Tenant::STATUS_ACTIVE);

        $count = fn (string $tenant): int => (int) $this->tenantContext()->run($tenant, fn (): mixed => $this->app()->fetchOne('SELECT count(*) FROM password_change_attempt'));
        self::assertSame(1, $count($this->tenant));
        self::assertSame(0, $count($other));

        $this->expectException(DriverException::class);
        $this->expectExceptionMessage('permission denied');
        $this->tenantContext()->run($this->tenant, fn (): mixed => $this->app()->executeStatement('DELETE FROM password_change_attempt'));
    }

    /** @return array{string, string} two sessions of the person, minted now; the clock then moves on */
    private function twoTokens(): array
    {
        $at = time() - 10;
        $clock = self::mockTime(new \DateTimeImmutable('@'.$at));
        \assert($clock instanceof MockClock);
        $this->clock = $clock;
        $tokens = [$this->tokenAt($at), $this->tokenAt($at)];
        $clock->sleep(1);

        return $tokens;
    }

    private function tokenAt(int $issuedAt): string
    {
        $issuer = self::getContainer()->get('test.auth.token_issuer');
        \assert($issuer instanceof AccessTokenIssuer);

        return $issuer->issue($this->tenant, $this->user, new \DateTimeImmutable('@'.$issuedAt))->jwt;
    }

    private function guess(string $token, int $times): void
    {
        for ($i = 0; $i < $times; ++$i) {
            $this->change($token, 'a wrong guess', self::NEW);
            self::assertSame(422, $this->httpStatus(), $this->responseContent());
        }
    }

    private function change(string $token, string $current, string $new): void
    {
        $this->client()->setServerParameter('REMOTE_ADDR', '198.51.100.9');
        $this->send('POST', '/me/password', ['current_password' => $current, 'new_password' => $new], ['Authorization' => 'Bearer '.$token]);
    }

    private function me(string $token): int
    {
        $this->send('GET', '/me', null, ['Authorization' => 'Bearer '.$token]);

        return $this->httpStatus();
    }

    private function tokenFrom(ServedApi $api): string
    {
        $answer = $api->together([$api->request('POST', '/api/v1/auth/token', body: ['workspace' => self::SLUG, 'email' => self::EMAIL, 'password' => self::OLD])])[0];
        self::assertSame(200, $answer['status'], $answer['body']);

        return (string) json_decode($answer['body'], true, flags: \JSON_THROW_ON_ERROR)['access_token'];
    }

    private function attempts(): int
    {
        return (int) $this->fetchAsOwnerForTenant($this->tenant, 'SELECT attempt_count FROM password_change_attempt WHERE user_id = ?::uuid', [$this->user])[0]['attempt_count'];
    }

    /** Moves the counter's two instants back, which is what waiting would do. */
    private function age(int $seconds): void
    {
        $this->executeAsOwnerForTenant($this->tenant, "UPDATE password_change_attempt SET window_started_at = window_started_at - make_interval(secs => ?::int), last_admitted_at = last_admitted_at - make_interval(secs => ?::int)", [$seconds, $seconds]);
    }

    /** @return list<array<string, mixed>> */
    private function limitRows(): array
    {
        return $this->fetchAsOwnerForTenant($this->tenant, 'SELECT actor_user_id, actor_label, subject_type, subject_id, host(ip_address) AS ip_address, metadata FROM audit_log WHERE event_type = ?', [AuditEvent::AUTH_PASSWORD_GUESS_LIMIT]);
    }

    /** @param callable(): void $during */
    private function whileTheAuditRowFails(callable $during): void
    {
        $owner = $this->owner();
        $drop = static function () use ($owner): void {
            $owner->executeStatement('DROP TRIGGER IF EXISTS guess_limit_audit_fails ON audit_log');
            $owner->executeStatement('DROP FUNCTION IF EXISTS guess_limit_audit_fails()');
        };
        $drop();
        $owner->executeStatement("CREATE FUNCTION guess_limit_audit_fails() RETURNS trigger LANGUAGE plpgsql AS \$\$ BEGIN RAISE EXCEPTION 'planted' USING ERRCODE = 'P0001'; END \$\$");
        $owner->executeStatement('REVOKE ALL ON FUNCTION guess_limit_audit_fails() FROM PUBLIC');
        $owner->executeStatement(\sprintf("CREATE TRIGGER guess_limit_audit_fails BEFORE INSERT ON audit_log FOR EACH ROW WHEN (NEW.event_type = '%s') EXECUTE FUNCTION guess_limit_audit_fails()", AuditEvent::AUTH_PASSWORD_GUESS_LIMIT));
        try {
            $during();
        } finally {
            $drop();
        }
    }

    private function attemptsStore(): PasswordChangeAttempts
    {
        return new PasswordChangeAttempts($this->tenantContext(), $this->app());
    }

    private function kdf(): ArmableKdf
    {
        $kdf = self::getContainer()->get(ArmableKdf::class);
        \assert($kdf instanceof ArmableKdf);

        return $kdf;
    }

    /** @param list<mixed> $params */
    private function asFreshOwner(string $sql, array $params): int
    {
        return $this->executeOnClientForTenant($this->freshOwner ??= $this->freshOwnerClient(), $this->tenant, $sql, $params);
    }

    /** A reset link minted now, and its mailed token. */
    private function mint(): string
    {
        $seal = self::getContainer()->get('test.auth.identity_seal');
        \assert($seal instanceof SealsIdentities);
        $this->executeAsOwnerForTenant($this->tenant, 'UPDATE app_user SET identity_mac = ? WHERE id = ?::uuid', [$seal->sealIdentity($this->tenant, $this->user, self::EMAIL), $this->user]);
        [$selector, $verifier] = [bin2hex(random_bytes(16)), bin2hex(random_bytes(32))];
        $created = time() - 10;
        $expires = $created + 1800;
        $this->executeAsOwnerForTenant($this->tenant, <<<'SQL'
            INSERT INTO password_reset_token (id, tenant_id, user_id, purpose, selector, verifier_mac, message_id, created_at, expires_at)
            VALUES (?::uuid, ?::uuid, ?::uuid, 'reset', ?, ?, ?::uuid, to_timestamp(?), to_timestamp(?))
            SQL, [Uuid::v4()->toRfc4122(), $this->tenant, $this->user, $selector, $seal->macVerifier($this->tenant, $this->user, 'reset', $selector, $expires, $verifier), Uuid::v4()->toRfc4122(), $created, $expires]);

        return rtrim(strtr(base64_encode(Uuid::fromString($this->tenant)->toBinary().hex2bin($selector).hex2bin($verifier)), '+/', '-_'), '=');
    }
}
