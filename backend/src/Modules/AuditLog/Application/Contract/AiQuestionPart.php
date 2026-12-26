<?php

declare(strict_types=1);

namespace App\Modules\AuditLog\Application\Contract;

/**
 * One topic of a question, as it is recorded.
 *
 * **Two kinds of filter, kept apart on purpose.** `$typedFilters` hold words the person typed (a supplier's name): they are
 * stored with the question, cleared with it, and reach the audit trail only as `true` (`SECURITY_MODEL.md` E-17).
 * `$listedFilters` hold a value from a fixed list (`due: late`) and are kept. A listed value, a tool and a filter's name must
 * look like a code, so most typed text passed as one is refused here rather than kept for good. **This catches most mistakes, not
 * all: one lower-case word passes.** The caller must pass only names and values from the tool registry, never what the model wrote.
 */
final readonly class AiQuestionPart
{
    public const TYPED_FILTER_MAX_LENGTH = 100;

    private const CODE = '/\A[a-z][a-z0-9_]{0,39}\z/';

    private const PERMISSION_CODE = '/\A[a-z_]+\.[a-z_]+\z/';

    /**
     * @param array<string, string> $listedFilters
     * @param array<string, string> $typedFilters
     * @param int|null              $rowCount         how many rows matched in all; null when nothing was read
     * @param bool                  $cutOff           whether fewer rows were shown than matched
     * @param string|null           $deniedPermission the code the person lacks, exactly when the outcome is `NotAllowed`
     */
    public function __construct(
        public AiPartOutcome $outcome,
        public ?string $tool = null,
        public array $listedFilters = [],
        public array $typedFilters = [],
        public ?int $rowCount = null,
        public bool $cutOff = false,
        public ?string $deniedPermission = null,
    ) {
        foreach ([...(null === $tool ? [] : [$tool]), ...array_keys($listedFilters), ...array_values($listedFilters), ...array_keys($typedFilters)] as $code) {
            if (!\is_string($code) || 1 !== preg_match(self::CODE, $code)) {
                throw new \InvalidArgumentException('A tool, a filter\'s name and a listed filter\'s value are codes, never typed text.');
            }
        }
        if ([] !== array_intersect_key($listedFilters, $typedFilters)) {
            throw new \InvalidArgumentException('A filter is either listed or typed, not both.');
        }
        foreach ($typedFilters as $text) {
            if (!\is_string($text) || '' === $text || !mb_check_encoding($text, 'UTF-8') || str_contains($text, "\0") || mb_strlen($text) > self::TYPED_FILTER_MAX_LENGTH) {
                throw new \InvalidArgumentException('A typed filter holds 1 to 100 characters of text.');
            }
        }
        $counts = match ($outcome) {
            AiPartOutcome::Answered => null !== $rowCount && $rowCount > 0,
            AiPartOutcome::NothingFound => 0 === $rowCount && !$cutOff,
            default => null === $rowCount && !$cutOff,
        };
        if (!$counts) {
            throw new \InvalidArgumentException('A part counts its rows exactly when something was read.');
        }
        if ((AiPartOutcome::NotAllowed === $outcome) !== (null !== $deniedPermission)
            || (null !== $deniedPermission && 1 !== preg_match(self::PERMISSION_CODE, $deniedPermission))) {
            throw new \InvalidArgumentException('A part names the permission that was missing exactly when it was refused.');
        }
    }
}
