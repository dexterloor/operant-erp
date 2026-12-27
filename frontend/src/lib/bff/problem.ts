import { isInstant } from '../format/dates';
import type { AskProblem, Forbidden, NotFound, RateLimited, Refused, ServerError, SessionEnded, Unreachable, Violation } from '../results';

// Pure: a /bff/api/* response → its result kind (b3b-design.md §6.3, keyed on problem `type`, never on status alone).
// Two members are instructions for apiCall rather than results: `session-ended-navigate` (go to /login, then resolve
// `session-ended`) and `session-changed` (reload once, then the fixed page). `fault: true` marks a server-error that can
// only come from a programming mistake (a refused route, a missing key), for a development console line.

export interface KeyExpired {
  kind: 'key-expired';
}

export type Classified =
  | { kind: 'session-ended-navigate' }
  | { kind: 'session-changed' }
  | Forbidden
  | NotFound
  | Refused
  | KeyExpired
  | RateLimited
  | (ServerError & { fault?: true });

export type ApiFailure = SessionEnded | Forbidden | NotFound | Refused | KeyExpired | RateLimited | ServerError | Unreachable;

const P = 'urn:erp:problem:';
const B = 'urn:erp:bff:';

interface ProblemBody {
  type?: unknown;
  rule?: unknown;
  message?: unknown;
  errors?: unknown;
  current?: unknown;
  resets_at?: unknown;
}

const str = (x: unknown) => (typeof x === 'string' ? x : '');

/**
 * A 422's `errors[]` as violations (Revision 7 A-19 item 3): in order, string-only entries, each PROJECTED to exactly
 * pointer/code/message — a served `hint` or `payload` is never carried.
 */
function violationsOf(errors: unknown): Violation[] {
  if (!Array.isArray(errors)) return [];
  const out: Violation[] = [];
  for (const e of errors as unknown[]) {
    if (!e || typeof e !== 'object') continue;
    const { pointer, code, message } = e as { pointer?: unknown; code?: unknown; message?: unknown };
    if (typeof pointer === 'string' && typeof code === 'string' && typeof message === 'string') out.push({ pointer, code, message });
  }
  return out;
}

/** A served `resets_at` as an optional member. A time that can't be shown is left out: the date formatter throws on one. */
const resetsAtOf = (body: ProblemBody): { resetsAt?: string } => (isInstant(body.resets_at) ? { resetsAt: body.resets_at } : {});

/** Which of Ask's two problems a 503 is, or undefined. The proxy lets these two through for `AskAssistant` alone. */
function askProblemOf(status: number, body: ProblemBody | null): AskProblem | undefined {
  if (status !== 503 || body === null) return undefined;
  if (body.type === `${P}ai-unavailable`) return { problem: 'ai-unavailable' };
  if (body.type === `${P}ai-capacity-exhausted`) return { problem: 'ai-capacity-exhausted', ...resetsAtOf(body) };
  return undefined;
}

/** A 429's own words, when it has them: only Ask's limits do. */
function limitOf(body: ProblemBody): RateLimited['limit'] {
  const rule = str(body.rule);
  const message = str(body.message);
  return rule === '' || message === '' ? undefined : { rule, message, ...resetsAtOf(body) };
}

async function bodyOf(response: Response): Promise<ProblemBody | null> {
  if (!(response.headers.get('content-type') ?? '').includes('application/problem+json')) return null;
  try {
    const b: unknown = await response.json();
    return b && typeof b === 'object' ? (b as ProblemBody) : null;
  } catch {
    return null;
  }
}

/** Classifies a non-2xx answer from the proxy. */
export async function classify(response: Response): Promise<Classified> {
  const body = await bodyOf(response);
  const status = response.status;
  if (status >= 500) {
    const ask = askProblemOf(status, body);
    return { kind: 'server-error', ...(ask === undefined ? {} : { ask }) };
  }
  if (body === null) return { kind: 'server-error', fault: true };
  const type = str(body.type);
  switch (status) {
    case 401:
      return type === `${B}session-ended` ? { kind: 'session-ended-navigate' } : { kind: 'server-error', fault: true };
    case 403:
      if (type === `${P}permission-denied`) return { kind: 'forbidden' };
      return { kind: 'server-error', fault: true };
    case 404:
      if (type === `${P}not-found`) return { kind: 'not-found' };
      return { kind: 'server-error', fault: true };
    case 409:
      if (type === `${B}session-changed`) return { kind: 'session-changed' };
      if (type === `${P}business-rule-violated`) return { kind: 'refused', rule: str(body.rule), message: str(body.message) };
      // GR-2 H-1: a key conflict and a stale record each carry their own discriminator (both keep an empty message). Stock
      // ST-3a-1: a stale record also carries the served `current`, raw; its caller checks it.
      if (type === `${P}idempotency-key-conflict`) return { kind: 'refused', rule: str(body.rule), message: '', problem: 'idempotency-key-conflict' };
      if (type === `${P}stale-record`) return { kind: 'refused', rule: str(body.rule), message: '', problem: 'stale-record', ...(body.current === undefined ? {} : { current: body.current }) };
      return { kind: 'server-error', fault: true };
    case 422: {
      if (type !== `${P}validation-failed`) return { kind: 'server-error', fault: true };
      const first = Array.isArray(body.errors) ? (body.errors[0] as { pointer?: unknown; code?: unknown; message?: unknown } | undefined) : undefined;
      if (first && first.pointer === '#Idempotency-Key' && first.code === 'key_expired') return { kind: 'key-expired' };
      // `rule` and `message` stay the first served entry's, exactly as before; `violations` is set only here (a 409 has none).
      return { kind: 'refused', rule: str(first?.code), message: str(first?.message), violations: violationsOf(body.errors) };
    }
    case 429: {
      const limit = limitOf(body);
      return { kind: 'rate-limited', ...(limit === undefined ? {} : { limit }) };
    }
    default:
      // 405, 406, 412, 415, 428 and anything unlisted (final RED L-4).
      return { kind: 'server-error', fault: true };
  }
}
