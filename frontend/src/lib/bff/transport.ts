import { ACTION_DEADLINES_MS } from './deadline';

// The ONE browser fetch (b3b-design.md §6.1, §6.2 rule R-2 item 1; guard G-1 from C3). Same-origin `/bff/` paths only,
// `credentials: 'same-origin'`, `cache: 'no-store'`, and a limit built from setTimeout + AbortController: 20 s for a text
// answer (above the BFF's 15 s) unless the caller gives another, `ACTION_DEADLINES_MS.listExport` for a file (above the BFF's 60 s). It never throws on a failed request, never maps a status and never navigates: callers do that.
// The limit and the caller's signal cover the response headers AND the whole body (code RED M-1): the body is read here,
// inside the timed section, and handed back as a buffered Response, so a body that stalls ends as `unreachable` at the
// first bound to pass, never as a hang or a `server-error`. Both forms below share that one section (`timed`). A file that
// arrived is handed back beside a Response with no body, not copied into it.

export const CLIENT_TIMEOUT_MS = 20_000;

export type RawOutcome = { readonly ok: true; readonly response: Response } | { readonly ok: false; readonly kind: 'unreachable' };

/** As `RawOutcome`, with the body's bytes exactly as they arrived. On a 2xx they are only here: `response` has no body. */
export type BytesOutcome = { readonly ok: true; readonly response: Response; readonly bytes: ArrayBuffer } | { readonly ok: false; readonly kind: 'unreachable' };

/**
 * One request to the web app's own server. An abort (the limit, or the caller's signal) or a network error is `unreachable`.
 * Text bodies only (b3b-followup C-5a, R-3): the body is decoded as UTF-8 and rebuilt, which would drop a file's
 * byte-order mark and corrupt any other encoding. A file goes through `bffFetchBytes`.
 */
export async function bffFetch(path: string, init: RequestInit = {}, signal?: AbortSignal, limitMs: number = CLIENT_TIMEOUT_MS): Promise<RawOutcome> {
  const out = await timed(path, init, signal, limitMs, (response) => response.text());
  return out.ok ? { ok: true, response: out.response } : out;
}

/** One request that answers with a file. The bytes are never decoded: what the server sent is what the caller gets. */
export async function bffFetchBytes(path: string, init: RequestInit = {}, signal?: AbortSignal): Promise<BytesOutcome> {
  const out = await timed(path, init, signal, ACTION_DEADLINES_MS.listExport, (response) => response.arrayBuffer());
  return out.ok ? { ok: true, response: out.response, bytes: out.body } : out;
}

type Timed<T> = { readonly ok: true; readonly response: Response; readonly body: T } | { readonly ok: false; readonly kind: 'unreachable' };

/** The request and the whole body under one limit and the caller's signal. */
async function timed<T extends string | ArrayBuffer>(path: string, init: RequestInit, signal: AbortSignal | undefined, limitMs: number, read: (response: Response) => Promise<T>): Promise<Timed<T>> {
  if (!path.startsWith('/bff/') || path.startsWith('//')) throw new Error(`${path} is not a path on the web app's server.`);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), limitMs);
  const onAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  try {
    const response = await fetch(path, { ...init, credentials: 'same-origin', cache: 'no-store', signal: controller.signal });
    const body = await readWithin(response, controller.signal, read);
    const empty = response.status === 204 || response.status === 205 || response.status === 304 || (response.ok && typeof body !== 'string');
    return { ok: true, response: new Response(empty ? null : body, { status: response.status, headers: response.headers }), body };
  } catch {
    return { ok: false, kind: 'unreachable' };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

/** The body, read by `read`, rejecting the moment `signal` aborts (whether or not the platform's reader honours it). */
async function readWithin<T>(response: Response, signal: AbortSignal, read: (response: Response) => Promise<T>): Promise<T> {
  let onAbort = () => {};
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(new DOMException('The time limit passed.', 'AbortError'));
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  });
  aborted.catch(() => {});
  try {
    return await Promise.race([read(response), aborted]);
  } catch (e) {
    void response.body?.cancel().catch(() => {});
    throw e;
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}
