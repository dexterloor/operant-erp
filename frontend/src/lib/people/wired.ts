import { PERSON_SAVE_REFUSAL, type CreateUserInput, type UpdateUserInput, type User } from '../api/users';
import type { ApiCaller, ApiResult } from '../bff/apiCall';
import { ACTION_DEADLINES_MS, startDeadline } from '../bff/deadline';
import { readOf } from '../bff/reads';
import { fieldErrorsFrom } from '../forms/fieldErrors';
import { loadPerson } from './load';
import { CREATE_PERSON_FIELDS, type CreatePersonAction, type DeletePersonAction, type PersonActionFailure, type PersonNameField, type RenamePersonAction, type RestorePersonAction, type SwitchPersonAction } from './results';

// Delete / Restore person over the BFF (b3b-design.md §9.1; replaces `unwired.ts` on the person page). One 30 s deadline
// per action covers the request AND its re-read (§6.2 rule R-2 item 2). Caller contract (lib/people/results.ts): resolve
// only after the person prop has been replaced with the answer or the re-read, when there is one, so the page's branch on
// `archived_at` shows what it says when the dialog closes (still live when the person was restored in between, FE-R8).
//
// Edit person (rename only; edit-person-rename-red.md H-1, M-4, L-1): `renamePerson(name)` sends `{display_name}` and
// nothing else — the body is built here, in one place, from the name as typed (the server's trim is the one rule). Its
// 200 is the person, committed with no second read, as Restore's. The one rule compared is the archived rule
// (`PERSON_SAVE_REFUSAL.archived`): the person is read again under the same deadline and committed, so the page turns to
// the deleted person. Two saves race last-write-wins: `UpdateUser` takes no version (red L-2).
//
// Switching an account off or on (person-switch-design.md Revision 1 C2-2): `switchPerson(isActive)` sends `{is_active}` and
// nothing else, to the same operation. The two actions each build their own one-field body here, so neither can carry the
// other's field. Its 200 is committed the same way; the archived rule is compared here too, and the person read again and
// committed before the refusal is returned.

/** The field a 422 can name for Edit person (`fieldErrorsFrom`'s field list). */
const PERSON_NAME_FIELDS: readonly PersonNameField[] = ['display_name'];

export interface PersonWiring {
  readonly caller: ApiCaller;
  readonly id: string;
  /**
   * Sets the person and resolves after the commit that shows it. `sentAsOf`, given only with a rename's or a switch's own
   * 200 body, is the stamp taken when that PATCH was sent: the page drops the body when it committed a deleted person after
   * that.
   */
  readonly setPerson: (person: User, sentAsOf?: number) => Promise<void>;
  /** The page's next stamp, taken when a rename or a switch is sent (absent: 0). */
  readonly stamp?: () => number;
}

/** An ApiResult failure as a person-action failure. An expired key cannot come from these, and a 429 has no words of its own: server-error. */
export function personFailureOf(r: Exclude<ApiResult, { kind: 'ok' }>): PersonActionFailure {
  switch (r.kind) {
    case 'refused':
    case 'not-found':
    case 'forbidden':
    case 'session-ended':
    case 'unreachable':
    case 'server-error':
      return r;
    default:
      return { kind: 'server-error' };
  }
}

const isUser = (x: unknown): x is User => !!x && typeof x === 'object' && typeof (x as User).id === 'string' && Array.isArray((x as User).roles);

export function personActions(w: PersonWiring): { deletePerson: DeletePersonAction; restorePerson: RestorePersonAction; renamePerson: RenamePersonAction; switchPerson: SwitchPersonAction } {
  const deletePerson: DeletePersonAction = async () => {
    const deadline = startDeadline(ACTION_DEADLINES_MS.personAction);
    try {
      const r = await w.caller.call('DeleteUser', { id: w.id }, undefined, { signal: deadline.signal });
      if (r.kind !== 'ok') return personFailureOf(r);
      // §9.1: a 204, then the person is re-read (served with `archived_at`). If that read fails or hits the deadline the
      // delete still happened: resolve `deleted`, and the page shows its region error for the person read — or swaps.
      // A 401 navigates to sign-in (R1-4), so the page takes nothing over for it. Otherwise the failure is carried in the
      // result: the component hands it to the page's required `onPageTookOver` once the dialog has closed (FE-R1, L-2).
      const again = await loadPerson(readOf(w.caller), w.id, deadline.signal);
      if (again.kind === 'ok') {
        await w.setPerson(again.person);
        // FE-R8: the component decides its sentence from the person this re-read committed.
        return { kind: 'deleted', person: again.person };
      }
      return again.kind === 'session-ended' ? { kind: 'deleted' } : { kind: 'deleted', pageTookOver: again.kind };
    } finally {
      deadline.cancel();
    }
  };

  const restorePerson: RestorePersonAction = async () => {
    const deadline = startDeadline(ACTION_DEADLINES_MS.personAction);
    try {
      const r = await w.caller.call('RestoreUser', { id: w.id }, undefined, { signal: deadline.signal });
      if (r.kind !== 'ok') return personFailureOf(r);
      if (!isUser(r.body)) return { kind: 'server-error' };
      // The 200 is the restored person: no second read (§9.1).
      await w.setPerson(r.body);
      return { kind: 'restored', person: r.body };
    } finally {
      deadline.cancel();
    }
  };

  const renamePerson: RenamePersonAction = async (name) => {
    const deadline = startDeadline(ACTION_DEADLINES_MS.personAction);
    try {
      const sent = w.stamp?.() ?? 0;
      const r = await w.caller.call('UpdateUser', { id: w.id }, { display_name: name } satisfies UpdateUserInput, { signal: deadline.signal });
      if (r.kind !== 'ok') {
        if (r.kind !== 'refused') return personFailureOf(r);
        // A 422 carries `violations`; one whose `errors[]` held no well-formed entry is shown at form level as sent.
        if (r.violations !== undefined && r.violations.length > 0) return { kind: 'invalid', ...fieldErrorsFrom(r.violations, PERSON_NAME_FIELDS) };
        if (r.rule === PERSON_SAVE_REFUSAL.archived) {
          const again = await loadPerson(readOf(w.caller), w.id, deadline.signal);
          if (again.kind === 'ok' && again.person.archived_at !== null) {
            await w.setPerson(again.person);
            return { kind: 'refused-archived', message: r.message };
          }
        }
        return r;
      }
      if (!isUser(r.body)) return { kind: 'server-error' };
      // The 200 is the renamed person (GetUser's User, read under the lock): no second read (red H-1).
      await w.setPerson(r.body, sent);
      return { kind: 'saved', person: r.body, sentAsOf: sent };
    } finally {
      deadline.cancel();
    }
  };

  const switchPerson: SwitchPersonAction = async (isActive) => {
    const deadline = startDeadline(ACTION_DEADLINES_MS.personAction);
    try {
      const sent = w.stamp?.() ?? 0;
      const r = await w.caller.call('UpdateUser', { id: w.id }, { is_active: isActive } satisfies UpdateUserInput, { signal: deadline.signal });
      if (r.kind !== 'ok') {
        if (r.kind === 'refused' && r.rule === PERSON_SAVE_REFUSAL.archived) {
          const again = await loadPerson(readOf(w.caller), w.id, deadline.signal);
          if (again.kind === 'ok' && again.person.archived_at !== null) await w.setPerson(again.person);
        }
        return personFailureOf(r);
      }
      if (!isUser(r.body)) return { kind: 'server-error' };
      // The 200 is the person after the switch (GetUser's User, read under the lock): no second read.
      await w.setPerson(r.body, sent);
      return { kind: 'switched', person: r.body, sentAsOf: sent };
    } finally {
      deadline.cancel();
    }
  };

  return { deletePerson, restorePerson, renamePerson, switchPerson };
}

// Add person over the BFF (add-person-design.md D-3, D-5, D-6). The create requires an Idempotency-Key but never replays
// on it: a repeat is refused by the live-email rule. So a fresh key is minted for EVERY press (`newKey`, the
// `warehouseCreate` precedent) and never stored: a held key buys nothing here. The body is built here, in one place,
// copied by name from the two fields as typed (never a spread, never trimmed or lower-cased: the server's normalisation is
// the one rule), so no caller can add a role, a switch or a password. One 30 s deadline covers the request alone: the
// page navigates to the new person, whose page reads them. No refusal rule is compared: every 409 is shown as sent.
export function personCreate(caller: ApiCaller, newKey: () => string = () => crypto.randomUUID()): CreatePersonAction {
  return async (values) => {
    const deadline = startDeadline(ACTION_DEADLINES_MS.personCreate);
    try {
      const body: CreateUserInput = { display_name: values.display_name, email: values.email };
      const r = await caller.call('CreateUser', {}, body, { signal: deadline.signal, idempotencyKey: newKey() });
      if (r.kind !== 'ok') {
        if (r.kind === 'refused' && r.violations !== undefined && r.violations.length > 0) return { kind: 'invalid', ...fieldErrorsFrom(r.violations, CREATE_PERSON_FIELDS) };
        // A 428 (no key) cannot happen while a key is always sent; it, a 429 and an expired key are `server-error`.
        return personFailureOf(r);
      }
      if (!isUser(r.body)) return { kind: 'server-error' };
      return { kind: 'created', person: r.body };
    } finally {
      deadline.cancel();
    }
  };
}
