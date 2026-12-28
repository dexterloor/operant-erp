<?php

declare(strict_types=1);

namespace App\Modules\UserManagement\Infrastructure;

use App\Platform\Tenancy\TenantContext;
use Doctrine\DBAL\Connection;
use Symfony\Component\Uid\Uuid;

/**
 * **BK-16 / API-O-25: how often a person's current password was tried in Change password.** One `password_change_attempt` row
 * a person, on `erp_app`.
 *
 * A try is counted before its password is checked, so tries in flight together can't all be let through. The fifth in a window
 * is the last one let in; when it is wrong, `ChangePassword` ends every session of the person and the count starts again.
 *
 * The window and the 60 seconds are judged by the database's clock. The session floor is on PHP's, in whole seconds, because
 * a token's `iat` is. The two are never compared.
 */
final readonly class PasswordChangeAttempts
{
    /** `SECURITY_MODEL.md` §5.1: four wrong tries are a person's own; the fifth ends the sessions. */
    public const MAXIMUM = 5;

    /** E-22's fifteen minutes. */
    public const WINDOW_SECONDS = 900;

    /**
     * When the fifth try dies before it is judged, nothing ended the sessions and every later try would be refused, the right
     * password included. One more is let in after this long, which should be more than a request takes;
     * a slower one lets a second in beside it.
     */
    public const READMIT_SECONDS = 60;

    public function __construct(private TenantContext $tenants, private Connection $app)
    {
    }

    /**
     * Counts this try, then asks the gate's question again: a session ended while this request was on its way can't try a
     * password. The count comes first, so a try that waited for the one that ended the sessions sees that it did.
     *
     * @return int|null this try's number in the window — over `MAXIMUM`, not to be checked — or null when the caller is no longer signed in
     */
    public function reserve(string $tenantId, string $userId, ?int $tokenIssuedAt): ?int
    {
        $window = (int) self::WINDOW_SECONDS;
        $readmit = (int) self::READMIT_SECONDS;
        $maximum = (int) self::MAXIMUM;
        $count = <<<SQL
            CASE WHEN a.window_started_at <= now() - interval '$window seconds' THEN 1
                 WHEN a.attempt_count >= $maximum AND a.last_admitted_at <= now() - interval '$readmit seconds' THEN $maximum
                 ELSE a.attempt_count + 1 END
            SQL;

        $number = $this->tenants->run($tenantId, function () use ($tenantId, $userId, $tokenIssuedAt, $window, $maximum, $count): ?int {
            $number = (int) $this->app->fetchOne(<<<SQL
                INSERT INTO password_change_attempt AS a (id, tenant_id, user_id, window_started_at, attempt_count, last_admitted_at)
                VALUES (?::uuid, ?::uuid, ?::uuid, now(), 1, now())
                ON CONFLICT (tenant_id, user_id) DO UPDATE SET
                    window_started_at = CASE WHEN a.window_started_at <= now() - interval '$window seconds' THEN now() ELSE a.window_started_at END,
                    attempt_count     = $count,
                    last_admitted_at  = CASE WHEN ($count) <= $maximum THEN now() ELSE a.last_admitted_at END
                RETURNING attempt_count
                SQL, [Uuid::v4()->toRfc4122(), $tenantId, $userId]);

            $live = $this->app->fetchOne(<<<'SQL'
                SELECT 1 FROM app_user
                 WHERE id = ?::uuid AND deleted_at IS NULL AND is_active
                   AND (sessions_valid_after IS NULL OR ?::numeric IS NULL OR ?::numeric > extract(epoch FROM sessions_valid_after))
                SQL, [$userId, $tokenIssuedAt, $tokenIssuedAt]);

            if (false === $live) {
                // Refused before the check, so it isn't a try: the person's next session must not pay for it.
                $this->app->executeStatement('UPDATE password_change_attempt SET attempt_count = attempt_count - 1 WHERE user_id = ?::uuid', [$userId]);

                return null;
            }

            return $number;
        });
        \assert(null === $number || \is_int($number));

        return $number;
    }

    /** The current password was right, or a reset link replaced it: the count starts again. Joins an open transaction. */
    public function forget(string $tenantId, string $userId): void
    {
        $this->tenants->run($tenantId, fn (): int|string => $this->app->executeStatement(
            'UPDATE password_change_attempt SET attempt_count = 0 WHERE user_id = ?::uuid',
            [$userId],
        ));
    }

    /**
     * Refuses every token the person holds, and starts the count again. An unused reset link sent before now ends too, as it
     * does with every new session floor.
     *
     * Straight to the `UPDATE`: a `FOR UPDATE` first would make a first try, whose insert takes a key lock on the same
     * `app_user` row, wait for this transaction. Person first, counter second.
     */
    public function endSessions(string $tenantId, string $userId, \DateTimeImmutable $floor): void
    {
        if (0 === $this->app->getTransactionNestingLevel()) {
            throw new \LogicException('The sessions are ended in the transaction that records it.');
        }
        $stamp = $floor->format('Y-m-d H:i:sP');
        $this->app->executeStatement(<<<'SQL'
            UPDATE app_user SET sessions_valid_after = GREATEST(sessions_valid_after, ?::timestamptz), updated_at = ?::timestamptz
             WHERE id = ?::uuid
            SQL, [$stamp, $stamp, $userId]);
        $this->forget($tenantId, $userId);
    }
}
