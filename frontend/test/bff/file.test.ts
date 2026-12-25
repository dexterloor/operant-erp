import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApiCaller } from '@/lib/bff/apiCall';
import { bffFetchBytes } from '@/lib/bff/transport';

// `ApiCaller.file` and `bffFetchBytes`: a call whose answer is a file (csv-export-design.md §6; csv-export-red.md M-4). The
// session handling is `call`'s own; the bytes are never decoded; two of the BFF's problems are told apart from a plain 5xx.

const BYTES = Uint8Array.from([0xef, 0xbb, 0xbf, 0x61, 0xff]);
const file = (type = 'text/csv; charset=utf-8', status = 200) => new Response(BYTES, { status, headers: { 'content-type': type, 'content-disposition': 'attachment; filename="role-1.csv"', 'x-file-bytes': String(BYTES.byteLength) } });
const problem = (status: number, type: string, extra: object = {}) => new Response(JSON.stringify({ type, status, ...extra }), { status, headers: { 'content-type': 'application/problem+json' } });

const deps = (storage = new Map<string, string>()) => ({ sid: 'sid-1', navigate: vi.fn(), reload: vi.fn(), onFixedError: vi.fn(), here: () => '/admin/roles?archived=true', storage, development: true });
const answer = (...answers: (() => Response)[]) => {
  let i = 0;
  const spy = vi.fn<(u: string, init: RequestInit) => Promise<Response>>(async () => answers[Math.min(i++, answers.length - 1)]!());
  vi.stubGlobal('fetch', spy);
  return spy;
};
const ask = (d = deps()) => createApiCaller(d).file('CreateExport', {}, { resource: 'role', filters: {} });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('ApiCaller.file', () => {
  it('asks for the file type or a problem, with the session header and a JSON body; answers the bytes untouched and the headers', async () => {
    const spy = answer(() => file());
    const r = await ask();
    expect(r.kind).toBe('ok');
    if (r.kind !== 'ok') return;
    expect([...new Uint8Array(r.bytes)]).toEqual([...BYTES]);
    expect(r.headers.get('content-disposition')).toBe('attachment; filename="role-1.csv"');
    const [url, init] = spy.mock.calls[0]!;
    expect(url).toBe('/bff/api/exports');
    expect(init).toMatchObject({ method: 'POST', cache: 'no-store', credentials: 'same-origin', body: '{"resource":"role","filters":{}}' });
    const h = new Headers(init.headers);
    expect(Object.fromEntries(h)).toEqual({ accept: 'text/csv, application/problem+json', 'content-type': 'application/json', 'x-erp-session': 'sid-1' });
  });

  it.each(['application/json', 'text/html', 'text/csv-schema', ''])('a 200 of type "%s" is not the file: server-error, no bytes', async (type) => {
    answer(() => file(type));
    expect(await ask()).toEqual({ kind: 'server-error' });
  });

  // The stated size is compared with the bytes that arrived: a damaged file is a 200 of the right type (BK-73).
  const NAME = new TextEncoder().encode('é,日本\r\n');
  it.each([
    ['exact', BYTES, '5', 'ok'],
    ['exact, in bytes: a file whose letters take more than one', NAME, '11', 'ok'],
    ['its number of characters, not bytes', NAME, '6', 'server-error'],
    ['shorter than stated', BYTES, '6', 'server-error'],
    ['longer than stated', BYTES, '4', 'server-error'],
    ['no stated size', BYTES, null, 'server-error'],
  ] as const)('the size of the file: %s', async (_n, bytes, stated, kind) => {
    answer(() => new Response(bytes, { headers: { 'content-type': 'text/csv', ...(stated === null ? {} : { 'x-file-bytes': stated }) } }));
    expect((await ask()).kind).toBe(kind);
  });

  it.each([
    ['the BFF stopped at its size limit', 502, 'urn:erp:bff:file-too-large', { kind: 'too-large' }],
    ['the BFF stopped at its time limit', 504, 'urn:erp:bff:upstream-timeout', { kind: 'no-answer' }],
    ['any other BFF 502', 502, 'urn:erp:bff:server-error', { kind: 'server-error' }],
    ['not sent', 503, 'urn:erp:bff:not-sent', { kind: 'server-error' }],
    ['permission lost', 403, 'urn:erp:problem:permission-denied', { kind: 'forbidden' }],
    ['throttled', 429, 'urn:erp:problem:too-many-attempts', { kind: 'rate-limited' }],
  ])('%s', async (_n, status, type, want) => {
    answer(() => problem(status, type));
    expect(await ask()).toEqual(want);
  });

  it("a 409 keeps the server's rule and sentence", async () => {
    answer(() => problem(409, 'urn:erp:problem:business-rule-violated', { rule: 'export.too_many_rows', message: 'Too many.' }));
    expect(await ask()).toEqual({ kind: 'refused', rule: 'export.too_many_rows', message: 'Too many.' });
  });

  it('no response at all is no-answer', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('fetch failed'))));
    expect(await ask()).toEqual({ kind: 'no-answer' });
  });

  it('401: one navigation to sign-in with the way back; later calls of either kind send nothing', async () => {
    const spy = answer(() => problem(401, 'urn:erp:bff:session-ended'));
    const d = deps();
    const caller = createApiCaller(d);
    expect(await caller.file('CreateExport', {}, {})).toEqual({ kind: 'session-ended' });
    expect(d.navigate).toHaveBeenCalledTimes(1);
    expect(String(d.navigate.mock.calls[0]![0])).toContain('reason=session_ended');
    expect(await caller.file('CreateExport', {}, {})).toEqual({ kind: 'session-ended' });
    expect(await caller.call('ListRoles')).toEqual({ kind: 'session-ended' });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('409 session-changed: the page reloads once, as for any other call', async () => {
    answer(() => problem(409, 'urn:erp:bff:session-changed'));
    const d = deps();
    expect(await ask(d)).toEqual({ kind: 'session-ended' });
    expect(d.reload).toHaveBeenCalledTimes(1);
    expect(d.storage.size).toBe(1);
    // A file that arrives clears the marker, as any other success does.
    answer(() => file());
    await ask(deps(d.storage));
    expect(d.storage.size).toBe(0);
  });
});

describe('bffFetchBytes', () => {
  const pending = (p: Promise<unknown>) => {
    const state = { done: false };
    void p.then(() => (state.done = true));
    return state;
  };

  it('a file whose body stalls ends at 65 s, above the 60 s the BFF gives it; the other calls keep 20 s', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new ReadableStream<Uint8Array>({ start: (c) => c.enqueue(BYTES) }), { headers: { 'content-type': 'text/csv' } })));
    const p = bffFetchBytes('/bff/api/exports', { method: 'POST' });
    const state = pending(p);
    await vi.advanceTimersByTimeAsync(64_999);
    expect(state.done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await p).toEqual({ ok: false, kind: 'unreachable' });
  });

  it('a file that arrived is held once, beside a response with no body; a problem keeps its body to be read', async () => {
    answer(() => file(), () => problem(409, 'urn:erp:problem:business-rule-violated', { rule: 'r' }));
    const ok = await bffFetchBytes('/bff/api/exports');
    if (!ok.ok) throw new Error('no answer');
    expect([...new Uint8Array(ok.bytes)]).toEqual([...BYTES]);
    expect(ok.response.body).toBeNull();
    expect(ok.response.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    const refused = await bffFetchBytes('/bff/api/exports');
    if (!refused.ok) throw new Error('no answer');
    expect(await refused.response.json()).toMatchObject({ rule: 'r' });
  });

  it("the caller's signal ends it sooner, and a path off this server is refused", async () => {
    const stop = new AbortController();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new ReadableStream<Uint8Array>({ start: (c) => c.enqueue(BYTES) }))));
    const p = bffFetchBytes('/bff/api/exports', {}, stop.signal);
    stop.abort();
    expect(await p).toEqual({ ok: false, kind: 'unreachable' });
    await expect(bffFetchBytes('https://example.com/bff/')).rejects.toThrow();
  });
});
