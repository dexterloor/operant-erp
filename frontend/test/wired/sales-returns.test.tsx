import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: nav.replace, refresh: vi.fn() }), usePathname: () => '/sales-returns' }));
import { SEARCH_SETTLE_MS } from '@/app/(app)/ArchivableList';
import { ReturnsSection } from '@/app/(app)/fulfilments/[id]/ReturnsSection';
import { ReturnPage } from '@/app/(app)/sales-returns/[id]/ReturnPage';
import { SalesReturnsList } from '@/app/(app)/sales-returns/SalesReturnsList';
import type { SalesReturn } from '@/lib/api/sales';
import { expectNoFileControl, json, page as wirePage, renderWired, shownText, stubFetch } from './harness';

// Credit family F-3a, the client halves (f3-fe-lead-design.md D-4, D-5, R-3, FP-10, RA-1, D-9; §9 tests 12, 13′, 16, 18, 19, 21,
// 22; UX keys 89, 91–94). Every fixture is a shape the server can serve (R-9). Each test names its plant.

afterEach(() => {
  vi.unstubAllGlobals();
  nav.replace.mockClear();
});

const ITEM_A = 'c1b2c3d4-0000-4000-8000-000000000001';
const CUSTOMER = { id: 'c5b2c3d4-0000-4000-8000-000000000001', code: 'NW-01', name: 'Northwind' };
const R: SalesReturn = {
  id: 'b7b2c3d4-0000-4000-8000-000000000001',
  sales_return_number: 'RET-000001',
  reason: 'damaged_in_transit',
  returned_at: '2026-03-05T11:00:00Z',
  fulfilment: { id: 'e1b2c3d4-0000-4000-8000-000000000003', fulfilment_number: 'FUL-000003' },
  invoice: { id: 'a7b2c3d4-0000-4000-8000-000000000001', invoice_number: 'INV-STAMP' },
  credit_target: null,
  deducts: false,
  recorded_by: { id: 'u1', display_name: 'Wanda' },
  created_at: '2026-03-05T11:00:00Z',
  customer: CUSTOMER,
  lines: [
    {
      id: 'l1',
      fulfilment_line: { id: 'fl1', sales_order_line: { id: 'sol1', line_number: 4 }, inventory_item: { id: ITEM_A, sku: 'SKU-1', name: 'Bolt' }, storage_location: { id: 'b1', code: 'A-01' } },
      inventory_item: { id: ITEM_A, sku: 'SKU-1', name: 'Bolt' },
      quantity: '2.500000',
      storage_location: { id: 'b1', code: 'A-01' },
      quantity_credited: '0.000000',
      unit_of_measure_code: 'EA',
      quantity_covered_by_adjustment: '7.750000',
      adjustment_decisions: [{ id: 'd1', kind: 'same', quantity: '7.750000', credit_note: { id: 'cn1', credit_note_number: 'CN-DECISION' }, reverses_decision_id: null, recorded_by: { id: 'u2', display_name: 'Decider' }, recorded_at: '2026-03-06T11:00:00Z' }],
    },
  ],
};
/** The same return with nothing decided. */
const PLAIN: SalesReturn = { ...R, lines: [{ ...R.lines[0]!, quantity_covered_by_adjustment: '0.000000', adjustment_decisions: [] }] };
const page = (items: SalesReturn[]) => ({ kind: 'ok' as const, items, nextCursor: null, previousCursor: null, tenantHasRows: true });
const list = (over: Partial<Parameters<typeof SalesReturnsList>[0]> = {}) =>
  renderWired(<SalesReturnsList initial={page([R])} canSeePaymentBlock={false} canOpenReturn canOpenCustomer canOpenShipment canListShipments {...over} />);
const returnPage = (r: SalesReturn, canOpenItem = true, over: Partial<Parameters<typeof ReturnPage>[0]> = {}) =>
  renderWired(<ReturnPage salesReturn={r} canOpenItem={canOpenItem} canOpenShipment canOpenInvoice {...over} />);

describe('/sales-returns — the register in the browser (tests 9, 12, 13′, 16)', () => {
  it('9 three views without invoice.view, six with; All is the default (plant: offer the payment or a decision view to everyone → red)', () => {
    const views = () => ['All returns', 'Credit owed', 'Set against the bill', 'Invoice already paid', 'Decision needed', 'Recorded as already credited'].filter((name) => screen.queryByRole('button', { name }) !== null);
    const { unmount } = list();
    expect(views()).toEqual(['All returns', 'Credit owed', 'Set against the bill']);
    expect(screen.getByRole('button', { name: 'All returns' }).getAttribute('aria-pressed')).toBe('true');
    unmount();
    list({ canSeePaymentBlock: true });
    expect(views()).toEqual(['All returns', 'Credit owed', 'Set against the bill', 'Invoice already paid', 'Decision needed', 'Recorded as already credited']);
  });

  it('12 the return number links with RETURN_GATES; the shipment number only with SHIPMENT_GATES (plant: link always → red for finance)', () => {
    const { unmount } = list();
    expect(screen.getByRole('link', { name: 'RET-000001, from FUL-000003' }).getAttribute('href')).toBe(`/sales-returns/${R.id}`);
    expect(screen.getByRole('link', { name: 'FUL-000003' }).getAttribute('href')).toBe(`/fulfilments/${R.fulfilment.id}`);
    unmount();
    list({ canOpenShipment: false });
    expect(screen.queryByRole('link', { name: 'FUL-000003' })).toBeNull();
    expect(screen.getByText('FUL-000003')).toBeTruthy();
  });

  it('13′ the reason and credit labels, an unknown reason as served (plant: map unknown to other → red)', () => {
    list({ initial: page([R, { ...R, id: 'b7b2c3d4-0000-4000-8000-000000000002', sales_return_number: 'RET-000002', reason: 'lost_in_post', credit_target: { id: 'x', invoice_number: 'INV-1' } }]) });
    const table = screen.getByRole('table');
    expect(within(table).getByText('Damaged in transit')).toBeTruthy();
    expect(within(table).getByText('lost_in_post')).toBeTruthy();
    expect(within(table).getByText('Credit owed')).toBeTruthy();
    expect(within(table).getByText('Nothing to credit now')).toBeTruthy();
  });

  it('10 " ret-0001 " sends q=RET-0001 on the bff path with the view’s filter; the box holds at most 20 characters (plant: send as typed → red)', async () => {
    const calls = stubFetch([json(200, wirePage([], { tenant_has_rows: true }))]);
    const u = userEvent.setup();
    list();
    const box = screen.getByRole('searchbox', { name: 'Search by return number' });
    expect(box).toHaveAttribute('maxLength', '20');
    await u.type(box, ' ret-0001 ');
    await act(() => new Promise((r) => setTimeout(r, SEARCH_SETTLE_MS + 100)));
    await waitFor(() => expect(screen.getByText('No return number starts with “RET-0001”.', { selector: 'p' })).toBeInTheDocument());
    const reqs = calls.filter((c) => c.method === 'GET').map((c) => new URL(c.url, 'http://localhost'));
    expect(reqs.map((r) => [r.pathname, Object.fromEntries(r.searchParams)])).toEqual([['/bff/api/sales-returns', { q: 'RET-0001' }]]);
  });

  // The search looks inside the view, so "No return number starts with …" was false when the return was in another view.
  it.each([
    ['all', 'No return number starts with “RET-9”.'],
    ['creditable', 'No return in Credit owed has a number starting with “RET-9”.'],
    ['deducts', 'No return in Set against the bill has a number starting with “RET-9”.'],
    ['blocked', 'No return in Invoice already paid has a number starting with “RET-9”.'],
    ['decision', 'No return in Decision needed has a number starting with “RET-9”.'],
    ['matched', 'No return in Recorded as already credited has a number starting with “RET-9”.'],
  ] as const)('a search with no match in the view %s names the view, except in All returns', async (initialView, sentence) => {
    const calls = stubFetch([json(200, wirePage([], { tenant_has_rows: true }))]);
    const u = userEvent.setup();
    list({ initialView, canSeePaymentBlock: true });
    await u.type(screen.getByRole('searchbox', { name: 'Search by return number' }), 'RET-9');
    expect(await screen.findByText(sentence, { selector: 'p' }, { timeout: 2000 })).toBeInTheDocument();
    expect(calls).toHaveLength(1);
  });

  // Plants: show the name alone → red; always link the customer → red; read an absent customer → red.
  // Plants: leave the note out → red; show it in every view → red; send true → red.
  it('Recorded as already credited: its address, its note, and the same filter on the next page; the note goes with the view', async () => {
    const calls = stubFetch([json(200, wirePage([R], { next_cursor: 'c2' })), json(200, wirePage([R], { previous_cursor: 'c1' })), json(200, wirePage([R]))]);
    const u = userEvent.setup();
    const NOTE = "Check that these are right. A wrong one can leave the customer short of credit. Only an owner can undo one, on the return's page.";
    list({ canSeePaymentBlock: true });
    expect(screen.queryByText(NOTE)).toBeNull();
    await u.click(screen.getByRole('button', { name: 'Recorded as already credited' }));
    expect(await screen.findByText(NOTE)).toBeInTheDocument();
    await waitFor(() => expect(nav.replace).toHaveBeenLastCalledWith('/sales-returns?status=matched', { scroll: false }));
    await u.click(await screen.findByRole('button', { name: 'Older' }));
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls.map((c) => Object.fromEntries(new URL(c.url, 'http://localhost').searchParams))).toEqual([{ adjustment_decided: 'same' }, { adjustment_decided: 'same', after: 'c2' }]);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Newer' })).not.toHaveAttribute('aria-disabled', 'true'));
    expect(screen.getByText(NOTE)).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'All returns' }));
    await waitFor(() => expect(screen.queryByText(NOTE)).toBeNull());
  });
  it('Recorded as already credited with nothing in it says so', () => {
    list({ initial: page([]), initialView: 'matched', canSeePaymentBlock: true });
    expect(screen.getByText('No return has goods recorded as already credited.', { selector: 'p' })).toBeInTheDocument();
    // FE-R78 (c): nothing to check, so nothing asks for it.
    expect(screen.queryByText(/^Check that these are right\./)).toBeNull();
  });

  it('each row names its customer by code and name, so two with one name differ; a link only with canOpenCustomer; an empty cell when an older API served none', () => {
    const TWIN = { id: 'c5b2c3d4-0000-4000-8000-000000000002', code: 'NW-02', name: 'Northwind' };
    const at = (n: number) => within(screen.getAllByRole('row')[n]!).getAllByRole('cell')[1]!.textContent;
    const rows = page([R, { ...R, ...{ id: 'b7b2c3d4-0000-4000-8000-000000000002', sales_return_number: 'RET-000002' }, customer: TWIN }, { ...R, id: 'older', customer: undefined }]);
    const { unmount } = list({ initial: rows });
    expect([at(1), at(2), at(3)]).toEqual(['NW-01 — Northwind', 'NW-02 — Northwind', '']);
    expect(screen.getByRole('link', { name: 'NW-01 — Northwind' }).getAttribute('href')).toBe(`/customers/${CUSTOMER.id}`);
    expect(screen.getByRole('link', { name: 'NW-02 — Northwind' }).getAttribute('href')).toBe(`/customers/${TWIN.id}`);
    unmount();
    list({ initial: rows, canOpenCustomer: false });
    expect(screen.queryByRole('link', { name: /Northwind/ })).toBeNull();
    expect(at(1)).toBe('NW-01 — Northwind');
  });

  it('16 Return · Customer · Shipment · Reason · Came back · Credit; no money, no quantity on the register; no "available" or "in stock"', () => {
    list();
    const text = document.body.textContent ?? '';
    expect(text).not.toMatch(/\bavailable\b|in stock/i);
    expect(text).not.toContain('2.5');
    expect(text).not.toMatch(/£|GBP/);
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Return', 'Customer', 'Shipment', 'Reason', 'Came back', 'Credit']);
  });
});

describe('/sales-returns/[id] — the return page in the browser (tests 13′, 18, 19, 21, FP-10, RA-1)', () => {
  it('S-2 (csv-export-sec.md): no control exports, downloads or prints', () => {
    returnPage(R);
    expectNoFileControl();
  });

  // Plants: show the name alone → red; always link it → red; draw the fact when it isn't served → red.
  it('the customer by code and name is the first fact; a link only with canOpenCustomer; no such fact when an older API served none', () => {
    const facts = () => [...document.querySelectorAll('dt')].map((d) => d.textContent);
    const a = returnPage(R, true, { canOpenCustomer: true });
    expect(facts().slice(0, 2)).toEqual(['Customer', 'Shipment']);
    expect(screen.getByRole('link', { name: 'NW-01 — Northwind' }).getAttribute('href')).toBe(`/customers/${CUSTOMER.id}`);
    a.unmount();
    const b = returnPage(R);
    expect(screen.queryByRole('link', { name: /Northwind/ })).toBeNull();
    expect(screen.getByText('NW-01 — Northwind')).toBeTruthy();
    b.unmount();
    returnPage({ ...R, customer: undefined });
    expect(facts()[0]).toBe('Shipment');
  });

  it('18 the stamp invoice is a link for INVOICE_GATES holders, plain text otherwise (plant: link for the operator → red)', () => {
    const { unmount } = returnPage(R);
    expect(screen.getByRole('link', { name: 'INV-STAMP' }).getAttribute('href')).toBe('/invoices/a7b2c3d4-0000-4000-8000-000000000001');
    unmount();
    returnPage(R, true, { canOpenInvoice: false });
    expect(screen.queryByRole('link', { name: 'INV-STAMP' })).toBeNull();
    expect(screen.getByText('INV-STAMP')).toBeTruthy();
  });

  it('18 a null stamp reads "Not invoiced when this was recorded"', () => {
    returnPage({ ...R, invoice: null });
    expect(screen.getByText('Not invoiced when this was recorded')).toBeTruthy();
  });

  const OLD_NOTE = "Quantities aren't shown, because showing their units needs the View items permission.";
  const itemLinks = () => [...document.querySelectorAll('a')].map((a) => a.getAttribute('href') ?? '').filter((h) => h.startsWith('/items/'));
  const lineCells = () => [...document.querySelectorAll('table')[0]!.querySelectorAll('tbody tr')].map((r) => within(r as HTMLElement).getAllByRole('cell'));

  // R27-1. Plants: show Came back or Credited only when canOpenItem → red; always draw the item link → red.
  it('19 the same columns and quantities, each with its unit, with and without GetItem; the item is a link only with it; no note', () => {
    const { unmount } = returnPage(PLAIN);
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Order line', 'Item', 'Came back', 'Credited', 'Put back into']);
    expect(lineCells()[0]!.map(shownText)).toEqual(['4', 'SKU-1 — Bolt', '2.5 EA', '0 EA', 'A-01']);
    expect(itemLinks()).toEqual([`/items/${ITEM_A}`]);
    expect(screen.queryByText(OLD_NOTE)).toBeNull();
    unmount();
    // Finance: no GetItem, no shipment link.
    returnPage(PLAIN, false, { canOpenShipment: false });
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Order line', 'Item', 'Came back', 'Credited', 'Put back into']);
    expect(lineCells()[0]!.map(shownText)).toEqual(['4', 'SKU-1 — Bolt', '2.5 EA', '0 EA', 'A-01']);
    // The unit is spoken too.
    expect(lineCells()[0]![2]!.querySelector('.visually-hidden')?.textContent).toBeTruthy();
    expect(itemLinks()).toEqual([]);
    expect(screen.queryByText(OLD_NOTE)).toBeNull();
    expect(screen.queryByRole('link', { name: 'FUL-000003' })).toBeNull();
  });

  // The server can't send two codes for one item: this only tells "read from the line" from "looked up by item".
  // Plant: take the unit from the first line with the same item → red.
  it('19b two lines of the same item with different codes: each shows its own, in Came back and in Credited', () => {
    returnPage({ ...R, lines: [{ ...R.lines[0]!, quantity_credited: '1.000000' }, { ...R.lines[0]!, id: 'l2', quantity: '3.000000', quantity_credited: '2.000000', unit_of_measure_code: 'BOX' }] }, false);
    expect(lineCells().map((c) => [shownText(c[2]!), shownText(c[3]!)])).toEqual([
      ['2.5 EA', '1 EA'],
      ['3 BOX', '2 BOX'],
    ]);
  });

  // Plants: drop the column → red; drop the section → red; show the section with no decision → red.
  it('21 units already credited have a column and the decisions a section, only when there are any', () => {
    const { unmount } = returnPage(R);
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Order line', 'Item', 'Came back', 'Credited', 'Already credited without a return', 'Put back into', 'Order line', 'Decision', 'Quantity', 'Credit note', 'Shipped from', 'Recorded by', 'Recorded']);
    expect(shownText(lineCells()[0]![4]!)).toBe('7.75 EA');
    const decisions = screen.getByRole('heading', { level: 2, name: 'Decisions' }).closest('section')!;
    // An older API serves no `shipped_from`: the goods' own location shows.
    expect(within(decisions).getAllByRole('cell').slice(0, 6).map(shownText)).toEqual(['4', 'Already credited', '7.75 EA', 'CN-DECISION', 'A-01', 'Decider']);
    unmount();
    returnPage(PLAIN);
    expect(screen.queryByRole('heading', { name: 'Decisions' })).toBeNull();
    expect(screen.queryByText('Already credited without a return')).toBeNull();
  });

  it('13′ / RA-1 / RA-2: a payment-blocked return shows noteBlocked naming no invoice and linking none, inside the note (FP-13: the facts still show the stamp)', () => {
    const { container } = returnPage({ ...R, credit_blocked_by_payment: true });
    const notes = [...container.querySelectorAll('[data-credit-note]')];
    expect(notes.map((n) => n.textContent)).toEqual(["A credit note is owed for this return, but the shipment's invoice has already been paid, so it can't be credited."]);
    for (const n of notes) {
      expect(n.textContent).not.toContain('INV-STAMP');
      expect(n.querySelector('a')).toBeNull();
    }
    expect(screen.getByRole('link', { name: 'INV-STAMP' })).toBeTruthy();
  });

  it('FP-10: a decision owed shows decisionOwedReason as the note, and noteBlockedUndecided beneath it when also blocked (plant: show the reason only beside Issue → red)', () => {
    const { container, unmount } = returnPage({ ...R, credit_target: null, credit_blocked_by_payment: true, adjustment_decision_owed: true, deducts: false });
    const notes = [...container.querySelectorAll('[data-credit-note]')].map((n) => n.textContent);
    expect(notes).toHaveLength(2);
    expect(notes[0]).toMatch(/^Before RET-000001 can be credited/);
    expect(notes[1]).toBe("The shipment's invoice has already been paid, so this return can't be credited now. The decision can still be recorded.");
    unmount();
    const second = returnPage({ ...R, credit_target: null, credit_blocked_by_payment: false, adjustment_decision_owed: true, deducts: false });
    expect([...second.container.querySelectorAll('[data-credit-note]')].map((n) => n.textContent?.slice(0, 30))).toEqual(['Before RET-000001 can be credi']);
  });

  it('13′ credit owed names the target invoice; set against the bill and nothing to credit read their notes', () => {
    const a = returnPage({ ...R, credit_target: { id: 'x', invoice_number: 'INV-TARGET' } });
    expect(a.container.querySelector('[data-credit-note]')?.textContent).toBe('A credit note is owed for this return, on INV-TARGET.');
    a.unmount();
    const b = returnPage({ ...R, deducts: true, invoice: null });
    expect(b.container.querySelector('[data-credit-note]')?.textContent).toBe("It's set against the shipment's invoice, so it doesn't need a credit note.");
    b.unmount();
    const c = returnPage(R);
    expect(c.container.querySelector('[data-credit-note]')?.textContent).toBe('No credit note can be issued for this return now.');
  });

  it('16 the return page holds no money and no "available" or "in stock"', () => {
    returnPage(R);
    expect(document.body.textContent).not.toMatch(/\bavailable\b|in stock|£|GBP/i);
  });
});

describe('the shipment page’s Returns section in the browser (test 22′’s client half)', () => {
  it('rows: return (a link only with RETURN_GATES) · reason · came back · credit; the empty sentence', () => {
    const row = { id: R.id, number: 'RET-000001', returnedAt: R.returned_at, reason: 'defective', creditKey: 'toCredit' as const };
    const { unmount } = renderWired(<ReturnsSection fulfilmentId="f1" fulfilmentNumber="FUL-000003" initial={page([]) as never} canOpenReturn />);
    expect(screen.getByText('Nothing has come back from this shipment.')).toBeTruthy();
    unmount();
    const ok = renderWired(<ReturnsSection fulfilmentId="f1" fulfilmentNumber="FUL-000003" initial={{ kind: 'ok', items: [row], nextCursor: null, previousCursor: null, tenantHasRows: true }} canOpenReturn />);
    expect(screen.getByRole('heading', { name: 'Returns for FUL-000003' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'RET-000001' }).getAttribute('href')).toBe(`/sales-returns/${R.id}`);
    expect(screen.getByText('Defective')).toBeTruthy();
    expect(screen.getByText('Credit owed')).toBeTruthy();
    ok.unmount();
    renderWired(<ReturnsSection fulfilmentId="f1" fulfilmentNumber="FUL-000003" initial={{ kind: 'ok', items: [row], nextCursor: null, previousCursor: null, tenantHasRows: true }} canOpenReturn={false} />);
    expect(screen.queryByRole('link', { name: 'RET-000001' })).toBeNull();
  });
});
