<?php

declare(strict_types=1);

namespace App\Modules\AuditLog\Application\Contract;

/** How a question ended: answered in one or two parts, or lost to a fault that wasn't the person's. */
final readonly class AiQuestionResult
{
    /** The most topics one question can have. */
    public const MAX_PARTS = 2;

    /**
     * @param list<AiQuestionPart> $parts        empty exactly when the question failed
     * @param int|null             $costMicrousd what was really spent: 0 when no request reached the provider or it answered with an
     *                                           error; for a call that timed out, the most that call could have cost, plus any
     *                                           earlier call's real cost. Null only if none of that is known: the whole
     *                                           reservation then stands.
     */
    private function __construct(
        public bool $failed,
        public array $parts,
        public ?string $model,
        public int $tokensIn,
        public int $tokensOut,
        public ?int $costMicrousd,
    ) {
        if ($tokensIn < 0 || $tokensOut < 0 || (null !== $costMicrousd && $costMicrousd < 0)) {
            throw new \InvalidArgumentException('Tokens and cost can\'t be negative.');
        }
    }

    /** Every ending the person caused, "I didn't understand that" included. */
    public static function finished(string $model, int $tokensIn, int $tokensOut, int $costMicrousd, AiQuestionPart ...$parts): self
    {
        if ([] === $parts || \count($parts) > self::MAX_PARTS) {
            throw new \InvalidArgumentException('A finished question has one or two parts.');
        }

        return new self(false, array_values($parts), $model, $tokensIn, $tokensOut, $costMicrousd);
    }

    /**
     * The provider failed or took too long. It isn't counted in the day's questions of the person or the workspace.
     * The cost comes first and has no default, because a failure that cost nothing must give its reservation back.
     *
     * @param int|null $costMicrousd as the constructor describes it
     */
    public static function providerFailed(?int $costMicrousd, ?string $model = null, int $tokensIn = 0, int $tokensOut = 0): self
    {
        return new self(true, [], $model, $tokensIn, $tokensOut, $costMicrousd);
    }
}
