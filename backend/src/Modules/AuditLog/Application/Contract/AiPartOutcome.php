<?php

declare(strict_types=1);

namespace App\Modules\AuditLog\Application\Contract;

/** What became of one topic of a question. */
enum AiPartOutcome: string
{
    case Answered = 'answered';
    case NothingFound = 'nothing_found';
    case NotAllowed = 'not_allowed';
    case NotCovered = 'not_covered';
    case Unclear = 'unclear';
}
