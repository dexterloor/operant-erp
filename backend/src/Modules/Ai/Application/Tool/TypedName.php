<?php

declare(strict_types=1);

namespace App\Modules\Ai\Application\Tool;

use App\Modules\Ai\Application\AiReadConnection;
use App\Modules\Ai\Application\AskStatement;

/**
 * A supplier, an item or a customer as the person typed it, made ready for the statements' `:<name>` (compared with whole codes) and
 * `:<name>_pattern` (looked for in names, capitals ignored).
 *
 * A name is tried as typed first, and only when no record has it without its last "s", because "Widgets" also means "Widget".
 * **The shortened form has to end where a word ends**: "Widgets" finds "Blue Widget (large)", and "Atlas" doesn't find "Atlantic
 * Foods". A record that exists, deleted or not, is never swapped for one with a shorter name.
 */
final class TypedName
{
    /** PostgreSQL's "only at the end of a word". */
    private const END_OF_WORD = '\M';

    /** @return array<string, string|null> both null, which matches everything, when nothing was typed */
    public static function values(string $parameter, ?string $text): array
    {
        return [$parameter => $text, $parameter.'_pattern' => null === $text ? null : self::pattern($text)];
    }

    /**
     * What to look for, in this order: the text as typed, then its shortened form if it has one.
     *
     * @return non-empty-list<array<string, string|null>> each as {@see self::values()} gives it
     */
    private static function forms(string $parameter, string $text): array
    {
        $forms = [self::values($parameter, $text)];
        if (1 === preg_match('/\A(.{2,}?)(?:[\'\x{2019}]s|s)\z/ius', $text, $match)) {
            // A code is compared with the shortened form only when that has a digit: "WID-001s" means WID-001, but "NWS" doesn't mean NW.
            $forms[] = [$parameter => 1 === preg_match('/\d/', $match[1]) ? $match[1] : $text, $parameter.'_pattern' => self::pattern($match[1]).self::END_OF_WORD];
        }

        return $forms;
    }

    /**
     * The first form that a record has; null when none has.
     *
     * @param AskStatement $find {@see AskStatement::FindSupplier}, {@see AskStatement::FindCustomer} or {@see AskStatement::FindItem}
     *
     * @return array<string, string|null>|null the values to use, both of them, so that a lookup can't mix two forms
     */
    public static function known(AiReadConnection $data, AskStatement $find, string $parameter, string $text): ?array
    {
        foreach (self::forms($parameter, $text) as $values) {
            if ([] !== $data->rows($find, $values)) {
                return $values;
            }
        }

        return null;
    }

    /** Every character stands for itself, except that a straight and a curly apostrophe find each other. */
    private static function pattern(string $text): string
    {
        return (string) preg_replace('/[\'\x{2019}]/u', "['\u{2019}]", preg_quote($text));
    }
}
