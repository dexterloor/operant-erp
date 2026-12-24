import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }), usePathname: () => '/invoices/x' }));
import { leaveArrivalMessage, takeArrivalMessage } from '@/app/(app)/arrivalMessage';
import { InvoicePage } from '@/app/(app)/invoices/[id]/InvoicePage';
import type { Invoice, InvoiceLine } from '@/lib/api/sales';
import { formatDate, formatDateTime } from '@/lib/format/dates';
import { renderMoney } from '@/lib/format/money';
import type { InvoiceLinesLoad } from '@/lib/sales/invoices';
import { expectNoFileControl, json, page, renderWired, shownText, stubFetch, textsOf, TZ } from './harness';

// Invoices F-2a, the invoice page's client half (f2-fe-lead-design.md D-4, D-5 as revised, FA-3; §9 tests 21′, 22, 23, 24,
// 26, 27, 14b; UX keys 77, 80). h1 = the number with its status label beside it; the facts (Customer, Shipment, Issued, Due,
// Total, Credited only when not zero, Amount due only for Not due yet / Overdue, Paid and Recorded by only once paid); the
// read-only note and the status note; the lines, every quantity with the line's own unit for every viewer (R26-1). Each test names its plant.

afterEach(() => {
  vi.unstubAllGlobals();
});

const ITEM_A = 'c1b2c3d4-0000-4000-8000-000000000001';
const ITEM_B = 'c1b2c3d4-0000-4000-8000-000000000002';
const CUSTOMER = { id: 'c0b2c3d4-0000-4000-8000-000000000009', code: 'C-001', name: 'Acme Ltd' };
const SHIPMENT = { id: 'e1b2c3d4-0000-4000-8000-000000000003', fulfilment_number: 'FUL-000003' };
const I: Invoice = {
  id: 'a7b2c3d4-0000-4000-8000-000000000001',
  invoice_number: 'INV-000001',
  status: 'issued',
  total_amount: '1234.5000',
  currency_code: 'GBP',
  issued_at: '2026-03-04T11:00:00Z',
  due_at: '2026-04-03T11:00:00Z',
  paid_at: null,
  paid_by: null,
  fulfilment: SHIPMENT,
  customer: CUSTOMER,
  amount_credited: '0.0000',
  amount_due: '1234.5000',
  credited_in_full: false,
};
const line = (n: number, item: string, over: Partial<InvoiceLine> = {}): InvoiceLine => ({
  id: `a1b2c3d4-0000-4000-8000-00000000000${n}`,
  fulfilment_line: { id: `f${n}`, sales_order_line: { id: `s${n}`, line_number: n }, inventory_item: { id: item, sku: `SKU-${n}`, name: 'Widget' }, quantity: '2.000000' },
  inventory_item: { id: item, sku: `SKU-${n}`, name: 'Widget' },
  quantity_billed: '2.500000',
  unit_price: '10.0000',
  amount_billed: '25.0000',
  quantity_credited: '0.000000',
  amount_credited: '0.0000',
  unit_of_measure_code: item === ITEM_B ? 'KG' : 'EA',
  ...over,
});
const LINES = [line(1, ITEM_A), line(2, ITEM_B, { quantity_billed: '7.000000', amount_billed: '70.0000' })];
const loaded: InvoiceLinesLoad = { kind: 'ok', lines: LINES };
// Invoices F-2d: `canVoid` defaults to false on the page; these F-2a tests pass it explicitly (Void's own tests are invoice-void.test.tsx).
const show = (over: { invoice?: Partial<Invoice>; lines?: InvoiceLinesLoad; canOpenItem?: boolean; canOpenCustomer?: boolean; canOpenShipment?: boolean; canVoid?: boolean } = {}) =>
  renderWired(<InvoicePage invoice={{ ...I, ...over.invoice }} lines={over.lines ?? loaded} canOpenItem={over.canOpenItem ?? true} canOpenCustomer={over.canOpenCustomer ?? true} canOpenShipment={over.canOpenShipment ?? true} canVoid={over.canVoid ?? false} />);
const fact = (label: string) => {
  const dt = [...document.querySelectorAll('dt')].find((d) => d.textContent === label);
  return dt ? (dt.nextElementSibling as HTMLElement).textContent : null;
};
const headers = () => screen.getAllByRole('columnheader').map((h) => h.textContent);
const rows = () => [...document.querySelectorAll('tbody tr')] as HTMLElement[];
const linesSection = () => screen.getByRole('heading', { level: 2, name: 'Lines' }).closest('section')!;

describe('/invoices/[id] — the invoice page (UX key 80)', () => {
  it('S-2 (csv-export-sec.md): no control exports, downloads or prints', () => {
    show({ canVoid: true });
    expectNoFileControl();
  });

  it('21 h1 is the number, the status label beside it; Customer · Shipment · Issued · Due · Total · Amount due; the read-only note; no button', () => {
    show();
    expect(screen.getByRole('heading', { level: 1, name: 'INV-000001' })).toBeInTheDocument();
    expect(screen.getByText('Not due yet')).toBeInTheDocument();
    expect(fact('Customer')).toBe('C-001 — Acme Ltd');
    expect(fact('Shipment')).toBe('FUL-000003');
    expect(fact('Issued')).toBe(formatDateTime(I.issued_at, TZ));
    expect(fact('Due')).toBe(formatDateTime(I.due_at, TZ));
    expect(fact('Total')).toBe(renderMoney('1234.5000', 'GBP'));
    expect(fact('Amount due')).toBe(renderMoney('1234.5000', 'GBP'));
    expect(fact('Credited')).toBeNull();
    expect(fact('Paid')).toBeNull();
    expect(screen.getByText("An invoice can't be changed or deleted.")).toBeInTheDocument();
    expect(screen.getByText(`Not paid yet. It's due ${formatDateTime(I.due_at, TZ)}.`)).toBeInTheDocument();
    expect(screen.queryAllByRole('button')).toEqual([]);
  });

  it('12 / 11 the shipment links to /fulfilments/{id} only with canOpenShipment; the customer to /customers/{id} only with canOpenCustomer (plants: link always → red for finance)', () => {
    const { unmount } = show();
    expect(screen.getByRole('link', { name: 'FUL-000003' })).toHaveAttribute('href', `/fulfilments/${SHIPMENT.id}`);
    expect(screen.getByRole('link', { name: 'C-001 — Acme Ltd' })).toHaveAttribute('href', `/customers/${CUSTOMER.id}`);
    unmount();
    show({ canOpenShipment: false, canOpenCustomer: false, canOpenItem: false });
    expect(screen.queryByRole('link', { name: 'FUL-000003' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'C-001 — Acme Ltd' })).toBeNull();
    expect(fact('Shipment')).toBe('FUL-000003');
  });

  it('21′ Paid and Recorded by only once paid; never paid_by while paid_at is null (plant: show paid_by with paid_at null → red)', () => {
    const { unmount } = show({ invoice: { paid_by: { id: 'u', display_name: 'Fiona Finance' } } });
    expect(fact('Recorded by')).toBeNull();
    expect(screen.queryByText('Fiona Finance')).toBeNull();
    unmount();
    show({ invoice: { status: 'paid', paid_at: '2026-03-20T09:00:00Z', paid_by: { id: 'u', display_name: 'Fiona Finance' } } });
    expect(screen.getByText('Paid', { selector: 'header span' })).toBeInTheDocument();
    expect(fact('Paid')).toBe(formatDateTime('2026-03-20T09:00:00Z', TZ));
    expect(fact('Recorded by')).toBe('Fiona Finance');
    expect(fact('Amount due')).toBeNull();
    expect(screen.getByText(`Marked paid on ${formatDate('2026-03-20T09:00:00Z', TZ)} by Fiona Finance.`)).toBeInTheDocument();
    // Invoices F-2d (the F-2a D-1 carry, f2a-commit-red.md Info-2): notePaidNoVoid follows notePaid for a VoidInvoice holder
    // only. Here the viewer may not void: absent. Its presence for a holder is asserted below and per seat in test 6's Void
    // block (invoices-server.test.tsx). Plant: drop the note → the presence assertion below is red.
    expect(screen.queryByText(/A paid invoice can't be voided/)).toBeNull();
  });

  it('21′ (F-2d) a VoidInvoice holder on a paid invoice: notePaid, then notePaidNoVoid, and no Void invoice button (plant: drop the note → red)', () => {
    show({ canVoid: true, invoice: { status: 'paid', paid_at: '2026-03-20T09:00:00Z', paid_by: { id: 'u', display_name: 'Fiona Finance' } } });
    const notes = [...document.querySelectorAll('p')].map((p) => p.textContent);
    const paidAt = notes.indexOf(`Marked paid on ${formatDate('2026-03-20T09:00:00Z', TZ)} by Fiona Finance.`);
    expect(paidAt).toBeGreaterThanOrEqual(0);
    expect(notes[paidAt + 1]).toBe("A paid invoice can't be voided. If its payment is reversed, only an owner can void it.");
    expect(screen.queryByRole('button', { name: 'Void invoice' })).toBeNull();
  });

  it('21′ Credited only when amount_credited is not zero, and the partly-credited note after the due note', () => {
    show({ invoice: { status: 'overdue', amount_credited: '200.0000', amount_due: '1034.5000' }, lines: { kind: 'ok', lines: [line(1, ITEM_A, { quantity_credited: '0.500000', amount_credited: '5.0000' })] } });
    expect(screen.getByText('Overdue')).toBeInTheDocument();
    expect(fact('Credited')).toBe(renderMoney('200.0000', 'GBP'));
    expect(fact('Amount due')).toBe(renderMoney('1034.5000', 'GBP'));
    expect(screen.getByText(`Not paid, and overdue: it was due ${formatDateTime(I.due_at, TZ)}.`)).toBeInTheDocument();
    expect(screen.getByText(`${renderMoney('200.0000', 'GBP')} of it has been credited, so less is now due.`)).toBeInTheDocument();
    expect(headers()).toEqual(['Order line', 'Item', 'Quantity', 'Unit price (GBP)', 'Amount', 'Credited', 'Credited amount']);
    expect(shownText(within(rows()[0]!).getAllByRole('cell')[5]!)).toBe('0.5 EA');
  });

  it('14b (FA-3) a void invoice and a credited-in-full one show no Amount due, whatever amount_due says (plant: key on the served status → red)', () => {
    const { unmount } = show({ invoice: { status: 'void', amount_due: '99.0000' } });
    expect(fact('Amount due')).toBeNull();
    expect(screen.getByText("This invoice was voided. It no longer bills anything, and its number isn't used again.")).toBeInTheDocument();
    unmount();
    for (const due of ['-5.0000', '0.0000']) {
      const r = show({ invoice: { status: 'issued', credited_in_full: true, amount_credited: '1234.5000', amount_due: due } });
      expect(fact('Amount due')).toBeNull();
      expect(screen.getByText('Credited in full')).toBeInTheDocument();
      expect(screen.getByText("It's been credited in full, so nothing is owed on it. It can't be marked paid or voided.")).toBeInTheDocument();
      r.unmount();
    }
  });

  it('an unknown served status renders as served, with no status note', () => {
    show({ invoice: { status: 'disputed' } });
    expect(screen.getByText('disputed')).toBeInTheDocument();
    expect(screen.queryByText(/Not paid yet|overdue|Marked paid|voided/)).toBeNull();
  });

  const OLD_NOTE = "Quantities aren't shown, because showing their units needs the View items permission.";
  const itemLinks = () => [...document.querySelectorAll('a')].map((a) => a.getAttribute('href') ?? '').filter((h) => h.startsWith('/items/'));

  it('22 (R26-1) with canOpenItem: Order line · Item (a link) · Quantity (with its unit, spoken) · Unit price (GBP) · Amount, in served order', () => {
    show();
    expect(headers()).toEqual(['Order line', 'Item', 'Quantity', 'Unit price (GBP)', 'Amount']);
    const [a, b] = rows().map((r) => within(r).getAllByRole('cell'));
    expect(a![0]!.textContent).toBe('1');
    expect(within(a![1]!).getByRole('link', { name: 'SKU-1 — Widget' })).toHaveAttribute('href', `/items/${ITEM_A}`);
    expect(shownText(a![2]!)).toBe('2.5 EA');
    expect(a![3]!.textContent).toBe(renderMoney('10.0000', 'GBP'));
    expect(a![4]!.textContent).toBe(renderMoney('25.0000', 'GBP'));
    expect(shownText(b![2]!)).toBe('7 KG');
    expect(screen.queryByText(OLD_NOTE)).toBeNull();
  });

  // N-5, N-7. Plants: show Quantity only when canOpenItem → red; always draw the link → red.
  it('23 (R26-1) without canOpenItem (finance): the same columns and quantities, the item as text, no item link, no note', () => {
    show({ canOpenItem: false });
    expect(headers()).toEqual(['Order line', 'Item', 'Quantity', 'Unit price (GBP)', 'Amount']);
    const [a, b] = rows().map((r) => within(r).getAllByRole('cell'));
    expect(shownText(a![2]!)).toBe('2.5 EA');
    expect(shownText(b![2]!)).toBe('7 KG');
    expect(a![1]!.textContent).toBe('SKU-1 — Widget');
    expect(itemLinks()).toEqual([]);
    expect(screen.queryByText(OLD_NOTE)).toBeNull();
    expect(linesSection().textContent).toContain(renderMoney('70.0000', 'GBP'));
  });

  // N-6. Plants: hide Credited unless canOpenItem → red; draw the bare number → red.
  it('23b finance, an invoice with a credit: all seven columns, the credited quantity with its unit, spoken', () => {
    show({ canOpenItem: false, invoice: { amount_credited: '5.0000', amount_due: '1229.5000' }, lines: { kind: 'ok', lines: [line(1, ITEM_A, { quantity_credited: '0.500000', amount_credited: '5.0000' })] } });
    expect(headers()).toEqual(['Order line', 'Item', 'Quantity', 'Unit price (GBP)', 'Amount', 'Credited', 'Credited amount']);
    const credited = within(rows()[0]!).getAllByRole('cell')[5]!;
    expect(shownText(credited)).toBe('0.5 EA');
    expect(credited.querySelector('.visually-hidden')?.textContent).toBeTruthy();
  });

  // N-4. The server cannot send this. It only tells 'read from the line' from 'looked up by item'.
  // Plant: look the unit up by item id → red.
  it('23c two lines of the same item with different codes: each shows its own, in Quantity and in Credited', () => {
    show({
      invoice: { amount_credited: '5.0000', amount_due: '1229.5000' },
      lines: { kind: 'ok', lines: [line(1, ITEM_A, { quantity_credited: '1.000000', unit_of_measure_code: 'EA' }), line(2, ITEM_A, { quantity_credited: '1.000000', unit_of_measure_code: 'BOX' })] },
    });
    const cells = rows().map((r) => within(r).getAllByRole('cell'));
    expect(cells.map((c) => [shownText(c[2]!), shownText(c[5]!)])).toEqual([
      ['2.5 EA', '1 EA'],
      ['2.5 BOX', '1 BOX'],
    ]);
  });

  // N-3: canOpenItem is true and the two items differ. Plant: restore the item join in the browser read → red.
  it('24 a lines failure: the section’s region error with Retry; the facts stay; Retry re-reads the lines only and shows them, and focus moves to the Lines heading (FE-D1; plants: throw → red; drop the focusWasLost line → red)', async () => {
    const calls = stubFetch([json(200, page(LINES))]);
    show({ canOpenItem: true, lines: { kind: 'server-error' } });
    expect(fact('Total')).toBe(renderMoney('1234.5000', 'GBP'));
    expect(within(linesSection()).getByText("This invoice's lines couldn't be loaded.")).toBeInTheDocument();
    expect(within(linesSection()).getByRole('heading', { name: 'Something went wrong on our side.' })).toBeInTheDocument();
    await userEvent.setup().click(within(linesSection()).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(headers()).toEqual(['Order line', 'Item', 'Quantity', 'Unit price (GBP)', 'Amount']));
    // FE-D1: the Retry button is gone from under focus; focus lands on the section's heading, never the page body.
    expect(screen.getByRole('heading', { level: 2, name: 'Lines' })).toHaveFocus();
    expect(calls.map((c) => `${c.method} ${new URL(c.url, 'http://localhost').pathname}`)).toEqual([`GET /bff/api/invoices/${I.id}/lines`]);
  });

  it('24b a 401 on Retry commits nothing: the section keeps its could-not-reach error while the caller navigates (plant: commit the session-ended answer → red)', async () => {
    stubFetch([new Response(JSON.stringify({ type: 'urn:erp:bff:session-ended', title: 'x', status: 401 }), { status: 401, headers: { 'content-type': 'application/problem+json' } })]);
    show({ lines: { kind: 'unreachable' } });
    await userEvent.setup().click(within(linesSection()).getByRole('button', { name: 'Retry' }));
    // The read has answered once Retry is no longer busy (in both the fix and the plant the button is back, idle).
    await waitFor(() => expect(within(linesSection()).getByRole('button', { name: /Retry/ })).not.toHaveAttribute('aria-busy'));
    expect(within(linesSection()).getByRole('heading', { name: "We couldn't reach the server." })).toBeInTheDocument();
    expect(within(linesSection()).queryByRole('heading', { name: 'Something went wrong on our side.' })).toBeNull();
  });

  it('25 an unreachable lines read is the section’s failure (could not reach), with no table', () => {
    show({ lines: { kind: 'unreachable' } });
    expect(within(linesSection()).getByRole('heading', { name: "We couldn't reach the server." })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Quantity' })).toBeNull();
  });

  it('26 no sales-order fact, no issued-by fact, no credit-note list (plant: render the shipment’s order → red)', () => {
    show();
    const labels = [...document.querySelectorAll('dt')].map((d) => d.textContent);
    expect(labels).toEqual(['Customer', 'Shipment', 'Issued', 'Due', 'Total', 'Amount due']);
    expect(document.body.textContent).not.toMatch(/Sales order|Issued by|Credit note/);
  });

  it('27 nothing on the invoice page says available or in stock', () => {
    show({ invoice: { status: 'overdue', amount_credited: '1.0000' } });
    // Each text node on its own: the whole body's textContent runs adjacent blocks together ("…availableNot paid"), which
    // would hide a whole word from \b (a plant that went green until this was per node).
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const texts: string[] = [];
    for (let n = walker.nextNode(); n !== null; n = walker.nextNode()) texts.push(n.textContent ?? '');
    expect(texts.length).toBeGreaterThan(0);
    expect(texts.filter((t) => /\bavailable\b|in stock/i.test(t))).toEqual([]);
  });
});

// Invoices F-2b test 35′ (the invoice page's half): Issue invoice leaves `ISSUE_INVOICE.after` (number only) for the new
// invoice's page; that page's polite region, mounted empty, speaks it once, and a later mount says nothing.
describe('/invoices/[id] — the message Issue invoice leaves (F-2b, 35′)', () => {
  // Plant: drop `useArrivalMessage` from InvoicePage → red (the region never speaks).
  it('35′ the region is empty at mount, then holds "INV-000001 was issued." once; a second mount says nothing; a message for another invoice is not spoken', async () => {
    takeArrivalMessage('');
    leaveArrivalMessage(`/invoices/${I.id}`, 'INV-000001 was issued.');
    const first = show();
    const status = document.querySelector('[role="status"]') as HTMLElement;
    const seen = textsOf(status);
    await waitFor(() => expect(status.textContent).toBe('INV-000001 was issued.'));
    seen.stop();
    expect(seen.texts).toEqual(['', 'INV-000001 was issued.']);
    first.unmount();
    show();
    await new Promise((r) => setTimeout(r, 20));
    expect(document.querySelector('[role="status"]')!.textContent).toBe('');
  });

  it('35′ a message left for another invoice is not spoken here', async () => {
    takeArrivalMessage('');
    leaveArrivalMessage('/invoices/a7b2c3d4-0000-4000-8000-0000000000ff', 'INV-000999 was issued.');
    show();
    await new Promise((r) => setTimeout(r, 20));
    expect(document.querySelector('[role="status"]')!.textContent).toBe('');
  });
});
