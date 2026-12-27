<?php

declare(strict_types=1);

namespace App\Modules\AuditLog\Application\Contract;

/** Ask isn't switched on for the person's workspace. Nothing was stored, and nothing was sent to the provider. */
final class AiWorkspaceNotIncluded extends \DomainException
{
    public function __construct()
    {
        parent::__construct('Ask isn\'t switched on for this workspace.');
    }
}
