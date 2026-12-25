import { describe, expect, it } from 'vitest';
import type { InvoiceLine, SalesReturn, SalesReturnLine } from '@/lib/api/sales';
import type { ApiCaller, ApiResult, CallOptions } from '@/lib/bff/apiCall';
import type { Read } from '@/lib/bff/reads';
import { adjustmentCreditBody, creditedBetween, linesInParts } from '@/lib/sales/invoices';
import { comesFirst, loadPendingReturns, returnsOnOrderLines, returnsOnShippedLines } from '@/lib/sales/returns';
import { loadShippedFrom } from '@/lib/sales/shipments';
import { adjustmentCreditIssue } from '@/lib/sales/wired';

// Credit without a return, without its page: the exact body, what counts as credited meanwhile, which returns are still waiting, and
// the action's answers and held key. Each test names its plant.

const INVOICE = 'a7b2c3d4-0000-4000-8000-000000000001';
const NOTE = 'c9b2c3d4-0000-4000-8000-000000000009';
const line = (id: string, over: Partial<InvoiceLine> = {}): InvoiceLine => ({
  id,
  fulfilment_line: { id: `fl-${id}`, sales_order_line: { id: 'sol-1', line_number: 1 }, inventory_item: { id: 'i', sku: 'SKU-1', name: 'Bolt' }, quantity: '5.000000' },
  inventory_item: { id: 'i', sku: 'SKU-1', name: 'Bolt' },
  quantity_billed: '5.000000',
  unit_price: '7.5000',
  amount_billed: '37.5000',
  quantity_credited: '0.000000',
  amount_credited: '0.0000',
  unit_of_measure_code: 'KG',
  ...over,
});

describe('the body', () => {
  // Plants: send an empty line → red; send a number → red; send `acknowledged_return_ids: []` → red.
  it('only the filled lines, each by its own shipped line, as typed; the ticked returns only when there are some', () => {
    const lines = [line('a'), line('b'), line('c')];
    const entries = new Map([['c', ' 01.50 '], ['a', '2'], ['b', '  ']]);
    const sent = [{ fulfilment_line_id: 'fl-a', quantity: '2' }, { fulfilment_line_id: 'fl-c', quantity: '01.50' }];
    const none = adjustmentCreditBody('damaged_goods_kept', lines, entries, []);
    expect(none).toEqual({ reason: 'damaged_goods_kept', lines: sent });
    expect(Object.keys(none)).not.toContain('acknowledged_return_ids');
    expect(adjustmentCreditBody('short_shipped', lines, entries, ['r1', 'r2'])).toEqual({ reason: 'short_shipped', lines: sent, acknowledged_return_ids: ['r1', 'r2'] });
  });
});

describe('credited meanwhile', () => {
  // Plants: compare the first line only → red; compare by place → red.
  it('is any line’s credited quantity being another text, whatever the order; nothing else counts', () => {
    const shown = [line('a'), line('b', { quantity_credited: '1.000000' })];
    expect(creditedBetween(shown, [line('b', { quantity_credited: '1.000000' }), line('a')])).toBe(false);
    expect(creditedBetween(shown, [line('a'), line('b', { quantity_credited: '1.500000' })])).toBe(true);
    expect(creditedBetween(shown, [line('a')])).toBe(true);
    expect(creditedBetween(shown, [line('a'), line('z', { quantity_credited: '1.000000' })])).toBe(true);
    expect(creditedBetween(shown, [line('a', { unit_price: '8.0000' }), line('b', { quantity_credited: '1.000000' })])).toBe(false);
  });
});

const retLine = (id: string, shippedLine: string, orderLine: string, over: Partial<SalesReturnLine> = {}): SalesReturnLine => ({
  id,
  fulfilment_line: { id: shippedLine, sales_order_line: { id: orderLine, line_number: 1 }, inventory_item: { id: 'i', sku: 'SKU-1', name: 'Bolt' }, storage_location: { id: 'b1', code: 'A-01' } },
  inventory_item: { id: 'i', sku: 'SKU-1', name: 'Bolt' },
  quantity: '5.000000',
  storage_location: { id: 'b1', code: 'A-01' },
  quantity_credited: '0.000000',
  unit_of_measure_code: 'KG',
  quantity_covered_by_adjustment: '0.000000',
  quantity_creditable: '5.000000',
  ...over,
});
const ret = (id: string, lines: SalesReturnLine[], over: Partial<SalesReturn> = {}): SalesReturn => ({
  id,
  sales_return_number: `RET-${id}`,
  reason: 'defective',
  returned_at: '2026-03-05T00:00:00Z',
  fulfilment: { id: 'e1', fulfilment_number: 'FUL-000003' },
  invoice: { id: INVOICE, invoice_number: 'INV-000001' },
  credit_target: { id: INVOICE, invoice_number: 'INV-000001' },
  deducts: false,
  credit_blocked_by_payment: false,
  adjustment_decision_owed: false,
  recorded_by: { id: 'u', display_name: 'U' },
  created_at: '2026-03-05T00:00:00Z',
  lines,
  ...over,
});

describe('the returns that may still be waiting', () => {
  const load = async (items: unknown[], next: string | null = null) => {
    const asked: string[] = [];
    const read: Read = async (op, request) => {
      asked.push(`${op}?${request?.query?.toString() ?? ''}`);
      return { kind: 'ok', body: { items, next_cursor: next, previous_cursor: null, tenant_has_rows: true } };
    };
    return { result: await loadPendingReturns(read, 'e1'), asked };
  };

  // 6. Plants: ask for `creditable=true` → red; leave out a partly credited one → red; list one set against the bill → red.
  it('6 every return of the shipment is asked for; a partly credited one is listed, a settled one or one set against the bill is not', async () => {
    const { result, asked } = await load([
      ret('part', [retLine('1', 'fl-a', 'sol-1', { quantity_credited: '2.000000' })]),
      ret('credited', [retLine('2', 'fl-a', 'sol-1', { quantity_credited: '5.000000' })]),
      ret('covered', [retLine('3', 'fl-a', 'sol-1', { quantity_covered_by_adjustment: '5.000000' })]),
      ret('deducted', [retLine('4', 'fl-a', 'sol-1')], { deducts: true }),
      ret('mixed', [retLine('5', 'fl-a', 'sol-1', { quantity_credited: '5.000000' }), retLine('6', 'fl-c', 'sol-2')], { adjustment_decision_owed: true }),
      ret('wrong', [retLine('7', 'fl-b', 'sol-1')], { reason: 'recorded_in_error' }),
      // Three credited and two recorded as already credited: listed, since nothing is added up here, but nothing on it is owed.
      ret('settled', [retLine('8', 'fl-d', 'sol-3', { quantity_credited: '3.000000', quantity_covered_by_adjustment: '2.000000', quantity_creditable: '0.000000' })], { reason: 'recorded_in_error' }),
    ]);
    expect(asked).toEqual(['ListSalesReturns?fulfilment_id=e1&limit=200']);
    expect(result).toEqual({
      kind: 'ok',
      complete: true,
      items: [
        { id: 'part', number: 'RET-part', inError: false, decisionOwed: false, lines: [{ orderLineId: 'sol-1', shippedLineId: 'fl-a', demanded: true, undecided: false }] },
        { id: 'mixed', number: 'RET-mixed', inError: false, decisionOwed: true, lines: [{ orderLineId: 'sol-2', shippedLineId: 'fl-c', demanded: true, undecided: false }] },
        { id: 'wrong', number: 'RET-wrong', inError: true, decisionOwed: false, lines: [{ orderLineId: 'sol-1', shippedLineId: 'fl-b', demanded: true, undecided: false }] },
        { id: 'settled', number: 'RET-settled', inError: true, decisionOwed: false, lines: [{ orderLineId: 'sol-3', shippedLineId: 'fl-d', demanded: false, undecided: false }] },
      ],
    });
    if (result.kind !== 'ok') throw new Error('unreachable');
    expect(returnsOnOrderLines(result.items, new Set(['sol-1'])).map((r) => r.id)).toEqual(['part', 'wrong']);
    // Plant: every return recorded by mistake → red.
    expect(result.items.filter(comesFirst).map((r) => r.id)).toEqual(['wrong']);
    expect(returnsOnShippedLines(result.items, new Set(['fl-a'])).map((r) => r.id)).toEqual(['part']);
  });

  // Plant: ignore next_cursor → red.
  it('a second page, or an older answer without the later figures, is never read as all settled', async () => {
    const older = Object.fromEntries(Object.entries(retLine('1', 'fl-a', 'sol-1')).filter(([k]) => k !== 'quantity_covered_by_adjustment' && k !== 'quantity_creditable'));
    expect((await load([], 'more')).result).toEqual({ kind: 'ok', items: [], complete: false });
    expect((await load([{ ...ret('old', []), lines: [older] }])).result).toMatchObject({ kind: 'ok', items: [{ id: 'old', lines: [{ demanded: true }] }] });
  });
});

describe('the parts of an order line', () => {
  it('are the lines of an order line shipped in several (plant: every line → red)', () => {
    const alone = line('c', { fulfilment_line: { ...line('c').fulfilment_line, sales_order_line: { id: 'sol-2', line_number: 2 } } });
    expect(linesInParts([line('a'), alone, line('b')]).map((l) => l.id)).toEqual(['a', 'b']);
    expect(linesInParts([line('a'), alone])).toEqual([]);
  });

  const shippedLine = (id: string, code: string) => ({ id, sales_order_line: { id: 'sol-1', line_number: 1 }, inventory_item: { id: 'i', sku: 'SKU-1', name: 'Bolt' }, quantity: '5.000000', storage_location: { id: `bin-${code}`, code }, unit_of_measure_code: 'KG' });
  const shipment = {
    id: 'e1',
    fulfilment_number: 'FUL-000003',
    shipped_at: '2026-03-04T11:00:00Z',
    sales_order: { id: 'so1', order_number: 'SO-000001' },
    shipped_by: { id: 'u', display_name: 'Wanda' },
    warehouse: { id: 'w1', name: 'North' },
    lines: [shippedLine('fl-a', 'A-01'), shippedLine('fl-b', ''), shippedLine('fl-c', 'C-03')],
  };
  // Plants: pass the shipment's lines on → red; keep a line nobody asked for → red.
  it('the shipment is cut to the code of each line asked for; one without a code is left out', async () => {
    const asked: unknown[] = [];
    const read: Read = async (op, request) => {
      asked.push([op, request?.params]);
      return { kind: 'ok', body: shipment };
    };
    expect(await loadShippedFrom(read, 'e1', new Set(['fl-a', 'fl-b']))).toEqual({ 'fl-a': 'A-01' });
    expect(asked).toEqual([['GetFulfilment', { id: 'e1' }]]);
  });
  // Plant: let the failure through → red.
  it('is null when the shipment can’t be read, however that fails', async () => {
    for (const kind of ['session-ended', 'forbidden', 'not-found', 'server-error', 'unreachable'] as const) expect(await loadShippedFrom(async () => ({ kind }), 'e1', new Set(['fl-a'])), kind).toBeNull();
    expect(await loadShippedFrom(async () => ({ kind: 'ok', body: {} }), 'e1', new Set(['fl-a']))).toBeNull();
    const throws: Read = async () => {
      throw new Error('gone');
    };
    expect(await loadShippedFrom(throws, 'e1', new Set(['fl-a']))).toBeNull();
  });
});

type Answer = ApiResult | 'throw';
function scripted(answers: Answer[]) {
  const seen: { op: string; id: string | undefined; body: unknown; key: string | undefined }[] = [];
  const queue = [...answers];
  const caller: ApiCaller = {
    async call(op: string, params?: Readonly<Record<string, string>>, body?: unknown, options?: CallOptions) {
      seen.push({ op, id: params?.id, body, key: options?.idempotencyKey });
      const next = queue.shift();
      if (next === undefined) throw new Error(`unscripted ${op}`);
      if (next === 'throw') throw new TypeError('Failed to fetch');
      return next;
    },
    file() {
      throw new Error('not used');
    },
    operation() {
      throw new Error('not used');
    },
  };
  return { caller, seen };
}
const keys = () => {
  let n = 0;
  return () => `key-${++n}`;
};
const good: ApiResult = { kind: 'ok', status: 201, body: { id: NOTE, credit_note_number: 'CN-000009', total_amount: '15.0000' } };
const no = (rule: string, message = 'Served words'): ApiResult => ({ kind: 'refused', rule, message });
const invalid = (...pointers: string[]): ApiResult => ({ kind: 'refused', rule: '', message: '', violations: pointers.map((pointer) => ({ pointer, code: 'x', message: 'm' })) });
const conflict: ApiResult = { kind: 'refused', rule: '', message: '', problem: 'idempotency-key-conflict' };
const BODY = { reason: 'short_shipped' as const, lines: [{ fulfilment_line_id: 'fl-a', quantity: '2' }] };
const answerTo = (a: Answer) => adjustmentCreditIssue(scripted([a]).caller, INVOICE)(BODY);

describe('the action', () => {
  // Plant: pass the served amount on → red.
  it('sends the body to the invoice under its key; a 201 is cut to the id and the number', async () => {
    const s = scripted([good]);
    expect(await adjustmentCreditIssue(s.caller, INVOICE, keys())(BODY)).toEqual({ kind: 'issued', id: NOTE, creditNoteNumber: 'CN-000009' });
    expect(s.seen).toEqual([{ op: 'IssueAdjustmentCreditNote', id: INVOICE, body: BODY, key: 'key-1' }]);
  });

  // Plants: use the key up on a refusal, a lost answer or a malformed 201 → red (the customer could be credited twice); keep it after a
  // success or a conflict → red.
  it('keeps its key through a lost answer, a refusal and a malformed 201; a success or a conflict uses it up', async () => {
    const s = scripted(['throw', { kind: 'unreachable' }, { kind: 'server-error' }, { kind: 'ok', status: 201, body: {} }, no('credit_note.quantity_within_billed'), invalid('/lines/0/quantity'), good, conflict, good]);
    const send = adjustmentCreditIssue(s.caller, INVOICE, keys());
    const kinds: string[] = [];
    for (let i = 0; i < 9; i += 1) kinds.push((await send(BODY)).kind);
    expect(kinds).toEqual(['unreachable', 'unreachable', 'server-error', 'server-error', 'over-billed', 'quantity', 'issued', 'earlier-issued', 'issued']);
    expect(s.seen.map((x) => x.key)).toEqual(['key-1', 'key-1', 'key-1', 'key-1', 'key-1', 'key-1', 'key-1', 'key-2', 'key-3']);
  });

  it('two pages never share a key', async () => {
    const s = scripted(['throw', 'throw']);
    await adjustmentCreditIssue(s.caller, INVOICE)(BODY);
    await adjustmentCreditIssue(s.caller, INVOICE)(BODY);
    expect(s.seen[0]!.key).not.toBe(s.seen[1]!.key);
  });

  // The third value: the server looks for the key's credit note before this rule, so no earlier press was issued.
  // Plants: swap any two codes in the table → red; mark an unknown rule too, or none → red.
  it.each<[string, string, boolean]>([
    ['invoice.is_not_paid', 'paid', true],
    ['invoice.is_not_void', 'voided', true],
    ['invoice.is_not_payment_reversed', 'payment-reversed', true],
    ['credit_note.quantity_within_billed', 'over-billed', true],
    ['credit_note.line_is_creditable', 'free-line', true],
    ['credit_note.amount_is_positive', 'no-amount', true],
    ['credit_note.adjustment_within_pending_returns', 'pending', true],
    ['credit_note.has_no_pending_return', 'not-ticked', true],
    ['credit_note.error_return_cannot_be_acknowledged', 'changed', true],
    ['adjustment_decision.distinct_needs_the_owner', 'distinct-owner', true],
    ['credit_note.a_later_rule', 'refused', false],
  ])('%s answers %s, and never the served words', async (rule, kind, notIssued) => {
    expect(await answerTo(no(rule))).toEqual(notIssued ? { kind, earlierNotIssued: true } : { kind });
  });

  // Contention can come before the server looks for the key's credit note. Plant: mark it → red.
  it('the two numbering refusals and contention are said as served; without words they are a plain refusal', async () => {
    for (const rule of ['credit_note.number_series_is_exhausted', 'credit_note.credit_note_number_is_unique_per_workspace', 'transaction.contention']) {
      const mark = rule === 'credit_note.number_series_is_exhausted' ? { earlierNotIssued: true } : {};
      expect(await answerTo(no(rule, 'Try again.')), rule).toEqual({ kind: 'served', message: 'Try again.', ...mark });
      expect(await answerTo(no(rule, '')), rule).toEqual({ kind: 'refused', ...mark });
    }
  });

  // Plant: send every 422 to the quantity → red.
  it('a refused quantity names its place in the request; a refused id means the invoice changed; any other pointer is a plain refusal', async () => {
    expect(await answerTo(invalid('/lines/0/quantity', '/lines/12/quantity'))).toEqual({ kind: 'quantity', sentIndexes: ['0', '12'] });
    expect(await answerTo(invalid('/lines/0/fulfilment_line_id'))).toEqual({ kind: 'changed' });
    expect(await answerTo(invalid('/lines/0/quantity', '/acknowledged_return_ids/0'))).toEqual({ kind: 'changed' });
    // An id that was looked up and not found: the server had already looked for the key's credit note. Plant: mark any refused id → red.
    const notFound: ApiResult = { kind: 'refused', rule: 'unknown_reference', message: 'm', violations: [{ pointer: '/lines/0/fulfilment_line_id', code: 'unknown_reference', message: 'm' }] };
    expect(await answerTo(notFound)).toEqual({ kind: 'changed', earlierNotIssued: true });
    expect(await answerTo(invalid('/reason'))).toEqual({ kind: 'refused' });
    expect(await answerTo({ kind: 'not-found' })).toEqual({ kind: 'changed' });
    expect(await answerTo({ kind: 'forbidden' })).toEqual({ kind: 'forbidden' });
    expect(await answerTo({ kind: 'session-ended' })).toEqual({ kind: 'session-ended' });
  });
});
