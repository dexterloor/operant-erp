// Hand-mirrored from `backend/src/Modules/UserManagement/ApiResource/UserResource.php` and `RoleReference.php` at
// `e2180dd` (main checkout, 2026-10-27; `UserResource.php` last changed in `71214cc`). When BK-5 lands, each becomes
// `export type X = components['schemas']['X']` from the generated artefact — `User` is a named component (`shortName:
// 'User'`); `RoleReference` is its expanded `roles[]` item (API-23b: `{id, name}` only). OfferedRole and Permission are
// inline schemas, not components (RED H-4) — they are not mirrored here.
//
// Since d95d475 the published description types `User.roles` items as `{id, name}`, so `roles[]` is checked from
// `contracts/openapi.json` (C-1 mirror `User.roles[]`, test/contract/wireParity.test.ts) and no longer taken from the
// backend source by hand.
//
// Wire field names stay snake_case, as served, so codegen is a drop-in. This file imports nothing (architecture.test.ts).
// It holds one value: `PERSON_SAVE_REFUSAL`, the one rule the person family branches on (a refusal home, A-18 S-2).

/** API-23b: a role reference is its id and display field only — never its permission list. */
export interface RoleReference {
  id: string;
  name: string;
}

/** `GetUser` / `RestoreUser`'s 200 body (§4.4.3 `User`, K-1). The same for every caller. */
export interface User {
  id: string;
  email: string;
  display_name: string;
  /** "Switched off" when false. Delete leaves it as it was; restore brings it back as it was (§2.1 E8). */
  is_active: boolean;
  /** RFC 3339 instant the person was deleted, or null while they are live (§2.1 E10). */
  archived_at: string | null;
  /** Live roles only. */
  roles: RoleReference[];
  /** PC-12 clause 3's union warning over `roles[]`: a warning, never a refusal. */
  margin_exposure: boolean;
  /**
   * G-89 (c), BK-63a: whether a password is on file for this person. Read-only. A screen may say a person "hasn't got a
   * password yet" only where this is `false` (strictly); `true` claims nothing about signing in (SQL can clear or forge
   * the seal, G-12; a seal under a retired key reads true, G-75).
   */
  has_password: boolean;
}

/**
 * `UpdateUser`'s merge-patch body (`User.UpdateUserInput.jsonMergePatch`, mirrored exactly by C-1). Two actions send it, one
 * field each: Edit person sends `display_name` alone, and the switch sends `is_active` alone. Never both: a rename holding
 * `is_active` can switch a person back on, or strip roles left on a switched-off person (edit-person-rename-red.md M-4).
 * `lib/people/wired.ts` builds both bodies, in one place.
 */
export interface UpdateUserInput {
  display_name?: string;
  is_active?: boolean;
}

/**
 * The create's body (`User.CreateUserInput`, mirrored exactly by C-1): an email and a name, both required, and nothing
 * else. There is no role, switch or password member: roles are given on the person's page afterwards (owner ruling
 * 2026-09-15), and the person chooses their own password from the emailed link. `lib/people/wired.ts` builds the body, in
 * one place, from the two fields as typed (add-person-design.md D-3).
 */
export interface CreateUserInput {
  email: string;
  display_name: string;
}

/**
 * `UpdateUser`'s archived rule (`UserUpdate.php`, "This person's account has been deleted, so it can't be changed."),
 * compared in `lib/people/wired.ts` only, by `renamePerson` and `switchPerson`: the person is read again and the page turns to
 * the deleted person, with the server's sentence under **Not saved**, or in the open switch dialog. Every other refusal is
 * shown as sent.
 */
export const PERSON_SAVE_REFUSAL = {
  archived: 'app_user.is_archived',
} as const;
