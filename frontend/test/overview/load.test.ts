import { describe, expect, it } from 'vitest';
import type { Read, ReadFailure, ReadRequest } from '@/lib/bff/reads';
import { loadReorderSummary } from '@/lib/overview/load';

// Overview O-1 test 7 (overview-design.md Revision 1 §3.1, §5): the one number is a whole number from 0 up, or the read failed.
// A malformed answer is never shown as a count, and never as "Nothing needs reordering".

const answering = (body: unknown): Read => async () => ({ kind: 'ok', body });

describe('loadReorderSummary', () => {
  it.each([0, 1, 12])('accepts %s', async (n) => {
    expect(await loadReorderSummary(answering({ items_below_reorder_point: n }))).toEqual({ kind: 'ok', count: n });
  });

  it.each([
    ['a negative number', { items_below_reorder_point: -1 }],
    ['a fraction', { items_below_reorder_point: 1.5 }],
    ['a string', { items_below_reorder_point: '12' }],
    ['null', { items_below_reorder_point: null }],
    ['a missing field', {}],
    ['a null body', null],
  ])('refuses %s as a server error', async (_, body) => {
    expect(await loadReorderSummary(answering(body))).toEqual({ kind: 'server-error' });
  });

  it.each<ReadFailure>(['unreachable', 'server-error', 'forbidden', 'not-found', 'session-ended'])('passes a failed read through as it came: %s', async (kind) => {
    expect(await loadReorderSummary(async () => ({ kind }))).toEqual({ kind });
  });

  it('sends one request, GetReorderSummary, with the signal it was given', async () => {
    const calls: [string, ReadRequest | undefined][] = [];
    const { signal } = new AbortController();
    await loadReorderSummary(async (operation, request) => {
      calls.push([operation, request]);
      return { kind: 'ok', body: { items_below_reorder_point: 0 } };
    }, signal);
    expect(calls).toHaveLength(1);
    expect(calls[0]![0]).toBe('GetReorderSummary');
    expect(calls[0]![1]?.signal).toBe(signal);
  });
});
