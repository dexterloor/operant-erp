// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keyringFrom, newSessionPayload, sealSession } from '@/lib/bff/server/session';

// Ask through our server: how long it waits for an answer, and the two 503s that reach the browser. What every other
// operation gets is pinned in proxy.test.ts and stalled-body.test.ts; here it is only the other side of each exception.

const ORIGIN = 'https://localhost:3000';
const KEY = Buffer.from(Array.from({ length: 32 }, (_, i) => i + 1)).toString('base64url');
const UNAVAILABLE = 'urn:erp:problem:ai-unavailable';
const USED_UP = 'urn:erp:problem:ai-capacity-exhausted';
const MIDNIGHT = '2026-12-28T00:00:00+00:00';
const ASK = '/bff/api/ai/ask';
const TOPICS = '/bff/api/ai/topics';

let cookie = '';
let sid = '';
beforeEach(async () => {
  vi.stubEnv('ERP_API_BASE_URL', 'http://127.0.0.1:8082');
  vi.stubEnv('APP_PUBLIC_ORIGIN', ORIGIN);
  vi.stubEnv('BFF_SESSION_KEY', `k:${KEY}`);
  const p = newSessionPayload({ jwt: 'h.p.s', exp: Date.now() / 1000 + 3600, workspaceTyped: 'acme', timeZone: 'UTC' });
  sid = p.sid;
  cookie = `__Host-erp_session=${await sealSession(p, keyringFrom(`k:${KEY}`))}`;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function request(path: string): Request {
  const headers: Record<string, string> = { cookie, 'x-erp-session': sid, 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors' };
  if (path === TOPICS) return new Request(`${ORIGIN}${path}`, { headers });
  return new Request(`${ORIGIN}${path}`, { method: 'POST', headers: { ...headers, origin: ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ question: 'What needs reordering?' }) });
}

async function send(path: string): Promise<Response> {
  vi.resetModules();
  const { handleApiProxy } = await import('@/lib/bff/server/apiProxy');
  return handleApiProxy(request(path));
}

const raw = (status: number, body: string, type = 'application/problem+json') => new Response(body, { status, headers: { 'content-type': type } });
const problem = (status: number, body: unknown) => raw(status, JSON.stringify(body));
const answerWith = (answer: () => Response) => vi.stubGlobal('fetch', vi.fn(async () => answer()));

describe("Ask's two 503s are rebuilt, for AskAssistant alone", () => {
  // Fault: the whole body passed on. Everything planted here beside `type` and `resets_at` must be gone.
  const PLANTED = { title: 'planted title', status: 503, detail: 'planted detail', trace: 'planted trace', message: 'planted message', rule: 'planted' };

  it.each([
    ['switched off or not answering', { type: UNAVAILABLE, ...PLANTED }, { type: UNAVAILABLE }],
    ['the allowance used up', { type: USED_UP, ...PLANTED, resets_at: MIDNIGHT }, { type: USED_UP, resets_at: MIDNIGHT }],
    ['a reset time on the problem that has none', { type: UNAVAILABLE, resets_at: MIDNIGHT }, { type: UNAVAILABLE }],
  ])('%s: exactly its members', async (_n, served, want) => {
    answerWith(() => problem(503, served));
    const r = await send(ASK);
    expect(r.status).toBe(503);
    expect(r.headers.get('content-type')).toBe('application/problem+json');
    expect(r.headers.get('cache-control')).toBe('no-store, private');
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    const text = await r.text();
    expect(JSON.parse(text)).toStrictEqual(want);
    expect(text).not.toContain('planted');
  });

  // Fault: `resets_at` passed on unchecked.
  it.each(['soon', '2026-12-28', 1_798_416_000, null, { at: MIDNIGHT }])('a reset time of %j is left out, and the problem still arrives', async (resetsAt) => {
    answerWith(() => problem(503, { type: USED_UP, resets_at: resetsAt }));
    const r = await send(ASK);
    expect(r.status).toBe(503);
    expect(await r.json()).toStrictEqual({ type: USED_UP });
  });

  // Fault: the exception applied to every operation, or to everything under /ai/.
  it.each([TOPICS, '/bff/api/customers'])('either type from %s is still replaced', async (path) => {
    for (const type of [UNAVAILABLE, USED_UP]) {
      answerWith(() => problem(503, { type, detail: 'planted', resets_at: MIDNIGHT }));
      const r = await send(path);
      expect(r.status, type).toBe(502);
      expect(await r.json(), type).toStrictEqual({ type: 'urn:erp:bff:server-error', status: 502 });
    }
  });

  // Faults: another 5xx let through; the body read outside its own `try`, which would reject here instead of answering.
  it.each([
    ['a 500 under one of the two types', () => problem(500, { type: UNAVAILABLE })],
    ['a 502 under one of the two types', () => problem(502, { type: USED_UP, resets_at: MIDNIGHT })],
    ['a 503 of another type', () => problem(503, { type: 'urn:erp:problem:x', detail: 'planted' })],
    ["a 503 that claims to be this server's own", () => problem(503, { type: 'urn:erp:bff:not-sent' })],
    ['a 503 with no type', () => problem(503, { detail: 'planted' })],
    ["a 503 whose body isn't JSON", () => raw(503, '<html>planted</html>')],
    ['a 503 with an empty body', () => raw(503, '')],
    ['a 503 whose body is null', () => raw(503, 'null')],
    ['a 503 whose body is a string', () => raw(503, JSON.stringify(UNAVAILABLE))],
    ["a 503 that isn't a problem document", () => raw(503, JSON.stringify({ type: UNAVAILABLE }), 'application/json')],
  ])('%s becomes the generic answer', async (_n, answer) => {
    answerWith(answer);
    const r = await send(ASK);
    expect(r.status).toBe(502);
    expect(await r.json()).toStrictEqual({ type: 'urn:erp:bff:server-error', status: 502 });
  });

  // Fault: the limits (429) caught by the same rebuild, which would drop the sentence the panel shows.
  it('a limit passes with its rule, message and reset time', async () => {
    const served = { type: 'urn:erp:problem:too-many-attempts', rule: 'ask.person_day', message: 'You have asked 30 questions today.', resets_at: MIDNIGHT };
    answerWith(() => problem(429, served));
    const r = await send(ASK);
    expect(r.status).toBe(429);
    expect(await r.json()).toStrictEqual(served);
  });
});

describe('our server waits 30 s for AskAssistant, and 15 s for everything else', () => {
  /** An API that answers after `ms`, and drops the request when our server gives up on it. */
  function answerAfter(ms: number) {
    const spy = vi.fn(
      (_u: URL | string, init?: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          setTimeout(() => resolve(new Response('{"parts":[]}', { status: 200, headers: { 'content-type': 'application/json' } })), ms);
          init!.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        }),
    );
    vi.stubGlobal('fetch', spy);
    return spy;
  }

  /** Lets real work through (opening the cookie, reading a body), which the fake clock doesn't drive. */
  async function until(done: () => boolean) {
    while (!done()) await new Promise((r) => setImmediate(r));
  }

  /** Still waiting, once anything already on its way has had the chance to arrive. */
  async function expectPending(answer: () => Response | null) {
    for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
    expect(answer()).toBeNull();
  }

  /** Sends one request and returns once it has reached the API, with no time gone by on the fake clock. */
  async function sendAndWait(path: string, ms: number) {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const api = answerAfter(ms);
    let answer: Response | null = null;
    void send(path).then((r) => (answer = r));
    await until(() => api.mock.calls.length > 0);
    return { api, answer: () => answer };
  }

  // Fault: the 15 s limit left in place for a question.
  it('a question answered at 25 s arrives', async () => {
    const { answer, api } = await sendAndWait(ASK, 25_000);
    await vi.advanceTimersByTimeAsync(24_999);
    await expectPending(answer);
    await vi.advanceTimersByTimeAsync(1);
    await until(() => answer() !== null);
    expect(answer()!.status).toBe(200);
    expect(await answer()!.json()).toEqual({ parts: [] });
    expect(api).toHaveBeenCalledTimes(1);
  });

  // Fault: no limit at all, or one at or past the browser's 35 s, which would then answer first.
  it('a question not answered ends at 30 s, asked once', async () => {
    const { answer, api } = await sendAndWait(ASK, 60_000);
    await vi.advanceTimersByTimeAsync(29_999);
    await expectPending(answer);
    await vi.advanceTimersByTimeAsync(1);
    await until(() => answer() !== null);
    expect(answer()!.status).toBe(504);
    expect((await answer()!.json()).type).toBe('urn:erp:bff:upstream-timeout');
    expect(api).toHaveBeenCalledTimes(1);
  });

  // Fault: the longer limit given to every operation, or by path to everything under /ai/.
  it.each([TOPICS, '/bff/api/customers'])('%s still ends at 15 s', async (path) => {
    const { answer } = await sendAndWait(path, 60_000);
    await vi.advanceTimersByTimeAsync(14_999);
    await expectPending(answer);
    await vi.advanceTimersByTimeAsync(1);
    await until(() => answer() !== null);
    expect(answer()!.status).toBe(504);
  });
});
