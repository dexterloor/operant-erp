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
 *
 * Then it joins the halves of one question. "Anything overdue from Northwind?" sometimes comes back as two calls of the same lookup,
 * one with "late" and one with the supplier, and each answer alone would be too wide. **When in doubt, they stay apart**: a wide answer
 * says that it is wide, but two questions joined would lose one. So the question must be one plain English request: see
 * {@see self::isOneRequest()}. The trial joins by the same rule (`Tools::joined()`), and one table of cases holds both to it.
 */
final class AskInterpreter
{
    private const GREETING = '/\A(?:hi|hello|hey|please|ok|okay|thanks)\b,? */';

    /** One of these must be there: it is what makes the words a question. */
    private const ASKING = '/\b(?:from|any|anything|whats?|which|how)\b/';

    /** What is asked about. An item's name counts as one, and is written "item" here. */
    private const THING = '(?:(?:purchase |sales )?orders?|purchases|delivery|deliveries|shipments?|items?|goods|lines?)';

    /** What is asked about it, when it stands before the thing. */
    private const KIND = '(?:late|overdue|delayed|expected|incoming|outstanding|open|pending)';

    /** What is asked about it, anywhere else. */
    private const STATE = '(?:(?:still )?(?:'.self::KIND.'|due|(?:due|expected) (?:today|this week)|coming|arriving|on the way|left)|(?:(?:still|left) )?to (?:ship|send|come))';

    /** The null character stands for the supplier's or the customer's name. */
    private const PARTY = ' (?:from|for|to) \0';

    private const BE = '(?:is|are|was|were)';

    /** "late orders from rhine", "rhine orders late", "orders from rhine late", "late from rhine" */
    private const PHRASE = '(?:(?:(?:'.self::KIND.' )?(?:\0 )?|\0 '.self::KIND.' )'.self::THING.'(?:'.self::PARTY.')?|(?:\0 )?'.self::THING.' '.self::STATE.'(?:'.self::PARTY.')?'
        .'|'.self::THING.self::PARTY.' '.self::STATE.'|'.self::STATE.self::PARTY.')';

    /**
     * The whole question, in one of a few fixed orders. **Nothing may follow once it has said what is asked about and from whom**, but for
     * a word like "please" or "today": that is what keeps a second request out. A sign or any other word fits nowhere.
     */
    private const ONE_REQUEST = '/\A(?:'
        // "show me any late orders from rhine", "is there anything late from rhine"
        .'(?:(?:(?:can|could) you )?(?:show|give|tell|list|find)(?: me)? |'.self::BE.' there |do we have |have we (?:got )?)?'
            .'(?:(?:(?:any|all|the|our) )?'.self::PHRASE.'|(?:anything|everything)(?: '.self::STATE.'(?:'.self::PARTY.')?|'.self::PARTY.' '.self::STATE.'))'
        // "are rhine orders late", "is anything late from rhine"
        .'|'.self::BE.' (?:(?:(?:any|all|the|our) )?(?:(?:\0 )?'.self::THING.'|'.self::THING.self::PARTY.')|anything|everything) '.self::STATE.'(?:'.self::PARTY.')?'
        // "whats late from rhine", "whats late from rhines orders"
        .'|what(?:\'?s| '.self::BE.'| do we have| have we(?: got)?) '.self::STATE.'(?:'.self::PARTY.'(?: orders?)?)?'
        // "which orders are late from rhine", "how many rhine orders are late"
        .'|(?:which|what|how many) (?:(?:(?:\0 )?'.self::THING.'|'.self::THING.self::PARTY.') )?'.self::BE.' '.self::STATE.'(?:'.self::PARTY.')?'
        // "how many late orders do we have from rhine"
        .'|(?:which|what|how many) (?:'.self::KIND.' )?(?:\0 )?'.self::THING.'(?: do we have)?(?:'.self::PARTY.')?'
        .')(?: (?:today|now|currently|this week|at the moment|please)){0,2}\z/';

    /** Words of the question that a model took for a name. */
    private const NOT_A_NAME = '/\A(?: ?\b(?:anything|everything|'.self::THING.'|'.self::STATE.')\b)+\z/';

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

        $topics = $this->joined($question, array_values($topics));

        return [] === $topics || \count($topics) > AiQuestionResult::MAX_PARTS
            ? [new AskTopic(null, problem: AskNotice::OneOrTwoAtATime)]
            : $topics;
    }

    /**
     * One topic with the arguments of both, in the lookup's own order, when two topics are the halves of one question.
     *
     * @param list<AskTopic> $topics
     *
     * @return list<AskTopic>
     */
    private function joined(string $question, array $topics): array
    {
        if (2 !== \count($topics)) {
            return $topics;
        }
        [$one, $other] = $topics;
        if (null === $one->tool || $one->tool->name !== $other->tool?->name || null !== $one->problem || null !== $other->problem) {
            return $topics;
        }
        $parameters = $one->tool->parametersByName();
        [$ofOne, $ofOther] = [$this->limits($one), $this->limits($other)];
        if ([] === $ofOne || [] === $ofOther || [] !== array_intersect_key($ofOne, $ofOther) || !$this->isOneRequest($question, $one->typed + $other->typed)) {
            return $topics;
        }
        $limits = $ofOne + $ofOther;

        return [new AskTopic(
            $one->tool,
            array_filter(array_map(static fn (AskParameter $parameter): ?\BackedEnum => $parameter->isListed() ? $limits[$parameter->name] ?? $parameter->leftOut : null, $parameters)),
            array_filter(array_map(static fn (AskParameter $parameter): ?string => $parameter->isListed() ? null : $limits[$parameter->name] ?? null, $parameters), \is_string(...)),
        )];
    }

    /** @return array<string, \BackedEnum|string> the topic's arguments by name. A day left out is there as "any", which limits nothing. */
    private function limits(AskTopic $topic): array
    {
        $parameters = $topic->tool?->parametersByName() ?? [];

        return array_filter($topic->listed, static fn (\BackedEnum $value, string $name): bool => $value !== $parameters[$name]->leftOut, \ARRAY_FILTER_USE_BOTH) + $topic->typed;
    }

    /**
     * Whether the question is one plain English request: each name is there once, and the rest is words from a short list in one of a
     * few fixed orders. A list of joining words to refuse would never be complete.
     *
     * @param array<string, string> $names by argument
     */
    private function isOneRequest(string $question, array $names): bool
    {
        // The item first: "rhine sprockets from rhine".
        foreach (array_intersect_key($names, ['item' => true]) + $names as $name) {
            [$question, $times] = $this->withoutName($question, $name);
            // "Anything" isn't the name of an item: looking for it would find nothing.
            if (1 !== $times || 0 !== preg_match(self::NOT_A_NAME, strtolower($name))) {
                return false;
            }
            if ($name === ($names['item'] ?? null)) {
                $question = (string) preg_replace('/\0/', ' item ', $question);
            }
        }
        $left = (string) preg_replace(self::GREETING, '', trim(strtolower($question), '?!. '));
        $left = trim((string) preg_replace('/ +/', ' ', $left), ' ');

        return 1 === preg_match(self::ASKING, $left) && 1 === preg_match(self::ONE_REQUEST, $left);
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
        return $this->withoutName($question, $value)[1] > 0;
    }

    /** @return array{string, int} the question with a null character, which no question holds, for each time the name is there, and how often that was */
    private function withoutName(string $question, string $value): array
    {
        $characters = array_map(static fn (string $character): string => preg_quote($character, '/'), mb_str_split($this->plain($value)));
        $left = preg_replace('/(?<![\p{L}\p{N}])'.implode('\s*', $characters)."(?:'?s)?(?![\\p{L}\\p{N}])/iu", "\0", $this->withStraightApostrophes($question), count: $times);

        return [(string) $left, $times];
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
