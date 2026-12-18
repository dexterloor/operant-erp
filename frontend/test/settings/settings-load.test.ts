import { describe, expect, it } from 'vitest';
import type { Read, ReadFailure, ReadRequest } from '@/lib/bff/reads';
import { loadSettings } from '@/lib/settings/load';

// Workspace settings (settings-design.md Revision 1 R1-2, T-1): the three served strings, or the read failed. A malformed answer
// never becomes a name.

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
