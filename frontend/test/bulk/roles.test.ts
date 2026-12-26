import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ACTION_DEADLINES_MS } from '@/lib/bff/deadline';
import { bulkMaxIds } from '@/lib/bff/surface';
import { bulkRoleRun } from '@/lib/bulk/roles';
import { json, problem, refused, stubFetch, testCaller, type Reply } from '../wired/harness';

// One role given to several people over the BFF: what it sends, which key goes with it, and what each answer becomes.

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const IDS = ['u1', 'u2'];
const mint = () => {
  let n = 0;
  return () => `key-${++n}`;
};
const answer = (over: Record<string, unknown> = {}) => ({ requested: 2, applied: 2, margin_exposure: false, ...over });
const send = async (reply: Reply) => {
  stubFetch([reply]);
  return bulkRoleRun(testCaller(), mint())('r1', IDS);
};

describe('give a role — the request', () => {
  it('the role and the people in order; one key for each role, the same one when it is tried again', async () => {
    const calls = stubFetch(Array.from({ length: 4 }, () => json(200, answer())));
    const run = bulkRoleRun(testCaller(), mint());
    for (const role of ['r1', 'r1', 'r2', 'r1']) await run(role, IDS);
    expect(calls.map((c) => [c.method, c.url, c.headers.get('idempotency-key')])).toEqual(['key-1', 'key-1', 'key-2', 'key-1'].map((k) => ['POST', '/bff/api/bulk/role-assignments', k]));
    expect(calls.map((c) => JSON.parse(c.body!) as unknown)).toEqual(['r1', 'r1', 'r2', 'r1'].map((role_id) => ({ role_id, user_ids: IDS })));
  });

  it('another run has other keys', async () => {
    const calls = stubFetch([json(200, answer()), json(200, answer())]);
    await bulkRoleRun(testCaller())('r1', IDS);
    await bulkRoleRun(testCaller())('r1', IDS);
    expect(calls[0]!.headers.get('idempotency-key')).toBeTruthy();
    expect(calls[1]!.headers.get('idempotency-key')).not.toBe(calls[0]!.headers.get('idempotency-key'));
  });

  it('the limit on the list is the one the API publishes for this request', () => {
    const api = JSON.parse(readFileSync(join(__dirname, '../../../contracts/openapi.json'), 'utf8')) as { components: { schemas: Record<string, { properties: Record<string, { maxItems?: number }> }> } };
    expect(api.components.schemas['BulkRoleAssignment.CreateBulkRoleAssignmentInput']!.properties.user_ids!.maxItems).toBe(bulkMaxIds());
  });
});

describe('give a role — the answers', () => {
  it('the counts and the price fact', async () => {
    expect(await send(json(200, answer({ applied: 1, margin_exposure: true })))).toEqual({ kind: 'done', requested: 2, applied: 1, marginExposure: true });
  });
  it('a 200 whose counts don’t fit, or without the price fact, is a server error', async () => {
    for (const body of [null, answer({ requested: 3 }), answer({ applied: 3 }), answer({ margin_exposure: undefined }), answer({ margin_exposure: 'false' })]) {
      expect(await send(json(200, body)), JSON.stringify(body)).toEqual({ kind: 'server-error' });
    }
  });
  it('a 409 and a 422 are refusals with the server’s sentence; a 404 and a 429 are refusals without one', async () => {
    expect(await send(refused('bulk.contention', 'Try again.'))).toMatchObject({ kind: 'refused', message: 'Try again.' });
    expect(await send(problem(422, 'validation-failed', { errors: [{ pointer: '/role_id', code: 'unknown', message: 'No such role.' }] }))).toMatchObject({ kind: 'refused', message: 'No such role.' });
    expect(await send(problem(404, 'not-found'))).toMatchObject({ kind: 'refused', message: '' });
    expect(await send(problem(429, 'rate-limited'))).toMatchObject({ kind: 'refused', message: '' });
  });
  it('a 403, a key past its day and a 5xx keep their kinds', async () => {
    expect(await send(problem(403, 'permission-denied'))).toEqual({ kind: 'forbidden' });
    expect(await send(problem(422, 'validation-failed', { errors: [{ pointer: '#Idempotency-Key', code: 'key_expired', message: 'x' }] }))).toEqual({ kind: 'key-expired' });
    expect(await send(json(504, {}))).toEqual({ kind: 'server-error' });
  });
  it('no answer within the deadline is unreachable; an answer leaves no timer running', async () => {
    vi.useFakeTimers();
    stubFetch(['hang', json(200, answer())]);
    const run = bulkRoleRun(testCaller(), mint());
    const p = run('r1', IDS);
    await vi.advanceTimersByTimeAsync(ACTION_DEADLINES_MS.bulkRun);
    expect(await p).toEqual({ kind: 'unreachable' });
    expect((await run('r1', IDS)).kind).toBe('done');
    expect(vi.getTimerCount()).toBe(0);
  });
});
