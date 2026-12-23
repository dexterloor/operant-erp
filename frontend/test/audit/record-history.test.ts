import { describe, expect, it } from 'vitest';
import type { AuditRecord } from '@/lib/api/audit';
import { loadRecordHistory } from '@/lib/audit/load';
import type { Read, ReadFailure, ReadRequest } from '@/lib/bff/reads';

// A record's History: what its loader asks for, and what it lets through.

const ADA = { id: '0b7c1f9e-3f4a-4c8e-9d2b-5a6e7f8091a2', display_name: 'Ada Lovelace' };
const ORDER = { type: 'purchase_order', id: 'd1b2c3d4-0000-4000-8000-000000000001' } as const;
const OTHER = 'd1b2c3d4-0000-4000-8000-000000000002';
const record = (over: Partial<AuditRecord> = {}): AuditRecord => ({
  id: 'a1b2c3d4-0000-4000-8000-000000000001',
  occurred_at: '2026-12-18T05:30:00Z',
  event_type: 'purchase_order.placed',
  actor: ADA,
  actor_label: 'Ada Lovelace',
  subject_type: ORDER.type,
  subject_id: ORDER.id,
  ...over,
});
const body = (items: unknown, over: Record<string, unknown> = {}) => ({ items, next_cursor: null, previous_cursor: null, tenant_has_rows: true, ...over });
const answering = (b: unknown): Read => async () => ({ kind: 'ok', body: b });
const FIRST = { q: '', cursor: null } as const;

describe('a record’s History — the loader', () => {
  it('a page is its rows and its two cursors, and nothing the API might add', async () => {
    const extra = { ...record(), metadata: { note: 'planted-note' }, ip_address: '203.0.113.9' };
    const r = await loadRecordHistory(answering(body([extra], { next_cursor: 'n1', previous_cursor: 'p1' })), ORDER, FIRST);
    expect(r).toEqual({
      kind: 'ok',
      items: [
        {
          id: 'a1b2c3d4-0000-4000-8000-000000000001',
          occurred_at: '2026-12-18T05:30:00Z',
          event_type: 'purchase_order.placed',
          actor: ADA,
          who: 'Ada Lovelace',
          account: null,
          recordedAs: null,
          subject_type: ORDER.type,
          subject_id: ORDER.id,
        },
      ],
      nextCursor: 'n1',
      previousCursor: 'p1',
    });
  });

  it('whether the workspace has any event at all is not needed', async () => {
    expect(await loadRecordHistory(answering(body([], { tenant_has_rows: undefined })), ORDER, FIRST)).toEqual({ kind: 'ok', items: [], nextCursor: null, previousCursor: null });
  });

  it('every request names the record, with at most one cursor, and nothing else; the signal goes with it', async () => {
    const calls: [string, ReadRequest | undefined][] = [];
    const { signal } = new AbortController();
    const read: Read = async (operation, request) => {
      calls.push([operation, request]);
      return { kind: 'ok', body: body([]) };
    };
    await loadRecordHistory(read, ORDER, FIRST);
    await loadRecordHistory(read, ORDER, { q: '', cursor: { after: 'n1' } }, signal);
    await loadRecordHistory(read, ORDER, { q: '', cursor: { before: 'p1' } });
    const named = { subject_type: ORDER.type, subject_id: ORDER.id };
    expect(calls.map(([operation, request]) => [operation, Object.fromEntries(request!.query!)])).toEqual([
      ['ListAuditRecords', named],
      ['ListAuditRecords', { ...named, after: 'n1' }],
      ['ListAuditRecords', { ...named, before: 'p1' }],
    ]);
    expect(calls[1]![1]?.signal).toBe(signal);
  });

  it.each([
    ['a null body', null],
    ['items not a list', body(record())],
    ['a null row', body([null])],
    ['a bad row after a good one', body([record(), record({ occurred_at: 3 as never })])],
    ['no person field', body([record({ actor: undefined })])],
    ['a missing next cursor', body([record()], { next_cursor: undefined })],
    ['a numeric previous cursor', body([record()], { previous_cursor: 2 })],
    ['a row about another order', body([record(), record({ subject_id: OTHER })])],
    ['a row about another kind of record', body([record({ subject_type: 'supplier' })])],
    ['a row about no record', body([record({ subject_type: null as never, subject_id: null as never })])],
  ])('%s fails the whole page', async (_, b) => {
    expect(await loadRecordHistory(answering(b), ORDER, FIRST)).toEqual({ kind: 'server-error' });
  });

  it.each<ReadFailure>(['unreachable', 'server-error', 'forbidden', 'not-found', 'session-ended'])('passes a failed read through as it came: %s', async (kind) => {
    expect(await loadRecordHistory(async () => ({ kind }), ORDER, FIRST)).toEqual({ kind });
  });
});
