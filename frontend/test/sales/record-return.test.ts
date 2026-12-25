import { describe, expect, it } from 'vitest';
import type { FulfilmentLine } from '@/lib/api/sales';
import type { ApiCaller, ApiResult, CallOptions } from '@/lib/bff/apiCall';
import type { Read, ReadAnswer, ReadRequest } from '@/lib/bff/reads';
import { isAllZeros, loadReturnBins, RECORD_RETURN_GATES, RETURN_QUANTITY, returnBody, type ReturnEntry } from '@/lib/sales/returns';
import { salesReturnCreate } from '@/lib/sales/wired';

// Credit family F-3b, the Record return logic (f3-fe-lead-design.md D-8 as replaced by R-4, R-5, FP-8, AC-8, AC-9, AC-13;
// b4-architecture.md Revision 17 R17-3 (d), R17-5; UX key 96 with RF-1, FC-3). The gate set, the bin walk's read set, the
// client checks, the exact body and the action's answers and held key. Each test names the plant that turns it red.

const SHIPMENT = 'e1b2c3d4-0000-4000-8000-000000000003';
const RETURN = 'a7b2c3d4-0000-4000-8000-000000000001';
const W1 = 'b1000000-0000-4000-8000-000000000001';
const W2 = 'b1000000-0000-4000-8000-000000000002';
const W3 = 'b1000000-0000-4000-8000-000000000003';
const ORIGIN = 'c9b2c3d4-0000-4000-8000-000000000001';
const Q = 'c9b2c3d4-0000-4000-8000-000000000002';
const OTHER = 'c9b2c3d4-0000-4000-8000-000000000003';
const page = (items: unknown[]) => ({ kind: 'ok' as const, body: { items, next_cursor: null, previous_cursor: null, tenant_has_rows: true } });
const wh = (id: string, name: string) => ({ id, code: name.toUpperCase(), name, country_code: 'GB', archived_at: null });
const bin = (id: string, code: string, kind = 'bin', archived_at: string | null = null) => ({ id, code, kind, archived_at });

/** A fake read: answers by operation + warehouse + archived flag, and records every request in order. */
function reads(answers: { warehouses: ReadAnswer; live?: Record<string, ReadAnswer>; archived?: Record<string, ReadAnswer> }) {
  const log: string[] = [];
  const read: Read = async (op: string, req?: ReadRequest) => {
    const q = req?.query?.toString() ?? '';
    log.push(`${op}${req?.params?.id ? ` ${req.params.id}` : ''}${q ? `?${q}` : ''}`);
    if (op === 'ListWarehouses') return answers.warehouses;
    if (op === 'ListStorageLocations') {
      const id = req!.params!.id!;
      const set = req!.query!.get('archived') === 'true' ? answers.archived : answers.live;
      return set?.[id] ?? page([]);
    }
    throw new Error(`unexpected ${op}`);
  };
  return { read, log };
}

describe('F-3b — the record page gate set', () => {
  // Plant: reorder or drop GetItem → red.
  it('RECORD_RETURN_GATES is exactly the write, the shipment read, then the item read (D-8)', () => {
    expect([...RECORD_RETURN_GATES]).toEqual(['CreateSalesReturn', 'GetFulfilment', 'GetItem']);
  });
});

describe('F-3b test 25b′ — the bin walk (AC-8, AC-9, AC-13): its read set, in order, and what it keeps', () => {
  // Plant: read every warehouse's locations (no stop at the match) → red (the log grows).
  it('stops at the first warehouse whose live locations hold an origin; reads nothing after the match', async () => {
    const r = reads({ warehouses: page([wh(W1, 'North'), wh(W2, 'South'), wh(W3, 'East')]), live: { [W1]: page([bin(OTHER, 'N-1')]), [W2]: page([bin(ORIGIN, 'S-1'), bin(Q, 'S-Q', 'quarantine')]) } });
    const got = await loadReturnBins(r.read, [ORIGIN]);
    expect(r.log).toEqual(['ListWarehouses', `ListStorageLocations ${W1}`, `ListStorageLocations ${W2}`]);
    // Only {id, name} and {id, code, kind} cross: no country code, no archived_at (the fixture's extra fields are dropped).
    expect(got).toEqual({ kind: 'ok', warehouse: { id: W2, name: 'South' }, bins: [{ id: ORIGIN, code: 'S-1', kind: 'bin' }, { id: Q, code: 'S-Q', kind: 'quarantine' }] });
  });

  // Plant: skip the archived walk (return no-match after walk 1) → red.
  it('no live match: a second walk over archived locations, in the same order, offers the matching warehouse’s LIVE locations', async () => {
    const r = reads({
      warehouses: page([wh(W1, 'North'), wh(W2, 'South')]),
      live: { [W1]: page([bin(OTHER, 'N-1')]), [W2]: page([bin(Q, 'S-Q', 'quarantine')]) },
      archived: { [W1]: page([]), [W2]: page([bin(ORIGIN, 'S-1', 'bin', '2026-03-01T00:00:00Z')]) },
    });
    const got = await loadReturnBins(r.read, [ORIGIN]);
    expect(r.log).toEqual(['ListWarehouses', `ListStorageLocations ${W1}`, `ListStorageLocations ${W2}`, `ListStorageLocations ${W1}?archived=true`, `ListStorageLocations ${W2}?archived=true`]);
    // Plant: offer the archived list (or another warehouse's bins) → red.
    expect(got).toEqual({ kind: 'ok', warehouse: { id: W2, name: 'South' }, bins: [{ id: Q, code: 'S-Q', kind: 'quarantine' }] });
  });

  // BK-53. Plants (lib/sales/returns.ts): walk every warehouse anyway → red; skip the active-warehouse check → red.
  it('the shipment names its warehouse: only that warehouse’s live locations are read, whether or not a line’s origin is among them', async () => {
    const r = reads({ warehouses: page([wh(W1, 'North'), wh(W2, 'South'), wh(W3, 'East')]), live: { [W2]: page([bin(Q, 'S-Q', 'quarantine')]) } });
    expect(await loadReturnBins(r.read, [ORIGIN], W2)).toEqual({ kind: 'ok', warehouse: { id: W2, name: 'South' }, bins: [{ id: Q, code: 'S-Q', kind: 'quarantine' }] });
    expect(r.log).toEqual(['ListWarehouses', `ListStorageLocations ${W2}`]);
  });
  it('the shipment’s warehouse isn’t among the active ones: no-match, and no location is read', async () => {
    const r = reads({ warehouses: page([wh(W1, 'North')]), live: { [W1]: page([bin(ORIGIN, 'N-1')]) } });
    expect(await loadReturnBins(r.read, [ORIGIN], W2)).toEqual({ kind: 'no-match' });
    expect(r.log).toEqual(['ListWarehouses']);
  });

  it('neither walk matches → no-match (FS-2), after both walks completed', async () => {
    const r = reads({ warehouses: page([wh(W1, 'North')]), live: { [W1]: page([bin(OTHER, 'N-1')]) } });
    expect(await loadReturnBins(r.read, [ORIGIN])).toEqual({ kind: 'no-match' });
    expect(r.log).toEqual(['ListWarehouses', `ListStorageLocations ${W1}`, `ListStorageLocations ${W1}?archived=true`]);
  });

  it('any line’s origin matches (not only line 1’s)', async () => {
    const r = reads({ warehouses: page([wh(W1, 'North')]), live: { [W1]: page([bin(ORIGIN, 'N-1')]) } });
    expect((await loadReturnBins(r.read, [OTHER, ORIGIN])).kind).toBe('ok');
  });

  // Plant: swallow a failure as no-match → red (the page must tell a failed read, and 401, from no match).
  it('a failure is returned as itself: 401 stays session-ended, others stay themselves; a malformed body is server-error', async () => {
    expect(await loadReturnBins(reads({ warehouses: { kind: 'session-ended' } }).read, [ORIGIN])).toEqual({ kind: 'session-ended' });
    expect(await loadReturnBins(reads({ warehouses: page([wh(W1, 'N')]), live: { [W1]: { kind: 'forbidden' } } }).read, [ORIGIN])).toEqual({ kind: 'forbidden' });
    expect(await loadReturnBins(reads({ warehouses: page([wh(W1, 'N')]), live: { [W1]: page([bin(OTHER, 'X')]) }, archived: { [W1]: { kind: 'session-ended' } } }).read, [ORIGIN])).toEqual({ kind: 'session-ended' });
    expect(await loadReturnBins(reads({ warehouses: page([{ id: W1 }]) }).read, [ORIGIN])).toEqual({ kind: 'server-error' });
  });
});

describe('F-3b test 26 — the client checks: the server’s quantity shape, and all zeros by pattern', () => {
  it('accepts 2.5 and 13 integer digits with 6 decimals; refuses a comma, a sign, 14 integer digits, 7 decimals', () => {
    for (const ok of ['2.5', '1', '0.000001', '1234567890123.123456']) expect(RETURN_QUANTITY.test(ok), ok).toBe(true);
    for (const bad of ['1,5', '-1', '+1', '12345678901234', '1.1234567', '1.', '.5', '1e3', ' 1']) expect(RETURN_QUANTITY.test(bad), bad).toBe(false);
  });
  it('0 and 0.000 are all zeros; 0.001 is not', () => {
    expect(isAllZeros('0')).toBe(true);
    expect(isAllZeros('0.000')).toBe(true);
    expect(isAllZeros('00.0')).toBe(true);
    expect(isAllZeros('0.001')).toBe(false);
    expect(isAllZeros('10')).toBe(false);
  });
});

const LINES: FulfilmentLine[] = [
  { id: 'f1000000-0000-4000-8000-000000000001', sales_order_line: { id: 's1', line_number: 1 }, inventory_item: { id: 'i1', sku: 'A', name: 'A' }, quantity: '5.000000', storage_location: { id: ORIGIN, code: 'S-1' }, unit_of_measure_code: 'EA' },
  { id: 'f1000000-0000-4000-8000-000000000002', sales_order_line: { id: 's2', line_number: 2 }, inventory_item: { id: 'i2', sku: 'B', name: 'B' }, quantity: '3.000000', storage_location: { id: ORIGIN, code: 'S-1' }, unit_of_measure_code: 'EA' },
  { id: 'f1000000-0000-4000-8000-000000000003', sales_order_line: { id: 's3', line_number: 3 }, inventory_item: { id: 'i3', sku: 'C', name: 'C' }, quantity: '1.000000', storage_location: { id: ORIGIN, code: 'S-1' }, unit_of_measure_code: 'EA' },
];

describe('F-3b test 27′ — the exact body (D-8, FP-8)', () => {
  const entries = new Map<string, ReturnEntry>([
    [LINES[0]!.id, { quantity: ' 2.5 ', location: Q }],
    [LINES[1]!.id, { quantity: '  ', location: ORIGIN }],
    [LINES[2]!.id, { quantity: '1', location: ORIGIN }],
  ]);
  // Plants: send `returned_at: null`, send the blank line, drop the bin, or send the origin when another bin was chosen → red.
  it('with the select: filled lines only, trimmed quantity, the CHOSEN location; no returned_at', () => {
    expect(returnBody('defective', LINES, entries, true)).toEqual({ reason: 'defective', lines: [{ fulfilment_line_id: LINES[0]!.id, quantity: '2.5', storage_location_id: Q }, { fulfilment_line_id: LINES[2]!.id, quantity: '1', storage_location_id: ORIGIN }] });
  });
  // Plant: omit the location for recorded_in_error → red (FP-8: the chosen location is sent for every reason).
  it('recorded_in_error sends the chosen locations too', () => {
    expect(returnBody('recorded_in_error', LINES, entries, true).lines.map((l) => l.storage_location_id)).toEqual([Q, ORIGIN]);
  });
  it('on the fallback each line sends its ORIGIN location, whatever was typed into the entry', () => {
    expect(returnBody('other', LINES, entries, false).lines.map((l) => l.storage_location_id)).toEqual([ORIGIN, ORIGIN]);
    expect(Object.keys(returnBody('other', LINES, entries, false))).toEqual(['reason', 'lines']);
  });
});

type Answer = ApiResult | 'throw';
const created = (body: unknown): ApiResult => ({ kind: 'ok', status: 201, body });
function scripted(script: Record<string, Answer[]>) {
  const ops: string[] = [];
  const keys: (string | undefined)[] = [];
  const queries: (string | undefined)[] = [];
  const queues = new Map(Object.entries(script).map(([k, v]) => [k, [...v]]));
  const caller: ApiCaller = {
    async call(operationId: string, params?: Readonly<Record<string, string>>, _body?: unknown, options?: CallOptions) {
      ops.push(operationId);
      if (operationId === 'CreateSalesReturn') {
        keys.push(options?.idempotencyKey);
        expect(params).toEqual({ id: SHIPMENT });
      } else queries.push(options?.query?.toString());
      const next = queues.get(operationId)?.shift();
      if (next === undefined) throw new Error(`unscripted ${operationId}`);
      if (next === 'throw') throw new TypeError('Failed to fetch');
      return next;
    },
    operation() {
      throw new Error('not used');
    },
    file() {
      throw new Error('not used');
    },
  };
  return { caller, ops, keys, queries };
}
let minted = 0;
const counting = () => `00000000-0000-4000-8000-${String(++minted).padStart(12, '0')}`;
const BODY = { reason: 'defective', lines: [{ fulfilment_line_id: LINES[0]!.id, quantity: '1', storage_location_id: Q }] };
const SERVED_RETURN = { id: RETURN, sales_return_number: 'RET-000004', reason: 'defective', returned_at: '2026-03-05T00:00:00Z', fulfilment: { id: SHIPMENT, fulfilment_number: 'FUL-000003' }, invoice: null, credit_target: null, deducts: false, credit_blocked_by_payment: false, adjustment_decision_owed: false, recorded_by: { id: 'u', display_name: 'U' }, created_at: '2026-03-05T00:00:00Z', lines: [] };
const conflict: ApiResult = { kind: 'refused', rule: '', message: '', problem: 'idempotency-key-conflict' };
const listedReturn = (id: string, number: string): ApiResult => ({ kind: 'ok', status: 200, body: { items: [{ ...SERVED_RETURN, id, sales_return_number: number }], next_cursor: null, previous_cursor: null, tenant_has_rows: true } });

describe('F-3b tests 28′, 30, 30b′ — the action: its answers and its held key (R17-5)', () => {
  it('a well-formed 201 is cut to {kind, id, number}; nothing is read after it', async () => {
    const s = scripted({ CreateSalesReturn: [created(SERVED_RETURN)] });
    const r = await salesReturnCreate(s.caller, SHIPMENT, true, counting)(BODY);
    expect(r).toEqual({ kind: 'recorded', id: RETURN, number: 'RET-000004' });
    expect(s.ops).toEqual(['CreateSalesReturn']);
  });

  // 28′ plants: mint a key per press → red; consume on a lost answer → red.
  it('a lost answer keeps the key: the next press (even with an edited body) sends the SAME key; a 201 then consumes it', async () => {
    const s = scripted({ CreateSalesReturn: ['throw', { kind: 'server-error' }, created(SERVED_RETURN), created(SERVED_RETURN)] });
    const act = salesReturnCreate(s.caller, SHIPMENT, true, counting);
    expect(await act(BODY)).toEqual({ kind: 'unreachable' });
    expect(await act({ ...BODY, reason: 'other' })).toEqual({ kind: 'server-error' });
    expect((await act(BODY)).kind).toBe('recorded');
    await act(BODY);
    expect(s.keys[0]).toBe(s.keys[1]);
    expect(s.keys[1]).toBe(s.keys[2]);
    expect(s.keys[3]).not.toBe(s.keys[2]);
  });

  it('a malformed 201 is a lost answer (server-error), the key kept', async () => {
    const s = scripted({ CreateSalesReturn: [created({ id: 'not-an-id', sales_return_number: 'R' }), created(SERVED_RETURN)] });
    const act = salesReturnCreate(s.caller, SHIPMENT, true, counting);
    expect(await act(BODY)).toEqual({ kind: 'server-error' });
    await act(BODY);
    expect(s.keys[0]).toBe(s.keys[1]);
  });

  // 30b′ plants: keep the key after the conflict → red; say "recorded as {n}" (name the newest as the caller's) → the page test.
  it('409 idempotency-key-conflict: the key is consumed; the shipment’s first page is re-read and its newest named', async () => {
    const s = scripted({ CreateSalesReturn: [conflict, created(SERVED_RETURN)], ListSalesReturns: [listedReturn('a7b2c3d4-0000-4000-8000-000000000009', 'RET-000009')] });
    const act = salesReturnCreate(s.caller, SHIPMENT, true, counting);
    expect(await act(BODY)).toEqual({ kind: 'earlier-recorded', newest: { id: 'a7b2c3d4-0000-4000-8000-000000000009', number: 'RET-000009' } });
    expect(s.ops).toEqual(['CreateSalesReturn', 'ListSalesReturns']);
    expect(s.queries[0]).toContain(`fulfilment_id=${SHIPMENT}`);
    await act(BODY);
    expect(s.keys[1]).not.toBe(s.keys[0]);
  });

  it('the conflict without the list permission reads nothing and names no number', async () => {
    const s = scripted({ CreateSalesReturn: [conflict] });
    expect(await salesReturnCreate(s.caller, SHIPMENT, false, counting)(BODY)).toEqual({ kind: 'earlier-recorded', newest: null });
    expect(s.ops).toEqual(['CreateSalesReturn']);
  });

  // 30 plants: pass the served text of quantity_within_shipped / error_returns_to_its_bin → red.
  it('rules: three in the page’s own words, the served ones as served, anything else REFUSED; the key kept', async () => {
    const rule = (r: string, message = 'served sentence'): ApiResult => ({ kind: 'refused', rule: r, message });
    const s = scripted({
      CreateSalesReturn: [
        rule('sales_return.quantity_within_shipped', 'Order line 1 shipped 5 …'),
        rule('sales_return.recorded_in_error_before_invoice'),
        rule('sales_return.error_returns_to_its_bin', 'Line 1 of this request left from a different location'),
        rule('sales_return.origin_bin_is_live', 'Location S-1 … is archived'),
        rule('warehouse.is_live', 'This order\'s warehouse is archived …'),
        rule('stock_level.on_hand_fits', 'Order line 1: taking this back …'),
        rule('sales_return.number_series_is_exhausted', 'No more numbers'),
        rule('transaction.contention', 'Try again'),
        rule('sales_return.returned_after_shipment', 'not reachable without a date'),
        { kind: 'forbidden' },
        { kind: 'not-found' },
        { kind: 'session-ended' },
      ],
    });
    const act = salesReturnCreate(s.caller, SHIPMENT, true, counting);
    const got = [];
    for (let i = 0; i < 12; i += 1) got.push(await act(BODY));
    expect(got).toEqual([
      { kind: 'quantity-over' },
      { kind: 'in-error-invoiced' },
      { kind: 'error-returns-to-origin' },
      { kind: 'served', message: 'Location S-1 … is archived' },
      { kind: 'served', message: 'This order\'s warehouse is archived …' },
      { kind: 'served', message: 'Order line 1: taking this back …' },
      { kind: 'served', message: 'No more numbers' },
      { kind: 'served', message: 'Try again' },
      { kind: 'refused' },
      { kind: 'forbidden' },
      { kind: 'not-found' },
      { kind: 'session-ended' },
    ]);
    expect(new Set(s.keys).size).toBe(1);
  });

  it('422: by pointer and code only, indexes kept as sent', async () => {
    const v = (pointer: string, code: string) => ({ pointer, code, message: 'served' });
    const s = scripted({
      CreateSalesReturn: [
        { kind: 'refused', rule: 'x', message: 'served', violations: [v('/lines/1/storage_location_id', 'storage_location.is_live'), v('/lines/0/quantity', 'not_a_positive_decimal'), v('/lines/2/quantity', 'stock_level.returned_quantity_fits'), v('/reason', 'required')] },
        { kind: 'refused', rule: 'x', message: 'served', violations: [v('/lines/0/fulfilment_line_id', 'unknown_reference')] },
        { kind: 'refused', rule: 'x', message: 'served', violations: [v('/lines', 'at_least_one_line')] },
        { kind: 'refused', rule: 'x', message: 'served', violations: [v('/lines/0/storage_location_id', 'not_a_uuid')] },
      ],
    });
    const act = salesReturnCreate(s.caller, SHIPMENT, true, counting);
    expect(await act(BODY)).toEqual({ kind: 'lines-refused', location: ['1'], quantity: ['0'], quantityFits: ['2'], unknownLine: false, noLines: false, reason: true });
    expect(await act(BODY)).toEqual({ kind: 'lines-refused', location: [], quantity: [], quantityFits: [], unknownLine: true, noLines: false, reason: false });
    expect(await act(BODY)).toEqual({ kind: 'lines-refused', location: [], quantity: [], quantityFits: [], unknownLine: false, noLines: true, reason: false });
    expect(await act(BODY)).toEqual({ kind: 'refused' });
  });
});
