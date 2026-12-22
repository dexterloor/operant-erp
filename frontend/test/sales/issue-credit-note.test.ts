import { describe, expect, it } from 'vitest';
import type { SalesReturn, SalesReturnLine } from '@/lib/api/sales';
import type { ApiCaller, ApiResult, CallOptions } from '@/lib/bff/apiCall';
import { isSalesReturn, issueState } from '@/lib/sales/returns';
import { creditNoteIssue } from '@/lib/sales/wired';

// Credit family F-3d, the Issue credit note logic (f3-fe-lead-design.md R-6 as amended by FP-2, FP-5, FP-10, FP-12; b4-architecture.md
// Revision 17 R17-4, R17-5; UX key 100 with R1-1, RF-3, FC-2). When Issue is offered and how, the exact body, and the action's
// answers, narrowing and held key. Each test names the plant that turns it red.

const RETURN = 'a7b2c3d4-0000-4000-8000-000000000001';
const STAMP = 'a1000000-0000-4000-8000-000000000001';
const TARGET = 'a1000000-0000-4000-8000-000000000002';
const CN = 'c9b2c3d4-0000-4000-8000-000000000001';
const FL1 = 'f1000000-0000-4000-8000-000000000001';
const FL2 = 'f1000000-0000-4000-8000-000000000002';
const FL3 = 'f1000000-0000-4000-8000-000000000003';

const line = (id: string, fl: string, n: number, over: Partial<SalesReturnLine> = {}): SalesReturnLine => ({
  id,
  fulfilment_line: { id: fl, sales_order_line: { id: `sol-${n}`, line_number: n }, inventory_item: { id: `item-${n}`, sku: `SKU-${n}`, name: `Item ${n}` }, storage_location: { id: 'b1', code: 'A-01' } },
  inventory_item: { id: `item-${n}`, sku: `SKU-${n}`, name: `Item ${n}` },
  quantity: '5.000000',
  storage_location: { id: 'b1', code: 'A-01' },
  quantity_credited: '1.500000',
  unit_of_measure_code: 'KG',
  quantity_creditable: '3.500000',
  quantity_covered_by_adjustment: '0.000000',
  adjustment_decisions: [],
  ...over,
});

// Servable (R-9): creditable (credit_target set), not deducting, not blocked; the stamp differs from the target (a re-issued invoice).
const R: SalesReturn = {
  id: RETURN,
  sales_return_number: 'RET-000004',
  reason: 'defective',
  returned_at: '2026-03-05T00:00:00Z',
  fulfilment: { id: 'e1', fulfilment_number: 'FUL-000003' },
  invoice: { id: STAMP, invoice_number: 'INV-000001' },
  credit_target: { id: TARGET, invoice_number: 'INV-000002' },
  deducts: false,
  credit_blocked_by_payment: false,
  adjustment_decision_owed: false,
  recorded_by: { id: 'u', display_name: 'U' },
  created_at: '2026-03-05T00:00:00Z',
  // Line 2 is a zero-price line on an otherwise creditable return: its served remainder is 0.000000 (FP-2's servable fixture).
  lines: [line('l1', FL1, 1), line('l2', FL2, 2, { quantity_creditable: '0.000000' }), line('l3', FL3, 3, { quantity_creditable: '0.000001', unit_of_measure_code: 'EA' })],
};

describe('F-3d tests 37′, 38′, 44b — issueState: when Issue is offered, and the exact body', () => {
  // 38′ plants: send `quantity` instead of `quantity_creditable` → red; include the 0.000000 line → red; reformat a quantity
  // (e.g. renderQuantity) → red; use the stamp `invoice.id` instead of `credit_target.id` → red (they differ here).
  it('ready: the target invoice, and every line whose served quantity_creditable is not 0.000000, sent as served', () => {
    const s = issueState(R, true);
    expect(s.kind).toBe('ready');
    if (s.kind !== 'ready') return;
    expect(s.invoice).toEqual({ id: TARGET, invoice_number: 'INV-000002' });
    expect(s.body).toEqual({ reason: 'goods_returned', sales_return_id: RETURN, lines: [{ fulfilment_line_id: FL1, quantity: '3.500000' }, { fulfilment_line_id: FL3, quantity: '0.000001' }] });
    // The confirm's lines: the same two, each with the SERVED line unit (FP-5), never a GetItem unit.
    expect(s.lines).toEqual([
      { id: 'l1', lineNumber: 1, sku: 'SKU-1', name: 'Item 1', quantity: '3.500000', unit: 'KG' },
      { id: 'l3', lineNumber: 3, sku: 'SKU-3', name: 'Item 3', quantity: '0.000001', unit: 'EA' },
    ]);
  });

  // 37′ / FP-12 plants: render Issue without the invoice.view proxy → red; render it on a blocked return → red.
  it('hidden: no canIssueCredit, or credit_target null (a payment-blocked return included)', () => {
    expect(issueState(R, false)).toEqual({ kind: 'hidden' });
    expect(issueState({ ...R, credit_target: null, credit_blocked_by_payment: true }, true)).toEqual({ kind: 'hidden' });
    expect(issueState({ ...R, credit_target: null }, true)).toEqual({ kind: 'hidden' });
  });

  // 44b plant: offer Issue enabled while a decision is owed → red (the server refuses 409 even though lines serve their room).
  it('decision owed with a credit target: aria-disabled, whatever the lines serve', () => {
    expect(issueState({ ...R, adjustment_decision_owed: true }, true)).toEqual({ kind: 'decision-owed' });
    expect(issueState({ ...R, adjustment_decision_owed: true }, false)).toEqual({ kind: 'hidden' });
  });

  // R-6 defensive arm (not wire-possible; header and lines can split for one read, RED L-1): send nothing.
  it('nothing to credit: every served remainder is 0.000000, or none is served', () => {
    const zero = { ...R, lines: R.lines.map((l) => ({ ...l, quantity_creditable: '0.000000' })) };
    expect(issueState(zero, true)).toEqual({ kind: 'nothing-to-credit' });
    const absent = { ...R, lines: R.lines.map((l) => {
      const copy: Partial<SalesReturn['lines'][number]> = { ...l };
      delete copy.quantity_creditable;
      return copy;
    }) };
    expect(issueState(absent as SalesReturn, true)).toEqual({ kind: 'nothing-to-credit' });
  });

  // FP-5 plant: open the confirm when a credited line has no served unit → red. The fixture omits the unit (the defensive
  // arm's fixture under R-9's rule: BK-57 makes the unit required, so this is not wire-possible).
  it('unit missing on a credited line: aria-disabled, no confirm (a zero line without a unit does not count)', () => {
    const noUnit = { ...R, lines: [line('l1', FL1, 1, { unit_of_measure_code: undefined as unknown as string })] };
    expect(issueState(noUnit, true)).toEqual({ kind: 'unit-missing' });
    const zeroNoUnit = { ...R, lines: [line('l1', FL1, 1), line('l2', FL2, 2, { quantity_creditable: '0.000000', unit_of_measure_code: '' })] };
    expect(issueState(zeroNoUnit, true).kind).toBe('ready');
  });

  it('the validator takes the served unit and the optional remainder, and refuses a non-string remainder', () => {
    expect(isSalesReturn(R)).toBe(true);
    expect(isSalesReturn({ ...R, lines: [line('l1', FL1, 1, { quantity_creditable: 3.5 as unknown as string })] })).toBe(false);
    expect(isSalesReturn({ ...R, lines: [line('l1', FL1, 1, { unit_of_measure_code: 7 as unknown as string })] })).toBe(false);
  });
});

type Answer = ApiResult | 'throw';
const created = (body: unknown): ApiResult => ({ kind: 'ok', status: 201, body });
function scripted(script: Record<string, Answer[]>) {
  const ops: string[] = [];
  const keys: (string | undefined)[] = [];
  const paths: (string | undefined)[] = [];
  const sent: unknown[] = [];
  const queries: (string | undefined)[] = [];
  const queues = new Map(Object.entries(script).map(([k, v]) => [k, [...v]]));
  const caller: ApiCaller = {
    async call(operationId: string, params?: Readonly<Record<string, string>>, body?: unknown, options?: CallOptions) {
      ops.push(operationId);
      if (operationId === 'IssueCreditNote') {
        keys.push(options?.idempotencyKey);
        paths.push(params?.id);
        sent.push(body);
      } else queries.push(options?.query?.toString());
      const next = queues.get(operationId)?.shift();
      if (next === undefined) throw new Error(`unscripted ${operationId}`);
      if (next === 'throw') throw new TypeError('Failed to fetch');
      return next;
    },
    operation() {
      throw new Error('not used');
    },
  };
  return { caller, ops, keys, paths, sent, queries };
}
let minted = 0;
const counting = () => `00000000-0000-4000-8000-${String(++minted).padStart(12, '0')}`;
const BODY = { reason: 'goods_returned' as const, sales_return_id: RETURN, lines: [{ fulfilment_line_id: FL1, quantity: '3.500000' }] };
// The served credit note, with a sentinel total and currency that must never leave wired.ts (R17-4, test 39).
const SERVED_NOTE = { id: CN, credit_note_number: 'CN-000007', reason: 'goods_returned', invoice: { id: TARGET, invoice_number: 'INV-000002' }, sales_return: { id: RETURN, sales_return_number: 'RET-000004' }, currency_code: 'XTS', total_amount: '987.6543', issued_at: '2026-03-06T09:00:00Z', issued_by: { id: 'u', display_name: 'U' }, lines: [] };
const listed = (...notes: (typeof SERVED_NOTE)[]): ApiResult => ({ kind: 'ok', status: 200, body: { items: notes, next_cursor: null, previous_cursor: null, tenant_has_rows: true } });
const conflict: ApiResult = { kind: 'refused', rule: '', message: '', problem: 'idempotency-key-conflict' };

describe('F-3d tests 38–43 — the action: path, narrowing, held key, answers', () => {
  // 38 plant: post to the stamp instead of the target → red. 39 plant: return the body → red (key set and sentinel).
  it('posts to the given invoice with the given body; a well-formed 201 is cut to exactly {kind, id, creditNoteNumber}', async () => {
    const s = scripted({ IssueCreditNote: [created(SERVED_NOTE)] });
    const r = await creditNoteIssue(s.caller, RETURN, true, counting)(TARGET, BODY);
    expect(r).toEqual({ kind: 'issued', id: CN, creditNoteNumber: 'CN-000007' });
    expect(Object.keys(r).sort()).toEqual(['creditNoteNumber', 'id', 'kind']);
    expect(JSON.stringify(r)).not.toMatch(/987\.6543|XTS|total_amount|currency_code/);
    expect(s.paths).toEqual([TARGET]);
    expect(s.sent).toEqual([BODY]);
    expect(s.ops).toEqual(['IssueCreditNote']);
  });

  // 40 plants: mint a key per press → red; consume the key on a lost answer → red.
  it('a lost answer keeps the key; the next press sends the SAME key; a 201 consumes it', async () => {
    const s = scripted({ IssueCreditNote: ['throw', { kind: 'server-error' }, created(SERVED_NOTE), created(SERVED_NOTE)], ListCreditNotes: [listed(), listed()] });
    const act = creditNoteIssue(s.caller, RETURN, true, counting);
    expect((await act(TARGET, BODY)).kind).toBe('unreachable');
    expect((await act(TARGET, BODY)).kind).toBe('server-error');
    expect((await act(TARGET, BODY)).kind).toBe('issued');
    await act(TARGET, BODY);
    expect(s.keys[0]).toBe(s.keys[1]);
    expect(s.keys[1]).toBe(s.keys[2]);
    expect(s.keys[3]).not.toBe(s.keys[2]);
  });

  it('a malformed 201 is a lost answer, the key kept', async () => {
    const s = scripted({ IssueCreditNote: [created({ id: 'nope', credit_note_number: 'CN' }), created(SERVED_NOTE)], ListCreditNotes: [listed()] });
    const act = creditNoteIssue(s.caller, RETURN, true, counting);
    expect((await act(TARGET, BODY)).kind).toBe('server-error');
    await act(TARGET, BODY);
    expect(s.keys[0]).toBe(s.keys[1]);
  });

  // 43 plants: claim "you credited it" (an issued kind from a re-read) → red; read without the list permission → red.
  it('a lost answer re-reads this return’s credit notes (money-free rows) when allowed; without the permission it reads nothing', async () => {
    const s = scripted({ IssueCreditNote: ['throw'], ListCreditNotes: [listed(SERVED_NOTE)] });
    const r = await creditNoteIssue(s.caller, RETURN, true, counting)(TARGET, BODY);
    expect(r).toEqual({ kind: 'unreachable', notes: { kind: 'ok', items: [{ id: CN, number: 'CN-000007', reason: 'goods_returned', issuedAt: '2026-03-06T09:00:00Z' }], nextCursor: null, previousCursor: null, tenantHasRows: true } });
    expect(s.queries[0]).toContain(`sales_return_id=${RETURN}`);
    expect(JSON.stringify(r)).not.toMatch(/987\.6543|XTS/);
    const t = scripted({ IssueCreditNote: [{ kind: 'unreachable' }] });
    expect(await creditNoteIssue(t.caller, RETURN, false, counting)(TARGET, BODY)).toEqual({ kind: 'unreachable', notes: null });
    expect(t.ops).toEqual(['IssueCreditNote']);
  });

  it('409 idempotency-key-conflict: the key is consumed and the notes re-read (an earlier press issued it)', async () => {
    const s = scripted({ IssueCreditNote: [conflict, created(SERVED_NOTE)], ListCreditNotes: [listed(SERVED_NOTE)] });
    const act = creditNoteIssue(s.caller, RETURN, true, counting);
    const r = await act(TARGET, BODY);
    expect(r.kind).toBe('earlier-issued');
    await act(TARGET, BODY);
    expect(s.keys[1]).not.toBe(s.keys[0]);
  });

  // 42 plants: the served sentence for is_not_paid / quantity_within_billed / line_is_creditable / decision owed → red.
  it('rules by code: paid, changed meanwhile, decision owed, the served three, anything else refused; the key kept', async () => {
    const rule = (r: string, message = 'served sentence'): ApiResult => ({ kind: 'refused', rule: r, message });
    const v = (pointer: string, code: string): ApiResult => ({ kind: 'refused', rule: '', message: '', violations: [{ pointer, code, message: 'served' }] });
    const s = scripted({
      IssueCreditNote: [
        rule('invoice.is_not_paid', "This invoice has been paid, so it can't be credited."),
        rule('invoice.is_not_void'),
        rule('credit_note.return_is_against_this_invoice'),
        rule('credit_note.quantity_within_returned', 'Line 0: 3 …'),
        rule('credit_note.quantity_within_billed', 'Line 0: 3 …'),
        rule('credit_note.line_is_creditable', 'Remove line 1 of this request'),
        rule('credit_note.amount_is_positive'),
        rule('credit_note.adjustment_decision_owed', 'CN-000002 …'),
        rule('credit_note.number_series_is_exhausted', 'No more numbers'),
        rule('credit_note.credit_note_number_is_unique_per_workspace', 'Try again (number)'),
        rule('transaction.contention', 'Try again'),
        rule('credit_note.something_new'),
        v('/lines/0/quantity', 'not_a_positive_decimal'),
        v('/lines/0/fulfilment_line_id', 'not_on_the_return'),
        v('/sales_return_id', 'unknown_reference'),
        v('/reason', 'not_in_enum'),
        { kind: 'forbidden' },
        { kind: 'not-found' },
        { kind: 'session-ended' },
      ],
    });
    const act = creditNoteIssue(s.caller, RETURN, true, counting);
    const got = [];
    for (let i = 0; i < 19; i += 1) got.push(await act(TARGET, BODY));
    expect(got).toEqual([
      { kind: 'paid' },
      { kind: 'changed' },
      { kind: 'changed' },
      { kind: 'changed' },
      { kind: 'changed' },
      { kind: 'changed' },
      { kind: 'changed' },
      { kind: 'decision-owed' },
      { kind: 'served', message: 'No more numbers', final: true },
      { kind: 'served', message: 'Try again (number)', final: false },
      { kind: 'served', message: 'Try again', final: false },
      { kind: 'refused' },
      { kind: 'changed' },
      { kind: 'changed' },
      { kind: 'changed' },
      { kind: 'refused' },
      { kind: 'forbidden' },
      { kind: 'not-found' },
      { kind: 'session-ended' },
    ]);
    expect(new Set(s.keys).size).toBe(1);
  });
});
