import { describe, expect, it } from 'vitest';
import type { AuditRecord } from '@/lib/api/audit';
import { loadRecordHistory, ONE_PER_WORKSPACE, type AnyHistorySubject, type AuditRow, type HistoryRow, type HistorySubject } from '@/lib/audit/load';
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
const WORKSPACE = { type: ONE_PER_WORKSPACE, id: null } as const;
const rename = (over: Partial<AuditRecord> = {}) => record({ event_type: 'tenant_settings.updated', subject_type: ONE_PER_WORKSPACE, subject_id: OTHER, ...over });
const answering = (b: unknown): Read => async () => ({ kind: 'ok', body: b });
const FIRST = { q: '', cursor: null } as const;

describe('a record’s History — the loader', () => {
  it('a page is its rows and its two cursors, and nothing the API might add', async () => {
    const extra = { ...record(), metadata: { note: 'planted-note' }, ip_address: '203.0.113.9' };
    const r = await loadRecordHistory(answering(body([extra], { next_cursor: 'n1', previous_cursor: 'p1' })), ORDER, FIRST);
    expect(r).toStrictEqual({
      kind: 'ok',
      items: [
        {
          id: 'a1b2c3d4-0000-4000-8000-000000000001',
          occurred_at: '2026-12-18T05:30:00Z',
          event_type: 'purchase_order.placed',
          actor: ADA,
          who: 'Ada Lovelace',
          subject_type: ORDER.type,
          subject_id: ORDER.id,
        },
      ],
      nextCursor: 'n1',
      previousCursor: 'p1',
    });
  });

  it('a person renamed since: today’s name, and nothing that holds the old one or says there was one', async () => {
    const r = await loadRecordHistory(answering(body([record({ actor_label: 'Ada Byron' }), record({ actor: null, actor_label: 'system' })])), ORDER, FIRST);
    if (r.kind !== 'ok') throw new Error(`expected a page, got ${r.kind}`);
    expect(r.items.map((row) => row.who)).toEqual(['Ada Lovelace', 'system']);
    expect(r.items.flatMap((row) => Object.keys(row)).filter((key) => ['account', 'recordedAs', 'actor_label'].includes(key))).toEqual([]);
    expect(JSON.stringify(r)).not.toContain('Byron');
  });

  it('an Audit log row, which may hold an old name, isn’t a History row by type', () => {
    const logRow: AuditRow = {
      id: 'a',
      occurred_at: '2026-12-18T05:30:00Z',
      event_type: 'purchase_order.placed',
      actor: ADA,
      who: ADA.display_name,
      account: null,
      recordedAs: 'Ada Byron',
      subject_type: ORDER.type,
      subject_id: ORDER.id,
    };
    // @ts-expect-error — `recordedAs` and `account` are refused on a History row; held by `npm run typecheck`.
    const row: HistoryRow = logRow;
    expect(row.id).toBe('a');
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

describe('the workspace’s own History — asked for by kind alone', () => {
  it('every request names the kind and holds no id, not even an empty one, with at most one cursor', async () => {
    const queries: string[] = [];
    const read: Read = async (_, request) => {
      queries.push(request!.query!.toString());
      return { kind: 'ok', body: body([]) };
    };
    await loadRecordHistory(read, WORKSPACE, FIRST);
    await loadRecordHistory(read, WORKSPACE, { q: '', cursor: { after: 'n1' } });
    await loadRecordHistory(read, WORKSPACE, { q: '', cursor: { before: 'p1' } });
    expect(queries).toEqual(['subject_type=tenant_settings', 'after=n1&subject_type=tenant_settings', 'before=p1&subject_type=tenant_settings']);
  });

  it('rows of the kind are listed whatever id they carry', async () => {
    const r = await loadRecordHistory(answering(body([rename(), rename({ subject_id: ORDER.id })])), WORKSPACE, FIRST);
    expect(r.kind === 'ok' && r.items.map((row) => row.subject_id)).toEqual([OTHER, ORDER.id]);
  });

  it.each([
    ['another kind of record', record()],
    ['the kind and no id', rename({ subject_id: null as never })],
    ['no record', rename({ subject_type: null as never, subject_id: null as never })],
  ])('a row about %s fails the whole page', async (_, row) => {
    expect(await loadRecordHistory(answering(body([rename(), row])), WORKSPACE, FIRST)).toEqual({ kind: 'server-error' });
  });

  it('any other kind forced through without its id shows no row', async () => {
    const forced = { type: ORDER.type, id: null } as unknown as AnyHistorySubject;
    expect(await loadRecordHistory(answering(body([record()])), forced, FIRST)).toEqual({ kind: 'server-error' });
    expect(await loadRecordHistory(answering(body([record({ subject_id: null as never })])), forced, FIRST)).toEqual({ kind: 'server-error' });
  });

  it('by type, only the workspace’s own has no id (held by `npm run typecheck`)', () => {
    const noId = { type: 'purchase_order' as const, id: null };
    const withId = { type: ONE_PER_WORKSPACE, id: 'x' } as const;
    // @ts-expect-error — a purchase order's History needs its id.
    const order: HistorySubject<'purchase_order'> = noId;
    // @ts-expect-error — the workspace's own has none.
    const workspace: HistorySubject<'tenant_settings'> = withId;
    expect([order, workspace]).toHaveLength(2);
  });
});
