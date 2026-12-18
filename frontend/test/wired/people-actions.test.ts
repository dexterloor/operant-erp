import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadPerson, loadUsers } from '@/lib/people/load';
import { personActions } from '@/lib/people/wired';
import { readOf } from '@/lib/bff/reads';
import { operation } from '@/lib/bff/surface';
import { ACTION_DEADLINES_MS } from '@/lib/bff/deadline';
import { ID, SID, empty, json, later, problem, refused, stubFetch, testCaller, user } from './harness';

// b3b-design.md §9.1 (Delete / Restore person), §10 (the re-read), §6.2 R-2 item 2 (T-R2: the 30 s action deadline),
// §7 rule I-1 (T-I1 per wired write). Every answer is shaped as the backend serves it.

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const wiring = () => {
  const order: string[] = [];
  // Resolves a little later, like a commit: the action must not resolve before it (the caller contract).
  const setPerson = vi.fn(async (p: unknown) => {
    order.push(`set:${(p as { archived_at: string | null }).archived_at ?? 'live'}`);
    await new Promise((r) => setTimeout(r, 5));
    order.push('committed');
  });
  const actions = personActions({ caller: testCaller(), id: ID, setPerson });
  return { actions, setPerson, order };
};

describe('loadUsers / loadPerson — the pure loaders (§10)', () => {
  it('ListUsers: the live view by default, `archived=true` for the Archived view; the served items', async () => {
    const calls = stubFetch([json(200, { items: [user()], next_cursor: null, previous_cursor: null, tenant_has_rows: true }), json(200, { items: [], next_cursor: null, previous_cursor: null, tenant_has_rows: true })]);
    const read = readOf(testCaller());
    expect(await loadUsers(read, false)).toEqual({ kind: 'ok', users: [user()] });
    expect(await loadUsers(read, true)).toEqual({ kind: 'ok', users: [] });
    expect(calls.map((c) => c.url)).toEqual(['/bff/api/users', '/bff/api/users?archived=true']);
    expect(calls[0]!.headers.get('x-erp-session')).toBe(SID);
  });

  it('a body that is not a list is server-error; each failure kind passes through', async () => {
    stubFetch([json(200, { nope: true }), problem(403, 'permission-denied'), problem(404, 'not-found'), json(503, {})]);
    const read = readOf(testCaller());
    expect(await loadUsers(read, false)).toEqual({ kind: 'server-error' });
    expect(await loadPerson(read, ID)).toEqual({ kind: 'forbidden' });
    expect(await loadPerson(read, ID)).toEqual({ kind: 'not-found' });
    expect(await loadPerson(read, ID)).toEqual({ kind: 'server-error' });
  });
});

/**
 * The deadline T-R2 names (§6.2 R-2 item 2), typed here on purpose. Advancing the fake clock by
 * `ACTION_DEADLINES_MS.personAction` instead would move with the table, so a 20 s deadline would pass as well.
 */
const THIRTY_SECONDS = 30_000;
/** The per-request limit (§6.2 R-2 item 1), typed here for the same reason. */
const TWENTY_SECONDS = 20_000;

describe('Delete person (DeleteUser) — §9.1', () => {
  it('the configured Delete / Restore person deadline is the 30 s T-R2 names', () => {
    expect(ACTION_DEADLINES_MS.personAction).toBe(THIRTY_SECONDS);
  });

  it('204, then re-reads GetUser (a deleted person answers 200 with archived_at), sets it, THEN resolves deleted', async () => {
    const calls = stubFetch([empty(204), json(200, user({ archived_at: '2026-10-28T10:00:00Z' }))]);
    const w = wiring();
    const result = await w.actions.deletePerson();
    w.order.push('resolved');
    // FE-R8 (s3-fer8-red.md M-3; moved deliberately from `{ kind: 'deleted' }`): the result carries the re-read person.
    expect(result).toEqual({ kind: 'deleted', person: user({ archived_at: '2026-10-28T10:00:00Z' }) });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([`DELETE /bff/api/users/${ID}`, `GET /bff/api/users/${ID}`]);
    expect(calls[0]!.headers.get('idempotency-key')).toBeNull();
    expect(calls[0]!.body).toBeNull();
    expect(w.order).toEqual(['set:2026-10-28T10:00:00Z', 'committed', 'resolved']);
  });

  it('T-P1 (FE-R8): 204, then a re-read answering a LIVE person (restored in between): resolves deleted with that person, after setPerson', async () => {
    stubFetch([empty(204), json(200, user({ display_name: 'Renamed Person' }))]);
    const w = wiring();
    const result = await w.actions.deletePerson();
    w.order.push('resolved');
    expect(result).toEqual({ kind: 'deleted', person: user({ display_name: 'Renamed Person' }) });
    expect(w.setPerson).toHaveBeenCalledWith(user({ display_name: 'Renamed Person' }));
    expect(w.order).toEqual(['set:live', 'committed', 'resolved']);
  });

  it('a refusal is the server sentence, verbatim; nothing is re-read', async () => {
    const calls = stubFetch([refused('app_user.last_owner', 'They are the last owner.')]);
    const w = wiring();
    expect(await w.actions.deletePerson()).toEqual({ kind: 'refused', rule: 'app_user.last_owner', message: 'They are the last owner.' });
    expect(calls).toHaveLength(1);
    expect(w.setPerson).not.toHaveBeenCalled();
  });

  it.each([
    [problem(403, 'permission-denied'), 'forbidden'],
    [problem(404, 'not-found'), 'not-found'],
    [json(500, {}), 'server-error'],
    [problem(429, 'too-many-attempts'), 'server-error'],
  ] as const)('a failed request maps to its kind (%#)', async (reply, kind) => {
    stubFetch([reply]);
    expect((await wiring().actions.deletePerson()).kind).toBe(kind);
  });

  it('204 but the re-read fails: still deleted, and the failure travels in the result for the page to take over (FE-R1, L-2); a 401 re-read does not take over', async () => {
    for (const [reread, failure] of [
      [json(500, {}), 'server-error'],
      [problem(403, 'permission-denied'), 'forbidden'],
      [problem(404, 'not-found'), 'not-found'],
    ] as const) {
      stubFetch([empty(204), reread]);
      const v = wiring();
      expect(await v.actions.deletePerson()).toEqual({ kind: 'deleted', pageTookOver: failure });
      expect(v.setPerson).not.toHaveBeenCalled();
    }
    stubFetch([empty(204), new Response(JSON.stringify({ type: 'urn:erp:bff:session-ended', title: 'x', status: 401 }), { status: 401, headers: { 'content-type': 'application/problem+json' } })]);
    const v = wiring();
    expect(await v.actions.deletePerson()).toEqual({ kind: 'deleted' });
    expect(v.setPerson).not.toHaveBeenCalled();
  });

  it('T-R2: the request answers (after 15 s) and the re-read hangs → the action resolves at 30 s, not at the re-read\'s own 20 s limit', async () => {
    vi.useFakeTimers();
    stubFetch([later(15_000, () => empty(204)), 'hang']);
    const w = wiring();
    let done: unknown = null;
    void w.actions.deletePerson().then((r) => (done = r));
    await vi.advanceTimersByTimeAsync(THIRTY_SECONDS - 1);
    expect(done).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toEqual({ kind: 'deleted', pageTookOver: 'unreachable' });
    expect(w.setPerson).not.toHaveBeenCalled();
  });

  // A lone request never reaches the 30 s action deadline: the request's own 20 s limit (`transport.ts`) passes first
  // (b3b-design.md §14 T-R2, amended 2026-10-29, D-24). Measured 2026-10-30: this used to advance 30 s in one step
  // and so could not tell which bound ended it.
  it('T-R2: the request itself hangs → unreachable at the request\'s own 20 s limit, the first bound to pass (the dialog then says R1-3: we can\'t tell)', async () => {
    vi.useFakeTimers();
    stubFetch(['hang']);
    let done: unknown = null;
    void wiring().actions.deletePerson().then((r) => (done = r));
    await vi.advanceTimersByTimeAsync(TWENTY_SECONDS - 1);
    expect(done).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toEqual({ kind: 'unreachable' });
  });
});

describe('Restore person (RestoreUser) — §9.1', () => {
  it('POST …/restoration with no body; the served 200 person is set before restored resolves', async () => {
    const restored = user({ is_active: false });
    const calls = stubFetch([json(200, restored)]);
    const w = wiring();
    const result = await w.actions.restorePerson();
    w.order.push('resolved');
    expect(result).toEqual({ kind: 'restored', person: restored });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([`POST /bff/api/users/${ID}/restoration`]);
    expect(calls[0]!.body).toBeNull();
    expect(w.order).toEqual(['set:live', 'committed', 'resolved']);
  });

  it('a refusal (app_user.email_taken) is the server sentence', async () => {
    stubFetch([refused('app_user.email_taken', 'Someone else now uses that email.')]);
    expect(await wiring().actions.restorePerson()).toEqual({ kind: 'refused', rule: 'app_user.email_taken', message: 'Someone else now uses that email.' });
  });

  it('a 200 that is not a person is server-error', async () => {
    stubFetch([json(200, { nope: 1 })]);
    expect(await wiring().actions.restorePerson()).toEqual({ kind: 'server-error' });
  });
});

describe('T-I1 — the key header is sent exactly when the wired write requires it', () => {
  it.each([
    ['DeleteUser', () => wiring().actions.deletePerson(), [empty(204), json(200, user())]],
    ['RestoreUser', () => wiring().actions.restorePerson(), [json(200, user())]],
    ['UpdateUser', () => wiring().actions.renamePerson('Ada King'), [json(200, user({ display_name: 'Ada King' }))]],
    ['UpdateUser', () => wiring().actions.switchPerson(false), [json(200, user({ is_active: false }))]],
  ] as const)('%s', async (opId, run, replies) => {
    const calls = stubFetch([...replies]);
    await run();
    expect(calls[0]!.headers.has('idempotency-key')).toBe(operation(opId).idempotencyKeyRequired);
  });
});

// Edit person, rename only (edit-person-rename-design.md T-2 as corrected by edit-person-rename-red.md H-1, M-4, L-1).
describe('Edit person (UpdateUser, rename only) — T-2', () => {
  const ARCHIVED = "This person's account has been deleted, so it can't be changed.";

  it('PATCH /users/{id} with a body whose keys are exactly display_name, the name AS TYPED (no client trim); the 200 is committed with no second read', async () => {
    const calls = stubFetch([json(200, user({ display_name: 'Ada King' }))]);
    const { actions, setPerson, order } = wiring();
    const r = await actions.renamePerson('  Ada King ');
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([`PATCH /bff/api/users/${ID}`]);
    const body = JSON.parse(calls[0]!.body!) as Record<string, unknown>;
    expect(Object.keys(body)).toEqual(['display_name']);
    expect(body).toEqual({ display_name: '  Ada King ' });
    expect(r).toEqual({ kind: 'saved', person: user({ display_name: 'Ada King' }), sentAsOf: 0 });
    expect(setPerson).toHaveBeenCalledTimes(1);
    expect(setPerson.mock.calls[0]![0]).toEqual(user({ display_name: 'Ada King' }));
    expect(order).toEqual(['set:live', 'committed']);
  });

  it('sentAsOf is the stamp taken when the PATCH was sent, and goes to setPerson with the body', async () => {
    stubFetch([json(200, user({ display_name: 'Ada King' }))]);
    let n = 6;
    const setPerson = vi.fn(async () => {});
    const actions = personActions({ caller: testCaller(), id: ID, setPerson, stamp: () => ++n });
    expect(await actions.renamePerson('Ada King')).toMatchObject({ kind: 'saved', sentAsOf: 7 });
    expect(setPerson).toHaveBeenCalledWith(user({ display_name: 'Ada King' }), 7);
  });

  it('422 with a /display_name entry → invalid on the field, verbatim; other pointers at form level', async () => {
    stubFetch([
      problem(422, 'validation-failed', { errors: [{ pointer: '/display_name', code: 'too_long', message: 'A name can be at most 100 characters.' }] }),
      problem(422, 'validation-failed', { errors: [{ pointer: '/display_name', code: 'blank', message: 'Enter a name.' }, { pointer: '', code: 'x', message: 'Something else.' }] }),
    ]);
    const { actions, setPerson } = wiring();
    expect(await actions.renamePerson('x'.repeat(101))).toEqual({ kind: 'invalid', fieldErrors: { display_name: 'A name can be at most 100 characters.' }, formErrors: [] });
    expect(await actions.renamePerson(' ')).toEqual({ kind: 'invalid', fieldErrors: { display_name: 'Enter a name.' }, formErrors: ['Something else.'] });
    expect(setPerson).not.toHaveBeenCalled();
  });

  it('a 422 with no well-formed errors[] → refused, as sent', async () => {
    stubFetch([problem(422, 'validation-failed')]);
    const r = await wiring().actions.renamePerson('Ada King');
    expect(r.kind).toBe('refused');
  });

  it('409 app_user.is_archived → re-reads GetUser, commits the deleted person, THEN resolves refused-archived with the server sentence', async () => {
    const calls = stubFetch([refused('app_user.is_archived', ARCHIVED), json(200, user({ archived_at: '2026-12-15T03:00:00Z' }))]);
    const { actions, order } = wiring();
    expect(await actions.renamePerson('Ada King')).toEqual({ kind: 'refused-archived', message: ARCHIVED });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([`PATCH /bff/api/users/${ID}`, `GET /bff/api/users/${ID}`]);
    expect(order).toEqual(['set:2026-12-15T03:00:00Z', 'committed']);
  });

  it('other 409s (contention, actor inactive) → refused, verbatim; nothing re-read, nothing set', async () => {
    const calls = stubFetch([refused('transaction.contention', 'Someone else was changing this. Try again.'), refused('user_role.actor_is_inactive', 'Your account is switched off.')]);
    const { actions, setPerson } = wiring();
    expect(await actions.renamePerson('Ada King')).toEqual({ kind: 'refused', rule: 'transaction.contention', message: 'Someone else was changing this. Try again.' });
    expect(await actions.renamePerson('Ada King')).toEqual({ kind: 'refused', rule: 'user_role.actor_is_inactive', message: 'Your account is switched off.' });
    expect(calls).toHaveLength(2);
    expect(setPerson).not.toHaveBeenCalled();
  });

  it.each([
    ['403', () => problem(403, 'permission-denied'), 'forbidden'],
    ['404', () => problem(404, 'not-found'), 'not-found'],
    ['5xx', () => json(503, {}), 'server-error'],
    ['a 200 that is not a person', () => json(200, { id: ID }), 'server-error'],
  ] as const)('%s → %s', async (_n, reply, kind) => {
    stubFetch([reply()]);
    expect((await wiring().actions.renamePerson('Ada King')).kind).toBe(kind);
  });

  it('a thrown fetch → unreachable', async () => {
    stubFetch([() => {
      throw new TypeError('fetch failed');
    }]);
    expect((await wiring().actions.renamePerson('Ada King')).kind).toBe('unreachable');
  });

  it('401 → session-ended', async () => {
    stubFetch([new Response(JSON.stringify({ type: 'urn:erp:bff:session-ended', title: 'x', status: 401 }), { status: 401, headers: { 'content-type': 'application/problem+json' } })]);
    expect((await wiring().actions.renamePerson('Ada King')).kind).toBe('session-ended');
  });
});

// Switching an account off and on (person-switch-design.md Revision 1 C2-2, T2-4).
describe('Switch a person off / on (UpdateUser, is_active only) — T2-4', () => {
  const ARCHIVED = "This person's account has been deleted, so it can't be changed.";

  it.each([false, true])('is_active %s: one PATCH whose body keys are exactly is_active; the 200 is committed before it resolves, with the stamp, and no second read', async (isActive) => {
    const served = user({ is_active: isActive });
    const calls = stubFetch([json(200, served)]);
    const order: string[] = [];
    let n = 6;
    const setPerson = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 5));
      order.push('committed');
    });
    const actions = personActions({ caller: testCaller(), id: ID, setPerson, stamp: () => ++n });
    const r = await actions.switchPerson(isActive);
    order.push('resolved');
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([`PATCH /bff/api/users/${ID}`]);
    const body = JSON.parse(calls[0]!.body!) as Record<string, unknown>;
    expect(Object.keys(body)).toEqual(['is_active']);
    expect(body).toEqual({ is_active: isActive });
    expect(r).toEqual({ kind: 'switched', person: served, sentAsOf: 7 });
    expect(setPerson).toHaveBeenCalledTimes(1);
    expect(setPerson).toHaveBeenCalledWith(served, 7);
    expect(order).toEqual(['committed', 'resolved']);
  });

  it('409 app_user.is_archived → reads the person again and commits them when deleted; the refusal comes back as sent', async () => {
    const calls = stubFetch([refused('app_user.is_archived', ARCHIVED), json(200, user({ archived_at: '2026-12-15T03:00:00Z' }))]);
    const { actions, setPerson, order } = wiring();
    expect(await actions.switchPerson(false)).toEqual({ kind: 'refused', rule: 'app_user.is_archived', message: ARCHIVED });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([`PATCH /bff/api/users/${ID}`, `GET /bff/api/users/${ID}`]);
    expect(setPerson.mock.calls[0]).toEqual([user({ archived_at: '2026-12-15T03:00:00Z' })]);
    expect(order).toEqual(['set:2026-12-15T03:00:00Z', 'committed']);
  });

  it('409 app_user.is_archived, but the read answers a live person or fails → the refusal as sent, nothing committed', async () => {
    for (const again of [json(200, user()), json(500, {})]) {
      stubFetch([refused('app_user.is_archived', ARCHIVED), again]);
      const { actions, setPerson } = wiring();
      expect(await actions.switchPerson(true)).toEqual({ kind: 'refused', rule: 'app_user.is_archived', message: ARCHIVED });
      expect(setPerson).not.toHaveBeenCalled();
    }
  });

  it('any other 409 → refused, verbatim; nothing read again, nothing committed', async () => {
    const calls = stubFetch([refused('app_user.last_owner', 'They are the last owner.')]);
    const { actions, setPerson } = wiring();
    expect(await actions.switchPerson(false)).toEqual({ kind: 'refused', rule: 'app_user.last_owner', message: 'They are the last owner.' });
    expect(calls).toHaveLength(1);
    expect(setPerson).not.toHaveBeenCalled();
  });

  it.each([
    ['403', () => problem(403, 'permission-denied'), 'forbidden'],
    ['404', () => problem(404, 'not-found'), 'not-found'],
    ['429', () => problem(429, 'too-many-attempts'), 'server-error'],
    ['5xx', () => json(503, {}), 'server-error'],
    ['a 200 that is not a person', () => json(200, { id: ID }), 'server-error'],
  ] as const)('%s → %s, nothing committed', async (_n, reply, kind) => {
    stubFetch([reply()]);
    const { actions, setPerson } = wiring();
    expect((await actions.switchPerson(false)).kind).toBe(kind);
    expect(setPerson).not.toHaveBeenCalled();
  });
});
