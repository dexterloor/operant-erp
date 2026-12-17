// Typed results of the two person lifecycle actions (b4-architecture.md tree: `lib/people/results.ts`, on the shared
// kinds in `lib/results.ts`). The component renders what these say; B-3b maps BFF responses onto them.
// Framework-free: no react, next or component import (architecture.test.ts).

import type { CreateUserInput, User } from '../api/users';
import type { FieldErrors, Forbidden, NotFound, Refused, ServerError, SessionEnded, Unreachable } from '../results';

/** What either action can answer besides success. A refusal's `message` is the server's sentence (ST-3), verbatim. */
export type PersonActionFailure = Refused | NotFound | Forbidden | SessionEnded | Unreachable | ServerError;

/** Why a delete's re-read did not answer a person, when the page takes over (a 401 navigates instead: R1-4). */
export type DeleteTakeover = 'forbidden' | 'not-found' | 'unreachable' | 'server-error';

/**
 * `DELETE /api/v1/users/{id}` → 204 (no body). `pageTookOver`: the delete happened but the re-read did not answer a
 * person, so the page shows what follows (its region error, ST-4b or ST-5) once the dialog has closed (FE-R1: R-14b,
 * FE-D1b) — the component then neither focuses the page `<h1>` nor speaks before the page has. The failure travels in
 * the result, so nothing has to be recorded on the side and handed over later (fe-r1-red.md L-2).
 */
export type DeletePersonResult =
  | {
      kind: 'deleted';
      /** The person the delete's re-read committed; absent when that re-read failed or ended the session (FE-R8). */
      person?: User;
      pageTookOver?: DeleteTakeover;
    }
  | PersonActionFailure;

/** `POST /api/v1/users/{id}/restoration` → 200 + the person (`RestoreUser`, API-21 branch 5). */
export type RestorePersonResult = { kind: 'restored'; person: User } | PersonActionFailure;

/**
 * The injected actions. Caller contract (B-3b): resolve `deleted` / `restored` only after the `person` prop has been
 * replaced by the action's answer or re-read, when there is one, so the page's branch on `archived_at` already shows
 * what that answer says when the dialog closes. Focus then goes to the fallback (4b-4), even when the opener is still
 * mounted: a delete whose re-read reads the person live (restored in between, FE-R8) keeps Delete person on the page. A
 * thrown action is treated as `unreachable`.
 */
export type DeletePersonAction = () => Promise<DeletePersonResult>;
export type RestorePersonAction = () => Promise<RestorePersonResult>;

/** The one field Edit person sends (edit-person-rename-red.md M-4: the body is built in `wired.ts` only). */
export type PersonNameField = 'display_name';

/**
 * `PATCH /api/v1/users/{id}` with `{display_name}` alone (`UpdateUser`). `saved` carries the 200 body, which is the
 * person (`GetUser`'s `User`), committed with no second read (edit-person-rename-red.md H-1, the `restorePerson` shape).
 * `invalid` is a 422 mapped onto the field (its other sentences at form level), all verbatim. `refused-archived`: the
 * archived rule, after which the person was read again and committed, so the page now shows the deleted person and the
 * server's sentence under **Not saved**. Any other refusal is `refused`, shown as sent. On `saved`, `sentAsOf` is the
 * stamp taken when the PATCH was sent: the page drops the sentence (and the body) when it committed a deleted person
 * after that (the items page's UX M-3 rule; red L-3).
 */
export type RenamePersonResult =
  | { kind: 'saved'; person: User; sentAsOf: number }
  | { kind: 'invalid'; fieldErrors: FieldErrors<PersonNameField>; formErrors: string[] }
  | { kind: 'refused-archived'; message: string }
  | PersonActionFailure;

/**
 * Edit person's Save. Takes the name as typed (red L-1: the server's trim is the one rule) and nothing else, so no caller
 * can add `is_active` or the whole person to the body (red M-4). A thrown action is treated as `unreachable`.
 */
export type RenamePersonAction = (name: string) => Promise<RenamePersonResult>;

/** Add person's two fields, in screen order (add-person-design.md D-3): Name, then Email. A 422 can name either. */
export const CREATE_PERSON_FIELDS = ['display_name', 'email'] as const satisfies readonly (keyof CreateUserInput & string)[];
export type PersonCreateField = (typeof CREATE_PERSON_FIELDS)[number];
/** What the form holds, as typed: nothing is trimmed or lower-cased here (the server's normalisation is the one rule). */
export type CreatePersonValues = Record<PersonCreateField, string>;

/**
 * The create (`User.CreateUserInput`; an Idempotency-Key is required but never replayed on, so a fresh one per press). `created`
 * carries the 201 body, the person as served. `invalid` is a 422 mapped onto the form, verbatim. Every 409 is `refused`,
 * shown under **Not added** as sent (the email-taken and inactive-actor rules alike; no rule is compared). A lost answer
 * pressed again is refused by the email rule for the person it did add: no second person, no second invitation.
 */
export type CreatePersonResult =
  | { kind: 'created'; person: User }
  | { kind: 'invalid'; fieldErrors: FieldErrors<PersonCreateField>; formErrors: string[] }
  | Refused
  | Forbidden
  | NotFound
  | SessionEnded
  | Unreachable
  | ServerError;

/** Add person's press: the body is built from the two values as typed, in `lib/people/wired.ts` only. A throw is `unreachable`. */
export type CreatePersonAction = (values: CreatePersonValues) => Promise<CreatePersonResult>;
