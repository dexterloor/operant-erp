import { afterEach, describe, expect, it, vi } from 'vitest';
import { ACTION_DEADLINES_MS } from '@/lib/bff/deadline';
import type { Read, ReadFailure, ReadRequest } from '@/lib/bff/reads';
import { loadSettings } from '@/lib/settings/load';
import { settingsActions } from '@/lib/settings/wired';
import { json, problem, refused, stubFetch, testCaller } from '../wired/harness';

// Workspace settings (settings-design.md Revision 1 R1-2, T-1): the three served strings, or the read failed. A malformed answer
// never becomes a name. T-2 (R1-4): Save's one request and every answer to it.

const SETTINGS = { display_name: 'Acme Trading Ltd', workspace: 'acme', default_currency_code: 'PHP' };
const answering = (body: unknown): Read => async () => ({ kind: 'ok', body });

describe('loadSettings (T-1)', () => {
  it('accepts the three strings as served', async () => {
    expect(await loadSettings(answering(SETTINGS))).toEqual({ kind: 'ok', settings: SETTINGS });
  });

  it.each(Object.keys(SETTINGS))('refuses an answer whose %s is missing or not a string', async (key) => {
    const missing: Record<string, unknown> = { ...SETTINGS };
    delete missing[key];
    expect(await loadSettings(answering(missing))).toEqual({ kind: 'server-error' });
    for (const value of [null, 12, {}]) expect(await loadSettings(answering({ ...SETTINGS, [key]: value }))).toEqual({ kind: 'server-error' });
  });

  it.each([[null], ['acme'], [[]]])('refuses a body that is no settings object: %j', async (body) => {
    expect(await loadSettings(answering(body))).toEqual({ kind: 'server-error' });
  });

  it.each<ReadFailure>(['unreachable', 'server-error', 'forbidden', 'not-found', 'session-ended'])('passes a failed read through as it came: %s', async (kind) => {
    expect(await loadSettings(async () => ({ kind }))).toEqual({ kind });
  });

  it('sends one request, GetSettings, with the signal it was given', async () => {
    const calls: [string, ReadRequest | undefined][] = [];
    const { signal } = new AbortController();
    await loadSettings(async (operation, request) => {
      calls.push([operation, request]);
      return { kind: 'ok', body: SETTINGS };
    }, signal);
    expect(calls).toHaveLength(1);
    expect(calls[0]![0]).toBe('GetSettings');
    expect(calls[0]![1]?.signal).toBe(signal);
  });
});

describe('renameSettings (T-2)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  const rename = (name: string) => settingsActions(testCaller()).renameSettings(name);

  it('PATCH /settings with exactly the name as typed, spaces kept, and no key; the answer is the 200 body', async () => {
    const calls = stubFetch([json(200, { ...SETTINGS, display_name: 'Acme' })]);
    expect(await rename('  Acme ')).toEqual({ kind: 'saved', settings: { ...SETTINGS, display_name: 'Acme' } });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(['PATCH /bff/api/settings']);
    expect(JSON.parse(calls[0]!.body!)).toEqual({ display_name: '  Acme ' });
    expect(calls[0]!.headers.has('idempotency-key')).toBe(false);
  });

  it('a 422 on /display_name goes to the field as sent; on anything else, to the form', async () => {
    stubFetch([
      problem(422, 'validation-failed', { errors: [{ pointer: '/display_name', code: 'too_long', message: 'A workspace name can be at most 100 characters.' }] }),
      problem(422, 'validation-failed', { errors: [{ pointer: '/workspace', code: 'unknown_field', message: 'This field is not accepted.' }] }),
    ]);
    expect(await rename('x')).toEqual({ kind: 'invalid', fieldErrors: { display_name: 'A workspace name can be at most 100 characters.' }, formErrors: [] });
    expect(await rename('x')).toEqual({ kind: 'invalid', fieldErrors: {}, formErrors: ['This field is not accepted.'] });
  });

  it('a 409 keeps the server’s sentence', async () => {
    stubFetch([refused('transaction.contention', 'Someone else was changing this. Nothing was saved; try again.')]);
    expect(await rename('x')).toEqual({ kind: 'refused', rule: 'transaction.contention', message: 'Someone else was changing this. Nothing was saved; try again.' });
  });

  it.each([
    ['403', () => problem(403, 'permission-denied'), 'forbidden'],
    ['401', () => new Response(JSON.stringify({ type: 'urn:erp:bff:session-ended', title: 'x', status: 401 }), { status: 401, headers: { 'content-type': 'application/problem+json' } }), 'session-ended'],
    ['404', () => problem(404, 'not-found'), 'server-error'],
    ['429', () => problem(429, 'too-many-attempts'), 'server-error'],
    ['5xx', () => json(503, {}), 'server-error'],
    ['a 200 of the wrong shape', () => json(200, { display_name: 'Acme' }), 'server-error'],
  ] as const)('%s → %s', async (_, reply, kind) => {
    stubFetch([reply()]);
    expect(await rename('x')).toEqual({ kind });
  });

  it('no answer in 30 s → unreachable', async () => {
    expect(ACTION_DEADLINES_MS.settingsSave).toBe(30_000);
    vi.useFakeTimers();
    stubFetch(['hang']);
    const done = vi.fn();
    void rename('x').then(done);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(done).toHaveBeenCalledWith({ kind: 'unreachable' });
  });
});
