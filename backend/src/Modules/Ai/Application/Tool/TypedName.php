<?php

declare(strict_types=1);

namespace App\Modules\Ai\Application\Tool;

use App\Modules\Ai\Application\AiReadConnection;
use App\Modules\Ai\Application\AskStatement;

/** A supplier or an item as the person typed it, made ready for the statements' `:<name>` and `:<name>_like`. */
final class TypedName
{
    /** @return array<string, string|null> both null, which matches everything, when nothing was typed */
    public static function values(string $parameter, ?string $text): array
    {
        // `%` and `_` stand for themselves.
        return [$parameter => $text, $parameter.'_like' => null === $text ? null : '%'.addcslashes($text, '\\%_').'%'];
    }

    /**
     * The name to look for: the text as typed when a record has it, and only otherwise the text without a last "s", because
     * "Widgets" also means "Widget". Null when no record has either. A record that exists is never swapped for one with a
     * shorter name: with a supplier "Atlas" on record, "Atlas" is never answered with "Atlantic Foods".
     *
     * @param AskStatement $find {@see AskStatement::FindSupplier} or {@see AskStatement::FindItem}
     */
    public static function known(AiReadConnection $data, AskStatement $find, string $parameter, string $text): ?string
    {
        $names = [$text];
        if (1 === preg_match('/\A(.{2,})s\z/ius', $text, $match)) {
            $names[] = $match[1];
        }
        foreach ($names as $name) {
            if ([] !== $data->rows($find, self::values($parameter, $name))) {
                return $name;
            }
        }

        return null;
    }
}
