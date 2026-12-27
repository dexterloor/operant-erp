<?php

declare(strict_types=1);

namespace App\Modules\Ai\Application;

use App\Modules\AuditLog\Application\Contract\AiQuestionResult;

/**
 * **Checks what the model asked for, before anything is read** (`ARCHITECTURE.md` AI-2). Pure: no database, no permissions.
 *
 * It first removes harmless ways of saying "nothing", as the trial's script does (`bin/ai-eval.php`, `Tools::tidy()`), or the
 * trial's score would describe something else: no arguments, an optional argument left blank, capitals and outer spaces in a listed
 * value, the same call twice.
 */
final class AskInterpreter
{
    /**
     * @param list<AskCall> $calls
     *
     * @return non-empty-list<AskTopic> one or two
     */
    public function understand(string $question, array $calls): array
    {
        $topics = [];
        foreach ($calls as $call) {
            $arguments = $this->tidied($call);
            $topics[$this->sameness($call->name, $arguments)] ??= $this->topic($question, $call->name, $arguments);
        }

        return [] === $topics || \count($topics) > AiQuestionResult::MAX_PARTS
            ? [new AskTopic(null, problem: AskNotice::OneOrTwoAtATime)]
            : array_values($topics);
    }

    /** @return array<array-key, mixed>|false */
    private function tidied(AskCall $call): array|false
    {
        $arguments = $call->arguments ?? [];
        if (false === $arguments) {
            return false;
        }
        foreach ($this->parameters($call->name) as $name => $parameter) {
            $value = $arguments[$name] ?? null;
            if (!$parameter->required && (null === $value || (\is_string($value) && '' === trim($value)))) {
                unset($arguments[$name]);
            } elseif ($parameter->isListed() && \is_string($value)) {
                $arguments[$name] = strtolower(trim($value));
                if (null !== $parameter->leftOut && $arguments[$name] === $parameter->leftOut->value) {
                    unset($arguments[$name]);
                }
            }
        }

        return $arguments;
    }

    /** @param array<array-key, mixed>|false $arguments */
    private function sameness(string $name, array|false $arguments): string
    {
        if (false === $arguments) {
            return serialize([$name, false]);
        }
        ksort($arguments);

        return serialize([$name, array_map(static fn (mixed $value): mixed => \is_string($value) ? mb_strtolower(trim($value)) : $value, $arguments)]);
    }

    /** @param array<array-key, mixed>|false $arguments */
    private function topic(string $question, string $name, array|false $arguments): AskTopic
    {
        $tool = AskTools::definitions()[$name] ?? null;
        $notUnderstood = new AskTopic($tool, problem: AskNotice::NotUnderstood);
        if (null === $tool || false === $arguments || [] !== array_diff_key($arguments, $tool->parametersByName())) {
            return $notUnderstood;
        }

        $listed = [];
        $typed = [];
        $unnamed = null;
        foreach ($tool->parameters as $parameter) {
            $value = $arguments[$parameter->name] ?? null;
            if (null === $value && !$parameter->required) {
                if (null !== $parameter->leftOut) {
                    $listed[$parameter->name] = $parameter->leftOut;
                }
                continue;
            }
            if (!$parameter->isListed() && (null === $value || (\is_string($value) && '' === trim($value)))) {
                $unnamed ??= $parameter->name;
                continue;
            }
            if (!\is_string($value)) {
                return $notUnderstood;
            }
            if ($parameter->isListed()) {
                $case = $parameter->values[$value] ?? null;
                if (null === $case) {
                    return $notUnderstood;
                }
                $listed[$parameter->name] = $case;
            } elseif (!$this->isText($value)) {
                return $notUnderstood;
            } elseif ($this->isIn($question, $value)) {
                $typed[$parameter->name] = trim($value);
            } else {
                $unnamed ??= $parameter->name;
            }
        }

        return new AskTopic($tool, $listed, $typed, null === $unnamed ? null : AskNotice::NameNotInQuestion, $unnamed);
    }

    /** @return array<string, AskParameter> none for an unknown lookup */
    private function parameters(string $name): array
    {
        return (AskTools::definitions()[$name] ?? null)?->parametersByName() ?? [];
    }

    private function isText(string $value): bool
    {
        return mb_check_encoding($value, 'UTF-8') && !str_contains($value, "\0") && '' !== $this->plain($value) && mb_strlen($value) <= AskParameter::TEXT_MAX_LENGTH;
    }

    /**
     * Whether the name is in the question as whole words, so that "Slate" isn't found in "What is late?".
     *
     * Capitals and spaces don't count, because a model often tidies "blue  widget" into "Blue Widget". One "s" or "'s" may follow
     * the name: it also turns "WID-001s" into "WID-001".
     */
    private function isIn(string $question, string $value): bool
    {
        $characters = array_map(static fn (string $character): string => preg_quote($character, '/'), mb_str_split($this->plain($value)));

        return 1 === preg_match('/(?<![\p{L}\p{N}])'.implode('\s*', $characters)."(?:'?s)?(?![\\p{L}\\p{N}])/iu", $this->withStraightApostrophes($question));
    }

    /** Without spaces. */
    private function plain(string $text): string
    {
        return (string) preg_replace('/\s+/u', '', $this->withStraightApostrophes($text));
    }

    /** A phone types the curly one. */
    private function withStraightApostrophes(string $text): string
    {
        return (string) preg_replace('/\x{2019}/u', "'", $text);
    }
}
