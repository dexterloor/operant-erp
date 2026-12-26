<?php

declare(strict_types=1);

namespace App\Modules\AuditLog\Infrastructure\Console;

use App\Modules\AuditLog\Infrastructure\AiQuestionWriter;
use App\Platform\Tenancy\TenantContext;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Output\OutputInterface;

/**
 * **`app:ai:clear-questions`: removes the text of questions typed more than 30 days ago**, and the names typed in them
 * (`docs/session13/ai-assistant-design.md` §7).
 *
 * Runs as `erp_app`, one transaction for each workspace, closed workspaces included. One that fails is named and passed over, the
 * others are still cleared, and the run then ends with an error. A lost connection ends the run at once, with the connection's
 * own error; the next run starts again. Safe to run at any time and as often as you like. `make serve` runs it before it starts.
 * **Nothing else schedules it**: a hosted deployment must (`RESIDUAL_GAPS.md` G-5). It prints counts, and the id of a workspace
 * that failed: never what the database said, which can quote a row.
 */
#[AsCommand(name: 'app:ai:clear-questions', description: 'Remove the text of Ask questions that are more than 30 days old.')]
final class ClearAiQuestionsCommand extends Command
{
    private const SAVEPOINT = 'clear_workspace';

    public function __construct(private readonly EntityManagerInterface $em, private readonly AiQuestionWriter $questions, private readonly TenantContext $tenants)
    {
        parent::__construct();
    }

    protected function execute(InputInterface $input, OutputInterface $output): int
    {
        /** @var list<string> $tenantIds */
        $tenantIds = $this->em->getConnection()->fetchFirstColumn('SELECT id FROM tenant ORDER BY id');
        $cleared = 0;
        $failed = 0;
        foreach ($tenantIds as $tenantId) {
            $outcome = $this->clearOne($tenantId);
            if (\is_int($outcome)) {
                $cleared += $outcome;
            } else {
                ++$failed;
                $output->writeln(\sprintf('Workspace %s was not cleared (%s).', $tenantId, $outcome::class));
            }
        }
        $output->writeln(\sprintf('Questions cleared: %d. Workspaces checked: %d. Workspaces that failed: %d.', $cleared, \count($tenantIds), $failed));

        return 0 === $failed ? Command::SUCCESS : Command::FAILURE;
    }

    /**
     * The failure is undone to a savepoint and RETURNED, as `BulkArchival` does for one record: thrown out of the transaction it
     * would close the entity manager, and every later workspace would fail with it.
     */
    private function clearOne(string $tenantId): int|\Throwable
    {
        return $this->tenants->run($tenantId, function (EntityManagerInterface $em) use ($tenantId): int|\Throwable {
            $connection = $em->getConnection();
            $connection->createSavepoint(self::SAVEPOINT);
            try {
                return $this->questions->clearOldText($tenantId);
            } catch (\Throwable $e) {
                $connection->rollbackSavepoint(self::SAVEPOINT);

                return $e;
            }
        });
    }
}
