import type { ApiCaller } from '../bff/apiCall';
import { ACTION_DEADLINES_MS, startDeadline } from '../bff/deadline';
import type { Forbidden, Refused, ServerError, SessionEnded, Unreachable } from '../results';
import type { BulkKeyExpired } from './results';
import { countsOf } from './wired';

// One role given to several people over the BFF. It isn't one of `bulkRun`'s modes: it has no resource, its answer carries a
// third fact, and its key belongs to the role chosen as well as to the people.

/** 200: how many people were named, how many were given the role, and whether the role by itself shows both kinds of price. */
export interface RolesGiven {
  kind: 'done';
  requested: number;
  applied: number;
  marginExposure: boolean;
}

/** `unreachable` and `server-error` are the lost answers: the role may have been given. */
export type BulkRoleResult = RolesGiven | BulkKeyExpired | Refused | Forbidden | SessionEnded | Unreachable | ServerError;
export type BulkRoleRun = (roleId: string, userIds: readonly string[]) => Promise<BulkRoleResult>;

/** An answer that says the role wasn't given, without a sentence of the server's to show. */
const REFUSED_SILENTLY: Refused = { kind: 'refused', rule: '', message: '' };

/**
 * The run of ONE open dialog, so for one set of people. Each role has one key for as long as the run is kept: the same role
 * again shows the first result instead of running twice, and another role is another request. Make a new run for each dialog:
 * an old key would replay an old result after somebody had taken the role away again.
 */
export function bulkRoleRun(caller: ApiCaller, newKey: () => string = () => crypto.randomUUID()): BulkRoleRun {
  const keys = new Map<string, string>();
  return async (roleId, userIds) => {
    const idempotencyKey = keys.get(roleId) ?? newKey();
    keys.set(roleId, idempotencyKey);
    const deadline = startDeadline(ACTION_DEADLINES_MS.bulkRun);
    try {
      const r = await caller.call('CreateBulkRoleAssignment', {}, { role_id: roleId, user_ids: userIds }, { idempotencyKey, signal: deadline.signal });
      switch (r.kind) {
        case 'ok': {
          const counts = r.status === 200 ? countsOf(r.body, userIds.length) : null;
          const marginExposure = (r.body as { margin_exposure?: unknown } | null)?.margin_exposure;
          return counts === null || typeof marginExposure !== 'boolean' ? { kind: 'server-error' } : { kind: 'done', ...counts, marginExposure };
        }
        // Neither was carried out, and calling it a lost answer would hold the person to this role for no reason.
        case 'not-found':
        case 'rate-limited':
          return REFUSED_SILENTLY;
        default:
          return r;
      }
    } finally {
      deadline.cancel();
    }
  };
}
