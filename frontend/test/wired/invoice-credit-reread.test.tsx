import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }), usePathname: () => '/invoices/x' }));
import { InvoicePage } from '@/app/(app)/invoices/[id]/InvoicePage';
import { COULD_NOT_REACH, WENT_WRONG } from '@/copy/headings';
import type { CreditNote, Invoice, InvoiceLine } from '@/lib/api/sales';
import { renderMoney } from '@/lib/format/money';
import { toInvoiceCreditNoteRow, type InvoiceCreditNotesLoad } from '@/lib/sales/creditNotes';
import type { InvoiceLinesLoad } from '@/lib/sales/invoices';
import { held, json, page, refused, renderWired, shownText, stubFetch, type Recorded, type Reply } from './harness';

// FE-R30 (invoice-line-unit-design.md Revision 2 COMMIT A, tests A-1…A-15; invoice-stale-credits-ux.md): a credit note issued by
// someone else while the invoice page is open. The page reads the invoice again after a refusal or a payment; when the credited
// total has changed, no credited figure read before may show, and the lines and the credit notes are read again. The main route
// is Void invoice refused by `invoice.is_not_credited`, then Close. The two reads start together, so replies are queued by path.
// Each test names the mutation that must turn it red.

afterEach(() => {
  vi.unstubAllGlobals();
});

const ID = 'a7b2c3d4-0000-4000-8000-000000000001';
const ITEM = 'c1b2c3d4-0000-4000-8000-000000000001';
const inv = (credited: string, over: Partial<Invoice> = {}): Invoice => ({
  id: ID,
  invoice_number: 'INV-000001',
  status: 'issued',
  total_amount: '1234.5000',
  currency_code: 'GBP',
  issued_at: '2026-03-04T11:00:00Z',
  due_at: '2026-04-03T11:00:00Z',
  paid_at: null,
  paid_by: null,
  fulfilment: { id: 'e1b2c3d4-0000-4000-8000-000000000003', fulfilment_number: 'FUL-000003' },
  customer: { id: 'c0b2c3d4-0000-4000-8000-000000000009', code: 'C-001', name: 'Acme Ltd' },
  amount_credited: credited,
  amount_due: '1034.5000',
  credited_in_full: false,
  ...over,
});
const paid = (credited: string) => inv(credited, { status: 'paid', paid_at: '2026-03-20T09:00:00Z', paid_by: { id: 'u', display_name: 'Fiona Finance' }, amount_due: '0.0000' });
const line = (quantity: string, amount: string): InvoiceLine => ({
  id: 'a1b2c3d4-0000-4000-8000-000000000001',
  fulfilment_line: { id: 'f1', sales_order_line: { id: 's1', line_number: 1 }, inventory_item: { id: ITEM, sku: 'SKU-1', name: 'Widget' }, quantity: '9.000000' },
  inventory_item: { id: ITEM, sku: 'SKU-1', name: 'Widget' },
  quantity_billed: '9.000000',
  unit_price: '100.0000',
  amount_billed: '900.0000',
  quantity_credited: quantity,
  amount_credited: amount,
  unit_of_measure_code: 'EA',
});
const NONE = line('0.000000', '0.0000');
const TWO = line('2.000000', '200.0000');
const THREE = line('3.000000', '300.0000');
const note = (n: number): CreditNote => ({
  id: `c9b2c3d4-0000-4000-8000-00000000000${n}`,
  credit_note_number: `CN-00000${n}`,
  reason: 'goods_returned',
  invoice: { id: ID, invoice_number: 'INV-000001' },
  sales_return: null,
  currency_code: 'GBP',
  total_amount: '200.0000',
  issued_at: '2026-03-06T09:00:00Z',
  issued_by: { id: 'u1', display_name: 'Fiona' },
  lines: [],
});
const loaded = (l: InvoiceLine): InvoiceLinesLoad => ({ kind: 'ok', lines: [l] });
const listing = (...notes: CreditNote[]): InvoiceCreditNotesLoad => ({ kind: 'ok', items: notes.map(toInvoiceCreditNoteRow), nextCursor: null, previousCursor: null, tenantHasRows: true });
const linesReply = (l: InvoiceLine) => json(200, page([l]));
const notesReply = (...notes: CreditNote[]) => json(200, page(notes, { tenant_has_rows: true }));
const refusal = () => refused('invoice.is_not_credited', 'x');

type Key = 'void' | 'pay' | 'invoice' | 'lines' | 'notes' | 'item' | 'other';
const keyOf = (r: Recorded): Key => {
  const path = new URL(r.url, 'http://localhost').pathname;
  if (path === `/bff/api/invoices/${ID}/void`) return 'void';
  if (path === `/bff/api/invoices/${ID}/payment`) return 'pay';
  if (path === `/bff/api/invoices/${ID}`) return 'invoice';
  if (path === `/bff/api/invoices/${ID}/lines`) return 'lines';
  if (path === '/bff/api/credit-notes') return 'notes';
  return path === `/bff/api/items/${ITEM}` ? 'item' : 'other';
};
/** Answers each path from its own queue, in order; a request with nothing queued answers 500 and is recorded. */
function serve(routes: Partial<Record<Key, Reply[]>>): Recorded[] {
  const left = new Map<string, Reply[]>(Object.entries(routes).map(([k, replies]) => [k, [...(replies ?? [])]] as const));
  const answer: Reply = (req) => {
    const key = keyOf(req);
    const next = left.get(key)?.shift() ?? json(500, { unexpected: req.url });
    return typeof next === 'function' ? next(req) : next;
  };
  return stubFetch(Array.from({ length: 60 }, () => answer));
}
const count = (calls: Recorded[], key: Key) => calls.filter((c) => keyOf(c) === key).length;

const show = (over: Partial<Parameters<typeof InvoicePage>[0]> = {}) =>
  renderWired(<InvoicePage invoice={inv('0.0000')} lines={loaded(NONE)} canOpenItem canOpenCustomer canOpenShipment canVoid canPay creditNotes={listing()} canOpenCreditNote {...over} />);
const h1 = () => screen.getByRole('heading', { level: 1 });
const region = () => h1().closest('section')!.querySelector<HTMLElement>(':scope > [role="status"]')!;
const fact = (label: string) => {
  const dt = [...document.querySelectorAll('dt')].find((d) => d.textContent === label);
  return dt ? (dt.nextElementSibling as HTMLElement).textContent : null;
};
const linesHeading = () => screen.getByRole('heading', { level: 2, name: 'Lines' });
const linesSection = () => linesHeading().closest('section')!;
const headers = () => within(linesSection()).queryAllByRole('columnheader').map((h) => h.textContent);
const PLAIN = ['Order line', 'Item', 'Quantity', 'Unit price (GBP)', 'Amount'];
const WITH_CREDIT = [...PLAIN, 'Credited', 'Credited amount'];
/** The two credited cells of the one line, as shown. */
const creditedCells = () => within(linesSection()).getAllByRole('cell').slice(5).map((c) => shownText(c));
const linesRetry = () => within(linesSection()).getByRole('button', { name: /Retry/ });
const CREDITED_FAILED = "The credited figures for these lines couldn't be loaded.";
const LINES_FAILED = "This invoice's lines couldn't be loaded.";
const NOTHING_CREDITED = 'Nothing has been credited on this invoice.';
const LISTED_BELOW = 'Its credit notes are listed below.';
const notesHeading = () => screen.queryByRole('heading', { name: 'Credit notes for INV-000001' });
const gbp = (served: string) => renderMoney(served, 'GBP');
/** Lets every pending effect, microtask and timer-0 run, so a read that would start has reached fetch. */
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });

type U = ReturnType<typeof userEvent.setup>;
/** Void invoice, refused because credit notes exist, then Close: the page reads the invoice again. */
async function voidRefused(u: U) {
  await u.click(screen.getByRole('button', { name: 'Void invoice' }));
  const dialog = screen.getByRole('dialog');
  await u.type(within(dialog).getByRole('textbox', { name: 'Reason' }), 'Raised in error');
  await u.click(within(dialog).getByRole('button', { name: 'Void invoice' }));
  await u.click(await within(dialog).findByRole('button', { name: 'Close' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
}
const creditedReads = (amount: string) => waitFor(() => expect(fact('Credited')).toBe(gbp(amount)));

describe('FE-R30 — the lines never show a credited figure older than the total', () => {
  // Mutation: remove the reading effect → red.
  it('A-1 0.00 → 200.00: the lines are read again once, and both credited columns show the new figures', async () => {
    const calls = serve({ void: [refusal()], invoice: [json(200, inv('200.0000'))], lines: [linesReply(TWO)], notes: [notesReply(note(1))] });
    show();
    expect(headers()).toEqual(PLAIN);
    await voidRefused(userEvent.setup());
    await waitFor(() => expect(headers()).toEqual(WITH_CREDIT));
    expect(creditedCells()).toEqual(['2 EA', gbp('200.0000')]);
    expect(fact('Credited')).toBe(gbp('200.0000'));
    await settle();
    expect(count(calls, 'lines')).toBe(1);
    expect(count(calls, 'notes')).toBe(1);
    // R26-1 (N-3): the unit comes with the line, so the automatic read asks for no item. Mutation: restore the item join → red.
    expect(count(calls, 'item')).toBe(0);
  });

  // Mutation: drop `&& !stale` → red (the new total over 0 EA).
  it('A-2 while the lines are read, the new total and the table show, without the credited columns', async () => {
    const lines = held();
    serve({ void: [refusal()], invoice: [json(200, inv('200.0000'))], lines: [lines.reply], notes: [notesReply(note(1))] });
    show();
    await voidRefused(userEvent.setup());
    await creditedReads('200.0000');
    expect(headers()).toEqual(PLAIN);
    expect(within(linesSection()).getByText(gbp('900.0000'))).toBeInTheDocument();
    lines.release(linesReply(TWO));
    await waitFor(() => expect(headers()).toEqual(WITH_CREDIT));
  });

  // Mutation: stale only when the old amount was zero → red (2 EA under a £300 total).
  it('A-3 200.00 → 300.00: the old figures go at once, then the new ones show', async () => {
    const lines = held();
    serve({ void: [refusal()], invoice: [json(200, inv('300.0000'))], lines: [lines.reply], notes: [notesReply(note(2), note(1))] });
    show({ invoice: inv('200.0000'), lines: loaded(TWO), creditNotes: listing(note(1)) });
    expect(creditedCells()).toEqual(['2 EA', gbp('200.0000')]);
    await voidRefused(userEvent.setup());
    await creditedReads('300.0000');
    expect(headers()).toEqual(PLAIN);
    lines.release(linesReply(THREE));
    await waitFor(() => expect(headers()).toEqual(WITH_CREDIT));
    expect(creditedCells()).toEqual(['3 EA', gbp('300.0000')]);
  });

  // Mutations: `autoFocus={gen > 0}` → red (the error takes focus); on failure, label the old value with the new amount → red
  // (0 EA comes back); put the table and the error in the two arms of one conditional → red (another table element, or none).
  it('A-4 the read fails: the same table stays without credited columns, the error and Retry under it, focus where it was; Retry shows the figures and focuses "Lines"', async () => {
    const lines = held();
    serve({ void: [refusal()], invoice: [json(200, inv('200.0000'))], lines: [lines.reply, linesReply(TWO)], notes: [notesReply(note(1))] });
    show();
    const table = within(linesSection()).getByRole('table');
    const u = userEvent.setup();
    await voidRefused(u);
    await creditedReads('200.0000');
    await settle();
    const focused = document.activeElement;
    lines.release(json(503, {}));
    const sentence = await within(linesSection()).findByText(CREDITED_FAILED);
    expect(document.activeElement).toBe(focused);
    expect(within(linesSection()).getByRole('table')).toBe(table);
    expect(table.compareDocumentPosition(sentence) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(linesSection()).getByRole('heading', { name: WENT_WRONG })).toBeInTheDocument();
    expect(within(linesSection()).queryByText(LINES_FAILED)).toBeNull();
    expect(headers()).toEqual(PLAIN);
    await u.click(linesRetry());
    await waitFor(() => expect(headers()).toEqual(WITH_CREDIT));
    expect(creditedCells()).toEqual(['2 EA', gbp('200.0000')]);
    expect(within(linesSection()).queryByText(CREDITED_FAILED)).toBeNull();
    expect(within(linesSection()).getByRole('table')).toBe(table);
    expect(linesHeading()).toHaveFocus();
  });

  // Mutation: read again on every committed invoice → red.
  it('A-5 the same credited total again: neither the lines nor the credit notes are read', async () => {
    const calls = serve({ void: [refusal()], invoice: [json(200, inv('200.0000', { status: 'overdue' }))] });
    show({ invoice: inv('200.0000'), lines: loaded(TWO), creditNotes: listing(note(1)) });
    await voidRefused(userEvent.setup());
    await waitFor(() => expect(screen.getByText('Overdue')).toBeInTheDocument());
    await settle();
    expect(count(calls, 'invoice')).toBe(1);
    expect(count(calls, 'lines')).toBe(0);
    expect(count(calls, 'notes')).toBe(0);
    expect(creditedCells()).toEqual(['2 EA', gbp('200.0000')]);
  });

  // Mutation: drop the `turn` check → red (the older answer makes the reading stale again, so a third read starts).
  it('A-6 two changes, both reads in flight: the newer answer stays when the older one arrives after it', async () => {
    const older = held();
    const newer = held();
    const calls = serve({ void: [refusal(), refusal()], invoice: [json(200, inv('200.0000')), json(200, inv('300.0000'))], lines: [older.reply, newer.reply], notes: [notesReply(note(1)), notesReply(note(2), note(1))] });
    show();
    const u = userEvent.setup();
    await voidRefused(u);
    await creditedReads('200.0000');
    await voidRefused(u);
    await creditedReads('300.0000');
    newer.release(linesReply(THREE));
    await waitFor(() => expect(creditedCells()).toEqual(['3 EA', gbp('300.0000')]));
    older.release(linesReply(TWO));
    await settle();
    expect(creditedCells()).toEqual(['3 EA', gbp('300.0000')]);
    expect(count(calls, 'lines')).toBe(2);
  });

  // Mutations: clear `retrying` only after `run` resolves → red (the button stays busy); drop the `turn` check → red (the old
  // answer removes the newer failure and its Retry).
  it('A-7 a Retry in flight when the total changes again: the automatic read frees the button, even by failing, and the old answer is ignored', async () => {
    const oldRetry = held();
    const lastRetry = held();
    const calls = serve({
      void: [refusal(), refusal()],
      invoice: [json(200, inv('200.0000')), json(200, inv('300.0000'))],
      lines: [json(503, {}), oldRetry.reply, json(503, {}), lastRetry.reply],
      notes: [notesReply(note(1)), notesReply(note(2), note(1))],
    });
    show();
    const u = userEvent.setup();
    await voidRefused(u);
    await within(linesSection()).findByText(CREDITED_FAILED);
    await u.click(linesRetry());
    await waitFor(() => expect(count(calls, 'lines')).toBe(2));
    expect(linesRetry()).toHaveAttribute('aria-busy', 'true');
    await voidRefused(u);
    await creditedReads('300.0000');
    await waitFor(() => expect(count(calls, 'lines')).toBe(3));
    await within(linesSection()).findByText(CREDITED_FAILED);
    expect(linesRetry()).not.toHaveAttribute('aria-busy');
    await u.click(linesRetry());
    await waitFor(() => expect(count(calls, 'lines')).toBe(4));
    oldRetry.release(linesReply(TWO));
    await settle();
    expect(within(linesSection()).getByText(CREDITED_FAILED)).toBeInTheDocument();
    expect(linesRetry()).toBeInTheDocument();
    expect(headers()).toEqual(PLAIN);
    lastRetry.release(linesReply(THREE));
    await waitFor(() => expect(creditedCells()).toEqual(['3 EA', gbp('300.0000')]));
    expect(linesHeading()).toHaveFocus();
  });

  // Mutations: `held = byRetry` → red on the first (focus falls to <body>); drop `held` → red on the second (focus is taken).
  it.each([
    ['on its Retry: focus moves to "Lines"', true],
    ['on nothing: focus is not taken', false],
  ])('A-8 the first load had failed; an automatic read succeeds with focus %s', async (_name, onRetry) => {
    const lines = held();
    serve({ void: [refusal()], invoice: [json(200, inv('200.0000'))], lines: [lines.reply], notes: [notesReply(note(1))] });
    show({ lines: { kind: 'server-error' } });
    await voidRefused(userEvent.setup());
    await creditedReads('200.0000');
    // The first load's error and its Retry stay until the answer.
    expect(within(linesSection()).getByText(LINES_FAILED)).toBeInTheDocument();
    // After the dialog has handed focus back, and while the read is in flight.
    await settle();
    act(() => {
      if (onRetry) linesRetry().focus();
      else (document.activeElement as HTMLElement).blur();
    });
    expect(document.activeElement).toBe(onRetry ? linesRetry() : document.body);
    lines.release(linesReply(TWO));
    await waitFor(() => expect(headers()).toEqual(WITH_CREDIT));
    expect(within(linesSection()).queryByText(LINES_FAILED)).toBeNull();
    expect(document.activeElement).toBe(onRetry ? linesHeading() : document.body);
  });

  // Mutation: focus a heading or announce when the read lands → red.
  it('A-9 Record payment succeeds and its re-read carries a credit: the page keeps its sentences and its focus when the lines land', async () => {
    const lines = held();
    serve({ pay: [json(200, paid('200.0000'))], invoice: [json(200, inv('0.0000')), json(200, paid('200.0000'))], lines: [lines.reply], notes: [notesReply(note(1))] });
    show();
    const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: 'Record payment' }));
    await u.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Record payment' }));
    // FE-R32: the credit landed while the dialog was open, so the page says so between its two sentences.
    const said =
      "Payment recorded for INV-000001: it's now paid. A credit was issued on INV-000001 after you were shown the amount due, so less was due than that. If the customer paid the amount you were shown, they paid too much. See Credited above. It's no longer in the Unpaid list.";
    await waitFor(() => expect(region().textContent).toBe(said));
    expect(h1()).toHaveFocus();
    expect(headers()).toEqual(PLAIN);
    lines.release(linesReply(TWO));
    await waitFor(() => expect(headers()).toEqual(WITH_CREDIT));
    await settle();
    expect(h1()).toHaveFocus();
    expect(region().textContent).toBe(said);
  });

  // Mutation: commit the session-ended answer → red (an error shows while the caller leaves the page).
  it('A-12 a 401 on the lines: no credited column and no error (the caller takes over)', async () => {
    const calls = serve({
      void: [refusal()],
      invoice: [json(200, inv('200.0000'))],
      lines: [new Response(JSON.stringify({ type: 'urn:erp:bff:session-ended', title: 'x', status: 401 }), { status: 401, headers: { 'content-type': 'application/problem+json' } })],
      notes: [notesReply(note(1))],
    });
    show();
    await voidRefused(userEvent.setup());
    await creditedReads('200.0000');
    await waitFor(() => expect(count(calls, 'lines')).toBe(1));
    await settle();
    expect(headers()).toEqual(PLAIN);
    for (const heading of [WENT_WRONG, COULD_NOT_REACH]) expect(within(linesSection()).queryByRole('heading', { name: heading })).toBeNull();
  });
});

describe('FE-R30 — the credit notes', () => {
  // Mutations: render the section while stale → red ("Nothing has been credited" under £200); pass the `creditNotes` prop to
  // `statusNote` → red (no "listed below" once the new list shows).
  it('A-10 the empty list goes while the notes are read; then the new note shows, and "listed below"', async () => {
    const notes = held();
    serve({ void: [refusal()], invoice: [json(200, inv('200.0000'))], lines: [linesReply(TWO)], notes: [notes.reply] });
    show();
    expect(screen.getByText(NOTHING_CREDITED)).toBeInTheDocument();
    await voidRefused(userEvent.setup());
    await creditedReads('200.0000');
    expect(screen.queryByText(NOTHING_CREDITED)).toBeNull();
    expect(notesHeading()).toBeNull();
    expect(screen.queryByText(LISTED_BELOW)).toBeNull();
    notes.release(notesReply(note(1)));
    await waitFor(() => expect(screen.getByRole('link', { name: 'CN-000001' })).toBeInTheDocument());
    expect(notesHeading()).toBeInTheDocument();
    expect(screen.getByText(LISTED_BELOW)).toBeInTheDocument();
    expect(screen.queryByText(NOTHING_CREDITED)).toBeNull();
  });

  // Mutation: show the old value when the read failed → red (CN-000001 under a £300 total).
  it('A-11 the notes read fails: the section says so, with no old list and no "listed below"', async () => {
    serve({ void: [refusal()], invoice: [json(200, inv('300.0000'))], lines: [linesReply(THREE)], notes: [json(503, {})] });
    show({ invoice: inv('200.0000'), lines: loaded(TWO), creditNotes: listing(note(1)) });
    expect(screen.getByText(LISTED_BELOW)).toBeInTheDocument();
    await voidRefused(userEvent.setup());
    await waitFor(() => expect(screen.getByText("This invoice's credit notes couldn't be loaded.")).toBeInTheDocument());
    expect(screen.queryByText('CN-000001')).toBeNull();
    expect(screen.queryByText(LISTED_BELOW)).toBeNull();
    // The lines' own read is unaffected.
    await waitFor(() => expect(creditedCells()).toEqual(['3 EA', gbp('300.0000')]));
  });

  // Mutation: always send the read → red.
  it('A-11 without the section, no credit-notes request is sent', async () => {
    const calls = serve({ void: [refusal()], invoice: [json(200, inv('200.0000'))], lines: [linesReply(TWO)] });
    show({ creditNotes: undefined });
    await voidRefused(userEvent.setup());
    await waitFor(() => expect(headers()).toEqual(WITH_CREDIT));
    await settle();
    expect(count(calls, 'notes')).toBe(0);
    expect(notesHeading()).toBeNull();
  });

  // Mutation: drop the `focusWasLost` line in `closeAction` → red (focus falls to <body>).
  it('A-13 a person on a link in the section when a new total removes it: focus moves to the h1', async () => {
    const invoice = held();
    serve({ void: [refusal()], invoice: [invoice.reply], lines: [linesReply(THREE)], notes: [notesReply(note(2), note(1))] });
    show({ invoice: inv('200.0000'), lines: loaded(TWO), creditNotes: listing(note(1)) });
    await voidRefused(userEvent.setup());
    await settle();
    const link = screen.getByRole('link', { name: 'CN-000001' });
    act(() => link.focus());
    expect(link).toHaveFocus();
    invoice.release(json(200, inv('300.0000')));
    await creditedReads('300.0000');
    await waitFor(() => expect(h1()).toHaveFocus());
    await waitFor(() => expect(screen.getByRole('link', { name: 'CN-000002' })).toBeInTheDocument());
    expect(h1()).toHaveFocus();
  });
});

describe('FE-R30 — every way a new total reaches the page', () => {
  // Mutations: start the reads from `rereadInvoice` → red; from a successful action re-read → red (neither happens here).
  it('A-14 Record payment 200 whose re-read fails: the 200 body carries the credit, and both are read again', async () => {
    const calls = serve({ pay: [json(200, paid('200.0000'))], invoice: [json(200, inv('0.0000')), json(503, {})], lines: [linesReply(TWO)], notes: [notesReply(note(1))] });
    show();
    const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: 'Record payment' }));
    await u.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Record payment' }));
    // A 200, not a lost answer: the page says the payment was recorded.
    await waitFor(() => expect(region()).toHaveTextContent('Payment recorded for INV-000001'));
    await waitFor(() => expect(headers()).toEqual(WITH_CREDIT));
    await waitFor(() => expect(screen.getByRole('link', { name: 'CN-000001' })).toBeInTheDocument());
    expect([count(calls, 'invoice'), count(calls, 'lines'), count(calls, 'notes')]).toEqual([2, 1, 1]);
  });

  // Mutation: start the reads from `closeAction` → red.
  it('A-15 the page’s own Retry brings the credit: both are read again', async () => {
    const calls = serve({ void: [refusal()], invoice: [json(503, {}), json(200, inv('200.0000'))], lines: [linesReply(TWO)], notes: [notesReply(note(1))] });
    show();
    const u = userEvent.setup();
    await voidRefused(u);
    await u.click(await screen.findByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(headers()).toEqual(WITH_CREDIT));
    await waitFor(() => expect(screen.getByRole('link', { name: 'CN-000001' })).toBeInTheDocument());
    expect([count(calls, 'invoice'), count(calls, 'lines'), count(calls, 'notes')]).toEqual([2, 1, 1]);
  });
});
