import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CREDIT_NOTE_REASON, creditReasonLabel } from '@/copy/sales';
import type { Read, ReadRequest } from '@/lib/bff/reads';
import { gateCode, wireEnum } from '@/lib/bff/surface';
import { CREDIT_NOTE_GATES, CREDIT_NOTES_LIST_GATE, CREDIT_REASONS, creditReasonKey, isCreditNote, loadCreditNote, loadCreditNotes, loadInvoiceCreditNotes } from '@/lib/sales/creditNotes';
import { loadReturnCreditNotes } from '@/lib/sales/returns';

// Credit family F-3c, the pure half (f3-fe-lead-design.md §9 tests 31a (lists), 32's query, 35′'s cut, 36's read; R-7; D-16).
// Each test names its plant. Every fixture is a shape the server can serve (R-9's rule).

type Spec = { components: { schemas: Record<string, { properties: Record<string, { enum?: string[] }> }> } };
const spec = JSON.parse(readFileSync(join(__dirname, '../../../contracts/openapi.json'), 'utf8')) as Spec;

const line = {
  id: 'l1',
  fulfilment_line: { id: 'fl1', sales_order_line: { id: 'sol1', line_number: 1 }, inventory_item: { id: 'i1', sku: 'SKU-1', name: 'Bolt' }, quantity: '5.000000' },
  inventory_item: { id: 'i1', sku: 'SKU-1', name: 'Bolt' },
  quantity: '2.000000',
  amount: '20.0000',
  unit_of_measure_code: 'EA',
};
export const aCreditNote = (over: Record<string, unknown> = {}) => ({
  id: '0190a000-0000-7000-8000-0000000000c1',
  credit_note_number: 'CN-000001',
  reason: 'goods_returned',
  invoice: { id: 'inv1', invoice_number: 'INV-000001' },
  sales_return: { id: 'ret1', sales_return_number: 'RET-000001' },
  currency_code: 'GBP',
  total_amount: '987.6500',
  issued_at: '2026-12-02T10:00:00Z',
  issued_by: { id: 'u1', display_name: 'Fiona' },
  lines: [line],
  ...over,
});
const page = (items: unknown[]) => ({ items, next_cursor: null, previous_cursor: null, tenant_has_rows: true });

function recording(answer: (op: string) => unknown) {
  const calls: { op: string; params?: Readonly<Record<string, string>>; query: string }[] = [];
  const read: Read = async (op: string, req: ReadRequest = {}) => {
    calls.push({ op, params: req.params, query: req.query?.toString() ?? '' });
    return { kind: 'ok', body: answer(op) };
  };
  return { read, calls };
}

describe('F-3c — the gate sets', () => {
  it('CREDIT_NOTE_GATES is GetCreditNote and the list gate ListCreditNotes, each resolving to invoice.view (plant: add GetItem → red)', () => {
    expect(CREDIT_NOTES_LIST_GATE).toBe('ListCreditNotes');
    expect(CREDIT_NOTE_GATES).toEqual(['GetCreditNote']);
    expect(gateCode('ListCreditNotes')).toBe('invoice.view');
    expect(gateCode('GetCreditNote')).toBe('invoice.view');
  });
});

describe('test 31a — the reason list equals the union of the two credit input enums', () => {
  it('CREDIT_REASONS is IssueCreditNoteInput.reason then IssueAdjustmentCreditNoteInput.reason, in order (plant: drop short_shipped → red)', () => {
    const served = [...spec.components.schemas['CreditNote.IssueCreditNoteInput']!.properties.reason!.enum!, ...spec.components.schemas['CreditNote.IssueAdjustmentCreditNoteInput']!.properties.reason!.enum!];
    expect([...CREDIT_REASONS]).toEqual(served);
  });
  it('BK-59: the credit note itself serves exactly these reasons, in this order (plant: drop short_shipped → red)', () => {
    expect([...CREDIT_REASONS]).toEqual(wireEnum('CreditNote', 'reason'));
  });
  it('each reason has UX’s label (key 90); any other served string is unknown and renders as served (plant: map unknown to goods_returned → red)', () => {
    for (const r of CREDIT_REASONS) expect(creditReasonKey(r)).toBe(r);
    expect(Object.keys(CREDIT_NOTE_REASON).sort()).toEqual([...CREDIT_REASONS].sort());
    expect(creditReasonLabel('goods_returned')).toBe('Goods returned');
    expect(creditReasonLabel('short_shipped')).toBe('Not received');
    expect(creditReasonLabel('damaged_goods_kept')).toBe('Received damaged, kept');
    expect(creditReasonKey('price_dispute')).toBe('unknown');
    expect(creditReasonLabel('price_dispute')).toBe('price_dispute');
  });
});

describe('test 32 — the register’s read', () => {
  it('ListCreditNotes: no filter, no sort, no limit; q and one cursor only when given (plant: send sort → red)', async () => {
    const { read, calls } = recording(() => page([aCreditNote()]));
    const first = await loadCreditNotes(read, { q: '', cursor: null }, undefined);
    expect(first.kind).toBe('ok');
    await loadCreditNotes(read, { q: 'CN-0001', cursor: { after: 'k' } }, undefined);
    expect(calls).toEqual([
      { op: 'ListCreditNotes', params: undefined, query: '' },
      { op: 'ListCreditNotes', params: undefined, query: 'q=CN-0001&after=k' },
    ]);
  });
  it('a malformed row (a number for total_amount) is a server error, never rendered (plant: accept any row → red)', async () => {
    const { read } = recording(() => page([aCreditNote({ total_amount: 987.65 })]));
    expect((await loadCreditNotes(read, { q: '', cursor: null }, undefined)).kind).toBe('server-error');
  });
  // BK-68. Plants (isCreditNote): require the customer → red; accept any value there → red.
  it('the customer may be absent (an older API); served, it needs its id, code and name', () => {
    const customer = { id: 'c1', code: 'NW-01', name: 'Northwind' };
    expect(isCreditNote(aCreditNote())).toBe(true);
    expect(isCreditNote(aCreditNote({ customer }))).toBe(true);
    for (const bad of [null, 'Northwind', { ...customer, id: undefined }, { ...customer, code: undefined }, { ...customer, name: undefined }]) expect(isCreditNote(aCreditNote({ customer: bad })), JSON.stringify(bad)).toBe(false);
  });
  // R27-1. Plants (isCreditNoteLine): drop the unit check → red; accept any present value → red.
  it('a line must carry its unit as a string: without it, or with a number, the credit note is refused', () => {
    expect(isCreditNote(aCreditNote())).toBe(true);
    const bare: Record<string, unknown> = { ...line };
    delete bare.unit_of_measure_code;
    expect(isCreditNote(aCreditNote({ lines: [line, bare] }))).toBe(false);
    expect(isCreditNote(aCreditNote({ lines: [{ ...line, unit_of_measure_code: 7 }] }))).toBe(false);
  });
  it('GetCreditNote reads one document by id; a null return is accepted (an adjustment)', async () => {
    const { read, calls } = recording(() => aCreditNote({ sales_return: null, reason: 'short_shipped' }));
    const r = await loadCreditNote(read, 'cn1');
    expect(r.kind).toBe('ok');
    expect(calls).toEqual([{ op: 'GetCreditNote', params: { id: 'cn1' }, query: '' }]);
  });
});

describe('test 36 — the invoice page’s Credit notes section read', () => {
  it('ListCreditNotes?invoice_id= as the one fixed filter; each row keeps the served money fields for the invoice page to render (no lines cross)', async () => {
    const { read, calls } = recording(() => page([aCreditNote()]));
    const r = await loadInvoiceCreditNotes(read, 'inv1', { q: '', cursor: null });
    expect(calls).toEqual([{ op: 'ListCreditNotes', params: undefined, query: 'invoice_id=inv1' }]);
    if (r.kind !== 'ok') throw new Error('expected ok');
    expect(Object.keys(r.items[0]!).sort()).toEqual(['credit_note_number', 'currency_code', 'id', 'issued_at', 'reason', 'sales_return', 'total_amount']);
  });
});

describe('test 35′ — the return page’s Credit notes section read (R-7; R17-3 (c))', () => {
  it('ListCreditNotes?sales_return_id=; each row is cut to exactly {id, number, reason, issuedAt}: no total, no currency, no lines (plant: pass the whole document → red)', async () => {
    const { read, calls } = recording(() => page([aCreditNote()]));
    const r = await loadReturnCreditNotes(read, 'ret1', { q: '', cursor: null });
    expect(calls).toEqual([{ op: 'ListCreditNotes', params: undefined, query: 'sales_return_id=ret1' }]);
    if (r.kind !== 'ok') throw new Error('expected ok');
    expect(r.items).toEqual([{ id: '0190a000-0000-7000-8000-0000000000c1', number: 'CN-000001', reason: 'goods_returned', issuedAt: '2026-12-02T10:00:00Z' }]);
    expect(JSON.stringify(r)).not.toMatch(/987\.65|GBP|20\.0000/);
  });
});
