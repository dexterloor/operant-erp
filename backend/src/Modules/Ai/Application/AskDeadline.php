<?php

declare(strict_types=1);

namespace App\Modules\Ai\Application;

use Psr\Clock\ClockInterface;

/**
 * **No statement of a lookup starts later than 19 seconds after the question began.** One statement takes 3 seconds at most and
 * recording the answer waits 3 for a lock, so an answer is ready inside the 30 seconds the web app waits.
 *
 * Not started means no limit: a lookup run on its own, as its tests do.
 */
final class AskDeadline
{
    public const SECONDS = 19;

    private ?\DateTimeImmutable $start = null;

    public function __construct(private readonly ClockInterface $clock)
    {
    }

    public function start(): void
    {
        $this->start = $this->clock->now();
    }

    /** @throws AskOutOfTime */
    public function check(): void
    {
        if (null !== $this->start && $this->clock->now() > $this->start->modify('+'.self::SECONDS.' seconds')) {
            throw new AskOutOfTime();
        }
    }

    /** When the provider's day ends, which is also ours: the first 00:00 UTC after the question began, however late the reply came. */
    public function endOfDay(): \DateTimeImmutable
    {
        return ($this->start ?? $this->clock->now())->setTimezone(new \DateTimeZone('UTC'))->modify('tomorrow');
    }
}
