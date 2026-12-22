// Copy for deleting and restoring a person, word for word from docs/design/ux-copy-frontend.md §2.2–§2.3 (UX FINAL,
// R1 M-3; Delete ¶2–¶3 and Restore bodyActive/bodyNoPassword amended 2026-12-15, person-dialog-copy-fix-red.md M-1;
// "workspace sign-in name" 2026-12-18, settings-design.md R1-3) and R4-1's person strings. Templates are functions;
// components never concatenate. The "Forgot your password?" label is
// typed here as a literal (a copy module may import only from lib/api/*); PersonLifecycle.test.tsx ties it to
// FORGOT_LINK.label. A server refusal sentence
// is NEVER stored here (ST-3, review L-6): the dialogs render the result's `message` as the server sends it.
// Interrupted, forbidden and no-message texts: docs/design/b4-owed-copy.md Revision 2 (FINAL) > Revision 1 (R1-1, R1-3,
// R1-5, R1-7). O-1 (R1-10) changes none of the strings used here ("Deleted", "Deleted on", "This person was deleted on
// {date}." are kept by name).

/** §2.2 Delete. */
export const DELETE_PERSON = {
  action: 'Delete person',
  /** §2.2 + STATES ST-4f audit row 11 (middle arm): your own page, rendered aria-disabled with this reason. */
  ownPageReason: "You can't delete your own account. Ask someone else who manages people.",
  title: (name: string) => `Delete ${name}?`,
  body1: (name: string) =>
    `${name} will be signed out everywhere and won't be able to sign in. Every role they have will be taken away, and any role proposals for them or made by them will end.`,
  body2:
    "They'll move to the archived people. If you restore them later, no roles come back: someone will have to give them their roles again.",
  /** A third paragraph (person-dialog-copy-fix-red.md M-1): true whether or not the person has a password yet. */
  body3: `Once they're restored and switched on, they can sign in with their password, if they have one. If they haven't got one yet, deleting them ends their invitation, and restoring them won't bring it back. They can use "Forgot your password?" on the sign-in page instead, once restored and switched on: tell them the workspace sign-in name and their email.`,
  confirm: 'Delete person',
  cancel: 'Cancel',
  after: (name: string) => `${name} was deleted. They're now in the archived people.`,
  /**
   * fe-r8-s3-ux.md A.1 (NEW): after a 204 whose re-read committed a LIVE person (restored in between). REPLACES `after`
   * for that case only; the archived re-read, the failed re-read and a 401 keep `after`.
   */
  afterRestored: (name: string) => `${name} was deleted, and has since been restored.`,
} as const;

/**
 * §2.3 Restore. One branch, chosen by the served `is_active` (R1, RED M-3), never both: `bodyActive` + `bodyNoPassword`
 * when true, `bodySwitchedOff` alone when false.
 */
export const RESTORE_PERSON = {
  action: 'Restore person',
  title: (name: string) => `Restore ${name}?`,
  bodyActive: (name: string) =>
    `${name} will be able to sign in with their password, if they have one. No roles come back, so they won't be able to do anything until someone gives them a role.`,
  /** Rendered only with `bodyActive` (person-dialog-copy-fix-red.md M-1). */
  bodyNoPassword: `If they haven't got a password yet, their invitation no longer works. Tell them the workspace sign-in name and their email, and that they can use "Forgot your password?" on the sign-in page.`,
  bodySwitchedOff: (name: string) =>
    `${name}'s account will come back switched off, so they still won't be able to sign in. No roles come back.`,
  confirm: 'Restore person',
  cancel: 'Cancel',
  after: (name: string) => `${name} was restored.`,
  /** Only when the restored person's served `is_active` is true; also after a switch-on whose answer holds no role. */
  afterActive: 'Give them a role so they can work.',
  /** Only when active AND the viewer holds `role.assign` (ST-4c). */
  giveRole: 'Give a role',
} as const;

/** §2.3 Archived banner, split around the date (DT-1, rendered by `DateTime`). */
export const ARCHIVED_PERSON = {
  bannerBefore: 'This person was deleted on ',
  bannerAfter: '.',
} as const;

/** R4-1 person strings. */
export const PERSON = {
  /** Own page h1, from the served `GetCurrentUser` id. */
  ownName: (name: string) => `${name} (you)`,
  /** Chip on an archived person's page (O-1 open). */
  deletedChip: 'Deleted',
  /** Date column on the archived people view. */
  deletedOnColumn: 'Deleted on',
  /** R4-1: the after-message close button. */
  dismissMessage: 'Dismiss message',
} as const;

/**
 * b4-owed-copy.md Rev 2 R1-3, confirmed by ux-confirm-b4.md. b4-owed-copy.md Revision 2 (FINAL) > Revision 1. R1-3: one body for lost
 * connection and 5xx, under R1-1's heading (`copy/headings.ts` COULD_NOT_REACH / WENT_WRONG). R1-4: a 401 gets no
 * in-page copy (the fetch wrapper navigates to sign-in), so there is no string for it here.
 */
export const INTERRUPTED = {
  deleteBody: (name: string) => `We can't tell whether ${name} was deleted. Press Delete person to try again.`,
  restoreBody: (name: string) => `We can't tell whether ${name} was restored. Press Restore person to try again.`,
} as const;

/**
 * b4-owed-copy.md Rev 2 R1-5, confirmed by ux-confirm-b4.md. Person dialogs (heading Not deleted / Not restored): the surface's own
 * permission named from copy, in ST-4b's italic form — split so the component can render the label in `<em>`
 * (PAGE_STATES precedent).
 */
export const PERSON_FORBIDDEN = {
  before: 'This needs the ',
  label: 'Delete and restore people',
  after: ' permission, which you no longer have. Your workspace administrator can grant it.',
} as const;

/**
 * Switching a person's account off and on (person-switch-design.md Revision 1 C-1…C-11). UX TO CONFIRM: every string except
 * `ownPageReason`, which is ruled (STATES ST-4f), and `on.body1` / `on.body2`, which are Restore's own by reference. Both no-password
 * paragraphs are always shown: they begin with "If", so they hold whether or not the person has a password. The
 * "Forgot your password?" label is typed here as a literal; PersonLifecycle.test.tsx ties it to FORGOT_LINK.label, and
 * no-password.test.ts bans the phrases that would claim more than is known. The 403 reuses `PERSON_FORBIDDEN.before` /
 * `.after` around the `app_user.edit` label from `copy/permissionLabels.ts`. When the answer is on and holds no role,
 * `RESTORE_PERSON.afterActive` and the Give a role button follow `on.after`.
 */
export const SWITCH_PERSON = {
  cancel: 'Cancel',
  /** Your own page: the button is aria-disabled with this reason. */
  ownPageReason: "You can't switch off your own account. Ask someone else who manages people.",
  off: {
    action: 'Switch off account',
    confirm: 'Switch off account',
    title: (name: string) => `Switch off ${name}'s account?`,
    body1: (name: string) =>
      `${name} will be signed out everywhere and won't be able to sign in. Any roles they have will be taken away, and any role proposals for them or made by them will end.`,
    body2: 'Their account can be switched on again later, but no roles come back: someone will have to give them their roles again.',
    body3: `If they haven't got a password yet, switching them off ends their invitation, and switching them on again won't bring it back. Once they're switched on, they can use "Forgot your password?" on the sign-in page instead: tell them the workspace sign-in name and their email.`,
    after: (name: string) => `${name}'s account is switched off.`,
    interrupted: (name: string) => `We can't tell whether ${name}'s account was switched off. Press Switch off account to try again.`,
  },
  on: {
    action: 'Switch on account',
    confirm: 'Switch on account',
    title: (name: string) => `Switch on ${name}'s account?`,
    body1: RESTORE_PERSON.bodyActive,
    body2: RESTORE_PERSON.bodyNoPassword,
    after: (name: string) => `${name}'s account is switched on.`,
    interrupted: (name: string) => `We can't tell whether ${name}'s account was switched on. Press Switch on account to try again.`,
  },
} as const;

/**
 * NEW (ux-copy-b3b.md C5-1, final per its "Summary, per commit"): the `/admin/users` list. The h1 is the nav noun
 * (R4-1); every other string says *people*. Templates are functions; the curly quotes are the ST-9a form.
 */
export const USERS_LIST = {
  heading: 'Users',
  /** ST-4b's `{resource}` for this list and the person page (C5-1 403 row). */
  resourcePlural: 'people',
  /** REUSE (b4-owed-copy.md R1-10 "Unchanged"). */
  archived: 'Archived',
  name: 'Name',
  email: 'Email',
  roles: 'Roles',
  status: 'Status',
  noRoles: 'No roles',
  active: 'Active',
  switchedOff: 'Switched off',
  archivedOrder: 'Most recently deleted first',
  searchLabel: 'Search by email',
  searchPlaceholder: 'Start of an email address',
  noMatch: (q: string) => `No one's email starts with “${q}”.`,
  noArchivedMatch: (q: string) => `No archived person's email starts with “${q}”.`,
  /** REUSE (b4-owed-copy.md R1-10 row 11). */
  noneArchived: 'Nobody in this workspace has been deleted.',
  clearSearch: 'Clear search',
  /** ST-1a's settled announcement. Never called with 0: the empty heading is spoken instead (ST-2a). */
  shown: (n: number, q: string, archived: boolean) =>
    [n === 1 ? '1 person shown.' : `${n} people shown.`, q !== '' ? `Email starts with “${q}”.` : null, archived ? 'Archived.' : null].filter(Boolean).join(' '),
  loadFailed: "The list of people couldn't be loaded.",
  /**
   * The Status cell's second line, live view only, where the served `has_password` is exactly false (add-person-design.md
   * D-8, §4.3). UX TO CONFIRM the words, and whether "Active" above it reads as "can sign in".
   */
  noPasswordYet: 'No password yet',
  /** The live view's header link to `/admin/users/new`, shown only with the create's codes (add-person-design.md D-2). UX TO CONFIRM ("Add person" vs F-7's "New user"). */
  addPerson: 'Add person',
} as const;

/** NEW (ux-copy-b3b.md C5-2, RED M-4, unified): the person page's read failed after first paint, incl. after a delete. */
export const PERSON_PAGE = {
  rereadFailed: "We couldn't load this person's details again, so what's shown may be out of date.",
  /** To the audit log, this person only. "Account", not "they": someone else may have tried to sign in to it. UX TO CONFIRM. */
  auditLog: (name: string) => `See what ${name}'s account did, in the audit log`,
} as const;

/**
 * Edit person, rename only (edit-person-rename-design.md §3 as corrected by edit-person-rename-red.md M-2, M-3, L-4).
 * UX TO CONFIRM: every string here (`hint*` also PO, G-66). No string here says "renamed"; `saved`, `savedOwn` and
 * `unchanged` are said only after a 200, built from the answer, never from what was typed. The forbidden sentence reuses
 * `PERSON_FORBIDDEN.before`/`.after` around the `app_user.edit` label from `copy/permissionLabels.ts` (red L-4).
 */
export const PERSON_NAME = {
  /** Field label (reuses the People list's column name). The form has no heading of its own: it sits under the page's <h1>. */
  label: USERS_LIST.name,
  /** G-66, said before the save (red M-2: documents only — History keeps the name written at the time). */
  hintOther: 'Older documents that name this person will show the new name too.',
  hintOwn: 'Older documents that name you will show your new name too.',
  /** The one client check: empty once spaces at either end are taken off. */
  empty: 'Enter a name.',
  save: 'Save name',
  saveNothing: 'Nothing to save.',
  saved: (before: string, after: string) => `${before} is now called ${after}.`,
  savedOwn: (after: string) => `Your name is now ${after}.`,
  /** A 200 whose served name is the one shown before (the server trimmed what was typed down to it). */
  unchanged: (after: string) => `The name is still ${after}. Nothing was changed.`,
  /** Lost connection, timeout or 5xx after the PATCH was sent (red M-3: resending the same name is harmless). */
  interrupted: (before: string) => `We can't tell whether ${before} was renamed. Press Save name to try again.`,
  interruptedOwn: "We can't tell whether your name was changed. Press Save name to try again.",
} as const;

/**
 * The person page's notice for someone who hasn't got a password yet (add-person-design.md D-8, D-9, §4.2 as revised by
 * Revision 1 R1-B1; G-89 `$message` item 2). Shown only for a live person, not on your own page, when the served
 * `has_password` is exactly false. DRAFT: every string is UX TO CONFIRM, and `body1` SEC TO CONFIRM too. It says only the
 * present fact and what to tell them: never that the person was invited, that an invitation is pending or was sent, or
 * that they can or cannot ever sign in (test/people/no-password.test.ts bans those phrases).
 *
 * Figures are written as numerals with their unit ("72 hours", "30 minutes", "24 hours"); the reset cap as "three". Each
 * is tied by that test to its backend constant: `IssueInvitationHandler::LINK_LIFETIME_SECONDS` (72 hours), and
 * `PasswordResetRequestedHandler::LINK_LIFETIME_SECONDS` (30 minutes), `::LINKS_PER_DAY` (three) and
 * `::CAP_WINDOW_SECONDS` (24 hours). The "Forgot your password?" label is typed here as a literal (a copy module may
 * import only from lib/api/*); the same test ties it to FORGOT_LINK.label.
 */
export const NO_PASSWORD = {
  heading: (name: string) => `${name} hasn't got a password yet`,
  body1:
    "So they can't sign in yet. The link we send when someone is added works for 72 hours, and it stops working if they're deleted or switched off first. If they haven't used it, tell them these three things:",
  /**
   * In place of `body1` when the person's account is switched off (person-switch-design.md N-2; live-check-2026-12-21-red.md
   * M-1): no link works while off; the three things are for after the switch-on. UX TO CONFIRM.
   */
  body1Off:
    "So they can't sign in yet. While their account is switched off, no link to choose a password works, and switching it on again won't bring back a link sent before. Once it's switched on, tell them these three things:",
  /** The three list items; each value is shown as text, never as a link. */
  address: (address: string) => `the sign-in address: ${address}`,
  /** The first item when the sign-in address is not configured (R1-B1; final RED L-6: UX may name "you" as the admin). */
  addressUnknown: 'the web address you use to sign in',
  workspace: (workspace: string) => `the workspace sign-in name: ${workspace}`,
  email: (email: string) => `their email: ${email}`,
  body2:
    'Once their account is switched on, they can use "Forgot your password?" on the sign-in page to choose a password. Each link works for 30 minutes, and we send at most three links to one person in 24 hours.',
} as const;

/**
 * `/admin/users/new`, Add person (add-person-design.md D-1…D-7, D-10, §4.1 as revised by Revision 1 R1-C and
 * add-person-final-red.md L-1). DRAFT: every string is UX TO CONFIRM; `emailHint` and `invitationHint` SEC TO CONFIRM too,
 * `deletedHint` PO TO CONFIRM too. A 201 does not prove the invitation was sent (the mail is queued after the commit), so
 * nothing here says the person "gets" or "got" an email: "we'll email them" is what the server does once the create
 * commits. The roles sentence names where roles are given, not who may give them: adding people does not bring the right
 * to give roles (final RED L-1). The 72 hours is tied by test/people/no-password.test.ts to
 * `IssueInvitationHandler::LINK_LIFETIME_SECONDS`. A server refusal sentence is never stored here (ST-3).
 */
export const NEW_PERSON = {
  /** h1, `<title>` and the submit button. */
  heading: 'Add person',
  /** ST-4b's noun for `/admin/users/new` without the create's codes: "You don't have access to adding people." */
  deniedResource: 'adding people',
  nameLabel: USERS_LIST.name,
  emailLabel: USERS_LIST.email,
  emailHint: "Their invitation goes to this address. It's also the email they'll sign in with.",
  /**
   * Under Email (D-10): a hint, not a check. It states where a deleted person can be restored, not that the reader may
   * restore them: RestoreUser needs `app_user.delete`, which adding people does not bring (commit C RED L-1). UX TO CONFIRM.
   */
  deletedHint:
    'If they were in this workspace before and were deleted, they can be restored from the archived people instead. Adding them again starts a new account without their history.',
  /** Under the form, before the button (G-89 `$message` item 3: the invitation's lifetime). */
  invitationHint: "We'll email them a link to choose a password. The link works for 72 hours. Roles are given on their page once they're added.",
  submit: 'Add person',
  cancel: 'Cancel',
  /** The one client check on Email (D-4); the name reuses `PERSON_NAME.empty`. */
  emailEmpty: 'Enter an email address.',
  /** Spoken on the new person's page, with the served name (D-7). */
  after: (name: string) => `${name} was added.`,
  /** A lost answer (D-6): the create does not replay, so never "press Add person to try again". */
  interrupted: (name: string, email: string) => `We can't tell whether ${name} was added. Look for ${email} in the list of people before you try again.`,
  interruptedNoName: "We can't tell whether the person was added. Check the list of people before you try again.",
} as const;
