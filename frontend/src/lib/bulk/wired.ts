import type { ApiCaller } from '../bff/apiCall';
import { ACTION_DEADLINES_MS, startDeadline } from '../bff/deadline';
import { bulkResourceOf } from '../bff/surface';
import type { BulkMode, BulkResult, BulkRunAction } from './results';

// One bulk run over the BFF (b3b-design.md §9.5). The resource comes from the list's own operation, never typed (G-3), and
// the key is the selection's, sent unchanged. The BFF stops waiting for the API before this deadline does, and answers 504:
// that is a `server-error` whose key is kept, so pressing again waits for the first run and shows its result.

/** A 200's counts, or null when they can't be an answer to `sent` ids. */
export function countsOf(body: unknown, sent: number): { requested: number; applied: number } | null {
  if (body === null || typeof body !== 'object') return null;
  const { requested, applied } = body as { requested?: unknown; applied?: unknown };
  if (typeof requested !== 'number' || typeof applied !== 'number' || !Number.isInteger(applied)) return null;
  return requested === sent && applied >= 0 && applied <= requested ? { requested, applied } : null;
}

/** The run of one list (`ListItems`, …) in one mode. */
export function bulkRun(caller: ApiCaller, mode: BulkMode, list: string): BulkRunAction {
  const resource = bulkResourceOf(list);
  return async (ids, idempotencyKey): Promise<BulkResult> => {
    const deadline = startDeadline(ACTION_DEADLINES_MS.bulkRun);
    try {
      const body = { resource, ids };
      const options = { idempotencyKey, signal: deadline.signal };
      // Each operation by its literal name: the held-key check reads the names from the source.
      const r = await (mode === 'delete' ? caller.call('CreateBulkArchival', {}, body, options) : caller.call('CreateBulkRestoration', {}, body, options));
      switch (r.kind) {
        case 'ok': {
          const counts = r.status === 200 ? countsOf(r.body, ids.length) : null;
          return counts === null ? { kind: 'server-error' } : { kind: 'done', ...counts };
        }
        case 'refused':
        case 'key-expired':
        case 'not-found':
        case 'forbidden':
        case 'session-ended':
        case 'unreachable':
          return r;
        default:
          // `server-error`, and any kind the bar has no words for (a 429).
          return { kind: 'server-error' };
      }
    } finally {
      deadline.cancel();
    }
  };
}
