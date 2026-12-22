import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FORGOT_LINK } from '@/copy/password';
import { NEW_PERSON, NO_PASSWORD, SWITCH_PERSON, USERS_LIST } from '@/copy/people';

// add-person-design.md commit B ("show who hasn't got a password yet") and commit C (Add person's strings, R1-C1 and
// final RED L-1, M-3's M10a), Revision 1 R1-B as amended by
// add-person-final-red.md M-3 and L-4: T-B3 (phrases the no-password strings must never use), T-B4 (each figure tied, per
// string and per phrase, to the backend constant it states) and T-B6 (the person page's server file passes the notice's
// two server-side values).

const MESSAGING = path.resolve(__dirname, '../../../backend/src/Modules/UserManagement/Infrastructure/Messaging');
const INVITATION = path.join(MESSAGING, 'IssueInvitationHandler.php');
const RESET = path.join(MESSAGING, 'PasswordResetRequestedHandler.php');

/** The value of `public const NAME = <digits>;`, declared exactly once in `file`; anything else fails closed. */
function constantOf(file: string, name: string): number {
  expect(existsSync(file), `${file} is not where this reads ${name}, so the copy and the server could drift apart unseen.`).toBe(true);
  const found = [...readFileSync(file, 'utf8').matchAll(new RegExp(`public const ${name} = (\\d+);`, 'g'))];
  expect(found.length, `${path.basename(file)} must declare ${name} exactly once as a whole number`).toBe(1);
  return Number(found[0]![1]);
}

/** The reset cap as a word (R1-B4). An unmapped value fails closed: the copy must be reworded by hand, not guessed. */
const NUMBER_WORDS: Readonly<Record<number, string>> = { 1: 'one', 2: 'two', 3: 'three', 4: 'four', 5: 'five' };
function wordFor(n: number): string {
  const w = NUMBER_WORDS[n];
  expect(w, `no word for ${n}: reword the reset cap in NO_PASSWORD.body2 by hand`).toBeDefined();
  return w!;
}

/** Every string the no-password notice and the list's second line can show, templates called with sample values. */
const SHOWN: readonly (readonly [string, string])[] = [
  ['NO_PASSWORD.heading', NO_PASSWORD.heading('Ann Lee')],
  ['NO_PASSWORD.body1', NO_PASSWORD.body1],
  ['NO_PASSWORD.body1Off', NO_PASSWORD.body1Off],
  ['NO_PASSWORD.address', NO_PASSWORD.address('http://localhost:3000/login')],
  ['NO_PASSWORD.addressUnknown', NO_PASSWORD.addressUnknown],
  ['NO_PASSWORD.workspace', NO_PASSWORD.workspace('acme')],
  ['NO_PASSWORD.email', NO_PASSWORD.email('ann@example.test')],
  ['NO_PASSWORD.body2', NO_PASSWORD.body2],
  ['USERS_LIST.noPasswordYet', USERS_LIST.noPasswordYet],
];

/** Every string Add person can show (commit C; §4.2's ban covers `NEW_PERSON` too), templates called with sample values. */
const ADD_PERSON_SHOWN: readonly (readonly [string, string])[] = [
  ['NEW_PERSON.heading', NEW_PERSON.heading],
  ['NEW_PERSON.deniedResource', NEW_PERSON.deniedResource],
  ['NEW_PERSON.nameLabel', NEW_PERSON.nameLabel],
  ['NEW_PERSON.emailLabel', NEW_PERSON.emailLabel],
  ['NEW_PERSON.emailHint', NEW_PERSON.emailHint],
  ['NEW_PERSON.deletedHint', NEW_PERSON.deletedHint],
  ['NEW_PERSON.invitationHint', NEW_PERSON.invitationHint],
  ['NEW_PERSON.submit', NEW_PERSON.submit],
  ['NEW_PERSON.cancel', NEW_PERSON.cancel],
  ['NEW_PERSON.emailEmpty', NEW_PERSON.emailEmpty],
  ['NEW_PERSON.after', NEW_PERSON.after('Ann Lee')],
  ['NEW_PERSON.interrupted', NEW_PERSON.interrupted('Ann Lee', 'ann@example.test')],
  ['NEW_PERSON.interruptedNoName', NEW_PERSON.interruptedNoName],
  ['USERS_LIST.addPerson', USERS_LIST.addPerson],
];

/** Every string switching an account off or on can show (person-switch-design.md T2-16), templates called with a sample name. */
const SWITCH_SHOWN: readonly (readonly [string, string])[] = [
  ['SWITCH_PERSON.cancel', SWITCH_PERSON.cancel],
  ['SWITCH_PERSON.ownPageReason', SWITCH_PERSON.ownPageReason],
  ['SWITCH_PERSON.off.action', SWITCH_PERSON.off.action],
  ['SWITCH_PERSON.off.confirm', SWITCH_PERSON.off.confirm],
  ['SWITCH_PERSON.off.title', SWITCH_PERSON.off.title('Ann Lee')],
  ['SWITCH_PERSON.off.body1', SWITCH_PERSON.off.body1('Ann Lee')],
  ['SWITCH_PERSON.off.body2', SWITCH_PERSON.off.body2],
  ['SWITCH_PERSON.off.body3', SWITCH_PERSON.off.body3],
  ['SWITCH_PERSON.off.after', SWITCH_PERSON.off.after('Ann Lee')],
  ['SWITCH_PERSON.off.interrupted', SWITCH_PERSON.off.interrupted('Ann Lee')],
  ['SWITCH_PERSON.on.action', SWITCH_PERSON.on.action],
  ['SWITCH_PERSON.on.confirm', SWITCH_PERSON.on.confirm],
  ['SWITCH_PERSON.on.title', SWITCH_PERSON.on.title('Ann Lee')],
  ['SWITCH_PERSON.on.body1', SWITCH_PERSON.on.body1('Ann Lee')],
  ['SWITCH_PERSON.on.body2', SWITCH_PERSON.on.body2],
  ['SWITCH_PERSON.on.after', SWITCH_PERSON.on.after('Ann Lee')],
  ['SWITCH_PERSON.on.interrupted', SWITCH_PERSON.on.interrupted('Ann Lee')],
];

/**
 * §4.2's list (G-89 `$message` item 2 and SEC §5): the strings say only the present fact and what to tell the person,
 * never that they were invited, that an invitation is pending or was sent, or that they can or can never sign in.
 */
const BANNED = ['never signed in', 'never set', 'has never', 'invited', 'pending', 'activated', 'can sign in', 'active account'] as const;

function bannedIn(strings: readonly (readonly [string, string])[]): string[] {
  return strings.flatMap(([name, text]) => BANNED.filter((b) => text.toLowerCase().includes(b)).map((b) => `${name} — "${b}"`));
}

describe('T-B3 — the no-password strings never claim more than the present fact', () => {
  it('no banned phrase in any string or template the notice and the list can show', () => {
    expect(SHOWN.length).toBe(Object.keys(NO_PASSWORD).length + 1);
    expect(bannedIn(SHOWN)).toEqual([]);
  });

  it('Add person (commit C): no banned phrase in any NEW_PERSON string or template, nor the list\'s Add person link', () => {
    expect(ADD_PERSON_SHOWN.length).toBe(Object.keys(NEW_PERSON).length + 1);
    expect(bannedIn(ADD_PERSON_SHOWN)).toEqual([]);
  });

  it('T2-16: no banned phrase in any string switching an account off or on can show', () => {
    // `off` and `on` are counted by their own keys, so a string added to either must join the list above.
    expect(SWITCH_SHOWN.length).toBe(Object.keys(SWITCH_PERSON).length - 2 + Object.keys(SWITCH_PERSON.off).length + Object.keys(SWITCH_PERSON.on).length);
    expect(bannedIn(SWITCH_SHOWN)).toEqual([]);
  });

  it('Add person never says the person gets or got an email: a 201 does not prove a send (R1-C1)', () => {
    for (const [name, text] of ADD_PERSON_SHOWN) expect(text, name).not.toMatch(/they(?:'ll| will)? get|they got|was sent|has been sent/i);
    expect(NEW_PERSON.invitationHint).toContain("We'll email them a link to choose a password.");
  });

  it('Add person\'s roles sentence says where roles are given, not that the adder may give them (final RED L-1)', () => {
    expect(NEW_PERSON.invitationHint).toContain("Roles are given on their page once they're added.");
    expect(NEW_PERSON.invitationHint).not.toMatch(/you can give/i);
  });

  it('Add person\'s deleted-person hint says where a person can be restored, not that the adder may restore them (commit C RED L-1)', () => {
    expect(NEW_PERSON.deletedHint).toContain('they can be restored from the archived people instead.');
    expect(NEW_PERSON.deletedHint).not.toMatch(/\brestore them\b|you can restore/i);
  });

  it('positive control: a planted phrase, in any case, is found (and the shipped negation "can\'t sign in" is not)', () => {
    expect(bannedIn([['planted', 'Ann Lee has Never Signed In']])).toEqual(['planted — "never signed in"', 'planted — "has never"']);
    expect(bannedIn([['planted', 'They were invited. It is pending.']])).toEqual(['planted — "invited"', 'planted — "pending"']);
    expect(bannedIn([['shipped', "So they can't sign in yet."]])).toEqual([]);
  });

  it('the heading is the present fact in G-89 item 2\'s own words', () => {
    expect(NO_PASSWORD.heading('Ann Lee')).toBe("Ann Lee hasn't got a password yet");
    expect(USERS_LIST.noPasswordYet).toBe('No password yet');
  });

  it('body1 keeps its stop clause next to the 72 hours (a restored person\'s invitation no longer works; final RED M-2)', () => {
    expect(NO_PASSWORD.body1).toContain("So they can't sign in yet.");
    expect(NO_PASSWORD.body1).toContain("and it stops working if they're deleted or switched off first.");
  });

  it('body1Off (a switched-off person): no link works while off, and the three things are for after the switch-on (live-check-2026-12-21-red.md M-1)', () => {
    expect(NO_PASSWORD.body1Off).toContain("So they can't sign in yet.");
    expect(NO_PASSWORD.body1Off).toContain('While their account is switched off, no link to choose a password works');
    expect(NO_PASSWORD.body1Off).toContain("Once it's switched on, tell them");
    // Never reads as if the link sent when they were added might still work, and states no link lifetime.
    expect(NO_PASSWORD.body1Off).not.toContain("If they haven't used it");
    expect(NO_PASSWORD.body1Off).not.toContain('works for');
  });

  it('body2 names the sign-in page\'s own link label', () => {
    expect(NO_PASSWORD.body2).toContain(`"${FORGOT_LINK.label}"`);
  });
});

describe('T-B4 — each figure is the server\'s, per string and per phrase (final RED M-3)', () => {
  const invitationHours = () => constantOf(INVITATION, 'LINK_LIFETIME_SECONDS') / 3600;
  const resetMinutes = () => constantOf(RESET, 'LINK_LIFETIME_SECONDS') / 60;
  const capWindowHours = () => constantOf(RESET, 'CAP_WINDOW_SECONDS') / 3600;
  const linksPerDay = () => constantOf(RESET, 'LINKS_PER_DAY');

  it('the backend figures are whole numbers of the units the copy states', () => {
    for (const n of [invitationHours(), resetMinutes(), capWindowHours(), linksPerDay()]) expect(Number.isInteger(n)).toBe(true);
  });

  it('body1: the invitation link works for the invitation handler\'s lifetime', () => {
    expect(NO_PASSWORD.body1).toContain(`works for ${invitationHours()} hours`);
  });

  it('NEW_PERSON.invitationHint: the invitation link works for the invitation handler\'s lifetime (its own string, M10a)', () => {
    expect(NEW_PERSON.invitationHint).toContain(`works for ${invitationHours()} hours`);
  });

  it('body2: the reset link\'s lifetime, the cap as a word, and the cap\'s window', () => {
    expect(NO_PASSWORD.body2).toContain(`works for ${resetMinutes()} minutes`);
    expect(NO_PASSWORD.body2).toContain(`at most ${wordFor(linksPerDay())} links`);
    expect(NO_PASSWORD.body2).toContain(`in ${capWindowHours()} hours`);
  });

  it('positive controls: a declaration read fails closed when missing or doubled, and an unmapped cap has no word', () => {
    const plant = (source: string, name: string) => [...source.matchAll(new RegExp(`public const ${name} = (\\d+);`, 'g'))].length;
    expect(plant('    public const LINKS_PER_DAY = 3;\n', 'LINKS_PER_DAY')).toBe(1);
    expect(plant('    public const LINKS_PER_DAY = 3;\n    public const LINKS_PER_DAY = 4;\n', 'LINKS_PER_DAY')).toBe(2);
    expect(plant("    public const LINKS_PER_DAY = 'three';\n", 'LINKS_PER_DAY')).toBe(0);
    expect(NUMBER_WORDS[6]).toBeUndefined();
  });
});

describe('T-B6 — the person page passes the notice\'s server-side values (final RED L-4)', () => {
  const file = path.resolve(__dirname, '../../src/app/(app)/admin/users/[id]/page.tsx');
  const source = () => readFileSync(file, 'utf8');

  it('the workspace name as typed at sign-in, from the session', () => {
    expect(source()).toMatch(/workspaceSignInName=\{session\.workspaceTyped\}/);
  });

  it('the sign-in address from signInAddress(), imported from lib/bff/server/publicOrigin (never a header)', () => {
    expect(source()).toMatch(/signInAddress=\{signInAddress\(\)\}/);
    expect(source()).toMatch(/^import \{ signInAddress \} from '@\/lib\/bff\/server\/publicOrigin';$/m);
    expect(source()).not.toMatch(/from 'next\/headers'/);
  });
});
