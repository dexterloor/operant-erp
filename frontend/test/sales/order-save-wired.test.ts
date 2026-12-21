import { describe, expect, it } from 'vitest';
import type { ApiCaller, ApiResult, CallOptions } from '@/lib/bff/apiCall';
import type { SalesOrder, SalesOrderLine } from '@/lib/api/sales';
import { readOf, type ReadFailure } from '@/lib/bff/reads';
import { loadSalesOrderLinesWithUnits, type OrderLinesLoad } from '@/lib/sales/orders';
import { ORDER_EDIT_GATES } from '@/lib/sales/results';
import { salesOrderSave, type SalesOrderWiring } from '@/lib/sales/wired';

// Sales S-4a, the header Save (`lib/sales/wired.ts` `salesOrderSave`; s4a-fe-lead-confirms.md Revision 1 — FINAL D-2, D-3,
// D-9; s4a-ux-copy.md Revision 1 — FINAL F-D, F-E). Pure: a scripted caller answers by operation and records every request
// in order, and a recording wiring stands in for the page, so each test pins which reads follow the write, what is
// committed (with which lines), and what the action answers. Each test names the mutation that turns it red.

const ORDER = '5a1b2c3d-0000-4000-8000-0000000000a1';
const ITEM_A = '6b2c3d4e-0000-4000-8000-0000000000b1';
const ITEM_B = '6b2c3d4e-0000-4000-8000-0000000000b2';
const CUSTOMER_B = 'c1b2c3d4-0000-4000-8000-0000000000c2';
const ADDRESS_B = 'a1b2c3d4-0000-4000-8000-0000000000e2';
const WAREHOUSE_B = 'c1b2c3d4-0000-4000-8000-0000000000d2';
const CONTENTION = 'Some of the same records were being changed at the same moment. Nothing was saved; try again.';

const order = (over: Partial<SalesOrder> = {}): SalesOrder => ({
  id: ORDER,
  order_number: 'SO-000123',
  status: 'draft',
  customer: { id: 'c1b2c3d4-0000-4000-8000-0000000000c1', code: 'NW-01', name: 'Northwind' },
  warehouse: { id: 'c1b2c3d4-0000-4000-8000-0000000000d1', name: 'Main warehouse' },
  currency_code: 'GBP',
  total_amount: '100.0000',
  ordered_at: null,
  created_by: null,
  ship_to_line: '1 High Street',
  ship_to_city: 'Leeds',
  ship_to_postal_code: 'LS1 1AA',
  ship_to_country_code: 'GB',
  archived_at: null,
  ...over,
});
const line = (n: number, itemId: string, over: Partial<SalesOrderLine> = {}): SalesOrderLine => ({
  id: `l${n}`,
  line_number: n,
  inventory_item: { id: itemId, sku: `SKU-${n}`, name: `Item ${n}` },
  quantity: '5.000000',
  quantity_fulfilled: '0.000000',
  quantity_outstanding: '5.000000',
  unit_price: '20.0000',
  unit_of_measure_code: itemId === ITEM_B ? 'KG' : 'EA',
  archived_at: null,
  ...over,
});
const item = (id: string, unit: string) => ({ id, sku: 'S', name: 'Thing', unit_of_measure_code: unit });

type Answer = ApiResult | 'throw';
const ok = (body: unknown): ApiResult => ({ kind: 'ok', status: 200, body });
const linesBody = (lines: SalesOrderLine[]) => ok({ items: lines, next_cursor: null, previous_cursor: null });
const conflict = (rule: string, message = 'served sentence'): ApiResult => ({ kind: 'refused', rule, message });
const unprocessable = (...violations: { pointer: string; code: string }[]): ApiResult => ({ kind: 'refused', rule: violations[0]?.code ?? '', message: '', violations: violations.map((v) => ({ ...v, message: 'served words' })) });

function scripted(script: Record<string, Answer[]>) {
  const ops: string[] = [];
  const bodies: unknown[] = [];
  const options: (CallOptions | undefined)[] = [];
  const queues = new Map(Object.entries(script).map(([k, v]) => [k, [...v]]));
  const caller: ApiCaller = {
    async call(operationId: string, _params?: Readonly<Record<string, string>>, body?: unknown, o?: CallOptions) {
      ops.push(operationId);
      if (operationId === 'UpdateSalesOrder') {
        bodies.push(body);
        options.push(o);
      }
      const next = queues.get(operationId)?.shift();
      if (next === undefined) throw new Error(`unscripted ${operationId}`);
      if (next === 'throw') throw new TypeError('Failed to fetch');
      return next;
    },
    operation() {
      throw new Error('not used');
    },
  };
  return { caller, ops, bodies, options };
}

/** A recording page: every commit (order, lines, stamp) and every failed re-read, in order. */
function wiring(caller: ApiCaller, readLines = true) {
  const commits: { order: SalesOrder; lines: OrderLinesLoad | null; asOf: number }[] = [];
  const failures: { failure: ReadFailure; asOf: number }[] = [];
  let stamps = 0;
  const w: SalesOrderWiring = {
    caller,
    id: ORDER,
    stamp: () => ++stamps,
    readLines,
    setOrder: async (o, lines, asOf) => {
      commits.push({ order: o, lines, asOf });
    },
    onRereadFailed: (failure, asOf) => {
      failures.push({ failure, asOf });
    },
  };
  return { w, commits, failures };
}

describe('S-4a gate set (D-1)', () => {
  it('ORDER_EDIT_GATES is the write, then the three reads the fields need, in that order', () => {
    // mut: drop ListCustomers from the set → red.
    expect(ORDER_EDIT_GATES).toEqual(['UpdateSalesOrder', 'ListCustomers', 'ListCustomerAddresses', 'ListWarehouses']);
  });
});

describe('S-4a loadSalesOrderLinesWithUnits — the one browser copy of the lines-and-units join (D-2 1)', () => {
  const read = (script: Record<string, Answer[]>) => scripted(script);
  it('ok: the lines, then GetItem once per distinct item; units cross as id → code', async () => {
    const s = read({ ListSalesOrderLines: [linesBody([line(1, ITEM_A), line(2, ITEM_A), line(3, ITEM_B)])], GetItem: [ok(item(ITEM_A, 'EA')), ok(item(ITEM_B, 'KG'))] });
    const r = await loadSalesOrderLinesWithUnits(readOf(s.caller), ORDER);
    expect(s.ops).toEqual(['ListSalesOrderLines', 'GetItem', 'GetItem']);
    expect(r).toEqual({ kind: 'ok', lines: [line(1, ITEM_A), line(2, ITEM_A), line(3, ITEM_B)], units: { [ITEM_A]: 'EA', [ITEM_B]: 'KG' } });
  });
  it('a units failure is the section’s own failure (its kind), and session-ended from either read is itself', async () => {
    // mut: turn a units failure into ok with empty units → red.
    const a = read({ ListSalesOrderLines: [linesBody([line(1, ITEM_A)])], GetItem: [{ kind: 'unreachable' }] });
    expect(await loadSalesOrderLinesWithUnits(readOf(a.caller), ORDER)).toEqual({ kind: 'unreachable' });
    const b = read({ ListSalesOrderLines: [{ kind: 'session-ended' }] });
    expect(await loadSalesOrderLinesWithUnits(readOf(b.caller), ORDER)).toEqual({ kind: 'session-ended' });
    expect(b.ops).toEqual(['ListSalesOrderLines']);
    const c = read({ ListSalesOrderLines: [linesBody([line(1, ITEM_A)])], GetItem: [{ kind: 'session-ended' }] });
    expect(await loadSalesOrderLinesWithUnits(readOf(c.caller), ORDER)).toEqual({ kind: 'session-ended' });
  });
});

describe('S-4a salesOrderSave — the request (D-8; F-B)', () => {
  it('sends only the changed members, copied by name, and no Idempotency-Key', async () => {
    // mut: spread `changes` into the body (an undefined key crosses) or send a key → red.
    const s = scripted({ UpdateSalesOrder: [ok(order())], GetSalesOrder: [ok(order())], ListSalesOrderLines: [linesBody([])] });
    const p = wiring(s.caller);
    await salesOrderSave(p.w)({ warehouse_id: WAREHOUSE_B, customer_id: undefined, ship_to_address_id: undefined });
    expect(s.bodies).toEqual([{ warehouse_id: WAREHOUSE_B }]);
    expect(Object.keys(s.bodies[0] as object)).toEqual(['warehouse_id']);
    expect(s.options[0]?.idempotencyKey).toBeUndefined();
  });
  it('a thrown call is unreachable, with no re-read', async () => {
    const s = scripted({ UpdateSalesOrder: ['throw'] });
    expect(await salesOrderSave(wiring(s.caller).w)({ warehouse_id: WAREHOUSE_B })).toEqual({ kind: 'unreachable' });
    expect(s.ops).toEqual(['UpdateSalesOrder']);
  });
});

describe('S-4a salesOrderSave — after a 200 (D-2, F-A (a), F-F)', () => {
  it('re-reads the order and commits it with its live lines and units in one commit; `saved` carries the body', async () => {
    // T-13a (lib half). mut: commit the 200 body's total alone → red (the re-read's total and lines are what is committed).
    const body = order({ total_amount: '150.0000' });
    const reading = order({ total_amount: '170.0000' });
    const s = scripted({ UpdateSalesOrder: [ok(body)], GetSalesOrder: [ok(reading)], ListSalesOrderLines: [linesBody([line(1, ITEM_A), line(2, ITEM_B)])], GetItem: [ok(item(ITEM_A, 'EA')), ok(item(ITEM_B, 'KG'))] });
    const p = wiring(s.caller);
    const r = await salesOrderSave(p.w)({ warehouse_id: WAREHOUSE_B });
    expect(r).toEqual({ kind: 'saved', order: body });
    expect(s.ops).toEqual(['UpdateSalesOrder', 'GetSalesOrder', 'ListSalesOrderLines', 'GetItem', 'GetItem']);
    expect(p.commits).toEqual([{ order: reading, lines: { kind: 'ok', lines: [line(1, ITEM_A), line(2, ITEM_B)], units: { [ITEM_A]: 'EA', [ITEM_B]: 'KG' } }, asOf: 1 }]);
    expect(p.failures).toEqual([]);
  });
  it('a failed re-read commits the 200 body over lines READ AGAIN, then reports the failure (key 45 with `saved`)', async () => {
    // T-13d / T-13c (lib half). mut: commit the body with no lines read (or skip onRereadFailed) → red.
    const body = order({ total_amount: '150.0000' });
    const s = scripted({ UpdateSalesOrder: [ok(body)], GetSalesOrder: [{ kind: 'unreachable' }], ListSalesOrderLines: [linesBody([line(7, ITEM_B)])], GetItem: [ok(item(ITEM_B, 'KG'))] });
    const p = wiring(s.caller);
    expect(await salesOrderSave(p.w)({ warehouse_id: WAREHOUSE_B })).toEqual({ kind: 'saved', order: body });
    expect(s.ops).toEqual(['UpdateSalesOrder', 'GetSalesOrder', 'ListSalesOrderLines', 'GetItem']);
    expect(p.commits).toEqual([{ order: body, lines: { kind: 'ok', lines: [line(7, ITEM_B)], units: { [ITEM_B]: 'KG' } }, asOf: 1 }]);
    expect(p.failures).toEqual([{ failure: 'unreachable', asOf: 1 }]);
  });
  it('a viewer without the lines read: the reading is committed with `null` lines and no lines are read', async () => {
    // mut: read lines regardless of `readLines` → red (an unscripted read throws).
    const s = scripted({ UpdateSalesOrder: [ok(order())], GetSalesOrder: [ok(order())] });
    const p = wiring(s.caller, false);
    await salesOrderSave(p.w)({ warehouse_id: WAREHOUSE_B });
    expect(s.ops).toEqual(['UpdateSalesOrder', 'GetSalesOrder']);
    expect(p.commits[0]!.lines).toBeNull();
  });
  it('a malformed 200 body is a server error, with no re-read and no commit', async () => {
    const s = scripted({ UpdateSalesOrder: [ok({ id: ORDER })] });
    const p = wiring(s.caller);
    expect(await salesOrderSave(p.w)({ warehouse_id: WAREHOUSE_B })).toEqual({ kind: 'server-error' });
    expect(p.commits).toEqual([]);
  });
});

describe('S-4a salesOrderSave — a 422 never re-reads; only a SENT field is mapped (D-3, D-9, F-D)', () => {
  it('an empty 422 (`errors: []`) is the generic refusal, with no GetSalesOrder request', async () => {
    // L-3. mut: test `violations.length > 0` instead of `violations !== undefined` → red (it re-reads).
    const s = scripted({ UpdateSalesOrder: [{ kind: 'refused', rule: '', message: '', violations: [] }] });
    const p = wiring(s.caller);
    expect(await salesOrderSave(p.w)({ warehouse_id: WAREHOUSE_B })).toEqual({ kind: 'refused', message: null });
    expect(s.ops).toEqual(['UpdateSalesOrder']);
  });
  it('`unknown_reference` at each sent field is named, in field order (customer, ship-to, warehouse)', async () => {
    // mut: keep the served order of violations → red.
    const s = scripted({ UpdateSalesOrder: [unprocessable({ pointer: '/warehouse_id', code: 'unknown_reference' }, { pointer: '/customer_id', code: 'unknown_reference' }, { pointer: '/ship_to_address_id', code: 'unknown_reference' })] });
    const r = await salesOrderSave(wiring(s.caller).w)({ customer_id: CUSTOMER_B, ship_to_address_id: ADDRESS_B, warehouse_id: WAREHOUSE_B });
    expect(r).toEqual({ kind: 'invalid', fields: [{ field: 'customer_id', code: 'unknown_reference' }, { field: 'ship_to_address_id', code: 'unknown_reference' }, { field: 'warehouse_id', code: 'unknown_reference' }], formErrors: false });
    expect(s.ops).toEqual(['UpdateSalesOrder']);
  });
  it('T-29: the FK fallback on a ship-to-only Save (both pointers unsent) is the generic refusal, choices kept, no re-read', async () => {
    // mut: map by pointer only (ignore what was sent) → red.
    const s = scripted({ UpdateSalesOrder: [unprocessable({ pointer: '/customer_id', code: 'unknown_reference' }, { pointer: '/warehouse_id', code: 'unknown_reference' })] });
    expect(await salesOrderSave(wiring(s.caller).w)({ ship_to_address_id: ADDRESS_B })).toEqual({ kind: 'refused', message: null });
    expect(s.ops).toEqual(['UpdateSalesOrder']);
  });
  it('a sent field with an unmapped code (`not_a_uuid`) is the generic refusal, choices kept', async () => {
    // D-9. mut: map by pointer only (any code) → red.
    const s = scripted({ UpdateSalesOrder: [unprocessable({ pointer: '/warehouse_id', code: 'not_a_uuid' })] });
    expect(await salesOrderSave(wiring(s.caller).w)({ warehouse_id: WAREHOUSE_B })).toEqual({ kind: 'refused', message: null });
  });
  it('L-4: `required` at /ship_to_address_id with `customer_id` sent maps to the field (the new-customer sentence)', async () => {
    // mut: drop it as unsent (ship_to_address_id was not in the body) → red.
    const s = scripted({ UpdateSalesOrder: [unprocessable({ pointer: '/ship_to_address_id', code: 'required' })] });
    expect(await salesOrderSave(wiring(s.caller).w)({ customer_id: CUSTOMER_B })).toEqual({ kind: 'invalid', fields: [{ field: 'ship_to_address_id', code: 'required' }], formErrors: false });
  });
  it('a dropped unsent-field violation sets no formErrors; a non-field violation beside a field one sets it (MIXED_FIELDS_TOO)', async () => {
    // mut: count a dropped violation as `other` → red on the first; drop non-field ones → red on the second.
    const a = scripted({ UpdateSalesOrder: [unprocessable({ pointer: '/warehouse_id', code: 'unknown_reference' }, { pointer: '/customer_id', code: 'unknown_reference' })] });
    expect(await salesOrderSave(wiring(a.caller).w)({ warehouse_id: WAREHOUSE_B })).toEqual({ kind: 'invalid', fields: [{ field: 'warehouse_id', code: 'unknown_reference' }], formErrors: false });
    const b = scripted({ UpdateSalesOrder: [unprocessable({ pointer: '/warehouse_id', code: 'unknown_reference' }, { pointer: '', code: 'something' })] });
    expect(await salesOrderSave(wiring(b.caller).w)({ warehouse_id: WAREHOUSE_B })).toEqual({ kind: 'invalid', fields: [{ field: 'warehouse_id', code: 'unknown_reference' }], formErrors: true });
  });
});

describe('S-4a salesOrderSave — any 409 re-reads; the reading decides first, then the rule (D-3, F-E)', () => {
  const NOT_DRAFT = 'sales_order.is_editable_only_while_draft';
  const ARCHIVED = 'sales_order.is_archived';
  const CONTENTION_RULE = 'transaction.contention';

  it('row 1 — a live non-draft reading is committed with its lines → no-longer-draft, whatever the rule (T-22b: contention)', async () => {
    // mut: key by rule only (contention → its served sentence) → red.
    const reading = order({ status: 'confirmed', ordered_at: '2026-03-04T11:00:00Z' });
    for (const rule of [NOT_DRAFT, CONTENTION_RULE, 'something.else']) {
      const s = scripted({ UpdateSalesOrder: [conflict(rule, rule === CONTENTION_RULE ? CONTENTION : 'x')], GetSalesOrder: [ok(reading)], ListSalesOrderLines: [linesBody([line(1, ITEM_A)])], GetItem: [ok(item(ITEM_A, 'EA'))] });
      const p = wiring(s.caller);
      expect(await salesOrderSave(p.w)({ warehouse_id: WAREHOUSE_B }), rule).toEqual({ kind: 'no-longer-draft', order: reading });
      expect(p.commits, rule).toEqual([{ order: reading, lines: { kind: 'ok', lines: [line(1, ITEM_A)], units: { [ITEM_A]: 'EA' } }, asOf: 1 }]);
    }
  });
  it('row 2 — a deleted reading is committed with NO lines → deleted-elsewhere, whatever the rule (T-22c contention, T-21c unknown)', async () => {
    // M-2. mut: return contention's served sentence for a deleted reading → red.
    const reading = order({ archived_at: '2026-03-05T09:00:00Z' });
    for (const rule of [ARCHIVED, CONTENTION_RULE, 'something.else']) {
      const s = scripted({ UpdateSalesOrder: [conflict(rule, rule === CONTENTION_RULE ? CONTENTION : 'x')], GetSalesOrder: [ok(reading)] });
      const p = wiring(s.caller);
      expect(await salesOrderSave(p.w)({ warehouse_id: WAREHOUSE_B }), rule).toEqual({ kind: 'deleted-elsewhere', order: reading });
      expect(s.ops, rule).toEqual(['UpdateSalesOrder', 'GetSalesOrder']);
      expect(p.commits, rule).toEqual([{ order: reading, lines: null, asOf: 1 }]);
    }
  });
  it('row 3 — a live draft is NOT committed: contention → its served sentence; any other rule → no message (T-21b)', async () => {
    // mut: commit a live-draft reading, or show the served text for `is_archived` → red.
    const s = scripted({ UpdateSalesOrder: [conflict(CONTENTION_RULE, CONTENTION), conflict(ARCHIVED, 'This sales order has been deleted.')], GetSalesOrder: [ok(order()), ok(order())] });
    const p = wiring(s.caller);
    const save = salesOrderSave(p.w);
    expect(await save({ warehouse_id: WAREHOUSE_B })).toEqual({ kind: 'refused', message: CONTENTION });
    expect(await save({ warehouse_id: WAREHOUSE_B })).toEqual({ kind: 'refused', message: null });
    expect(p.commits).toEqual([]);
    expect(s.ops).toEqual(['UpdateSalesOrder', 'GetSalesOrder', 'UpdateSalesOrder', 'GetSalesOrder']);
  });
  it('row 4 — a failed re-read: not-draft or archived → changed-since-loaded (T-20b); contention → served; other → no message; each reports the failure', async () => {
    // mut: return the refusal as sent for `is_archived` (no changedSinceLoaded), or skip onRereadFailed → red.
    const cases: [string, string, unknown][] = [
      [NOT_DRAFT, 'x', { kind: 'changed-since-loaded' }],
      [ARCHIVED, 'x', { kind: 'changed-since-loaded' }],
      [CONTENTION_RULE, CONTENTION, { kind: 'refused', message: CONTENTION }],
      ['something.else', 'x', { kind: 'refused', message: null }],
    ];
    for (const [rule, message, expected] of cases) {
      const s = scripted({ UpdateSalesOrder: [conflict(rule, message)], GetSalesOrder: [{ kind: 'server-error' }] });
      const p = wiring(s.caller);
      expect(await salesOrderSave(p.w)({ warehouse_id: WAREHOUSE_B }), rule).toEqual(expected);
      expect(p.failures, rule).toEqual([{ failure: 'server-error', asOf: 1 }]);
      expect(p.commits, rule).toEqual([]);
    }
  });
  it('a re-read that throws is a failed re-read, never a rejection', async () => {
    const s = scripted({ UpdateSalesOrder: [conflict(NOT_DRAFT)], GetSalesOrder: ['throw'] });
    const p = wiring(s.caller);
    expect(await salesOrderSave(p.w)({ warehouse_id: WAREHOUSE_B })).toEqual({ kind: 'changed-since-loaded' });
    expect(p.failures).toEqual([{ failure: 'server-error', asOf: 1 }]);
  });
});

describe('S-4a salesOrderSave — every other answer is passed on as its kind, with no re-read (F-E)', () => {
  it.each(['forbidden', 'not-found', 'session-ended', 'unreachable', 'server-error'] as const)('%s', async (kind) => {
    const s = scripted({ UpdateSalesOrder: [{ kind } as ApiResult] });
    const p = wiring(s.caller);
    expect(await salesOrderSave(p.w)({ warehouse_id: WAREHOUSE_B })).toEqual({ kind });
    expect(s.ops).toEqual(['UpdateSalesOrder']);
    expect(p.commits).toEqual([]);
  });
});
