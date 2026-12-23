// Typed result of saving a role's permission set (b4-architecture.md tree: `lib/permissions/results.ts`, on the shared
// kinds in `lib/results.ts`). The checklist renders what this says; B-3b maps the BFF response onto it.
// Framework-free (architecture.test.ts).
//
// Served by `UpdateRole` (`PATCH /api/v1/roles/{id}`, `role.edit`; `RoleResource.php`): 200 with the role in its new
// state. Its `Idem` cell is `no` and sound because the edit is a SET: a repeat of the same set computes an empty delta
// and writes nothing (b4-owed-copy.md R1-3), so no idempotency key is carried here.

import type { CreateRoleInput, Role, UpdateRoleInput } from '../api/roles';
import type { DeleteResult, FieldErrors, Forbidden, NotFound, Refused, ServerError, SessionEnded, Unreachable } from '../results';

/**
 * 200: the role as saved. Its served `margin_exposure` is the ONLY source of the checklist's margin banner (R4-4 L-10);
 * the client computes no exposure from codes.
 */
export interface RoleSaved {
  kind: 'saved';
  role: Role;
}

/** A refusal's `message` is the server's sentence (e.g. `role.missing_companion_view`), rendered verbatim, never stored. */
export type SaveRoleResult = RoleSaved | Refused | NotFound | Forbidden | SessionEnded | Unreachable | ServerError;

/**
 * The injected action: the whole permission set to save, sorted. Caller contract (B-3b): after `saved`, re-read the
 * role and pass it as the new `role` prop; never unmount the checklist or change its `key` while doing so. A thrown
 * action is treated as `unreachable`.
 */
export type SaveRoleAction = (permissionCodes: readonly string[]) => Promise<SaveRoleResult>;

/**
 * `RestoreRole` (`POST /api/v1/roles/{id}/restoration`, 200 + the role, no key): `restored` with the live role. `already`
 * is true when the server answered `role.is_not_archived` and the re-read found the role live (restore-role-design.md
 * R1-D4): the restore has happened, by this press or another. `page-took-over`: that re-read failed and the page shows
 * its own region error or swaps (ST-4b / ST-5), so the component shows nothing.
 */
export type RestoreRoleResult =
  | { kind: 'restored'; role: Role; already: boolean }
  | { kind: 'page-took-over' }
  | Refused
  | NotFound
  | Forbidden
  | SessionEnded
  | Unreachable
  | ServerError;

/**
 * The injected restore. Caller contract: resolve `restored` (and a refusal after a re-read) only after `setRole` has
 * committed the role it carries, so the page's branch on `archived_at` has swapped when the component reads the result.
 * A thrown action is treated as `unreachable`, and the component clears its busy state either way.
 */
export type RestoreRoleAction = () => Promise<RestoreRoleResult>;

/** New role's two text fields, in screen order: the ones a 422 can name beside a field. */
export const CREATE_ROLE_FIELDS = ['name', 'description'] as const satisfies readonly (keyof CreateRoleInput)[];
export type RoleCreateField = (typeof CREATE_ROLE_FIELDS)[number];
/** What the form sends: the two texts as typed, and the ticked codes in any order. */
export type CreateRoleValues = Record<RoleCreateField, string> & { permissionCodes: readonly string[] };

/**
 * `CreateRole` (`POST /api/v1/roles`, 201 + the role). `invalid` is a 422 mapped onto the form, each distinct form-level
 * sentence once. Every 409 is `refused`, shown as sent; no rule is compared. A lost answer pressed again with the same name
 * is refused as taken if the first press worked: never a second role of that name.
 */
export type CreateRoleResult =
  | { kind: 'created'; role: Role }
  | { kind: 'invalid'; fieldErrors: FieldErrors<RoleCreateField>; formErrors: string[] }
  | Refused
  | NotFound
  | Forbidden
  | SessionEnded
  | Unreachable
  | ServerError;
/** Create role's press. A thrown action is treated as `unreachable`. */
export type CreateRoleAction = (values: CreateRoleValues) => Promise<CreateRoleResult>;

/**
 * `DeleteRole` (`DELETE /api/v1/roles/{id}`, 204, no body, no key). Caller contract: resolve `deleted` only after the
 * re-read role is committed, or after the page was told that the re-read failed.
 */
export type DeleteRoleAction = () => Promise<DeleteResult>;

/** The details form's fields, in screen order; a name the mirrored input lacks is a type error. */
export const ROLE_DETAIL_FIELDS = ['name', 'description'] as const satisfies readonly (keyof UpdateRoleInput & string)[];
export type RoleDetailField = (typeof ROLE_DETAIL_FIELDS)[number];

/**
 * `UpdateRole` with the name, the description or both. `saved` carries the 200 body, and `sentAsOf`, the stamp taken when
 * this Save was sent: the page says nothing of it when its own Delete answered 204 after that. `invalid` is a 422 mapped
 * onto the form; `refused` is a 409, shown as sent.
 */
export type SaveRoleDetailsResult =
  | { kind: 'saved'; role: Role; sentAsOf: number }
  | { kind: 'invalid'; fieldErrors: FieldErrors<RoleDetailField>; formErrors: string[] }
  | Refused
  | NotFound
  | Forbidden
  | SessionEnded
  | Unreachable
  | ServerError;

/** The form's Save: only the changed fields are sent (the caller builds the body with `changedFields`). */
export type SaveRoleDetailsAction = (changes: Pick<UpdateRoleInput, RoleDetailField>) => Promise<SaveRoleDetailsResult>;
