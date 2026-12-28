<?php

declare(strict_types=1);

namespace App\SharedKernel\Display;

/**
 * **What a person may write in a free-text field**: a role's description, why an order was cancelled, a note on a count or a
 * move of stock. Such a text is stored as typed and shown on a page, so it may hold any character except a control character;
 * tab, newline and carriage return stay, because people use them to lay a text out.
 *
 * One home for the pattern, so the fields can't drift apart. Each writer keeps its own length, its own sentence and its own
 * order of checks. The database holds the same rule for a role's description (`role_description_shape`).
 *
 * It lives in `SharedKernel` for `FieldShape`'s reason: every business `*Application` layer already lists it, and it depends
 * on nothing.
 */
final class WrittenText
{
    /** Finds a character that is refused: controls but tab, newline, carriage return. */
    public const FORBIDDEN = '/[\x{0}-\x{8}\x{B}\x{C}\x{E}-\x{1F}\x{7F}-\x{9F}]/u';

    /** Not instantiable: one constant. */
    private function __construct()
    {
    }
}
