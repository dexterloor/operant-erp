import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: nav.push, replace: nav.replace, refresh: nav.refresh }), usePathname: () => '/fulfilments/x' }));
import { leaveArrivalMessage, takeArrivalMessage } from '@/app/(app)/arrivalMessage';
import { ShipmentPage } from '@/app/(app)/fulfilments/[id]/ShipmentPage';
import { COULD_NOT_REACH, NOT_ISSUED, REFUSED_WITHOUT_MESSAGE, WENT_WRONG } from '@/copy/headings';
import { INVOICES_FOR_SHIPMENT, ISSUE_INVOICE, SALES_FORBIDDEN } from '@/copy/sales';
import type { Fulfilment } from '@/lib/api/sales';
import { formatDate } from '@/lib/format/dates';
import { toShipmentInvoiceRow, type ShipmentInvoicesLoad } from '@/lib/sales/invoices';
import { json, problem, refused, renderWired, stubFetch, TZ, type Recorded, type Reply } from './harness';

// Invoices F-2b, the shipment page's client half: Issue invoice and the Invoices section (f2-fe-lead-design.md D-6 as replaced
// by Revision 1 R-3 and the final-pass amendment FA-1, D-7; R-7 tests 29, 30′, 33′, 34, 35′, 36′, 36a–36d, 37, 38, 38′, 38b,
// 39, 40′; f2-ux-copy.md keys 81, 82, 86 with R1-1, RF-1…RF-4, UX-1; SEC CONFIRM-SHOW (a)–(d)). The page is the real
// `ShipmentPage` with the real `IssueInvoiceDialog` and `InvoicesSection`; Issue goes through the REAL `lib/sales/wired.ts`
// `invoiceIssue`, `lib/sales/invoices.ts` and the browser transport, over a stubbed fetch that records every request. The
// rules are `InvoiceIssuer.php`'s. Each test names its plant. Text is checked per sentence (a paragraph or the region), never
// as one run-together body.

const SHIPMENT = 'e1b2c3d4-0000-4000-8000-000000000003';
const INVOICE = 'a7b2c3d4-0000-4000-8000-000000000001';
const VOID_INVOICE = 'a7b2c3d4-0000-4000-8000-000000000002';
const F: Fulfilment = {
  id: SHIPMENT,
  fulfilment_number: 'FUL-000003',
  shipped_at: '2026-03-04T11:00:00Z',
  sales_order: { id: 'd1b2c3d4-0000-4000-8000-000000000001', order_number: 'SO-000001' },
  shipped_by: { id: 'f1b2c3d4-0000-4000-8000-000000000001', display_name: 'Wanda Warehouse' },
  lines: [{ id: 'a1b2c3d4-0000-4000-8000-000000000001', sales_order_line: { id: 'b1b2c3d4-0000-4000-8000-000000000001', line_number: 1 }, inventory_item: { id: 'c1b2c3d4-0000-4000-8000-000000000001', sku: 'SKU-1', name: 'Widget' }, quantity: '2.000000', storage_location: { id: 'c9b2c3d4-0000-4000-8000-000000000001', code: 'A-01' }, unit_of_measure_code: 'EA' }],
};
const UNITS = { 'c1b2c3d4-0000-4000-8000-000000000001': 'EA' };
/** A whole served `Invoice`, money and a sentinel customer included: none of it may reach this page (R15-3, SEC (a)). */
const served = (over: Record<string, unknown> = {}) => ({
  id: INVOICE,
  invoice_number: 'INV-000123',
  status: 'issued',
  total_amount: '99.9900',
  currency_code: 'GBP',
  issued_at: '2026-03-05T09:30:00Z',
  due_at: '2026-04-04T09:30:00Z',
  paid_at: null,
  paid_by: null,
  fulfilment: { id: SHIPMENT, fulfilment_number: 'FUL-000003' },
  customer: { id: 'c9b2c3d4-0000-4000-8000-000000000009', code: 'C-001', name: 'SENTINEL-CUST' },
  amount_credited: '0.0000',
  amount_due: '99.9900',
  credited_in_full: false,
  ...over,
});
const VOIDED = served({ id: VOID_INVOICE, invoice_number: 'INV-000100', status: 'void', issued_at: '2026-03-04T12:00:00Z' });
const body = (items: unknown[], over: Record<string, unknown> = {}) => ({ items, next_cursor: null, previous_cursor: null, tenant_has_rows: true, ...over });
const loadOf = (items: ReturnType<typeof served>[], over: { nextCursor?: string | null } = {}): ShipmentInvoicesLoad => ({ kind: 'ok', items: items.map(toShipmentInvoiceRow), nextCursor: over.nextCursor ?? null, previousCursor: null, tenantHasRows: true });
const listReply = (items: unknown[]) => json(200, body(items));
const lost: Reply = () => {
  throw new TypeError('Failed to fetch');
};

const ISSUE_URL = `/bff/api/fulfilments/${SHIPMENT}/invoices`;
const isList = (r: Recorded) => r.method === 'GET' && r.url.startsWith('/bff/api/invoices');
const MONEY = /99\.99|GBP|987654/;

// UX key 82 (R1-1, RF-2, RF-3, UX-1), byte for byte.
const TITLE = 'Issue an invoice for FUL-000003?';
const BODY = [
  "It bills what this shipment shipped, at each order line's price, less anything returned before now that was set against the bill. The amount is worked out when it's issued.",
  "Its due date comes from the customer's payment terms.",
  "Once issued, it can't be changed or deleted. Only someone allowed to void invoices can withdraw it.",
  "The app doesn't tell the customer: let them know yourself.",
];
const AFTER = 'INV-000123 was issued.';
const AFTER_NO_LINK = 'INV-000123 was issued for FUL-000003.';
const ALREADY = "FUL-000003 already has an invoice that hasn't been voided: INV-000123. A second one can't be issued.";
const ALREADY_NO_NUMBER = "FUL-000003 already has an invoice that hasn't been voided, so a second one can't be issued.";
const MEANWHILE = 'An invoice now exists for FUL-000003: INV-000123.';
const NOT_ISSUED_YET = 'No invoice shows for FUL-000003 yet. Press Issue invoice to try again: a second invoice is refused, never made.';
const UNKNOWN = "We can't tell whether an invoice was issued for FUL-000003. Pressing Issue invoice again is safe: a second invoice is refused, never made.";
const TERMS = "FUL-000003 can't be invoiced, because its customer's payment terms aren't between 0 and 365 days. It can be invoiced once the customer's terms are corrected.";
const NOTHING = "Everything on FUL-000003 came back before it was invoiced, so there's nothing to bill.";
const NEGATIVE = "FUL-000003's prices add up to less than zero, so it can't be invoiced. Your workspace administrator will need to look into it.";
const TOO_LARGE = "FUL-000003's total is too large for an invoice to hold (at most 15 digits before the decimal point), so it can't be invoiced.";

type Seat = { invoices: ShipmentInvoicesLoad | null; canIssue: boolean; canOpenInvoice: boolean };
/** A sales_rep: may list, open and issue invoices. */
const REP: Seat = { invoices: loadOf([]), canIssue: true, canOpenInvoice: true };
/** A composed seat that may issue but not see invoices (FA-1: no default role). */
const ISSUER_ONLY: Seat = { invoices: null, canIssue: true, canOpenInvoice: false };
const show = (seat: Seat) => renderWired(<ShipmentPage fulfilment={F} units={UNITS} canOpenOrder={false} showPickListLink={false} invoices={seat.invoices} canIssue={seat.canIssue} canOpenInvoice={seat.canOpenInvoice} />);
const region = () => document.querySelector('[role="status"]')!;
const paragraphs = () => [...document.querySelectorAll('p')].map((p) => p.textContent);
const dialog = () => screen.getByRole('dialog');
const bannerText = () => within(dialog()).getAllByRole('paragraph').map((p) => p.textContent);
/** The Banner's heading is a focusable `<p>` (components/ui/Banner.tsx), so it is found by its text, never by role. */
const bannerHeading = (name: string) => within(dialog()).getByText(name, { selector: 'p' });
const openAndIssue = async () => {
  await userEvent.click(screen.getByRole('button', { name: 'Issue invoice' }));
  await userEvent.click(within(dialog()).getByRole('button', { name: 'Issue invoice' }));
};
const sectionRows = () => [...document.querySelectorAll('section[aria-labelledby] table')].at(-1)!.querySelectorAll('tbody tr');

beforeEach(() => {
  takeArrivalMessage('');
  nav.push.mockReset();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('F-2b — the Invoices section (D-7; UX key 81)', () => {
  // 29 plant: filter void invoices out of the rows client-side → red (one row, not two).
  it('29 rows: Invoice (a link only with canOpenInvoice) · Status · Issued; void invoices listed; served order; heading and caption', () => {
    const { unmount } = show({ ...REP, invoices: loadOf([served(), VOIDED]) });
    expect(screen.getByRole('heading', { level: 2, name: 'Invoices for FUL-000003' })).toBeInTheDocument();
    expect(screen.getByText('Newest invoice first')).toBeInTheDocument();
    const headers = [...document.querySelectorAll('table')].at(-1)!.querySelectorAll('thead th');
    expect([...headers].map((h) => h.textContent)).toEqual(['Invoice', 'Status', 'Issued']);
    const rows = [...sectionRows()].map((r) => [...r.querySelectorAll('td')].map((c) => c.textContent));
    expect(rows).toEqual([
      ['INV-000123', 'Not due yet', formatDate('2026-03-05T09:30:00Z', TZ)],
      ['INV-000100', 'Void', formatDate('2026-03-04T12:00:00Z', TZ)],
    ]);
    expect(screen.getByRole('link', { name: 'INV-000123' })).toHaveAttribute('href', `/invoices/${INVOICE}`);
    unmount();
    show({ ...REP, canOpenInvoice: false, invoices: loadOf([served()]) });
    expect(screen.queryByRole('link', { name: 'INV-000123' })).toBeNull();
  });

  // Plant: show `allVoid` whenever no listed row is live (drop the first-page condition) → red on the later page.
  it('liveOne / allVoid / empty: information only, from the rows on screen; allVoid only on a first page', async () => {
    const { unmount } = show({ ...REP, invoices: loadOf([served(), VOIDED]) });
    expect(paragraphs()).toContain('INV-000123 is this shipment\'s invoice.');
    expect(paragraphs()).not.toContain(INVOICES_FOR_SHIPMENT.allVoid);
    unmount();
    const second = show({ ...REP, invoices: loadOf([VOIDED]) });
    expect(paragraphs()).toContain('Every invoice for this shipment was voided, so it can be invoiced again.');
    second.unmount();
    const third = show({ ...REP, invoices: loadOf([]) });
    expect(screen.getByText("This shipment hasn't been invoiced yet.")).toBeInTheDocument();
    third.unmount();
    // A later page holding only void invoices says neither sentence (the live one, if any, is on the first page). Served as a
    // later page is: with a `previous_cursor` (F-2b commit RED L-1: the section reads "first page" from the answer).
    const calls = stubFetch([json(200, body([VOIDED], { previous_cursor: 'p1' }))]);
    show({ ...REP, invoices: loadOf([served()], { nextCursor: 'c1' }) });
    await userEvent.click(screen.getByRole('button', { name: 'Older' }));
    await waitFor(() => expect(sectionRows()[0]!.textContent).toContain('INV-000100'));
    expect(calls.map((c) => c.url)).toEqual([`/bff/api/invoices?fulfilment_id=${SHIPMENT}&after=c1`]);
    expect(paragraphs()).not.toContain(INVOICES_FOR_SHIPMENT.allVoid);
    expect(paragraphs()).not.toContain('INV-000123 is this shipment\'s invoice.');
  });

  // F-2b commit RED L-1: "first page" is the served answer's (`previous_cursor` null), not the request's — Newer goes back to
  // the first page with a cursor. Plant: decide it from the request again (`page.cursor === null`) → red after Newer.
  it('allVoid comes back on the first page reached by Newer (decided by the served previous_cursor, not the request)', async () => {
    const OLDER_VOID = served({ id: 'c1c2c3c4-0000-4000-8000-000000000101', invoice_number: 'INV-000090', status: 'void', issued_at: '2026-03-01T12:00:00Z' });
    const calls = stubFetch([
      json(200, body([OLDER_VOID], { previous_cursor: 'p1' })),
      json(200, body([VOIDED], { next_cursor: 'c1' })),
    ]);
    show({ ...REP, invoices: loadOf([VOIDED], { nextCursor: 'c1' }) });
    expect(paragraphs()).toContain(INVOICES_FOR_SHIPMENT.allVoid);
    await userEvent.click(screen.getByRole('button', { name: 'Older' }));
    await waitFor(() => expect(sectionRows()[0]!.textContent).toContain('INV-000090'));
    expect(paragraphs()).not.toContain(INVOICES_FOR_SHIPMENT.allVoid);
    await userEvent.click(screen.getByRole('button', { name: 'Newer' }));
    await waitFor(() => expect(sectionRows()[0]!.textContent).toContain('INV-000100'));
    expect(calls).toHaveLength(2);
    expect(calls[1]!.url).toContain('p1');
    expect(paragraphs()).toContain(INVOICES_FOR_SHIPMENT.allVoid);
  });

  // 30′ plant (two edits): `toShipmentInvoiceRow` spreads the served invoice and the section gains a Total cell from it → red.
  it('30′ no money on the page: a section and re-reads served with "99.9900", a sentinel customer and dates show none of it', async () => {
    stubFetch([listReply([served(), VOIDED]), refused('invoice.fulfilment_is_not_already_invoiced', 'x'), listReply([served(), VOIDED])]);
    show({ ...REP, invoices: loadOf([served()], { nextCursor: 'c1' }) });
    await userEvent.click(screen.getByRole('button', { name: 'Older' }));
    await waitFor(() => expect(sectionRows().length).toBe(2));
    await openAndIssue();
    await waitFor(() => expect(bannerText()).toContain(ALREADY));
    expect(document.body.innerHTML).not.toMatch(MONEY);
    expect(document.body.innerHTML).not.toContain('SENTINEL-CUST');
  });

  // Plant: drop `fulfilment_id` from the fixed filter → red (the Retry's query).
  it('a failed first page shows the section error; Retry reads ListInvoices with fulfilment_id only', async () => {
    const calls = stubFetch([listReply([served()])]);
    show({ ...REP, invoices: { kind: 'server-error' } });
    expect(screen.getByText("This shipment's invoices couldn't be loaded.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(sectionRows().length).toBe(1));
    expect(calls.map((c) => c.url)).toEqual([`/bff/api/invoices?fulfilment_id=${SHIPMENT}`]);
  });

  it('denied: the heading, then the lost-permission sentence around the ListInvoices permission label', () => {
    show({ ...REP, invoices: { kind: 'forbidden' } });
    expect(screen.getByRole('heading', { level: 2, name: 'Invoices for FUL-000003' })).toBeInTheDocument();
    expect(paragraphs()).toContain(`${SALES_FORBIDDEN.before}View invoices and credit notes${SALES_FORBIDDEN.after}`);
  });

  // 28 (client half) plant: render the section for a null load → red (it would crash or show).
  it('28 no section without a ListInvoices load (the operator, the issuer-only seat)', () => {
    show({ invoices: null, canIssue: false, canOpenInvoice: false });
    expect(screen.queryByRole('heading', { level: 2, name: 'Invoices for FUL-000003' })).toBeNull();
  });
});

describe('F-2b — Issue invoice (D-6, FA-1; UX key 82)', () => {
  // 33′ plant: `aria-disabled` (or hide) when a live invoice is listed → red.
  it('33′ hidden without IssueInvoice; shown and enabled for a holder whatever the section lists; liveOne beside it', () => {
    const { unmount } = show({ ...REP, canIssue: false, invoices: loadOf([served()]) });
    expect(screen.queryByRole('button', { name: 'Issue invoice' })).toBeNull();
    unmount();
    show({ ...REP, invoices: loadOf([served()]) });
    const button = screen.getByRole('button', { name: 'Issue invoice' });
    expect(button).toBeEnabled();
    expect(button).not.toHaveAttribute('aria-disabled');
    expect(paragraphs()).toContain('INV-000123 is this shipment\'s invoice.');
  });

  // 34 plant: send IssueInvoice on the header press → red (a request before confirm).
  it('34 the confirm dialog: opens on press, sends nothing, focus on Go back, UX\'s title and four sentences, no amount', async () => {
    const calls = stubFetch([]);
    show(REP);
    await userEvent.click(screen.getByRole('button', { name: 'Issue invoice' }));
    expect(calls).toEqual([]);
    expect(within(dialog()).getByRole('heading', { name: TITLE })).toBeInTheDocument();
    expect(within(dialog()).getAllByRole('paragraph').map((p) => p.textContent)).toEqual(BODY);
    expect(document.activeElement).toBe(within(dialog()).getByRole('button', { name: 'Go back' }));
    expect(dialog().innerHTML).not.toMatch(MONEY);
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Go back' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls).toEqual([]);
  });

  // 35′ plant: leave `after` with the total (or stay on the shipment) → red.
  it('35′ a 201 for an INVOICE_GATES holder: leaves "INV-000123 was issued." for the invoice page and goes there; nothing read after', async () => {
    const calls = stubFetch([json(201, served())]);
    show(REP);
    await openAndIssue();
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith(`/invoices/${INVOICE}`));
    expect(calls.map((c) => [c.method, c.url])).toEqual([['POST', ISSUE_URL]]);
    expect(calls[0]!.body).toBeNull();
    expect(calls[0]!.headers.get('idempotency-key')).toMatch(/^[0-9a-f-]{36}$/);
    expect(takeArrivalMessage(`/invoices/${INVOICE}`)).toBe(AFTER);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  // 36′ plants: say a numberless sentence ("An invoice was issued for FUL-000003.") → red; drop the number → red.
  // 36a plants: pass the 201 body through to the page → red (sentinels in the DOM); render the id in a data- attribute → red.
  // 36c plants: call leaveArrivalMessage for this seat → red; leave it under the shipment's own address → red (the probe left
  // first is replaced by any leave, whatever its address — F-2b commit RED L-3). 36d plant: navigate as for an INVOICE_GATES holder → red.
  it('36′/36a/36c/36d a 201 for an issuer who can\'t open invoices: stays; says the number from the 201 as plain text; nothing else of it anywhere', async () => {
    const sentinel = served({ id: 'b7b2c3d4-0000-4000-8000-00000000beef', total_amount: '987654.3210' });
    const calls = stubFetch([json(201, sentinel)]);
    const before = { href: window.location.href, title: document.title, session: sessionStorage.length, local: localStorage.length };
    show(ISSUER_ONLY);
    leaveArrivalMessage('/probe', 'probe');
    await openAndIssue();
    await waitFor(() => expect(region().textContent).toBe(AFTER_NO_LINK));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(paragraphs()).toContain(AFTER_NO_LINK);
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
    const html = document.body.innerHTML;
    for (const s of ['987654', 'SENTINEL-CUST', '00000000beef', 'GBP']) expect(html, s).not.toContain(s);
    expect([...document.querySelectorAll('a')].filter((a) => (a.getAttribute('href') ?? '').startsWith('/invoices'))).toEqual([]);
    expect(calls).toHaveLength(1);
    expect(nav.push).not.toHaveBeenCalled();
    expect(takeArrivalMessage('/probe')).toBe('probe');
    expect(takeArrivalMessage('/invoices/b7b2c3d4-0000-4000-8000-00000000beef')).toBeNull();
    expect({ href: window.location.href, title: document.title, session: sessionStorage.length, local: localStorage.length }).toEqual(before);
  });

  // 36b plant: take the number from a re-read for this seat → red (a ListInvoices is recorded, and the number shows).
  it('36b the issuer-only seat: a lost answer is unknown with no ListInvoices; then an already-invoiced refusal names no number', async () => {
    const calls = stubFetch([lost, refused('invoice.fulfilment_is_not_already_invoiced', 'Fulfilment FUL-000003 already has a live invoice INV-000123.')]);
    show(ISSUER_ONLY);
    await openAndIssue();
    await waitFor(() => expect(bannerHeading(COULD_NOT_REACH)).toBeInTheDocument());
    expect(bannerText()).toContain(UNKNOWN);
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Issue invoice' }));
    await waitFor(() => expect(bannerText()).toContain(ALREADY_NO_NUMBER));
    expect(calls.filter(isList)).toEqual([]);
    expect(document.body.innerHTML).not.toContain('INV-000123');
  });

  // 37 plant: show REFUSED_WITHOUT_MESSAGE (or the served text) for the already-invoiced refusal → red.
  it('37 already invoiced, no lost answer before: the section is re-read; UX\'s sentence names the live invoice from that read, a link; final (Close only)', async () => {
    const calls = stubFetch([refused('invoice.fulfilment_is_not_already_invoiced', 'SERVED TEXT'), listReply([served()])]);
    show(REP);
    await openAndIssue();
    await waitFor(() => expect(bannerText()).toContain(ALREADY));
    expect(bannerHeading(NOT_ISSUED)).toHaveFocus();
    expect(within(dialog()).getByRole('link', { name: 'INV-000123' })).toHaveAttribute('href', `/invoices/${INVOICE}`);
    expect(within(dialog()).queryByRole('button', { name: 'Issue invoice' })).toBeNull();
    expect(within(dialog()).getByRole('button', { name: 'Close' })).toBeInTheDocument();
    expect(dialog().textContent).not.toContain('SERVED TEXT');
    expect(calls.filter(isList).map((c) => c.url)).toEqual([`/bff/api/invoices?fulfilment_id=${SHIPMENT}`]);
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Close' }));
    expect(sectionRows()[0]!.textContent).toContain('INV-000123');
  });

  it('37 already invoiced, the re-read failing: the numberless sentence', async () => {
    stubFetch([refused('invoice.fulfilment_is_not_already_invoiced', 'x'), json(500, {})]);
    show(REP);
    await openAndIssue();
    await waitFor(() => expect(bannerText()).toContain(ALREADY_NO_NUMBER));
  });

  // 38 plants: claim "you issued" (say `after`) → red; skip the re-read → red (unknown instead of the meanwhile sentence).
  it('38 lost answer, ListInvoices holder, the re-read lists a live invoice: the dialog closes; "An invoice now exists…" with its link; focus on the h1', async () => {
    stubFetch([lost, listReply([served()])]);
    show(REP);
    await openAndIssue();
    await waitFor(() => expect(region().textContent).toBe(MEANWHILE));
    expect(screen.queryByRole('dialog')).toBeNull();
    const shown = [...document.querySelectorAll('p')].find((p) => p.textContent === MEANWHILE)!;
    expect(within(shown).getByRole('link', { name: 'INV-000123' })).toHaveAttribute('href', `/invoices/${INVOICE}`);
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
    expect(sectionRows()[0]!.textContent).toContain('INV-000123');
    expect(nav.push).not.toHaveBeenCalled();
  });

  // 38′ plant: say "No invoice was issued…" (the withdrawn wording) → red (literal pin on RF-2).
  it('38′ lost answer, the re-read lists none live: RF-2\'s sentence under the lost-answer heading; Issue stays; the key is kept', async () => {
    stubFetch([json(502, {}), listReply([VOIDED])]);
    show(REP);
    await openAndIssue();
    await waitFor(() => expect(bannerHeading(WENT_WRONG)).toBeInTheDocument());
    expect(bannerText()).toContain(NOT_ISSUED_YET);
    expect(within(dialog()).getByRole('button', { name: 'Issue invoice' })).toBeInTheDocument();
  });

  it('38′ the key: a press after a lost answer sends the same Idempotency-Key', async () => {
    const calls = stubFetch([lost, listReply([]), lost, listReply([])]);
    show(REP);
    await openAndIssue();
    await waitFor(() => expect(bannerText()).toContain(NOT_ISSUED_YET));
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Issue invoice' }));
    await waitFor(() => expect(calls.filter((c) => c.method === 'POST')).toHaveLength(2));
    const [a, b] = calls.filter((c) => c.method === 'POST').map((c) => c.headers.get('idempotency-key'));
    expect(a).toBe(b);
  });

  // 38b plant: no `issueInterrupted` flag (the refusal always `alreadyInvoiced`) → red.
  it('38b interrupted, then an already-invoiced refusal whose re-read lists a live invoice: closes as issued meanwhile, not alreadyInvoiced', async () => {
    stubFetch([lost, listReply([]), refused('invoice.fulfilment_is_not_already_invoiced', 'x'), listReply([served()])]);
    show(REP);
    await openAndIssue();
    await waitFor(() => expect(bannerText()).toContain(NOT_ISSUED_YET));
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Issue invoice' }));
    await waitFor(() => expect(region().textContent).toBe(MEANWHILE));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  // 38′ (FA-4 addition) plant: leave the flag set after an issued-meanwhile close → red (the second press closes again).
  it('38′ after an issued-meanwhile close, a second press\'s already-invoiced refusal is alreadyInvoiced (the flag was cleared)', async () => {
    stubFetch([lost, listReply([served()]), refused('invoice.fulfilment_is_not_already_invoiced', 'x'), listReply([served()])]);
    show(REP);
    await openAndIssue();
    await waitFor(() => expect(region().textContent).toBe(MEANWHILE));
    await openAndIssue();
    await waitFor(() => expect(bannerText()).toContain(ALREADY));
  });

  // 39 plant: read ListInvoices for a seat without it → red (a list request is recorded).
  it('39 lost answer, no ListInvoices: the unknown sentence; nothing read', async () => {
    const calls = stubFetch([lost]);
    show(ISSUER_ONLY);
    await openAndIssue();
    await waitFor(() => expect(bannerText()).toContain(UNKNOWN));
    expect(calls).toHaveLength(1);
  });

  // 40′ plant: render `total_is_not_negative`'s served "…price to less than nothing…" (or the raw rule code) → red.
  it('40′ refusals by rule: four of UX\'s sentences (final); the numbering refusals and contention as served; 403 names the permission; 404 and others say nothing of their own', async () => {
    const cases: [Response, string, boolean][] = [
      [refused('invoice.payment_terms_are_usable', 'served terms'), TERMS, true],
      [refused('invoice.fulfilment_has_something_to_bill', 'served nothing'), NOTHING, true],
      [refused('invoice.total_is_not_negative', "The lines of this shipment price to less than nothing, so no invoice can be issued for it. A price below zero can't be entered, so this order's data needs checking: ask your workspace administrator to look into it."), NEGATIVE, true],
      [refused('invoice.total_fits', 'served too large'), TOO_LARGE, true],
      [refused('invoice.number_series_is_exhausted', 'This workspace has used every invoice number.'), 'This workspace has used every invoice number.', true],
      [refused('invoice.invoice_number_is_unique_per_workspace', 'Another invoice was issued at the same moment. Try again.'), 'Another invoice was issued at the same moment. Try again.', false],
      [refused('transaction.contention', 'Some of the same records were being changed at the same moment.'), 'Some of the same records were being changed at the same moment.', false],
      [problem(403, 'permission-denied'), `${SALES_FORBIDDEN.before}Issue invoices${SALES_FORBIDDEN.after}`, false],
      [problem(404, 'not-found'), REFUSED_WITHOUT_MESSAGE, false],
      [refused('invoice.something_new', 'served new'), REFUSED_WITHOUT_MESSAGE, false],
    ];
    for (const [reply, sentence, final] of cases) {
      stubFetch([reply]);
      const { unmount } = show(REP);
      await openAndIssue();
      await waitFor(() => expect(bannerText(), sentence).toContain(sentence));
      expect(bannerHeading(NOT_ISSUED), sentence).toBeInTheDocument();
      expect(dialog().textContent, sentence).not.toMatch(/invoice\.|transaction\.|served (terms|nothing|too large|new)|price to less than nothing/);
      expect(within(dialog()).queryByRole('button', { name: 'Issue invoice' }) === null, sentence).toBe(final);
      unmount();
      vi.unstubAllGlobals();
    }
  });

  // F-2a lesson plant: handle a signed-out answer as a lost one (set the flag, re-read, show a banner) → red.
  it('a signed-out answer changes nothing on the page: no banner, no sentence, no re-read (the caller takes over)', async () => {
    const calls = stubFetch([new Response(JSON.stringify({ type: 'urn:erp:bff:session-ended', title: 'x', status: 401 }), { status: 401, headers: { 'content-type': 'application/problem+json' } })]);
    show(REP);
    await openAndIssue();
    await waitFor(() => expect(within(dialog()).getByRole('button', { name: 'Issue invoice' })).toBeEnabled());
    expect(within(dialog()).getAllByRole('paragraph').map((p) => p.textContent)).toEqual(BODY);
    expect(region().textContent).toBe('');
    expect(calls.filter(isList)).toEqual([]);
  });
});

// FA-5 (R-13 row): the copy members, byte for byte, and the member lists exact (a withdrawn key — `afterNoView`, `liveReason`,
// `interrupted`, `afterMovedOn`, `afterStayed` — coming back is red). Plant: restore `afterNoView` → red.
describe('F-2b — the copy keys 81 and 82 as UX wrote them', () => {
  it('ISSUE_INVOICE and INVOICES_FOR_SHIPMENT members', () => {
    expect(Object.keys(ISSUE_INVOICE).sort()).toEqual(['action', 'after', 'afterNoLink', 'alreadyInvoiced', 'alreadyInvoicedNoNumber', 'bodyAmount', 'bodyDue', 'bodyFinal', 'bodyRecord', 'cancel', 'close', 'confirm', 'issuedMeanwhile', 'negativeTotal', 'notIssued', 'nothingToBill', 'termsUnusable', 'title', 'totalTooLarge', 'unknown']);
    expect([ISSUE_INVOICE.bodyAmount, ISSUE_INVOICE.bodyDue, ISSUE_INVOICE.bodyFinal, ISSUE_INVOICE.bodyRecord]).toEqual(BODY);
    expect([ISSUE_INVOICE.action, ISSUE_INVOICE.confirm, ISSUE_INVOICE.cancel, ISSUE_INVOICE.close]).toEqual(['Issue invoice', 'Issue invoice', 'Go back', 'Close']);
    expect(ISSUE_INVOICE.title('FUL-000003')).toBe(TITLE);
    expect(ISSUE_INVOICE.after('INV-000123')).toBe(AFTER);
    expect(ISSUE_INVOICE.afterNoLink('FUL-000003', 'INV-000123')).toBe(AFTER_NO_LINK);
    expect(ISSUE_INVOICE.alreadyInvoiced('FUL-000003', 'INV-000123')).toBe(ALREADY);
    expect(ISSUE_INVOICE.alreadyInvoicedNoNumber('FUL-000003')).toBe(ALREADY_NO_NUMBER);
    expect(ISSUE_INVOICE.issuedMeanwhile('FUL-000003', 'INV-000123')).toBe(MEANWHILE);
    expect(ISSUE_INVOICE.notIssued('FUL-000003')).toBe(NOT_ISSUED_YET);
    expect(ISSUE_INVOICE.unknown('FUL-000003')).toBe(UNKNOWN);
    expect([ISSUE_INVOICE.termsUnusable('FUL-000003'), ISSUE_INVOICE.nothingToBill('FUL-000003'), ISSUE_INVOICE.negativeTotal('FUL-000003'), ISSUE_INVOICE.totalTooLarge('FUL-000003')]).toEqual([TERMS, NOTHING, NEGATIVE, TOO_LARGE]);
    expect(NOT_ISSUED).toBe('Not issued');
    expect(Object.keys(INVOICES_FOR_SHIPMENT).sort()).toEqual(['allVoid', 'caption', 'empty', 'heading', 'liveOne', 'liveRange', 'loadFailed', 'noMore', 'pager', 'shown']);
    expect(INVOICES_FOR_SHIPMENT.liveRange(1, 'INV-000123', 'INV-000123')).toBe('1 invoice shown, INV-000123.');
    expect(INVOICES_FOR_SHIPMENT.liveRange(2, 'INV-000123', 'INV-000100')).toBe('2 invoices shown, newest INV-000123, oldest INV-000100.');
    expect(INVOICES_FOR_SHIPMENT.pager).toEqual({ previous: 'Newer', next: 'Older' });
    expect(INVOICES_FOR_SHIPMENT.noMore.heading).toBe('There are no more invoices for this shipment here.');
    expect(INVOICES_FOR_SHIPMENT.loadFailed).toBe("This shipment's invoices couldn't be loaded.");
    // D-1 (FE-LEAD's, UX TO CONFIRM): the settled count, never with 0.
    expect([INVOICES_FOR_SHIPMENT.shown(1), INVOICES_FOR_SHIPMENT.shown(3)]).toEqual(['1 invoice shown.', '3 invoices shown.']);
  });
});
