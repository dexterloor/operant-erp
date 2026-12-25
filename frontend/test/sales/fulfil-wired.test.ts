import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ApiCaller, ApiResult, CallOptions } from '@/lib/bff/apiCall';
import type { PickList } from '@/lib/api/sales';
import { MAXIMUM_FULFILMENT_LINES } from '@/lib/sales/results';
import { fulfilmentCreate } from '@/lib/sales/wired';

// Sales S-1b, the Ship action (`lib/sales/wired.ts` `fulfilmentCreate`; s1b-ux-copy.md Revision 1 — FINAL §R1-3, §R1-6;
// s1b-sec.md F-1, F-3; b4-architecture.md Revision 14 R14-6). The fake caller answers by operation and records every
// operation it is asked for, in order, so each test pins exactly which reads follow the write (SEC F-1: GetPickList, and
// nothing else). The held key (R10-7, GR-2 H-1) is consumed only by a well-formed 201 and an idempotency-key conflict.

const ORDER = '5a1b2c3d-0000-4000-8000-0000000000a1';
const LINE_1 = '8d4e5f60-0000-4000-8000-000000000001';
const BIN = '91b2c3d4-0000-4000-8000-0000000000d1';
const SENT = [{ sales_order_line_id: LINE_1, quantity: '2', storage_location_id: BIN }];

const LIST: PickList = {
  id: ORDER,
  order_number: 'SO-000123',
  status: 'partially_fulfilled',
  customer: { id: 'c', code: 'NW-01', name: 'Northwind' },
  warehouse: { id: 'w', name: 'Main' },
  ship_to_line: '1 High Street',
  ship_to_city: 'Leeds',
  ship_to_postal_code: 'LS1 1AA',
  ship_to_country_code: 'GB',
  lines: [],
};
/** The whole served 201, extra fields included, so a test can prove only the number crosses (SEC F-3). */
const FULFILMENT = {
  id: '71b2c3d4-0000-4000-8000-0000000000e1',
  fulfilment_number: 'FUL-000007',
  shipped_at: '2026-11-27T02:00:00Z',
  sales_order: { id: ORDER, order_number: 'SO-000123' },
  shipped_by: { id: 'u', display_name: 'Sentinel Name' },
  lines: [{ id: 'fl', sales_order_line: { id: LINE_1, line_number: 1 }, inventory_item: { id: 'i', sku: 'SKU-X', name: 'Bolt' }, quantity: '2.000000', storage_location: { id: BIN, code: 'A-01' } }],
};

type Answer = ApiResult | 'throw';
const ok = (body: unknown): ApiResult => ({ kind: 'ok', status: 200, body });
const created = (body: unknown): ApiResult => ({ kind: 'ok', status: 201, body });
const refusal = (rule: string, extra: Partial<Extract<ApiResult, { kind: 'refused' }>> = {}): ApiResult => ({ kind: 'refused', rule, message: 'sentence', ...extra });
const invalid = (pointer: string, code: string): ApiResult => ({ kind: 'refused', rule: '', message: '', violations: [{ pointer, code, message: 'served words' }] });
const CONFLICT: ApiResult = { kind: 'refused', rule: '', message: '', problem: 'idempotency-key-conflict' };

function scripted(script: Record<string, Answer[]>) {
  const ops: string[] = [];
  const keys: (string | undefined)[] = [];
  const bodies: unknown[] = [];
  const queues = new Map(Object.entries(script).map(([k, v]) => [k, [...v]]));
  const caller: ApiCaller = {
    async call(operationId: string, params?: Readonly<Record<string, string>>, body?: unknown, options?: CallOptions) {
      ops.push(operationId);
      if (operationId === 'CreateFulfilment') {
        keys.push(options?.idempotencyKey);
        bodies.push(body);
      }
      expect(params).toEqual({ id: ORDER });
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
  return { caller, ops, keys, bodies };
}

let minted = 0;
const counting = () => `00000000-0000-4000-8000-${String(++minted).padStart(12, '0')}`;

describe('S-1b fulfilmentCreate — the write, then the pick list re-read (SEC F-1, F-3)', () => {
  it('a 201: CreateFulfilment, then GetPickList, nothing else; the result carries the number alone and the re-read', async () => {
    const s = scripted({ CreateFulfilment: [created(FULFILMENT)], GetPickList: [ok(LIST)] });
    const r = await fulfilmentCreate(s.caller, ORDER, counting)(SENT);
    expect(s.ops).toEqual(['CreateFulfilment', 'GetPickList']);
    expect(r).toEqual({ kind: 'recorded', fulfilmentNumber: 'FUL-000007', reread: { kind: 'ok', list: LIST } });
    // F-3 (a), (b): nothing else of the 201 reaches the caller.
    const text = JSON.stringify(r);
    for (const sentinel of ['Sentinel Name', '2026-11-27T02:00:00Z', FULFILMENT.id, 'SKU-X']) expect(text).not.toContain(sentinel);
  });

  it('the body: one {sales_order_line_id, quantity, storage_location_id} per row, in order, never shipped_at', async () => {
    const s = scripted({ CreateFulfilment: [created(FULFILMENT)], GetPickList: [ok(LIST)] });
    const two = [...SENT, { sales_order_line_id: 'b', quantity: '0.5', storage_location_id: 'c' }];
    await fulfilmentCreate(s.caller, ORDER, counting)(two);
    expect(s.bodies).toEqual([{ lines: two }]);
    expect(JSON.stringify(s.bodies[0])).not.toContain('shipped_at');
  });

  it('a 201 whose re-read fails, 404s or throws: recorded with a failed or not-found re-read, never a rejection', async () => {
    const failed = scripted({ CreateFulfilment: [created(FULFILMENT)], GetPickList: [{ kind: 'server-error' }] });
    expect(await fulfilmentCreate(failed.caller, ORDER, counting)(SENT)).toEqual({ kind: 'recorded', fulfilmentNumber: 'FUL-000007', reread: { kind: 'failed' } });
    const forbidden = scripted({ CreateFulfilment: [created(FULFILMENT)], GetPickList: [{ kind: 'forbidden' }] });
    expect(await fulfilmentCreate(forbidden.caller, ORDER, counting)(SENT)).toEqual({ kind: 'recorded', fulfilmentNumber: 'FUL-000007', reread: { kind: 'failed' } });
    const thrown = scripted({ CreateFulfilment: [created(FULFILMENT)], GetPickList: ['throw'] });
    expect(await fulfilmentCreate(thrown.caller, ORDER, counting)(SENT)).toEqual({ kind: 'recorded', fulfilmentNumber: 'FUL-000007', reread: { kind: 'failed' } });
    const malformed = scripted({ CreateFulfilment: [created(FULFILMENT)], GetPickList: [ok({ id: ORDER })] });
    expect(await fulfilmentCreate(malformed.caller, ORDER, counting)(SENT)).toEqual({ kind: 'recorded', fulfilmentNumber: 'FUL-000007', reread: { kind: 'failed' } });
    const gone = scripted({ CreateFulfilment: [created(FULFILMENT)], GetPickList: [{ kind: 'not-found' }] });
    expect(await fulfilmentCreate(gone.caller, ORDER, counting)(SENT)).toEqual({ kind: 'recorded', fulfilmentNumber: 'FUL-000007', reread: { kind: 'not-found' } });
  });

  it('F-3 (e): a 201 whose fulfilment_number is missing or empty is a server error, with no re-read', async () => {
    for (const body of [{ ...FULFILMENT, fulfilment_number: '' }, { ...FULFILMENT, fulfilment_number: 7 }, { id: 'x' }, null]) {
      const s = scripted({ CreateFulfilment: [created(body)] });
      expect(await fulfilmentCreate(s.caller, ORDER, counting)(SENT)).toEqual({ kind: 'server-error' });
      expect(s.ops).toEqual(['CreateFulfilment']);
    }
  });
});

describe('S-1b fulfilmentCreate — the held key (R10-7; GR-2 H-1)', () => {
  const rows: { name: string; first: Record<string, Answer[]>; rotates: boolean }[] = [
    { name: 'a well-formed 201', first: { CreateFulfilment: [created(FULFILMENT)], GetPickList: [ok(LIST)] }, rotates: true },
    { name: 'a key conflict', first: { CreateFulfilment: [CONFLICT], GetPickList: [ok(LIST)] }, rotates: true },
    { name: 'a key conflict whose re-read fails', first: { CreateFulfilment: [CONFLICT], GetPickList: [{ kind: 'server-error' }] }, rotates: true },
    { name: 'a malformed 201', first: { CreateFulfilment: [created({ id: 'x' })] }, rotates: false },
    { name: 'no response', first: { CreateFulfilment: [{ kind: 'unreachable' }] }, rotates: false },
    { name: 'a 5xx', first: { CreateFulfilment: [{ kind: 'server-error' }] }, rotates: false },
    { name: 'a throwing caller', first: { CreateFulfilment: ['throw'] }, rotates: false },
    { name: 'F1', first: { CreateFulfilment: [refusal('sales_order_line.is_not_over_fulfilled')], GetPickList: [ok(LIST)] }, rotates: false },
    { name: 'F7a', first: { CreateFulfilment: [refusal('fulfilment.fulfilment_number_is_unique_per_workspace')] }, rotates: false },
    { name: 'a 422', first: { CreateFulfilment: [invalid('/lines/0/quantity', 'not_a_positive_decimal')] }, rotates: false },
    { name: '403', first: { CreateFulfilment: [{ kind: 'forbidden' }] }, rotates: false },
  ];
  it.each(rows)('$name → the next press carries a new key: $rotates', async ({ first, rotates }) => {
    const s = scripted({ ...first, CreateFulfilment: [...first.CreateFulfilment!, created(FULFILMENT)], GetPickList: [...(first.GetPickList ?? []), ok(LIST)] });
    const ship = fulfilmentCreate(s.caller, ORDER, counting);
    await ship(SENT).catch(() => undefined);
    await ship(SENT);
    expect(s.keys).toHaveLength(2);
    expect(s.keys[0]).toMatch(/^[0-9a-f-]{36}$/);
    if (rotates) expect(s.keys[1]).not.toBe(s.keys[0]);
    else expect(s.keys[1]).toBe(s.keys[0]);
  });
});

describe('S-1b fulfilmentCreate — the refusal mapping (§R1-6)', () => {
  it('F1 → over-shipped with the line number from the anchored pattern, then the re-read; an unmatched text → null', async () => {
    const s = scripted({ CreateFulfilment: [refusal('sales_order_line.is_not_over_fulfilled', { message: 'Order line 3 would reach 9 shipped of 5 ordered. Shipping more than was ordered is not accepted.' })], GetPickList: [ok(LIST)] });
    expect(await fulfilmentCreate(s.caller, ORDER, counting)(SENT)).toEqual({ kind: 'over-shipped', lineNumbers: ['3'], reread: { kind: 'ok', list: LIST } });
    expect(s.ops).toEqual(['CreateFulfilment', 'GetPickList']);
    const odd = scripted({ CreateFulfilment: [refusal('sales_order_line.is_not_over_fulfilled', { message: 'Line 3 is over.' })], GetPickList: [{ kind: 'server-error' }] });
    expect(await fulfilmentCreate(odd.caller, ORDER, counting)(SENT)).toEqual({ kind: 'over-shipped', lineNumbers: null, reread: { kind: 'failed' } });
  });

  it('F2 → short-on-hand with every line number of the one- and several-line forms', async () => {
    const several = scripted({ CreateFulfilment: [refusal('stock_level.on_hand_covers_the_depletion', { message: 'Order lines 2, 5 ask for 7 of SKU-X from location A-01, which held 3 when this was checked. Nothing was shipped.' })], GetPickList: [ok(LIST)] });
    expect(await fulfilmentCreate(several.caller, ORDER, counting)(SENT)).toEqual({ kind: 'short-on-hand', lineNumbers: ['2', '5'], reread: { kind: 'ok', list: LIST } });
    const one = scripted({ CreateFulfilment: [refusal('stock_level.on_hand_covers_the_depletion', { message: 'Order line 2 asks for 7 of SKU-X from location A-01, which held 3 when this was checked. Nothing was shipped.' })], GetPickList: [ok(LIST)] });
    expect(await fulfilmentCreate(one.caller, ORDER, counting)(SENT)).toEqual({ kind: 'short-on-hand', lineNumbers: ['2'], reread: { kind: 'ok', list: LIST } });
  });

  it('F3 → warehouse-archived; F4 (a 422 on a row’s location) → location-refused with the sent index; any other 409 → stale; each re-read', async () => {
    const f3 = scripted({ CreateFulfilment: [refusal('warehouse.is_live')], GetPickList: [ok(LIST)] });
    expect(await fulfilmentCreate(f3.caller, ORDER, counting)(SENT)).toEqual({ kind: 'warehouse-archived', reread: { kind: 'ok', list: LIST } });
    for (const code of ['storage_location.is_pickable', 'storage_location.belongs_to_fulfilling_warehouse', 'unknown_reference']) {
      const f4 = scripted({ CreateFulfilment: [invalid('/lines/0/storage_location_id', code)], GetPickList: [ok(LIST)] });
      expect(await fulfilmentCreate(f4.caller, ORDER, counting)(SENT), code).toEqual({ kind: 'location-refused', sentIndexes: ['0'], reread: { kind: 'ok', list: LIST } });
    }
    const stale = scripted({ CreateFulfilment: [refusal('sales_order.status_transition_is_legal')], GetPickList: [ok(LIST)] });
    expect(await fulfilmentCreate(stale.caller, ORDER, counting)(SENT)).toEqual({ kind: 'stale', reread: { kind: 'ok', list: LIST } });
  });

  it('F5, F7a and F7b → served, with no re-read (exactly one call)', async () => {
    for (const rule of ['sales_order.is_archived', 'fulfilment.fulfilment_number_is_unique_per_workspace', 'fulfilment.number_series_is_exhausted']) {
      const s = scripted({ CreateFulfilment: [refusal(rule, { message: `served ${rule}` })] });
      expect(await fulfilmentCreate(s.caller, ORDER, counting)(SENT), rule).toEqual({ kind: 'served', message: `served ${rule}` });
      expect(s.ops).toEqual(['CreateFulfilment']);
    }
  });

  it('a key conflict → earlier-recorded with the re-read; the 422 shapes the client refuses first; anything else unexplained', async () => {
    const c = scripted({ CreateFulfilment: [CONFLICT], GetPickList: [ok(LIST)] });
    expect(await fulfilmentCreate(c.caller, ORDER, counting)(SENT)).toEqual({ kind: 'earlier-recorded', reread: { kind: 'ok', list: LIST } });
    const cases: [ApiResult, unknown][] = [
      [invalid('/lines/0/quantity', 'not_a_positive_decimal'), { kind: 'quantity-invalid', sentIndexes: ['0'] }],
      [invalid('/lines', 'at_least_one_line'), { kind: 'nothing-to-ship' }],
      [invalid('/lines', 'too_many_lines'), { kind: 'too-many-lines' }],
      [invalid('/lines/0/sales_order_line_id', 'not_a_uuid'), { kind: 'unexplained' }],
      [invalid('/shipped_at', 'in_the_future'), { kind: 'unexplained' }],
      [{ kind: 'refused', rule: '', message: '' }, { kind: 'unexplained' }],
    ];
    for (const [answer, expected] of cases) {
      const s = scripted({ CreateFulfilment: [answer] });
      expect(await fulfilmentCreate(s.caller, ORDER, counting)(SENT)).toEqual(expected);
      expect(s.ops).toEqual(['CreateFulfilment']);
    }
  });

  it('403, 404, no response, 5xx and 401 pass through; a throwing caller is unreachable', async () => {
    for (const kind of ['forbidden', 'not-found', 'unreachable', 'server-error', 'session-ended'] as const) {
      const s = scripted({ CreateFulfilment: [{ kind }] });
      expect(await fulfilmentCreate(s.caller, ORDER, counting)(SENT)).toEqual({ kind });
    }
    const t = scripted({ CreateFulfilment: ['throw'] });
    expect(await fulfilmentCreate(t.caller, ORDER, counting)(SENT)).toEqual({ kind: 'unreachable' });
  });
});

describe('S-1b — the client row bound is the served one (sales-plan.md L-9; commit RED L-3)', () => {
  it('MAXIMUM_FULFILMENT_LINES equals Fulfilment.CreateFulfilmentInput.lines.maxItems in contracts/openapi.json', () => {
    const openapi = JSON.parse(readFileSync(path.resolve(__dirname, '../../../contracts/openapi.json'), 'utf8')) as {
      components: { schemas: Record<string, { properties?: Record<string, { maxItems?: unknown }> }> };
    };
    const served = openapi.components.schemas['Fulfilment.CreateFulfilmentInput']?.properties?.lines?.maxItems;
    expect(typeof served).toBe('number');
    expect(MAXIMUM_FULFILMENT_LINES).toBe(served);
  });
});
