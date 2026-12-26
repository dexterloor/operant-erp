<?php

declare(strict_types=1);

namespace App\Modules\AuditLog\Application\Contract;

/** A question over a limit. Nothing was stored, and nothing was sent to the provider. */
final class AiQuestionRefused extends \DomainException
{
    /** @param \DateTimeImmutable $resetsAt when the same question could be accepted, at the latest for `OneAtATime` */
    public function __construct(
        public readonly AiQuestionLimit $limit,
        public readonly \DateTimeImmutable $resetsAt,
    ) {
        parent::__construct(\sprintf('A question was refused by the %s limit.', $limit->name));
    }
}
