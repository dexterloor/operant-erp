import { describe, expect, it } from 'vitest';
import type { Read, ReadAnswer, ReadFailure, ReadRequest } from '@/lib/bff/reads';
import { loadOverview, loadReorderSuggestions, loadReorderSummary, SLOW_LIST_MS } from '@/lib/overview/load';
import { listBody, suggestion, suggestions } from './suggestions';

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

// Overview O-2 test 4 (overview-o2-build-brief.md §5, §10): the list is read whole and counted, so part of a list, or a row the
// page can't show whole, makes all of it unusable.
describe('loadReorderSuggestions (test 4)', () => {
  const without = (key: string) => Object.fromEntries(Object.entries(suggestion()).filter(([k]) => k !== key));

  it('accepts a served list as it came, in its order, with its quantities still text', async () => {
    const rows = [suggestion(3), suggestion(1), suggestion(2)];
    expect(await loadReorderSuggestions(answering(listBody(rows)))).toEqual({ kind: 'ok', rows, tenantHasRows: true });
    expect(await loadReorderSuggestions(answering(listBody([], { tenant_has_rows: false })))).toEqual({ kind: 'ok', rows: [], tenantHasRows: false });
  });

  it.each([
    ['no supplier, no terms', { preferred_supplier: null, lead_time_days: null, unit_cost: null, currency_code: null }],
    ['a supplier without an entry for the item', { lead_time_days: null, unit_cost: null, currency_code: null }],
    ['a lead time of 0', { lead_time_days: 0 }],
  ])('accepts %s', async (_, over) => {
    expect((await loadReorderSuggestions(answering(listBody([suggestion(1, over)])))).kind).toBe('ok');
  });

  it.each<[string, unknown]>([
    ['a next page', listBody([suggestion()], { next_cursor: 'abc' })],
    ['no next_cursor at all', { items: [suggestion()], previous_cursor: null, tenant_has_rows: true }],
    ['no items', { next_cursor: null, previous_cursor: null, tenant_has_rows: true }],
    ['items that are not a list', { ...listBody([]), items: {} }],
    ['no tenant_has_rows', { items: [suggestion()], next_cursor: null, previous_cursor: null }],
    ['a null body', null],
  ])('refuses %s', async (_, body) => {
    expect(await loadReorderSuggestions(answering(body))).toEqual({ kind: 'unusable' });
  });

  it.each<[string, unknown]>([
    ['a null row', null],
    ['no id', without('id')],
    ['no item', without('inventory_item')],
    ['an item without a SKU', { ...suggestion(), inventory_item: { id: 'x', name: 'x' } }],
    ['an item without a name', { ...suggestion(), inventory_item: { id: 'x', sku: 'x' } }],
    ['an item without an id', { ...suggestion(), inventory_item: { sku: 'x', name: 'x' } }],
    ...['qty_on_hand_total', 'qty_on_order', 'reorder_point', 'reorder_quantity', 'suggested_quantity'].flatMap((k): [string, unknown][] => [
      [`no ${k}`, without(k)],
      [`${k} as a number`, { ...suggestion(), [k]: 4 }],
    ]),
    ['no unit', without('unit_of_measure_code')],
    ['an unknown unit', { ...suggestion(), unit_of_measure_code: 'PAIR' }],
    ['no supplier member', without('preferred_supplier')],
    ['a supplier without a name', { ...suggestion(), preferred_supplier: { id: 'x' } }],
    ['a supplier without an id', { ...suggestion(), preferred_supplier: { name: 'x' } }],
    ['a cost without its currency', { ...suggestion(), currency_code: null }],
    ['a currency without a cost', { ...suggestion(), unit_cost: null }],
    ['a cost without a lead time', { ...suggestion(), lead_time_days: null }],
    ['a lead time alone', { ...suggestion(), unit_cost: null, currency_code: null }],
    ['a lead time below 0', { ...suggestion(), lead_time_days: -1 }],
    ['a lead time that is not whole', { ...suggestion(), lead_time_days: 1.5 }],
    ['a cost as a number', { ...suggestion(), unit_cost: 4.5 }],
    ['terms without a supplier', { ...suggestion(), preferred_supplier: null }],
  ])('one row with %s makes the whole list unusable', async (_, row) => {
    expect(await loadReorderSuggestions(answering(listBody([suggestion(2), row])))).toEqual({ kind: 'unusable' });
  });

  it.each<ReadFailure>(['unreachable', 'server-error', 'forbidden', 'not-found', 'session-ended'])('passes a failed read through as it came: %s', async (kind) => {
    expect(await loadReorderSuggestions(async () => ({ kind }))).toEqual({ kind });
  });

  it('sends one request, ListReorderSuggestions, with the signal it was given and no parameters', async () => {
    const calls: [string, ReadRequest | undefined][] = [];
    const { signal } = new AbortController();
    await loadReorderSuggestions(async (operation, request) => {
      calls.push([operation, request]);
      return { kind: 'ok', body: listBody([suggestion()]) };
    }, signal);
    expect(calls).toHaveLength(1);
    expect(calls[0]![0]).toBe('ListReorderSuggestions');
    expect(Object.keys(calls[0]![1] ?? {})).toEqual(['signal']);
    expect(calls[0]![1]?.signal).toBe(signal);
  });
});

// Overview O-2 test 3, the loader's half (brief §5, §6): when the number is still worth a second read after the list failed.
describe('loadOverview (test 3)', () => {
  const LIST = 'ListReorderSuggestions';
  const SUMMARY = 'GetReorderSummary';
  const PAGE = { list: true, giveUpAfterMs: SLOW_LIST_MS };
  const PARTIAL: ReadAnswer = { kind: 'ok', body: listBody([suggestion()], { next_cursor: 'abc' }) };

  /** A list that takes `ms` on the clock handed to the loader, and a summary of 12 unless told otherwise. */
  function timed(ms: number, list: ReadAnswer, summary: ReadAnswer = { kind: 'ok', body: { items_below_reorder_point: 12 } }) {
    let clock = 1_000;
    const operations: string[] = [];
    const read: Read = async (operation) => {
      operations.push(operation);
      if (operation !== LIST) return summary;
      clock += ms;
      return list;
    };
    return { read, operations, now: () => clock };
  }

  it('the limit is five seconds', () => {
    expect(SLOW_LIST_MS).toBe(5_000);
  });

  it('a list answers the page alone, however slow', async () => {
    const t = timed(14_000, { kind: 'ok', body: listBody(suggestions(3)) });
    expect(await loadOverview(t.read, PAGE, undefined, t.now)).toEqual({ kind: 'list', rows: suggestions(3), tenantHasRows: true });
    expect(t.operations).toEqual([LIST]);
  });

  it('a viewer who may not have the list: the number alone', async () => {
    const t = timed(0, PARTIAL);
    expect(await loadOverview(t.read, { ...PAGE, list: false }, undefined, t.now)).toEqual({ kind: 'count', count: 12, list: 'none' });
    expect(t.operations).toEqual([SUMMARY]);
  });

  it.each<[string, ReadAnswer, 'failed' | 'unreachable']>([
    ['a server error', { kind: 'server-error' }, 'failed'],
    ['a not-found', { kind: 'not-found' }, 'failed'],
    ['no connection', { kind: 'unreachable' }, 'unreachable'],
    ['part of a list', PARTIAL, 'failed'],
  ])('%s in 4,999 ms: the number is read too', async (_, answer, list) => {
    const t = timed(4_999, answer);
    expect(await loadOverview(t.read, PAGE, undefined, t.now)).toEqual({ kind: 'count', count: 12, list });
    expect(t.operations).toEqual([LIST, SUMMARY]);
  });

  it.each<[string, ReadAnswer, ReadFailure]>([
    ['a server error', { kind: 'server-error' }, 'server-error'],
    ['no connection', { kind: 'unreachable' }, 'unreachable'],
    ['part of a list', PARTIAL, 'server-error'],
  ])('%s after 5,000 ms: no second read', async (_, answer, kind) => {
    const t = timed(5_000, answer);
    expect(await loadOverview(t.read, PAGE, undefined, t.now)).toEqual({ kind });
    expect(t.operations).toEqual([LIST]);
  });

  it('a refused list, however slow, still gives the number, and no failure to report', async () => {
    const t = timed(14_000, { kind: 'forbidden' });
    expect(await loadOverview(t.read, PAGE, undefined, t.now)).toEqual({ kind: 'count', count: 12, list: 'none' });
    expect(t.operations).toEqual([LIST, SUMMARY]);
  });

  it('a 401 on the list stops there', async () => {
    const t = timed(0, { kind: 'session-ended' });
    expect(await loadOverview(t.read, PAGE, undefined, t.now)).toEqual({ kind: 'session-ended' });
    expect(t.operations).toEqual([LIST]);
  });

  it.each<ReadFailure>(['unreachable', 'server-error', 'forbidden', 'session-ended'])('the number fails after the list did: %s', async (kind) => {
    const t = timed(0, { kind: 'server-error' }, { kind });
    expect(await loadOverview(t.read, PAGE, undefined, t.now)).toEqual({ kind });
  });
});
