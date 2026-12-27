<?php

declare(strict_types=1);

namespace App\Modules\AuditLog\Application\Contract;

use App\Platform\Security\Identity;

/**
 * **The one way Ask writes anything** (`docs/session13/ai-assistant-design.md` §1, §6, §7). The module that answers questions
 * reads as `erp_ai`, which can't write, and holds only this interface; `AiQuestionWriter` implements it on `erp_app`.
 *
 * The order is `reserve()`, then the call to the provider with no transaction open, then `finish()`. A question that is never
 * finished keeps its reservation, so a crash under-spends the day's allowance and never over-spends it.
 */
interface AiQuestionLog
{
    /** Characters, as PostgreSQL's `char_length` and `mb_strlen` count them. */
    public const QUESTION_MAX_LENGTH = 300;

    public const PER_PERSON_PER_DAY = 30;

    public const PER_PERSON_PER_MINUTE = 3;

    public const PER_WORKSPACE_PER_DAY = 60;

    /**
     * Whether Ask is switched on for the person's workspace. {@see self::reserve()} decides it again, by the same statement, and
     * is the one that counts: this is for showing or hiding the way in.
     */
    public function isIncluded(Identity $asker): bool;

    /**
     * Counts the question against every limit and stores it as started.
     *
     * @param int         $worstCaseMicrousd  what the question could cost at most, in millionths of a dollar
     * @param string|null $previousQuestionId the question this one follows; the caller has checked that it may be followed
     *
     * @return string the question's id, for `finish()`
     *
     * @throws AiWorkspaceNotIncluded Ask isn't switched on for the workspace; nothing was stored or reserved
     * @throws AiQuestionRefused      a limit is reached; nothing was stored or reserved
     */
    public function reserve(Identity $asker, string $question, int $worstCaseMicrousd, ?string $previousQuestionId = null): string;

    /**
     * Stores what happened, replaces the reservation with the real cost, and writes the audit row and a denial row for each
     * part that was refused: all of it or none. If this throws, the caller must not show the answer.
     *
     * @param string|null $ipAddress the request's address, for the audit and denial rows
     */
    public function finish(Identity $asker, string $questionId, AiQuestionResult $result, ?string $ipAddress): void;
}
