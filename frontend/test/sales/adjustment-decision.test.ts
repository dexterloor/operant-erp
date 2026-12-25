import { describe, expect, it } from 'vitest';
import type { AdjustmentDecision, SalesReturn, SalesReturnLine, UndecidedAdjustment } from '@/lib/api/sales';
import type { ApiCaller, ApiResult, CallOptions } from '@/lib/bff/apiCall';
import type { Read } from '@/lib/bff/reads';
import { decisionBody, decisionIdsOn, decisionRows, distinctIsRuledOut, isCovered, isSalesReturn, issueState, loadCreditedReturns, sameUndecided, undecidedRows } from '@/lib/sales/returns';
import { adjustmentDecisionSend } from '@/lib/sales/wired';

// Deciding whether goods that came back are units already credited without a return, and undoing a decision: what the page reads
// from the return, the exact bodies, which returns Undo lists, and the action's answers and held key. Each test names its plant.

const RETURN = 'a7b2c3d4-0000-4000-8000-000000000001';
const OTHER = 'a7b2c3d4-0000-4000-8000-000000000002';
const CN1 = { id: 'cn1', credit_note_number: 'CN-000001' };
const A01 = { id: 'b1', code: 'A-01' };
const B02 = { id: 'b2', code: 'B-02' };

const undecided = (id: string, over: Partial<UndecidedAdjustment> = {}): UndecidedAdjustment => ({ id, credit_note: CN1, reason: 'damaged_goods_kept', shipped_from: A01, quantity_at_most: '2.000000', quantity_at_least: '0.000000', ...over });
const decision = (id: string, over: Partial<AdjustmentDecision> = {}): AdjustmentDecision => ({ id, credit_note: CN1, shipped_from: A01, kind: 'same', quantity: '2.000000', reverses_decision_id: null, recorded_by: { id: 'u', display_name: 'U' }, recorded_at: '2026-03-06T09:00:00Z', ...over });
const line = (id: string, orderLine: number, over: Partial<SalesReturnLine> = {}): SalesReturnLine => ({
  id,
  fulfilment_line: { id: `fl-${id}`, sales_order_line: { id: `sol-${orderLine}`, line_number: orderLine }, inventory_item: { id: 'i', sku: 'SKU-1', name: 'Bolt' }, storage_location: A01 },
  inventory_item: { id: 'i', sku: 'SKU-1', name: 'Bolt' },
  quantity: '5.000000',
  storage_location: { id: 'q1', code: 'QUARANTINE' },
  quantity_credited: '0.000000',
  unit_of_measure_code: 'KG',
  quantity_creditable: '5.000000',
  quantity_covered_by_adjustment: '0.000000',
  adjustment_decisions: [],
  undecided_adjustments: [],
  ...over,
});
const ret = (lines: SalesReturnLine[], over: Partial<SalesReturn> = {}): SalesReturn => ({
  id: RETURN,
  sales_return_number: 'RET-000004',
  reason: 'defective',
  returned_at: '2026-03-05T00:00:00Z',
  fulfilment: { id: 'e1', fulfilment_number: 'FUL-000003' },
  invoice: { id: 'inv1', invoice_number: 'INV-000001' },
  credit_target: { id: 'inv1', invoice_number: 'INV-000001' },
  deducts: false,
  credit_blocked_by_payment: false,
  adjustment_decision_owed: true,
  recorded_by: { id: 'u', display_name: 'U' },
  created_at: '2026-03-05T00:00:00Z',
  lines,
  ...over,
});

/** The object without the named members, as an older API serves it. */
const without = <T extends object, K extends keyof T>(o: T, ...names: K[]): Omit<T, K> => Object.fromEntries(Object.entries(o).filter(([k]) => !names.includes(k as K))) as Omit<T, K>;

describe('what a served return says about decisions', () => {
  it('both lists are optional; a malformed member fails the whole return (plants: drop either list from the line check → red)', () => {
    const older = without(line('l1', 1), 'adjustment_decisions', 'undecided_adjustments');
    expect(isSalesReturn(ret([older]))).toBe(true);
    const olderDecision = without(decision('d1'), 'shipped_from');
    expect(isSalesReturn(ret([line('l1', 1, { undecided_adjustments: [undecided('c1')], adjustment_decisions: [olderDecision] })]))).toBe(true);
    for (const key of ['id', 'credit_note', 'reason', 'shipped_from', 'quantity_at_most', 'quantity_at_least']) {
      const bad = { ...undecided('c1'), [key]: undefined } as unknown as UndecidedAdjustment;
      expect(isSalesReturn(ret([line('l1', 1, { undecided_adjustments: [bad] })])), key).toBe(false);
    }
    for (const key of ['id', 'credit_note', 'kind', 'quantity', 'reverses_decision_id', 'recorded_by', 'recorded_at']) {
      const bad = { ...decision('d1'), [key]: undefined } as unknown as AdjustmentDecision;
      expect(isSalesReturn(ret([line('l1', 1, { adjustment_decisions: [bad] })])), key).toBe(false);
    }
    expect(isSalesReturn(ret([line('l1', 1, { quantity_covered_by_adjustment: 2 as unknown as string })]))).toBe(false);
  });

  it('null when no line serves the list; one row per line and credit, told apart by both ids (plant: compare the credit alone → red)', () => {
    const older = without(line('l1', 1), 'undecided_adjustments');
    expect(undecidedRows(ret([older]))).toBeNull();
    expect(undecidedRows(ret([line('l1', 1)]))).toEqual([]);
    const r = ret([line('l1', 1, { undecided_adjustments: [undecided('c1'), undecided('c2')] }), line('l2', 2, { undecided_adjustments: [undecided('c1')] })]);
    const rows = undecidedRows(r)!;
    expect(rows.map((x) => [x.lineId, x.entry.id])).toEqual([['l1', 'c1'], ['l1', 'c2'], ['l2', 'c1']]);
    // The location is where the goods shipped from, not the bin they were put back into.
    expect(rows[0]!.location).toEqual(A01);
    expect(sameUndecided(r, rows[2]!)!.lineId).toBe('l2');
    expect(sameUndecided(ret([line('l1', 1, { undecided_adjustments: [undecided('c1')] }), line('l2', 2)]), rows[2]!)).toBeUndefined();
  });

  it('a decision can be undone when it is not an undoing and nothing undid it (plant: drop the id comparison → red)', () => {
    const r = ret([line('l1', 1, { adjustment_decisions: [decision('d1'), decision('d2', { kind: 'distinct', quantity: null }), decision('d3', { kind: 'reversal', quantity: null, reverses_decision_id: 'd1' }), decision('d4', { kind: 'later-kind' })] })]);
    expect(decisionRows(r).map((x) => [x.decision.id, x.undoable])).toEqual([['d1', false], ['d2', true], ['d3', false], ['d4', false]]);
    expect(decisionRows(r).map((x) => [x.undone, x.undoes?.id ?? null])).toEqual([[true, null], [false, null], [false, 'd1'], [false, null]]);
    expect(decisionIdsOn(r, 'l1')).toEqual(['d1', 'd2', 'd3', 'd4']);
    expect(decisionIdsOn(r, 'l9')).toEqual([]);
  });

  it('All different is ruled out only by a least above zero; covered means above zero', () => {
    expect(distinctIsRuledOut(undecided('c1'))).toBe(false);
    expect(distinctIsRuledOut(undecided('c1', { quantity_at_least: '0.000001' }))).toBe(true);
    expect([isCovered(line('l1', 1)), isCovered(line('l1', 1, { quantity_covered_by_adjustment: '2.000000' })), isCovered(line('l1', 1, { quantity_covered_by_adjustment: undefined }))]).toEqual([false, true, false]);
  });

  it('credited 2, returned 5, 2 recorded as the same: Issue is offered for the served 3', () => {
    const r = ret([line('l1', 1, { quantity_creditable: '3.000000', quantity_covered_by_adjustment: '2.000000', adjustment_decisions: [decision('d1')] })], { adjustment_decision_owed: false });
    const s = issueState(r, true);
    expect(s.kind === 'ready' ? s.body.lines : null).toEqual([{ fulfilment_line_id: 'fl-l1', quantity: '3.000000' }]);
  });
});

describe('the bodies', () => {
  // A wrong kind credits a customer twice or leaves them short. Plants: swap the kinds → red; send the credit note's id → red;
  // send a quantity with distinct → red.
  it('same sends both line ids and the typed quantity; distinct sends both line ids and no quantity', () => {
    const [first, second] = undecidedRows(ret([line('l1', 1, { undecided_adjustments: [undecided('c1'), undecided('c2', { credit_note: { id: 'cn2', credit_note_number: 'CN-000002' } })] })]))!;
    expect(decisionBody(first!, { kind: 'same', quantity: '1.5' })).toEqual({ kind: 'same', sales_return_line_id: 'l1', credit_note_line_id: 'c1', quantity: '1.5' });
    expect(decisionBody(second!, { kind: 'distinct' })).toEqual({ kind: 'distinct', sales_return_line_id: 'l1', credit_note_line_id: 'c2' });
    expect(Object.keys(decisionBody(second!, { kind: 'distinct' }))).not.toContain('quantity');
  });
});

describe('the returns credited on the same order line, for Undo', () => {
  const credited = { quantity_credited: '1.000000' };
  const elsewhere = { fulfilment_line: { ...line('x', 1).fulfilment_line, storage_location: B02 }, ...credited };
  const undoing = decisionRows(ret([line('l1', 1, { adjustment_decisions: [decision('d1')] })]))[0]!;
  const load = async (items: SalesReturn[], next: string | null = null) => {
    const queries: string[] = [];
    const read: Read = async (_op, request) => {
      queries.push(request?.query?.toString() ?? '');
      return { kind: 'ok', body: { items, next_cursor: next, previous_cursor: null, tenant_has_rows: true } };
    };
    return { result: await loadCreditedReturns(read, ret([line('l1', 1)]), undoing), queries };
  };

  // Plants: list the decided line → red; leave this whole return out → red; match on the item → red; take any line → red.
  it('lists another part of this return and other returns on the same order line, never the decided line, another order line or an uncredited one', async () => {
    const { result, queries } = await load([
      ret([line('l1', 1, credited), line('l2', 1, elsewhere)]),
      ret([line('l3', 1, credited)], { id: OTHER, sales_return_number: 'RET-000005' }),
      ret([line('l4', 2, credited)], { id: 'r6', sales_return_number: 'RET-000006' }),
      ret([line('l5', 1)], { id: 'r7', sales_return_number: 'RET-000007' }),
    ]);
    expect(queries).toEqual(['fulfilment_id=e1&limit=200']);
    expect(result).toEqual({
      kind: 'ok',
      items: [
        { id: RETURN, number: 'RET-000004', own: true, locations: ['B-02'] },
        { id: OTHER, number: 'RET-000005', own: false, locations: ['A-01'] },
      ],
    });
    expect((await load([ret([line('l1', 1, credited)])])).result).toEqual({ kind: 'ok', items: [] });
  });

  it('a second page is no list at all (plant: ignore next_cursor → red)', async () => {
    expect((await load([ret([line('l3', 1, credited)], { id: OTHER })], 'more')).result).toEqual({ kind: 'too-many' });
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
const ok = (body: unknown): ApiResult => ({ kind: 'ok', status: 200, body });
const no = (rule: string, message = 'Served words'): ApiResult => ({ kind: 'refused', rule, message });
const invalid = (...pointers: string[]): ApiResult => ({ kind: 'refused', rule: '', message: '', violations: pointers.map((pointer) => ({ pointer, code: 'x', message: 'm' })) });
const conflict: ApiResult = { kind: 'refused', rule: '', message: '', problem: 'idempotency-key-conflict' };
const BODY = { kind: 'same' as const, sales_return_line_id: 'l1', credit_note_line_id: 'c1', quantity: '2' };

describe('the action', () => {
  it('sends the body to the return under its key and answers with the return as it now reads', async () => {
    const now = ret([line('l1', 1, { adjustment_decisions: [decision('d1')] })]);
    const s = scripted([ok(now)]);
    expect(await adjustmentDecisionSend(s.caller, RETURN, keys())(BODY)).toEqual({ kind: 'recorded', salesReturn: now });
    expect(s.seen).toEqual([{ op: 'CreateAdjustmentDecision', id: RETURN, body: BODY, key: 'key-1' }]);
  });

  // Plants: use the key up on a refusal or a lost answer → red (a second press could record twice); keep it after a success → red.
  it('keeps its key through a lost answer, another return, a malformed return and a refusal; a success or a conflict uses it up', async () => {
    const good = ok(ret([line('l1', 1)]));
    const s = scripted(['throw', { kind: 'unreachable' }, ok({ ...ret([line('l1', 1)]), id: OTHER }), ok({}), no('adjustment_decision.within_returned'), good, conflict, good]);
    const send = adjustmentDecisionSend(s.caller, RETURN, keys());
    const kinds: string[] = [];
    for (let i = 0; i < 8; i += 1) kinds.push((await send(BODY)).kind);
    expect(kinds).toEqual(['unreachable', 'unreachable', 'server-error', 'server-error', 'over', 'recorded', 'earlier-recorded', 'recorded']);
    expect(s.seen.map((x) => x.key)).toEqual(['key-1', 'key-1', 'key-1', 'key-1', 'key-1', 'key-1', 'key-2', 'key-3']);
  });

  it('two actions never share a key', async () => {
    const s = scripted(['throw', 'throw']);
    await adjustmentDecisionSend(s.caller, RETURN)(BODY);
    await adjustmentDecisionSend(s.caller, RETURN)(BODY);
    expect(s.seen[0]!.key).not.toBe(s.seen[1]!.key);
  });

  // Plant: swap any two codes in the table → red.
  it.each([
    ['adjustment_decision.within_returned', 'over'],
    ['adjustment_decision.within_adjusted', 'over'],
    ['adjustment_decision.distinct_needs_the_owner', 'distinct-owner'],
    ['adjustment_decision.distinct_is_impossible', 'distinct-impossible'],
    ['adjustment_decision.already_decided', 'already-decided'],
    ['adjustment_decision.nothing_to_decide', 'nothing-to-decide'],
    ['adjustment_decision.return_is_against_this_invoice', 'not-credited'],
    ['invoice.is_not_void', 'voided'],
    ['adjustment_decision.reversal_needs_the_owner', 'undo-owner'],
    ['adjustment_decision.already_reversed', 'already-undone'],
    ['adjustment_decision.reverses_a_decision', 'changed'],
    ['adjustment_decision.reversal_unmasks_a_credited_return', 'credited-since'],
    ['adjustment_decision.a_later_rule', 'refused'],
  ])('%s answers %s, and never the served words', async (rule, kind) => {
    expect(await adjustmentDecisionSend(scripted([no(rule)]).caller, RETURN)(BODY)).toEqual({ kind });
  });

  it('a field error on the quantity alone goes to the field; any other means the return changed; contention is said as served', async () => {
    const answer = (a: Answer) => adjustmentDecisionSend(scripted([a]).caller, RETURN)(BODY);
    expect(await answer(invalid('/quantity'))).toEqual({ kind: 'quantity' });
    expect(await answer(invalid('/quantity', '/credit_note_line_id'))).toEqual({ kind: 'changed' });
    expect(await answer(invalid('/acknowledged_return_ids/0'))).toEqual({ kind: 'changed' });
    expect(await answer({ kind: 'not-found' })).toEqual({ kind: 'changed' });
    expect(await answer(no('transaction.contention', 'Try again.'))).toEqual({ kind: 'served', message: 'Try again.' });
    expect(await answer({ kind: 'forbidden' })).toEqual({ kind: 'forbidden' });
    expect(await answer({ kind: 'session-ended' })).toEqual({ kind: 'session-ended' });
  });
});
