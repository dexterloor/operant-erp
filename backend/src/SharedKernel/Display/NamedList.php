<?php

declare(strict_types=1);

namespace App\SharedKernel\Display;

/**
 * **Names in a sentence a person reads: `A` / `A and B` / `A, B and C`** (BK-62). {@see Counted}'s companion, and in
 * this folder for its reason: every business `*Application` layer already lists `SharedKernel`.
 *
 * Four older copies of the same join stay where they are: `RoleAssignment`, `RoleCreation`, `RoleRestoration` and
 * `RoleUpdate` in UserManagement. Moving them here is optional and changes no sentence.
 *
 * It neither sorts nor shortens: the caller passes the names it means to show, in the order to show them.
 */
final class NamedList
{
    /** Not instantiable: one pure function. */
    private function __construct()
    {
    }

    /** @param list<string> $names at least one */
    public static function of(array $names): string
    {
        if ([] === $names) {
            throw new \LogicException('NamedList::of() needs at least one name: a sentence naming nothing is a different sentence.');
        }
        $last = array_pop($names);

        return [] === $names ? $last : implode(', ', $names).' and '.$last;
    }
}
