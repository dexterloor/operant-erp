import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: nav.push, replace: nav.replace, refresh: nav.refresh }), usePathname: () => '/invoices/x/credit' }));
import { takeArrivalMessage } from '@/app/(app)/arrivalMessage';
import { CreditWithoutReturnPage, type CreditFormReads } from '@/app/(app)/invoices/[id]/credit/CreditWithoutReturnPage';
import { InvoicePage } from '@/app/(app)/invoices/[id]/InvoicePage';
import type { CreditNote, Invoice, InvoiceLine, SalesReturn, SalesReturnLine } from '@/lib/api/sales';
import { renderMoney } from '@/lib/format/money';
import type { InvoiceCreditNoteRow } from '@/lib/sales/creditNotes';
import type { PendingReturn } from '@/lib/sales/returns';
import { unlabelledCells } from '../stackedLabels';
import { atText, held, json, problem, refused, renderWired, shownText, stubFetch, type Recorded, type Reply } from './harness';

// Credit without a return: the invoice page's link, and the page with its real form, dialog and action over a stubbed fetch. A wrong
// press pays a customer twice, so every sentence is written out here, never read from the copy. Each test names its plant.

const INVOICE = 'a7b2c3d4-0000-4000-8000-000000000001';
const SHIPMENT = { id: 'e1b2c3d4-0000-4000-8000-000000000003', fulfilment_number: 'FUL-000003' };
const CN = 'c9b2c3d4-0000-4000-8000-000000000001';
const CN9 = 'c9b2c3d4-0000-4000-8000-000000000009';
const RET1 = 'b7b2c3d4-0000-4000-8000-000000000001';
const RET2 = 'b7b2c3d4-0000-4000-8000-000000000002';
/** Order line 1 was shipped in two parts, one per location; order line 2 in one. */
const PART_A = 'f1000000-0000-4000-8000-000000000001';
const PART_B = 'f1000000-0000-4000-8000-000000000002';
const OTHER = 'f1000000-0000-4000-8000-000000000003';
const PRESS = `/bff/api/invoices/${INVOICE}/credit-note-adjustments`;

const I: Invoice = {
  id: INVOICE,
  invoice_number: 'INV-000001',
  status: 'issued',
  total_amount: '110.0000',
  currency_code: 'GBP',
  issued_at: '2026-03-04T11:00:00Z',
  due_at: '2026-04-03T11:00:00Z',
  paid_at: null,
  paid_by: null,
  fulfilment: SHIPMENT,
  customer: { id: 'c0b2c3d4-0000-4000-8000-000000000009', code: 'C-001', name: 'Acme Ltd' },
  amount_credited: '0.0000',
  amount_due: '110.0000',
  credited_in_full: false,
};
const line = (shippedLine: string, n: number, over: Partial<InvoiceLine> = {}): InvoiceLine => {
  const item = { id: `i${n}`, sku: `SKU-${n}`, name: n === 1 ? 'Bolt' : 'Nut' };
  return {
    id: `inv-${shippedLine}`,
    fulfilment_line: { id: shippedLine, sales_order_line: { id: `sol-${n}`, line_number: n }, inventory_item: item, quantity: '5.000000' },
    inventory_item: item,
    quantity_billed: '4.000000',
    unit_price: '7.5000',
    amount_billed: '30.0000',
    quantity_credited: '0.000000',
    amount_credited: '0.0000',
    unit_of_measure_code: 'KG',
    ...over,
  };
};
const LINES = [line(PART_A, 1), line(PART_B, 1, { fulfilment_line: { ...line(PART_B, 1).fulfilment_line, quantity: '3.000000' }, quantity_billed: '3.000000' }), line(OTHER, 2, { unit_price: '2.0000', unit_of_measure_code: 'EA' })];
/** The lines after someone credited 2 of the first part. */
const MOVED = [{ ...LINES[0]!, quantity_credited: '2.000000' }, LINES[1]!, LINES[2]!];

const noteRow = (id: string, number: string, over: Partial<InvoiceCreditNoteRow> = {}): InvoiceCreditNoteRow => ({ id, credit_note_number: number, reason: 'short_shipped', sales_return: null, issued_at: '2026-03-10T11:00:00Z', total_amount: '15.0000', currency_code: 'GBP', ...over });
const servedNote = (id: string, number: string, over: Partial<CreditNote> = {}): CreditNote => ({ ...noteRow(id, number), invoice: { id: INVOICE, invoice_number: 'INV-000001' }, issued_by: { id: 'u', display_name: 'Uma' }, lines: [], ...over });
const retLine = (id: string, shippedLine: string, orderLine: number, over: Partial<SalesReturnLine> = {}): SalesReturnLine => ({
  id,
  fulfilment_line: { id: shippedLine, sales_order_line: { id: `sol-${orderLine}`, line_number: orderLine }, inventory_item: { id: 'i', sku: 'SKU-1', name: 'Bolt' }, storage_location: { id: 'b1', code: 'A-01' } },
  inventory_item: { id: 'i', sku: 'SKU-1', name: 'Bolt' },
  quantity: '2.000000',
  storage_location: { id: 'b1', code: 'A-01' },
  quantity_credited: '0.000000',
  unit_of_measure_code: 'KG',
  quantity_covered_by_adjustment: '0.000000',
  quantity_creditable: '2.000000',
  ...over,
});
/** Five came back, three credited and two recorded as already credited: settled, though neither figure is the whole. */
const SETTLED = { quantity: '5.000000', quantity_credited: '3.000000', quantity_covered_by_adjustment: '2.000000', quantity_creditable: '0.000000' };
/** A line that still needs a decision: a credit without a return may cover its goods. */
const UNDECIDED: Partial<SalesReturnLine> = {
  undecided_adjustments: [{ id: 'cnl-1', credit_note: { id: CN9, credit_note_number: 'CN-000009' }, reason: 'short_shipped', shipped_from: { id: 'loc-1', code: 'A-01' }, quantity_at_most: '1.000000', quantity_at_least: '0.000000' }],
};
const servedReturn = (id: string, number: string, lines: SalesReturnLine[], over: Partial<SalesReturn> = {}): SalesReturn => ({
  id,
  sales_return_number: number,
  reason: 'defective',
  returned_at: '2026-03-05T00:00:00Z',
  fulfilment: SHIPMENT,
  invoice: { id: INVOICE, invoice_number: 'INV-000001' },
  credit_target: { id: INVOICE, invoice_number: 'INV-000001' },
  deducts: false,
  credit_blocked_by_payment: false,
  adjustment_decision_owed: false,
  recorded_by: { id: 'u', display_name: 'Uma' },
  created_at: '2026-03-05T00:00:00Z',
  lines,
  ...over,
});
const pending = (id: string, number: string, over: Partial<PendingReturn> = {}): PendingReturn => ({ id, number, inError: false, decisionOwed: false, lines: [{ orderLineId: 'sol-1', shippedLineId: PART_A, demanded: true, undecided: false }], ...over });

const list = (items: unknown[], next: string | null = null) => json(200, { items, next_cursor: next, previous_cursor: null, tenant_has_rows: true });
const linesNow = (lines: InvoiceLine[] = LINES) => list(lines);
const created = (id = CN9, number = 'CN-000009') => json(201, servedNote(id, number));
const lost: Reply = () => {
  throw new TypeError('Failed to fetch');
};

type Way = 'press' | 'lines' | 'notes' | 'returns' | 'other';
const wayOf = (c: Recorded): Way => {
  const { pathname } = new URL(c.url, 'http://localhost');
  if (c.method === 'POST') return pathname === PRESS ? 'press' : 'other';
  if (pathname === `/bff/api/invoices/${INVOICE}/lines`) return 'lines';
  if (pathname === '/bff/api/credit-notes') return 'notes';
  return pathname === '/bff/api/sales-returns' ? 'returns' : 'other';
};
/** Answers each kind of request from its own queue. With nothing queued, the lines answer as they were shown and the rest answer 500. */
const serve = (routes: Partial<Record<Way, Reply[]>> = {}): Recorded[] => {
  const left: Record<Way, Reply[]> = { press: [...(routes.press ?? [])], lines: [...(routes.lines ?? [])], notes: [...(routes.notes ?? [])], returns: [...(routes.returns ?? [])], other: [] };
  const answer: Reply = (req) => {
    const way = wayOf(req);
    const next = left[way].shift() ?? (way === 'lines' ? linesNow() : json(500, { unexpected: req.url }));
    return typeof next === 'function' ? next(req) : next;
  };
  return stubFetch(Array.from({ length: 40 }, () => answer));
};
const presses = (calls: Recorded[]) => calls.filter((c) => wayOf(c) === 'press');
const bodies = (calls: Recorded[]) => presses(calls).map((c) => JSON.parse(c.body!) as Record<string, unknown>);

const FORM: CreditFormReads = { lines: LINES, shippedFrom: null, creditNotes: { kind: 'ok', items: [], nextCursor: null, previousCursor: null, tenantHasRows: false }, returns: { kind: 'ok', items: [], complete: true } };
const withReturns = (...items: PendingReturn[]): Partial<CreditFormReads> => ({ returns: { kind: 'ok', items, complete: true } });
const show = (form: Partial<CreditFormReads> | null = {}, over: Partial<Parameters<typeof CreditWithoutReturnPage>[0]> = {}) =>
  renderWired(<CreditWithoutReturnPage invoice={I} form={form === null ? null : { ...FORM, ...form }} canOpenCreditNote canOpenShipment canOpenReturn canListReturns {...over} />);

/** Each box names its order line, its part, and the goods. */
const field = (name: string) => screen.getByRole('textbox', { name: `Quantity to credit, order line ${name}: ${name.startsWith('1') ? 'SKU-1 — Bolt' : 'SKU-2 — Nut'}` });
const reason = (label: 'Not received' | 'Received damaged, kept') => userEvent.click(screen.getByRole('radio', { name: label }));
const formButton = () => screen.getByRole('button', { name: 'Credit without a return' });
const dialog = () => screen.getByRole('dialog');
const openConfirm = async () => {
  await userEvent.click(formButton());
  return screen.findByRole('dialog');
};
const pressIssue = () => userEvent.click(within(dialog()).getByRole('button', { name: 'Issue credit note' }));
/** Opens the confirm, presses it, and waits until the page has said something. */
const send = async () => {
  await openConfirm();
  await pressIssue();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
};
/** A page with a reason and 2 typed on the first part, ready to send. */
const ready = async (form: Partial<CreditFormReads> = {}, over: Partial<Parameters<typeof CreditWithoutReturnPage>[0]> = {}) => {
  const view = show(form, over);
  await reason('Not received');
  await userEvent.type(field('1, part 1 of 2'), '2');
  return view;
};
const box = (ret: string) => screen.queryByRole('checkbox', { name: `The units I'm crediting are different from the goods on ${ret}. Only an owner can confirm this.` });
const paragraphs = () => [...document.querySelectorAll('p')].map((p) => (p.textContent ?? '').trim());
/** The page's message: its heading has the focus, and its body is this text. */
const said = (heading: string, body: string) => {
  expect(document.activeElement?.textContent).toBe(heading);
  // Described by its body, so moving focus there says the reason too. Plant: drop `describeBody` → red.
  expect(document.activeElement).toHaveAccessibleDescription(body);
  expect(paragraphs()).toContain(body);
};
const rows = () => [...document.querySelectorAll('tbody tr')] as HTMLElement[];
const cells = (row: number) => [...rows()[row]!.querySelectorAll('td')].map((c) => shownText(c));

beforeEach(() => {
  takeArrivalMessage('');
  nav.push.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

describe('the link on the invoice page', () => {
  const invoicePage = (invoice: Partial<Invoice>, canCreditWithoutReturn = true) =>
    renderWired(<InvoicePage invoice={{ ...I, ...invoice }} lines={{ kind: 'ok', lines: LINES }} canOpenItem canOpenCustomer canOpenShipment canCreditWithoutReturn={canCreditWithoutReturn} />);
  const link = () => screen.queryByRole('link', { name: 'Credit without a return' });

  // 1. Plants: show it on Paid → red; show it to everyone → red.
  it('1 shows on Not due yet and Overdue only, not when credited in full, and only for who may use it', () => {
    const shown: string[] = [];
    const cases: [string, Partial<Invoice>][] = [
      ['issued', {}],
      ['overdue', { status: 'overdue' }],
      ['paid', { status: 'paid', paid_at: '2026-03-20T09:00:00Z', paid_by: { id: 'u', display_name: 'Uma' } }],
      ['void', { status: 'void' }],
      ['credited in full', { credited_in_full: true, amount_due: '0.0000', amount_credited: '110.0000' }],
    ];
    for (const [name, invoice] of cases) {
      const { unmount } = invoicePage(invoice);
      if (link() !== null) shown.push(name);
      unmount();
    }
    expect(shown).toEqual(['issued', 'overdue']);
    const { unmount } = invoicePage({}, false);
    expect(link()).toBeNull();
    unmount();
    invoicePage({});
    expect(link()).toHaveAttribute('href', `/invoices/${INVOICE}/credit`);
  });
});

describe('the page', () => {
  it('says what it is for, with the shipment as a link, and starts with no reason chosen', () => {
    show();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Credit INV-000001 without a return');
    expect(paragraphs()).toContain("Use this when the customer is owed a credit for billed goods that aren't coming back. It lowers what the customer owes on INV-000001. It moves no stock. If the goods did come back, credit their return instead. If no return is recorded yet, record one from the shipment's page.");
    expect(screen.getByRole('link', { name: "the shipment's page" })).toHaveAttribute('href', `/fulfilments/${SHIPMENT.id}`);
    expect(screen.getByRole('group', { name: 'Why are you crediting these goods?' })).toBeInTheDocument();
    expect(screen.getAllByRole('radio').map((r) => (r as HTMLInputElement).checked)).toEqual([false, false]);
    expect(screen.getByRole('radio', { name: 'Not received' })).toHaveAccessibleDescription("The customer says these units didn't arrive.");
    expect(screen.getByRole('radio', { name: 'Received damaged, kept' })).toHaveAccessibleDescription('The units arrived damaged and the customer is keeping them.');
    // On its own line, not run on from the reason's name.
    for (const r of screen.getAllByRole('radio')) expect(document.getElementById(r.getAttribute('aria-describedby')!)!.tagName).toBe('P');
    expect(screen.getByRole('link', { name: 'Go back' })).toHaveAttribute('href', `/invoices/${INVOICE}`);
  });

  // Plant: draw the form for every invoice → red.
  it.each<[string, Partial<Invoice>, string]>([
    ['paid', { status: 'paid' }, "INV-000001 has been paid, so it can't be credited."],
    ['void', { status: 'void' }, "INV-000001 was voided, so it can't be credited."],
    ['credited in full', { credited_in_full: true }, "INV-000001 has been credited in full, so there's nothing left to credit."],
    ['a later status', { status: 'later' }, "INV-000001 can't be credited here now. Open the invoice to see where it stands."],
  ])('an invoice that takes no credit says so, links back and has no form: %s', (_name, invoice, text) => {
    show(null, { invoice: { ...I, ...invoice } });
    expect(paragraphs()).toContain(text);
    expect(screen.getByRole('link', { name: 'Go to INV-000001' })).toHaveAttribute('href', `/invoices/${INVOICE}`);
    expect(document.querySelector('form')).toBeNull();
  });

  // 3. Plants: merge the rows by order line → red; leave the Shipped column out → red.
  it('3 shows what each part shipped, billed and had credited, two rows of one order line apart, each sending its own shipped line', async () => {
    const calls = serve({ lines: [linesNow(MOVED)], press: [created()] });
    show({ lines: MOVED });
    expect([...document.querySelectorAll('th')].map((h) => h.textContent)).toEqual(['Order line', 'Item', 'Unit price (GBP)', 'Shipped', 'Billed', 'Already credited', 'Quantity to credit']);
    expect(rows()).toHaveLength(3);
    expect(cells(0).slice(0, 6)).toEqual(['1, part 1 of 2', 'SKU-1 — Bolt', renderMoney('7.5000', 'GBP'), '5 KG', '4 KG', '2 KG']);
    expect(cells(1).slice(0, 6)).toEqual(['1, part 2 of 2', 'SKU-1 — Bolt', renderMoney('7.5000', 'GBP'), '3 KG', '3 KG', '0 KG']);
    expect(cells(2)[0]).toBe('2');
    expect(atText(rows()[0]!.querySelectorAll('td')[3]!)).toBe('5 kilograms');
    await reason('Not received');
    await userEvent.type(field('1, part 1 of 2'), '1');
    await userEvent.type(field('1, part 2 of 2'), '1.5');
    await openConfirm();
    await pressIssue();
    await waitFor(() => expect(nav.push).toHaveBeenCalled());
    expect(bodies(calls)[0]!.lines).toEqual([{ fulfilment_line_id: PART_A, quantity: '1' }, { fulfilment_line_id: PART_B, quantity: '1.5' }]);
  });

  // On narrow screens the rows stack and the headings are out of sight. Plants: drop a cell's label → red; give the field's cell one too,
  // which would say it twice → red.
  it('stacked, every cell says its own heading once, and a wrong quantity is explained inside its own cell', async () => {
    serve();
    show();
    const table = screen.getByRole('table');
    expect(unlabelledCells(table)).toEqual([]);
    for (const r of rows()) expect([...r.querySelectorAll('td')].map((c) => c.dataset.label)).toEqual(['Order line', 'Item', 'Unit price (GBP)', 'Shipped', 'Billed', 'Already credited', undefined]);
    await reason('Not received');
    await userEvent.type(field('2'), 'x');
    await userEvent.click(formButton());
    const cell = field('2').closest('td')!;
    expect(field('2')).toHaveAttribute('aria-invalid', 'true');
    const described = field('2').getAttribute('aria-describedby')!.split(' ');
    expect(described).toHaveLength(2);
    for (const id of described) expect(cell).toContainElement(document.getElementById(id));
  });

  const PARTS = "An order line shipped from more than one location has a row for each. If you don't know which location the units came from, use either row: the unit price is the same.";
  // Plants: number the parts anyway → red; show the code of one part only → red; leave the sentence out, or show it always → red.
  it('names each part by the location it was shipped from, in the table, its box and the dialog; numbered when any code is missing', async () => {
    serve();
    let view = show({ shippedFrom: { [PART_A]: 'A-01', [PART_B]: 'B-02' } });
    expect([0, 1, 2].map((n) => cells(n)[0])).toEqual(['1, shipped from A-01', '1, shipped from B-02', '2']);
    expect(paragraphs()).toContain(PARTS);
    await reason('Not received');
    await userEvent.type(field('1, shipped from B-02'), '1');
    expect(shownText(await openConfirm())).toContain('Order line 1, shipped from B-02: SKU-1 — Bolt, 1 KG');
    view.unmount();
    const missing: CreditFormReads['shippedFrom'][] = [null, {}, { [PART_A]: 'A-01' }];
    for (const shippedFrom of missing) {
      view = show({ shippedFrom });
      expect([0, 1, 2].map((n) => cells(n)[0])).toEqual(['1, part 1 of 2', '1, part 2 of 2', '2']);
      expect(paragraphs()).toContain(PARTS);
      view.unmount();
    }
    show({ lines: [LINES[0]!, LINES[2]!] });
    expect(cells(0)[0]).toBe('1');
    expect(paragraphs()).not.toContain(PARTS);
  });

  // 9. Plants: drop the list → red; ignore the cursor → red; list the ones with a return too → red.
  it('9 lists the earlier credits without a return above the lines, and says when they are not all there', () => {
    const items = [noteRow(CN, 'CN-000001', { reason: 'damaged_goods_kept' }), noteRow(CN9, 'CN-000009', { sales_return: { id: RET1, sales_return_number: 'RET-000001' }, reason: 'goods_returned' })];
    const notAll = "Earlier credits on this invoice can't all be shown here. Check the invoice before crediting.";
    const check = 'Check that none of these already covers the units you mean. If one does, the customer can be credited twice for the same goods.';
    const notes = (nextCursor: string | null) => ({ kind: 'ok' as const, items, nextCursor, previousCursor: null, tenantHasRows: true });
    let view = show({ creditNotes: notes(null) });
    const section = screen.getByRole('region', { name: 'Already credited without a return' });
    expect(within(section).getAllByRole('listitem').map((l) => shownText(l))).toEqual([expect.stringMatching(/^CN-000001: Received damaged, kept, 1[01] Mar 2026$/)]);
    expect(within(section).getByRole('link', { name: 'CN-000001' })).toHaveAttribute('href', `/credit-notes/${CN}`);
    // Plant: leave the warning out → red.
    expect(within(section).getByText(check)).toBeInTheDocument();
    expect(section.compareDocumentPosition(document.querySelector('table')!) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(paragraphs()).not.toContain(notAll);
    view.unmount();
    view = show({ creditNotes: notes('more') });
    expect(screen.getByRole('region', { name: 'Already credited without a return' })).toBeInTheDocument();
    expect(paragraphs()).toContain(notAll);
    view.unmount();
    view = show({ creditNotes: { kind: 'server-error' } });
    expect(paragraphs()).toContain(notAll);
    view.unmount();
    show();
    expect(screen.queryByRole('region', { name: 'Already credited without a return' })).toBeNull();
    expect(paragraphs()).not.toContain(check);
    expect(paragraphs()).not.toContain(notAll);
  });
});

describe('the returns on these lines', () => {
  // 5. Plant: match on the shipped line → red.
  it('5 a return on another part of the order line is listed with a box, and its id is sent when ticked', async () => {
    const calls = serve({ press: [created()] });
    await ready(withReturns(pending(RET1, 'RET-000001', { lines: [{ orderLineId: 'sol-1', shippedLineId: PART_B, demanded: true, undecided: false }] })));
    const section = screen.getByRole('region', { name: 'Check these returns first' });
    expect(within(section).getByText("RET-000001 brought back goods from an order line you're crediting, and they may not all be credited yet. If those are the goods you mean, credit the return instead.")).toBeInTheDocument();
    expect(within(section).getByRole('link', { name: 'Go to RET-000001' })).toHaveAttribute('href', `/sales-returns/${RET1}`);
    expect(box('RET-000001')).not.toBeChecked();
    await userEvent.click(box('RET-000001')!);
    await openConfirm();
    await pressIssue();
    await waitFor(() => expect(nav.push).toHaveBeenCalled());
    expect(bodies(calls)).toEqual([{ reason: 'short_shipped', lines: [{ fulfilment_line_id: PART_A, quantity: '2' }], acknowledged_return_ids: [RET1] }]);
  });

  // 7. Plant: require every box → red (nothing would be sent).
  it('7 one box per return; only ticked ids are sent; an unticked, settled return does not stop the credit', async () => {
    const calls = serve({ press: [created()] });
    await ready(withReturns(pending(RET1, 'RET-000001', { lines: [{ orderLineId: 'sol-1', shippedLineId: PART_A, demanded: true, undecided: false }, { orderLineId: 'sol-1', shippedLineId: PART_B, demanded: true, undecided: false }] }), pending(RET2, 'RET-000002')));
    expect(screen.getAllByRole('checkbox')).toHaveLength(2);
    expect(paragraphs().filter((p) => p === "Tick a return only if you're sure. If you're wrong, the customer can be credited twice for the same goods. A tick is your confirmation, and is recorded where one is needed. It doesn't credit the return.")).toHaveLength(1);
    await userEvent.click(box('RET-000002')!);
    await openConfirm();
    await pressIssue();
    await waitFor(() => expect(nav.push).toHaveBeenCalled());
    expect(bodies(calls)[0]!.acknowledged_return_ids).toEqual([RET2]);
  });

  // Plants: list every waiting return → red; keep a tick whose return left the list → red.
  it('lists a return only while a quantity is typed on its order line, and says so; leaving the list empties its box', async () => {
    serve();
    show(withReturns(pending(RET1, 'RET-000001')));
    await userEvent.type(field('2'), '1');
    expect(screen.queryByRole('checkbox')).toBeNull();
    await userEvent.type(field('1, part 2 of 2'), '1');
    await waitFor(() => expect(screen.getAllByRole('status')[0]!.textContent).toBe("Check these returns first: RET-000001. They're listed below the order lines."));
    await userEvent.click(box('RET-000001')!);
    expect(box('RET-000001')).toBeChecked();
    await userEvent.clear(field('1, part 2 of 2'));
    expect(screen.queryByRole('checkbox')).toBeNull();
    await userEvent.type(field('1, part 2 of 2'), '1');
    expect(box('RET-000001')).not.toBeChecked();
  });

  // 8. Plants: give it a box → red; always say the general sentence → red.
  it('8 a return recorded by mistake has its own sentence and no box, and its refusal says the same', async () => {
    const own = "RET-000001 says this shipment was recorded by mistake. Credit RET-000001 before crediting anything else on its order lines.";
    const inError = servedReturn(RET1, 'RET-000001', [retLine('r1', PART_A, 1)], { reason: 'recorded_in_error' });
    for (const rule of ['credit_note.has_no_pending_return', 'credit_note.adjustment_within_pending_returns']) {
      serve({ press: [refused(rule, 'Served words')], returns: [list([inError])] });
      const { unmount } = await ready(withReturns(pending(RET1, 'RET-000001', { inError: true })));
      expect(paragraphs()).toContain(own);
      expect(paragraphs()).not.toContain("RET-000001 brought back goods from an order line you're crediting, and they may not all be credited yet. If those are the goods you mean, credit the return instead.");
      expect(screen.queryByRole('checkbox')).toBeNull();
      expect(screen.getByRole('link', { name: 'Go to RET-000001' })).toBeInTheDocument();
      await send();
      said('Not credited', own);
      // Once under the lines, once as the refusal.
      expect(paragraphs().filter((p) => p === own)).toHaveLength(2);
      unmount();
      vi.unstubAllGlobals();
    }
  });

  it('a return that needs a decision says to decide first (plant: never say it → red)', async () => {
    serve();
    await ready(withReturns(pending(RET1, 'RET-000001', { decisionOwed: true }), pending(RET2, 'RET-000002')));
    expect(paragraphs().filter((p) => p === 'Before RET-000001 can be credited, someone needs to record whether its goods are units already credited without a return.')).toHaveLength(1);
  });

  // Plant: say it only after a failed read → red (no permission, second page).
  it.each<[string, Partial<CreditFormReads>, boolean]>([
    ['no permission', { returns: null }, false],
    ['a failed read', { returns: { kind: 'server-error' } }, true],
    ['a second page', { returns: { kind: 'ok', items: [], complete: false } }, true],
  ])('%s: the page says that the returns are not all shown', (_name, form, canListReturns) => {
    show(form, { canListReturns });
    expect(paragraphs()).toContain("Returns from this shipment can't all be shown here. If one that isn't shown is still waiting to be credited on these order lines, this credit will be refused.");
  });
});

describe('the form and its confirm', () => {
  // Plants: open the confirm without a reason → red; without a quantity → red; with a bad one → red.
  it('checks the reason, then that something is typed, then each quantity’s shape, and moves focus to what is wrong', async () => {
    const calls = serve();
    show();
    await userEvent.click(formButton());
    expect(paragraphs()).not.toContain('Enter a quantity on at least one line.');
    expect(screen.getByText("Choose why you're crediting these goods.")).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Not received' })).toHaveFocus();
    await reason('Not received');
    await userEvent.click(formButton());
    said('Not credited', 'Enter a quantity on at least one line.');
    const bad = 'Enter a number greater than 0, like 2 or 2.5. Use a point for decimals and no commas, with at most 13 digits before the point and 6 after it.';
    for (const typed of ['0', '0.000', '1,5', '-1', 'two', '1.1234567']) {
      await userEvent.clear(field('2'));
      await userEvent.type(field('2'), typed);
      await userEvent.click(formButton());
      expect(field('2'), typed).toHaveFocus();
      expect(field('2'), typed).toHaveAccessibleDescription(expect.stringContaining(bad));
    }
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls).toEqual([]);
  });

  // 13. Plant: send from the form → red.
  it('13 nothing is sent until the dialog’s button; the dialog repeats the customer, reason, every line with its unit price, and each ticked return', async () => {
    const calls = serve({ press: [created()] });
    await ready(withReturns(pending(RET1, 'RET-000001'), pending(RET2, 'RET-000002')));
    await userEvent.type(field('2'), '01.50');
    await userEvent.click(box('RET-000002')!);
    const d = await openConfirm();
    expect(calls).toEqual([]);
    expect(d).toHaveAccessibleName('Credit INV-000001 without a return?');
    expect(within(d).getByRole('button', { name: 'Go back' })).toHaveFocus();
    const text = [...d.querySelectorAll('p, li')].map((p) => shownText(p));
    expect(text).toEqual([
      'Customer: C-001 — Acme Ltd',
      'Reason: Not received',
      `Order line 1, part 1 of 2: SKU-1 — Bolt, 2 KG, unit price ${renderMoney('7.5000', 'GBP')}`,
      `Order line 2: SKU-2 — Nut, 1.5 EA, unit price ${renderMoney('2.0000', 'GBP')}`,
      "You're confirming that these are different goods from those on RET-000002.",
      "If that's wrong, the customer can be credited twice for the same goods.",
      "The amount is worked out when it's issued and shows on the credit note. Once issued, a credit note can't be changed, deleted or undone.",
      "Once a credit note is issued, INV-000001 can't be voided.",
      "The app doesn't tell the customer: let them know yourself.",
    ]);
    await userEvent.click(within(d).getByRole('button', { name: 'Go back' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(calls).toEqual([]);
    expect(field('2')).toHaveValue('01.50');
    await openConfirm();
    await pressIssue();
    await waitFor(() => expect(presses(calls)).toHaveLength(1));
  });

  // 14. Plant: multiply the price by the quantity on the form or in the dialog → red.
  it('14 no total on the form or in the dialog: the only amounts are the unit prices', async () => {
    serve();
    await ready();
    // With nothing ticked, the dialog doesn't warn about a wrong tick. Plant: always say it → red.
    const amounts = (el: Element) => [...new Set((shownText(el).match(/\d+\.\d+/g) ?? []).sort())];
    expect(amounts(document.body)).toEqual(['2.00', '7.50']);
    const d = await openConfirm();
    expect(amounts(d)).toEqual(['7.50']);
    expect(shownText(d)).not.toContain('credited twice');
  });

  // 2 and 16. Plants: send 0 for an empty line → red; swap the two reasons' values → red.
  it.each([
    ['Not received', 'short_shipped'],
    ['Received damaged, kept', 'damaged_goods_kept'],
  ] as const)('2, 16 “%s” sends %s, with the filled lines only', async (label, value) => {
    const calls = serve({ press: [created()] });
    show();
    await reason(label);
    await userEvent.type(field('1, part 1 of 2'), '   ');
    await userEvent.type(field('2'), ' 3 ');
    await openConfirm();
    await pressIssue();
    await waitFor(() => expect(presses(calls)).toHaveLength(1));
    expect(bodies(calls)).toEqual([{ reason: value, lines: [{ fulfilment_line_id: OTHER, quantity: '3' }] }]);
  });

  it('after the 201: the new credit note, with its message; the dialog stays busy, so no second press lands (plant: free it → red)', async () => {
    const calls = serve({ press: [created()] });
    await ready();
    await openConfirm();
    await pressIssue();
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith(`/credit-notes/${CN9}`));
    expect(takeArrivalMessage(`/credit-notes/${CN9}`)).toBe('CN-000009 was issued. It lowers what INV-000001 bills.');
    expect(within(dialog()).queryByRole('button', { name: 'Go back' })).toBeNull();
    await userEvent.click(within(dialog()).getByRole('button'));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(presses(calls)).toHaveLength(1);
  });

  it('an answer that arrives after the person left moves nobody (plant: push anyway → red)', async () => {
    const press = held();
    const calls = serve({ press: [press.reply] });
    const { unmount } = await ready();
    await openConfirm();
    await pressIssue();
    await waitFor(() => expect(presses(calls)).toHaveLength(1));
    unmount();
    await act(async () => {
      press.release(created());
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(nav.push).not.toHaveBeenCalled();
  });
});

const MEANWHILE = "INV-000001 was credited after these figures were loaded, so nothing was issued just now. The figures below are up to date. If that credit covers the units you mean, stop here: the customer can be credited twice. If it doesn't, press Credit without a return again.";
const MEANWHILE_LOST = "INV-000001 was credited after these figures were loaded, so nothing was issued just now. It may be from your own earlier press. The figures below are up to date. If that credit covers the units you mean, stop here: the customer can be credited twice. If it doesn't, press Credit without a return again.";
const CANT_TELL = "We can't tell whether INV-000001 was credited. Stay on this page and press Credit without a return again without changing anything: it won't be credited twice.";

describe('the check before every press', () => {
  // 10. Plants: remove the check → red; clear the entries → red; don't show the new figures → red.
  it('10 a credited figure moved: nothing is sent, the figures and the list update, the entries stay, and the message takes the focus', async () => {
    const calls = serve({ lines: [linesNow(MOVED), linesNow(MOVED)], notes: [list([servedNote(CN, 'CN-000001')])], returns: [list([servedReturn(RET1, 'RET-000001', [retLine('r1', PART_A, 1)])])], press: [created()] });
    await ready();
    expect(cells(0)[5]).toBe('0 KG');
    await send();
    said('Not credited', MEANWHILE);
    expect(presses(calls)).toEqual([]);
    expect(cells(0)[5]).toBe('2 KG');
    expect(field('1, part 1 of 2')).toHaveValue('2');
    expect(screen.getByRole('radio', { name: 'Not received' })).toBeChecked();
    expect(screen.getByRole('link', { name: 'CN-000001' })).toBeInTheDocument();
    expect(box('RET-000001')).toBeInTheDocument();
    // The new figures are the ones the next press compares with.
    await openConfirm();
    await pressIssue();
    await waitFor(() => expect(presses(calls)).toHaveLength(1));
  });

  // 11. Plant: send anyway → red.
  it.each<[string, Reply]>([
    ['a server error', problem(500, 'internal')],
    ['no connection', lost],
    ['a malformed list', json(200, { items: [{}] })],
  ])('11 the check fails (%s): nothing is sent', async (_name, reply) => {
    const calls = serve({ lines: [reply] });
    await ready();
    await send();
    said('Not credited', "We couldn't check INV-000001 for newer credits, so nothing was issued just now. Try again.");
    expect(presses(calls)).toEqual([]);
    expect(field('1, part 1 of 2')).toHaveValue('2');
  });

  // The earlier press may have been issued. Plant: say it as when none was lost → red ("nothing was issued" may be false).
  it.each<[string, Reply, string]>([
    ['no connection', lost, "We couldn't reach the server."],
    ['a server error', problem(500, 'internal'), 'Something went wrong on our side.'],
  ])('11b the check fails after a lost answer (%s): it still can’t tell, and the next press keeps the key', async (_name, reply, heading) => {
    const calls = serve({ lines: [linesNow(), reply, linesNow()], press: [lost, created()], notes: [list([])] });
    await ready();
    await send();
    await send();
    expect(presses(calls)).toHaveLength(1);
    said(heading, CANT_TELL);
    expect(document.body.textContent).not.toContain('nothing was issued');
    await openConfirm();
    await pressIssue();
    await waitFor(() => expect(presses(calls)).toHaveLength(2));
    expect(presses(calls)[1]!.headers.get('idempotency-key')).toBe(presses(calls)[0]!.headers.get('idempotency-key'));
  });

  // 12. Plants: skip the check after a lost answer → red; take a new key when the check stops a press → red; show the new figures as
  // soon as the answer is lost → red; leave out “your own earlier press” → red.
  it('12 after a lost answer that did land: the first retry sends nothing, updates the figures and says the credit may be this person’s own; the next sends the same key and body and opens the credit note', async () => {
    const calls = serve({ lines: [linesNow(), linesNow(MOVED), linesNow(MOVED)], press: [lost, created()], notes: [list([]), list([servedNote(CN9, 'CN-000009')])], returns: [list([])] });
    await ready();
    await send();
    said("We couldn't reach the server.", CANT_TELL);
    await send();
    expect(presses(calls)).toHaveLength(1);
    said('Not credited', MEANWHILE_LOST);
    expect(cells(0)[5]).toBe('2 KG');
    await openConfirm();
    await pressIssue();
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith(`/credit-notes/${CN9}`));
    expect(presses(calls)).toHaveLength(2);
    const [first, second] = presses(calls);
    expect(first!.headers.get('idempotency-key')).toBeTruthy();
    expect(second!.headers.get('idempotency-key')).toBe(first!.headers.get('idempotency-key'));
    expect(second!.body).toBe(first!.body);
  });
});

describe('refusals and lost answers', () => {
  const NOT_LOADED = "A return from this shipment is still waiting to be credited on one of these lines, but it couldn't be shown here. Try again. If that doesn't help, check the returns on the shipment's page.";
  const NOT_SHOWN = "A return from this shipment is still waiting to be credited on one of these lines, but you can't view sales returns. Ask someone who can to check it.";
  const room = (ret: string) => `On one of these lines, part of what was billed is kept for goods that came back and aren't credited yet. Check ${ret}. If those are the goods you mean, credit the return instead. If not, credit less on that line, or leave it empty.`;
  const tick = (ret: string) => `Check the returns listed below. Goods on ${ret} may still be waiting to be credited. If they're the goods you mean, credit the return instead. If they're different goods, tick its box. Only an owner can confirm that.`;
  const BILLED = "On one of these lines, that's more than was billed, counting what has already been credited. Credit less on that line, or leave it empty.";
  const ROWS = ' An order line with more than one row was shipped from more than one location. Each row has its own limit, so another row of that order line may still have units to credit.';
  const waiting = (over: Partial<SalesReturn> = {}, shippedLine = PART_A) => servedReturn(RET1, 'RET-000001', [retLine('r1', shippedLine, 1)], over);

  // 15. Plants: one text for all → red; look at the whole order line → red (the other part's return doesn't take this one's room).
  it.each<[string, Reply, string]>([
    ['one needs a decision', list([waiting(), servedReturn(RET2, 'RET-000002', [retLine('r2', PART_A, 1, UNDECIDED)], { adjustment_decision_owed: true })]), "Some goods on RET-000002 may be units already credited without a return. Someone needs to record whether they are, on that return's page. That may leave more to credit here."],
    ['one was recorded by mistake', list([waiting(), servedReturn(RET2, 'RET-000002', [retLine('r2', PART_A, 1)], { reason: 'recorded_in_error' })]), "RET-000002 says this shipment was recorded by mistake. Credit RET-000002 before crediting anything else on its order lines."],
    ['an ordinary one', list([waiting()]), `${room('RET-000001')}${ROWS}`],
    ['one on the other part only', list([waiting({}, PART_B)]), NOT_LOADED],
    ['none', list([]), NOT_LOADED],
    ['the read fails', problem(500, 'internal'), NOT_LOADED],
  ])('15 a waiting return takes the room: %s', async (_name, returns, text) => {
    serve({ press: [refused('credit_note.adjustment_within_pending_returns', 'Served words')], returns: [returns] });
    await ready();
    await send();
    said('Not credited', text);
    expect(document.body.textContent).not.toContain('Served words');
  });

  // Plants: name a ticked return → red; keep the old list → red (there would be nothing to tick).
  it('a waiting return that isn’t ticked is named and appears in the list; nothing to tick says it can’t be shown', async () => {
    serve({ press: [refused('credit_note.has_no_pending_return', 'Served words'), refused('credit_note.has_no_pending_return', 'Served words')], returns: [list([servedReturn(RET2, 'RET-000002', [retLine('r2', PART_B, 1)]), waiting()]), list([waiting()])] });
    await ready(withReturns(pending(RET2, 'RET-000002')));
    await userEvent.click(box('RET-000002')!);
    await send();
    said('Not credited', tick('RET-000001'));
    expect(box('RET-000002')).toBeChecked();
    await userEvent.click(box('RET-000001')!);
    await send();
    said('Not credited', NOT_LOADED);
  });

  // Plant: swap any two texts → red.
  it.each<[string, string]>([
    ['invoice.is_not_payment_reversed', 'A payment on INV-000001 was reversed, so only an owner can credit it without a return. Ask an owner to open this invoice.'],
    ['credit_note.quantity_within_billed', `${BILLED}${ROWS}`],
    ['credit_note.line_is_creditable', "One of these lines was sold at no charge, so there's nothing to credit on it. Leave its quantity empty."],
    ['credit_note.amount_is_positive', "At these prices the quantities come to no money, so there's nothing to credit. Check the quantities, or go back."],
    ['adjustment_decision.distinct_needs_the_owner', "Only an owner can confirm that returned goods are different from the units being credited. Ask an owner to issue this credit. If they're the same goods, credit the return instead."],
    ['credit_note.error_return_cannot_be_acknowledged', "INV-000001 changed since this page was loaded, so this wasn't done. Reload the page"],
    ['credit_note.number_series_is_exhausted', 'Served words'],
    ['credit_note.credit_note_number_is_unique_per_workspace', 'Served words'],
    ['transaction.contention', 'Served words'],
    ['credit_note.a_later_rule', "This change wasn't made. Reload the page to see where things stand, then try again."],
  ])('%s closes the dialog and says its own sentence; the entries stay', async (rule, text) => {
    serve({ press: [refused(rule, 'Served words')] });
    await ready();
    await send();
    said('Not credited', text);
    expect(field('1, part 1 of 2')).toHaveValue('2');
    expect(formButton()).toBeInTheDocument();
  });

  // Plant: add the rows sentence whatever the line → red.
  it('more than was billed, with the same figures: the rows sentence is left out when the line has one row', async () => {
    serve({ press: [refused('credit_note.quantity_within_billed', 'x')] });
    show();
    await reason('Not received');
    await userEvent.type(field('2'), '9');
    await send();
    said('Not credited', BILLED);
  });

  // Plants: keep to the refusal's own text → red; don't read the credit notes again → red.
  it('more than was billed because someone credited meanwhile: it says so, and the figures, credit notes and returns are the new ones', async () => {
    const calls = serve({ press: [refused('credit_note.quantity_within_billed', 'x')], lines: [linesNow(), linesNow(MOVED)], notes: [list([servedNote(CN, 'CN-000001')])], returns: [list([waiting()])] });
    await ready();
    await send();
    said('Not credited', `${BILLED}${ROWS} INV-000001 was credited after these figures were loaded. The figures below are up to date. If that credit covers the units you mean, stop here: the customer can be credited twice.`);
    expect(presses(calls)).toHaveLength(1);
    expect(cells(0)[5]).toBe('2 KG');
    expect(screen.getByRole('link', { name: 'CN-000001' })).toBeInTheDocument();
    expect(box('RET-000001')).toBeInTheDocument();
  });

  // Plant: keep the credit notes known at the first press → red (someone else's would pass for this one's).
  it('refused, then stopped by someone’s credit, then a lost answer: that credit isn’t named as this press’s', async () => {
    const theirs = list([servedNote(CN, 'CN-000001')]);
    serve({ press: [refused('credit_note.line_is_creditable', 'x'), lost], lines: [linesNow(), linesNow(MOVED), linesNow(MOVED)], notes: [theirs, list([servedNote(CN, 'CN-000001')])], returns: [list([])] });
    await ready();
    await send();
    await send();
    said('Not credited', MEANWHILE);
    await send();
    said("We couldn't reach the server.", CANT_TELL);
  });

  // Plant: take the list as it stands before each press → red (this press's own credit note would count as an old one).
  it('two lost answers in a row: the credit note that came after the first press is still named', async () => {
    const calls = serve({ press: [lost, lost], lines: [linesNow(), linesNow(MOVED), linesNow(MOVED)], notes: [list([]), list([servedNote(CN9, 'CN-000009')]), list([servedNote(CN9, 'CN-000009')])], returns: [list([])] });
    await ready();
    await send();
    await send();
    said('Not credited', MEANWHILE_LOST);
    await send();
    expect(presses(calls)).toHaveLength(2);
    said("We couldn't reach the server.", "CN-000009 now shows for INV-000001. Check it: if it credits what you entered, there's nothing more to do. If it doesn't, press Credit without a return again without changing anything.");
  });

  // Plants: choose from every listed return → red; say the sentence for a return recorded by mistake while nothing on it is owed → red.
  it('a settled return is never named while another is owed a credit, and one recorded by mistake no longer says to credit it first', async () => {
    const mistake = servedReturn(RET1, 'RET-000001', [retLine('r1', PART_A, 1, SETTLED)], { reason: 'recorded_in_error' });
    const owed = servedReturn(RET2, 'RET-000002', [retLine('r2', PART_A, 1)]);
    const shown = withReturns(pending(RET1, 'RET-000001', { inError: true, lines: [{ orderLineId: 'sol-1', shippedLineId: PART_A, demanded: false, undecided: false }] }), pending(RET2, 'RET-000002'));
    for (const [rule, text] of [['credit_note.has_no_pending_return', tick('RET-000002')], ['credit_note.adjustment_within_pending_returns', `${room('RET-000002')}${ROWS}`]] as const) {
      serve({ press: [refused(rule, 'x')], returns: [list([mistake, owed])] });
      const { unmount } = await ready(shown);
      await send();
      said('Not credited', text);
      expect(document.body.textContent).not.toContain('was recorded by mistake');
      expect(box('RET-000001')).toBeNull();
      expect(screen.getByRole('link', { name: 'Go to RET-000001' })).toBeInTheDocument();
      unmount();
      vi.unstubAllGlobals();
    }
  });

  // Plant: look for a decision among the settled ones too → red. The first return is settled on the part being credited, and owes its
  // decision on the other part, so deciding it frees nothing here.
  it('a return whose decision is about another part is not named while another takes the room', async () => {
    const elsewhere = servedReturn(RET1, 'RET-000001', [retLine('r1', PART_A, 1, SETTLED), retLine('r2', PART_B, 1, UNDECIDED)], { adjustment_decision_owed: true });
    serve({ press: [refused('credit_note.adjustment_within_pending_returns', 'x')], returns: [list([elsewhere, servedReturn(RET2, 'RET-000002', [retLine('r3', PART_A, 1)])])] });
    await ready();
    await send();
    said('Not credited', `${room('RET-000002')}${ROWS}`);
  });

  // Plants: go by the whole return's flag → red; look for the mistake first → red in the second case.
  it.each([
    ['on another part is passed over for one recorded by mistake', PART_B, 'RET-000002 says this shipment was recorded by mistake. Credit RET-000002 before crediting anything else on its order lines.'],
    ["on this part comes before one recorded by mistake", PART_A, "Some goods on RET-000001 may be units already credited without a return. Someone needs to record whether they are, on that return's page. That may leave more to credit here."],
  ])('a return owed a credit here, whose decision is %s', async (_name, undecidedPart, text) => {
    const both = servedReturn(RET1, 'RET-000001', [retLine('r1', PART_A, 1, undecidedPart === PART_A ? UNDECIDED : {}), retLine('r2', PART_B, 1, undecidedPart === PART_B ? UNDECIDED : {})], { adjustment_decision_owed: true });
    const mistake = servedReturn(RET2, 'RET-000002', [retLine('r3', PART_A, 1)], { reason: 'recorded_in_error' });
    serve({ press: [refused('credit_note.adjustment_within_pending_returns', 'x')], returns: [list([both, mistake])] });
    await ready();
    await send();
    said('Not credited', text);
  });

  // Plant: fall back to the settled ones → red.
  it.each(['credit_note.adjustment_within_pending_returns', 'credit_note.has_no_pending_return'])('when only a settled return is listed, it is not named: the one the server means could not be shown (%s)', async (rule) => {
    const settled = servedReturn(RET1, 'RET-000001', [retLine('r1', PART_A, 1, SETTLED), ...(rule === 'credit_note.has_no_pending_return' ? [] : [retLine('r2', PART_B, 1, UNDECIDED)])]);
    serve({ press: [refused(rule, 'x')], returns: [list([settled])] });
    await ready();
    await send();
    said('Not credited', NOT_LOADED);
  });

  // Plant: the same sentence for everyone → red.
  it.each(['credit_note.has_no_pending_return', 'credit_note.adjustment_within_pending_returns'])('%s, for who can’t list returns: ask someone who can, and nothing is read', async (rule) => {
    const calls = serve({ press: [refused(rule, 'x')] });
    await ready({ returns: null }, { canListReturns: false, canOpenReturn: false });
    await send();
    said('Not credited', NOT_SHOWN);
    expect(calls.filter((c) => wayOf(c) === 'returns')).toEqual([]);
  });

  // Plant: keep the form → red.
  it.each<[string, string]>([
    ['invoice.is_not_paid', "INV-000001 has been paid, so it can't be credited. Go to INV-000001"],
    ['invoice.is_not_void', "INV-000001 was voided, so it can't be credited. Go to INV-000001"],
  ])('%s closes the form and links to the invoice', async (rule, text) => {
    serve({ press: [refused(rule, 'Served words')] });
    await ready();
    await send();
    said('Not credited', text);
    expect(document.querySelector('form')).toBeNull();
    expect(screen.getByRole('link', { name: 'Go to INV-000001' })).toHaveAttribute('href', `/invoices/${INVOICE}`);
  });

  it('a refused quantity shows under its own field, by its place in what was sent (plant: use its place in the table → red)', async () => {
    serve({ press: [problem(422, 'validation-failed', { errors: [{ pointer: '/lines/0/quantity', code: 'not_a_positive_decimal', message: 'x' }] })] });
    show();
    await reason('Not received');
    await userEvent.type(field('2'), '1');
    await send();
    expect(field('2')).toHaveFocus();
    expect(field('2')).toHaveAttribute('aria-invalid', 'true');
    expect(field('1, part 1 of 2')).not.toHaveAttribute('aria-invalid');
  });

  it.each<[string, Response]>([
    ['a 404', problem(404, 'not-found')],
    ['a 422 on a shipped line', problem(422, 'validation-failed', { errors: [{ pointer: '/lines/0/fulfilment_line_id', code: 'unknown_reference', message: 'x' }] })],
    ['a 422 on a ticked return', problem(422, 'validation-failed', { errors: [{ pointer: '/acknowledged_return_ids/0', code: 'unknown_reference', message: 'x' }] })],
  ])('%s means the invoice changed, with a link that loads the page again', async (_name, answer) => {
    serve({ press: [answer] });
    await ready();
    await send();
    said('Not credited', "INV-000001 changed since this page was loaded, so this wasn't done. Reload the page");
    expect(screen.getByRole('link', { name: 'Reload the page' })).toHaveAttribute('href', `/invoices/${INVOICE}/credit`);
  });

  // 17. Plants: name the newest one → red; name one that was already there → red.
  it('17 a lost answer names only a new credit note without a return', async () => {
    const old = servedNote(CN, 'CN-000001');
    const forReturn = servedNote('c9b2c3d4-0000-4000-8000-000000000010', 'CN-000010', { sales_return: { id: RET1, sales_return_number: 'RET-000001' }, reason: 'goods_returned' });
    const creditNotes = { kind: 'ok' as const, items: [noteRow(CN, 'CN-000001')], nextCursor: null, previousCursor: null, tenantHasRows: true };
    serve({ press: [lost], notes: [list([forReturn, servedNote(CN9, 'CN-000009'), old])] });
    let view = await ready({ creditNotes });
    await send();
    said("We couldn't reach the server.", "CN-000009 now shows for INV-000001. Check it: if it credits what you entered, there's nothing more to do. If it doesn't, press Credit without a return again without changing anything.");
    expect(screen.getAllByRole('link', { name: 'CN-000009' })[0]).toHaveAttribute('href', `/credit-notes/${CN9}`);
    view.unmount();
    vi.unstubAllGlobals();
    // Only a return's credit is new, or the list can't be read: nothing is named.
    for (const notes of [list([forReturn, old]), problem(500, 'internal')]) {
      serve({ press: [problem(502, 'upstream')], notes: [notes] });
      view = await ready({ creditNotes });
      await send();
      said('Something went wrong on our side.', CANT_TELL);
      view.unmount();
      vi.unstubAllGlobals();
    }
    // What was there before was never read, so nothing can be called new.
    serve({ press: [lost], notes: [list([servedNote(CN9, 'CN-000009')])] });
    await ready({ creditNotes: { kind: 'server-error' } });
    await send();
    said("We couldn't reach the server.", CANT_TELL);
  });

  // Plants: keep the key after the conflict → red; don't show the list as it now reads → red.
  it('an earlier press with other entries was issued: the list on the page shows it, and the next press takes a new key', async () => {
    const calls = serve({
      press: [lost, problem(409, 'idempotency-key-conflict'), lost],
      lines: [linesNow(), linesNow(MOVED), linesNow(MOVED), linesNow(MOVED)],
      notes: [list([]), list([]), list([servedNote(CN9, 'CN-000009')]), list([servedNote(CN9, 'CN-000009')])],
      returns: [list([])],
    });
    await ready();
    await send();
    await userEvent.type(field('2'), '1');
    await send();
    said('Not credited', MEANWHILE_LOST);
    await send();
    said('Not credited', "Your earlier attempt was issued, so this one wasn't. Check the earlier credits on this page before crediting anything else.");
    expect(within(screen.getByRole('region', { name: 'Already credited without a return' })).getByRole('link', { name: 'CN-000009' })).toHaveAttribute('href', `/credit-notes/${CN9}`);
    await send();
    const keys = presses(calls).map((c) => c.headers.get('idempotency-key'));
    expect(keys).toHaveLength(3);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  // The server looks for the key's credit note before its rules, so a rule's refusal shows that the lost press wasn't issued.
  // Plant: never clear it → red.
  it('after a lost answer, a refusal by a rule settles that nothing was issued: a check that then fails says so', async () => {
    const calls = serve({ press: [lost, refused('credit_note.line_is_creditable', 'x')], lines: [linesNow(), linesNow(), problem(500, 'internal')], notes: [list([])] });
    await ready();
    await send();
    said("We couldn't reach the server.", CANT_TELL);
    await send();
    await send();
    expect(presses(calls)).toHaveLength(2);
    said('Not credited', "We couldn't check INV-000001 for newer credits, so nothing was issued just now. Try again.");
  });

  // These can come before the server looks for the key's credit note. Plant: clear it after every answer → red.
  it.each<[string, Response]>([
    ['contention', refused('transaction.contention', 'Served words')],
    ['a 403', problem(403, 'permission-denied')],
    ['a 404', problem(404, 'not-found')],
    ['a refused quantity', problem(422, 'validation-failed', { errors: [{ pointer: '/lines/0/quantity', code: 'not_a_positive_decimal', message: 'x' }] })],
  ])('after a lost answer, %s settles nothing: a check that then fails still can’t tell', async (_name, answer) => {
    const calls = serve({ press: [lost, answer], lines: [linesNow(), linesNow(), problem(500, 'internal')], notes: [list([])] });
    await ready();
    await send();
    await send();
    await send();
    expect(presses(calls)).toHaveLength(2);
    said('Something went wrong on our side.', CANT_TELL);
  });

  it('a lost permission names it; after a lost answer it says that the first press may have landed', async () => {
    serve({ press: [problem(403, 'permission-denied')] });
    const { unmount } = await ready();
    await send();
    expect(document.activeElement?.textContent).toBe('Not credited');
    expect(paragraphs().some((p) => p.startsWith('This needs the ') && p.endsWith(' permission, which you no longer have. Your workspace administrator can grant it.'))).toBe(true);
    unmount();
    vi.unstubAllGlobals();
    serve({ press: [lost, problem(403, 'permission-denied')], notes: [list([])] });
    await ready();
    await send();
    await send();
    expect(document.activeElement?.textContent).toBe('Permission needed');
    expect(paragraphs().some((p) => p.startsWith("We can't tell whether INV-000001 was credited."))).toBe(true);
  });
});
