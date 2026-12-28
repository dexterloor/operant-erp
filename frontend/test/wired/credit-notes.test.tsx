import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }), usePathname: () => '/credit-notes' }));
import { SEARCH_SETTLE_MS } from '@/app/(app)/ArchivableList';
import { CreditNotesList } from '@/app/(app)/credit-notes/CreditNotesList';
import { CreditNotePage } from '@/app/(app)/credit-notes/[id]/CreditNotePage';
import { InvoicePage } from '@/app/(app)/invoices/[id]/InvoicePage';
import type { PageHistory } from '@/app/(app)/HistorySection';
import { ReturnPage } from '@/app/(app)/sales-returns/[id]/ReturnPage';
import type { CreditNote, Invoice, SalesReturn } from '@/lib/api/sales';
import type { HistoryRow } from '@/lib/audit/load';
import { formatDateTime } from '@/lib/format/dates';
import { renderMoney } from '@/lib/format/money';
import { toInvoiceCreditNoteRow } from '@/lib/sales/creditNotes';
import { expectNoFileControl, json, page as wirePage, renderWired, shownText, stubFetch, TZ, VIEWER_ID } from './harness';

// Credit family F-3c, the client halves (f3-fe-lead-design.md D-11, D-12, D-13, R-7; §9 tests 32–36; UX keys 90, 93 R1, 97 R1,
// 98, 99 R1). Every fixture is a shape the server can serve (R-9). Each test names its plant.

afterEach(() => {
  vi.unstubAllGlobals();
});

const ITEM_A = 'c1b2c3d4-0000-4000-8000-000000000001';
const RET = { id: 'b7b2c3d4-0000-4000-8000-000000000001', sales_return_number: 'RET-000001' };
const INV = { id: 'a7b2c3d4-0000-4000-8000-000000000001', invoice_number: 'INV-000001' };
const CUSTOMER = { id: 'c5b2c3d4-0000-4000-8000-000000000001', code: 'NW-01', name: 'Northwind' };
const C: CreditNote = {
  id: 'c9b2c3d4-0000-4000-8000-000000000001',
  credit_note_number: 'CN-000001',
  reason: 'goods_returned',
  invoice: INV,
  sales_return: RET,
  currency_code: 'GBP',
  total_amount: '987.6500',
  issued_at: '2026-03-06T09:00:00Z',
  issued_by: { id: 'u1', display_name: 'Fiona' },
  customer: CUSTOMER,
  lines: [
    {
      id: 'l1',
      fulfilment_line: { id: 'fl1', sales_order_line: { id: 'sol1', line_number: 4 }, inventory_item: { id: ITEM_A, sku: 'SKU-1', name: 'Bolt' }, quantity: '9.000000' },
      inventory_item: { id: ITEM_A, sku: 'SKU-1', name: 'Bolt' },
      quantity: '2.500000',
      amount: '25.4300',
      unit_of_measure_code: 'EA',
      return_decisions: [{ id: 'd1', kind: 'same', quantity: '7.750000' }],
    },
  ],
};
const ADJ: CreditNote = { ...C, id: 'c9b2c3d4-0000-4000-8000-000000000002', credit_note_number: 'CN-000002', reason: 'short_shipped', sales_return: null, total_amount: '12.0000' };
const page = <T,>(items: T[]) => ({ kind: 'ok' as const, items, nextCursor: null, previousCursor: null, tenantHasRows: true });
const headers = () => screen.getAllByRole('columnheader').map((h) => h.textContent);
const fact = (label: string) => {
  const dt = [...document.querySelectorAll('dt')].find((d) => d.textContent === label);
  return dt ? (dt.nextElementSibling as HTMLElement).textContent : null;
};

const list = (over: Partial<Parameters<typeof CreditNotesList>[0]> = {}) => renderWired(<CreditNotesList initial={page([C, ADJ])} canOpenCreditNote canOpenCustomer canOpenInvoice canOpenReturn canListReturns {...over} />);

describe('/credit-notes — the register in the browser (tests 32, 34)', () => {
  it('columns, links, the reason labels, the total through renderMoney, None for a credit without a return (plant: show the raw total → red)', () => {
    list();
    expect(headers()).toEqual(['Credit note', 'Customer', 'Invoice', 'Return', 'Reason', 'Issued', 'Total']);
    expect(screen.getByRole('link', { name: 'CN-000001, crediting INV-000001' }).getAttribute('href')).toBe(`/credit-notes/${C.id}`);
    expect(screen.getAllByRole('link', { name: 'INV-000001' })[0]!.getAttribute('href')).toBe(`/invoices/${INV.id}`);
    expect(screen.getByRole('link', { name: 'RET-000001' }).getAttribute('href')).toBe(`/sales-returns/${RET.id}`);
    const table = screen.getByRole('table');
    expect(within(table).getByText('Goods returned')).toBeTruthy();
    expect(within(table).getByText('Not received')).toBeTruthy();
    expect(within(table).getByText('None: no goods came back')).toBeTruthy();
    expect(within(table).getByText(renderMoney('987.6500', 'GBP'))).toBeTruthy();
    expect(table.textContent).not.toContain('987.6500');
  });

  it('links only for their gates: plain text otherwise (plant: link the return always → red)', () => {
    list({ canOpenCreditNote: false, canOpenCustomer: false, canOpenInvoice: false, canOpenReturn: false });
    expect(screen.queryAllByRole('link')).toEqual([]);
    expect(screen.getByText('CN-000001')).toBeTruthy();
    expect(screen.getByText('RET-000001')).toBeTruthy();
  });

  // Plants: show the name alone → red; always link the customer → red; read an absent customer → red.
  it('each row names its customer by code and name, so two with one name differ; a link only with canOpenCustomer; an empty cell when an older API served none', () => {
    const TWIN = { id: 'c5b2c3d4-0000-4000-8000-000000000002', code: 'NW-02', name: 'Northwind' };
    const at = (n: number) => within(screen.getAllByRole('row')[n]!).getAllByRole('cell')[1]!.textContent;
    const rows = page([C, { ...C, ...{ id: 'c9b2c3d4-0000-4000-8000-000000000003', credit_note_number: 'CN-000003' }, customer: TWIN }, { ...C, id: 'older', customer: undefined }]);
    const { unmount } = list({ initial: rows });
    expect([at(1), at(2), at(3)]).toEqual(['NW-01 — Northwind', 'NW-02 — Northwind', '']);
    expect(screen.getByRole('link', { name: 'NW-01 — Northwind' }).getAttribute('href')).toBe(`/customers/${CUSTOMER.id}`);
    expect(screen.getByRole('link', { name: 'NW-02 — Northwind' }).getAttribute('href')).toBe(`/customers/${TWIN.id}`);
    unmount();
    list({ initial: rows, canOpenCustomer: false });
    expect(screen.queryByRole('link', { name: /Northwind/ })).toBeNull();
    expect(at(1)).toBe('NW-01 — Northwind');
  });

  it('an unknown served reason shows as served (plant: map it to Goods returned → red)', () => {
    list({ initial: page([{ ...C, reason: 'price_dispute' }]) });
    expect(within(screen.getByRole('table')).getByText('price_dispute')).toBeTruthy();
  });

  // F-3d test 37c (BN-6): IssueCreditNote is wired, so the first run names where credit notes come from.
  it('first run: noneYet, then Go to returns for canListReturns, else noneYetPassive (plant: leave noneYetBeforeIssue → red)', () => {
    const empty = { kind: 'ok' as const, items: [] as CreditNote[], nextCursor: null, previousCursor: null, tenantHasRows: false };
    const a = list({ initial: empty, canListReturns: true });
    expect(screen.getByText("No credit notes issued yet. A credit note is issued from a return's page.")).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Go to returns' }).getAttribute('href')).toBe('/sales-returns');
    expect(screen.queryByText("Credit notes are issued from a return's page.")).toBeNull();
    a.unmount();
    list({ initial: empty, canListReturns: false });
    expect(screen.getByText("No credit notes issued yet. A credit note is issued from a return's page.")).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Go to returns' })).toBeNull();
    expect(screen.getByText("Credit notes are issued from a return's page.")).toBeTruthy();
  });

  it('" cn-0001 " sends q=CN-0001 on the bff path; no match says so (plant: send as typed → red)', async () => {
    const calls = stubFetch([json(200, wirePage([], { tenant_has_rows: true }))]);
    const u = userEvent.setup();
    list();
    const box = screen.getByRole('searchbox', { name: 'Search by credit note number' });
    expect(box).toHaveAttribute('maxLength', '20');
    await u.type(box, ' cn-0001 ');
    await act(() => new Promise((r) => setTimeout(r, SEARCH_SETTLE_MS + 100)));
    await waitFor(() => expect(screen.getByText('No credit note number starts with “CN-0001”.', { selector: 'p' })).toBeInTheDocument());
    const reqs = calls.filter((c) => c.method === 'GET').map((c) => new URL(c.url, 'http://localhost'));
    expect(reqs.map((r) => [r.pathname, Object.fromEntries(r.searchParams)])).toEqual([['/bff/api/credit-notes', { q: 'CN-0001' }]]);
  });
});

const creditNotePage = (c: CreditNote, canOpenItem = true, over: Partial<Parameters<typeof CreditNotePage>[0]> = {}) =>
  renderWired(<CreditNotePage creditNote={c} canOpenItem={canOpenItem} canOpenInvoice canOpenReturn {...over} />);

describe('/credit-notes/[id] — the credit-note page in the browser (test 33)', () => {
  it('S-2 (csv-export-sec.md): no control exports, downloads or prints', () => {
    renderWired(<CreditNotePage creditNote={C} canOpenItem canOpenInvoice canOpenReturn />);
    expectNoFileControl();
  });

  it('the facts: number as h1, invoice and return links, reason, issued by, total through renderMoney; the effect and read-only notes', () => {
    creditNotePage(C);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('CN-000001');
    expect(screen.getByRole('link', { name: 'INV-000001' }).getAttribute('href')).toBe(`/invoices/${INV.id}`);
    expect(screen.getByRole('link', { name: 'RET-000001' }).getAttribute('href')).toBe(`/sales-returns/${RET.id}`);
    expect(fact('Reason')).toBe('Goods returned');
    expect(fact('Issued by')).toBe('Fiona');
    expect(fact('Total')).toBe(renderMoney('987.6500', 'GBP'));
    expect(screen.getByText(`It lowers what INV-000001 bills by ${renderMoney('987.6500', 'GBP')}.`)).toBeTruthy();
    expect(screen.getByText("A credit note can't be changed, deleted or undone.")).toBeTruthy();
    expect(screen.queryByText(/No goods came back/)).toBeNull();
  });

  // Plants: show the name alone → red; always link it → red; draw the fact when it isn't served → red.
  it('the customer by code and name is the first fact; a link only with canOpenCustomer; no such fact when an older API served none', () => {
    const facts = () => [...document.querySelectorAll('dt')].map((d) => d.textContent);
    const a = creditNotePage(C, true, { canOpenCustomer: true });
    expect(facts().slice(0, 2)).toEqual(['Customer', 'Invoice']);
    expect(screen.getByRole('link', { name: 'NW-01 — Northwind' }).getAttribute('href')).toBe(`/customers/${CUSTOMER.id}`);
    a.unmount();
    const b = creditNotePage(C);
    expect(screen.queryByRole('link', { name: /Northwind/ })).toBeNull();
    expect(screen.getByText('NW-01 — Northwind')).toBeTruthy();
    b.unmount();
    creditNotePage({ ...C, customer: undefined });
    expect(facts()[0]).toBe('Invoice');
  });

  it('a credit without a return: the Return fact says so and the adjustment note shows (plant: drop noteAdjustment → red)', () => {
    creditNotePage(ADJ);
    expect(fact('Return')).toBe('None: credited without a return');
    expect(fact('Reason')).toBe('Not received');
    expect(screen.getByText('No goods came back for this credit: it was issued without a return, and moved no stock.')).toBeTruthy();
  });

  it('lines for a GetItem holder: order line, item link, credited quantity with unit, amount through renderMoney; no return decisions, no shipped quantity', () => {
    creditNotePage(C);
    expect(headers()).toEqual(['Order line', 'Item', 'Credited', 'Amount']);
    const row = document.querySelector('tbody tr') as HTMLElement;
    expect(row.textContent).toContain('4');
    expect(within(row).getByRole('link', { name: 'SKU-1 — Bolt' }).getAttribute('href')).toBe(`/items/${ITEM_A}`);
    expect(row.textContent).toContain('2.5');
    expect(row.textContent).toContain('EA');
    expect(row.textContent).toContain(renderMoney('25.4300', 'GBP'));
    // return_decisions (7.75) and the shipped quantity (9) never render (F3-R1, R-25).
    expect(document.body.textContent).not.toMatch(/7\.75|\b9\b/);
  });

  const lineCells = () => [...document.querySelectorAll('tbody tr')].map((r) => within(r as HTMLElement).getAllByRole('cell'));

  // R27-1. Plants: show Credited only when canOpenItem → red; always draw the item link → red.
  it('finance (no GetItem): the same columns, the credited quantity with its unit, the amount as before, the item as text, no note', () => {
    creditNotePage(C, false);
    expect(headers()).toEqual(['Order line', 'Item', 'Credited', 'Amount']);
    const cells = lineCells()[0]!;
    expect(shownText(cells[2]!)).toBe('2.5 EA');
    expect(cells[2]!.querySelector('.visually-hidden')?.textContent).toBeTruthy();
    expect(cells[3]!.textContent).toBe(renderMoney('25.4300', 'GBP'));
    expect(cells[1]!.textContent).toBe('SKU-1 — Bolt');
    expect(document.querySelector('a[href^="/items/"]')).toBeNull();
    expect(screen.queryByText("Quantities aren't shown, because showing their units needs the View items permission.")).toBeNull();
  });

  // The server can't send two codes for one item: this only tells "read from the line" from "looked up by item".
  // Plant: take the unit from the first line with the same item → red.
  it('two lines of the same item with different codes: each shows its own', () => {
    creditNotePage({ ...C, lines: [C.lines[0]!, { ...C.lines[0]!, id: 'l2', quantity: '3.000000', unit_of_measure_code: 'BOX' }] }, false);
    expect(lineCells().map((c) => shownText(c[2]!))).toEqual(['2.5 EA', '3 BOX']);
  });

  it('links only for their gates (plant: invoice link without INVOICE_GATES → red)', () => {
    creditNotePage(C, true, { canOpenInvoice: false, canOpenReturn: false });
    expect(screen.queryByRole('link', { name: 'INV-000001' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'RET-000001' })).toBeNull();
    expect(fact('Invoice')).toBe('INV-000001');
    expect(fact('Return')).toBe('RET-000001');
  });
});

const SR: SalesReturn = {
  id: RET.id,
  sales_return_number: RET.sales_return_number,
  reason: 'defective',
  returned_at: '2026-03-05T11:00:00Z',
  fulfilment: { id: 'e1b2c3d4-0000-4000-8000-000000000003', fulfilment_number: 'FUL-000003' },
  invoice: INV,
  credit_target: null,
  deducts: false,
  recorded_by: { id: 'u1', display_name: 'Wanda' },
  created_at: '2026-03-05T11:00:00Z',
  lines: [],
};
const returnPage = (over: Partial<Parameters<typeof ReturnPage>[0]> = {}) =>
  renderWired(<ReturnPage salesReturn={SR} canOpenItem={false} canOpenShipment canOpenInvoice creditNotes={page([{ id: C.id, number: 'CN-000001', reason: 'goods_returned', issuedAt: C.issued_at }])} canOpenCreditNote {...over} />);

describe('a credit note’s History', () => {
  const DECISION = "Recorded or undid a decision on whether a return's goods were units already credited without a return";
  const AT = '2026-03-09T10:00:00Z';
  const row = (n: number, event: string, at: string, who = { id: 'u1', display_name: 'Fiona' }): HistoryRow => ({ id: `r${n}`, occurred_at: at, event_type: `credit_note.${event}`, actor: who, who: who.display_name, subject_type: 'credit_note', subject_id: ADJ.id, expected_date_change: null, note: null });
  const history: PageHistory = {
    subject: { type: 'credit_note', id: ADJ.id },
    load: { kind: 'ok', items: [row(3, 'return_decided', AT, { id: VIEWER_ID, display_name: 'Me Myself' }), row(2, 'return_decided', AT), row(1, 'issued', ADJ.issued_at)], nextCursor: null, previousCursor: null },
    readId: 'read-1',
    viewerId: VIEWER_ID,
  };
  const show = (h: PageHistory | null) => renderWired(<CreditNotePage creditNote={ADJ} canOpenItem canOpenInvoice canOpenReturn history={h} />);

  // Plants: put it above the lines → red; leave the decisions out → red; sort them → red.
  it('last on the page: what it lists, then each event as served, two of them at one time', async () => {
    const calls = stubFetch([]);
    const { container } = show(history);
    const heading = screen.getByRole('heading', { level: 2, name: 'History' });
    const [lines, events] = screen.getAllByRole('table');
    expect(lines!.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText(/^This shows when this credit note was issued/)).toBeInTheDocument();
    expect(within(events!).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell').map((c) => c.textContent))).toEqual([
      [formatDateTime(AT, TZ), DECISION, 'Me Myself (you)'],
      [formatDateTime(AT, TZ), DECISION, 'Fiona'],
      [formatDateTime(ADJ.issued_at, TZ), 'Issued a credit note', 'Fiona'],
    ]);
    // The decision's own details stay out of the page (F3-R1).
    expect(shownText(container)).not.toContain('7.75');
    expect(calls).toEqual([]);
    expect((await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })).violations).toEqual([]);
  });

  it('given none: no section (plant: show it always → red)', () => {
    show(null);
    expect(screen.queryByRole('heading', { name: 'History' })).toBeNull();
  });
});

describe('the return page’s Credit notes section (test 35′; R-7: no money)', () => {
  it('heading, caption, Credit note · Reason · Issued; the number links for CREDIT_NOTE_GATES; no total, no currency (plant: a Total column → red)', () => {
    returnPage();
    const section = screen.getByRole('heading', { name: 'Credit notes for this return' }).closest('section') ?? document.body;
    expect(screen.getByText('Newest credit note first')).toBeTruthy();
    const table = within(section as HTMLElement).getAllByRole('table').at(-1)!;
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Credit note', 'Reason', 'Issued']);
    expect(within(table).getByRole('link', { name: 'CN-000001' }).getAttribute('href')).toBe(`/credit-notes/${C.id}`);
    expect(within(table).getByText('Goods returned')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/GBP|£|987/);
  });
  it('the number is plain without CREDIT_NOTE_GATES; an empty list says none was issued; no section when not passed', () => {
    const { unmount } = returnPage({ canOpenCreditNote: false });
    expect(screen.queryByRole('link', { name: 'CN-000001' })).toBeNull();
    unmount();
    const r2 = returnPage({ creditNotes: { kind: 'ok', items: [], nextCursor: null, previousCursor: null, tenantHasRows: true } });
    expect(screen.getByText('No credit note has been issued for this return.')).toBeTruthy();
    r2.unmount();
    returnPage({ creditNotes: null });
    expect(screen.queryByText('Credit notes for this return')).toBeNull();
  });
  it('a failed read is the section’s own region error', () => {
    returnPage({ creditNotes: { kind: 'server-error' } });
    expect(screen.getByText("This return's credit notes couldn't be loaded.")).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('RET-000001');
  });
});

const I: Invoice = {
  id: INV.id,
  invoice_number: INV.invoice_number,
  status: 'issued',
  total_amount: '1234.5000',
  currency_code: 'GBP',
  issued_at: '2026-03-04T11:00:00Z',
  due_at: '2026-04-03T11:00:00Z',
  paid_at: null,
  paid_by: null,
  fulfilment: { id: 'e1b2c3d4-0000-4000-8000-000000000003', fulfilment_number: 'FUL-000003' },
  customer: { id: 'c0b2c3d4-0000-4000-8000-000000000009', code: 'C-001', name: 'Acme Ltd' },
  amount_credited: '999.6500',
  amount_due: '234.8500',
  credited_in_full: false,
};
const invoicePage = (over: Partial<Parameters<typeof InvoicePage>[0]> = {}) =>
  renderWired(<InvoicePage invoice={I} lines={{ kind: 'ok', lines: [] }} canOpenItem={false} canOpenCustomer canOpenShipment canPay creditNotes={page([C, ADJ].map(toInvoiceCreditNoteRow))} canOpenCreditNote canOpenReturn {...over} />);

describe('the invoice page’s Credit notes section (test 36; D-13)', () => {
  it('heading names the invoice; Credit note · Reason · Return · Issued · Total; totals through renderMoney; None for a credit without a return', () => {
    invoicePage();
    const heading = screen.getByRole('heading', { name: 'Credit notes for INV-000001' });
    expect(heading).toBeTruthy();
    const table = screen.getAllByRole('table').at(-1)!;
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Credit note', 'Reason', 'Return', 'Issued', 'Total']);
    expect(within(table).getByRole('link', { name: 'CN-000001' }).getAttribute('href')).toBe(`/credit-notes/${C.id}`);
    expect(within(table).getByRole('link', { name: 'RET-000001' }).getAttribute('href')).toBe(`/sales-returns/${RET.id}`);
    expect(within(table).getByText('None')).toBeTruthy();
    expect(within(table).getByText(renderMoney('987.6500', 'GBP'))).toBeTruthy();
    expect(within(table).getByText(renderMoney('12.0000', 'GBP'))).toBeTruthy();
  });
  it('a partly credited invoice says its credit notes are listed below; nothing listed reads as nothing credited', () => {
    const { unmount } = invoicePage();
    expect(screen.getByText('Its credit notes are listed below.')).toBeTruthy();
    unmount();
    invoicePage({ invoice: { ...I, amount_credited: '0.0000', amount_due: '1234.5000' }, creditNotes: { kind: 'ok', items: [], nextCursor: null, previousCursor: null, tenantHasRows: true } });
    expect(screen.getByText('Nothing has been credited on this invoice.')).toBeTruthy();
    expect(screen.queryByText('Its credit notes are listed below.')).toBeNull();
  });
  it('L-1: a credited-in-full invoice gets noteCredited then the second sentence when the section lists a row; none without the section', () => {
    const CREDITED = { ...I, status: 'issued', credited_in_full: true, amount_credited: I.total_amount, amount_due: '0.0000' };
    const { unmount } = invoicePage({ invoice: CREDITED });
    expect(screen.getByText("It's been credited in full, so nothing is owed on it. It can't be marked paid or voided.")).toBeTruthy();
    expect(screen.getByText('Its credit notes are listed below.')).toBeTruthy();
    unmount();
    invoicePage({ invoice: CREDITED, creditNotes: undefined });
    expect(screen.getByText("It's been credited in full, so nothing is owed on it. It can't be marked paid or voided.")).toBeTruthy();
    expect(screen.queryByText('Its credit notes are listed below.')).toBeNull();
  });
  it('UX I-2: the second sentence shows only when the section lists at least one row; its error, denied or empty state omits it, on both branches (plant: key it on the section being passed → red)', () => {
    const CREDITED = { ...I, status: 'issued', credited_in_full: true, amount_credited: I.total_amount, amount_due: '0.0000' };
    const states = [{ kind: 'server-error' as const }, { kind: 'forbidden' as const }, { kind: 'ok' as const, items: [], nextCursor: null, previousCursor: null, tenantHasRows: true }];
    for (const invoice of [I, CREDITED]) {
      for (const creditNotes of states) {
        const { unmount } = invoicePage({ invoice, creditNotes });
        expect(screen.queryByText('Its credit notes are listed below.')).toBeNull();
        unmount();
      }
    }
  });
  it('a failed read is the section’s own region error; Record payment stays (plant: throw on a failure → red)', () => {
    invoicePage({ creditNotes: { kind: 'unreachable' } });
    expect(screen.getByText("This invoice's credit notes couldn't be loaded.")).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Record payment' })).toBeTruthy();
  });
  it('the numbers are plain without their gates', () => {
    invoicePage({ canOpenCreditNote: false, canOpenReturn: false });
    expect(screen.queryByRole('link', { name: 'CN-000001' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'RET-000001' })).toBeNull();
  });
});
