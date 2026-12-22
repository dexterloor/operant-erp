import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: nav.push, refresh: nav.refresh, replace: nav.replace }), usePathname: () => '/sales-orders/5a1b2c3d-0000-4000-8000-0000000000a1', useSearchParams: () => new URLSearchParams() }));
import { SalesOrderPage, type SalesOrderEdit } from '@/app/(app)/sales-orders/[id]/SalesOrderPage';
import { COULD_NOT_REACH, MIXED_FIELDS_TOO, NOT_SAVED, REFUSED_WITHOUT_MESSAGE, WENT_WRONG } from '@/copy/headings';
import { NEW_SALES_ORDER, SALES_FORBIDDEN, SALES_ORDER_HEADER, SALES_ORDER_LINES, SALES_ORDER_PAGE } from '@/copy/sales';
import { PAGE_STATES, pageTitle } from '@/copy/shell';
import type { SalesCustomerAddress, SalesOrder, SalesOrderLine } from '@/lib/api/sales';
import type { SalesShippingAddressesLoad, SalesWarehouseChoicesLoad } from '@/lib/sales/orders';
import { BffProvider } from '@/app/(app)/BffProvider';
import { TooltipProvider } from '@/components/ui/Tooltip';
import { SID, TZ, held, json, page, problem, refused, renderWired, stubFetch, type Recorded } from '../wired/harness';

// Sales S-4a, the draft order's header editor on /sales-orders/[id] (s4a-ux-copy.md Revision 1 — FINAL F-A…F-H, F-J;
// s4a-fe-lead-confirms.md Revision 1 — FINAL D-2…D-11, final check M-1/L-1/L-4). Rendered under the real providers with a
// stubbed fetch: the page's committed state, the form, the dialog (the shared CustomerChoiceList), the Save over the BFF
// and its re-reads. Each test names the mutation that turns it red.

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  nav.refresh.mockReset();
});

const ORDER = '5a1b2c3d-0000-4000-8000-0000000000a1';
const NW_ID = '6a1b2c3d-0000-4000-8000-00000000a001';
const ACME_ID = '6a1b2c3d-0000-4000-8000-00000000a002';
const NW2_ID = '6a1b2c3d-0000-4000-8000-00000000a003';
const SHIP1_ID = '9d1e2f30-0000-4000-8000-00000000d001';
const SHIP2_ID = '9d1e2f30-0000-4000-8000-00000000d002';
const ACME_SHIP_ID = '9d1e2f30-0000-4000-8000-00000000d004';
const MAIN_ID = '7b1c2d3e-0000-4000-8000-00000000b001';
const NORTH_ID = '7b1c2d3e-0000-4000-8000-00000000b002';
const ITEM_A = '6b2c3d4e-0000-4000-8000-0000000000b1';
const VIEWER = 'e1b2c3d4-0000-4000-8000-000000000001';

const NW = { id: NW_ID, code: 'NW', name: 'Northwind', country_code: 'GB', currency_code: 'GBP', payment_terms_days: 30, archived_at: null };
const ACME = { id: ACME_ID, code: 'ACME', name: 'Acme Corp', country_code: 'US', currency_code: 'USD', payment_terms_days: 14, archived_at: null };
const NW2 = { id: NW2_ID, code: 'NW2', name: 'Northwind Two', country_code: 'GB', currency_code: 'GBP', payment_terms_days: 30, archived_at: null };
const SHIP1 = { id: SHIP1_ID, kind: 'shipping', line: '1 High Street', city: 'Leeds', postal_code: 'LS1 1AA', country_code: 'GB' };
const SHIP2 = { id: SHIP2_ID, kind: 'shipping', line: '2 Dock Road', city: 'Hull', postal_code: 'HU1 2BB', country_code: 'GB' };
const ACME_SHIP = { id: ACME_SHIP_ID, kind: 'shipping', line: '5 Bay Street', city: 'Boston', postal_code: '02101', country_code: 'US' };
const MAIN = { id: MAIN_ID, code: 'MAIN', name: 'Main warehouse' };
const NORTH = { id: NORTH_ID, code: 'NTH', name: 'North' };
const WAREHOUSES: SalesWarehouseChoicesLoad = { kind: 'ok', warehouses: [MAIN, NORTH] };
const OWN: SalesShippingAddressesLoad = { kind: 'ok', addresses: [SHIP1, SHIP2] as SalesCustomerAddress[] };

const draft = (over: Partial<SalesOrder> = {}): SalesOrder => ({
  id: ORDER,
  order_number: 'SO-000123',
  status: 'draft',
  customer: { id: NW_ID, code: 'NW', name: 'Northwind' },
  warehouse: { id: MAIN_ID, name: 'Main warehouse' },
  currency_code: 'GBP',
  total_amount: '100.0000',
  ordered_at: null,
  created_by: { id: 'e1b2c3d4-0000-4000-8000-000000000009', display_name: 'Sam Rep' },
  ship_to_line: '1 High Street',
  ship_to_city: 'Leeds',
  ship_to_postal_code: 'LS1 1AA',
  ship_to_country_code: 'GB',
  archived_at: null,
  ...over,
});
const line = (n: number, over: Partial<SalesOrderLine> = {}): SalesOrderLine => ({
  id: `l${n}`,
  line_number: n,
  inventory_item: { id: ITEM_A, sku: `SKU-${n}`, name: `Item ${n}` },
  quantity: '5.000000',
  quantity_fulfilled: '0.000000',
  quantity_outstanding: '5.000000',
  unit_price: '20.0000',
  unit_of_measure_code: 'EA',
  archived_at: null,
  ...over,
});
const item = (id: string, unit = 'EA') => ({ id, sku: 'S', name: 'Thing', unit_of_measure_code: unit, supplier: null, holds_stock: true, reorder_point: null, reorder_quantity: null, archived_at: null });
const LINES = [line(1)];

const CUSTOMERS = () => json(200, page([NW, ACME, NW2]));
const ADDRESSES = (items: unknown[]) => json(200, { items, next_cursor: null, previous_cursor: null, tenant_has_rows: items.length > 0 });
const linesReply = (ls: SalesOrderLine[] = LINES) => json(200, { items: ls, next_cursor: null, previous_cursor: null });
const invalid = (...errors: { pointer: string; code: string; message: string }[]) => problem(422, 'validation-failed', { errors });
/** The served sentences for an id that can't be used (`SalesOrderWriter`): `CUSTOMER_UNKNOWN`, `WAREHOUSE_UNKNOWN`, `ADDRESS_UNKNOWN`. */
const SERVED_GONE = {
  '/customer_id': "This customer is archived or isn't in this workspace, so it can't be chosen.",
  '/warehouse_id': "This warehouse is archived or isn't in this workspace, so it can't be chosen.",
  '/ship_to_address_id': "This address isn't one of this customer's shipping addresses, so the order can't use it.",
} as const;
const gone = (pointer: keyof typeof SERVED_GONE) => ({ pointer, code: 'unknown_reference', message: SERVED_GONE[pointer] });
const CONTENTION = 'Some of the same records were being changed at the same moment. Nothing was saved; try again.';

const save = () => screen.getByRole('button', { name: SALES_ORDER_PAGE.save });
const undoButton = () => screen.queryByRole('button', { name: SALES_ORDER_HEADER.undo });
const changeButton = () => screen.getByRole('button', { name: 'Change customer' });
const shipTo = () => screen.getByRole('combobox', { name: 'Ship to' });
const warehouse = () => screen.getByRole('combobox', { name: 'Warehouse' });
const optionTexts = (el: HTMLElement) => within(el).getAllByRole('option').map((o) => o.textContent);
const patches = (calls: Recorded[]) => calls.filter((c) => c.method === 'PATCH');
const gets = (calls: Recorded[]) => calls.filter((c) => c.method === 'GET');
const orderReads = (calls: Recorded[]) => gets(calls).filter((c) => new URL(c.url, 'http://localhost').pathname === `/bff/api/sales-orders/${ORDER}`);
const addressReads = (calls: Recorded[]) => gets(calls).filter((c) => /\/bff\/api\/customers\/[^/]+\/addresses/.test(c.url));
const describedBy = (el: HTMLElement) => (el.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean).map((id) => document.getElementById(id)?.textContent ?? '');

const show = (o: SalesOrder = draft(), edit: Partial<SalesOrderEdit> = {}, over: Record<string, unknown> = {}) =>
  renderWired(<SalesOrderPage order={o} lines={{ kind: 'ok', lines: LINES, units: { [ITEM_A]: 'EA' } }} fulfilAccess={null} viewerId={VIEWER} canOpenCustomer={false} canOpenWarehouse={false} canReadLines canEdit edit={{ warehouses: WAREHOUSES, addresses: OWN, ...edit }} {...over} />);

/** Opens the dialog (its first read answered by the queue) and chooses `code`. */
async function choose(u: ReturnType<typeof userEvent.setup>, code: string) {
  await u.click(changeButton());
  await u.click(within(await screen.findByRole('dialog', { name: 'Choose a customer' })).getByRole('button', { name: `Choose ${code}` }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
}
/** The replies a 200's re-read takes under F-A (a): the order, its lines, then each line item's unit. */
const reread = (o: SalesOrder, ls: SalesOrderLine[] = LINES) => [json(200, o), linesReply(ls), json(200, item(ITEM_A))];

describe('S-4a — the editor’s shape (F-A, F-B)', () => {
  it('Customer · Currency · Ship to · Warehouse, then Save; the facts list keeps Raised by and Total only; Currency read-only with its note', () => {
    show();
    expect(screen.getByText('NW — Northwind')).toBeInTheDocument();
    expect(changeButton()).toBeInTheDocument();
    expect(screen.getByText(SALES_ORDER_HEADER.currencyFixed)).toBeInTheDocument();
    expect(shipTo()).toBeInTheDocument();
    expect(warehouse()).toBeInTheDocument();
    // The facts list no longer carries the four editor rows (the editor replaces them). Scoped to the list's terms: the
    // editor's own Ship to label carries the same word.
    for (const term of [SALES_ORDER_PAGE.customer, SALES_ORDER_PAGE.warehouse, SALES_ORDER_PAGE.shipTo, SALES_ORDER_PAGE.currency]) {
      expect(screen.queryByText(term, { selector: 'dt' })).toBeNull();
    }
    // S-4a commit RED L-5 (carried into S-4b1): the dt-scoped absence check above has its positive control.
    expect(screen.getByText(SALES_ORDER_PAGE.raisedBy, { selector: 'dt' })).toBeInTheDocument();
    expect(screen.getByText('100.00 GBP')).toBeInTheDocument();
  });

  // Moved at S-5a (s5-ux-copy.md key 41): draftNote names confirming, which ships there. Moved at S-6b: it names deleting too.
  it('D-11 — the draft note is the literal sentence "This is a draft. It can be changed or deleted until it\'s confirmed." (S-6 form; mut: keep the S-5 form → red)', () => {
    show();
    expect(screen.getByText("This is a draft. It can be changed or deleted until it's confirmed.")).toBeInTheDocument();
  });

  it('T-2 — no editor on a confirmed order or a deleted draft, even with canEdit (mut: show it on canEdit alone → red)', () => {
    const { unmount } = show(draft({ status: 'confirmed', ordered_at: '2026-03-04T11:00:00Z' }));
    expect(screen.queryByRole('button', { name: SALES_ORDER_PAGE.save })).toBeNull();
    unmount();
    show(draft({ archived_at: '2026-03-05T09:00:00Z' }), {}, { lines: null });
    expect(screen.queryByRole('button', { name: SALES_ORDER_PAGE.save })).toBeNull();
  });

  it('T-3 — Save is aria-disabled with "Nothing to save." on first render (mut: compare by presence → red)', () => {
    show();
    expect(save()).toHaveAttribute('aria-disabled', 'true');
    expect(describedBy(save())).toContain(SALES_ORDER_PAGE.saveNothing);
    expect(undoButton()).toBeNull();
  });

  it('T-12 — the order’s own warehouse stays first, labelled by name, when the list lacks it (mut: label by id → red)', () => {
    show(draft(), { warehouses: { kind: 'ok', warehouses: [NORTH] } });
    expect(optionTexts(warehouse())).toEqual(['Main warehouse', NEW_SALES_ORDER.warehouseOption('NTH', 'North')]);
    expect((warehouse() as HTMLSelectElement).value).toBe(MAIN_ID);
  });
});

describe('S-4a — Ship to with the customer unchanged (F-B, D-8)', () => {
  it('T-37 — Keep this address first (value ""), shipToNow then shipToChangeHint; a warehouse-only Save sends no ship_to_address_id (mut: send "" → red)', async () => {
    const calls = stubFetch([json(200, draft({ warehouse: { id: NORTH_ID, name: 'North' } })), ...reread(draft({ warehouse: { id: NORTH_ID, name: 'North' } }))]);
    show();
    const first = within(shipTo()).getAllByRole('option')[0] as HTMLOptionElement;
    expect(first.textContent).toBe(SALES_ORDER_HEADER.shipToKeep);
    expect(first.value).toBe('');
    expect(describedBy(shipTo()).join(' ')).toContain(SALES_ORDER_HEADER.shipToNow('1 High Street', 'Leeds', 'LS1 1AA', 'GB'));
    expect(describedBy(shipTo()).join(' ')).toContain(SALES_ORDER_HEADER.shipToChangeHint);
    const u = userEvent.setup();
    await u.selectOptions(warehouse(), NORTH_ID);
    await u.click(save());
    await waitFor(() => expect(patches(calls)).toHaveLength(1));
    // T-4: the changed member only; no retry key (UpdateSalesOrder takes none).
    expect(JSON.parse(patches(calls)[0]!.body!)).toEqual({ warehouse_id: NORTH_ID });
    expect(patches(calls)[0]!.headers.get('Idempotency-Key')).toBeNull();
  });

  it('T-4 — ship-to alone → {ship_to_address_id} (mut: send every field → red)', async () => {
    const calls = stubFetch([json(200, draft({ ship_to_line: '2 Dock Road' })), ...reread(draft({ ship_to_line: '2 Dock Road' }))]);
    show();
    const u = userEvent.setup();
    await u.selectOptions(shipTo(), SHIP2_ID);
    await u.click(save());
    await waitFor(() => expect(patches(calls)).toHaveLength(1));
    expect(JSON.parse(patches(calls)[0]!.body!)).toEqual({ ship_to_address_id: SHIP2_ID });
  });

  it('T-11 — none on file: only Keep, noOtherShippingAddress, and the link only with canAddAddress (mut: always link → red)', () => {
    const { unmount } = show(draft(), { addresses: { kind: 'ok', addresses: [] } });
    expect(optionTexts(shipTo())).toEqual([SALES_ORDER_HEADER.shipToKeep]);
    expect(describedBy(shipTo()).join(' ')).toContain(SALES_ORDER_HEADER.noOtherShippingAddress);
    expect(describedBy(shipTo()).join(' ')).toContain(NEW_SALES_ORDER.shippingAddressesWhere);
    expect(screen.queryByRole('link', { name: NEW_SALES_ORDER.addShippingAddress })).toBeNull();
    unmount();
    show(draft(), { addresses: { kind: 'ok', addresses: [] } }, { canAddAddress: true });
    expect(screen.getByRole('link', { name: NEW_SALES_ORDER.addShippingAddress })).toHaveAttribute('href', `/customers/${NW_ID}`);
  });

  it('T-27 — first addresses read failed, customer unchanged: shipToNow as text above the error, with Retry (mut: drop the text → red)', () => {
    show(draft(), { addresses: { kind: 'server-error' } });
    expect(screen.getByText(SALES_ORDER_HEADER.shipToNow('1 High Street', 'Leeds', 'LS1 1AA', 'GB'))).toBeInTheDocument();
    expect(screen.getByText(NEW_SALES_ORDER.addressesLoadFailed)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });

  it('T-28 — warehouses read failed: the order’s warehouse as text above the error (mut: drop it → red)', () => {
    show(draft(), { warehouses: { kind: 'unreachable' } });
    expect(screen.getByText('Main warehouse')).toBeInTheDocument();
    expect(screen.getByText(NEW_SALES_ORDER.warehousesLoadFailed)).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Warehouse' })).toBeNull();
  });

  it('a 403 on the warehouses names ListWarehouses’ permission, no Retry', () => {
    show(draft(), { warehouses: { kind: 'forbidden' } });
    expect(document.body.textContent).toContain(SALES_FORBIDDEN.before);
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });
});

describe('S-4a — Customer: Change, choose, own-customer-back, the currency warning (F-B, D-5, D-7)', () => {
  it('T-6 — Change then Go back: nothing cleared, Keep shown, Save still "Nothing to save.", focus on Change (mut: clear on Change → red)', async () => {
    stubFetch([CUSTOMERS()]);
    show();
    const u = userEvent.setup();
    await u.click(changeButton());
    await u.click(within(await screen.findByRole('dialog', { name: 'Choose a customer' })).getByRole('button', { name: 'Go back' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByText('NW — Northwind')).toBeInTheDocument();
    expect(optionTexts(shipTo())[0]).toBe(SALES_ORDER_HEADER.shipToKeep);
    expect(save()).toHaveAttribute('aria-disabled', 'true');
    await waitFor(() => expect(changeButton()).toHaveFocus());
  });

  it('T-6b — Change then Go back keeps a picked address and warehouse (C-1: Change clears nothing) (mut: clear Ship to on Change → red)', async () => {
    stubFetch([CUSTOMERS()]);
    show();
    const u = userEvent.setup();
    await u.selectOptions(shipTo(), SHIP2_ID);
    await u.selectOptions(warehouse(), NORTH_ID);
    await u.click(changeButton());
    await u.click(within(await screen.findByRole('dialog', { name: 'Choose a customer' })).getByRole('button', { name: 'Go back' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect((shipTo() as HTMLSelectElement).value).toBe(SHIP2_ID);
    expect((warehouse() as HTMLSelectElement).value).toBe(NORTH_ID);
  });

  it('T-7/T-8 — another customer: Ship to aria-disabled with addressesLoading, then shipToCleared + shipToHint and "Choose an address"; focus kept on Ship to (mut: keep shipToNow → red)', async () => {
    const answer = held();
    stubFetch([CUSTOMERS(), answer.reply]);
    show();
    const u = userEvent.setup();
    await choose(u, 'ACME');
    expect(screen.getByText('ACME — Acme Corp')).toBeInTheDocument();
    expect(shipTo()).toHaveAttribute('aria-disabled', 'true');
    expect(describedBy(shipTo()).join(' ')).toContain(NEW_SALES_ORDER.addressesLoading);
    expect(describedBy(shipTo()).join(' ')).not.toContain(SALES_ORDER_HEADER.shipToNow('1 High Street', 'Leeds', 'LS1 1AA', 'GB'));
    await waitFor(() => expect(shipTo()).toHaveFocus());
    await act(async () => answer.release(ADDRESSES([ACME_SHIP])));
    await waitFor(() => expect(shipTo()).not.toHaveAttribute('aria-disabled'));
    expect(describedBy(shipTo()).join(' ')).toContain(SALES_ORDER_HEADER.shipToCleared);
    expect(describedBy(shipTo()).join(' ')).toContain(NEW_SALES_ORDER.shipToHint);
    expect(optionTexts(shipTo())[0]).toBe(NEW_SALES_ORDER.shipToPrompt);
    expect(shipTo()).toHaveFocus();
  });

  it('T-5 — a changed customer with Ship to unchosen sends nothing and says shipToRequiredNewCustomer, focus on Ship to (mut: send customer_id alone → red)', async () => {
    const calls = stubFetch([CUSTOMERS(), ADDRESSES([ACME_SHIP])]);
    show();
    const u = userEvent.setup();
    await choose(u, 'ACME');
    await waitFor(() => expect(shipTo()).not.toHaveAttribute('aria-disabled'));
    await u.click(save());
    expect(await screen.findByText(SALES_ORDER_HEADER.shipToRequiredNewCustomer)).toBeInTheDocument();
    expect(patches(calls)).toHaveLength(0);
    await waitFor(() => expect(shipTo()).toHaveFocus());
  });

  it('T-4 — customer + ship-to → both members (mut: drop customer_id → red)', async () => {
    const saved = draft({ customer: { id: ACME_ID, code: 'ACME', name: 'Acme Corp' }, ship_to_line: '5 Bay Street' });
    const calls = stubFetch([CUSTOMERS(), ADDRESSES([ACME_SHIP]), json(200, saved), ...reread(saved)]);
    show();
    const u = userEvent.setup();
    await choose(u, 'ACME');
    await waitFor(() => expect(shipTo()).not.toHaveAttribute('aria-disabled'));
    await u.selectOptions(shipTo(), ACME_SHIP_ID);
    await u.click(save());
    await waitFor(() => expect(patches(calls)).toHaveLength(1));
    expect(JSON.parse(patches(calls)[0]!.body!)).toEqual({ customer_id: ACME_ID, ship_to_address_id: ACME_SHIP_ID });
  });

  it('T-9 — a different currency: currencyDiffers under Customer, in Change’s and Save’s description; customerChangeHint carries no currency (mut: put the currency in customerChangeHint → red)', async () => {
    stubFetch([CUSTOMERS(), ADDRESSES([ACME_SHIP])]);
    show();
    const u = userEvent.setup();
    await choose(u, 'ACME');
    const warning = SALES_ORDER_HEADER.currencyDiffers('USD', 'GBP');
    expect(screen.getByText(warning)).toBeInTheDocument();
    expect(describedBy(save())).toContain(warning);
    expect(describedBy(changeButton())).toContain(warning);
    expect(SALES_ORDER_HEADER.customerChangeHint).not.toMatch(/currenc/i);
  });

  it('D-5 — the same currency: no warning, and nothing extra in Save’s description (mut: warn always → red)', async () => {
    stubFetch([CUSTOMERS(), ADDRESSES([SHIP1])]);
    show();
    const u = userEvent.setup();
    await choose(u, 'NW2');
    expect(screen.queryByText(/This customer's currency is/)).toBeNull();
    expect(describedBy(save()).join(' ')).not.toMatch(/currency/);
  });

  it('T-26 — own customer back after another: Keep this address, shipToNow, "Nothing to save.", focus Change (mut: leave the prompt → red)', async () => {
    stubFetch([CUSTOMERS(), ADDRESSES([ACME_SHIP]), CUSTOMERS()]);
    show();
    const u = userEvent.setup();
    await choose(u, 'ACME');
    await waitFor(() => expect(shipTo()).not.toHaveAttribute('aria-disabled'));
    await choose(u, 'NW');
    expect(optionTexts(shipTo())).toEqual([SALES_ORDER_HEADER.shipToKeep, NEW_SALES_ORDER.shipToOption('1 High Street', 'Leeds', 'LS1 1AA', 'GB'), NEW_SALES_ORDER.shipToOption('2 Dock Road', 'Hull', 'HU1 2BB', 'GB')]);
    expect(describedBy(shipTo()).join(' ')).toContain(SALES_ORDER_HEADER.shipToNow('1 High Street', 'Leeds', 'LS1 1AA', 'GB'));
    expect(save()).toHaveAttribute('aria-disabled', 'true');
    await waitFor(() => expect(changeButton()).toHaveFocus());
  });

  it('T-10c — own customer back while the other’s addresses load: the late answer is dropped (mut: commit the late answer → red)', async () => {
    const late = held();
    stubFetch([CUSTOMERS(), late.reply, CUSTOMERS()]);
    show();
    const u = userEvent.setup();
    await choose(u, 'ACME');
    await choose(u, 'NW');
    await act(async () => late.release(ADDRESSES([ACME_SHIP])));
    expect(optionTexts(shipTo())).not.toContain(NEW_SALES_ORDER.shipToOption('5 Bay Street', 'Boston', '02101', 'US'));
    expect(optionTexts(shipTo())[0]).toBe(SALES_ORDER_HEADER.shipToKeep);
  });
});

describe('S-4a — Undo changes (D-6, D-7)', () => {
  it('T-10 — shown only while something differs; restores all three fields; focus Change (mut: leave Ship to cleared → red)', async () => {
    stubFetch([CUSTOMERS(), ADDRESSES([ACME_SHIP])]);
    show();
    expect(undoButton()).toBeNull();
    const u = userEvent.setup();
    await u.selectOptions(warehouse(), NORTH_ID);
    await choose(u, 'ACME');
    await waitFor(() => expect(shipTo()).not.toHaveAttribute('aria-disabled'));
    await u.click(undoButton()!);
    expect(screen.getByText('NW — Northwind')).toBeInTheDocument();
    expect((warehouse() as HTMLSelectElement).value).toBe(MAIN_ID);
    expect(optionTexts(shipTo())[0]).toBe(SALES_ORDER_HEADER.shipToKeep);
    expect(undoButton()).toBeNull();
    await waitFor(() => expect(changeButton()).toHaveFocus());
  });

  it('T-36 — Undo is type="button" (mut: type="submit" → red)', async () => {
    show();
    const u = userEvent.setup();
    await u.selectOptions(warehouse(), NORTH_ID);
    expect(undoButton()).toHaveAttribute('type', 'button');
  });

  it('T-35 — during a Save in flight Undo is not rendered (mut: render it while busy → red)', async () => {
    const answer = held();
    stubFetch([answer.reply]);
    show();
    const u = userEvent.setup();
    await u.selectOptions(warehouse(), NORTH_ID);
    expect(undoButton()).not.toBeNull();
    await u.click(save());
    await waitFor(() => expect(save()).toHaveAttribute('aria-busy', 'true'));
    expect(undoButton()).toBeNull();
  });

  it('T-10b — Undo while the chosen customer’s addresses load, then the late answer: only the order’s customer’s addresses (mut: commit the late answer → red)', async () => {
    const late = held();
    stubFetch([CUSTOMERS(), late.reply]);
    show();
    const u = userEvent.setup();
    await choose(u, 'ACME');
    await u.click(undoButton()!);
    await act(async () => late.release(ADDRESSES([ACME_SHIP])));
    expect(optionTexts(shipTo())).toEqual([SALES_ORDER_HEADER.shipToKeep, NEW_SALES_ORDER.shipToOption('1 High Street', 'Leeds', 'LS1 1AA', 'GB'), NEW_SALES_ORDER.shipToOption('2 Dock Road', 'Hull', 'HU1 2BB', 'GB')]);
  });

  it('T-10d — choose C (read held), then choose D (read answers), then C’s late answer: Ship to keeps D’s addresses (mut: readChosen drops its counter and customer checks → red)', async () => {
    const lateAcme = held();
    const york = { id: '9d1e2f30-0000-4000-8000-00000000d005', kind: 'shipping', line: '9 Mill Lane', city: 'York', postal_code: 'YO1 9AA', country_code: 'GB' };
    stubFetch([CUSTOMERS(), lateAcme.reply, CUSTOMERS(), ADDRESSES([york])]);
    show();
    const u = userEvent.setup();
    await choose(u, 'ACME');
    await choose(u, 'NW2');
    await waitFor(() => expect(shipTo()).not.toHaveAttribute('aria-disabled'));
    await act(async () => lateAcme.release(ADDRESSES([ACME_SHIP])));
    await new Promise((r) => setTimeout(r, 0));
    expect(optionTexts(shipTo())).toEqual([NEW_SALES_ORDER.shipToPrompt, NEW_SALES_ORDER.shipToOption('9 Mill Lane', 'York', 'YO1 9AA', 'GB')]);
  });

  it('T-40c — choose C, C’s read answers, Undo → A’s list, never C’s (mut: write the chosen read into lastOwnAddresses → red)', async () => {
    stubFetch([CUSTOMERS(), ADDRESSES([ACME_SHIP])]);
    show();
    const u = userEvent.setup();
    await choose(u, 'ACME');
    await waitFor(() => expect(shipTo()).not.toHaveAttribute('aria-disabled'));
    await u.click(undoButton()!);
    expect(optionTexts(shipTo())).not.toContain(NEW_SALES_ORDER.shipToOption('5 Bay Street', 'Boston', '02101', 'US'));
    expect(optionTexts(shipTo())).toContain(NEW_SALES_ORDER.shipToOption('2 Dock Road', 'Hull', 'HU1 2BB', 'GB'));
  });

  it('T-31 — Undo after a lost answer removes the banner and restores the order as last committed (mut: keep the banner → red)', async () => {
    stubFetch([json(500, {})]);
    show();
    const u = userEvent.setup();
    await u.selectOptions(warehouse(), NORTH_ID);
    await u.click(save());
    expect(await screen.findByText(SALES_ORDER_PAGE.interrupted('SO-000123'))).toBeInTheDocument();
    await u.click(undoButton()!);
    expect(screen.queryByText(SALES_ORDER_PAGE.interrupted('SO-000123'))).toBeNull();
    expect((warehouse() as HTMLSelectElement).value).toBe(MAIN_ID);
  });
});

describe('S-4a — a 200 (F-A (a), D-2, D-10)', () => {
  // S-4b1 (G-17): S-4a's T-38 (one router refresh per saved) is replaced by T-21: the page writes the tab title itself.
  it('T-13a/T-21 — saved once, focus on the h1, Total and lines from ONE reading, no router refresh (mut: commit the body’s total alone → red; keep the refresh → red)', async () => {
    const body = draft({ warehouse: { id: NORTH_ID, name: 'North' }, total_amount: '999.0000' });
    const reading = draft({ warehouse: { id: NORTH_ID, name: 'North' }, total_amount: '150.0000' });
    stubFetch([json(200, body), json(200, reading), linesReply([line(1, { unit_price: '30.0000' })]), json(200, item(ITEM_A))]);
    show();
    const u = userEvent.setup();
    await u.selectOptions(warehouse(), NORTH_ID);
    await u.click(save());
    await waitFor(() => expect(document.body.textContent).toContain(SALES_ORDER_PAGE.saved('SO-000123')));
    expect(screen.getByText('150.00 GBP')).toBeInTheDocument();
    expect(screen.queryByText('999.00 GBP')).toBeNull();
    expect(document.body.textContent).toContain('30.00 GBP');
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus());
    expect(nav.refresh).not.toHaveBeenCalled();
    // The editor resets to the committed order: Nothing to save, no Undo.
    expect(save()).toHaveAttribute('aria-disabled', 'true');
    expect(undoButton()).toBeNull();
  });

  it('T-13 — the h1 follows the served customer after a customer change (mut: keep the loaded order → red)', async () => {
    const saved = draft({ customer: { id: ACME_ID, code: 'ACME', name: 'Acme Corp' }, ship_to_line: '5 Bay Street', ship_to_city: 'Boston', ship_to_postal_code: '02101', ship_to_country_code: 'US' });
    stubFetch([CUSTOMERS(), ADDRESSES([ACME_SHIP]), json(200, saved), ...reread(saved)]);
    show();
    const u = userEvent.setup();
    await choose(u, 'ACME');
    await waitFor(() => expect(shipTo()).not.toHaveAttribute('aria-disabled'));
    await u.selectOptions(shipTo(), ACME_SHIP_ID);
    await u.click(save());
    expect(await screen.findByRole('heading', { level: 1, name: 'SO-000123 — ACME — Acme Corp' })).toBeInTheDocument();
  });

  it('T-40b — choose C, Save 200 with a reading naming C: no addresses read after the 200, Ship to at once offers Keep plus C’s (mut: always re-read on a changed customer → red)', async () => {
    const saved = draft({ customer: { id: ACME_ID, code: 'ACME', name: 'Acme Corp' }, ship_to_line: '5 Bay Street', ship_to_city: 'Boston', ship_to_postal_code: '02101', ship_to_country_code: 'US' });
    const calls = stubFetch([CUSTOMERS(), ADDRESSES([ACME_SHIP]), json(200, saved), ...reread(saved)]);
    show();
    const u = userEvent.setup();
    await choose(u, 'ACME');
    await waitFor(() => expect(shipTo()).not.toHaveAttribute('aria-disabled'));
    await u.selectOptions(shipTo(), ACME_SHIP_ID);
    await u.click(save());
    await waitFor(() => expect(document.body.textContent).toContain(SALES_ORDER_PAGE.saved('SO-000123')));
    expect(addressReads(calls)).toHaveLength(1);
    expect(optionTexts(shipTo())).toEqual([SALES_ORDER_HEADER.shipToKeep, NEW_SALES_ORDER.shipToOption('5 Bay Street', 'Boston', '02101', 'US')]);
  });

  it('T-40 — a committed reading naming a customer in neither list → a read for that customer, never the old list (mut: reuse the held list → red)', async () => {
    // The order was changed elsewhere to ACME; this Save changed only the warehouse.
    const reading = draft({ customer: { id: ACME_ID, code: 'ACME', name: 'Acme Corp' }, warehouse: { id: NORTH_ID, name: 'North' } });
    const calls = stubFetch([json(200, reading), ...reread(reading), ADDRESSES([ACME_SHIP])]);
    show();
    const u = userEvent.setup();
    await u.selectOptions(warehouse(), NORTH_ID);
    await u.click(save());
    await waitFor(() => expect(addressReads(calls)).toHaveLength(1));
    expect(addressReads(calls)[0]!.url).toContain(`/customers/${ACME_ID}/addresses`);
    await waitFor(() => expect(optionTexts(shipTo())).toContain(NEW_SALES_ORDER.shipToOption('5 Bay Street', 'Boston', '02101', 'US')));
    expect(optionTexts(shipTo())).not.toContain(NEW_SALES_ORDER.shipToOption('2 Dock Road', 'Hull', 'HU1 2BB', 'GB'));
  });

  it('D-7 loading row — while that read runs: shipToNow then addressesLoading, Keep only, aria-disabled; Save stays for a warehouse change (mut: show the old list → red)', async () => {
    const reading = draft({ customer: { id: ACME_ID, code: 'ACME', name: 'Acme Corp' }, ship_to_line: '5 Bay Street', ship_to_city: 'Boston', ship_to_postal_code: '02101', ship_to_country_code: 'US' });
    const late = held();
    stubFetch([json(200, reading), ...reread(reading), late.reply]);
    show();
    const u = userEvent.setup();
    await u.selectOptions(warehouse(), NORTH_ID);
    await u.click(save());
    await waitFor(() => expect(shipTo()).toHaveAttribute('aria-disabled', 'true'));
    expect(optionTexts(shipTo())).toEqual([SALES_ORDER_HEADER.shipToKeep]);
    const hints = describedBy(shipTo()).join(' ');
    // Both present (an absent one would make indexOf -1 and pass the order check), then in that order.
    expect(hints).toContain(SALES_ORDER_HEADER.shipToNow('5 Bay Street', 'Boston', '02101', 'US'));
    expect(hints).toContain(NEW_SALES_ORDER.addressesLoading);
    expect(hints.indexOf(SALES_ORDER_HEADER.shipToNow('5 Bay Street', 'Boston', '02101', 'US'))).toBeLessThan(hints.indexOf(NEW_SALES_ORDER.addressesLoading));
    // The committed reading holds the order's warehouse (MAIN); choosing North is a change the keep does not block.
    await u.selectOptions(warehouse(), NORTH_ID);
    expect(save()).not.toHaveAttribute('aria-disabled');
  });

  it('T-13c/T-13d — the re-read after a 200 fails: saved AND key 45; the body’s total over lines read again (mut: no region → red; commit the body with the old lines → red)', async () => {
    const body = draft({ warehouse: { id: NORTH_ID, name: 'North' }, total_amount: '120.0000' });
    stubFetch([json(200, body), json(500, {}), linesReply([line(1, { unit_price: '24.0000' })]), json(200, item(ITEM_A))]);
    show();
    const u = userEvent.setup();
    await u.selectOptions(warehouse(), NORTH_ID);
    await u.click(save());
    await waitFor(() => expect(document.body.textContent).toContain(SALES_ORDER_PAGE.saved('SO-000123')));
    expect(await screen.findByText(SALES_ORDER_PAGE.rereadFailed)).toBeInTheDocument();
    expect(screen.getByText('120.00 GBP')).toBeInTheDocument();
    expect(document.body.textContent).toContain('24.00 GBP');
  });

  it('T-34 — key 45’s Retry commits the order and its lines together (mut: commit the order alone → red)', async () => {
    const body = draft({ warehouse: { id: NORTH_ID, name: 'North' } });
    const fresh = draft({ warehouse: { id: NORTH_ID, name: 'North' }, total_amount: '175.0000' });
    stubFetch([json(200, body), json(500, {}), linesReply(), json(200, item(ITEM_A)), json(200, fresh), linesReply([line(1, { unit_price: '35.0000' })]), json(200, item(ITEM_A))]);
    show();
    const u = userEvent.setup();
    await u.selectOptions(warehouse(), NORTH_ID);
    await u.click(save());
    await screen.findByText(SALES_ORDER_PAGE.rereadFailed);
    await u.click(screen.getAllByRole('button', { name: 'Retry' })[0]!);
    await waitFor(() => expect(screen.queryByText(SALES_ORDER_PAGE.rereadFailed)).toBeNull());
    expect(screen.getByText('175.00 GBP')).toBeInTheDocument();
    expect(document.body.textContent).toContain('35.00 GBP');
  });
});

describe('S-4a — a 422 (F-D, D-9)', () => {
  it('T-14 — /customer_id: customerGone beside the kept choice, focus Change, no served text (mut: render the served text → red)', async () => {
    stubFetch([CUSTOMERS(), ADDRESSES([ACME_SHIP]), invalid(gone('/customer_id'))]);
    show();
    const u = userEvent.setup();
    await choose(u, 'ACME');
    await waitFor(() => expect(shipTo()).not.toHaveAttribute('aria-disabled'));
    await u.selectOptions(shipTo(), ACME_SHIP_ID);
    await u.click(save());
    expect(await screen.findByText(SALES_ORDER_HEADER.customerGone)).toBeInTheDocument();
    expect(screen.getByText('ACME — Acme Corp')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(SERVED_GONE['/customer_id']);
    await waitFor(() => expect(changeButton()).toHaveFocus());
  });

  it('T-15 — /warehouse_id: warehouseGone, one re-read, the order’s own put back when the chosen is gone (mut: skip the re-read → red)', async () => {
    const calls = stubFetch([invalid(gone('/warehouse_id')), json(200, page([MAIN]))]);
    show();
    const u = userEvent.setup();
    await u.selectOptions(warehouse(), NORTH_ID);
    await u.click(save());
    expect(await screen.findByText(SALES_ORDER_HEADER.warehouseGone)).toBeInTheDocument();
    await waitFor(() => expect(gets(calls).filter((c) => c.url.includes('/warehouses'))).toHaveLength(1));
    await waitFor(() => expect((warehouse() as HTMLSelectElement).value).toBe(MAIN_ID));
  });

  it('T-16 — /ship_to_address_id unknown_reference: addressGone, one addresses re-read (mut: skip the re-read → red)', async () => {
    const calls = stubFetch([invalid(gone('/ship_to_address_id')), ADDRESSES([SHIP1])]);
    show();
    const u = userEvent.setup();
    await u.selectOptions(shipTo(), SHIP2_ID);
    await u.click(save());
    expect(await screen.findByText(SALES_ORDER_HEADER.addressGone)).toBeInTheDocument();
    await waitFor(() => expect(addressReads(calls)).toHaveLength(1));
    await waitFor(() => expect((shipTo() as HTMLSelectElement).value).toBe(''));
  });

  // Sales S-4b1 key 54c (FE-R20 (c); s4b-fe-lead-confirms.md F-2 item 11): one sentence, chosen after the one re-read.
  it('T-32 — customer unsent and the re-read still lists the sent address → addressChangedElsewhere, never addressGone first (mut: drop the customer-sent condition → red in the next case)', async () => {
    stubFetch([invalid(gone('/ship_to_address_id')), ADDRESSES([SHIP1, SHIP2])]);
    show();
    const u = userEvent.setup();
    await u.selectOptions(shipTo(), SHIP2_ID);
    await u.click(save());
    expect(await screen.findByText(SALES_ORDER_HEADER.addressChangedElsewhere)).toBeInTheDocument();
    expect(screen.queryByText(SALES_ORDER_HEADER.addressGone)).toBeNull();
    expect((shipTo() as HTMLSelectElement).value).toBe(SHIP2_ID);
    expect(describedBy(shipTo())).toContain(SALES_ORDER_HEADER.addressChangedElsewhere);
  });

  it('T-32 — customer SENT and the re-read lists the chosen address → addressGone (mut: drop the customer-sent condition → red)', async () => {
    stubFetch([CUSTOMERS(), ADDRESSES([ACME_SHIP]), invalid(gone('/ship_to_address_id')), ADDRESSES([ACME_SHIP])]);
    show();
    const u = userEvent.setup();
    await choose(u, 'ACME');
    await waitFor(() => expect(shipTo()).not.toHaveAttribute('aria-disabled'));
    await u.selectOptions(shipTo(), ACME_SHIP_ID);
    await u.click(save());
    expect(await screen.findByText(SALES_ORDER_HEADER.addressGone)).toBeInTheDocument();
    expect(screen.queryByText(SALES_ORDER_HEADER.addressChangedElsewhere)).toBeNull();
  });

  it('T-32 — customer unsent, the address not listed → addressGone; the re-read failed → addressGone', async () => {
    stubFetch([invalid(gone('/ship_to_address_id')), ADDRESSES([SHIP1])]);
    const first = show();
    const u = userEvent.setup();
    await u.selectOptions(shipTo(), SHIP2_ID);
    await u.click(save());
    expect(await screen.findByText(SALES_ORDER_HEADER.addressGone)).toBeInTheDocument();
    first.unmount();
    vi.unstubAllGlobals();
    stubFetch([invalid(gone('/ship_to_address_id')), json(500, {})]);
    show();
    await u.selectOptions(shipTo(), SHIP2_ID);
    await u.click(save());
    expect(await screen.findByText(SALES_ORDER_HEADER.addressGone)).toBeInTheDocument();
    expect(screen.queryByText(SALES_ORDER_HEADER.addressChangedElsewhere)).toBeNull();
  });

  it('T-17 — the FK fallback on a warehouse-only Save: only warehouseGone; nothing beside the untouched customer (mut: map every pointer → red)', async () => {
    stubFetch([invalid(gone('/customer_id'), gone('/warehouse_id')), json(200, page([MAIN, NORTH]))]);
    show();
    const u = userEvent.setup();
    await u.selectOptions(warehouse(), NORTH_ID);
    await u.click(save());
    expect(await screen.findByText(SALES_ORDER_HEADER.warehouseGone)).toBeInTheDocument();
    expect(screen.queryByText(SALES_ORDER_HEADER.customerGone)).toBeNull();
    expect(screen.queryByText(MIXED_FIELDS_TOO)).toBeNull();
  });

  it('T-29 — the FK fallback on a ship-to-only Save (both pointers unsent): REFUSED_WITHOUT_MESSAGE under Not saved, choices kept, no re-read (mut: render nothing → red)', async () => {
    const calls = stubFetch([invalid(gone('/customer_id'), gone('/warehouse_id'))]);
    show();
    const u = userEvent.setup();
    await u.selectOptions(shipTo(), SHIP2_ID);
    await u.click(save());
    expect(await screen.findByText(NOT_SAVED)).toBeInTheDocument();
    expect(screen.getByText(REFUSED_WITHOUT_MESSAGE)).toBeInTheDocument();
    expect(screen.queryByText(SALES_ORDER_HEADER.customerGone)).toBeNull();
    expect(screen.queryByText(SALES_ORDER_HEADER.warehouseGone)).toBeNull();
    expect((shipTo() as HTMLSelectElement).value).toBe(SHIP2_ID);
    expect(orderReads(calls)).toHaveLength(0);
  });

  it('T-18 — mixed: Not saved + REFUSED_WITHOUT_MESSAGE + MIXED_FIELDS_TOO, the field sentence kept (mut: show the served form error → red)', async () => {
    stubFetch([invalid(gone('/warehouse_id'), { pointer: '', code: 'something_else', message: 'Served form error.' }), json(500, {})]);
    show();
    const u = userEvent.setup();
    await u.selectOptions(warehouse(), NORTH_ID);
    await u.click(save());
    expect(await screen.findByText(MIXED_FIELDS_TOO)).toBeInTheDocument();
    expect(screen.getByText(REFUSED_WITHOUT_MESSAGE)).toBeInTheDocument();
    expect(screen.getByText(SALES_ORDER_HEADER.warehouseGone)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('Served form error.');
  });

  it('the empty 422 — errors: [] → generic, and no GetSalesOrder request (mut: violations.length > 0 → red)', async () => {
    const calls = stubFetch([invalid()]);
    show();
    const u = userEvent.setup();
    await u.selectOptions(warehouse(), NORTH_ID);
    await u.click(save());
    expect(await screen.findByText(REFUSED_WITHOUT_MESSAGE)).toBeInTheDocument();
    expect(orderReads(calls)).toHaveLength(0);
  });
});

describe('S-4a — a 409: the reading first, then the rule (F-E, D-3)', () => {
  it('T-19/T-22b — re-read confirmed (contention served): the editor goes; noLongerDraft "…it\'s confirmed…" under Not saved (mut: key by rule only → red)', async () => {
    const confirmed = draft({ status: 'confirmed', ordered_at: '2026-03-04T11:00:00Z' });
    stubFetch([refused('transaction.contention', CONTENTION), json(200, confirmed), linesReply(), json(200, item(ITEM_A))]);
    show();
    const u = userEvent.setup();
    await u.selectOptions(warehouse(), NORTH_ID);
    await u.click(save());
    expect(await screen.findByText(SALES_ORDER_PAGE.noLongerDraft('SO-000123', 'confirmed'))).toBeInTheDocument();
    expect(SALES_ORDER_PAGE.noLongerDraft('SO-000123', 'confirmed')).toContain("it's confirmed");
    expect(screen.queryByRole('button', { name: SALES_ORDER_PAGE.save })).toBeNull();
    expect(screen.queryByText(CONTENTION)).toBeNull();
    await waitFor(() => expect(screen.getByText(NOT_SAVED)).toHaveFocus());
  });

  it('T-21/T-22c — re-read deleted (contention served): deletedElsewhere, key 44’s banner, no editor; "archived" appears nowhere (mut: show the served contention sentence → red)', async () => {
    const deleted = draft({ archived_at: '2026-03-05T09:00:00Z' });
    const calls = stubFetch([refused('transaction.contention', CONTENTION), json(200, deleted)]);
    show();
    const u = userEvent.setup();
    await u.selectOptions(warehouse(), NORTH_ID);
    await u.click(save());
    expect(await screen.findByText(SALES_ORDER_PAGE.deletedElsewhere('SO-000123'))).toBeInTheDocument();
    expect(document.body.textContent).toContain(SALES_ORDER_PAGE.deletedBefore);
    expect(screen.queryByRole('button', { name: SALES_ORDER_PAGE.save })).toBeNull();
    expect(screen.queryByText(CONTENTION)).toBeNull();
    expect(document.body.textContent).not.toMatch(/archived/i);
    // A deleted reading carries no lines: none read, none shown.
    expect(gets(calls).filter((c) => c.url.includes('/lines'))).toHaveLength(0);
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('T-21c — an unknown-rule 409 whose re-read is deleted → deletedElsewhere, editor gone (mut: show REFUSED_WITHOUT_MESSAGE → red)', async () => {
    stubFetch([refused('sales_order.something_new', 'Served.'), json(200, draft({ archived_at: '2026-03-05T09:00:00Z' }))]);
    show();
    const u = userEvent.setup();
    await u.selectOptions(warehouse(), NORTH_ID);
    await u.click(save());
    expect(await screen.findByText(SALES_ORDER_PAGE.deletedElsewhere('SO-000123'))).toBeInTheDocument();
    expect(screen.queryByText(REFUSED_WITHOUT_MESSAGE)).toBeNull();
  });

  it('T-22 — contention, re-read a live draft: the served sentence under Not saved, choices kept, editor stays (mut: generic → red)', async () => {
    stubFetch([refused('transaction.contention', CONTENTION), json(200, draft())]);
    show();
    const u = userEvent.setup();
    await u.selectOptions(warehouse(), NORTH_ID);
    await u.click(save());
    expect(await screen.findByText(CONTENTION)).toBeInTheDocument();
    expect((warehouse() as HTMLSelectElement).value).toBe(NORTH_ID);
    expect(save()).toBeInTheDocument();
  });

  it('T-21b — is_archived, re-read a live draft: REFUSED_WITHOUT_MESSAGE, editor stays (mut: key by rule only → red)', async () => {
    stubFetch([refused('sales_order.is_archived', 'This sales order is archived.'), json(200, draft())]);
    show();
    const u = userEvent.setup();
    await u.selectOptions(warehouse(), NORTH_ID);
    await u.click(save());
    expect(await screen.findByText(REFUSED_WITHOUT_MESSAGE)).toBeInTheDocument();
    expect(save()).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/archived/i);
  });

  it('T-20/T-20b — is_editable_only_while_draft or is_archived with a failed re-read: changedSinceLoaded plus key 45; an ok Retry commits the reading (mut: show nothing beyond key 45 → red)', async () => {
    const confirmed = draft({ status: 'confirmed', ordered_at: '2026-03-04T11:00:00Z' });
    stubFetch([refused('sales_order.is_archived', 'Served.'), json(500, {}), json(200, confirmed), linesReply(), json(200, item(ITEM_A))]);
    show();
    const u = userEvent.setup();
    await u.selectOptions(warehouse(), NORTH_ID);
    await u.click(save());
    expect(await screen.findByText(SALES_ORDER_PAGE.changedSinceLoaded('SO-000123'))).toBeInTheDocument();
    expect(screen.getByText(SALES_ORDER_PAGE.rereadFailed)).toBeInTheDocument();
    await u.click(screen.getAllByRole('button', { name: 'Retry' })[0]!);
    await waitFor(() => expect(screen.queryByRole('button', { name: SALES_ORDER_PAGE.save })).toBeNull());
    expect(screen.queryByText(SALES_ORDER_PAGE.rereadFailed)).toBeNull();
  });

  it('T-30 — noLongerDraft with an unknown status renders it as served (mut: drop hasOwn → red, a crash)', () => {
    expect(SALES_ORDER_PAGE.noLongerDraft('SO-000123', 'on_hold')).toBe("SO-000123 is no longer a draft: it's on_hold, so it can't be changed.");
  });
});

describe('S-4a — every other answer (F-E, T-23a–d, T-25)', () => {
  it('T-23a — 403: SALES_FORBIDDEN with Edit draft sales orders under Not saved (mut: drop the label → red)', async () => {
    stubFetch([problem(403, 'permission-denied', { required_permission: 'sales_order.edit' })]);
    show();
    const u = userEvent.setup();
    await u.selectOptions(warehouse(), NORTH_ID);
    await u.click(save());
    expect(await screen.findByText(NOT_SAVED)).toBeInTheDocument();
    expect(document.body.textContent).toContain(SALES_FORBIDDEN.before);
    expect(document.body.textContent).toContain('Edit draft sales orders');
  });

  it('T-23b — 404: PAGE_STATES.notFoundInline under Not saved (mut: show the served detail → red)', async () => {
    stubFetch([problem(404, 'not-found', { detail: 'Served detail.' })]);
    show();
    const u = userEvent.setup();
    await u.selectOptions(warehouse(), NORTH_ID);
    await u.click(save());
    expect(await screen.findByText(PAGE_STATES.notFoundInline)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('Served detail.');
  });

  it('T-23c — a lost answer: interrupted(number) under Went wrong / Couldn’t reach, choices kept (mut: generic instead → red)', async () => {
    stubFetch([json(500, {})]);
    show();
    const u = userEvent.setup();
    await u.selectOptions(warehouse(), NORTH_ID);
    await u.click(save());
    expect(await screen.findByText(SALES_ORDER_PAGE.interrupted('SO-000123'))).toBeInTheDocument();
    expect(screen.getByText(new RegExp(`^(${WENT_WRONG}|${COULD_NOT_REACH})$`))).toBeInTheDocument();
    expect((warehouse() as HTMLSelectElement).value).toBe(NORTH_ID);
  });

  it('T-23d — 401: nothing rendered by the editor (mut: render a banner → red)', async () => {
    // The BFF's own 401 (the session ended), as item-create.test.tsx's 401 case sends it.
    const calls = stubFetch([new Response(JSON.stringify({ type: 'urn:erp:bff:session-ended', title: 'x', status: 401 }), { status: 401, headers: { 'content-type': 'application/problem+json' } })]);
    show();
    const u = userEvent.setup();
    await u.selectOptions(warehouse(), NORTH_ID);
    await u.click(save());
    await waitFor(() => expect(save()).not.toHaveAttribute('aria-busy'));
    // S-4a commit RED L-6 (carried into S-4b1): the PATCH was sent, so the absence below is an answer's, not a press never made.
    expect(patches(calls)).toHaveLength(1);
    expect(screen.queryByText(NOT_SAVED)).toBeNull();
    expect(screen.queryByText(SALES_ORDER_PAGE.interrupted('SO-000123'))).toBeNull();
  });

  it('T-25 — a second press during a Save sends nothing (mut: no in-flight guard → two PATCHes)', async () => {
    const answer = held();
    const calls = stubFetch([answer.reply]);
    show();
    const u = userEvent.setup();
    await u.selectOptions(warehouse(), NORTH_ID);
    await u.click(save());
    await u.click(save());
    expect(patches(calls)).toHaveLength(1);
    // The Button's loading state blocks that click on its own; a submit reaching the form (e.g. requestSubmit) is refused by
    // the form's in-flight guard.
    fireEvent.submit(save().closest('form')!);
    expect(patches(calls)).toHaveLength(1);
  });

  it('T-21 — a Save committing another customer sets the tab title in the pageTitle form, no refresh (mut: keep the refresh → red; write the title without pageTitle → red)', async () => {
    const saved = draft({ customer: { id: ACME_ID, code: 'ACME', name: 'Acme Corp' }, ship_to_line: '5 Bay Street', ship_to_city: 'Boston', ship_to_postal_code: '02101', ship_to_country_code: 'US' });
    stubFetch([CUSTOMERS(), ADDRESSES([ACME_SHIP]), json(200, saved), ...reread(saved)]);
    document.title = 'sentinel';
    show();
    const u = userEvent.setup();
    await choose(u, 'ACME');
    await waitFor(() => expect(shipTo()).not.toHaveAttribute('aria-disabled'));
    await u.selectOptions(shipTo(), ACME_SHIP_ID);
    await u.click(save());
    await waitFor(() => expect(document.title).toBe(pageTitle(SALES_ORDER_PAGE.title('SO-000123', 'ACME', 'Acme Corp'))));
    expect(nav.refresh).not.toHaveBeenCalled();
  });

  it('T-21 — a warehouse-only Save leaves the tab title as it was; a refusal never refreshes (mut: write the title on every commit → red)', async () => {
    const reading = draft({ warehouse: { id: NORTH_ID, name: 'North' } });
    stubFetch([json(200, reading), ...reread(reading), refused('transaction.contention', CONTENTION), json(200, reading)]);
    document.title = 'sentinel';
    show();
    const u = userEvent.setup();
    await u.selectOptions(warehouse(), NORTH_ID);
    await u.click(save());
    await waitFor(() => expect(document.body.textContent).toContain(SALES_ORDER_PAGE.saved('SO-000123')));
    expect(document.title).toBe('sentinel');
    await u.selectOptions(warehouse(), MAIN_ID);
    await u.click(save());
    await screen.findByText(CONTENTION);
    expect(document.title).toBe('sentinel');
    expect(nav.refresh).not.toHaveBeenCalled();
  });

  it('T-24 — no served UpdateSalesOrder sentence appears except contention’s (mut: render any served text → red)', async () => {
    stubFetch([refused('sales_order.is_editable_only_while_draft', 'Only a draft sales order can be changed.'), json(500, {})]);
    show();
    const u = userEvent.setup();
    await u.selectOptions(warehouse(), NORTH_ID);
    await u.click(save());
    await screen.findByText(SALES_ORDER_PAGE.changedSinceLoaded('SO-000123'));
    expect(document.body.textContent).not.toContain('Only a draft sales order can be changed.');
  });
});

describe('S-4a — committed state (D-10)', () => {
  it('a refresh that brings older props after a newer commit does not roll the page back (mut: render from props → red)', async () => {
    const reading = draft({ warehouse: { id: NORTH_ID, name: 'North' }, total_amount: '150.0000' });
    stubFetch([json(200, reading), ...reread(reading)]);
    const { rerender } = show();
    const u = userEvent.setup();
    await u.selectOptions(warehouse(), NORTH_ID);
    await u.click(save());
    await waitFor(() => expect(screen.getByText('150.00 GBP')).toBeInTheDocument());
    // renderWired wraps in the providers inline, so the rerender wraps again (same element types: React keeps the state).
    rerender(
      <TooltipProvider>
        <BffProvider session={{ sid: SID, tz: TZ }} reload={() => {}}>
          <SalesOrderPage order={draft()} lines={{ kind: 'ok', lines: LINES, units: { [ITEM_A]: 'EA' } }} fulfilAccess={null} viewerId={VIEWER} canOpenCustomer={false} canOpenWarehouse={false} canReadLines canEdit edit={{ warehouses: WAREHOUSES, addresses: OWN }} />
        </BffProvider>
      </TooltipProvider>,
    );
    expect(screen.getByText('150.00 GBP')).toBeInTheDocument();
    expect((warehouse() as HTMLSelectElement).value).toBe(NORTH_ID);
  });
});

describe('S-4a — LinesSection follows the page’s commits (D-2 3, M-2)', () => {
  it('T-39b — the section’s Retry answers first, then a Save 200 commits newer lines: the rows become the Save’s (mut: show a Retry answer from an older generation → red)', async () => {
    const reading = draft({ warehouse: { id: NORTH_ID, name: 'North' }, total_amount: '140.0000' });
    stubFetch([linesReply([line(1, { unit_price: '11.0000' })]), json(200, item(ITEM_A)), json(200, reading), json(200, reading), linesReply([line(1, { unit_price: '28.0000' })]), json(200, item(ITEM_A))]);
    show(draft(), {}, { lines: { kind: 'server-error' } });
    const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(document.body.textContent).toContain('11.00 GBP'));
    await u.selectOptions(warehouse(), NORTH_ID);
    await u.click(save());
    await waitFor(() => expect(document.body.textContent).toContain('28.00 GBP'));
    expect(document.body.textContent).not.toContain('11.00 GBP');
  });

  it('T-39 — the section’s Retry in flight, then a Save 200 commits newer lines, then the Retry answers: the rows stay the Save’s, nothing announced (mut: drop the from check → red)', async () => {
    const retryLines = held();
    const reading = draft({ warehouse: { id: NORTH_ID, name: 'North' }, total_amount: '140.0000' });
    stubFetch([retryLines.reply, json(200, reading), json(200, reading), linesReply([line(1, { unit_price: '28.0000' })]), json(200, item(ITEM_A)), json(200, item(ITEM_A))]);
    show(draft(), {}, { lines: { kind: 'server-error' } });
    const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await u.selectOptions(warehouse(), NORTH_ID);
    await u.click(save());
    await waitFor(() => expect(document.body.textContent).toContain('28.00 GBP'));
    await act(async () => retryLines.release(linesReply([line(1, { unit_price: '11.0000' })])));
    await new Promise((r) => setTimeout(r, 0));
    expect(document.body.textContent).toContain('28.00 GBP');
    expect(document.body.textContent).not.toContain('11.00 GBP');
    expect(document.body.textContent).not.toContain(SALES_ORDER_LINES.count(1));
  });
});

// s4a-deviations-red.md (D-B, D-B-1, D-C), applied as prescribed: two read counters, the promotion branch moving the own
// counter on, and the purchasing commit rule (po-5-red M-1) with an explicit reset on the form's own `saved`.
const SOUTH_ID = '7b1c2d3e-0000-4000-8000-00000000b003';
const ACME_ORDER = draft({ customer: { id: ACME_ID, code: 'ACME', name: 'Acme Corp' }, warehouse: { id: NORTH_ID, name: 'North' }, ship_to_line: '5 Bay Street', ship_to_city: 'Boston', ship_to_postal_code: '02101', ship_to_country_code: 'US' });
const BOSTON = NEW_SALES_ORDER.shipToOption('5 Bay Street', 'Boston', '02101', 'US');

describe('S-4a — the two read counters (deviations RED D-B, D-B-1)', () => {
  it('T-40d — a commit names B (neither list), B’s read in flight, choose C, Undo, B answers → Keep plus B’s addresses, not the loading row (mut: readOwn numbered from chosenReads → red)', async () => {
    const ownB = held();
    stubFetch([json(200, ACME_ORDER), ...reread(ACME_ORDER), ownB.reply, CUSTOMERS(), ADDRESSES([SHIP1])]);
    show();
    const u = userEvent.setup();
    await u.selectOptions(warehouse(), NORTH_ID);
    await u.click(save());
    await waitFor(() => expect(shipTo()).toHaveAttribute('aria-disabled', 'true'));
    await choose(u, 'NW2');
    await u.click(undoButton()!);
    await act(async () => ownB.release(ADDRESSES([ACME_SHIP])));
    await waitFor(() => expect(shipTo()).not.toHaveAttribute('aria-disabled'));
    expect(optionTexts(shipTo())).toEqual([SALES_ORDER_HEADER.shipToKeep, BOSTON]);
  });

  it('T-40e — an old own Retry for A answers after a later promotion of A: Ship to stays on the promoted list (mut: drop the promotion-branch setOwnFor(null) → red)', async () => {
    const oldRetry = held();
    const backToNw = draft({ warehouse: { id: NORTH_ID, name: 'North' }, ship_to_line: '2 Dock Road', ship_to_city: 'Hull', ship_to_postal_code: 'HU1 2BB' });
    stubFetch([oldRetry.reply, CUSTOMERS(), ADDRESSES([ACME_SHIP]), json(200, ACME_ORDER), ...reread(ACME_ORDER), CUSTOMERS(), ADDRESSES([SHIP2]), json(200, backToNw), ...reread(backToNw)]);
    show(draft(), { addresses: { kind: 'server-error' } });
    const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await choose(u, 'ACME');
    await waitFor(() => expect(shipTo()).not.toHaveAttribute('aria-disabled'));
    await u.selectOptions(shipTo(), ACME_SHIP_ID);
    await u.click(save());
    await screen.findByRole('heading', { level: 1, name: 'SO-000123 — ACME — Acme Corp' });
    await choose(u, 'NW');
    await waitFor(() => expect(shipTo()).not.toHaveAttribute('aria-disabled'));
    await u.selectOptions(shipTo(), SHIP2_ID);
    await u.click(save());
    await screen.findByRole('heading', { level: 1, name: 'SO-000123 — NW — Northwind' });
    await act(async () => oldRetry.release(ADDRESSES([SHIP1])));
    await new Promise((r) => setTimeout(r, 0));
    expect(optionTexts(shipTo())).toEqual([SALES_ORDER_HEADER.shipToKeep, NEW_SALES_ORDER.shipToOption('2 Dock Road', 'Hull', 'HU1 2BB', 'GB')]);
  });
});

describe('S-4a — a commit keeps a choice unless what it was made against changed (deviations RED D-C; po-5-red M-1)', () => {
  /** Choose ACME, pick its address, change the warehouse, Save → 409 contention whose re-read fails (key 45 shows). */
  async function toKey45(u: ReturnType<typeof userEvent.setup>) {
    await choose(u, 'ACME');
    await waitFor(() => expect(shipTo()).not.toHaveAttribute('aria-disabled'));
    await u.selectOptions(shipTo(), ACME_SHIP_ID);
    await u.selectOptions(warehouse(), NORTH_ID);
    await u.click(save());
    await screen.findByText(SALES_ORDER_PAGE.rereadFailed);
    expect(screen.getByText(CONTENTION)).toBeInTheDocument();
  }
  const retry45 = (u: ReturnType<typeof userEvent.setup>) => u.click(screen.getAllByRole('button', { name: 'Retry' })[0]!);

  it('T-41 — key 45’s Retry reads a live draft, same customer and warehouse: every choice kept, no new addresses read, Undo shown, Save enabled (mut: reset the choices on every commit → red)', async () => {
    const calls = stubFetch([CUSTOMERS(), ADDRESSES([ACME_SHIP]), refused('transaction.contention', CONTENTION), json(500, {}), ...reread(draft())]);
    show();
    const u = userEvent.setup();
    await toKey45(u);
    await retry45(u);
    await waitFor(() => expect(screen.queryByText(SALES_ORDER_PAGE.rereadFailed)).toBeNull());
    expect(screen.getByText('ACME — Acme Corp')).toBeInTheDocument();
    expect((shipTo() as HTMLSelectElement).value).toBe(ACME_SHIP_ID);
    expect(optionTexts(shipTo())).toContain(BOSTON);
    expect((warehouse() as HTMLSelectElement).value).toBe(NORTH_ID);
    expect(addressReads(calls)).toHaveLength(1);
    expect(undoButton()).not.toBeNull();
    expect(save()).not.toHaveAttribute('aria-disabled');
  });

  it('T-41b — the Retry’s reading serves a different warehouse: the warehouse follows it; customer and address choices stay (mut: keep the warehouse choice whatever is served → red)', async () => {
    const moved = draft({ warehouse: { id: SOUTH_ID, name: 'South' } });
    stubFetch([CUSTOMERS(), ADDRESSES([ACME_SHIP]), refused('transaction.contention', CONTENTION), json(500, {}), ...reread(moved)]);
    show();
    const u = userEvent.setup();
    await toKey45(u);
    await retry45(u);
    await waitFor(() => expect((warehouse() as HTMLSelectElement).value).toBe(SOUTH_ID));
    expect(optionTexts(warehouse())[0]).toBe('South');
    expect(screen.getByText('ACME — Acme Corp')).toBeInTheDocument();
    expect((shipTo() as HTMLSelectElement).value).toBe(ACME_SHIP_ID);
  });

  it('T-41c — the Retry’s reading names customer D: customer unchanged (D), Keep this address, D’s addresses read, no C list (mut: keep C across a changed committed customer → red)', async () => {
    const toD = draft({ customer: { id: NW2_ID, code: 'NW2', name: 'Northwind Two' } });
    const calls = stubFetch([CUSTOMERS(), ADDRESSES([ACME_SHIP]), refused('transaction.contention', CONTENTION), json(500, {}), ...reread(toD), ADDRESSES([SHIP1])]);
    show();
    const u = userEvent.setup();
    await toKey45(u);
    await retry45(u);
    await waitFor(() => expect(addressReads(calls)).toHaveLength(2));
    expect(addressReads(calls)[1]!.url).toContain(`/customers/${NW2_ID}/addresses`);
    expect(screen.getByText('NW2 — Northwind Two')).toBeInTheDocument();
    expect(screen.queryByText('ACME — Acme Corp')).toBeNull();
    await waitFor(() => expect(optionTexts(shipTo())).toEqual([SALES_ORDER_HEADER.shipToKeep, NEW_SALES_ORDER.shipToOption('1 High Street', 'Leeds', 'LS1 1AA', 'GB')]));
    expect(optionTexts(shipTo())).not.toContain(BOSTON);
  });

  it('T-41d — key 45 showing, choose C (read held), Retry answers with the customer unchanged, then C answers → C’s addresses (mut: move the chosen counter on at that commit → red)', async () => {
    const acmeRead = held();
    stubFetch([refused('transaction.contention', CONTENTION), json(500, {}), CUSTOMERS(), acmeRead.reply, ...reread(draft())]);
    show();
    const u = userEvent.setup();
    await u.selectOptions(warehouse(), NORTH_ID);
    await u.click(save());
    await screen.findByText(SALES_ORDER_PAGE.rereadFailed);
    await choose(u, 'ACME');
    await retry45(u);
    await waitFor(() => expect(screen.queryByText(SALES_ORDER_PAGE.rereadFailed)).toBeNull());
    await act(async () => acmeRead.release(ADDRESSES([ACME_SHIP])));
    await waitFor(() => expect(shipTo()).not.toHaveAttribute('aria-disabled'));
    expect(optionTexts(shipTo())).toEqual([NEW_SALES_ORDER.shipToPrompt, BOSTON]);
  });

  it('T-42 — a ship-to-only Save and a warehouse-only Save, each answering 200: Keep this address, no Undo, Nothing to save (mut: drop the explicit saved reset → red on the ship-to-only case)', async () => {
    const shipped = draft({ ship_to_line: '2 Dock Road', ship_to_city: 'Hull', ship_to_postal_code: 'HU1 2BB' });
    stubFetch([json(200, shipped), ...reread(shipped)]);
    const first = show();
    const u = userEvent.setup();
    await u.selectOptions(shipTo(), SHIP2_ID);
    await u.click(save());
    await waitFor(() => expect(document.body.textContent).toContain(SALES_ORDER_PAGE.saved('SO-000123')));
    expect((shipTo() as HTMLSelectElement).value).toBe('');
    expect(optionTexts(shipTo())[0]).toBe(SALES_ORDER_HEADER.shipToKeep);
    expect(undoButton()).toBeNull();
    expect(save()).toHaveAttribute('aria-disabled', 'true');
    first.unmount();
    vi.unstubAllGlobals();
    const moved = draft({ warehouse: { id: NORTH_ID, name: 'North' } });
    stubFetch([json(200, moved), ...reread(moved)]);
    show();
    await u.selectOptions(warehouse(), NORTH_ID);
    await u.click(save());
    await waitFor(() => expect(document.body.textContent).toContain(SALES_ORDER_PAGE.saved('SO-000123')));
    expect(undoButton()).toBeNull();
    expect(save()).toHaveAttribute('aria-disabled', 'true');
  });
});

// A Save refused at Ship to waits for one re-read of the addresses before its sentence (key 54c), with Save pressable again.
// Whatever the person did meanwhile, that sentence lands only while it is still about what Ship to shows (FE-R20, FE-R22).
describe('S-4a — a late Ship to refusal never lands over what came after it', () => {
  const HIGH_STREET = NEW_SALES_ORDER.shipToOption('1 High Street', 'Leeds', 'LS1 1AA', 'GB');
  const DOCK_ROAD = NEW_SALES_ORDER.shipToOption('2 Dock Road', 'Hull', 'HU1 2BB', 'GB');
  const refusedShipTo = () => invalid(gone('/ship_to_address_id'));
  /** Picks `id`, Saves, and waits until the refusal's re-read is out and the form takes presses again. */
  async function refuseAt(u: ReturnType<typeof userEvent.setup>, calls: Recorded[], id: string) {
    await u.selectOptions(shipTo(), id);
    await u.click(save());
    await waitFor(() => expect(addressReads(calls)).toHaveLength(1));
    await waitFor(() => expect(undoButton()).not.toBeNull());
  }
  async function release(late: ReturnType<typeof held>, items: unknown[]) {
    await act(async () => late.release(ADDRESSES(items)));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
  function expectNoShipToRefusal() {
    expect(screen.queryByText(SALES_ORDER_HEADER.addressGone)).toBeNull();
    expect(screen.queryByText(SALES_ORDER_HEADER.addressChangedElsewhere)).toBeNull();
    expect(shipTo()).not.toHaveAttribute('aria-invalid');
  }

  it('T-43a — another address saved during the re-read: the late answer updates the list only; no sentence, focus stays on the h1 (mut: drop the turn comparison → red)', async () => {
    const late = held();
    const shipped = draft({ ship_to_line: '1 High Street', ship_to_city: 'Leeds', ship_to_postal_code: 'LS1 1AA' });
    const calls = stubFetch([refusedShipTo(), late.reply, json(200, shipped), ...reread(shipped)]);
    show();
    const u = userEvent.setup();
    await refuseAt(u, calls, SHIP2_ID);
    await u.selectOptions(shipTo(), SHIP1_ID);
    await u.click(save());
    await waitFor(() => expect(document.body.textContent).toContain(SALES_ORDER_PAGE.saved('SO-000123')));
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus());
    expect(patches(calls)).toHaveLength(2);
    await release(late, [SHIP1]);
    expect(optionTexts(shipTo())).toEqual([SALES_ORDER_HEADER.shipToKeep, HIGH_STREET]);
    expectNoShipToRefusal();
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
    expect(save()).toHaveAttribute('aria-disabled', 'true');
  });

  it('T-43b — the SAME address pressed again and saved: still no late sentence (mut: do not move the turn on at a press → red)', async () => {
    const late = held();
    const shipped = draft({ ship_to_line: '2 Dock Road', ship_to_city: 'Hull', ship_to_postal_code: 'HU1 2BB' });
    const calls = stubFetch([refusedShipTo(), late.reply, json(200, shipped), ...reread(shipped)]);
    show();
    const u = userEvent.setup();
    await refuseAt(u, calls, SHIP2_ID);
    await u.click(save());
    await waitFor(() => expect(document.body.textContent).toContain(SALES_ORDER_PAGE.saved('SO-000123')));
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus());
    await release(late, [SHIP1]);
    expect(optionTexts(shipTo())).toEqual([SALES_ORDER_HEADER.shipToKeep, HIGH_STREET]);
    expectNoShipToRefusal();
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
  });

  it('T-43c — the second press fails: its own banner and focus stand (mut: do not move the turn on at a press → red)', async () => {
    const late = held();
    const calls = stubFetch([refusedShipTo(), late.reply, json(500, {})]);
    show();
    const u = userEvent.setup();
    await refuseAt(u, calls, SHIP2_ID);
    await u.click(save());
    const heading = await screen.findByText(WENT_WRONG);
    await waitFor(() => expect(heading).toHaveFocus());
    await release(late, [SHIP2]);
    expect(optionTexts(shipTo())).toEqual([SALES_ORDER_HEADER.shipToKeep, DOCK_ROAD]);
    expect(screen.getByText(WENT_WRONG)).toHaveFocus();
    expect(document.body.textContent).toContain(SALES_ORDER_PAGE.interrupted('SO-000123'));
    expectNoShipToRefusal();
    expect((shipTo() as HTMLSelectElement).value).toBe(SHIP2_ID);
  });

  it('T-43d — the second press is refused at Ship to as well: nothing until its own re-read answers, then its one sentence (mut: do not move the turn on at a press → red)', async () => {
    const first = held();
    const second = held();
    const calls = stubFetch([refusedShipTo(), first.reply, refusedShipTo(), second.reply]);
    show();
    const u = userEvent.setup();
    await refuseAt(u, calls, SHIP2_ID);
    await u.click(save());
    await waitFor(() => expect(addressReads(calls)).toHaveLength(2));
    await release(first, [SHIP1]);
    expectNoShipToRefusal();
    await release(second, [SHIP1, SHIP2]);
    expect(await screen.findByText(SALES_ORDER_HEADER.addressChangedElsewhere)).toBeInTheDocument();
    expect(screen.queryByText(SALES_ORDER_HEADER.addressGone)).toBeNull();
    await waitFor(() => expect(shipTo()).toHaveFocus());
  });

  it('T-43e — another address picked during the re-read, not yet saved: no sentence beside it, and the pick is kept (mut: do not move the turn on at a pick → red)', async () => {
    const late = held();
    const calls = stubFetch([refusedShipTo(), late.reply]);
    show();
    const u = userEvent.setup();
    await refuseAt(u, calls, SHIP2_ID);
    await u.selectOptions(shipTo(), SHIP1_ID);
    await release(late, [SHIP1]);
    expect(optionTexts(shipTo())).toEqual([SALES_ORDER_HEADER.shipToKeep, HIGH_STREET]);
    expectNoShipToRefusal();
    expect((shipTo() as HTMLSelectElement).value).toBe(SHIP1_ID);
  });

  it('T-43f — another customer chosen during the re-read: no sentence under the new customer’s Ship to (mut: do not move the turn on at a choice → red)', async () => {
    const late = held();
    const calls = stubFetch([refusedShipTo(), late.reply, CUSTOMERS(), ADDRESSES([ACME_SHIP])]);
    show();
    const u = userEvent.setup();
    await refuseAt(u, calls, SHIP2_ID);
    await choose(u, 'ACME');
    await waitFor(() => expect(shipTo()).not.toHaveAttribute('aria-disabled'));
    await release(late, [SHIP1]);
    expectNoShipToRefusal();
    // The late list did land: it is the order's own customer's, shown again after Undo.
    await u.click(undoButton()!);
    expect(optionTexts(shipTo())).toEqual([SALES_ORDER_HEADER.shipToKeep, HIGH_STREET]);
  });

  it('T-43f — the order’s own customer chosen during the re-read: no sentence, focus stays on Change (mut: move the turn on only for another customer → red)', async () => {
    const late = held();
    const calls = stubFetch([refusedShipTo(), late.reply, CUSTOMERS()]);
    show();
    const u = userEvent.setup();
    await refuseAt(u, calls, SHIP2_ID);
    await choose(u, 'NW');
    await waitFor(() => expect(changeButton()).toHaveFocus());
    await release(late, [SHIP2]);
    expect(optionTexts(shipTo())).toEqual([SALES_ORDER_HEADER.shipToKeep, DOCK_ROAD]);
    expectNoShipToRefusal();
    expect(changeButton()).toHaveFocus();
  });

  it('T-43g — another customer and one of its addresses picked during the re-read: the pick is kept (mut: clear it whichever customer is shown → red)', async () => {
    const late = held();
    const calls = stubFetch([refusedShipTo(), late.reply, CUSTOMERS(), ADDRESSES([ACME_SHIP])]);
    show();
    const u = userEvent.setup();
    await refuseAt(u, calls, SHIP2_ID);
    await choose(u, 'ACME');
    await waitFor(() => expect(shipTo()).not.toHaveAttribute('aria-disabled'));
    await u.selectOptions(shipTo(), ACME_SHIP_ID);
    await release(late, [SHIP1]);
    expect((shipTo() as HTMLSelectElement).value).toBe(ACME_SHIP_ID);
    expectNoShipToRefusal();
    // The late list did land (as in T-43f).
    await u.click(undoButton()!);
    expect(optionTexts(shipTo())).toEqual([SALES_ORDER_HEADER.shipToKeep, HIGH_STREET]);
  });

  it('T-43h — Undo changes during the re-read: no sentence over the order as it is, focus stays on Change (mut: do not move the turn on at Undo → red)', async () => {
    const late = held();
    const calls = stubFetch([refusedShipTo(), late.reply]);
    show();
    const u = userEvent.setup();
    await refuseAt(u, calls, SHIP2_ID);
    await u.click(undoButton()!);
    await waitFor(() => expect(changeButton()).toHaveFocus());
    await release(late, [SHIP2]);
    expect(optionTexts(shipTo())).toEqual([SALES_ORDER_HEADER.shipToKeep, DOCK_ROAD]);
    expectNoShipToRefusal();
    expect(changeButton()).toHaveFocus();
  });

  it('T-43i — another address picked while the Save itself is in flight: the refusal says nothing beside it, and the pick is kept (mut: take the turn when the refusal arrives, not at the press → red)', async () => {
    const patch = held();
    const calls = stubFetch([patch.reply, ADDRESSES([SHIP1])]);
    show();
    const u = userEvent.setup();
    await u.selectOptions(shipTo(), SHIP2_ID);
    await u.click(save());
    await waitFor(() => expect(patches(calls)).toHaveLength(1));
    await u.selectOptions(shipTo(), SHIP1_ID);
    await act(async () => patch.release(refusedShipTo()));
    await waitFor(() => expect(optionTexts(shipTo())).toEqual([SALES_ORDER_HEADER.shipToKeep, HIGH_STREET]));
    expectNoShipToRefusal();
    expect((shipTo() as HTMLSelectElement).value).toBe(SHIP1_ID);
  });

  it('T-43j — another customer chosen while the Save itself is in flight: no sentence under the new customer’s Ship to, and no read for the old one (mut: re-read whichever customer is shown → red on the count)', async () => {
    const patch = held();
    const calls = stubFetch([patch.reply, CUSTOMERS(), ADDRESSES([ACME_SHIP]), ADDRESSES([SHIP1])]);
    show();
    const u = userEvent.setup();
    await u.selectOptions(shipTo(), SHIP2_ID);
    await u.click(save());
    await waitFor(() => expect(patches(calls)).toHaveLength(1));
    await choose(u, 'ACME');
    await waitFor(() => expect(shipTo()).not.toHaveAttribute('aria-disabled'));
    expect(undoButton()).toBeNull();
    await act(async () => patch.release(refusedShipTo()));
    // Undo is back once the refusal has arrived.
    await waitFor(() => expect(undoButton()).not.toBeNull());
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(addressReads(calls)).toHaveLength(1);
    expectNoShipToRefusal();
    expect(optionTexts(shipTo())).toEqual([NEW_SALES_ORDER.shipToPrompt, NEW_SALES_ORDER.shipToOption('5 Bay Street', 'Boston', '02101', 'US')]);
  });

  it('T-43k — the late list takes away the address picked during the re-read: addressGone beside Ship to, focus not moved (mut: clear it without a word → red; focus Ship to → red)', async () => {
    const late = held();
    const calls = stubFetch([refusedShipTo(), late.reply]);
    show();
    const u = userEvent.setup();
    await refuseAt(u, calls, SHIP2_ID);
    await u.selectOptions(shipTo(), SHIP1_ID);
    act(() => warehouse().focus());
    await release(late, [SHIP2]);
    expect(optionTexts(shipTo())).toEqual([SALES_ORDER_HEADER.shipToKeep, DOCK_ROAD]);
    expect((shipTo() as HTMLSelectElement).value).toBe('');
    expect(describedBy(shipTo())).toContain(SALES_ORDER_HEADER.addressGone);
    expect(shipTo()).toHaveAttribute('aria-invalid', 'true');
    expect(warehouse()).toHaveFocus();
  });

  it('T-43k — the same after a second press whose answer was lost: its banner stays above the sentence, and keeps the focus (mut: clear the banner → red)', async () => {
    const late = held();
    const calls = stubFetch([refusedShipTo(), late.reply, json(500, {})]);
    show();
    const u = userEvent.setup();
    await refuseAt(u, calls, SHIP2_ID);
    await u.click(save());
    const heading = await screen.findByText(WENT_WRONG);
    await waitFor(() => expect(heading).toHaveFocus());
    await release(late, [SHIP1]);
    expect((shipTo() as HTMLSelectElement).value).toBe('');
    expect(describedBy(shipTo())).toContain(SALES_ORDER_HEADER.addressGone);
    expect(screen.getByText(WENT_WRONG)).toHaveFocus();
    expect(document.body.textContent).toContain(SALES_ORDER_PAGE.interrupted('SO-000123'));
  });
});
