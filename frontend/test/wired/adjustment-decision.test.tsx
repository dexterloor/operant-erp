import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => '/sales-returns/x' }));
import { ReturnPage } from '@/app/(app)/sales-returns/[id]/ReturnPage';
import type { AdjustmentDecision, SalesReturn, SalesReturnLine, UndecidedAdjustment } from '@/lib/api/sales';
import { atText, held, json, problem, refused, renderWired, shownText, stubFetch, type Recorded, type Reply } from './harness';

// Record decision and Undo decision on the return page. A wrong choice pays a customer twice or leaves them short, so every
// sentence here is written out, never read from the copy. Each test names its plant.

afterEach(() => vi.unstubAllGlobals());

const RETURN = 'a7b2c3d4-0000-4000-8000-000000000001';
const OTHER = 'a7b2c3d4-0000-4000-8000-000000000002';
const PRESS = `/bff/api/sales-returns/${RETURN}/adjustment-decisions`;
const A01 = { id: 'b1', code: 'A-01' };
const B02 = { id: 'b2', code: 'B-02' };
const CN1 = { id: 'c9b2c3d4-0000-4000-8000-000000000001', credit_note_number: 'CN-000001' };
const CN2 = { id: 'c9b2c3d4-0000-4000-8000-000000000002', credit_note_number: 'CN-000002' };

const undecided = (id: string, over: Partial<UndecidedAdjustment> = {}): UndecidedAdjustment => ({ id, credit_note: CN1, reason: 'damaged_goods_kept', shipped_from: A01, quantity_at_most: '2.000000', quantity_at_least: '0.000000', ...over });
const decision = (id: string, over: Partial<AdjustmentDecision> = {}): AdjustmentDecision => ({ id, credit_note: CN1, shipped_from: A01, kind: 'same', quantity: '2.000000', reverses_decision_id: null, recorded_by: { id: 'u', display_name: 'Uma' }, recorded_at: '2026-03-06T09:00:00Z', ...over });
const line = (id: string, n: number, over: Partial<SalesReturnLine> = {}): SalesReturnLine => ({
  id,
  fulfilment_line: { id: `fl-${id}`, sales_order_line: { id: `sol-${n}`, line_number: n }, inventory_item: { id: 'i', sku: 'SKU-1', name: 'Bolt' }, storage_location: A01 },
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
  fulfilment: { id: 'e1b2c3d4-0000-4000-8000-000000000003', fulfilment_number: 'FUL-000003' },
  invoice: { id: 'a1000000-0000-4000-8000-000000000001', invoice_number: 'INV-000001' },
  credit_target: { id: 'a1000000-0000-4000-8000-000000000001', invoice_number: 'INV-000001' },
  deducts: false,
  credit_blocked_by_payment: false,
  adjustment_decision_owed: lines.some((l) => (l.undecided_adjustments ?? []).length > 0),
  recorded_by: { id: 'u', display_name: 'Uma' },
  created_at: '2026-03-05T00:00:00Z',
  lines,
  ...over,
});
/** One line, five came back, two credited on CN-000001, nothing decided. */
const OWED = ret([line('l1', 1, { undecided_adjustments: [undecided('c1')] })]);
/** Five came back, four credited: 2 recorded, then 2 more. */
const FIRST = ret([line('l1', 1, { undecided_adjustments: [undecided('c1')], adjustment_decisions: [decision('d1')] })]);
const BOTH = ret([line('l1', 1, { adjustment_decisions: [decision('d1'), decision('d2')] })]);
const DECIDED = ret([line('l1', 1, { quantity_creditable: '3.000000', quantity_covered_by_adjustment: '2.000000', adjustment_decisions: [decision('d1')] })]);

const ALL_DIFFERENT = ret([line('l1', 1, { adjustment_decisions: [decision('d1', { kind: 'distinct', quantity: null })] })]);

const show = (salesReturn: SalesReturn, over: Partial<Parameters<typeof ReturnPage>[0]> = {}) =>
  renderWired(<ReturnPage salesReturn={salesReturn} canOpenItem canOpenShipment canOpenInvoice creditNotes={null} canOpenCreditNote canIssueCredit canDecide {...over} />);
const keyOf = (c: Recorded): 'press' | 'credit' | 'return' | 'returns' | 'other' => {
  const u = new URL(c.url, 'http://localhost');
  if (c.method === 'POST') return u.pathname === PRESS ? 'press' : u.pathname.endsWith('/credit-notes') ? 'credit' : 'other';
  if (u.pathname === `/bff/api/sales-returns/${RETURN}`) return 'return';
  return u.pathname === '/bff/api/sales-returns' ? 'returns' : 'other';
};
/** Answers each path from its own queue, in order; a request with nothing queued answers 500 and is recorded. */
const serve = (routes: { press?: Reply[]; credit?: Reply[]; return?: Reply[]; returns?: Reply[] }): Recorded[] => {
  const left = { press: [...(routes.press ?? [])], credit: [...(routes.credit ?? [])], return: [...(routes.return ?? [])], returns: [...(routes.returns ?? [])], other: [] as Reply[] };
  const answer: Reply = (req) => {
    const next = left[keyOf(req)].shift() ?? json(500, { unexpected: req.url });
    return typeof next === 'function' ? next(req) : next;
  };
  return stubFetch(Array.from({ length: 40 }, () => answer));
};
const bodies = (calls: Recorded[]) => calls.filter((c) => keyOf(c) === 'press').map((c) => JSON.parse(c.body!) as Record<string, unknown>);
const sentKeys = (calls: Recorded[]) => calls.filter((c) => keyOf(c) === 'press').map((c) => c.headers.get('idempotency-key'));
const lost: Reply = () => {
  throw new TypeError('Failed to fetch');
};
const listed = (items: SalesReturn[], next: string | null = null) => json(200, { items, next_cursor: next, previous_cursor: null, tenant_has_rows: true });

const recordButtons = () => screen.queryAllByRole('button', { name: /^Record decision: / });
const undoButtons = () => screen.queryAllByRole('button', { name: /^Undo decision: / });
const dialog = () => screen.getByRole('dialog');
const openRecord = async (at = 0) => {
  await userEvent.click(recordButtons()[at]!);
  return screen.findByRole('dialog');
};
const openUndo = async (at = 0) => {
  await userEvent.click(undoButtons()[at]!);
  return screen.findByRole('dialog');
};
/** The radio a person would pick by reading its label. */
const choice = (label: 'Already credited' | 'All different') => within(dialog()).getByRole('radio', { name: label });
const quantity = () => within(dialog()).getByRole('textbox', { name: 'Quantity already credited' });
const press = (name: 'Record decision' | 'Undo decision') => userEvent.click(within(dialog()).getByRole('button', { name }));
const pickSame = async (typed: string) => {
  await userEvent.click(choice('Already credited'));
  await userEvent.type(quantity(), typed);
};
const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
const has = (text: string) => waitFor(() => expect(shownText(dialog())).toContain(text));
const pageHas = (text: string) => expect([...document.querySelectorAll('p')].map((p) => p.textContent)).toContain(text);
const h1 = () => screen.getByRole('heading', { level: 1 });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
/** No button but the closing one. */
const isFinal = (name: string) => expect(within(dialog()).getAllByRole('button').map((b) => b.textContent)).toEqual([name]);

const PASSIVE = "Someone who issues credit notes can record that they are. Only an owner can record that they're different goods.";
const NOTE = 'Some goods on RET-000004 may be units already credited without a return. Someone needs to record whether they are.';

describe('what is owed a decision on the return page', () => {
  // Plants: name the bin they were put back into → red; leave the location out → red; draw the button for everyone → red.
  it('names the order line, item, location and credit note, with Record decision and a switched-off Issue described by the note', () => {
    const { unmount } = show(OWED);
    pageHas(NOTE);
    pageHas('Order line 1, SKU-1 — Bolt, shipped from A-01: may be units CN-000001 credited.');
    expect(recordButtons().map((b) => b.getAttribute('aria-label'))).toEqual(['Record decision: order line 1, shipped from A-01, CN-000001']);
    const issue = screen.getByRole('button', { name: 'Issue credit note' });
    expect(issue).toHaveAttribute('aria-disabled', 'true');
    expect(issue).toHaveAccessibleDescription(NOTE);
    expect(document.body.textContent).not.toContain(PASSIVE);
    unmount();
    show(OWED, { canDecide: false });
    expect(recordButtons()).toEqual([]);
    pageHas(PASSIVE);
  });

  // Plants: never name the second location → red; leave the sentence out of the dialog → red; show it when they are the same → red.
  it('names both locations when the credited units shipped from another one, and says that proves nothing; not when they are the same', async () => {
    const { unmount } = show(ret([line('l1', 1, { undecided_adjustments: [undecided('c1', { shipped_from: B02 })] })]));
    pageHas('Order line 1, SKU-1 — Bolt, shipped from A-01: may be units CN-000001 credited, which were recorded as shipped from B-02.');
    expect(recordButtons()[0]).toHaveAttribute('aria-label', 'Record decision: order line 1, shipped from A-01, CN-000001, credited units from B-02');
    let d = await openRecord();
    expect(d).toHaveAccessibleName('Order line 1 on RET-000004, shipped from A-01: are these goods units already credited?');
    pageHas("The credited units were recorded as shipped from B-02. That alone doesn't make them different goods: the return or the credit may name the wrong location.");
    unmount();
    show(OWED);
    d = await openRecord();
    expect(shownText(d)).not.toContain('recorded as shipped from');
  });

  // Plants: show the button when the list isn't served → red; read a missing list as an empty one → red.
  it('an older server, which sends no list: the note alone and no button; an empty list: reload', () => {
    const { unmount } = show(ret([line('l1', 1, { undecided_adjustments: undefined })], { adjustment_decision_owed: true }));
    expect(recordButtons()).toEqual([]);
    pageHas("Before RET-000004 can be credited, someone needs to record whether its goods are units already credited without a return. Someone who issues credit notes can record that they are; only an owner can record that they're different goods.");
    expect(document.body.textContent).not.toContain(NOTE);
    unmount();
    show(ret([line('l1', 1)], { adjustment_decision_owed: true }));
    expect(recordButtons()).toEqual([]);
    pageHas('Reload the page to see what to record.');
  });

  // Plants: hide the button when the invoice is paid → red; say that a credit note is owed → red.
  it('a paid invoice says so and still offers Record decision, without saying a credit note is owed', () => {
    show({ ...OWED, credit_target: null, credit_blocked_by_payment: true });
    pageHas("The shipment's invoice has already been paid, so this return can't be credited now. The decision can still be recorded.");
    expect(document.body.textContent).not.toContain('A credit note is owed');
    expect(recordButtons()).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Issue credit note' })).toBeNull();
  });
});

describe('the Record decision dialog', () => {
  it('opens on Go back with nothing chosen, and says before any press what only an owner can do', async () => {
    show(OWED);
    const d = await openRecord();
    expect(d).toHaveAccessibleName('Order line 1 on RET-000004, shipped from A-01: are these goods units already credited?');
    expect(within(d).getByRole('button', { name: 'Go back' })).toHaveFocus();
    expect(within(d).getAllByRole('radio').map((x) => (x as HTMLInputElement).checked)).toEqual([false, false]);
    expect(within(d).queryByRole('textbox')).toBeNull();
    expect(choice('Already credited')).toHaveAccessibleDescription("Some or all of these goods are units CN-000001 credited. Those won't be credited again.");
    expect(choice('All different')).toHaveAccessibleDescription('None of the goods still undecided here are units CN-000001 credited, so CN-000001 no longer stops them being credited. If that\'s wrong, the customer can be credited twice for the same goods. Only an owner can record this.');
    expect(choice('All different')).not.toHaveAttribute('aria-disabled');
    expect(shownText(d)).toContain("Record only what you know. Until this is decided, this order line can't be credited, and this page holds back the rest of the return too. Only an owner can undo a decision.");
    expect(shownText(d)).not.toContain('at least');
    await userEvent.click(choice('Already credited'));
    expect(quantity()).toHaveValue('');
    expect(quantity()).toHaveAccessibleDescription('kilograms. At most 2.');
  });

  // The test that matters most: what the label says is what is sent. Plants: swap the two values → red; swap the two labels → red;
  // send a quantity with All different → red.
  it.each([
    ['Already credited', { kind: 'same', sales_return_line_id: 'l1', credit_note_line_id: 'c1', quantity: '1.5' }],
    ['All different', { kind: 'distinct', sales_return_line_id: 'l1', credit_note_line_id: 'c1' }],
  ] as const)('picking “%s” by its label sends exactly its own decision', async (label, body) => {
    const calls = serve({ press: [json(200, label === 'Already credited' ? DECIDED : ALL_DIFFERENT)] });
    show(OWED);
    await openRecord();
    await userEvent.click(choice(label));
    if (label === 'Already credited') await userEvent.type(quantity(), ' 1.5 ');
    await press('Record decision');
    await closed();
    expect(bodies(calls)).toEqual([body]);
  });

  it('changing the choice after typing sends only the last choice', async () => {
    const calls = serve({ press: [json(200, ALL_DIFFERENT)] });
    show(OWED);
    await openRecord();
    await pickSame('2');
    await userEvent.click(choice('All different'));
    expect(within(dialog()).queryByRole('textbox')).toBeNull();
    await press('Record decision');
    await closed();
    expect(bodies(calls)).toEqual([{ kind: 'distinct', sales_return_line_id: 'l1', credit_note_line_id: 'c1' }]);
  });

  it('two credit notes on one line: each button sends its own credit (plant: always the first → red)', async () => {
    const two = ret([line('l1', 1, { undecided_adjustments: [undecided('c1'), undecided('c2', { credit_note: CN2, reason: 'short_shipped' })] })]);
    const after = (...ids: string[]) => json(200, ret([line('l1', 1, { undecided_adjustments: two.lines[0]!.undecided_adjustments, adjustment_decisions: ids.map((id) => decision(id, { kind: 'distinct', quantity: null, credit_note: id === 'd2' ? CN2 : CN1 })) })]));
    const calls = serve({ press: [after('d2'), after('d2', 'd1')] });
    show(two);
    for (const at of [1, 0]) {
      const d = await openRecord(at);
      expect(shownText(d)).toContain(at === 1 ? 'CN-000002 credited units on this order line without a return' : 'CN-000001 credited units on this order line without a return');
      await userEvent.click(choice('All different'));
      await press('Record decision');
      await closed();
    }
    expect(bodies(calls).map((b) => b.credit_note_line_id)).toEqual(['c2', 'c1']);
  });

  it('nothing is sent without a choice, without a number, or with a number of another shape', async () => {
    const calls = serve({});
    show(OWED);
    await openRecord();
    await press('Record decision');
    expect(shownText(dialog())).toContain('Choose whether these goods were already credited.');
    await userEvent.click(choice('Already credited'));
    await press('Record decision');
    expect(quantity()).toHaveAccessibleDescription(expect.stringContaining('Enter the quantity already credited.'));
    for (const typed of ['0', '0.000', '-1', '1e2', '1,5', '0.0000001']) {
      await userEvent.clear(quantity());
      await userEvent.type(quantity(), typed);
      await press('Record decision');
      expect(quantity(), typed).toHaveAccessibleDescription(expect.stringContaining('Enter a number greater than 0, like 2 or 2.5. Use a point for decimals and no commas, with at most 13 digits before the point and 6 after it.'));
    }
    expect(calls).toEqual([]);
  });

  // Plant: tie the error to the group alone → red.
  it('no choice: focus goes to the first choice, which reads out the error until something is chosen', async () => {
    show(OWED);
    await openRecord();
    await press('Record decision');
    const first = choice('Already credited');
    const hint = "Some or all of these goods are units CN-000001 credited. Those won't be credited again.";
    expect(first).toHaveFocus();
    expect(first).toHaveAccessibleDescription(`Choose whether these goods were already credited. ${hint}`);
    await userEvent.click(choice('All different'));
    expect(first).toHaveAccessibleDescription(hint);
  });

  // Plants: always switch All different on → red; switch it off when nothing is proven → red (above).
  it('when some units must be the same, All different is switched off with the reason, and choosing it does nothing', async () => {
    const calls = serve({});
    show(ret([line('l1', 1, { undecided_adjustments: [undecided('c1', { quantity_at_least: '1.500000' })] })]));
    const d = await openRecord();
    expect(shownText(d)).toContain("Going by what's recorded so far, CN-000001 already credited at least 1.5 KG of these goods.");
    expect(choice('All different')).toHaveAttribute('aria-disabled', 'true');
    expect(choice('All different')).toHaveAccessibleDescription(expect.stringContaining('Not possible yet. Record at least 1.5'));
    await userEvent.click(choice('All different'));
    expect(choice('All different')).not.toBeChecked();
    await press('Record decision');
    expect(shownText(d)).toContain('Choose whether these goods were already credited.');
    expect(calls).toEqual([]);
  });
});

describe('after a decision is recorded', () => {
  // Credited 2, returned 5, 2 recorded as the same: 3 are left to credit. Plants: keep the old return → red; show the covered
  // sentence beside a credit that can be issued → red.
  it('shows the return as it now reads, moves focus to the heading and says so once', async () => {
    serve({ press: [json(200, DECIDED)] });
    show(OWED);
    await openRecord();
    await pickSame('2');
    await press('Record decision');
    await closed();
    pageHas('Your decision for order line 1 was recorded.');
    expect(h1()).toHaveFocus();
    expect(screen.getByRole('status').textContent).toBe('Your decision for order line 1 was recorded.');
    expect(recordButtons()).toEqual([]);
    expect(screen.queryByText("Units recorded as already credited aren't credited again.")).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Issue credit note' }));
    expect(shownText(await screen.findByRole('dialog'))).toContain('Order line 1: SKU-1 — Bolt, 3 KG');
  });

  it('nothing left to credit because all of it was already credited: the second sentence, only then', () => {
    const { unmount } = show({ ...DECIDED, credit_target: null });
    pageHas('No credit note can be issued for this return now.');
    pageHas("Units recorded as already credited aren't credited again.");
    unmount();
    show(ret([line('l1', 1)], { credit_target: null }));
    expect(screen.queryByText("Units recorded as already credited aren't credited again.")).toBeNull();
  });

  // Plant: swap two of the words → red.
  it('the Decisions section names each decision, its quantity, credit note and where the goods shipped from', () => {
    show(ret([line('l1', 1, { adjustment_decisions: [decision('d1'), decision('d2', { kind: 'distinct', quantity: null, shipped_from: B02 }), decision('d3', { kind: 'reversal', quantity: null, reverses_decision_id: 'd1' })] })]));
    const section = screen.getByRole('heading', { level: 2, name: 'Decisions' }).closest('section')!;
    const rows = within(section).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell').slice(0, 6).map(shownText));
    expect(rows).toEqual([
      ['1', 'Already credited (undone)', '2 KG', 'CN-000001', 'A-01', 'Uma'],
      ['1', 'All different', '', 'CN-000001', 'A-01; credited units from B-02', 'Uma'],
      ['1', 'Undone: Already credited, 2 KG, recorded 6 Mar 2026, 23:00', '', 'CN-000001', 'A-01', 'Uma'],
    ]);
  });

  // Plants: mark by kind and quantity → red; mark the last one → red; say it only to those who may decide → red.
  it('two decisions alike, the first undone: words say which, to a viewer who cannot undo too', () => {
    const early = decision('d1', { recorded_at: '2026-03-06T08:00:00Z' });
    const undoing = decision('d3', { kind: 'reversal', quantity: null, reverses_decision_id: 'd1', recorded_at: '2026-03-06T10:00:00Z' });
    const words = () => within(screen.getByRole('heading', { level: 2, name: 'Decisions' }).closest('section')!).getAllByRole('row').slice(1).map((r) => shownText(within(r).getAllByRole('cell')[1]!));
    const r = ret([line('l1', 1, { adjustment_decisions: [early, decision('d2'), undoing] })]);
    for (const canDecide of [false, true]) {
      const { unmount } = show(r, { canDecide });
      expect(words()).toEqual(['Already credited (undone)', 'Already credited', 'Undone: Already credited, 2 KG, recorded 6 Mar 2026, 22:00']);
      unmount();
    }
    show(ret([line('l1', 1, { adjustment_decisions: [undoing] })]));
    expect(words()).toEqual(['Undone']);
  });

  // Plant: don't empty the status region when a dialog opens → red.
  it('the second decision on a line is read out too: the status region is empty while its dialog is open', async () => {
    serve({ press: [json(200, FIRST), json(200, BOTH)] });
    show(OWED);
    const region = screen.getByRole('status');
    for (let i = 0; i < 2; i += 1) {
      await openRecord();
      expect(region.textContent).toBe('');
      await pickSame('2');
      await press('Record decision');
      await closed();
      expect(region.textContent).toBe('Your decision for order line 1 was recorded.');
    }
  });
});

describe('refusals of Record decision', () => {
  const answer = async (reply: Reply, again: Reply[] = []) => {
    const calls = serve({ press: [reply], return: again });
    show(OWED);
    await openRecord();
    await pickSame('9');
    await press('Record decision');
    return calls;
  };
  const SERVED = 'Served words that name a table';

  // Plants: show the served sentence → red; keep the old most → red.
  it('more than is open: the new most, and the dialog stays open', async () => {
    await answer(refused('adjustment_decision.within_adjusted', SERVED), [json(200, ret([line('l1', 1, { undecided_adjustments: [undecided('c1', { quantity_at_most: '1.250000' })] })]))]);
    await has("That's more than is still undecided here. Enter 1.25 KG or less.");
    expect(quantity()).toHaveAccessibleDescription('kilograms. At most 1.25.');
    expect(quantity()).toHaveValue('9');
    expect(shownText(dialog())).not.toContain(SERVED);
  });
  it('more than is open and nothing left to decide: final (plant: leave the button → red)', async () => {
    await answer(refused('adjustment_decision.within_adjusted', SERVED), [json(200, DECIDED)]);
    await has("There's no longer anything to decide between these goods and CN-000001. Close this to see what's recorded on this return.");
    isFinal('Close');
  });
  // Plant: read a missing list as nothing left → red.
  it('more than is open and the list is no longer served: reload, never that nothing is left', async () => {
    await answer(refused('adjustment_decision.within_adjusted', SERVED), [json(200, ret([line('l1', 1, { undecided_adjustments: undefined, adjustment_decisions: undefined })]))]);
    await has("That's more than is still undecided here. Close this and reload the page to see what's left.");
    isFinal('Close');
  });
  it('more than is open and the return cannot be read: final', async () => {
    await answer(refused('adjustment_decision.within_returned', SERVED));
    await has("That's more than is still undecided here. Close this and reload the page to see what's left.");
    isFinal('Close');
  });

  it.each([
    ['adjustment_decision.already_decided', "These goods are already recorded as different from CN-000001's units. An owner can undo that if it was wrong."],
    ['adjustment_decision.nothing_to_decide', "There's no longer anything to decide between these goods and CN-000001. Close this to see what's recorded on this return."],
    ['adjustment_decision.return_is_against_this_invoice', "No invoice credits RET-000004 now, so decisions about it can't be recorded or undone."],
    ['invoice.is_not_void', "The invoice for RET-000004 was voided, so decisions about this return can't be recorded or undone."],
    ['adjustment_decision.reverses_a_decision', "RET-000004 changed since this page was loaded, so this wasn't done. Reload the page to see where it stands."],
  ])('%s: its own words, the return read again, final', async (rule, sentence) => {
    const calls = await answer(refused(rule, SERVED), [json(200, OWED)]);
    await has(sentence);
    expect(shownText(dialog())).toContain('Not recorded');
    expect(shownText(dialog())).not.toContain(SERVED);
    isFinal('Close');
    expect(calls.map(keyOf)).toEqual(['press', 'return']);
  });

  // Plant: don't read again on close → red.
  it('a final refusal whose reading failed: the page reads once more when the dialog closes, and drops the old row', async () => {
    const calls = await answer(refused('adjustment_decision.nothing_to_decide', SERVED), [json(500, {}), json(200, DECIDED)]);
    await has("There's no longer anything to decide between these goods and CN-000001.");
    isFinal('Close');
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(recordButtons()).toEqual([]));
    expect(calls.map(keyOf)).toEqual(['press', 'return', 'return']);
    expect(h1()).toHaveFocus();
  });

  it('only an owner can say All different: said, and Already credited can still be recorded (plant: make it final → red)', async () => {
    const calls = serve({ press: [refused('adjustment_decision.distinct_needs_the_owner', SERVED), json(200, DECIDED)] });
    show(OWED);
    await openRecord();
    await userEvent.click(choice('All different'));
    await press('Record decision');
    await has('Only an owner can record that these are different goods. Ask an owner to open RET-000004. If some are units already credited, you can record that yourself.');
    await pickSame('2');
    await press('Record decision');
    await closed();
    expect(bodies(calls).map((b) => b.kind)).toEqual(['distinct', 'same']);
  });

  // Plant: keep the old choice after the figures ruled it out → red.
  it('All different turns out impossible: the new least is shown and the choice is dropped', async () => {
    const calls = serve({ press: [refused('adjustment_decision.distinct_is_impossible', SERVED)], return: [json(200, ret([line('l1', 1, { undecided_adjustments: [undecided('c1', { quantity_at_least: '1.000000' })] })]))] });
    show(OWED);
    await openRecord();
    await userEvent.click(choice('All different'));
    await press('Record decision');
    await has("Going by what's recorded so far, these goods can't all be different: the shipment's invoice doesn't bill enough units on this order line. Record the ones already credited first, then decide the rest. If an earlier “All different” on this order line was wrong, undo that instead. It may be on another return from this shipment.");
    expect(choice('All different')).not.toBeChecked();
    expect(choice('All different')).toHaveAttribute('aria-disabled', 'true');
    await press('Record decision');
    expect(bodies(calls)).toHaveLength(1);
  });

  // Plant: keep the sentence that says what to record first → red.
  it('All different is impossible and the row was settled meanwhile: nothing left to decide, final', async () => {
    serve({ press: [refused('adjustment_decision.distinct_is_impossible', SERVED)], return: [json(200, DECIDED)] });
    show(OWED);
    await openRecord();
    await userEvent.click(choice('All different'));
    await press('Record decision');
    await has("There's no longer anything to decide between these goods and CN-000001. Close this to see what's recorded on this return.");
    expect(shownText(dialog())).not.toContain('Record the ones already credited first');
    isFinal('Close');
  });

  it('a 422 on the quantity goes under the field; a lost permission names it', async () => {
    serve({ press: [problem(422, 'validation-failed', { errors: [{ pointer: '/quantity', code: 'not_a_positive_decimal', message: SERVED }] }), problem(403, 'permission-denied')] });
    show(OWED);
    await openRecord();
    await pickSame('9');
    await press('Record decision');
    await waitFor(() => expect(quantity()).toHaveAccessibleDescription(expect.stringContaining('Enter a number greater than 0, like 2 or 2.5. Use a point for decimals and no commas, with at most 13 digits before the point and 6 after it.')));
    await press('Record decision');
    await waitFor(() => expect(within(dialog()).getByText('Not recorded')).toBeTruthy());
    expect(within(dialog()).getByText('Issue credit notes for returns', { selector: 'em' })).toBeTruthy();
    expect(within(dialog()).getByRole('button', { name: 'Record decision' })).toBeTruthy();
  });
});

describe('a lost answer to Record decision', () => {
  // Plants: a new key for each press → red; say it was recorded without looking → red.
  it('nothing new shows: says so, and pressing again sends the same key; the next decision has a new one', async () => {
    const calls = serve({ press: [lost, json(200, FIRST), json(200, BOTH)], return: [json(200, OWED)] });
    show(OWED);
    await openRecord();
    await pickSame('2');
    await press('Record decision');
    await has("We can't tell whether your decision was recorded. Press Record decision again: it won't be recorded twice.");
    await press('Record decision');
    await closed();
    await openRecord();
    await pickSame('2');
    await press('Record decision');
    await closed();
    const [a, b, c] = sentKeys(calls);
    expect(a).toBeTruthy();
    expect(b).toBe(a);
    expect(c).not.toBe(a);
    pageHas('Your decision for order line 1 was recorded.');
  });

  // The same 2 recorded twice on purpose: the second press is answered with the first decision, because the key is still held.
  // Plant: always say recorded → red.
  it('a lost press that landed: the same decision again is not called recorded; the one after it is', async () => {
    const calls = serve({ press: [lost, json(200, FIRST), json(200, BOTH)], return: [json(200, FIRST)] });
    show(OWED);
    const again = async () => {
      await openRecord();
      await pickSame('2');
      await press('Record decision');
      await closed();
    };
    await again();
    pageHas('A decision is now recorded for order line 1.');
    await again();
    pageHas("Your earlier attempt was recorded, so this one wasn't. Check the decisions on this page before you try again.");
    expect(document.body.textContent).not.toContain('Your decision for order line 1 was recorded.');
    await again();
    pageHas('Your decision for order line 1 was recorded.');
    const [a, b, c] = sentKeys(calls);
    expect(b).toBe(a);
    expect(c).not.toBe(a);
  });

  // Plant: compare without looking whether the list was served → red.
  it('a decision recorded after the list is no longer served: says one is recorded, never that it was not', async () => {
    serve({ press: [json(200, ret([line('l1', 1, { undecided_adjustments: undefined, adjustment_decisions: undefined })]))] });
    show(OWED);
    await openRecord();
    await pickSame('2');
    await press('Record decision');
    await closed();
    pageHas('A decision is now recorded for order line 1.');
    expect(document.body.textContent).not.toContain("wasn't");
  });

  // Plant: read again on close only after a failed reading → red.
  it('a press that lands after the reading: the page reads once more on close and shows it', async () => {
    const calls = serve({ press: [lost], return: [json(200, OWED), json(200, DECIDED)] });
    show(OWED);
    await openRecord();
    await pickSame('2');
    await press('Record decision');
    await has("We can't tell whether your decision was recorded.");
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Go back' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Decisions' })).toBeTruthy());
    expect(recordButtons()).toEqual([]);
    expect(calls.map(keyOf)).toEqual(['press', 'return', 'return']);
  });

  // Plant: compare the ids alone → red.
  it.each([
    ['another credit note', { credit_note: CN2 }],
    ['units from another location', { shipped_from: B02 }],
    ['the other kind', { kind: 'distinct', quantity: null }],
  ] as const)("a colleague's new decision about %s is no answer: we can't tell", async (_what, over) => {
    serve({ press: [lost], return: [json(200, ret([line('l1', 1, { undecided_adjustments: [undecided('c1')], adjustment_decisions: [decision('d9', over)] })]))] });
    show(OWED);
    await openRecord();
    await pickSame('2');
    await press('Record decision');
    await has("We can't tell whether your decision was recorded.");
  });
  it('a new decision on the line shows: closes and says one is recorded, not whose', async () => {
    serve({ press: [json(500, {})], return: [json(200, DECIDED)] });
    show(OWED);
    await openRecord();
    await pickSame('2');
    await press('Record decision');
    await closed();
    pageHas('A decision is now recorded for order line 1.');
  });
  it('an earlier press was recorded with another body: read again, closed, and said', async () => {
    const calls = serve({ press: [problem(409, 'idempotency-key-conflict')], return: [json(200, DECIDED)] });
    show(OWED);
    await openRecord();
    await pickSame('2');
    await press('Record decision');
    await closed();
    pageHas("Your earlier attempt was recorded, so this one wasn't. Check the decisions on this page before you try again.");
    expect(calls.map(keyOf)).toEqual(['press', 'return']);
    expect(screen.getByRole('heading', { name: 'Decisions' })).toBeTruthy();
  });
  it('the dialog cannot be closed while the answer is awaited', async () => {
    const h = held();
    serve({ press: [h.reply] });
    show(OWED);
    await openRecord();
    await pickSame('2');
    await press('Record decision');
    await userEvent.keyboard('{Escape}');
    expect(dialog()).toBeTruthy();
    expect(within(dialog()).queryByRole('button', { name: 'Go back' })).toBeNull();
    h.release(json(200, DECIDED));
    await closed();
  });
});

const ALWAYS = "The decision stays on record, with your undoing after it. An undoing can't be undone, but the decision can be recorded again.";
const SAME_WARNING = "These goods will need deciding again. Any “All different” decision about these goods, or about the same units from CN-000001, is undone too, on this return or another.";
const DISTINCT_WARNING = "If these goods haven't been credited since, they may need deciding again. If they have, undoing this doesn't take that credit back.";
const NO_TARGET = 'Undoing it may not let these goods be credited: the invoice may be paid, or everything billed for them may already be credited.';

describe('Undo decision', () => {
  // Plant: offer it on every row → red.
  it('is offered on a decision that still stands, to those who may decide, with a name of its own', () => {
    const r = ret([line('l1', 1, { adjustment_decisions: [decision('d1'), decision('d2', { kind: 'distinct', quantity: null, credit_note: CN2, shipped_from: B02 }), decision('d3', { kind: 'reversal', quantity: null, reverses_decision_id: 'd1' })] }), line('l2', 2, { adjustment_decisions: [decision('d4')] })]);
    const { unmount } = show(r);
    expect(undoButtons().map((b) => b.getAttribute('aria-label'))).toEqual(['Undo decision: order line 1, shipped from A-01, All different, CN-000002, credited units from B-02, recorded 6 Mar 2026, 23:00', 'Undo decision: order line 2, shipped from A-01, Already credited 2 kilograms, CN-000001, recorded 6 Mar 2026, 23:00']);
    pageHas('Only an owner can undo a decision.');
    unmount();
    show(r, { canDecide: false });
    expect(undoButtons()).toEqual([]);
    expect(screen.queryByText('Only an owner can undo a decision.')).toBeNull();
    expect(screen.queryByRole('columnheader', { name: 'Undo' })).toBeNull();
  });

  // Plants: swap the two warnings → red; show the credit sentence with a target → red.
  it('says what undoing does, by the kind of decision', async () => {
    const a = show(DECIDED);
    let d = await openUndo();
    expect(d).toHaveAccessibleName('Undo this decision?');
    expect(within(d).getByRole('button', { name: 'Keep decision' })).toHaveFocus();
    expect(shownText(d)).toContain('Order line 1 on RET-000004, shipped from A-01, and CN-000001: Already credited, 2 KG, recorded 6 Mar 2026, 23:00');
    for (const s of [ALWAYS, SAME_WARNING]) expect(shownText(d)).toContain(s);
    for (const s of [DISTINCT_WARNING, NO_TARGET]) expect(shownText(d)).not.toContain(s);
    a.unmount();
    const b = show({ ...DECIDED, credit_target: null });
    d = await openUndo();
    expect(shownText(d)).toContain(NO_TARGET);
    b.unmount();
    show(ret([line('l1', 1, { adjustment_decisions: [decision('d2', { kind: 'distinct', quantity: null })] })], { credit_target: null }));
    d = await openUndo();
    for (const s of [ALWAYS, DISTINCT_WARNING]) expect(shownText(d)).toContain(s);
    for (const s of [SAME_WARNING, NO_TARGET]) expect(shownText(d)).not.toContain(s);
  });

  it('sends the decision it undoes and nothing ticked, then shows the return as it now reads', async () => {
    const calls = serve({ press: [json(200, OWED)] });
    show(DECIDED);
    await openUndo();
    await press('Undo decision');
    await closed();
    expect(bodies(calls)).toEqual([{ kind: 'reversal', reverses_decision_id: 'd1', acknowledged_return_ids: [] }]);
    pageHas('The decision was undone.');
    expect(h1()).toHaveFocus();
    expect(recordButtons()).toHaveLength(1);
  });

  const unmasks = () => refused('adjustment_decision.reversal_unmasks_a_credited_return', 'Served words');
  const credited = { quantity_credited: '1.000000' };
  const OTHERS = [
    ret([line('l1', 1, credited), line('l2', 1, { ...credited, fulfilment_line: { ...line('l2', 1).fulfilment_line, storage_location: B02 } })]),
    ret([line('l3', 1, credited)], { id: OTHER, sales_return_number: 'RET-000005' }),
    ret([line('l4', 2, credited)], { id: 'a7b2c3d4-0000-4000-8000-000000000006', sales_return_number: 'RET-000006' }),
  ];
  const OWN = 'The other goods from this order line on RET-000004, shipped from B-02, are different from the units CN-000001 credited.';
  const FIVE = 'The goods from this order line on RET-000005 are different from the units CN-000001 credited.';

  // A tick is a person's word that two credits are for different goods. Plants: start ticked → red; send every listed return → red;
  // stop the press until all are ticked → red.
  it('other credited returns are listed, none ticked; only what is ticked is sent, and a box left empty never stops the press', async () => {
    const calls = serve({ press: [unmasks(), unmasks(), json(200, OWED)], returns: [listed(OTHERS), listed(OTHERS)] });
    show(DECIDED);
    await openUndo();
    await press('Undo decision');
    await waitFor(() => expect(within(dialog()).getAllByRole('checkbox')).toHaveLength(2));
    expect(within(dialog()).getAllByRole('checkbox').map((b) => [(b as HTMLInputElement).labels![0]!.textContent, (b as HTMLInputElement).checked])).toEqual([[OWN, false], [FIVE, false]]);
    const text = shownText(dialog());
    expect(text).toContain('Other goods on this order line came back and were credited. Check them below.');
    expect(text).toContain('Other goods credited on the same order line. Undoing the decision could pay for the same goods twice.');
    expect(text).toContain("Tick a return only if you're sure. Goods already recorded as “Already credited” don't count. A tick is your confirmation, and is recorded where one is needed.");
    expect(text).toContain("If you can't confirm, keep the decision. Keeping it doesn't pay for anything twice, but the customer may be short of credit for up to 2 KG. That can't be put right here without the risk of paying twice.");
    await userEvent.click(within(dialog()).getByRole('checkbox', { name: FIVE }));
    await press('Undo decision');
    await has("A return that isn't ticked still needs confirming. Tick it only if you're sure, or keep the decision.");
    // The tick made is kept; nothing else is ticked for them.
    expect(within(dialog()).getByRole('checkbox', { name: FIVE })).toBeChecked();
    expect(within(dialog()).getByRole('checkbox', { name: OWN })).not.toBeChecked();
    await userEvent.click(within(dialog()).getByRole('checkbox', { name: OWN }));
    await press('Undo decision');
    await closed();
    expect(bodies(calls).map((b) => b.acknowledged_return_ids)).toEqual([[], [OTHER], [RETURN, OTHER]]);
    expect(new Set(sentKeys(calls)).size).toBe(1);
  });

  it.each([
    ['a second page', () => listed(OTHERS, 'more')],
    ['an empty list', () => listed([])],
    ['a failed read', () => json(500, {})],
  ])('%s: no boxes and only Keep decision (plant: show the first page → red)', async (_what, reply) => {
    serve({ press: [unmasks()], returns: [reply()] });
    show(DECIDED);
    await openUndo();
    await press('Undo decision');
    await has("The other goods credited on this order line couldn't all be shown, so this can't be undone here now.");
    expect(within(dialog()).queryAllByRole('checkbox')).toEqual([]);
    isFinal('Keep decision');
  });

  it.each([
    ['adjustment_decision.reversal_needs_the_owner', 'Only an owner can undo a decision. Ask an owner to open RET-000004.', ['press']],
    ['adjustment_decision.already_reversed', 'This decision has already been undone.', ['press', 'return']],
    ['adjustment_decision.distinct_is_impossible', "This can't be undone: the shipment's invoice doesn't bill enough units on this order line for the goods on the returns you ticked to be different. The decision stays.", ['press', 'return']],
  ])('%s: its own words, final', async (rule, sentence, requests) => {
    const calls = serve({ press: [refused(rule, 'Served words')], return: [json(200, DECIDED)] });
    show(DECIDED);
    await openUndo();
    await press('Undo decision');
    await has(sentence);
    expect(shownText(dialog())).toContain('Not undone');
    expect(shownText(dialog())).not.toContain('Served words');
    isFinal('Close');
    expect(calls.map(keyOf)).toEqual(requests);
  });

  // Plants: use Record decision's sentence → red; share one key between the two dialogs → red.
  it('a lost answer: its own words and its own key', async () => {
    const both = ret([line('l1', 1, { adjustment_decisions: [decision('d1')], undecided_adjustments: [undecided('c2', { credit_note: CN2 })] })]);
    const calls = serve({ press: [lost, lost], return: [json(200, both), json(200, both), json(200, both)] });
    show(both);
    await openRecord();
    await pickSame('2');
    await press('Record decision');
    await has("We can't tell whether your decision was recorded.");
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Go back' }));
    await closed();
    await openUndo();
    await press('Undo decision');
    await has("We can't tell whether the decision was undone. Press Undo decision again: it won't be undone twice.");
    const [record, undo] = sentKeys(calls);
    expect(record).toBeTruthy();
    expect(undo).toBeTruthy();
    expect(undo).not.toBe(record);
  });
  it('a lost answer that did land: the page shows it undone', async () => {
    serve({ press: [lost], return: [json(200, ret([line('l1', 1, { adjustment_decisions: [decision('d1'), decision('d2', { kind: 'reversal', quantity: null, reverses_decision_id: 'd1' })] })]))] });
    show(DECIDED);
    await openUndo();
    await press('Undo decision');
    await closed();
    pageHas('The decision now shows as undone.');
    await settle();
    expect(undoButtons()).toEqual([]);
  });

  // Plant: read again on close only after a failed reading → red.
  it('an undoing that lands after the reading: the page reads once more on close and shows it', async () => {
    serve({ press: [lost], return: [json(200, DECIDED), json(200, OWED)] });
    show(DECIDED);
    await openUndo();
    await press('Undo decision');
    await has("We can't tell whether the decision was undone.");
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Keep decision' }));
    await waitFor(() => expect(recordButtons()).toHaveLength(1));
    expect(undoButtons()).toEqual([]);
  });

  // Plant: keep the lost press after an answer that settles it → red.
  it('a lost answer, then one that settles it, then a lost permission: Not undone', async () => {
    serve({ press: [lost, unmasks(), problem(403, 'permission-denied')], return: [json(200, DECIDED)], returns: [listed(OTHERS)] });
    show(DECIDED);
    await openUndo();
    await press('Undo decision');
    await has("We can't tell whether the decision was undone.");
    await press('Undo decision');
    await waitFor(() => expect(within(dialog()).getAllByRole('checkbox')).toHaveLength(2));
    await press('Undo decision');
    await has('This needs the Issue credit notes for returns permission');
    expect(within(dialog()).getByText('Not undone')).toBeTruthy();
    expect(shownText(dialog())).not.toContain("We can't tell");
  });

  // Plants: leave the time out of the name → red; leave it out of the dialog → red.
  it('two decisions alike: the time tells the buttons apart, and the dialogs', async () => {
    show(ret([line('l1', 1, { adjustment_decisions: [decision('d1', { recorded_at: '2026-03-06T08:00:00Z' }), decision('d2')] })]));
    const name = 'Undo decision: order line 1, shipped from A-01, Already credited 2 kilograms, CN-000001, recorded 6 Mar 2026, ';
    expect(undoButtons().map((b) => b.getAttribute('aria-label'))).toEqual([`${name}22:00`, `${name}23:00`]);
    expect(shownText(await openUndo(0))).toContain('Already credited, 2 KG, recorded 6 Mar 2026, 22:00');
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Keep decision' }));
    await closed();
    expect(shownText(await openUndo(1))).toContain('Already credited, 2 KG, recorded 6 Mar 2026, 23:00');
  });

  it('a quantity is read out with its unit (the shown code is hidden from a reader)', async () => {
    show(DECIDED);
    expect(atText(await openUndo())).toContain('Already credited, 2 kilograms');
  });
});

// The first press may have landed, so "Not recorded" could be false.
describe('a permission lost after a lost answer', () => {
  const denied = () => problem(403, 'permission-denied');
  const CANT_RECORD = "We can't tell whether your decision was recorded. Press Record decision again: it won't be recorded twice. Trying again needs the Issue credit notes for returns permission, which you no longer have. Your workspace administrator can grant it.";
  const CANT_UNDO = "We can't tell whether the decision was undone. Press Undo decision again: it won't be undone twice. Trying again needs the Issue credit notes for returns permission, which you no longer have. Your workspace administrator can grant it.";

  // Plant: never say that it can't be told → red.
  it('Record decision: says neither, and the page is read once more on close', async () => {
    const calls = serve({ press: [lost, denied()], return: [json(200, OWED), json(200, DECIDED)] });
    show(OWED);
    await openRecord();
    await pickSame('2');
    await press('Record decision');
    await has("We can't tell whether your decision was recorded.");
    await press('Record decision');
    await has(CANT_RECORD);
    expect(within(dialog()).getByText('Permission needed')).toBeTruthy();
    expect(shownText(dialog())).not.toContain('Not recorded');
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Go back' }));
    await waitFor(() => expect(recordButtons()).toEqual([]));
    expect(calls.map(keyOf)).toEqual(['press', 'return', 'press', 'return']);
  });

  // Plant: don't read again on close → red.
  it('a 403 in a dialog opened again: the page is read once more on close', async () => {
    const calls = serve({ press: [lost, denied()], return: [json(200, OWED), json(200, OWED), json(200, DECIDED)] });
    show(OWED);
    for (const words of ["We can't tell whether your decision was recorded.", CANT_RECORD]) {
      await openRecord();
      await pickSame('2');
      await press('Record decision');
      await has(words);
      await userEvent.click(within(dialog()).getByRole('button', { name: 'Go back' }));
      await closed();
      await settle();
    }
    await waitFor(() => expect(recordButtons()).toEqual([]));
    expect(calls.map(keyOf)).toEqual(['press', 'return', 'return', 'press', 'return']);
  });

  // Plant: never say that it can't be told → red.
  it('Undo decision: says neither', async () => {
    serve({ press: [lost, denied()], return: [json(200, DECIDED), json(200, DECIDED)] });
    show(DECIDED);
    await openUndo();
    await press('Undo decision');
    await has("We can't tell whether the decision was undone.");
    await press('Undo decision');
    await has(CANT_UNDO);
    expect(within(dialog()).getByText('Permission needed')).toBeTruthy();
    expect(shownText(dialog())).not.toContain('Not undone');
  });

  // Plants: keep the lost press after an answer that settles it → red; say it for another decision → red.
  it('an answer in between that settles the first press, or a press on another row: Not recorded', async () => {
    const two = ret([line('l1', 1, { undecided_adjustments: [undecided('c1'), undecided('c2', { credit_note: CN2 })] })]);
    serve({ press: [lost, denied(), refused('adjustment_decision.distinct_needs_the_owner', 'Served words'), denied()], return: [json(200, two), json(200, two)] });
    show(two);
    await openRecord(0);
    await userEvent.click(choice('All different'));
    await press('Record decision');
    await has("We can't tell whether your decision was recorded.");
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Go back' }));
    await closed();
    await openRecord(1);
    await userEvent.click(choice('All different'));
    await press('Record decision');
    await has('Not recorded');
    expect(shownText(dialog())).not.toContain("We can't tell");
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Go back' }));
    await closed();
    await openRecord(0);
    await userEvent.click(choice('All different'));
    await press('Record decision');
    await has('Only an owner can record');
    await press('Record decision');
    await has('This needs the Issue credit notes for returns permission');
    expect(within(dialog()).getByText('Not recorded')).toBeTruthy();
  });
});

// Two readers share one return: Issue credit note's and the decisions'.
describe('a reading that arrives late', () => {
  const issueButton = () => screen.getByRole('button', { name: 'Issue credit note' });
  const openIssue = async () => {
    await userEvent.click(issueButton());
    return screen.findByRole('dialog', { name: /credit/i });
  };
  const pressIssue = () => userEvent.click(within(dialog()).getByRole('button', { name: 'Issue credit note' }));
  const leave = (name: string) => userEvent.click(within(dialog()).getByRole('button', { name }));
  /** Undo's answer is lost and so is its reading; its dialog is closed, which starts one more reading. */
  const loseUndo = async () => {
    await openUndo();
    await press('Undo decision');
    await has("We can't tell whether the decision was undone.");
    await leave('Keep decision');
    await closed();
  };
  /** Records the decision again, after which there is something to issue: no dialog may open by itself. */
  const decideAgain = async () => {
    await openRecord();
    await pickSame('2');
    await press('Record decision');
    await waitFor(() => expect(issueButton()).not.toHaveAttribute('aria-disabled'));
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
  };

  // Plant: don't drop the decision's reading → red.
  it('during a press of Issue credit note: the dialog stays and says what the server answered; the page is read on close', async () => {
    const reading = held();
    const answer = held();
    const calls = serve({ press: [lost], credit: [answer.reply], return: [json(500, {}), reading.reply, json(200, OWED)] });
    show(DECIDED);
    await loseUndo();
    await openIssue();
    await pressIssue();
    reading.release(json(200, OWED));
    await settle();
    expect(dialog()).toBeTruthy();
    answer.release(refused('credit_note.adjustment_decision_owed', 'Served words'));
    await has('Before it can be credited, someone needs to record whether they are.');
    await leave('Close');
    await waitFor(() => expect(recordButtons()).toHaveLength(1));
    expect(calls.map(keyOf)).toEqual(['press', 'return', 'return', 'credit', 'return']);
  });

  // A 403 asks for no reading of its own, so only the dropped one can bring it. Plant: don't read again after a drop → red.
  it('dropped by a press of Issue that is then refused for permission: the page is still read on close', async () => {
    const reading = held();
    const calls = serve({ press: [lost], credit: [problem(403, 'permission-denied')], return: [json(500, {}), reading.reply, json(200, OWED)] });
    show(DECIDED);
    await loseUndo();
    await openIssue();
    await pressIssue();
    await has('permission');
    reading.release(json(200, OWED));
    await settle();
    await leave('Go back');
    await waitFor(() => expect(recordButtons()).toHaveLength(1));
    expect(calls.map(keyOf)).toEqual(['press', 'return', 'return', 'credit', 'return']);
  });

  // Plant: leave Issue's dialog waiting to open again → red.
  it("a decision's reading while Issue is open and not pressed: the dialog closes for good", async () => {
    const reading = held();
    serve({ press: [lost, json(200, DECIDED)], return: [json(500, {}), reading.reply] });
    show(DECIDED);
    await loseUndo();
    await openIssue();
    reading.release(json(200, OWED));
    await closed();
    await decideAgain();
  });

  // Plant: the same, in Issue's own reading → red.
  it("Issue's own reading while it is open again and not pressed: the dialog closes for good", async () => {
    const reading = held();
    serve({ press: [json(200, DECIDED)], credit: [json(500, {})], return: [reading.reply] });
    show(DECIDED);
    await openIssue();
    await pressIssue();
    await has("We can't tell");
    await leave('Go back');
    await closed();
    await openIssue();
    reading.release(json(200, OWED));
    await closed();
    await decideAgain();
  });

  // Plant: don't drop Issue's reading when a decision is answered → red.
  it("Issue's reading sent before a decision was undone does not bring the decision back", async () => {
    const old = held();
    serve({ press: [json(200, OWED)], credit: [json(500, {})], return: [old.reply, json(200, OWED)] });
    show(DECIDED);
    await openIssue();
    await pressIssue();
    await has("We can't tell");
    await leave('Go back');
    await closed();
    await openUndo();
    await press('Undo decision');
    await closed();
    old.release(json(200, DECIDED));
    await settle();
    expect(undoButtons()).toEqual([]);
    expect(recordButtons()).toHaveLength(1);
  });

  // Plant: let an older reading land after a newer answer → red.
  it("a decision's reading sent before another was undone does not bring that one back", async () => {
    const old = held();
    serve({ press: [lost, json(200, OWED)], return: [json(200, FIRST), old.reply] });
    show(FIRST);
    await openRecord();
    await pickSame('2');
    await press('Record decision');
    await has("We can't tell whether your decision was recorded.");
    await leave('Go back');
    await closed();
    await openUndo();
    await press('Undo decision');
    await closed();
    old.release(json(200, FIRST));
    await settle();
    expect(undoButtons()).toEqual([]);
    expect(recordButtons()).toHaveLength(1);
  });
});
