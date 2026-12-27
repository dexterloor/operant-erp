<?php

declare(strict_types=1);

namespace App\Modules\Ai\Application;

use App\Modules\AuditLog\Application\Contract\AiQuestionLimit;
use App\Modules\AuditLog\Application\Contract\AiQuestionLog;
use App\Modules\AuditLog\Application\Contract\AiQuestionPart;
use App\Modules\AuditLog\Application\Contract\AiQuestionRefused;
use App\Modules\AuditLog\Application\Contract\AiQuestionResult;
use App\Modules\AuditLog\Application\Contract\AiWorkspaceNotIncluded;
use App\Platform\Http\Problem\ApiProblem;
use App\Platform\Http\Problem\TransactionContention;
use App\Platform\Security\RequestIdentity;
use Doctrine\DBAL\Exception as DatabaseFailure;
use Doctrine\DBAL\Exception\DriverException;
use Psr\Log\LoggerInterface;

/**
 * **One question from beginning to end**: reserve its worst cost, ask the model once what to look up, look it up as `erp_ai`, record
 * what happened, and only then word the answer.
 *
 * - No transaction is open while the model is asked.
 * - **An answer that couldn't be recorded isn't shown**, whatever the reason.
 * - A failure on our side or the provider's is stored as failed, so it isn't one of the person's questions for the day.
 */
final readonly class Ask
{
    public const NOT_INCLUDED = 'Ask isn\'t switched on for this workspace.';

    public const PERSON_DAY = 'You\'ve asked %d questions today, which is the most for one person. You can ask again at 00:00 UTC.';

    public const WORKSPACE_DAY = 'This workspace has asked %d questions today, which is the most for one day. You can ask again at 00:00 UTC.';

    public const ONE_AT_A_TIME = 'Your last question hasn\'t finished. Wait a minute, then ask again.';

    public const PERSON_MINUTE = 'You\'ve asked %d questions in the last minute. Wait a minute, then ask again.';

    public function __construct(
        private ModelClient $model,
        private AiQuestionLog $questions,
        private AskDeadline $deadline,
        private AskInterpreter $interpreter,
        private AskAnswerer $answerer,
        private AskWording $wording,
        private RequestIdentity $identity,
        private LoggerInterface $logger,
    ) {
    }

    /**
     * What the person can ask about here and now; empty for every reason there could be. It asks no model, writes nothing and
     * counts against no limit. The first two checks need no database.
     *
     * @return list<string> names of lookups
     */
    public function topics(): array
    {
        if (!$this->model->isReady()) {
            return [];
        }
        $open = $this->answerer->open();

        return [] !== $open && $this->questions->isIncluded($this->identity->authenticated()) ? $open : [];
    }

    /**
     * @param string      $question  1 to 300 characters of text; the caller has checked
     * @param string|null $ipAddress the request's address, for the audit trail
     *
     * @return non-empty-list<AskAnswerPart> one or two, in the order asked
     *
     * @throws ApiProblem
     */
    public function answer(string $question, ?string $ipAddress): array
    {
        $this->deadline->start();
        if (!$this->model->isReady()) {
            $this->model->logWhyNotReady();

            throw ApiProblem::aiUnavailable();
        }

        $id = $this->reserved($question);
        try {
            // Reserving can mean waiting in line for the database, and an answer that would come too late isn't worth paying for.
            $this->deadline->check();
            $reply = $this->model->ask($question);
        } catch (AskOutOfTime $late) {
            $this->logDatabase('Ask: no time was left to ask the model', $late);
            $this->finish($id, AiQuestionResult::providerFailed(0), $ipAddress);

            throw ApiProblem::aiUnavailable();
        } catch (ModelFailed $failed) {
            $this->finish($id, AiQuestionResult::providerFailed($failed->costMicrousd, $failed->model, $failed->tokensIn, $failed->tokensOut), $ipAddress);

            throw $failed->allowanceUsedUp ? ApiProblem::aiCapacityExhausted($this->deadline->endOfDay()) : ApiProblem::aiUnavailable();
        }

        try {
            // Around both topics: when a read fails, the other isn't tried and nothing is shown.
            $blocks = $this->answerer->answer($this->interpreter->understand($question, $reply->calls));
        } catch (DatabaseFailure|AskOutOfTime $failed) {
            $this->logDatabase('Ask: a lookup failed', $failed);
            // The model was paid for, and the person isn't charged a question for our fault.
            $this->finish($id, AiQuestionResult::providerFailed($reply->costMicrousd, $reply->model, $reply->tokensIn, $reply->tokensOut), $ipAddress);

            throw ApiProblem::aiUnavailable();
        }

        $parts = array_map(static fn (AskBlock $block): AiQuestionPart => $block->part, $blocks);
        $this->finish($id, AiQuestionResult::finished($reply->model, $reply->tokensIn, $reply->tokensOut, $reply->costMicrousd, ...$parts), $ipAddress);

        $asker = $this->identity->authenticated();
        $canAsk = $this->answerer->open();
        $holds = array_values(array_filter(AskWording::DEPENDS_ON, static fn (string $code): bool => $asker->holds($code)));

        return array_map(fn (AskBlock $block): AskAnswerPart => $this->wording->part($block, $canAsk, $holds, \count($blocks) > 1), $blocks);
    }

    /** @return string the question's id */
    private function reserved(string $question): string
    {
        try {
            return $this->questions->reserve($this->identity->authenticated(), $question, $this->model->worstCaseMicrousd());
        } catch (AiWorkspaceNotIncluded) {
            throw ApiProblem::businessRuleViolated('ask.workspace_not_included', self::NOT_INCLUDED);
        } catch (AiQuestionRefused $refused) {
            throw match ($refused->limit) {
                AiQuestionLimit::PersonDay => ApiProblem::questionLimit('ask.person_day', \sprintf(self::PERSON_DAY, AiQuestionLog::PER_PERSON_PER_DAY), $refused->resetsAt),
                AiQuestionLimit::WorkspaceDay => ApiProblem::questionLimit('ask.workspace_day', \sprintf(self::WORKSPACE_DAY, AiQuestionLog::PER_WORKSPACE_PER_DAY), $refused->resetsAt),
                AiQuestionLimit::OneAtATime => ApiProblem::questionLimit('ask.one_at_a_time', self::ONE_AT_A_TIME, $refused->resetsAt),
                AiQuestionLimit::PersonMinute => ApiProblem::questionLimit('ask.person_minute', \sprintf(self::PERSON_MINUTE, AiQuestionLog::PER_PERSON_PER_MINUTE), $refused->resetsAt),
                AiQuestionLimit::InstallationDay => ApiProblem::aiCapacityExhausted($refused->resetsAt),
            };
        } catch (DatabaseFailure $failed) {
            if ($failed instanceof DriverException && TransactionContention::is($failed)) {
                // Nothing was saved, which is what the platform's answer says.
                throw $failed;
            }

            throw $this->withoutItsWords('Ask: the question could not be stored', $failed);
        }
    }

    /**
     * Called once for each question, and never again when it fails. The platform answers a lost lock with "nothing was saved; try
     * again", which would be untrue here: the question is stored, and stays started.
     */
    private function finish(string $id, AiQuestionResult $result, ?string $ipAddress): void
    {
        try {
            $this->questions->finish($this->identity->authenticated(), $id, $result, $ipAddress);
        } catch (DatabaseFailure $failed) {
            if (!$failed instanceof DriverException || !TransactionContention::is($failed)) {
                throw $this->withoutItsWords('Ask: the answer could not be recorded', $failed);
            }
            $this->logDatabase('Ask: the answer could not be recorded', $failed);

            throw ApiProblem::aiUnavailable();
        }
    }

    /**
     * A fault of ours, still a 500. The server logs the message of what isn't caught, and the database's own can quote the row it
     * refused, with the question in it. So this one says nothing and leads to nothing.
     */
    private function withoutItsWords(string $what, DatabaseFailure $failed): \LogicException
    {
        $this->logDatabase($what, $failed);

        return new \LogicException('Ask could not write to the database.');
    }

    /**
     * The class and the state only: a database's message can quote a value. They are in the text because the server's log shows only
     * that, and at this level because it drops the ones below.
     */
    private function logDatabase(string $what, \Throwable $failed): void
    {
        $this->logger->error($what.' (exception {exception}, state {sqlstate})', [
            'kind' => 'database',
            'exception' => $failed::class,
            'sqlstate' => $failed instanceof DriverException ? $failed->getSQLState() : null,
        ]);
    }
}
