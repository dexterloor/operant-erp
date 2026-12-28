import { describe, expect, it } from 'vitest';
import type { AuditRecord } from '@/lib/api/audit';
import { HISTORY_PARTS, loadRecordHistory, ONE_PER_WORKSPACE, type AnyHistorySubject, type AuditRow, type HistoryRow, type HistorySubject } from '@/lib/audit/load';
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
  expected_date_change: null,
  note: null,
  ...over,
});
const body = (items: unknown, over: Record<string, unknown> = {}) => ({ items, next_cursor: null, previous_cursor: null, tenant_has_rows: true, ...over });
const WORKSPACE = { type: ONE_PER_WORKSPACE, id: null } as const;
const rename = (over: Partial<AuditRecord> = {}) => record({ event_type: 'tenant_settings.updated', subject_type: ONE_PER_WORKSPACE, subject_id: OTHER, ...over });
const answering = (b: unknown): Read => async () => ({ kind: 'ok', body: b });
const FIRST = { q: '', cursor: null } as const;
/** What the first page, a page back and a page forward send. */
const queries = async (subject: AnyHistorySubject) => {
  const sent: string[] = [];
  const read: Read = async (_, request) => {
    sent.push(request!.query!.toString());
    return { kind: 'ok', body: body([]) };
  };
  await loadRecordHistory(read, subject, FIRST);
  await loadRecordHistory(read, subject, { q: '', cursor: { after: 'n1' } });
  await loadRecordHistory(read, subject, { q: '', cursor: { before: 'p1' } });
  return sent;
};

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
          expected_date_change: null,
          note: null,
        },
      ],
      nextCursor: 'n1',
      previousCursor: 'p1',
    });
  });

  it('a changed expected delivery comes with its two days and nothing else', async () => {
    const change = { old_expected_at: '2027-01-10T12:00:00.000+00:00', new_expected_at: null };
    const r = await loadRecordHistory(answering(body([record({ event_type: 'purchase_order.expected_date_changed', expected_date_change: { ...change, note: 'planted' } as never })])), ORDER, FIRST);
    expect(r.kind === 'ok' && r.items[0]!.expected_date_change).toStrictEqual(change);
  });

  it.each([
    ['absent', undefined],
    ['text', '2027-01-10'],
    ['a day missing', { old_expected_at: null }],
    ['a number', { old_expected_at: 5, new_expected_at: null }],
    ['not a moment', { old_expected_at: 'tomorrow', new_expected_at: null }],
  ])('a row whose change is malformed (%s) fails the page', async (_, change) => {
    const r = await loadRecordHistory(answering(body([record(), record({ expected_date_change: change as never })])), ORDER, FIRST);
    expect(r).toEqual({ kind: 'server-error' });
  });

  it('what the person wrote comes as it was served', async () => {
    const r = await loadRecordHistory(answering(body([record({ event_type: 'purchase_order.cancelled', note: 'Raised twice\n<b>sorry</b>' }), record()])), ORDER, FIRST);
    expect(r.kind === 'ok' && r.items.map((row) => row.note)).toEqual(['Raised twice\n<b>sorry</b>', null]);
  });

  it.each([
    ['absent', undefined],
    ['a number', 5],
    ['a list', ['x']],
  ])('a row whose note is malformed (%s) fails the page', async (_, note) => {
    expect(await loadRecordHistory(answering(body([record(), record({ note: note as never })])), ORDER, FIRST)).toEqual({ kind: 'server-error' });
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

describe('a customer’s History — asked for with its contacts and addresses', () => {
  const CUSTOMER = { type: 'customer', id: 'd1b2c3d4-0000-4000-8000-0000000000c1' } as const;
  const PART = 'd1b2c3d4-0000-4000-8000-0000000000c2';
  const own = (over: Partial<AuditRecord> = {}) => record({ event_type: 'customer.updated', subject_type: 'customer', subject_id: CUSTOMER.id, ...over });
  const contact = (over: Partial<AuditRecord> = {}) => record({ event_type: 'customer_contact.deleted', subject_type: 'customer_contact', subject_id: PART, ...over });
  const address = (over: Partial<AuditRecord> = {}) => record({ event_type: 'customer_address.created', subject_type: 'customer_address', subject_id: OTHER, ...over });

  // Plants: send it on the first page only → red; never send it → red.
  it('the first page, a page back and a page forward each ask for the parts too', async () => {
    const named = `subject_type=customer&subject_id=${CUSTOMER.id}&include_parts=true`;
    expect(await queries(CUSTOMER)).toEqual([named, `after=n1&${named}`, `before=p1&${named}`]);
  });

  // Plant: send it for every kind → red. The server refuses it for a kind without parts.
  it.each<[string, AnyHistorySubject]>([
    ...['purchase_order', 'invoice', 'credit_note', 'customer_contact', 'customer_address', 'supplier'].map((type): [string, AnyHistorySubject] => [type, { type, id: OTHER }]),
    ['the workspace', WORKSPACE],
  ])('%s: no request asks for parts', async (_, subject) => {
    for (const query of await queries(subject)) expect(query).not.toContain('include_parts');
  });

  it('its own rows, and its contacts’ and addresses’ whatever their id, are listed as served', async () => {
    const r = await loadRecordHistory(answering(body([contact(), address(), contact({ subject_id: OTHER }), own()])), CUSTOMER, FIRST);
    expect(r.kind === 'ok' && r.items.map((row) => [row.subject_type, row.subject_id])).toEqual([
      ['customer_contact', PART],
      ['customer_address', OTHER],
      ['customer_contact', OTHER],
      ['customer', CUSTOMER.id],
    ]);
  });

  // Another customer's contact can't be told from this one's here: a row doesn't say whose it is. Only the server checks that.
  // Plant: accept a part's kind for any record → red (the order's).
  it.each<[string, AnyHistorySubject, AuditRecord]>([
    ['another customer’s own row', CUSTOMER, own({ subject_id: OTHER })],
    ['an invoice’s row', CUSTOMER, record({ event_type: 'invoice.paid', subject_type: 'invoice', subject_id: CUSTOMER.id })],
    ['a contact’s row with no id', CUSTOMER, contact({ subject_id: null as never })],
    ['a row with no kind', CUSTOMER, own({ subject_type: null as never })],
    ['a contact’s row in a purchase order’s History', ORDER, contact()],
    ['a contact’s row with the order’s own id', ORDER, contact({ subject_id: ORDER.id })],
  ])('%s fails the whole page', async (_, subject, row) => {
    const good = subject === ORDER ? record() : own();
    expect(await loadRecordHistory(answering(body([good])), subject, FIRST)).toMatchObject({ kind: 'ok' });
    expect(await loadRecordHistory(answering(body([good, row])), subject, FIRST)).toEqual({ kind: 'server-error' });
  });

  it('the kinds accepted are the ones the parameter is sent for: a customer’s contacts and addresses, a supplier’s entries', () => {
    expect(HISTORY_PARTS).toEqual({ customer: ['customer_contact', 'customer_address'], supplier: ['supplier_product'] });
  });
});

describe('a supplier’s History — asked for with its catalogue only for a viewer who may see it', () => {
  const ID = 'd1b2c3d4-0000-4000-8000-0000000000d1';
  const WITH = { type: 'supplier', id: ID, withParts: true } as const;
  const WITHOUT = { ...WITH, withParts: false } as const;
  const own = (over: Partial<AuditRecord> = {}) => record({ event_type: 'supplier.updated', subject_type: 'supplier', subject_id: ID, ...over });
  const entry = (over: Partial<AuditRecord> = {}) => record({ event_type: 'supplier_product.updated', subject_type: 'supplier_product', subject_id: OTHER, ...over });
  const named = `subject_type=supplier&subject_id=${ID}`;

  // Plant: send it on the first page only → red.
  it('with it, the first page, a page back and a page forward each ask for the entries too', async () => {
    expect(await queries(WITH)).toEqual([named, `after=n1&${named}`, `before=p1&${named}`].map((query) => `${query}&include_parts=true`));
  });

  // Plant: refuse only a `false` flag → red (no flag).
  it.each<[string, AnyHistorySubject]>([
    ['without it', WITHOUT],
    ['with no flag at all', { type: 'supplier', id: ID }],
  ])('%s, no request asks for them, and an entry’s row fails the page', async (_, subject) => {
    expect(await queries(subject)).toEqual([named, `after=n1&${named}`, `before=p1&${named}`]);
    expect(await loadRecordHistory(answering(body([own()])), subject, FIRST)).toMatchObject({ kind: 'ok' });
    expect(await loadRecordHistory(answering(body([own(), entry()])), subject, FIRST)).toEqual({ kind: 'server-error' });
  });

  it('with it, an entry’s row is accepted whatever its id; another supplier’s own row fails the page', async () => {
    const r = await loadRecordHistory(answering(body([entry(), own(), entry({ subject_id: ORDER.id })])), WITH, FIRST);
    expect(r.kind === 'ok' && r.items.map((row) => row.subject_type)).toEqual(['supplier_product', 'supplier', 'supplier_product']);
    expect(await loadRecordHistory(answering(body([own({ subject_id: OTHER })])), WITH, FIRST)).toEqual({ kind: 'server-error' });
  });

  // Plant (`historyRowOf`): pass the served row through → red. A cost must not reach the page's data, even if the API came to send one.
  it('a cost the API might add to an entry’s row is dropped here', async () => {
    const r = await loadRecordHistory(answering(body([{ ...entry(), metadata: { unit_cost: '12.3400' } }])), WITH, FIRST);
    expect(r).toMatchObject({ kind: 'ok', items: [{ event_type: 'supplier_product.updated' }] });
    expect(JSON.stringify(r)).not.toMatch(/metadata|12\.3400/);
  });

  it('by type, a supplier’s History must say whether its parts are asked for (held by `npm run typecheck`)', () => {
    // @ts-expect-error — `withParts` is missing.
    const supplier: HistorySubject<'supplier'> = { type: 'supplier', id: 'x' };
    expect(supplier.withParts).toBeUndefined();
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
