import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RETURNS_FOR_SHIPMENT, SALES_RETURN_CREDIT, SALES_RETURN_REASON, returnCreditLabel, returnReasonLabel } from '@/copy/sales';
import type { Read, ReadRequest } from '@/lib/bff/reads';
import { gateCode, wireEnum } from '@/lib/bff/surface';
import { addressedReturnView, isSalesReturn, loadReturns, loadSalesReturn, loadShipmentReturns, RETURN_GATES, RETURN_REASONS, RETURN_VIEWS, RETURNS_LIST_GATE, returnCreditKey, returnReasonKey, returnViewsFor } from '@/lib/sales/returns';

// Credit family F-3a, the pure half (f3-fe-lead-design.md §9 tests 1, 3 (lists), 4, 13′ and the loaders' cut, 22′'s row keys).
// Each test names its plant. Every fixture is a shape the server can serve (R-9's rule).

type Spec = { paths: Record<string, Record<string, { operationId?: string; parameters?: { name: string; schema?: { enum?: string[]; type?: unknown } }[] }>>; components: { schemas: Record<string, { properties: Record<string, { enum?: string[] }> }> } };
const spec = JSON.parse(readFileSync(join(__dirname, '../../../contracts/openapi.json'), 'utf8')) as Spec;
const op = (id: string) => Object.values(spec.paths).flatMap((p) => Object.values(p)).find((o) => o.operationId === id)!;

const line = {
  id: 'l1',
  fulfilment_line: { id: 'fl1', sales_order_line: { id: 'sol1', line_number: 1 }, inventory_item: { id: 'i1', sku: 'SKU-1', name: 'Bolt' }, storage_location: { id: 'b1', code: 'BIN-SENTINEL' } },
  inventory_item: { id: 'i1', sku: 'SKU-1', name: 'Bolt' },
  quantity: '2.000000',
  storage_location: { id: 'b1', code: 'BIN-SENTINEL' },
  quantity_credited: '0.000000',
  unit_of_measure_code: 'EA',
};
export const aReturn = (over: Record<string, unknown> = {}) => ({
  id: '0190a000-0000-7000-8000-000000000001',
  sales_return_number: 'RET-000001',
  reason: 'defective',
  returned_at: '2026-12-01T10:00:00Z',
  fulfilment: { id: 'f1', fulfilment_number: 'FUL-000001' },
  invoice: { id: 'inv1', invoice_number: 'INV-SENTINEL' },
  credit_target: null,
  deducts: false,
  recorded_by: { id: 'u1', display_name: 'Wanda' },
  created_at: '2026-12-01T10:00:00Z',
  lines: [line],
  ...over,
});

describe('test 1 — the gate sets', () => {
  // F-3a deviation D-1: RECORD_RETURN_GATES (and its plants) enter with F-3b, which wires CreateSalesReturn.
  it('RETURN_GATES is GetSalesReturn and the list gate ListSalesReturns, each resolving to sales_return.view (plant: add GetItem to RETURN_GATES → red)', () => {
    expect(RETURNS_LIST_GATE).toBe('ListSalesReturns');
    expect(RETURN_GATES).toEqual(['GetSalesReturn']);
    expect(gateCode('ListSalesReturns')).toBe('sales_return.view');
    expect(gateCode('GetSalesReturn')).toBe('sales_return.view');
  });
});

describe('test 3 — the reason list equals the served input enum', () => {
  it('RETURN_REASONS is CreateSalesReturnInput.reason’s enum, same order (plant: drop recorded_in_error → red)', () => {
    expect([...RETURN_REASONS]).toEqual(spec.components.schemas['SalesReturn.CreateSalesReturnInput']!.properties.reason!.enum);
  });
  it('BK-59: the return itself serves exactly these reasons, in this order (plant: drop recorded_in_error → red)', () => {
    expect([...RETURN_REASONS]).toEqual(wireEnum('SalesReturn', 'reason'));
  });
  it('each reason has UX’s label; any other served string is unknown and renders as served (plant: map unknown to other → red)', () => {
    for (const r of RETURN_REASONS) expect(returnReasonKey(r)).toBe(r);
    expect(Object.keys(SALES_RETURN_REASON).sort()).toEqual([...RETURN_REASONS].sort());
    expect(returnReasonLabel('recorded_in_error')).toBe('Shipment recorded by mistake');
    expect(returnReasonLabel('damaged_in_transit')).toBe('Damaged in transit');
    expect(returnReasonKey('lost_in_post')).toBe('unknown');
    expect(returnReasonLabel('lost_in_post')).toBe('lost_in_post');
  });
});

describe('test 4 — the register’s views each send one served filter', () => {
  const params = op('ListSalesReturns').parameters!;
  // `adjustment_decided` was forbidden here until 2026-12-25. Owner ruling D1b lets finance record "Already credited" alone, with a
  // review list for the owner (s1225b-ship-red.md, H-1), and `matched` is that list. `decided_since` stays unused: a date would
  // need its instruction to start each review a little before the last one.
  it('each view names a served parameter and one of its served values; Recorded as already credited sends same, and decided_since is not used (plant: send true → red)', () => {
    expect(RETURN_VIEWS.map((v) => v.key)).toEqual(['all', 'creditable', 'deducts', 'blocked', 'decision', 'matched']);
    for (const v of RETURN_VIEWS) {
      if (v.filter === null) continue;
      expect(params.map((p) => p.name)).toContain(v.filter);
      expect(params.find((p) => p.name === v.filter)!.schema!.enum, v.key).toContain(v.value);
      expect(v.filter).not.toBe('decided_since');
    }
    expect(RETURN_VIEWS.map((v) => (v.filter === null ? null : `${v.filter}=${v.value}`))).toEqual([null, 'creditable=true', 'deducts=true', 'credit_blocked_by_payment=true', 'adjustment_decision_owed=true', 'adjustment_decided=same']);
  });
  it('the payment and both decision views are offered only to an invoice.view holder; an address naming one for anyone else falls back to All (test 11’s pure half)', () => {
    expect(returnViewsFor(false).map((v) => v.key)).toEqual(['all', 'creditable', 'deducts']);
    expect(returnViewsFor(true).map((v) => v.key)).toEqual(['all', 'creditable', 'deducts', 'blocked', 'decision', 'matched']);
    expect(addressedReturnView({ status: 'matched' }, false)).toBe('all');
    expect(addressedReturnView({ status: 'matched' }, true)).toBe('matched');
    expect(addressedReturnView({ status: 'decision' }, false)).toBe('all');
    expect(addressedReturnView({ status: 'decision' }, true)).toBe('decision');
    expect(addressedReturnView({ status: 'blocked' }, false)).toBe('all');
    expect(addressedReturnView({ status: 'blocked' }, true)).toBe('blocked');
    expect(addressedReturnView({ status: 'creditable' }, false)).toBe('creditable');
    expect(addressedReturnView({ status: 'nonsense' }, true)).toBe('all');
    expect(addressedReturnView({}, true)).toBe('all');
  });
});

describe('test 13′ — one credit label per return, from served fields only (R-3, FP-11)', () => {
  it('decision owed, then set against the bill, then invoice already paid, then credit owed, else nothing to credit now', () => {
    expect(returnCreditKey(aReturn({ adjustment_decision_owed: true }))).toBe('decisionOwed');
    expect(returnCreditKey(aReturn({ deducts: true, invoice: null }))).toBe('deducted');
    expect(returnCreditKey(aReturn({ credit_blocked_by_payment: true }))).toBe('blockedByPayment');
    expect(returnCreditKey(aReturn({ credit_target: { id: 'inv1', invoice_number: 'INV-1' }, credit_blocked_by_payment: false }))).toBe('toCredit');
    expect(returnCreditKey(aReturn())).toBe('notOpen');
  });
  it('blocked by payment is read with credit_target null (plant: check credit_target before credit_blocked_by_payment → red)', () => {
    expect(returnCreditKey(aReturn({ credit_target: null, credit_blocked_by_payment: true }))).toBe('blockedByPayment');
  });
  it('a creditable return with a decision owed reads decisionOwed (FP-11 plant: check credit_target before adjustment_decision_owed → red)', () => {
    expect(returnCreditKey(aReturn({ credit_target: { id: 'inv1', invoice_number: 'INV-1' }, adjustment_decision_owed: true, deducts: false, credit_blocked_by_payment: false }))).toBe('decisionOwed');
  });
  it('the labels are UX’s words (key 91, R1-1)', () => {
    expect(Object.fromEntries(Object.entries(SALES_RETURN_CREDIT).map(([k, l]) => [k, l.label]))).toEqual({
      decisionOwed: 'Decision needed',
      blockedByPayment: 'Invoice already paid',
      toCredit: 'Credit owed',
      deducted: 'Set against the bill',
      notOpen: 'Nothing to credit now',
    });
    expect(returnCreditLabel('toCredit')).toBe('Credit owed');
  });
});

function recorder(body: unknown, kind: 'ok' | 'forbidden' | 'server-error' = 'ok') {
  const calls: { operation: string; request: ReadRequest | undefined }[] = [];
  const read: Read = async (operation, request) => {
    calls.push({ operation, request });
    return kind === 'ok' ? { kind: 'ok', body } : { kind };
  };
  return { read, calls };
}
const page = (items: unknown[]) => ({ items, next_cursor: null, previous_cursor: null, tenant_has_rows: true });

describe('the loaders', () => {
  it('loadReturns sends the view’s one filter, q only when not empty, at most one cursor, never sort or limit (test 9/10’s request half)', async () => {
    const r = recorder(page([aReturn()]));
    await loadReturns(r.read, { q: 'RET-0001', cursor: { after: 'c1' } }, undefined, 'creditable');
    await loadReturns(r.read, { q: '', cursor: null }, undefined, 'all');
    await loadReturns(r.read, { q: 'RET-0001', cursor: { after: 'c1' } }, undefined, 'matched');
    expect(r.calls.map((c) => [c.operation, c.request?.query?.toString()])).toEqual([
      ['ListSalesReturns', 'creditable=true&q=RET-0001&after=c1'],
      ['ListSalesReturns', ''],
      ['ListSalesReturns', 'adjustment_decided=same&q=RET-0001&after=c1'],
    ]);
  });
  it('a malformed page is a server error', async () => {
    expect((await loadReturns(recorder({ items: [{ id: 1 }] }).read, { q: '', cursor: null }, undefined, 'all')).kind).toBe('server-error');
  });
  // BK-68. Plants (isSalesReturn): require the customer → red; accept any value there → red.
  it('the customer may be absent (an older API); served, it needs its id, code and name', () => {
    const customer = { id: 'c1', code: 'NW-01', name: 'Northwind' };
    expect(isSalesReturn(aReturn())).toBe(true);
    expect(isSalesReturn(aReturn({ customer }))).toBe(true);
    for (const bad of [null, 'Northwind', { ...customer, id: undefined }, { ...customer, code: undefined }, { ...customer, name: undefined }]) expect(isSalesReturn(aReturn({ customer: bad })), JSON.stringify(bad)).toBe(false);
  });
  // R27-1. Plants (isReturnLine): allow undefined → red; accept any present value → red.
  it('a line must carry its unit as a string: without it, or with a number, the return is refused', () => {
    expect(isSalesReturn(aReturn())).toBe(true);
    const bare: Record<string, unknown> = { ...line };
    delete bare.unit_of_measure_code;
    expect(isSalesReturn(aReturn({ lines: [line, bare] }))).toBe(false);
    expect(isSalesReturn(aReturn({ lines: [{ ...line, unit_of_measure_code: 7 }] }))).toBe(false);
  });
  it('loadSalesReturn reads GetSalesReturn by id', async () => {
    const r = recorder(aReturn());
    const a = await loadSalesReturn(r.read, 'x');
    expect(a.kind).toBe('ok');
    expect(r.calls[0]).toMatchObject({ operation: 'GetSalesReturn', request: { params: { id: 'x' } } });
  });
  it('test 22′ (pure half) — loadShipmentReturns sends fulfilment_id and cuts each row to {id, number, returnedAt, reason, creditKey} (plant: pass the whole document → red)', async () => {
    const r = recorder(page([aReturn({ credit_target: { id: 'inv1', invoice_number: 'INV-SENTINEL' } })]));
    const a = await loadShipmentReturns(r.read, 'f1', { q: '', cursor: null });
    expect(r.calls[0]!.operation).toBe('ListSalesReturns');
    expect(r.calls[0]!.request?.query?.toString()).toBe('fulfilment_id=f1');
    expect(a.kind).toBe('ok');
    if (a.kind !== 'ok') return;
    expect(a.items).toEqual([{ id: '0190a000-0000-7000-8000-000000000001', number: 'RET-000001', returnedAt: '2026-12-01T10:00:00Z', reason: 'defective', creditKey: 'toCredit' }]);
    const crossed = JSON.stringify(a);
    expect(crossed).not.toContain('INV-SENTINEL');
    expect(crossed).not.toContain('BIN-SENTINEL');
  });
  it('the shipment section’s words are UX’s (key 94)', () => {
    expect(RETURNS_FOR_SHIPMENT.heading('FUL-000001')).toBe('Returns for FUL-000001');
    expect(RETURNS_FOR_SHIPMENT.empty).toBe('Nothing has come back from this shipment.');
  });
});
