import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { INVOICE_STATUS, invoiceStatusLabel } from '@/copy/sales';
import type { Read, ReadRequest } from '@/lib/bff/reads';
import { gateCode, wireEnum } from '@/lib/bff/surface';
import { addressedInvoiceSegment, INVOICE_GATES, INVOICE_SEGMENTS, INVOICES_LIST_GATE, invoiceStatusKey, isZeroAmount, loadInvoiceLines, loadInvoiceLinesWithUnits, loadInvoices, showsAmountDue } from '@/lib/sales/invoices';

// Invoices F-2a, the pure half (f2-fe-lead-design.md §9 tests 1, 4, 13′; FA-3; D-13). Gate sets, segments, the status key and
// its labels, the Amount-due condition, and the loaders' requests and validation. Each test names its plant.

describe('test 1 — the gate sets', () => {
  it('INVOICE_GATES is GetInvoice then ListInvoiceLines, each resolving to invoice.view (plants: drop ListInvoiceLines → red; swap → red)', () => {
    expect(INVOICE_GATES).toEqual(['GetInvoice', 'ListInvoiceLines']);
    for (const operation of [...INVOICE_GATES, INVOICES_LIST_GATE]) expect(gateCode(operation), operation).toBe('invoice.view');
    expect(INVOICES_LIST_GATE).toBe('ListInvoices');
  });
});

describe('test 4 — the segments equal the served enum', () => {
  it('INVOICE_SEGMENTS is ListInvoices’ status enum, same order (plant: add overdue → red)', () => {
    const spec = JSON.parse(readFileSync(join(__dirname, '../../../contracts/openapi.json'), 'utf8')) as { paths: Record<string, Record<string, { operationId?: string; parameters?: { name: string; schema?: { enum?: string[] } }[] }>> };
    const op = Object.values(spec.paths).flatMap((p) => Object.values(p)).find((o) => o.operationId === 'ListInvoices')!;
    expect([...INVOICE_SEGMENTS]).toEqual(op.parameters!.find((p) => p.name === 'status')!.schema!.enum);
  });
  it('the addressed segment is a served one or the default', () => {
    expect(addressedInvoiceSegment({})).toBe('unpaid');
    expect(addressedInvoiceSegment({ status: 'credited' })).toBe('credited');
    expect(addressedInvoiceSegment({ status: 'overdue' })).toBe('unpaid');
    expect(addressedInvoiceSegment({ status: ['paid', 'void'] })).toBe('unpaid');
  });
});

describe('test 13′ — one status label per invoice, from served fields only (D-13)', () => {
  const key = (status: string, credited_in_full = false) => invoiceStatusKey({ status, credited_in_full });
  it('issued → unpaid (Not due yet), overdue, paid, void; credited in full on issued/overdue → credited; anything else → unknown, as served (plant: map unknown to unpaid → red)', () => {
    expect(key('issued')).toBe('unpaid');
    expect(key('overdue')).toBe('overdue');
    expect(key('paid')).toBe('paid');
    expect(key('void')).toBe('void');
    expect(key('issued', true)).toBe('credited');
    expect(key('overdue', true)).toBe('credited');
    // Credited in full never overrides a closed status.
    expect(key('paid', true)).toBe('paid');
    expect(key('void', true)).toBe('void');
    expect(key('disputed')).toBe('unknown');
    expect(invoiceStatusLabel(key('disputed'), 'disputed')).toBe('disputed');
  });
  it('BK-55: the served statuses are the four this rule knows, and none of them is unknown (plant: drop the void branch → red)', () => {
    const served = wireEnum('Invoice', 'status');
    expect([...served].sort()).toEqual(['issued', 'overdue', 'paid', 'void']);
    expect(served.filter((s) => key(s) === 'unknown')).toEqual([]);
  });
  it('the labels are UX’s words (key 77, R1-1)', () => {
    expect(Object.fromEntries(Object.entries(INVOICE_STATUS).map(([k, l]) => [k, l.label]))).toEqual({ unpaid: 'Not due yet', overdue: 'Overdue', paid: 'Paid', void: 'Void', credited: 'Credited in full' });
    expect(invoiceStatusLabel('unpaid', 'issued')).toBe('Not due yet');
    expect(invoiceStatusLabel('credited', 'issued')).toBe('Credited in full');
  });
});

describe('FA-3 — Amount due is keyed on the derived status, never the served status alone', () => {
  it('only Not due yet and Overdue show it; a credited-in-full issued invoice, a paid one and a void one do not (plant: key on the served status → red)', () => {
    expect(showsAmountDue({ status: 'issued', credited_in_full: false })).toBe(true);
    expect(showsAmountDue({ status: 'overdue', credited_in_full: false })).toBe(true);
    expect(showsAmountDue({ status: 'issued', credited_in_full: true })).toBe(false);
    expect(showsAmountDue({ status: 'overdue', credited_in_full: true })).toBe(false);
    expect(showsAmountDue({ status: 'paid', credited_in_full: false })).toBe(false);
    expect(showsAmountDue({ status: 'void', credited_in_full: false })).toBe(false);
  });
  it('the credited amount’s zero test is a string test', () => {
    for (const z of ['0', '0.0000', '-0.0000', ' 0.00 ']) expect(isZeroAmount(z), z).toBe(true);
    for (const n of ['0.0001', '5.0000', '-5.0000']) expect(isZeroAmount(n), n).toBe(false);
  });
});

/** A recording transport answering one canned body per operation id. */
function recording(answers: Record<string, unknown>) {
  const sent: { op: string; params?: Readonly<Record<string, string>>; query?: string }[] = [];
  const read: Read = async (op: string, req: ReadRequest = {}) => {
    sent.push({ op, params: req.params, query: req.query?.toString() });
    return Object.hasOwn(answers, op) ? { kind: 'ok', body: answers[op] } : { kind: 'server-error' };
  };
  return { read, sent };
}
const INVOICE = { id: 'i1', invoice_number: 'INV-000001', status: 'issued', total_amount: '1.0000', currency_code: 'GBP', issued_at: 'x', due_at: 'y', paid_at: null, paid_by: null, fulfilment: { id: 'f', fulfilment_number: 'FUL-000001' }, customer: { id: 'c', code: 'C', name: 'N' }, amount_credited: '0.0000', amount_due: '1.0000', credited_in_full: false };
const LINE = { id: 'l1', fulfilment_line: { id: 'fl', sales_order_line: { id: 's', line_number: 1 }, inventory_item: { id: 'c1b2c3d4-0000-4000-8000-000000000001', sku: 'S', name: 'N' }, quantity: '1' }, inventory_item: { id: 'c1b2c3d4-0000-4000-8000-000000000001', sku: 'S', name: 'N' }, quantity_billed: '1', unit_price: '1', amount_billed: '1', quantity_credited: '0', amount_credited: '0', unit_of_measure_code: 'EA' };

describe('the loaders', () => {
  it('loadInvoices sends status always, q only when typed, at most one cursor, never sort or limit; a malformed row is a server error', async () => {
    const r = recording({ ListInvoices: { items: [INVOICE], next_cursor: 'n', previous_cursor: null, tenant_has_rows: true } });
    const a = await loadInvoices(r.read, { q: 'INV-0001', cursor: { after: 'n' } }, undefined, 'paid');
    expect(r.sent[0]!.query).toBe('status=paid&q=INV-0001&after=n');
    expect(a).toEqual({ kind: 'ok', items: [INVOICE], nextCursor: 'n', previousCursor: null, tenantHasRows: true });
    const bad = recording({ ListInvoices: { items: [{ ...INVOICE, credited_in_full: 'no' }], next_cursor: null, previous_cursor: null, tenant_has_rows: true } });
    expect(await loadInvoices(bad.read, { q: '', cursor: null }, undefined, 'unpaid')).toEqual({ kind: 'server-error' });
  });
  it('loadInvoiceLines is bounded: a next cursor is a server error, never a second page', async () => {
    const r = recording({ ListInvoiceLines: { items: [LINE], next_cursor: 'more', previous_cursor: null, tenant_has_rows: true } });
    expect(await loadInvoiceLines(r.read, 'i1')).toEqual({ kind: 'server-error' });
    expect(r.sent).toEqual([{ op: 'ListInvoiceLines', params: { id: 'i1' }, query: undefined }]);
  });
  it('BK-54: a line without its unit is a server error (plant: drop the unit check → red)', async () => {
    const answer = (line: unknown) => recording({ ListInvoiceLines: { items: [line], next_cursor: null, previous_cursor: null, tenant_has_rows: true } });
    expect(await loadInvoiceLines(answer(LINE).read, 'i1')).toEqual({ kind: 'ok', lines: [LINE] });
    expect(await loadInvoiceLines(answer({ ...LINE, unit_of_measure_code: undefined }).read, 'i1')).toEqual({ kind: 'server-error' });
  });

  it('loadInvoiceLinesWithUnits reads no item without the units flag, and each distinct item once with it', async () => {
    const r = recording({ ListInvoiceLines: { items: [LINE, { ...LINE, id: 'l2' }], next_cursor: null, previous_cursor: null, tenant_has_rows: true }, GetItem: { id: 'c1b2c3d4-0000-4000-8000-000000000001', unit_of_measure_code: 'EA' } });
    expect(await loadInvoiceLinesWithUnits(r.read, 'i1', false)).toEqual({ kind: 'ok', lines: [LINE, { ...LINE, id: 'l2' }], units: null });
    expect(r.sent.map((s) => s.op)).toEqual(['ListInvoiceLines']);
    r.sent.length = 0;
    const withUnits = await loadInvoiceLinesWithUnits(r.read, 'i1', true);
    expect(withUnits.kind === 'ok' && withUnits.units).toEqual({ 'c1b2c3d4-0000-4000-8000-000000000001': 'EA' });
    expect(r.sent.map((s) => s.op)).toEqual(['ListInvoiceLines', 'GetItem']);
  });
});
