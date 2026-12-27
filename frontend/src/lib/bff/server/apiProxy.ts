import 'server-only';
import { isInstant } from '../../format/dates';
import { apiBaseOrigin, apiFetch } from './apiClient';
import { NO_STORE, bffProblem, isBffProblem, readRequestBody, refuseCrossSiteMutation, unsentProblem } from './origin';
import { clearedSessionCookie, cookieValue, tokenOf, unsealSession } from './session';
import { allOperations, proxyAllowlist, serverOperation } from './surface';

// The authenticated proxy, /bff/api/[...path] (bff-auth-note.md D-4.2, R1-D4, R1-D5, R1-D6, R1-§6.1, R2-1; b3b-design.md
// §5 items 9–13). Order, each refusal making no API call:
//   1. an incoming `x-middleware-subrequest` → 404 (the proxy never relies on middleware having run);
//   2. X-ERP-Session missing, `Sec-Fetch-Mode: navigate`, or a cross-site `Sec-Fetch-Site` → 403 request-refused;
//   3. a write: the Origin / JSON wrapper → 403 / 415;
//   4. the raw path: every segment non-empty, not `.`/`..`, free of `% / \ @ :` and control characters, and method +
//      `/api/v1/` + segments equal to an allowlist template (record ids in `{…}` places) → else 404 not-routable;
//   5. the cookie: none → 401 session-ended; one that does not open or has passed its sealed exp → 401 session-ended
//      and the cookie deleted;
//   6. X-ERP-Session ≠ the cookie's sid → 409 session-changed.
// Then one apiFetch with the session's bearer; if it refuses before sending (configuration, or a call it cannot build)
// → 503 not-sent, zero API calls. The answer keeps its status, Content-Type, Content-Disposition and body;
// a file's Content-Length goes on as X-File-Bytes, because Next never relays Content-Length and compresses CSV: without it the
// browser couldn't tell a cut file from a whole one. Set-Cookie / WWW-Authenticate and every other upstream header are dropped; Location is rewritten from /api/v1/… to
// /bff/api/… (Content-Location dropped). An API 401 becomes 401 session-ended WITHOUT deleting the cookie. A 5xx, or
// an error whose body is not a problem document, becomes the BFF's generic problem (L-2); the one exception is
// AskAssistant's two 503s, rebuilt from their type and reset time alone (`askProblem`). Every answer: no-store, private,
// X-Content-Type-Options: nosniff (code RED L-3).
// Code RED hardening: a session key that cannot be read → 503 not-sent, zero API calls (L-1; config-refusal); a request body over
// 1 MiB → 413, one not arrived in 10 s → 408 (L-2, origin.ts); a 1xx or 3xx answer → 502, whatever its body, since the
// proxy never relays a redirect; 204/205 carry no body (L-4); an absolute Location on the configured API origin is
// rewritten like a relative one, any other origin dropped (L-6).

const notRoutable = () => bffProblem(404, 'urn:erp:bff:not-routable');
const refused = () => bffProblem(403, 'urn:erp:bff:request-refused');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const BAD_SEGMENT = /[%/\\@:\u0000-\u001f\u007f]/;
const PREFIX = '/bff/api/';

interface Route {
  readonly operationId: string;
  readonly params: Record<string, string>;
}

/** The allowlisted operation a method + raw path names, or null. */
function route(method: string, rawPath: string): Route | null {
  if (!rawPath.startsWith(PREFIX)) return null;
  const segments = rawPath.slice(PREFIX.length).split('/');
  for (const s of segments) {
    if (s === '' || s === '.' || s === '..' || BAD_SEGMENT.test(s)) return null;
  }
  const allowed = new Set(proxyAllowlist().map((r) => `${r.method} ${r.template}`));
  for (const [operationId, op] of Object.entries(allOperations())) {
    if (op.method !== method || !allowed.has(`${op.method} ${op.template}`)) continue;
    const parts = op.template.replace(/^\/api\/v1\//, '').split('/');
    if (parts.length !== segments.length) continue;
    const params: Record<string, string> = {};
    let match = true;
    for (let i = 0; i < parts.length && match; i++) {
      const t = parts[i]!;
      const s = segments[i]!;
      if (t.startsWith('{') && t.endsWith('}')) {
        if (UUID.test(s)) params[t.slice(1, -1)] = s;
        else match = false;
      } else if (t !== s) match = false;
    }
    if (match) return { operationId, params };
  }
  return null;
}

function sessionEnded(deleteCookie: boolean): Response {
  const r = bffProblem(401, 'urn:erp:bff:session-ended');
  if (deleteCookie) r.headers.set('set-cookie', clearedSessionCookie());
  return r;
}

export async function handleApiProxy(request: Request): Promise<Response> {
  const r = await proxied(request);
  r.headers.set('x-content-type-options', 'nosniff');
  return r;
}

async function proxied(request: Request): Promise<Response> {
  const h = request.headers;
  if (h.has('x-middleware-subrequest')) return notRoutable();
  const site = h.get('sec-fetch-site');
  if (!h.get('x-erp-session') || h.get('sec-fetch-mode') === 'navigate' || (site !== null && site !== 'same-origin')) return refused();
  const method = request.method.toUpperCase();
  if (method !== 'GET') {
    const r = refuseCrossSiteMutation(request);
    if (r) return r;
  }
  const url = new URL(request.url);
  const target = route(method, url.pathname);
  if (target === null) return notRoutable();

  const value = cookieValue(request);
  if (value === undefined) return sessionEnded(false);
  let session: Awaited<ReturnType<typeof unsealSession>>;
  try {
    session = await unsealSession(value);
  } catch {
    // The keyring could not be read (unset or malformed BFF_SESSION_KEY): the BFF's problem, never Next's raw 500. No API
    // call has been made, so it is 503 not-sent. Nothing else goes in this try.
    return unsentProblem();
  }
  if (session === null) return sessionEnded(true);
  if (h.get('x-erp-session') !== session.sid) return bffProblem(409, 'urn:erp:bff:session-changed');

  const key = h.get('idempotency-key');
  let bytes: Uint8Array<ArrayBuffer> | undefined;
  if (method !== 'GET') {
    const read = await readRequestBody(request);
    if ('refused' in read) return read.refused;
    bytes = read.bytes;
  }
  let upstream: Response;
  try {
    upstream = await apiFetch(target.operationId, {
      token: tokenOf(session),
      params: target.params,
      query: new URLSearchParams(url.search),
      rawBody: bytes === undefined ? undefined : { bytes, contentType: h.get('content-type') },
      idempotencyKey: key === null ? undefined : key,
    });
  } catch {
    // Not sent: apiFetch throws only before it sends (apiClient.ts). Nothing that runs after apiFetch goes in this try.
    // The screens still read any 5xx as server-error (problem.ts); only the server's answer is exact here.
    return unsentProblem();
  }
  return translate(upstream, target.operationId);
}

async function translate(upstream: Response, operationId: string): Promise<Response> {
  const status = upstream.status;
  const type = upstream.headers.get('content-type');
  const isProblem = (type ?? '').includes('application/problem+json');
  if (status === 401) return sessionEnded(false);
  if (status >= 500) {
    // apiFetch's own 504 / 502 are already BFF problems; any other upstream 5xx body is replaced (L-2).
    if (isBffProblem(upstream)) return upstream;
    const ask = operationId === 'AskAssistant' && status === 503 && isProblem ? await askProblem(upstream) : null;
    return ask ?? bffProblem(502, 'urn:erp:bff:server-error');
  }
  if (status < 200 || (status >= 300 && status < 400)) return bffProblem(502, 'urn:erp:bff:server-error');
  if (status >= 300 && !isProblem) return bffProblem(502, 'urn:erp:bff:server-error');
  const headers = new Headers({ 'cache-control': NO_STORE });
  if (type) headers.set('content-type', type);
  const disposition = upstream.headers.get('content-disposition');
  if (disposition) headers.set('content-disposition', disposition);
  const length = upstream.headers.get('content-length');
  if (serverOperation(operationId).produces !== undefined && upstream.ok && length !== null) headers.set('x-file-bytes', length);
  const location = proxiedLocation(upstream.headers.get('location'));
  if (location !== null) headers.set('location', location);
  return new Response(status === 204 || status === 205 ? null : upstream.body, { status, headers });
}

/**
 * AskAssistant's 503 when it is one of the two the panel has words for, or null. Rebuilt, never passed on: exactly `type`, and
 * for a used-up allowance `resets_at` when it is a usable time. The upstream's `detail` stays here, as for any 5xx. It reads the
 * body in its own `try`: `translate` runs outside the proxy's, so a body that isn't JSON would otherwise end as Next's raw 500.
 */
async function askProblem(upstream: Response): Promise<Response | null> {
  let body: unknown;
  try {
    body = await upstream.json();
  } catch {
    return null;
  }
  if (typeof body !== 'object' || body === null) return null;
  const { type, resets_at: resetsAt } = body as { type?: unknown; resets_at?: unknown };
  if (type !== 'urn:erp:problem:ai-unavailable' && type !== 'urn:erp:problem:ai-capacity-exhausted') return null;
  const until = type === 'urn:erp:problem:ai-capacity-exhausted' && isInstant(resetsAt) ? { resets_at: resetsAt } : {};
  return new Response(JSON.stringify({ type, ...until }), { status: 503, headers: { 'content-type': 'application/problem+json', 'cache-control': NO_STORE } });
}

/**
 * An API Location as a /bff/api/ path, or null (dropped). Every form is parsed against the configured API origin
 * (b3b-followup C-5a, I-1), so a relative `/api/v1/…`, an absolute URL and a scheme-relative `//host/…` all meet the same
 * checks: same origin, no credentials, under /api/v1/, never /api/v1/auth/ — and dot segments (`..`, `%2e%2e`) are
 * normalised BEFORE the auth check. A dot-free relative reference (`users/x`) resolves against the origin root, not the
 * request URI, so it lands outside /api/v1/ and is dropped: fail-safe.
 */
function proxiedLocation(location: string | null): string | null {
  if (!location) return null;
  let u: URL;
  let base: string;
  try {
    base = apiBaseOrigin();
    u = new URL(location, base);
  } catch {
    return null;
  }
  if (u.origin !== base || u.username !== '' || u.password !== '' || !u.pathname.startsWith('/api/v1/')) return null;
  const path = u.pathname + u.search;
  if (path.startsWith('/api/v1/auth/')) return null;
  return `/bff/api/${path.slice('/api/v1/'.length)}`;
}
