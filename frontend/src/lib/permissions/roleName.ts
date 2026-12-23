// When two role names count as the same. Framework-free.

/**
 * The server's comparison of live role names (`RoleDefinitionFields::LIVE_NAME_COLLISION`): NFKC, lower case, each run of
 * spaces, underscores and hyphens as one space, then no space at either end. It decides only what a message says; whether a
 * name is free is the server's answer. Lower-cased one character at a time, as the database does, but for `İ`, which
 * JavaScript turns into two characters. One at a time because JavaScript lower-cases a whole word's last sigma differently,
 * which would match two names the server keeps apart.
 */
function comparisonKey(name: string): string {
  return Array.from(name.normalize('NFKC'), (c) => c.toLowerCase())
    .join('')
    .replace(/[ _-]+/g, ' ')
    .replace(/^ | $/g, '');
}

/** True when the server would refuse one of these names while a live role has the other. */
export function isSameRoleName(a: string, b: string): boolean {
  return comparisonKey(a) === comparisonKey(b);
}
