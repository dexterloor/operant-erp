import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: nav.replace }), usePathname: () => '/invoices' }));
import { SEARCH_SETTLE_MS } from '@/app/(app)/ArchivableList';
import { InvoicesList } from '@/app/(app)/invoices/InvoicesList';
import type { Invoice } from '@/lib/api/sales';
import { formatDate } from '@/lib/format/dates';
import { renderMoney } from '@/lib/format/money';
import type { InvoicesLoad } from '@/lib/sales/invoices';
import { json, page, renderWired, stubFetch, textsOf, TZ, type Recorded } from './harness';

// Invoices F-2a, the register (f2-fe-lead-design.md D-3 as revised, FA-3; §9 tests 9–16, 13′, 14b; UX keys 77–79). The real
// `InvoicesList` over the REAL `lib/sales/invoices.ts` and the browser transport: every request it sends is read off the wire.
// Four live segments sent as `status` (Unpaid first), no Archived view (R10-3), no sort, the search sent trimmed and
// upper-cased (R14-2 via R16-2), every amount through renderMoney (R16-3). Each test names its plant.

afterEach(() => {
  vi.unstubAllGlobals();
  nav.replace.mockReset();
});

const CUSTOMER = { id: 'c0b2c3d4-0000-4000-8000-000000000009', code: 'C-001', name: 'Acme Ltd' };
const inv = (n: number, over: Partial<Invoice> = {}): Invoice => ({
  id: `a7b2c3d4-0000-4000-8000-${String(n).padStart(12, '0')}`,
  invoice_number: `INV-${String(n).padStart(6, '0')}`,
  status: 'issued',
  total_amount: '1234.5000',
  currency_code: 'GBP',
  issued_at: '2026-03-04T11:00:00Z',
  due_at: '2026-04-03T11:00:00Z',
  paid_at: null,
  paid_by: null,
  fulfilment: { id: 'e1b2c3d4-0000-4000-8000-000000000003', fulfilment_number: 'FUL-000003' },
  customer: CUSTOMER,
  amount_credited: '0.0000',
  amount_due: '1000.2500',
  credited_in_full: false,
  ...over,
});
const I1 = inv(1);
const I2 = inv(2, { status: 'overdue' });
const ok = (items: Invoice[], over: Partial<Extract<InvoicesLoad, { kind: 'ok' }>> = {}): InvoicesLoad => ({ kind: 'ok', items, nextCursor: null, previousCursor: null, tenantHasRows: items.length > 0, ...over });
const ALL = { canOpenInvoice: true, canOpenCustomer: true, canListShipments: true };
const headers = () => screen.getAllByRole('columnheader').map((h) => h.textContent);
const cells = (text: string) => within(screen.getByText(text).closest('tr')!).getAllByRole('cell').map((c) => c.textContent);
const settle = () => act(() => new Promise((r) => setTimeout(r, SEARCH_SETTLE_MS + 100)));
const segmentButton = (name: string) => screen.getByRole('button', { name });
/** The register's live region (the shipments twin's shape): what a screen reader is given when a view settles. */
const region = () => screen.getByRole('heading', { level: 1 }).closest('section')!.querySelector<HTMLElement>(':scope > [role="status"]')!;

/** Every ListInvoices request, as its query, after asserting the rules on EACH one (status always; never archived/sort/limit). */
function registerRequests(calls: readonly Recorded[]) {
  const reqs = calls.filter((c) => c.method === 'GET').map((c) => new URL(c.url, 'http://localhost'));
  expect(reqs.length).toBeGreaterThan(0);
  for (const u of reqs) {
    const p = u.searchParams;
    expect(u.pathname).toBe('/bff/api/invoices');
    expect(p.has('status'), `every read names its segment (${u.search})`).toBe(true);
    expect([...p.keys()].every((k) => ['status', 'q', 'after', 'before'].includes(k)), `only status, q and one cursor (${u.search})`).toBe(true);
    expect(p.has('after') && p.has('before')).toBe(false);
  }
  return reqs.map((u) => Object.fromEntries(u.searchParams));
}

describe('/invoices — the register (UX keys 77–79)', () => {
  it('9 Unpaid first: four segments in order, the Unpaid caption, Invoice · Customer · Status · Due · Amount due (plant: no status by default → red, test/sales/invoices-server.test.tsx)', () => {
    renderWired(<InvoicesList initial={ok([I1, I2])} {...ALL} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Invoices' })).toBeInTheDocument();
    for (const name of ['Unpaid', 'Paid', 'Credited', 'Void']) expect(segmentButton(name)).toBeInTheDocument();
    expect(screen.getByText('Earliest due first', { selector: 'p' })).toBeInTheDocument();
    expect(headers()).toEqual(['Invoice', 'Customer', 'Status', 'Due', 'Amount due']);
    expect(screen.queryByRole('button', { name: /archived/i })).toBeNull();
  });

  it('9 a segment switch reads that segment, shows its own columns and caption, and writes ?status= to the address', async () => {
    const paid = inv(3, { status: 'paid', paid_at: '2026-03-20T09:00:00Z', paid_by: { id: 'u', display_name: 'Fiona Finance' } });
    const calls = stubFetch([json(200, page([paid]))]);
    const u = userEvent.setup();
    renderWired(<InvoicesList initial={ok([I1])} {...ALL} />);
    await u.click(segmentButton('Paid'));
    await waitFor(() => expect(screen.getByText('INV-000003')).toBeInTheDocument());
    expect(registerRequests(calls)).toEqual([{ status: 'paid' }]);
    expect(headers()).toEqual(['Invoice', 'Customer', 'Paid', 'Total']);
    expect(screen.getByText('Lowest invoice number first', { selector: 'p' })).toBeInTheDocument();
    expect(cells('INV-000003')[2]).toBe(formatDate('2026-03-20T09:00:00Z', TZ));
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith('/invoices?status=paid', { scroll: false }));
  });

  it('10 (R14-2 via R16-2) " inv-0001 " sends q=INV-0001 with the segment; over 20 characters is cut (plant: send as typed → red)', async () => {
    const calls = stubFetch([json(200, page([], { tenant_has_rows: true })), json(200, page([], { tenant_has_rows: true }))]);
    const u = userEvent.setup();
    renderWired(<InvoicesList initial={ok([I1])} {...ALL} />);
    const box = screen.getByRole('searchbox', { name: 'Search by invoice number' });
    expect(box).toHaveAttribute('maxLength', '20');
    expect(box).toHaveAttribute('placeholder', 'Invoice number, e.g. INV-000123');
    await u.type(box, ' inv-0001 ');
    await settle();
    await waitFor(() => expect(screen.getByText('No invoice that is unpaid has a number starting with “INV-0001”.', { selector: 'p' })).toBeInTheDocument());
    expect(registerRequests(calls)).toEqual([{ status: 'unpaid', q: 'INV-0001' }]);
  });

  it('10b a settled search with a match speaks the count with the sent search (plant: drop the search suffix → red)', async () => {
    const calls = stubFetch([json(200, page([I1]))]);
    const u = userEvent.setup();
    renderWired(<InvoicesList initial={ok([I1, I2])} {...ALL} />);
    const said = textsOf(region());
    await u.type(screen.getByRole('searchbox', { name: 'Search by invoice number' }), 'inv-0001');
    await settle();
    await waitFor(() => expect(said.texts).toContain('1 unpaid invoice shown. Invoice number starts with “INV-0001”.'));
    said.stop();
    expect(registerRequests(calls)).toEqual([{ status: 'unpaid', q: 'INV-0001' }]);
  });

  it('11 the customer is {code} — {name}, a link to the customer only with canOpenCustomer (plant: link always → red for finance)', () => {
    const { unmount } = renderWired(<InvoicesList initial={ok([I1])} {...ALL} />);
    expect(within(screen.getByText('INV-000001').closest('tr')!).getByRole('link', { name: 'C-001 — Acme Ltd' })).toHaveAttribute('href', `/customers/${CUSTOMER.id}`);
    unmount();
    renderWired(<InvoicesList initial={ok([I1])} {...ALL} canOpenCustomer={false} />);
    expect(cells('INV-000001')[1]).toBe('C-001 — Acme Ltd');
    expect(screen.queryByRole('link', { name: 'C-001 — Acme Ltd' })).toBeNull();
  });

  it('the invoice number links to /invoices/{id} named "{number}, {code} — {name}" only with canOpenInvoice', () => {
    const { unmount } = renderWired(<InvoicesList initial={ok([I1])} {...ALL} />);
    expect(screen.getByRole('link', { name: 'INV-000001, C-001 — Acme Ltd' })).toHaveAttribute('href', `/invoices/${I1.id}`);
    unmount();
    renderWired(<InvoicesList initial={ok([I1])} {...ALL} canOpenInvoice={false} />);
    expect(screen.queryByRole('link', { name: /INV-000001/ })).toBeNull();
  });

  it('13′ status labels: Not due yet, Overdue, Credited in full on an issued row, an unknown status as served (plant: unknown → unpaid → red)', () => {
    renderWired(<InvoicesList initial={ok([I1, I2, inv(4, { credited_in_full: true }), inv(5, { status: 'disputed' })])} {...ALL} />);
    expect(cells('INV-000001')[2]).toBe('Not due yet');
    expect(cells('INV-000002')[2]).toBe('Overdue');
    expect(cells('INV-000004')[2]).toBe('Credited in full');
    expect(cells('INV-000005')[2]).toBe('disputed');
  });

  it('14 amounts go through renderMoney in the invoice’s currency, never raw (plant: render amount_due raw → red)', () => {
    renderWired(<InvoicesList initial={ok([I1])} {...ALL} />);
    expect(cells('INV-000001')[4]).toBe(renderMoney('1000.2500', 'GBP'));
    expect(cells('INV-000001')[4]).not.toBe('1000.2500');
    expect(document.body.textContent).not.toContain('1000.2500');
  });

  it('14b (FA-3) no Amount due on a credited-in-full issued row, whatever amount_due says (plant: show it unconditionally → red)', () => {
    renderWired(<InvoicesList initial={ok([inv(6, { credited_in_full: true, amount_due: '-5.0000' }), inv(7, { credited_in_full: true, amount_due: '0.0000' })])} {...ALL} />);
    expect(cells('INV-000006')[4]).toBe('');
    expect(cells('INV-000007')[4]).toBe('');
  });

  it('15 an empty workspace: noneYet, Go to shipments only with canListShipments, else the passive sentence and no link (plant: link for finance → red)', () => {
    const { unmount } = renderWired(<InvoicesList initial={ok([], { tenantHasRows: false })} {...ALL} />);
    expect(screen.getByText("No invoices issued yet. An invoice appears here when one is issued from a shipment's page.")).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to shipments' })).toHaveAttribute('href', '/fulfilments');
    unmount();
    renderWired(<InvoicesList initial={ok([], { tenantHasRows: false })} {...ALL} canListShipments={false} />);
    expect(screen.queryByRole('link', { name: 'Go to shipments' })).toBeNull();
    expect(screen.getByText("Invoices are issued from a shipment's page.")).toBeInTheDocument();
  });

  it('16 a segment that is empty in a workspace with invoices says its own sentence, never the first-run text (plant: first-run when tenant_has_rows is true → red)', () => {
    renderWired(<InvoicesList initial={ok([], { tenantHasRows: true })} {...ALL} />);
    expect(screen.getByText('Nothing is waiting to be paid.')).toBeInTheDocument();
    expect(screen.queryByText(/No invoices issued yet/)).toBeNull();
  });

  it('16 the other segments’ empty sentences', async () => {
    stubFetch([json(200, page([], { tenant_has_rows: true })), json(200, page([], { tenant_has_rows: true })), json(200, page([], { tenant_has_rows: true }))]);
    const u = userEvent.setup();
    renderWired(<InvoicesList initial={ok([I1])} {...ALL} />);
    await u.click(segmentButton('Paid'));
    expect(await screen.findByText('No invoices are marked paid.', { selector: 'p' })).toBeInTheDocument();
    await u.click(segmentButton('Credited'));
    expect(await screen.findByText('No invoices have been credited in full.', { selector: 'p' })).toBeInTheDocument();
    await u.click(segmentButton('Void'));
    expect(await screen.findByText('No invoices have been voided.', { selector: 'p' })).toBeInTheDocument();
  });

  it('16 a search with no match: noMatch, the INV- body only when the search does not start with INV-, and Clear search', async () => {
    stubFetch([json(200, page([], { tenant_has_rows: true })), json(200, page([], { tenant_has_rows: true }))]);
    const u = userEvent.setup();
    renderWired(<InvoicesList initial={ok([I1])} {...ALL} />);
    const box = screen.getByRole('searchbox');
    await u.type(box, 'x9');
    await settle();
    expect(await screen.findByText('Invoice numbers start with INV-.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clear search' })).toBeInTheDocument();
    await u.clear(box);
    await u.type(box, 'INV-9');
    await settle();
    await waitFor(() => expect(screen.getByText('No invoice that is unpaid has a number starting with “INV-9”.', { selector: 'p' })).toBeInTheDocument());
    expect(screen.queryByText('Invoice numbers start with INV-.')).toBeNull();
  });

  it('the Credited and Void segments show Issued and Total (and Credited), no Due and no Amount due; Credited settles as "credited in full" (R1-1; plant: the word "credited" → red)', async () => {
    const credited = inv(8, { credited_in_full: true, amount_credited: '1234.5000', amount_due: '0.0000' });
    stubFetch([json(200, page([credited])), json(200, page([inv(9, { status: 'void', amount_due: '99.0000' })]))]);
    const u = userEvent.setup();
    renderWired(<InvoicesList initial={ok([I1])} {...ALL} />);
    const said = textsOf(region());
    await u.click(segmentButton('Credited'));
    await waitFor(() => expect(screen.getByText('INV-000008')).toBeInTheDocument());
    await waitFor(() => expect(said.texts).toContain('1 invoice credited in full shown.'));
    said.stop();
    expect(headers()).toEqual(['Invoice', 'Customer', 'Issued', 'Total', 'Credited']);
    expect(cells('INV-000008')[4]).toBe(renderMoney('1234.5000', 'GBP'));
    await u.click(segmentButton('Void'));
    await waitFor(() => expect(screen.getByText('INV-000009')).toBeInTheDocument());
    expect(headers()).toEqual(['Invoice', 'Customer', 'Issued', 'Total']);
    expect(document.body.textContent).not.toContain(renderMoney('99.0000', 'GBP'));
  });

  it('Previous · Next: Next sends after=, Previous before=; the page sentence names the first and last invoice numbers, one number for a one-row page (plant: liveRange without the last number → red)', async () => {
    const calls = stubFetch([json(200, page([inv(1), inv(2)], { previous_cursor: 'p1' })), json(200, page([inv(3)], { next_cursor: 'n1' }))]);
    const u = userEvent.setup();
    renderWired(<InvoicesList initial={ok([inv(3)], { nextCursor: 'n1' })} {...ALL} />);
    const said = textsOf(region());
    await u.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(screen.getByText('INV-000001')).toBeInTheDocument());
    await waitFor(() => expect(said.texts).toContain('2 invoices shown, INV-000001 to INV-000002.'));
    await u.click(screen.getByRole('button', { name: 'Previous' }));
    await waitFor(() => expect(screen.getByText('INV-000003')).toBeInTheDocument());
    await waitFor(() => expect(said.texts).toContain('1 invoice shown, INV-000003.'));
    said.stop();
    expect(registerRequests(calls)).toEqual([{ status: 'unpaid', after: 'n1' }, { status: 'unpaid', before: 'p1' }]);
  });

  it('27 nothing on the register says available or in stock', () => {
    renderWired(<InvoicesList initial={ok([I1, I2])} {...ALL} />);
    // Each text node on its own: the whole body's textContent runs adjacent blocks together ("…availableNot paid"), which
    // would hide a whole word from \b (a plant that went green until this was per node).
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const texts: string[] = [];
    for (let n = walker.nextNode(); n !== null; n = walker.nextNode()) texts.push(n.textContent ?? '');
    expect(texts.length).toBeGreaterThan(0);
    expect(texts.filter((t) => /\bavailable\b|in stock/i.test(t))).toEqual([]);
  });
});
