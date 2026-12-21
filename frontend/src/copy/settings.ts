// Administration > Settings (settings-design.md Revision 1 R1-4). UX TO CONFIRM all of it; PO TO CONFIRM `currencyHint`. The
// banner headings and the refusal with no sentence are copy/headings.ts's. A server refusal sentence is never stored here (ST-3).

export const SETTINGS = {
  heading: 'Settings',
  /** "You don't have access to workspace settings." */
  resourcePlural: 'workspace settings',
  displayName: 'Workspace display name',
  displayNameHint: "Shown at the top of the page to people who can view settings. Changing it doesn't change what anyone types to sign in.",
  signInName: 'Workspace sign-in name',
  signInNameHint: "People type this in the Workspace box to sign in. It can't be changed here.",
  currency: 'Default currency',
  currencyHint: "Sales orders use the customer's currency and purchase orders use the supplier's. It can't be changed here.",
  /** Shown instead of the form to a viewer who may read the settings and not change them. */
  readOnly: 'Only an owner can change the display name.',
  save: 'Save display name',
  saveNothing: 'Nothing to save.',
  empty: 'Enter a display name.',
  /** One full stop: a name that already ends a sentence (`Demo Trading Co.`, `Yahoo!`) is not given another (F-E1). */
  saved: (name: string): string => `The workspace's display name is now ${name}${/[.!?…]$/u.test(name) ? '' : '.'}`,
  /** No answer, or a 5xx: the name may have been changed. */
  interrupted: "We can't tell whether the display name was changed. Press Save display name to try again.",
  /**
   * A 403 after a press, around the permission's label. Not the house ending ("Ask a workspace administrator…"): an admin cannot
   * give this permission, only an owner can.
   */
  forbidden: { before: 'This needs the ', after: ' permission, which you no longer have. Only an owner can give it back.' },
} as const;
