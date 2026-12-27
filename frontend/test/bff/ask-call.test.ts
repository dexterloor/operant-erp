// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { askCalls } from '@/lib/ask/wired';
import { createApiCaller, type CallerDeps } from '@/lib/bff/apiCall';
import { classify } from '@/lib/bff/problem';

// Ask in the browser: how long a question waits, and what its refusals carry to the screen. Every other call's 20 s is pinned
// in stalled-body-client.test.ts, and every other refusal in client.test.ts.

const UNAVAILABLE = 'urn:erp:problem:ai-unavailable';
const USED_UP = 'urn:erp:problem:ai-capacity-exhausted';
const LIMIT = 'urn:erp:problem:too-many-attempts';
const MIDNIGHT = '2026-12-28T00:00:00+00:00';

const deps = (): CallerDeps => ({ sid: 's', navigate: vi.fn(), reload: vi.fn(), onFixedError: vi.fn(), here: () => '/overview', storage: new Map(), development: true });
const ask = () => askCalls(createApiCaller(deps()));
const problem = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/problem+json' } });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("Ask's refusals reach the caller", () => {
  const answerWith = (answer: () => Response) => {
    const spy = vi.fn<(u: string, init: RequestInit) => Promise<Response>>(async () => answer());
    vi.stubGlobal('fetch', spy);
    return spy;
  };

  // Fault: `failure()` rebuilding a server error as its kind alone.
  it.each([
    ['unavailable', { type: UNAVAILABLE }, { problem: 'ai-unavailable' }],
    ['used up', { type: USED_UP, resets_at: MIDNIGHT }, { problem: 'ai-capacity-exhausted', resetsAt: MIDNIGHT }],
    ['used up, with no reset time', { type: USED_UP }, { problem: 'ai-capacity-exhausted' }],
    ['used up, with a reset time nobody can read', { type: USED_UP, resets_at: 'soon' }, { problem: 'ai-capacity-exhausted' }],
  ])('%s', async (_n, body, want) => {
    answerWith(() => problem(503, body));
    expect(await ask().ask('q')).toStrictEqual({ kind: 'server-error', ask: want });
  });

  // Fault: the server's `detail` carried along with the problem.
  it('a `detail` in the answer is not carried', async () => {
    expect(await classify(problem(503, { type: UNAVAILABLE, detail: 'planted' }))).toStrictEqual({ kind: 'server-error', ask: { problem: 'ai-unavailable' } });
  });

  // Fault: a lost answer read as "Ask isn't available", or a member set to undefined, which every strict comparison would see.
  it.each([
    ['the generic answer', () => problem(502, { type: 'urn:erp:bff:server-error', status: 502 })],
    ['our server gave up waiting', () => problem(504, { type: 'urn:erp:bff:upstream-timeout', status: 504 })],
    ['our server sent nothing', () => problem(503, { type: 'urn:erp:bff:not-sent', status: 503 })],
    ['one of the two types under another status', () => problem(500, { type: UNAVAILABLE })],
    ["a 503 that isn't JSON", () => new Response('<html>', { status: 503, headers: { 'content-type': 'application/problem+json' } })],
  ])('%s is a plain server error', async (_n, answer) => {
    answerWith(answer);
    // Before the caller, which drops an empty member itself: a screen that asks `classify` directly has nothing to drop it.
    expect(await classify(answer())).toStrictEqual({ kind: 'server-error' });
    expect(await ask().ask('q')).toStrictEqual({ kind: 'server-error' });
  });

  // Fault: a 429's body dropped.
  it.each([
    ['with its reset time', { resets_at: MIDNIGHT }, { resetsAt: MIDNIGHT }],
    ['without one', {}, {}],
    ['with one nobody can read', { resets_at: '2026-12-28' }, {}],
  ])('a limit arrives with its rule and sentence, %s', async (_n, served, want) => {
    answerWith(() => problem(429, { type: LIMIT, rule: 'ask.person_day', message: 'You have asked 30 questions today.', detail: 'planted', ...served }));
    expect(await ask().ask('q')).toStrictEqual({ kind: 'rate-limited', limit: { rule: 'ask.person_day', message: 'You have asked 30 questions today.', ...want } });
  });

  // Fault: `limit` set on every 429, so that screens with a plain one see an empty sentence.
  it.each([
    ['no words', {}],
    ['a rule and no sentence', { rule: 'ask.person_day' }],
    ['a sentence and no rule', { message: 'm' }],
    ['a reset time alone', { resets_at: MIDNIGHT }],
  ])('a 429 with %s stays plain', async (_n, served) => {
    expect(await classify(problem(429, { type: LIMIT, ...served }))).toStrictEqual({ kind: 'rate-limited' });
  });

  // Faults: a second request after a failure; the question put in the address, where history and logs keep it.
  it('a question is sent once, in the body', async () => {
    const spy = answerWith(() => problem(502, { type: 'urn:erp:bff:server-error' }));
    await ask().ask('What needs reordering?');
    expect(spy).toHaveBeenCalledTimes(1);
    const [url, init] = spy.mock.calls[0]!;
    expect(url).toBe('/bff/api/ai/ask');
    expect(init.method).toBe('POST');
    expect(init.body).toBe(JSON.stringify({ question: 'What needs reordering?' }));
    expect(new Headers(init.headers).has('idempotency-key')).toBe(false);
  });

  it('the topics are read with a GET', async () => {
    const spy = answerWith(() => Response.json({ topics: ['items_to_reorder'] }));
    expect(await ask().topics()).toStrictEqual({ kind: 'ok', status: 200, body: { topics: ['items_to_reorder'] } });
    expect([spy.mock.calls[0]![0], spy.mock.calls[0]![1].method]).toEqual(['/bff/api/ai/topics', 'GET']);
  });
});

describe('a question waits 35 s in the browser, and nothing else does', () => {
  /** Our server answering after `ms`, and dropping the request when the browser gives up on it. */
  function answerAfter(ms: number, answer: () => Response) {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_u: string, init: RequestInit) =>
          new Promise<Response>((resolve, reject) => {
            setTimeout(() => resolve(answer()), ms);
            init.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
          }),
      ),
    );
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  /** What `call` resolves to, checked to come at `ms` and not before. Reading a body is real work, outside the fake clock. */
  async function settlesAt<T>(call: Promise<T>, ms: number): Promise<T> {
    let done = false;
    void call.then(() => (done = true));
    const settle = async () => {
      for (let i = 0; i < 50 && !done; i++) await new Promise((r) => setImmediate(r));
    };
    await vi.advanceTimersByTimeAsync(ms - 1);
    await settle();
    expect(done, `settled before ${ms} ms`).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await settle();
    expect(done, `still pending at ${ms} ms`).toBe(true);
    return call;
  }

  // Fault: the browser's 20 s left in place, at any step between the action and the timer.
  it('an answer at 25 s arrives', async () => {
    answerAfter(25_000, () => Response.json({ parts: [] }));
    expect(await settlesAt(ask().ask('q'), 25_000)).toStrictEqual({ kind: 'ok', status: 200, body: { parts: [] } });
  });

  // Fault: the action's figure at or below our server's 30 s, so that the browser gives up as the server's own answer arrives.
  it('our server giving up at 30 s arrives as its answer', async () => {
    answerAfter(30_000, () => problem(504, { type: 'urn:erp:bff:upstream-timeout', status: 504 }));
    expect(await settlesAt(ask().ask('q'), 30_000)).toStrictEqual({ kind: 'server-error' });
  });

  // Fault: no limit in the browser.
  it('no answer at all ends at 35 s', async () => {
    answerAfter(100_000, () => Response.json({}));
    expect(await settlesAt(ask().ask('q'), 35_000)).toStrictEqual({ kind: 'unreachable' });
  });

  // Fault: a deadline signal started beside the request's own limit: two timers for one wait.
  it('one timer runs while a question waits, and none after it', async () => {
    let finish: (r: Response) => void = () => {};
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => (finish = resolve))));
    const answer = ask().ask('q');
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(1);
    finish(Response.json({ parts: [] }));
    await answer;
    expect(vi.getTimerCount()).toBe(0);
  });

  // Fault: the longer limit made the default.
  it('the topics still end at 20 s', async () => {
    answerAfter(100_000, () => Response.json({}));
    expect(await settlesAt(ask().topics(), 20_000)).toStrictEqual({ kind: 'unreachable' });
  });
});
