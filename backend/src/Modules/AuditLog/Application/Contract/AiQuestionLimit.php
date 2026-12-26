<?php

declare(strict_types=1);

namespace App\Modules\AuditLog\Application\Contract;

/** Which limit refused a question. The caller words it. */
enum AiQuestionLimit
{
    /** This person's questions for the UTC day. */
    case PersonDay;

    /** The workspace's questions for the UTC day. */
    case WorkspaceDay;

    /** This person already has a question waiting for its answer. */
    case OneAtATime;

    /** This person's questions in the last minute. */
    case PersonMinute;

    /** What the whole installation may spend in the UTC day. */
    case InstallationDay;
}
