import { ROLE_RESTORE_REFUSAL, type CreateRoleInput, type Role } from '../api/roles';
import type { ApiCaller } from '../bff/apiCall';
import { ACTION_DEADLINES_MS, startDeadline } from '../bff/deadline';
import { readOf, type ReadFailure } from '../bff/reads';
import { fieldErrorsFrom } from '../forms/fieldErrors';
import { loadRole } from './load';
import { CREATE_ROLE_FIELDS, ROLE_DETAIL_FIELDS, type CreateRoleAction, type DeleteRoleAction, type RestoreRoleAction, type SaveRoleAction, type SaveRoleDetailsAction } from './results';

// The checklist's Save changes over the BFF (b3b-design.md §9.4; replaces `unwired.ts` on the role page): PATCH the
// whole set, sorted, as `application/json` (`patch_formats: json`). `UpdateRole`'s `Idem` is `no` and sound: the edit
// is a SET, so a repeat writes nothing (lib/permissions/results.ts). One 30 s deadline covers the request AND the GetRole
// re-read (§6.2 R-2 item 2). Caller contract: after `saved` the role is re-read and passed as the new prop — the
// checklist is never unmounted.
//
// Stamps (the warehouse and item pages' rule, roles-create-red.md M-1): with `stamp`, each action takes one when it sends
// its write and one when its reading is asked for: immediately before a re-read is sent, or, for Restore role's own
// 200 (there is no second read), when that answer arrives. The page drops a reading older than what it shows, and
// whatever a write sent before its own Delete brings back after it. The checklist's Save never commits its own 200 body to
// the page (the checklist holds it); Save details does when its re-read fails.

export interface RoleSaveWiring {
  readonly caller: ApiCaller;
  readonly id: string;
  /** The page's next stamp. Without it nothing is stamped, and the page takes every reading as it comes. */
  readonly stamp?: () => number;
  /**
   * Sets the re-read role (under the stamp of the reading) and resolves after the commit that shows it. `sentAsOf`, given
   * only with a write's own answer body (Restore role, Save details), is the stamp taken when that write was sent.
   */
  readonly setRole: (role: Role, asOf?: number, sentAsOf?: number) => Promise<void>;
  /**
   * The re-read after a write did not answer a role: the page shows its region error, or swaps (ST-4b / ST-5). `sentAsOf`
   * is the stamp taken when that write was sent; Delete role gives none.
   */
  readonly onRereadFailed: (failure: ReadFailure, asOf?: number, sentAsOf?: number) => void;
}

/** Save details: the page always stamps it. */
export interface RoleDetailsWiring extends RoleSaveWiring {
  readonly stamp: () => number;
}

export interface RoleDeleteWiring extends RoleSaveWiring {
  readonly stamp: () => number;
  /** On the 204, before the re-read is sent: the role is deleted, whatever that re-read answers. */
  readonly onDeleted: (asOf: number) => void;
}

const isRole = (x: unknown): x is Role => !!x && typeof x === 'object' && typeof (x as Role).id === 'string' && Array.isArray((x as Role).permission_codes);

export function roleSave(w: RoleSaveWiring): SaveRoleAction {
  return async (permissionCodes) => {
    const deadline = startDeadline(ACTION_DEADLINES_MS.checklistSave);
    const sent = w.stamp?.();
    try {
      const r = await w.caller.call('UpdateRole', { id: w.id }, { permission_codes: [...permissionCodes].sort() }, { signal: deadline.signal });
      if (r.kind !== 'ok') {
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
      if (!isRole(r.body)) return { kind: 'server-error' };
      // The 200 is what the checklist shows until the re-read's role arrives (its served `margin_exposure` included).
      const s = w.stamp?.();
      const again = await loadRole(readOf(w.caller), w.id, deadline.signal);
      if (again.kind === 'ok') await w.setRole(again.role, s);
      else w.onRereadFailed(again.kind, s, sent);
      return { kind: 'saved', role: r.body };
    } finally {
      deadline.cancel();
    }
  };
}

/**
 * Restore role over the BFF (restore-role-design.md Revision 2 F-2, R1-D4). `RestoreRole` takes no body and no key; its
 * 200 is the restored role, so there is no second read. A 409 `role.is_not_archived` means the role is live already (this
 * press after an interrupted one, another tab, another person): the role is re-read under the same deadline and shown
 * as "already restored" if live, as a refusal with no message if it was deleted again, and handed to the page's region
 * error if the re-read fails. Every other answer passes through; a 429 or an expired key cannot come from this operation
 * and is `server-error`. Caller contract (lib/permissions/results.ts): `setRole` commits before the result resolves.
 */
export function roleRestore(w: RoleSaveWiring): RestoreRoleAction {
  return async () => {
    const deadline = startDeadline(ACTION_DEADLINES_MS.roleRestore);
    const sent = w.stamp?.();
    try {
      const r = await w.caller.call('RestoreRole', { id: w.id }, undefined, { signal: deadline.signal });
      if (r.kind === 'ok') {
        if (!isRole(r.body)) return { kind: 'server-error' };
        await w.setRole(r.body, w.stamp?.(), sent);
        return { kind: 'restored', role: r.body, already: false };
      }
      switch (r.kind) {
        case 'refused': {
          if (r.rule !== ROLE_RESTORE_REFUSAL.notArchived) return r;
          const s = w.stamp?.();
          const again = await loadRole(readOf(w.caller), w.id, deadline.signal);
          if (again.kind !== 'ok') {
            w.onRereadFailed(again.kind, s, sent);
            return { kind: 'page-took-over' };
          }
          await w.setRole(again.role, s);
          return again.role.archived_at === null ? { kind: 'restored', role: again.role, already: true } : { kind: 'refused', rule: r.rule, message: '' };
        }
        case 'not-found':
        case 'forbidden':
        case 'session-ended':
        case 'unreachable':
        case 'server-error':
          return r;
        default:
          return { kind: 'server-error' };
      }
    } finally {
      deadline.cancel();
    }
  };
}

/**
 * Create role over the BFF. The server requires an Idempotency-Key and does not store it (a repeat meets the live-name
 * rule), so every press sends a fresh one, as `personCreate` does. The body is built here, copied by name: the texts as
 * typed (the server's trim is the one rule), the codes sorted. The deadline covers the request alone: the page goes to the
 * new role, whose page reads it.
 */
export function roleCreate(caller: ApiCaller, newKey: () => string = () => crypto.randomUUID()): CreateRoleAction {
  return async (values) => {
    const deadline = startDeadline(ACTION_DEADLINES_MS.roleCreate);
    try {
      const body: CreateRoleInput = { name: values.name, description: values.description, permission_codes: [...values.permissionCodes].sort() };
      const r = await caller.call('CreateRole', {}, body, { signal: deadline.signal, idempotencyKey: newKey() });
      switch (r.kind) {
        case 'ok':
          return isRole(r.body) ? { kind: 'created', role: r.body } : { kind: 'server-error' };
        case 'refused': {
          if (r.violations === undefined || r.violations.length === 0) return r;
          const { fieldErrors, formErrors } = fieldErrorsFrom(r.violations, CREATE_ROLE_FIELDS);
          return { kind: 'invalid', fieldErrors, formErrors: [...new Set(formErrors)] };
        }
        case 'not-found':
        case 'forbidden':
        case 'session-ended':
        case 'unreachable':
        case 'server-error':
          return r;
        default:
          return { kind: 'server-error' };
      }
    } finally {
      deadline.cancel();
    }
  };
}

/**
 * Delete role over the BFF (roles-create-design.md §4). `DELETE`, no body and no key: a repeat after a committed delete is
 * refused, which is true. One deadline covers the request AND the GetRole re-read. The 204 is reported (`onDeleted`)
 * before the re-read is sent, so the page treats the role as deleted even when that re-read fails; a failed re-read still
 * resolves `deleted`. Every refusal is returned as sent and leaves the dialog with Close only: no lock cycle
 * is known for this operation, so passing contention is not told apart here.
 */
export function roleDelete(w: RoleDeleteWiring): DeleteRoleAction {
  return async () => {
    const deadline = startDeadline(ACTION_DEADLINES_MS.roleDelete);
    try {
      const r = await w.caller.call('DeleteRole', { id: w.id }, undefined, { signal: deadline.signal });
      if (r.kind !== 'ok') {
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
      const s = w.stamp();
      w.onDeleted(s);
      const again = await loadRole(readOf(w.caller), w.id, deadline.signal);
      if (again.kind === 'ok') await w.setRole(again.role, s);
      else w.onRereadFailed(again.kind, s);
      return { kind: 'deleted' };
    } finally {
      deadline.cancel();
    }
  };
}

/**
 * Save details over the BFF (roles-create-design.md §5): `UpdateRole` with the changed name and description only, no key (a
 * repeat finds nothing to change). One deadline covers the request AND the GetRole re-read. When the re-read fails, the 200
 * body is committed instead, so the heading agrees with the sentence, and the failure is the page's to show.
 */
export function roleDetailsSave(w: RoleDetailsWiring): SaveRoleDetailsAction {
  return async (changes) => {
    const deadline = startDeadline(ACTION_DEADLINES_MS.roleDetailsSave);
    const sent = w.stamp();
    try {
      const r = await w.caller.call('UpdateRole', { id: w.id }, changes, { signal: deadline.signal });
      if (r.kind !== 'ok') {
        switch (r.kind) {
          case 'refused':
            if (r.violations !== undefined && r.violations.length > 0) return { kind: 'invalid', ...fieldErrorsFrom(r.violations, ROLE_DETAIL_FIELDS) };
            return r;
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
      if (!isRole(r.body)) return { kind: 'server-error' };
      const s = w.stamp();
      const again = await loadRole(readOf(w.caller), w.id, deadline.signal);
      if (again.kind === 'ok') await w.setRole(again.role, s);
      else {
        await w.setRole(r.body, s, sent);
        w.onRereadFailed(again.kind, s, sent);
      }
      return { kind: 'saved', role: r.body, sentAsOf: sent };
    } finally {
      deadline.cancel();
    }
  };
}
