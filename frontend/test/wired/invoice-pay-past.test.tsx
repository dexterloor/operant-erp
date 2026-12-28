import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }), usePathname: () => '/invoices/x' }));
import { InvoicePage } from '@/app/(app)/invoices/[id]/InvoicePage';
import { NOT_RECORDED } from '@/copy/headings';
import { RECORD_PAYMENT } from '@/copy/sales';
import type { Invoice } from '@/lib/api/sales';
import type { Read } from '@/lib/bff/reads';
import { readsPayPastReturns, type InvoiceLinesLoad } from '@/lib/sales/invoices';
import { loadPayPastReturns } from '@/lib/sales/returns';
import { json, problem, refused, renderWired, stubFetch, type Recorded, type Reply } from './harness';

// Credit family F-3e, paying past a return (f3-fe-lead-design.md §4.14 D-14 as replaced by Revision 1 R-10 and 49′; tests 45,
// 47–50; f3-ux-copy.md key 103 Revision 1; f3-reconcile.md R-16; f3-po-sec-confirms.md S-10). The page is the real
// `InvoicePage` with the real `RecordPaymentDialog`; each read and press goes through the REAL `lib/sales/returns.ts`
// `loadPayPastReturns`, `lib/sales/wired.ts` `invoicePay` and the browser transport, over a stubbed fetch that records every
// request. The rules are `InvoicePayment.php`'s (`has_no_uncredited_return`, `error_return_cannot_be_acknowledged`). Each test
// names its plant.

afterEach(() => {
  vi.unstubAllGlobals();
});

const INVOICE = 'a7b2c3d4-0000-4000-8000-000000000001';
const SHIPMENT = { id: 'e1b2c3d4-0000-4000-8000-000000000003', fulfilment_number: 'FUL-000003' };
const R4 = 'f9b2c3d4-0000-4000-8000-000000000004';
const R7 = 'f9b2c3d4-0000-4000-8000-000000000007';
const R9 = 'f9b2c3d4-0000-4000-8000-000000000009';
const UNPAID: Invoice = {
  id: INVOICE,
  invoice_number: 'INV-000001',
  status: 'issued',
  total_amount: '1234.5000',
  currency_code: 'GBP',
  issued_at: '2026-03-04T11:00:00Z',
  due_at: '2026-04-03T11:00:00Z',
  paid_at: null,
  paid_by: null,
  fulfilment: SHIPMENT,
  customer: { id: 'c0b2c3d4-0000-4000-8000-000000000009', code: 'C-001', name: 'Acme Ltd' },
  amount_credited: '0.0000',
  amount_due: '1234.5000',
  credited_in_full: false,
};
const PAID: Invoice = { ...UNPAID, status: 'paid', paid_at: '2026-03-10T09:00:00Z', paid_by: { id: 'd5b2c3d4-0000-4000-8000-000000000005', display_name: 'Fran Finance' }, amount_due: '0.0000' };
const LINES: InvoiceLinesLoad = { kind: 'ok', lines: [] };

/** A served return (every member `isSalesReturn` checks), as `ListSalesReturns` answers a finance seat. */
const ret = (id: string, number: string, reason = 'damaged_in_transit', decisionOwed = false) => ({
  id,
  sales_return_number: number,
  reason,
  returned_at: '2026-03-05T10:00:00Z',
  fulfilment: SHIPMENT,
  invoice: { id: INVOICE, invoice_number: 'INV-000001' },
  credit_target: { id: INVOICE, invoice_number: 'INV-000001' },
  deducts: false,
  credit_blocked_by_payment: false,
  adjustment_decision_owed: decisionOwed,
  recorded_by: { id: 'b1b2c3d4-0000-4000-8000-000000000001', display_name: 'Wes Warehouse' },
  created_at: '2026-03-05T10:00:00Z',
  lines: [],
});
const listOf = (items: unknown[], next: string | null = null) => json(200, { items, next_cursor: next, previous_cursor: null, tenant_has_rows: true });

const PAY_URL = `/bff/api/invoices/${INVOICE}/payment`;
const isList = (r: Recorded) => r.method === 'GET' && new URL(r.url, 'http://x').pathname === '/bff/api/sales-returns';
const isPay = (r: Recorded) => r.method === 'POST' && r.url === PAY_URL;

// UX key 103 Revision 1, byte for byte.
const WAITING_HEADING = 'Returns not yet credited';
const WAITING_TWO = "2 returns against INV-000001 haven't been credited yet.";
const WAITING_ONE = "1 return against INV-000001 hasn't been credited yet.";
const ROUTE = "Usually each is credited first; then the payment is recorded for what's still due.";
const ROUTE_PASSIVE = "Usually someone allowed to issue credit notes credits each one first; then the payment is recorded for what's still due.";
const INTRO = 'Record the payment now only if the customer has paid the full amount anyway, for example because they were sent a replacement for the goods that came back:';
const CONSEQUENCE = "After this, these returns can be credited only if this payment is reversed, and you can't reverse it yourself unless you're an owner. After that reversal only an owner can void INV-000001.";
const LABEL_TWO = 'Record the payment without crediting RET-000004 and RET-000007';
const LABEL_THREE = 'Record the payment without crediting RET-000004, RET-000007 and RET-000009';
const TICK_REQUIRED = 'Tick the box to record the payment without crediting these returns, or go back and credit them first.';
const TOO_MANY = 'There are too many returns waiting to record the payment past them here. Credit them first, or ask your workspace administrator.';
const LOAD_FAILED = "The returns waiting on this shipment couldn't be loaded, so the payment can't be recorded past them here.";
const CHANGED = "Another return was recorded meanwhile. It's now in the list; tick the box again if you still want to record the payment.";
const ERROR_NAMED = "RET-000004 records a shipment that didn't happen, so it must be credited before the payment is recorded.";
const ERROR_SERVED = 'This return records a shipment that did not happen. Credit it before recording payment.';
const UNCREDITED = "FUL-000003 has a return that hasn't been credited yet, so a payment on INV-000001 can't be recorded here. It can be recorded once that return is settled.";
const DECISION = 'A decision is still owed on RET-000004. If its goods later turn out to be different from units already credited, crediting it will need this payment reversed.';
const CHANGED_SINCE_LOADED = "INV-000001 changed since this page was loaded, so this wasn't done. Reload the page to see where it stands.";
const AFTER_ANYWAY = "Payment recorded for INV-000001: it's now paid. RET-000004 and RET-000007 stay uncredited. It's no longer in the Unpaid list.";

type Seat = { canPay?: boolean; canListReturns?: boolean; canIssueCredit?: boolean; canOpenReturn?: boolean };
const FINANCE: Seat = { canPay: true, canListReturns: true, canIssueCredit: true, canOpenReturn: true };
const show = (invoice: Invoice = UNPAID, seat: Seat = FINANCE) =>
  renderWired(<InvoicePage invoice={invoice} lines={LINES} canOpenItem canOpenCustomer canOpenShipment canPay={seat.canPay} canListReturns={seat.canListReturns} canIssueCredit={seat.canIssueCredit} canOpenReturn={seat.canOpenReturn} />);
const dialog = () => screen.getByRole('dialog');
const region = () => document.querySelector('[role="status"]')!;
const block = () => dialog().querySelector<HTMLElement>('[data-pay-past]');
const box = () => within(dialog()).queryByRole('checkbox');
const confirm = () => within(dialog()).getAllByRole('button').find((b) => /^Record payment( anyway)?$/.test(b.textContent ?? ''))!;
/** FE-R32: Record payment reads the invoice again before its dialog opens; `stub` answers that reading first. */
const stub = (replies: Reply[]) => stubFetch([json(200, UNPAID), ...replies]);
const isRead = (r: Recorded) => r.method === 'GET' && r.url === `/bff/api/invoices/${INVOICE}`;
const open = async () => {
  await userEvent.click(screen.getByRole('button', { name: 'Record payment' }));
  await screen.findByRole('dialog');
};
const opened = async () => {
  await open();
  await waitFor(() => expect(confirm()).not.toHaveAttribute('aria-busy'));
};
/** Lets every pending effect, microtask and timer-0 run, so a read started on mount would have reached fetch (commit RED M-1). */
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const bodyOf = (calls: Recorded[]) => calls.filter(isPay).map((c) => c.body);
const banner = () => within(dialog()).getByText(NOT_RECORDED, { selector: 'p' }).parentElement!.textContent;

describe('F-3e test 45 — when the creditable-returns read happens (D-14 as replaced by R-10)', () => {
  // Plants: read for `admin` (drop `canPay` from the predicate) → red; read on a `paid` invoice (drop the status clause) → red.
  it('the predicate: a PayInvoice holder that may also list returns, on a pay source status only', () => {
    expect(readsPayPastReturns(UNPAID, true, true)).toBe(true);
    expect(readsPayPastReturns({ ...UNPAID, status: 'overdue' }, true, true)).toBe(true);
    for (const status of ['paid', 'void', 'draft', 'whatever']) expect(readsPayPastReturns({ ...UNPAID, status }, true, true), status).toBe(false);
    expect(readsPayPastReturns(UNPAID, false, true)).toBe(false);
    expect(readsPayPastReturns(UNPAID, true, false)).toBe(false);
  });

  it('on opening the dialog (never on page load): the invoice again (FE-R32), then exactly one ListSalesReturns with fulfilment_id, creditable=true, limit=200', async () => {
    const calls = stub([listOf([])]);
    show();
    await flush();
    expect(calls).toEqual([]);
    await opened();
    expect(calls.map((c) => [isRead(c), isList(c)])).toEqual([[true, false], [false, true]]);
    const u = new URL(calls[1]!.url, 'http://x');
    expect(u.pathname).toBe('/bff/api/sales-returns');
    expect(Object.fromEntries(u.searchParams)).toEqual({ fulfilment_id: SHIPMENT.id, creditable: 'true', limit: '200' });
  });

  it('no read without the list permission, and none for a non-payer: F-2c\'s dialog exactly', async () => {
    const calls = stub([]);
    show(UNPAID, { ...FINANCE, canListReturns: false });
    await open();
    expect(calls.map(isRead)).toEqual([true]);
    expect(block()).toBeNull();
    expect(box()).toBeNull();
  });

  it('a non-payer that may list returns: no Record payment button and no read', async () => {
    const calls = stubFetch([]);
    show(UNPAID, { ...FINANCE, canPay: false });
    await flush();
    expect(screen.queryByRole('button', { name: 'Record payment' })).toBeNull();
    expect(calls).toEqual([]);
  });

  it('the loader cuts each row to {id, number, reason, returnedAt, decisionOwed}; a next_cursor is too-many (fail closed); a failure is itself', async () => {
    const reply = (body: unknown): Read => async () => ({ kind: 'ok', body }) as never;
    const page = (items: unknown[], next: string | null = null) => ({ items, next_cursor: next, previous_cursor: null, tenant_has_rows: true });
    expect(await loadPayPastReturns(reply(page([ret(R4, 'RET-000004')])), SHIPMENT.id)).toEqual({ kind: 'ok', items: [{ id: R4, number: 'RET-000004', reason: 'damaged_in_transit', returnedAt: '2026-03-05T10:00:00Z', decisionOwed: false }] });
    expect(await loadPayPastReturns(reply(page([ret(R4, 'RET-000004')], 'abc')), SHIPMENT.id)).toEqual({ kind: 'too-many' });
    expect(await loadPayPastReturns(async () => ({ kind: 'forbidden' }) as never, SHIPMENT.id)).toEqual({ kind: 'forbidden' });
    expect(await loadPayPastReturns(reply({ items: 'x' }), SHIPMENT.id)).toEqual({ kind: 'server-error' });
  });
});

describe('F-3e test 47 — the dialog block: the list, exit 1, the one required box (D-14; key 103; RECONCILE R-16)', () => {
  // Plants: send a subset of the listed ids → red; send ids unticked → red; send `[]` with no list → red.
  it('lists every creditable return (link, date, reason), exit 1 per return, the box naming each; confirm aria-disabled until ticked; ticked → every listed id', async () => {
    const calls = stub([listOf([ret(R4, 'RET-000004'), ret(R7, 'RET-000007', 'recorded_in_error')]), json(200, PAID), json(200, PAID)]);
    show();
    await opened();
    const b = block()!;
    expect(within(b).getByRole('heading', { name: WAITING_HEADING })).toBeInTheDocument();
    const texts = within(b).getAllByRole('paragraph').map((p) => p.textContent);
    expect(texts).toEqual([WAITING_TWO, ROUTE, INTRO, CONSEQUENCE]);
    const rows = within(b).getAllByRole('listitem');
    expect(rows.length).toBe(2);
    expect(within(rows[0]!).getByRole('link', { name: 'RET-000004' })).toHaveAttribute('href', `/sales-returns/${R4}`);
    expect(within(rows[0]!).getByRole('link', { name: 'Credit RET-000004 first' })).toHaveAttribute('href', `/sales-returns/${R4}`);
    expect(rows[0]!.textContent).toContain('Damaged in transit');
    // No client filter by reason (R16-5 (a)): a return recorded in error is listed and named like any other.
    expect(within(rows[1]!).getByRole('link', { name: 'Credit RET-000007 first' })).toBeInTheDocument();
    expect(box()).toHaveAccessibleName(LABEL_TWO);
    expect(box()).not.toBeChecked();
    expect(confirm()).toHaveAttribute('aria-disabled', 'true');
    expect(confirm()).toHaveAccessibleDescription(TICK_REQUIRED);
    await userEvent.click(confirm());
    expect(calls.filter(isPay)).toEqual([]);
    await userEvent.click(box()!);
    expect(confirm().textContent).toBe('Record payment anyway');
    expect(confirm()).not.toHaveAttribute('aria-disabled');
    await userEvent.click(confirm());
    await waitFor(() => expect(region().textContent).toBe(AFTER_ANYWAY));
    expect(bodyOf(calls)).toEqual([JSON.stringify({ acknowledged_return_ids: [R4, R7] })]);
  });

  it('unticking again takes the consent back: the confirm is aria-disabled and nothing is sent', async () => {
    const calls = stub([listOf([ret(R4, 'RET-000004')])]);
    show();
    await opened();
    await userEvent.click(box()!);
    await userEvent.click(box()!);
    expect(confirm()).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(confirm());
    expect(calls.filter(isPay)).toEqual([]);
  });

  it('exit 1 only for an IssueCreditNote holder (the passive route otherwise); the number is a link only with RETURN_GATES', async () => {
    stub([listOf([ret(R4, 'RET-000004')])]);
    show(UNPAID, { ...FINANCE, canIssueCredit: false, canOpenReturn: false });
    await opened();
    const b = block()!;
    expect(within(b).getAllByRole('paragraph').map((p) => p.textContent)).toEqual([WAITING_ONE, ROUTE_PASSIVE, INTRO, CONSEQUENCE]);
    expect(within(b).queryAllByRole('link')).toEqual([]);
    expect(within(b).getByRole('listitem').textContent).toContain('RET-000004');
    expect(box()).toHaveAccessibleName('Record the payment without crediting RET-000004');
  });

  it('a viewer who may open returns but not issue credit notes: the number is a link, exit 1 is not offered, the passive route', async () => {
    stub([listOf([ret(R4, 'RET-000004')])]);
    show(UNPAID, { ...FINANCE, canIssueCredit: false, canOpenReturn: true });
    await opened();
    const b = block()!;
    expect(within(b).getAllByRole('link').map((a) => a.textContent)).toEqual(['RET-000004']);
    expect(within(b).getAllByRole('paragraph').map((p) => p.textContent)).toEqual([WAITING_ONE, ROUTE_PASSIVE, INTRO, CONSEQUENCE]);
  });

  it('a return awaiting an adjustment decision says so under its row (key 103 waitingDecision); the others do not', async () => {
    // Role confirm D-3. Plants: drop the row's waitingDecision line → red; map decisionOwed true for every row → red (row 2);
    // read credit_blocked_by_payment instead → red (row 1).
    stub([listOf([ret(R4, 'RET-000004', 'damaged_in_transit', true), ret(R7, 'RET-000007')])]);
    show();
    await opened();
    const rows = within(block()!).getAllByRole('listitem');
    expect(rows[0]!.textContent).toContain(DECISION);
    expect(rows[1]!.textContent).not.toContain('A decision is still owed');
    // Crediting a return that is owed a decision would be refused, so its link says what comes first. Plant: always creditFirst → red.
    expect(within(rows[0]!).getByRole('link', { name: 'Record a decision on RET-000004 first' }).getAttribute('href')).toBe(`/sales-returns/${R4}`);
    expect(within(rows[0]!).queryByRole('link', { name: 'Credit RET-000004 first' })).toBeNull();
    expect(within(rows[1]!).getByRole('link', { name: 'Credit RET-000007 first' }).getAttribute('href')).toBe(`/sales-returns/${R7}`);
  });

  it('no list (nothing creditable): no block, no box, and Record payment sends `{}` (F-2c test 43 unchanged)', async () => {
    const calls = stub([listOf([]), json(200, PAID), json(200, PAID)]);
    show();
    await opened();
    expect(block()).toBeNull();
    expect(box()).toBeNull();
    expect(confirm().textContent).toBe('Record payment');
    await userEvent.click(confirm());
    await waitFor(() => expect(calls.filter(isPay).length).toBe(1));
    expect(bodyOf(calls)).toEqual(['{}']);
  });
});

describe('F-3e test 48 — an incomplete list or a failed read fails closed (D-14)', () => {
  // Plant: offer the box on an incomplete list (map too-many to the list) → red.
  it('a next_cursor: tooMany, no box; Record payment still sends `{}` and the server answers', async () => {
    const calls = stub([listOf([ret(R4, 'RET-000004')], 'next'), refused('invoice.has_no_uncredited_return', 'ids')]);
    show();
    await opened();
    expect(box()).toBeNull();
    expect(within(block()!).getAllByRole('paragraph').map((p) => p.textContent)).toEqual([TOO_MANY]);
    expect(within(block()!).getByRole('heading', { name: WAITING_HEADING })).toBeInTheDocument();
    expect(confirm()).not.toHaveAttribute('aria-disabled');
    await userEvent.click(confirm());
    await waitFor(() => expect(banner()).toContain(UNCREDITED));
    expect(bodyOf(calls)).toEqual(['{}']);
  });

  it('a failed read: returnsLoadFailed, no box; Record payment still sends `{}`', async () => {
    const calls = stub([problem(500, 'internal'), json(200, PAID), json(200, PAID)]);
    show();
    await opened();
    expect(box()).toBeNull();
    expect(within(block()!).getAllByRole('paragraph').map((p) => p.textContent)).toEqual([LOAD_FAILED]);
    // Commit RED L-3: a failed read knows nothing about the shipment's returns, so no "Returns not yet credited" heading.
    expect(within(block()!).queryByRole('heading')).toBeNull();
    await userEvent.click(confirm());
    await waitFor(() => expect(calls.filter(isPay).length).toBe(1));
    expect(bodyOf(calls)).toEqual(['{}']);
  });
});

describe('F-3e test 49 — a return recorded meanwhile, and a return recorded in error (D-14 race; 49′)', () => {
  // Plants: keep the box ticked after the re-read → red; pre-filter `recorded_in_error` rows → red (test 47 and here).
  it('has_no_uncredited_return after a ticked press: re-reads the list, box cleared, returnsChanged; the next press names the new list', async () => {
    const calls = stub([
      listOf([ret(R4, 'RET-000004'), ret(R7, 'RET-000007')]),
      refused('invoice.has_no_uncredited_return', 'Returns f9b2… are not acknowledged in acknowledged_return_ids.'),
      listOf([ret(R4, 'RET-000004'), ret(R7, 'RET-000007'), ret(R9, 'RET-000009')]),
      json(200, PAID),
      json(200, PAID),
    ]);
    show();
    await opened();
    await userEvent.click(box()!);
    await userEvent.click(confirm());
    await waitFor(() => expect(banner()).toContain(CHANGED));
    expect(banner()).not.toContain('acknowledged_return_ids');
    expect(calls.filter(isList).length).toBe(2);
    expect(box()).not.toBeChecked();
    expect(box()).toHaveAccessibleName(LABEL_THREE);
    expect(confirm()).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(box()!);
    await userEvent.click(confirm());
    await waitFor(() => expect(calls.filter(isPay).length).toBe(2));
    expect(bodyOf(calls)[1]).toBe(JSON.stringify({ acknowledged_return_ids: [R4, R7, R9] }));
  });

  it('has_no_uncredited_return after a `{}` press on an empty list: re-reads, and a return found now is offered with the box (commit RED L-2)', async () => {
    // Plant: re-read only when ids were sent (`&& acknowledged !== null`) → red.
    const calls = stub([listOf([]), refused('invoice.has_no_uncredited_return', 'ids'), listOf([ret(R4, 'RET-000004')])]);
    show();
    await opened();
    expect(box()).toBeNull();
    await userEvent.click(confirm());
    await waitFor(() => expect(banner()).toContain(CHANGED));
    expect(box()).toHaveAccessibleName('Record the payment without crediting RET-000004');
    expect(box()).not.toBeChecked();
    expect(confirm()).toHaveAttribute('aria-disabled', 'true');
    expect(calls.filter(isList).length).toBe(2);
    expect(bodyOf(calls)).toEqual(['{}']);
  });

  it('a 422 on /acknowledged_return_ids after a ticked press: changedSinceLoaded, final, no re-read (key 103 Revision 0 row)', async () => {
    // Role confirm D-5. Plants: map the 422 back to the uncredited-return rule → red (a second read, returnsChanged); map it to
    // `refused` → red (not final, no sentence).
    const calls = stub([listOf([ret(R4, 'RET-000004')]), problem(422, 'validation-failed', { errors: [{ pointer: '/acknowledged_return_ids/0', code: 'unknown_reference', message: 'No return of the shipment this invoice bills has this id.' }] })]);
    show();
    await opened();
    await userEvent.click(box()!);
    await userEvent.click(confirm());
    await waitFor(() => expect(banner()).toContain(CHANGED_SINCE_LOADED));
    expect(banner()).not.toContain(CHANGED);
    expect(calls.filter(isList).length).toBe(1);
    expect(within(dialog()).queryByRole('button', { name: /^Record payment/ })).toBeNull();
  });

  it('has_no_uncredited_return whose re-read fails: F-2c\'s final sentence, no box', async () => {
    stub([listOf([ret(R4, 'RET-000004')]), refused('invoice.has_no_uncredited_return', 'ids'), problem(500, 'internal')]);
    show();
    await opened();
    await userEvent.click(box()!);
    await userEvent.click(confirm());
    await waitFor(() => expect(banner()).toContain(UNCREDITED));
    expect(box()).toBeNull();
    expect(within(dialog()).queryByRole('button', { name: /^Record payment/ })).toBeNull();
  });

  it('error_return_cannot_be_acknowledged: UX\'s sentence naming the one listed return recorded in error; box cleared; list and exit 1 kept', async () => {
    const calls = stub([listOf([ret(R4, 'RET-000004', 'recorded_in_error'), ret(R7, 'RET-000007')]), refused('invoice.error_return_cannot_be_acknowledged', ERROR_SERVED)]);
    show();
    await opened();
    await userEvent.click(box()!);
    await userEvent.click(confirm());
    await waitFor(() => expect(banner()).toContain(ERROR_NAMED));
    expect(box()).not.toBeChecked();
    expect(within(block()!).getAllByRole('listitem').length).toBe(2);
    expect(within(block()!).getByRole('link', { name: 'Credit RET-000004 first' })).toBeInTheDocument();
    expect(calls.filter(isList).length).toBe(1);
  });

  it('error_return_cannot_be_acknowledged when the client cannot name one return: the served sentence', async () => {
    stub([listOf([ret(R4, 'RET-000004', 'recorded_in_error'), ret(R7, 'RET-000007', 'recorded_in_error')]), refused('invoice.error_return_cannot_be_acknowledged', ERROR_SERVED)]);
    show();
    await opened();
    await userEvent.click(box()!);
    await userEvent.click(confirm());
    await waitFor(() => expect(banner()).toContain(ERROR_SERVED));
    expect(box()).not.toBeChecked();
  });
});

// Test 50 (R16-5 holds on the invoice surface): no viewer id, no `paid_by.id` / `recorded_by` comparison, no owner marker in the
// invoice page, its dialog, lib/sales/invoices.ts, or the pay-past half of lib/sales/returns.ts; the pay-past row carries no
// actor at all. Name-shaped, as 45c. Plant: compare `recorded_by.id` with a viewer id in the block → red.
const SRC = join(__dirname, '../../src');
const VIEWER_ID = /\bviewerId\b|\bviewer\.id\b|\bpaid_by\??\.id\b|\brecorded_by\??\.id\b|\bVIEWER_ID\b/;
const OWNER_MARKER = 'tenant_settings' + '.edit';
const payPastHalf = (source: string) => source.slice(source.indexOf('// ---- Credit family F-3e'));
describe('F-3e test 50 — R16-5 still holds on the invoice surface', () => {
  // The page, its server half and lib/sales/invoices.ts may name the viewer's id for one use (FE-R46): invoice-payment.test.tsx (45c)
  // pins the exact lines. Here they keep the marker half; the window keeps both.
  const VIEWER_ID_HOMES = ['app/(app)/invoices/[id]/InvoicePage.tsx', 'app/(app)/invoices/[id]/page.tsx', 'lib/sales/invoices.ts'];
  const files = [...VIEWER_ID_HOMES, 'components/sales/RecordPaymentDialog.tsx'].map((f) => ({ file: f, source: readFileSync(join(SRC, f), 'utf8') }));
  const returns = readFileSync(join(SRC, 'lib/sales/returns.ts'), 'utf8');
  it('no viewer id, no actor comparison and no owner marker in the four files or the pay-past loader', () => {
    expect(returns.includes('// ---- Credit family F-3e')).toBe(true);
    for (const { file, source } of [...files, { file: 'returns.ts (F-3e half)', source: payPastHalf(returns) }]) {
      if (!VIEWER_ID_HOMES.includes(file)) expect(VIEWER_ID.test(source), file).toBe(false);
      expect(source.includes(OWNER_MARKER), file).toBe(false);
    }
    // The pay-past half never names an actor at all.
    expect(payPastHalf(returns)).not.toMatch(/recorded_by|display_name/);
  });
  it('planted: a recorded_by.id comparison with a viewer id in the dialog block is caught', () => {
    const dialogSource = files.find((f) => f.file === 'components/sales/RecordPaymentDialog.tsx')!.source;
    expect(VIEWER_ID.test(`${dialogSource}\nconst mine = (r: { recorded_by: { id: string } }, me: string) => r.recorded_by.id === me;`)).toBe(true);
    expect(VIEWER_ID.test(`${dialogSource}\nconst p = { viewerId: 'x' };`)).toBe(true);
  });
});

describe('F-3e — key 103 as UX wrote it (Revision 1)', () => {
  it('the pay-past members, byte for byte', () => {
    expect(RECORD_PAYMENT.waitingHeading).toBe(WAITING_HEADING);
    expect(RECORD_PAYMENT.waitingDecision('RET-000004')).toBe(DECISION);
    expect([RECORD_PAYMENT.returnsWaiting(2, 'INV-000001'), RECORD_PAYMENT.returnsWaiting(1, 'INV-000001')]).toEqual([WAITING_TWO, WAITING_ONE]);
    expect([RECORD_PAYMENT.returnsWaitingRoute, RECORD_PAYMENT.returnsWaitingRoutePassive, RECORD_PAYMENT.waitingAnywayIntro, RECORD_PAYMENT.waitingConsequence('INV-000001')]).toEqual([ROUTE, ROUTE_PASSIVE, INTRO, CONSEQUENCE]);
    expect(RECORD_PAYMENT.payPastLabel('RET-000004 and RET-000007')).toBe(LABEL_TWO);
    expect([RECORD_PAYMENT.tickRequired, RECORD_PAYMENT.tooMany, RECORD_PAYMENT.returnsLoadFailed, RECORD_PAYMENT.returnsChanged]).toEqual([TICK_REQUIRED, TOO_MANY, LOAD_FAILED, CHANGED]);
    expect(RECORD_PAYMENT.decideFirst('RET-000004')).toBe('Record a decision on RET-000004 first');
    expect([RECORD_PAYMENT.creditFirst('RET-000004'), RECORD_PAYMENT.waitingError('RET-000004'), RECORD_PAYMENT.confirmAnyway]).toEqual(['Credit RET-000004 first', ERROR_NAMED, 'Record payment anyway']);
    expect(RECORD_PAYMENT.afterAnyway('INV-000001', 'RET-000004 and RET-000007', 2)).toBe("Payment recorded for INV-000001: it's now paid. RET-000004 and RET-000007 stay uncredited.");
    expect(RECORD_PAYMENT.afterAnyway('INV-000001', 'RET-000004', 1)).toBe("Payment recorded for INV-000001: it's now paid. RET-000004 stays uncredited.");
  });
});
