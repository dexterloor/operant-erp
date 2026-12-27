<?php

declare(strict_types=1);

namespace App\Modules\Ai\Application;

use App\Platform\Security\RequestIdentity;
use App\Platform\Tenancy\TenantContext;
use Doctrine\DBAL\Connection;

/**
 * **The one way Ask reads the workspace's data** (`ARCHITECTURE.md` C-3, AI-6; `docs/session13/ask-c4-sec.md` §6). It holds the
 * `erp_ai` login, which can read and can't write, never hands it out, and no other class of this module may name a connection or
 * the tenant context.
 *
 * Row-level security trusts a setting that any login can change. So what keeps one workspace out of another's data is this:
 *  - **the workspace is the signed-in person's**, taken from the request here. There is no parameter for it, so neither a lookup
 *    nor the model can choose one;
 *  - **only an {@see AskStatement} runs**: SQL fixed in code, with bound values;
 *  - each statement names the permissions it needs, and a person without them gets a failure, not rows. {@see AskAnswerer} has
 *    already refused such a topic politely; this catches a lookup that forgot.
 *
 * It uses `establishOn()`, never `run()`: `run()` works on `erp_app`.
 */
final readonly class AiReadConnection
{
    public const READ_ONLY = 'SET TRANSACTION READ ONLY';

    /** How long one statement may take before the database cancels it. Ends with the transaction, so it can't leak to the pool. */
    public const TIME_LIMIT = "SET LOCAL statement_timeout = '3s'";

    public function __construct(private Connection $ai, private TenantContext $tenants, private RequestIdentity $identity, private AskDeadline $deadline)
    {
    }

    /**
     * One statement in its own read-only transaction, in the person's workspace.
     *
     * @param array<string, string|null> $values by parameter name
     *
     * @return list<array<string, mixed>>
     *
     * @throws AskOutOfTime when the question began too long ago; no lookup is sent then
     */
    public function rows(AskStatement $statement, array $values = []): array
    {
        $this->deadline->check();
        $asker = $this->identity->authenticated();
        foreach ($statement->permissions() as $code) {
            if (!$asker->holds($code)) {
                throw new \LogicException(\sprintf('The statement %s was run for a person without %s.', $statement->name, $code));
            }
        }
        if ($this->ai->isTransactionActive()) {
            throw new \LogicException('A transaction is already open on the connection Ask reads on.');
        }

        try {
            $this->ai->beginTransaction();
        } catch (\Throwable $failed) {
            // The connection counts a transaction it never got, and would refuse every later read in this process.
            $this->ai->close();

            throw $failed;
        }
        try {
            // Again: getting the connection can mean waiting in line for it, and nothing limits that.
            $this->deadline->check();
            $this->ai->executeStatement(self::READ_ONLY);
            $this->ai->executeStatement(self::TIME_LIMIT);
            $this->tenants->establishOn($this->ai, $asker->tenantId);

            return $this->ai->fetchAllAssociative($statement->value, $values);
        } finally {
            // There is nothing to keep, and a rollback also ends the setting and the limit after a failed statement.
            $this->ai->rollBack();
        }
    }
}
