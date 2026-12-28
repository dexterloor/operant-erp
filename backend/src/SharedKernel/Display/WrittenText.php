<?php

declare(strict_types=1);

namespace App\SharedKernel\Display;

/**
 * **What a person may write in a free-text field**: a role's description, why an order was cancelled, a note on a count or a
 * move of stock. Such a text is shown on a page, so it may hold any character except a control character;
 * tab, newline and carriage return stay, because people use them to lay a text out.
 *
 * One home for the pattern and for what counts as empty, so the fields can't drift apart. Each writer keeps its own length, its
 * own sentence and its own order of checks. A role's description is stored as sent, with no use of {@see self::trimmed()}. The database holds the same rule for a role's description (`role_description_shape`).
 *
 * It lives in `SharedKernel` for `FieldShape`'s reason: every business `*Application` layer already lists it, and it depends
 * on nothing.
 */
final class WrittenText
{
    /** Finds a character that is refused: controls but tab, newline, carriage return. */
    public const FORBIDDEN = '/[\x{0}-\x{8}\x{B}\x{C}\x{E}-\x{1F}\x{7F}-\x{9F}]/u';

    /** Finds a character that can be seen: not white space, and not a character without a shape of its own. */
    private const VISIBLE = '/[^\p{Z}\p{Cf}\t\n\x{B}\f\r\x{85}\x{34F}\x{115F}\x{1160}\x{17B4}\x{17B5}\x{180B}-\x{180D}\x{180F}\x{2800}\x{3164}\x{FFA0}\x{FE00}-\x{FE0F}\x{E0100}-\x{E01EF}]/u';

    /**
     * The text without the white space around it, or `''` when nothing in it can be seen: only white space of any kind, or
     * characters without a shape of their own, such as a zero-width space, a blank braille cell or a Hangul filler. A page
     * would show such a text as a label with nothing after it.
     *
     * A refused character inside the text is kept, so its writer still refuses it. At either end, the control characters that
     * are white space (vertical tab, form feed, next line) and NUL are cut off with the rest.
     */
    public static function trimmed(string $text): string
    {
        return 1 === preg_match(self::VISIBLE, $text) ? mb_trim($text, encoding: 'UTF-8') : '';
    }

    /** Not instantiable: a constant and a pure function. */
    private function __construct()
    {
    }
}
