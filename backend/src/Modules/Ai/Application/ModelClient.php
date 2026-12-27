<?php

declare(strict_types=1);

namespace App\Modules\Ai\Application;

/** The outside service that chooses what to look up. It gets the question and our fixed text, and nothing of the workspace. */
interface ModelClient
{
    /** Whether questions can be sent: switched on, and with a usable key. **Never logs**, because pages ask this too. */
    public function isReady(): bool;

    /** One log line naming the setting that is wrong. Nothing when Ask is simply switched off. */
    public function logWhyNotReady(): void;

    /** The most one question can cost, in millionths of a dollar. */
    public function worstCaseMicrousd(): int;

    /**
     * One question, one call. It is never sent a second time.
     *
     * @throws ModelFailed
     */
    public function ask(string $question): ModelReply;
}
