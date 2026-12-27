import { bffFetch, bffFetchBytes } from './transport';
import { bffPathFor } from './paths';
import { classify, type ApiFailure } from './problem';
import { operation, type FileOperationId, type SurfaceOperation } from './surface';
import { sessionEndedHref } from '../session';

// The ONE caller for /bff/api/* (b3b-design.md §6.1, §6.3, §7). It builds the path with bffPath, sends X-ERP-Session on
// every call (GET included), applies problem.ts, and runs the session handling:
// - 401 urn:erp:bff:session-ended → one navigation to /login?reason=session_ended&return_to=<path+search>, then every
//   call resolves `session-ended` (components render nothing for it);
// - 409 urn:erp:bff:session-changed → the FIRST in a document reloads it (a marker in sessionStorage says so); while that
//   reload is pending every further 409, and every later call, resolves `session-ended` silently and sends nothing
//   (copy RED M-3). A 409 in the document that reload produced → the fixed page (R2-4). A success clears the marker.
// Rule I-1: an operation that requires an Idempotency-Key and gets none throws in development and tests; in production
// it sends nothing and resolves `server-error`. A key is sent only when the operation requires one. No automatic retry.
// `file` is the same call for an operation that answers with a file: the same headers and session handling, and the bytes
// as they arrived. It reads two of the BFF's own problems before `classify`, which knows them only as `server-error`.

export type ApiResult = { kind: 'ok'; status: number; body: unknown } | ApiFailure;

/**
 * A file's answer. `too-large`: the BFF stopped reading a file over its limit. `no-answer`: the file didn't arrive in time,
 * or nothing answered at all.
 */
export type FileResult = { kind: 'ok'; bytes: ArrayBuffer; headers: Headers } | { kind: 'too-large' } | { kind: 'no-answer' } | Exclude<ApiFailure, { kind: 'unreachable' }>;

/** The file's size as the API stated it, passed on by the BFF (server/apiProxy.ts). */
const FILE_BYTES = 'x-file-bytes';
const FILE_TOO_LARGE = 'urn:erp:bff:file-too-large';
const UPSTREAM_TIMEOUT = 'urn:erp:bff:upstream-timeout';

export interface CallOptions {
  readonly idempotencyKey?: string;
  readonly signal?: AbortSignal;
  readonly query?: URLSearchParams;
  /** How long to wait, for an operation the server gives longer than the usual limit. It is the request's one timer: give no deadline `signal` beside it. */
  readonly limitMs?: number;
}

export interface MarkerStore {
  get(key: string): string | null | undefined;
  set(key: string, value: string): void;
  delete(key: string): void;
}

export interface CallerDeps {
  readonly sid: string;
  /** Full document load (never router.push). */
  readonly navigate: (url: string) => void;
  readonly reload: () => void;
  /** Called once when the second session change in a row must show the fixed page. */
  readonly onFixedError: () => void;
  /** The current path + search, for the return path. */
  readonly here: () => string;
  /** Survives the reload: sessionStorage in the browser. */
  readonly storage: MarkerStore;
  readonly development: boolean;
}

export const SESSION_CHANGED_MARKER = 'erp.session-changed-reload';

export interface ApiCaller {
  call(operationId: string, params?: Readonly<Record<string, string>>, body?: unknown, options?: CallOptions): Promise<ApiResult>;
  operation(op: SurfaceOperation, params?: Readonly<Record<string, string>>, body?: unknown, options?: CallOptions): Promise<ApiResult>;
  /** An operation that answers with a file. Any other operation doesn't compile, and throws. */
  file(operationId: FileOperationId, params: Readonly<Record<string, string>>, body: unknown, options?: Pick<CallOptions, 'signal'>): Promise<FileResult>;
}

export function createApiCaller(deps: CallerDeps): ApiCaller {
  let ended = false;
  let reloading = false;
  let fixed = false;

  const fault = (what: string) => {
    if (deps.development) console.error(`BFF call refused as a programming error: ${what}`);
  };

  async function run(op: SurfaceOperation, params: Readonly<Record<string, string>> = {}, body?: unknown, options: CallOptions = {}): Promise<ApiResult> {
    if (ended || reloading || fixed) return { kind: 'session-ended' };
    if (op.idempotencyKeyRequired && !options.idempotencyKey) {
      if (deps.development) throw new Error(`${op.method} ${op.template} requires an Idempotency-Key.`);
      return { kind: 'server-error' };
    }
    const path = bffPathFor(op, params) + (options.query && [...options.query.keys()].length ? `?${new URLSearchParams(options.query).toString()}` : '');
    const out = await bffFetch(path, requestInit(op, 'application/json', body, options.idempotencyKey), options.signal, options.limitMs);
    if (!out.ok) return { kind: 'unreachable' };
    const r = out.response;
    if (r.status >= 200 && r.status < 300) {
      deps.storage.delete(SESSION_CHANGED_MARKER);
      if (r.status === 204) return { kind: 'ok', status: 204, body: null };
      try {
        const text = await r.text();
        return { kind: 'ok', status: r.status, body: text === '' ? null : (JSON.parse(text) as unknown) };
      } catch {
        return { kind: 'server-error' };
      }
    }
    return failure(op, r);
  }

  function requestInit(op: SurfaceOperation, accept: string, body: unknown, idempotencyKey?: string): RequestInit {
    const headers: Record<string, string> = { accept, 'x-erp-session': deps.sid };
    if (op.method !== 'GET') headers['content-type'] = 'application/json';
    if (op.idempotencyKeyRequired && idempotencyKey) headers['idempotency-key'] = idempotencyKey;
    const init: RequestInit = { method: op.method, headers };
    if (op.method !== 'GET' && body !== undefined) init.body = JSON.stringify(body);
    return init;
  }

  async function file(operationId: FileOperationId, params: Readonly<Record<string, string>>, body: unknown, options: Pick<CallOptions, 'signal'> = {}): Promise<FileResult> {
    const op = operation(operationId);
    if (op.produces === undefined) throw new Error(`${op.method} ${op.template} doesn't answer with a file.`);
    if (ended || reloading || fixed) return { kind: 'session-ended' };
    const out = await bffFetchBytes(bffPathFor(op, params), requestInit(op, `${op.produces}, application/problem+json`, body), options.signal);
    if (!out.ok) return { kind: 'no-answer' };
    const r = out.response;
    if (r.status >= 200 && r.status < 300) {
      deps.storage.delete(SESSION_CHANGED_MARKER);
      // A 2xx of any other type isn't the file: nothing of it may be saved.
      if (mediaType(r) !== op.produces) return { kind: 'server-error' };
      // Nor is one of another size than the API stated, or of no stated size: a damaged file arrives as a 200 too.
      if (r.headers.get(FILE_BYTES) !== String(out.bytes.byteLength)) return { kind: 'server-error' };
      return { kind: 'ok', bytes: out.bytes, headers: r.headers };
    }
    const type = await problemType(r.clone());
    if (r.status === 502 && type === FILE_TOO_LARGE) return { kind: 'too-large' };
    if (r.status === 504 && type === UPSTREAM_TIMEOUT) return { kind: 'no-answer' };
    return failure(op, r);
  }

  /** A non-2xx answer as its result, after the session handling. */
  async function failure(op: SurfaceOperation, r: Response): Promise<Exclude<ApiFailure, { kind: 'unreachable' }>> {
    const c = await classify(r);
    if (c.kind === 'session-ended-navigate') {
      if (!ended) {
        ended = true;
        deps.navigate(sessionEndedHref(deps.here()));
      }
      return { kind: 'session-ended' };
    }
    if (c.kind === 'session-changed') {
      if (reloading || fixed) return { kind: 'session-ended' };
      if (deps.storage.get(SESSION_CHANGED_MARKER)) {
        fixed = true;
        deps.storage.delete(SESSION_CHANGED_MARKER);
        deps.onFixedError();
      } else {
        reloading = true;
        deps.storage.set(SESSION_CHANGED_MARKER, '1');
        deps.reload();
      }
      return { kind: 'session-ended' };
    }
    if (c.kind === 'server-error') {
      if ('fault' in c && c.fault) fault(`${r.status} ${op.method} ${op.template}`);
      return { kind: 'server-error', ...(c.ask === undefined ? {} : { ask: c.ask }) };
    }
    return c;
  }

  return {
    call: (operationId, params, body, options) => run(operation(operationId), params, body, options),
    operation: run,
    file,
  };
}

const mediaType = (r: Response) => (r.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();

/** The problem `type` of a non-2xx answer, or null when it isn't a problem. */
async function problemType(r: Response): Promise<string | null> {
  if (mediaType(r) !== 'application/problem+json') return null;
  try {
    const body: unknown = await r.json();
    const type = body && typeof body === 'object' ? (body as { type?: unknown }).type : null;
    return typeof type === 'string' ? type : null;
  } catch {
    return null;
  }
}
