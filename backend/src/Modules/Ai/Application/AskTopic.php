<?php

declare(strict_types=1);

namespace App\Modules\Ai\Application;

/**
 * One topic of a question after checking: a lookup of ours with arguments that fit it, or the reason there is none.
 *
 * **It holds nothing the model made up.** The lookup comes from {@see AskTools}, a listed value is an enum case, and typed words
 * are in the person's question. What is recorded about a question is built from this, so a word the model invented can't reach
 * the audit trail (`AskRecordTest`).
 */
final readonly class AskTopic
{
    /**
     * @param array<string, \BackedEnum> $listed  by argument name
     * @param array<string, string>      $typed   by argument name
     * @param AskNotice|null             $problem why it can't be answered; null when it can be looked up
     * @param string|null                $about   the argument the problem is about, by our name for it
     */
    public function __construct(
        public ?AskToolDefinition $tool,
        public array $listed = [],
        public array $typed = [],
        public ?AskNotice $problem = null,
        public ?string $about = null,
    ) {
    }
}
