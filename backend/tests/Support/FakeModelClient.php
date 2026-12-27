<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Modules\Ai\Application\AskCall;
use App\Modules\Ai\Application\ModelClient;
use App\Modules\Ai\Application\ModelFailed;
use App\Modules\Ai\Application\ModelReply;

/** The model in every test: it asks for what the test says, and never leaves this machine. Switched off until a test uses it. */
final class FakeModelClient implements ModelClient
{
    public const MODEL = 'a-fake-model';

    public const COST = 40;

    public const WORST = 100;

    /** @var list<string> the questions it was asked */
    public array $asked = [];

    /** How often it was told to log why it isn't ready. */
    public int $explained = 0;

    public bool $ready = false;

    /** Runs while the "call" is being made. */
    public ?\Closure $meanwhile = null;

    /** @var list<AskCall> */
    private array $calls = [];

    private ?ModelFailed $failure = null;

    public function willCall(AskCall ...$calls): void
    {
        $this->ready = true;
        $this->failure = null;
        $this->calls = array_values($calls);
    }

    public function willFail(ModelFailed $failure): void
    {
        $this->ready = true;
        $this->failure = $failure;
    }

    public function isReady(): bool
    {
        return $this->ready;
    }

    public function logWhyNotReady(): void
    {
        ++$this->explained;
    }

    public function worstCaseMicrousd(): int
    {
        return self::WORST;
    }

    public function ask(string $question): ModelReply
    {
        $this->asked[] = $question;
        if (null !== $this->meanwhile) {
            ($this->meanwhile)();
        }

        return null === $this->failure ? new ModelReply($this->calls, self::MODEL, 200, 30, self::COST) : throw $this->failure;
    }
}
