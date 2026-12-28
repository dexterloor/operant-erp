<?php

declare(strict_types=1);

namespace App\Modules\UserManagement\Infrastructure;

use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;

/**
 * `SECURITY_MODEL.md` **E-8**, **E-9** and **E-22** — `auth_lockout`, on
 * `erp_ratelimit`.
 *
 * ---------------------------------------------------------------------------
 * The three rules this class is the only implementation of
 * ---------------------------------------------------------------------------
 * **E-8 — the counter is about a *pair*, not about a person.** Every try that
 * survives the `(ip_prefix)` budget is counted, *including the
 * unresolved-workspace and unresolved-email paths*. Counting only a resolved
 * failure would make ST-8b's published message *"sign-in with this workspace and
 * email is paused"* a user-existence oracle, which ST-7.1 marks as the one
 * absolutely confidential axis. Nothing in this class knows whether the pair
 * resolved, and that is the design rather than an omission.
 *
 * **E-9 — the upsert is gated by the IP budget before the row is written.**
 * Both primary-key columns are attacker-controlled, so 10,000 random pairs from
 * one source would otherwise be 10,000 rows. The gating lives in
 * `App\Modules\UserManagement\Application\SignIn`, which returns before reaching this class.
 *
 * **E-22 — ten failures, a fifteen-minute pause, and a reset on a success for
 * that same pair or on the expiry of a pause, and on nothing else.** In
 * particular *not* on any success at the prefix: an attacker holding one valid
 * credential in the workspace would otherwise clear a victim's counter at will.
 * The reset is therefore keyed on the pair, in `clear()`, and there is no
 * method here that takes a prefix at all.
 *
 * **A try is counted before its password is checked** (`reserve()`, G-120), by the
 * statement that finds the pause. When the pause was read first and the failure counted
 * later, tries in flight together all found the pair unpaused, and every one of their
 * passwords was tested. So at most ten are tested between two resets, however many
 * arrive at once. The price: a try that dies before it is answered stays counted.
 *
 * **E-12 — the daily login-failure trail counter lives on the same row and is
 * a different counter.** `suppression_count` / `suppression_day` count today's
 * (UTC) attempts on the branches that write `audit_log`, advance in
 * `countForTheTrail()`, and are reset by a new UTC day and by nothing else — not by
 * `clear()`, not by a pause expiry (ADR-006 Amendment 1, A1.3). `AuthTrailWriter`
 * applies the ceiling to the count this class returns.
 *
 * ---------------------------------------------------------------------------
 * Why each counter moves in one statement
 * ---------------------------------------------------------------------------
 * A read-modify-write would be a lost-update race between concurrent attempts on
 * the same pair, and would put the threshold decision in PHP where a second request
 * cannot see it. In an `ON CONFLICT DO UPDATE`, `auth_lockout.…` is the row *before*
 * the update, which is what makes the expiry reset work, and its `WHERE` is judged on
 * the newest row after any wait for its lock.
 *
 * `erp_ratelimit` holds `SELECT, INSERT, UPDATE` here and **no `DELETE`**:
 * retention is `DATA`'s purge under `API.md` **API-24**, and this class asks for
 * no grant it does not have.
 */
final readonly class LockoutStore
{
    /** E-22, §5.1.3: ten, trapped between a misconfigured client and a distributed spray. */
    public const THRESHOLD = 10;

    /** E-22 / ST-8b — the duration the product publishes on screen. */
    public const PAUSE_SECONDS = 900;

    public function __construct(private Connection $rateLimit)
    {
    }

    /**
     * `API.md` §7.1 step 3 — counts this try, unless the pair is paused.
     *
     * The caller must not act on `false` before the KDF has run: a paused request that returned early would be
     * measurably faster than a failed one, rebuilding the oracle E-8 exists to remove (ST-8b). One statement on **every**
     * path, whether or not the account exists. A paused try changes nothing, so asking again never extends a pause.
     *
     * Only the database's clock is asked.
     *
     * @return bool false while the pair is paused
     */
    public function reserve(string $slug, string $emailHash): bool
    {
        // Past the WHERE below, a `locked_until` that is set has expired.
        $count = 'CASE WHEN auth_lockout.locked_until IS NULL THEN auth_lockout.failure_count + 1 ELSE 1 END';

        // The threshold and the pause are class constants, not input. Cast, so that a later edit making them
        // configurable can't turn the interpolation into an injection point.
        $threshold = (int) self::THRESHOLD;
        $pause = (int) self::PAUSE_SECONDS;

        return false !== $this->rateLimit->fetchOne(<<<SQL
            INSERT INTO auth_lockout (slug_normalised, email_hash, failure_count, first_failure_at, last_failure_at, locked_until)
            VALUES (?, ?, 1, now(), now(), NULL)
            ON CONFLICT (slug_normalised, email_hash) DO UPDATE SET
                failure_count    = $count,
                first_failure_at = CASE WHEN auth_lockout.locked_until IS NULL THEN auth_lockout.first_failure_at ELSE now() END,
                last_failure_at  = now(),
                locked_until     = CASE WHEN ($count) >= $threshold THEN now() + interval '$pause seconds' ELSE NULL END
            WHERE auth_lockout.locked_until IS NULL OR auth_lockout.locked_until <= now()
            RETURNING failure_count
            SQL,
            [$slug, $emailHash],
            [ParameterType::STRING, ParameterType::BINARY],
        );
    }

    /**
     * `API.md` §7.1 step 7 — E-12's daily counter, on every failure.
     *
     * It advances by one when `$writesTheTrail` — the branch writes a trail row — and by zero on the two miss paths, which
     * have no principal to write a row for. The increment is a **bound value** on a statement whose text, parameter count
     * and connection are identical on every branch (ADR-006 A1.3; `PreAuthPrincipalTest`). It never touches
     * `failure_count`, `locked_until` or `last_failure_at`: the try was counted by `reserve()`.
     *
     * **The day is computed by the database, in UTC:** `(now() AT TIME ZONE 'UTC')::date`, never the session's
     * `CURRENT_DATE`. A row whose `suppression_day` is not today starts again from this attempt's increment.
     *
     * @return int today's (UTC) attempts on the branches that write the trail
     */
    public function countForTheTrail(string $slug, string $emailHash, bool $writesTheTrail): int
    {
        $today = "(now() AT TIME ZONE 'UTC')::date";

        $count = $this->rateLimit->fetchOne(<<<SQL
            UPDATE auth_lockout SET
                suppression_count = CASE WHEN suppression_day = $today THEN suppression_count + v.increment ELSE v.increment END,
                suppression_day   = $today
            FROM (VALUES (?::int)) AS v (increment)
            WHERE slug_normalised = ? AND email_hash = ?
            RETURNING suppression_count
            SQL,
            [$writesTheTrail ? 1 : 0, $slug, $emailHash],
            [ParameterType::INTEGER, ParameterType::STRING, ParameterType::BINARY],
        );

        if (!\is_int($count)) {
            throw new \LogicException('The auth_lockout row this try was counted on is gone.');
        }

        return $count;
    }

    /**
     * E-22's resets: a success for this pair, and (Mail-C2, D-M8) a redeemed password-reset link for this pair — proving
     * the mailbox is more than a password proves, and the password has just been set. Nothing else clears a pause.
     *
     * `UPDATE` and not `DELETE` — the principal holds no `DELETE` here, and the
     * row carries E-12's `suppression_count`, which a delete would re-arm
     * (API-24 (ii); ADR-006 A1.3 residual 3). **This statement must never name
     * `suppression_count` or `suppression_day`**: a success resets E-22's counter
     * and never E-12's (`LoginAuditCapTest::onlyTheDayBoundaryResetsTheSuppressionCounter`).
     */
    public function clear(string $slug, string $emailHash): void
    {
        $this->rateLimit->executeStatement(
            'UPDATE auth_lockout SET failure_count = 0, locked_until = NULL WHERE slug_normalised = ? AND email_hash = ?',
            [$slug, $emailHash],
            [ParameterType::STRING, ParameterType::BINARY],
        );
    }
}
