import { StrictMode, useLayoutEffect, useState } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: nav.push, refresh: nav.refresh, replace: nav.replace }), usePathname: () => '/sales-orders', useSearchParams: () => new URLSearchParams() }));
import { leaveArrivalMessage, takeArrivalMessage } from '@/app/(app)/arrivalMessage';
import { BffProvider } from '@/app/(app)/BffProvider';
import { NewSalesOrderPage } from '@/app/(app)/sales-orders/new/NewSalesOrderPage';
import { SalesOrderPage } from '@/app/(app)/sales-orders/[id]/SalesOrderPage';
import { SalesOrdersList } from '@/app/(app)/sales-orders/SalesOrdersList';
import { RouteFocus } from '@/components/shell/RouteFocus';
import { TooltipProvider } from '@/components/ui/Tooltip';
import { PAGE_STATES } from '@/copy/shell';
import type { SalesOrder } from '@/lib/api/sales';
import type { SalesWarehouseChoicesLoad } from '@/lib/sales/orders';
import { SID, TZ, json, page, problem, refused, renderWired, stubFetch, type Recorded } from '../wired/harness';

// Sales S-3 (sales-plan.md §1.3 R15/R16; s3-s2c-ux-copy.md Revision 1 — FINAL §2, F-1…F-5; PO D-6): `/sales-orders/new`
// creates a DRAFT, header only. Customer from a paged dialog of live customers ({code} — {name}), Currency read-only from
// the chosen row (never the workspace's), Ship to from that customer's shipping addresses only (aria-disabled with
// "Choose a customer first." until then), Warehouse from the live warehouses, no preselection anywhere. A fresh
// Idempotency-Key per press; the body is exactly {customer_id, ship_to_address_id, warehouse_id, currency_code}, never
// `lines`. Refusals at a choice are said in this page's words by pointer (keys 52, 52b), never the served sentence; a banner
// refusal shows the served sentence only for the three rules of F-3. Plan tests 1–7 are named where they are.

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  nav.push.mockReset();
  takeArrivalMessage('');
});

const NW_ID = '6a1b2c3d-0000-4000-8000-00000000a001';
const ACME_ID = '6a1b2c3d-0000-4000-8000-00000000a002';
const NW2_ID = '6a1b2c3d-0000-4000-8000-00000000a003';
const SHIP1_ID = '9d1e2f30-0000-4000-8000-00000000d001';
const SHIP2_ID = '9d1e2f30-0000-4000-8000-00000000d002';
const BILL_ID = '9d1e2f30-0000-4000-8000-00000000d003';
const MAIN_ID = '7b1c2d3e-0000-4000-8000-00000000b001';
const NORTH_ID = '7b1c2d3e-0000-4000-8000-00000000b002';
const NEW_ID = '8c1d2e3f-0000-4000-8000-00000000c001';
// The workspace currency in this suite is GBP (the warehouses are GB); ACME is in USD, a currency other than the workspace's (PO D-6 test 3).
const NW = { id: NW_ID, code: 'NW', name: 'Northwind', country_code: 'GB', currency_code: 'GBP', payment_terms_days: 30, archived_at: null };
const ACME = { id: ACME_ID, code: 'ACME', name: 'Acme Corp', country_code: 'US', currency_code: 'USD', payment_terms_days: 14, archived_at: null };
const NW2 = { id: NW2_ID, code: 'NW2', name: 'Northwind', country_code: 'GB', currency_code: 'GBP', payment_terms_days: 30, archived_at: null };
const SHIP1 = { id: SHIP1_ID, kind: 'shipping', line: '1 High Street', city: 'Leeds', postal_code: 'LS1 1AA', country_code: 'GB' };
const SHIP2 = { id: SHIP2_ID, kind: 'shipping', line: '2 Dock Road', city: 'Hull', postal_code: 'HU1 2BB', country_code: 'GB' };
const BILL = { id: BILL_ID, kind: 'billing', line: '9 Bank Row', city: 'York', postal_code: 'YO1 9CC', country_code: 'GB' };
const MAIN = { id: MAIN_ID, code: 'MAIN', name: 'Main warehouse' };
const NORTH = { id: NORTH_ID, code: 'NTH', name: 'North' };
const WAREHOUSES: SalesWarehouseChoicesLoad = { kind: 'ok', warehouses: [MAIN, NORTH] };
const CREATED: SalesOrder = {
  id: NEW_ID,
  order_number: 'SO-000123',
  status: 'draft',
  customer: { id: NW_ID, code: 'NW', name: 'Northwind' },
  warehouse: { id: MAIN_ID, name: 'Main warehouse' },
  currency_code: 'GBP',
  total_amount: '0.0000',
  ordered_at: null,
  created_by: { id: 'u1', display_name: 'Sam Rep' },
  ship_to_line: '1 High Street',
  ship_to_city: 'Leeds',
  ship_to_postal_code: 'LS1 1AA',
  ship_to_country_code: 'GB',
  archived_at: null,
  version: 1,
};

const CUSTOMERS = () => json(200, page([NW, ACME, NW2]));
const ADDRESSES = (items: unknown[] = [BILL, SHIP1, SHIP2]) => json(200, { items, next_cursor: null, previous_cursor: null, tenant_has_rows: items.length > 0 });
const submit = () => screen.getByRole('button', { name: 'Create sales order' });
const chooseButton = () => screen.getByRole('button', { name: 'Choose a customer' });
const changeButton = () => screen.getByRole('button', { name: 'Change customer' });
const shipTo = () => screen.getByRole('combobox', { name: 'Ship to' });
const warehouse = () => screen.getByRole('combobox', { name: 'Warehouse' });
const posts = (calls: Recorded[]) => calls.filter((c) => c.method === 'POST');
const gets = (calls: Recorded[]) => calls.filter((c) => c.method === 'GET');
const addressReads = (calls: Recorded[]) => gets(calls).filter((c) => /\/bff\/api\/customers\/[^/]+\/addresses/.test(c.url));
const optionTexts = (el: HTMLElement) => within(el).getAllByRole('option').map((o) => o.textContent);
const INTERRUPTED = "We can't tell whether the sales order was created. Check the Draft list before you try again.";
const GENERIC = "This change wasn't made. Reload the page to see where things stand, then try again.";
const invalid = (...errors: { pointer: string; code: string; message: string }[]) => problem(422, 'validation-failed', { errors });
/** The served sentences for an id that can't be used (`SalesOrderWriter`): `CUSTOMER_UNKNOWN`, `WAREHOUSE_UNKNOWN`, `ADDRESS_UNKNOWN`. */
const SERVED_GONE = {
  '/customer_id': "This customer is archived or isn't in this workspace, so it can't be chosen.",
  '/warehouse_id': "This warehouse is archived or isn't in this workspace, so it can't be chosen.",
  '/ship_to_address_id': "This address isn't one of this customer's shipping addresses, so the order can't use it.",
} as const;
const gone = (pointer: keyof typeof SERVED_GONE) => ({ pointer, code: 'unknown_reference', message: SERVED_GONE[pointer] });

const show = (warehouses: SalesWarehouseChoicesLoad = WAREHOUSES, canAddAddress = false) => renderWired(<NewSalesOrderPage warehouses={warehouses} canAddAddress={canAddAddress} />);

/** Opens the customer dialog (its first read answered by the queue) and chooses `code`; the addresses read follows. */
async function choose(u: ReturnType<typeof userEvent.setup>, code = 'NW') {
  await u.click(chooseButton());
  await u.click(within(await screen.findByRole('dialog', { name: 'Choose a customer' })).getByRole('button', { name: `Choose ${code}` }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
}
async function fill(u: ReturnType<typeof userEvent.setup>, { customer = 'NW', address = SHIP1_ID, wh = MAIN_ID }: { customer?: string | null; address?: string | null; wh?: string | null } = {}) {
  if (customer !== null) await choose(u, customer);
  if (address !== null) {
    await waitFor(() => expect(shipTo()).not.toHaveAttribute('aria-disabled'));
    await u.selectOptions(shipTo(), address);
  }
  if (wh !== null) await u.selectOptions(warehouse(), wh);
}

describe('/sales-orders/new — the form (keys 46, 47, 49)', () => {
  it('h1 New sales order; Customer (Choose a customer, with its hint), Currency before a customer, Ship to, Warehouse, in that order; no line table; Go back goes to the list', () => {
    show();
    expect(screen.getByRole('heading', { level: 1, name: 'New sales order' })).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: 'Customer' })).getByRole('button', { name: 'Choose a customer' })).toHaveAccessibleDescription("Deleted customers can't be chosen.");
    expect(screen.getByText("The order's currency is the customer's, once you choose one.")).toBeInTheDocument();
    // PO D-6 point 2: no currency code is shown before a customer is chosen (never the workspace's).
    expect(document.body.textContent).not.toMatch(/\bGBP\b|\bUSD\b/);
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryAllByRole('textbox')).toEqual([]);
    const text = document.body.textContent ?? '';
    expect(text.indexOf('Customer')).toBeLessThan(text.indexOf('Currency'));
    expect(text.indexOf('Currency')).toBeLessThan(text.indexOf('Ship to'));
    expect(text.indexOf('Ship to')).toBeLessThan(text.indexOf('Warehouse'));
    expect(screen.getByRole('link', { name: 'Go back' })).toHaveAttribute('href', '/sales-orders');
  });

  // Plan S-3 test 4 (no preselection), warehouse half; mut: preselect the first warehouse → red.
  it('Warehouse lists the live warehouses as "{code} — {name}", in served order, after an unselected prompt, and preselects none', () => {
    show();
    expect(optionTexts(warehouse())).toEqual(['Choose a warehouse', 'MAIN — Main warehouse', 'NTH — North']);
    expect(warehouse()).toHaveValue('');
    expect(warehouse()).toHaveAccessibleDescription('The warehouse the order is picked and shipped from.');
  });

  it('no live warehouse: the prompt only, and the page says so', () => {
    show({ kind: 'ok', warehouses: [] });
    expect(optionTexts(warehouse())).toEqual(['Choose a warehouse']);
    expect(warehouse()).toHaveAccessibleDescription(expect.stringContaining('No warehouse can be chosen: none has been created yet, or every one has been deleted.'));
  });

  it('a failed first warehouse read: a region error with Retry; Retry reads the LIVE warehouses (no query) and the select appears, focused', async () => {
    const calls = stubFetch([json(200, { items: [MAIN], next_cursor: null, previous_cursor: null, tenant_has_rows: true })]);
    const u = userEvent.setup();
    show({ kind: 'server-error' });
    expect(screen.queryByRole('combobox', { name: 'Warehouse' })).toBeNull();
    expect(screen.getByText("The warehouses couldn't be loaded.")).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(warehouse()).toHaveFocus());
    const read = gets(calls)[0]!;
    expect(read.url).toMatch(/\/bff\/api\/warehouses/);
    expect([...new URL(read.url, 'http://x').searchParams.keys()]).toEqual([]);
  });
});

describe('/sales-orders/new — the customer choice (key 47)', () => {
  it('Choose a customer reads the first page of LIVE customers (no archived, no q, no cursor, no limit, no sort), opens the dialog with focus in its search, and offers no create', async () => {
    const calls = stubFetch([CUSTOMERS()]);
    const u = userEvent.setup();
    show();
    await u.click(chooseButton());
    const d = await screen.findByRole('dialog', { name: 'Choose a customer' });
    await waitFor(() => expect(within(d).getByRole('searchbox')).toHaveFocus());
    const read = gets(calls)[0]!;
    expect(read.url).toMatch(/\/bff\/api\/customers(\?|$)/);
    expect([...new URL(read.url, 'http://x').searchParams.keys()]).toEqual([]);
    expect(within(d).getByText("Deleted customers aren't listed.")).toBeInTheDocument();
    // L-5: no create inside the dialog.
    expect(within(d).queryByRole('button', { name: /new|create|add/i })).toBeNull();
    expect(within(d).queryByRole('link', { name: /new|create|add/i })).toBeNull();
  });

  // Plan S-3 test 1: the code beside the name (two namesakes read apart, G-48); mut: render the name only → red.
  it('test 1 — rows show Code beside Name; Choose is named by the code; the chosen customer shows "{code} — {name}" with Change', async () => {
    stubFetch([CUSTOMERS(), ADDRESSES()]);
    const u = userEvent.setup();
    show();
    await u.click(chooseButton());
    const d = await screen.findByRole('dialog', { name: 'Choose a customer' });
    expect(within(d).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Code', 'Name', 'Currency', 'Choose']);
    expect(within(d).getByRole('button', { name: 'Choose NW' })).toBeInTheDocument();
    expect(within(d).getByRole('button', { name: 'Choose NW2' })).toBeInTheDocument();
    await u.click(within(d).getByRole('button', { name: 'Choose NW2' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByText('NW2 — Northwind')).toBeInTheDocument();
    expect(changeButton()).toBeInTheDocument();
  });

  it('the dialog empty states: no customer at all, every customer deleted', async () => {
    stubFetch([json(200, page([], { tenant_has_rows: false }))]);
    const u = userEvent.setup();
    const { unmount } = show();
    await u.click(chooseButton());
    expect(await screen.findByText('No customers yet. A sales order needs a customer, and customers are added on the Customers page.')).toBeInTheDocument();
    unmount();
    stubFetch([json(200, page([], { tenant_has_rows: true }))]);
    show();
    await u.click(chooseButton());
    expect(await screen.findByText('No customers to choose from. Every customer here has been deleted, and a deleted customer can be restored from the archived customers.')).toBeInTheDocument();
  });

  it('a submit event inside the dialog never reaches the form', async () => {
    const calls = stubFetch([CUSTOMERS()]);
    const u = userEvent.setup();
    show();
    await u.click(chooseButton());
    const d = await screen.findByRole('dialog', { name: 'Choose a customer' });
    fireEvent.submit(within(d).getByRole('searchbox'));
    await new Promise((r) => setTimeout(r, 20));
    expect(posts(calls)).toEqual([]);
  });
});

describe('/sales-orders/new — Currency and Ship to (keys 46, 48, 49)', () => {
  // Plan S-3 test 2: aria-disabled with its reason until a customer is chosen; only shipping addresses; mut: offer billing → red.
  it('test 2 — Ship to is aria-disabled with "Choose a customer first." until a customer is chosen; then it offers only that customer\'s shipping addresses, "{line}, {city} {postal code}, {country}", served order', async () => {
    const calls = stubFetch([CUSTOMERS(), ADDRESSES()]);
    const u = userEvent.setup();
    show();
    expect(shipTo()).toHaveAttribute('aria-disabled', 'true');
    expect(shipTo()).not.toHaveAttribute('disabled');
    expect(shipTo()).toHaveAccessibleDescription('Choose a customer first.');
    expect(optionTexts(shipTo())).toEqual(['Choose an address']);
    await choose(u);
    await waitFor(() => expect(shipTo()).not.toHaveAttribute('aria-disabled'));
    expect(optionTexts(shipTo())).toEqual(['Choose an address', '1 High Street, Leeds LS1 1AA, GB', '2 Dock Road, Hull HU1 2BB, GB']);
    expect(document.body.textContent).not.toContain('9 Bank Row');
    expect(shipTo()).toHaveAccessibleDescription("One of the customer's shipping addresses. The order keeps a copy, so changing the customer's address later doesn't change this order.");
    const read = addressReads(calls);
    expect(read).toHaveLength(1);
    expect(read[0]!.url).toContain(`/customers/${NW_ID}/addresses`);
    expect([...new URL(read[0]!.url, 'http://x').searchParams.keys()]).toEqual([]);
  });

  // Plan S-3 test 4, ship-to half; mut: preselect the first shipping address → red.
  it('test 4 — after a choice nothing is preselected: Ship to and Warehouse both hold their prompt', async () => {
    stubFetch([CUSTOMERS(), ADDRESSES([SHIP1])]);
    const u = userEvent.setup();
    show();
    await choose(u);
    await waitFor(() => expect(shipTo()).not.toHaveAttribute('aria-disabled'));
    expect(shipTo()).toHaveValue('');
    expect(warehouse()).toHaveValue('');
  });

  it('Currency follows the chosen customer: its code and the note; before a choice, the before-customer sentence', async () => {
    stubFetch([CUSTOMERS(), ADDRESSES()]);
    const u = userEvent.setup();
    show();
    await choose(u, 'ACME');
    expect(screen.getByText('USD')).toBeInTheDocument();
    expect(screen.getByText("This order will be in USD, the customer's currency. The currency can't be changed after the order is created.")).toBeInTheDocument();
    expect(screen.queryByText("The order's currency is the customer's, once you choose one.")).toBeNull();
  });

  // Plan S-3 test 6 (F-1): the link only for a viewer the server lets add an address; mut: always link → red.
  it('test 6 — no shipping address: the sentence, then the link to the customer\'s page only with canAddAddress; otherwise the passive line', async () => {
    stubFetch([CUSTOMERS(), ADDRESSES([BILL])]);
    const u = userEvent.setup();
    const { unmount } = show(WAREHOUSES, true);
    await choose(u);
    await waitFor(() => expect(shipTo()).toHaveAccessibleDescription(expect.stringContaining('This customer has no shipping address yet, and an order needs one.')));
    expect(screen.getByRole('link', { name: "Add a shipping address on the customer's page" })).toHaveAttribute('href', `/customers/${NW_ID}`);
    expect(screen.queryByText("Shipping addresses are added on the customer's page.")).toBeNull();
    unmount();
    stubFetch([CUSTOMERS(), ADDRESSES([BILL])]);
    show(WAREHOUSES, false);
    await choose(u);
    await waitFor(() => expect(shipTo()).toHaveAccessibleDescription(expect.stringContaining("Shipping addresses are added on the customer's page.")));
    expect(screen.queryByRole('link', { name: "Add a shipping address on the customer's page" })).toBeNull();
  });

  // Deviations RED M-2: the warehouse Retry's shape. The failed region takes focus; Retry keeps it with its spinner while the
  // read runs; a second failure's region takes focus again; an `ok` Retry gives focus to the select. Muts M26, M27.
  it('a failed addresses read: the region error (focused) with Retry; Retry shows its spinner; a second failure is focused again; an ok Retry puts the select in focus', async () => {
    let releaseSecond: (r: Response) => void = () => {};
    const second = new Promise<Response>((resolve) => {
      releaseSecond = resolve;
    });
    const calls = stubFetch([CUSTOMERS(), problem(503, 'unavailable'), () => second, ADDRESSES()]);
    const u = userEvent.setup();
    show();
    await choose(u);
    expect(await screen.findByText("This customer's addresses couldn't be loaded.")).toBeInTheDocument();
    const REGION_HEADING = /^(Something went wrong on our side\.|We couldn't reach the server\.)$/;
    await waitFor(() => expect(document.activeElement?.textContent ?? '').toMatch(REGION_HEADING));
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Retry' })).toHaveAttribute('aria-busy', 'true'));
    releaseSecond(problem(503, 'unavailable'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Retry' })).not.toHaveAttribute('aria-busy'));
    await waitFor(() => expect(document.activeElement?.textContent ?? '').toMatch(REGION_HEADING));
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(optionTexts(shipTo())).toHaveLength(3));
    await waitFor(() => expect(shipTo()).toHaveFocus());
    expect(addressReads(calls)).toHaveLength(3);
  });

  // Deviations RED M-1: the loading and the `ok` branch share one element shape, so the focused select survives. Mut M25.
  it('after Choose, Ship to has focus, and keeps it when the addresses arrive', async () => {
    stubFetch([CUSTOMERS(), ADDRESSES()]);
    const u = userEvent.setup();
    show();
    await choose(u);
    await waitFor(() => expect(optionTexts(shipTo())).toHaveLength(3));
    expect(shipTo()).toHaveFocus();
  });

  // S-3 D-7 (s4a-ux-copy.md §8, F-K: ST-4f): while the chosen customer's addresses load, the aria-disabled Ship to says why
  // (`addressesLoading`), not what the field is; once they answer `ok`, the field's own hint. Mut: keep `shipToHint` while
  // loading → red.
  it('while the chosen customer\'s addresses load, Ship to is aria-disabled with "Loading this customer\'s shipping addresses."; after they answer, its hint', async () => {
    let release: (r: Response) => void = () => {};
    const pending = new Promise<Response>((resolve) => {
      release = resolve;
    });
    const calls = stubFetch([CUSTOMERS(), () => pending]);
    const u = userEvent.setup();
    show();
    await choose(u);
    await waitFor(() => expect(addressReads(calls)).toHaveLength(1));
    expect(shipTo()).toHaveAttribute('aria-disabled', 'true');
    expect(shipTo()).toHaveAccessibleDescription("Loading this customer's shipping addresses.");
    release(ADDRESSES());
    await waitFor(() => expect(shipTo()).not.toHaveAttribute('aria-disabled'));
    expect(shipTo()).toHaveAccessibleDescription("One of the customer's shipping addresses. The order keeps a copy, so changing the customer's address later doesn't change this order.");
  });

  it('Change clears the customer and the ship-to at once: Ship to is aria-disabled with "Choose a customer first." again, and the dialog reads afresh', async () => {
    const calls = stubFetch([CUSTOMERS(), ADDRESSES(), CUSTOMERS()]);
    const u = userEvent.setup();
    show();
    await fill(u, { wh: null });
    expect(shipTo()).toHaveValue(SHIP1_ID);
    await u.click(changeButton());
    // The dialog opens at once and hides the page behind it (modal), so the field is read with `hidden: true` while it is
    // open, and again without it once the dialog is closed (commit RED L-3: the dialog is what hides it).
    expect(await screen.findByRole('dialog', { name: 'Choose a customer' })).toBeInTheDocument();
    const shipToBehind = () => screen.getByRole('combobox', { name: 'Ship to', hidden: true });
    expect(shipToBehind()).toHaveAttribute('aria-disabled', 'true');
    expect(shipToBehind()).toHaveAccessibleDescription('Choose a customer first.');
    expect(gets(calls).filter((c) => /\/bff\/api\/customers(\?|$)/.test(c.url))).toHaveLength(2);
    await u.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Go back' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(shipTo()).toHaveAttribute('aria-disabled', 'true');
    expect(shipTo()).toHaveAccessibleDescription('Choose a customer first.');
  });

  // Commit RED L-1 (D-17): Choose hands the addresses read to an effect, which starts it once per choice. Muts M35–M37.
  it('under StrictMode, one Choose reads the addresses once', async () => {
    const calls = stubFetch([CUSTOMERS(), ADDRESSES()]);
    const u = userEvent.setup();
    renderWired(
      <StrictMode>
        <NewSalesOrderPage warehouses={WAREHOUSES} canAddAddress={false} />
      </StrictMode>,
    );
    await choose(u);
    await waitFor(() => expect(optionTexts(shipTo())).toHaveLength(3));
    await new Promise((r) => setTimeout(r, 20));
    expect(addressReads(calls)).toHaveLength(1);
  });

  it('choosing the same customer again after Change reads its addresses again', async () => {
    const calls = stubFetch([CUSTOMERS(), ADDRESSES(), CUSTOMERS(), ADDRESSES([SHIP2])]);
    const u = userEvent.setup();
    show();
    await choose(u);
    await waitFor(() => expect(optionTexts(shipTo())).toHaveLength(3));
    await u.click(changeButton());
    await u.click(within(await screen.findByRole('dialog', { name: 'Choose a customer' })).getByRole('button', { name: 'Choose NW' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(optionTexts(shipTo())).toHaveLength(2));
    expect(optionTexts(shipTo()).join(' | ')).toContain('2 Dock Road');
    expect(addressReads(calls)).toHaveLength(2);
  });

  it("an earlier choice's addresses answering late are dropped: Ship to offers only the later customer's", async () => {
    let releaseFirst: (r: Response) => void = () => {};
    const first = new Promise<Response>((resolve) => {
      releaseFirst = resolve;
    });
    const calls = stubFetch([CUSTOMERS(), () => first, CUSTOMERS(), ADDRESSES([SHIP2])]);
    const u = userEvent.setup();
    show();
    await choose(u, 'NW');
    await u.click(changeButton());
    await u.click(within(await screen.findByRole('dialog', { name: 'Choose a customer' })).getByRole('button', { name: 'Choose ACME' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(optionTexts(shipTo())).toHaveLength(2));
    releaseFirst(ADDRESSES([SHIP1]));
    await new Promise((r) => setTimeout(r, 20));
    expect(optionTexts(shipTo()).join(' | ')).toContain('2 Dock Road');
    expect(optionTexts(shipTo()).join(' | ')).not.toContain('1 High Street');
    expect(addressReads(calls)).toHaveLength(2);
  });
});

describe('/sales-orders/new — creating (plan S-3 tests 3, 5, 7)', () => {
  // Plan S-3 test 3 (PO D-6): the currency sent is the chosen row's; mut: omit it, or send the workspace's → red.
  it('test 3 — 201: POSTs exactly {customer_id, ship_to_address_id, warehouse_id, currency_code = the chosen customer\'s} with an Idempotency-Key, never lines; a customer in another currency sends that currency', async () => {
    const calls = stubFetch([CUSTOMERS(), ADDRESSES(), json(201, { ...CREATED, customer: { id: ACME_ID, name: 'Acme Corp' }, currency_code: 'USD' })]);
    const u = userEvent.setup();
    show();
    await fill(u, { customer: 'ACME', address: SHIP2_ID, wh: NORTH_ID });
    await u.click(submit());
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith(`/sales-orders/${NEW_ID}`));
    const post = posts(calls);
    expect(post).toHaveLength(1);
    expect(post[0]!.url).toMatch(/\/bff\/api\/sales-orders$/);
    expect(JSON.parse(post[0]!.body!)).toEqual({ customer_id: ACME_ID, warehouse_id: NORTH_ID, ship_to_address_id: SHIP2_ID, currency_code: 'USD' });
    expect(post[0]!.headers.get('idempotency-key')).toMatch(/^[0-9a-f-]{36}$/);
  });

  // Plan S-3 test 5: navigate, and the arrival sentence is left once (the order page speaks it, below); mut: leave nothing → red.
  it('test 5 — 201 leaves "{number} was created as a draft." for the new order\'s page, once, and navigates there; the form stays busy', async () => {
    const calls = stubFetch([CUSTOMERS(), ADDRESSES(), json(201, CREATED)]);
    const u = userEvent.setup();
    show();
    await fill(u);
    await u.click(submit());
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith(`/sales-orders/${NEW_ID}`));
    expect(nav.push).toHaveBeenCalledTimes(1);
    expect(takeArrivalMessage(`/sales-orders/${NEW_ID}`)).toBe('SO-000123 was created as a draft.');
    expect(takeArrivalMessage(`/sales-orders/${NEW_ID}`)).toBeNull();
    expect(submit()).toHaveAttribute('aria-busy', 'true');
    await u.click(submit());
    expect(posts(calls)).toHaveLength(1);
  });

  it('nothing chosen: "Choose a customer." beside Customer (focused), "Choose the warehouse it\'s shipped from." beside Warehouse; Ship to keeps "Choose a customer first."; no request', async () => {
    const calls = stubFetch([]);
    const u = userEvent.setup();
    show();
    await u.click(submit());
    await waitFor(() => expect(chooseButton()).toHaveFocus());
    expect(chooseButton()).toHaveAccessibleDescription(expect.stringContaining('Choose a customer.'));
    expect(warehouse()).toHaveAccessibleDescription(expect.stringContaining("Choose the warehouse it's shipped from."));
    expect(shipTo()).not.toHaveAccessibleDescription(expect.stringContaining('An order needs a shipping address.'));
    expect(calls).toEqual([]);
  });

  it('a customer but no address: "An order needs a shipping address." beside Ship to, focused, and no request', async () => {
    const calls = stubFetch([CUSTOMERS(), ADDRESSES()]);
    const u = userEvent.setup();
    show();
    await fill(u, { address: null });
    await waitFor(() => expect(shipTo()).not.toHaveAttribute('aria-disabled'));
    await u.click(submit());
    await waitFor(() => expect(shipTo()).toHaveFocus());
    expect(shipTo()).toHaveAccessibleDescription(expect.stringContaining('An order needs a shipping address.'));
    expect(posts(calls)).toEqual([]);
  });

  // L-1: a fresh key per press (never held); the number race shows its served sentence (F-3).
  it('a fresh key for every press: a lost answer says the interrupted sentence; a second press carries a new key, and the number race shows as served under "Not created", the form kept', async () => {
    const keys: (string | null)[] = [];
    let n = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
        if ((init.method ?? 'GET') === 'GET') return /addresses/.test(String(input)) ? ADDRESSES() : CUSTOMERS();
        keys.push(new Headers(init.headers).get('idempotency-key'));
        n += 1;
        if (n === 1) throw new TypeError('offline');
        return refused('sales_order.order_number_is_unique_per_workspace', 'Another order was raised in this workspace at the same moment. Try again.');
      }),
    );
    const u = userEvent.setup();
    show();
    await fill(u);
    await u.click(submit());
    expect(await screen.findByText(INTERRUPTED)).toBeInTheDocument();
    await u.click(submit());
    expect(await screen.findByText('Another order was raised in this workspace at the same moment. Try again.')).toBeInTheDocument();
    expect(screen.getByText('Not created')).toHaveFocus();
    expect(keys).toHaveLength(2);
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(keys[1]).toMatch(/^[0-9a-f-]{36}$/);
    expect(keys[0]).not.toBe(keys[1]);
    expect(screen.getByText('NW — Northwind')).toBeInTheDocument();
    expect(shipTo()).toHaveValue(SHIP1_ID);
    expect(warehouse()).toHaveValue(MAIN_ID);
  });

  // F-3: three rules show their served sentence; every other refusal is the generic sentence (mut: show every served text → red).
  it.each([
    ['sales_order.number_series_is_exhausted', 'Every sales order number from SO-000001 to SO-999999 is taken.', true],
    ['transaction.contention', 'Some of the same records were being changed at the same moment. Nothing was saved; try again.', true],
    ['sales_order.idempotency_key_is_in_flight', 'A request with this Idempotency-Key is still being processed.', false],
    ['sales_order.something_new', 'An internal sentence with developer words.', false],
  ] as const)('a 409 %s: under "Not created", the served sentence only when F-3 names it', async (rule, message, shown) => {
    stubFetch([CUSTOMERS(), ADDRESSES(), refused(rule, message)]);
    const u = userEvent.setup();
    show();
    await fill(u);
    await u.click(submit());
    await waitFor(() => expect(screen.getByText('Not created')).toHaveFocus());
    if (shown) expect(screen.getByText(message)).toBeInTheDocument();
    else {
      expect(screen.queryByText(message)).toBeNull();
      expect(screen.getByText(GENERIC)).toBeInTheDocument();
    }
  });

  it('an idempotency-key conflict and a 422 at /currency_code each show the generic sentence, never the served text', async () => {
    stubFetch([CUSTOMERS(), ADDRESSES(), problem(409, 'idempotency-key-conflict', { detail: 'This Idempotency-Key was already used with a different request.' }), invalid({ pointer: '/currency_code', code: 'not_a_currency_code', message: 'This is not a currency code.' })]);
    const u = userEvent.setup();
    show();
    await fill(u);
    await u.click(submit());
    await waitFor(() => expect(screen.getByText('Not created')).toHaveFocus());
    expect(screen.getByText(GENERIC)).toBeInTheDocument();
    expect(screen.queryByText(/Idempotency-Key/)).toBeNull();
    await u.click(submit());
    await waitFor(() => expect(screen.getByText(GENERIC)).toBeInTheDocument());
    expect(screen.queryByText('This is not a currency code.')).toBeNull();
  });

  // Key 52b, customer (F-1): the choice is kept, Change takes focus; mut: clear the choice → red.
  it('key 52b — a 422 at /customer_id: "The customer you chose has since been deleted…" beside the kept choice, Change focused, no banner; Change drops it', async () => {
    stubFetch([CUSTOMERS(), ADDRESSES(), invalid(gone('/customer_id')), CUSTOMERS()]);
    const u = userEvent.setup();
    show();
    await fill(u);
    await u.click(submit());
    await waitFor(() => expect(changeButton()).toHaveFocus());
    expect(changeButton()).toHaveAccessibleDescription(expect.stringContaining("The customer you chose has since been deleted, so a new order can't use it. Press Change to choose another."));
    expect(screen.getByText('NW — Northwind')).toBeInTheDocument();
    expect(shipTo()).toHaveValue(SHIP1_ID);
    expect(document.body.textContent).not.toContain(SERVED_GONE['/customer_id']);
    expect(screen.queryByText('Not created')).toBeNull();
    await u.click(changeButton());
    expect(screen.queryByText(/has since been deleted/)).toBeNull();
  });

  // Plan S-3 test 7 (key 52, F-2): mut: render the served text → red; mut: skip the re-read → red.
  it('test 7 — a 422 at /ship_to_address_id: "The address you chose is no longer…" beside Ship to (never the served text), and the addresses are read again once; the gone one leaves, the choice clears, focus on Ship to', async () => {
    const calls = stubFetch([CUSTOMERS(), ADDRESSES(), invalid(gone('/ship_to_address_id')), ADDRESSES([SHIP2])]);
    const u = userEvent.setup();
    show();
    await fill(u);
    await u.click(submit());
    await waitFor(() => expect(optionTexts(shipTo())).toEqual(['Choose an address', '2 Dock Road, Hull HU1 2BB, GB']));
    expect(shipTo()).toHaveValue('');
    expect(shipTo()).toHaveFocus();
    expect(shipTo()).toHaveAccessibleDescription(expect.stringContaining("The address you chose is no longer one of this customer's shipping addresses, so a new order can't use it."));
    expect(document.body.textContent).not.toContain(SERVED_GONE['/ship_to_address_id']);
    expect(addressReads(calls)).toHaveLength(2);
    expect(screen.queryByText('Not created')).toBeNull();
  });

  it('key 52 — the re-read finds no shipping address left: the sentence stays and key 48\'s sentence shows', async () => {
    stubFetch([CUSTOMERS(), ADDRESSES(), invalid(gone('/ship_to_address_id')), ADDRESSES([])]);
    const u = userEvent.setup();
    show();
    await fill(u);
    await u.click(submit());
    await waitFor(() => expect(shipTo()).toHaveAccessibleDescription(expect.stringContaining('This customer has no shipping address yet, and an order needs one.')));
    expect(shipTo()).toHaveAccessibleDescription(expect.stringContaining('The address you chose is no longer'));
  });

  // Key 52b, warehouse: one re-read; the gone warehouse leaves, the choice clears.
  it('key 52b — a 422 at /warehouse_id: "The warehouse you chose has since been deleted…" beside Warehouse, focused; the live list is read once again and the gone one leaves', async () => {
    const calls = stubFetch([CUSTOMERS(), ADDRESSES(), invalid(gone('/warehouse_id')), json(200, { items: [NORTH], next_cursor: null, previous_cursor: null, tenant_has_rows: true })]);
    const u = userEvent.setup();
    show();
    await fill(u);
    await u.click(submit());
    await waitFor(() => expect(optionTexts(warehouse())).toEqual(['Choose a warehouse', 'NTH — North']));
    expect(warehouse()).toHaveValue('');
    expect(warehouse()).toHaveFocus();
    expect(warehouse()).toHaveAccessibleDescription(expect.stringContaining("The warehouse you chose has since been deleted, so a new order can't use it."));
    expect(gets(calls).filter((c) => /\/bff\/api\/warehouses/.test(c.url))).toHaveLength(1);
  });

  // F-2: more than one refused — every sentence shows, focus on the first in screen order (Change).
  it('both /customer_id and /warehouse_id refused: both sentences show and focus goes to Change (screen order)', async () => {
    stubFetch([CUSTOMERS(), ADDRESSES(), invalid(gone('/customer_id'), gone('/warehouse_id')), json(200, { items: [MAIN, NORTH], next_cursor: null, previous_cursor: null, tenant_has_rows: true })]);
    const u = userEvent.setup();
    show();
    await fill(u);
    await u.click(submit());
    await waitFor(() => expect(changeButton()).toHaveFocus());
    expect(changeButton()).toHaveAccessibleDescription(expect.stringContaining('The customer you chose has since been deleted'));
    expect(warehouse()).toHaveAccessibleDescription(expect.stringContaining('The warehouse you chose has since been deleted'));
  });

  // Deviations RED L-2 (D-8): a choice refused AND another violation → the banner (generic + MIXED_FIELDS_TOO), the field's
  // sentence kept, no served text, the warehouses read once more. Mut M28.
  it('a 422 naming /warehouse_id (unknown_reference) together with a /currency_code violation: generic + "Check the marked fields below too." under Not created (focused), warehouseGone beside Warehouse, no served text, one re-read', async () => {
    const calls = stubFetch([CUSTOMERS(), ADDRESSES(), invalid(gone('/warehouse_id'), { pointer: '/currency_code', code: 'not_a_currency_code', message: 'This is not a currency code.' }), json(200, { items: [MAIN, NORTH], next_cursor: null, previous_cursor: null, tenant_has_rows: true })]);
    const u = userEvent.setup();
    show();
    await fill(u);
    await u.click(submit());
    await waitFor(() => expect(screen.getByText('Not created')).toHaveFocus());
    expect(screen.getByText(GENERIC)).toBeInTheDocument();
    expect(screen.getByText('Check the marked fields below too.')).toBeInTheDocument();
    expect(warehouse()).toHaveAccessibleDescription(expect.stringContaining("The warehouse you chose has since been deleted, so a new order can't use it."));
    expect(screen.queryByText('This is not a currency code.')).toBeNull();
    expect(document.body.textContent).not.toContain(SERVED_GONE['/warehouse_id']);
    await waitFor(() => expect(gets(calls).filter((c) => /\/bff\/api\/warehouses/.test(c.url))).toHaveLength(1));
  });

  // Deviations RED L-2: only `unknown_reference` names a choice "since deleted"; a shape 422 at its pointer is generic. Mut M29.
  it('a 422 not_a_uuid at /customer_id shows the generic sentence under Not created and no customerGone', async () => {
    stubFetch([CUSTOMERS(), ADDRESSES(), invalid({ pointer: '/customer_id', code: 'not_a_uuid', message: 'This is not a uuid.' })]);
    const u = userEvent.setup();
    show();
    await fill(u);
    await u.click(submit());
    await waitFor(() => expect(screen.getByText('Not created')).toHaveFocus());
    expect(screen.getByText(GENERIC)).toBeInTheDocument();
    expect(screen.queryByText(/has since been deleted/)).toBeNull();
    expect(screen.queryByText('This is not a uuid.')).toBeNull();
  });

  // Deviations RED L-2: a 404 → PAGE_STATES.notFoundInline under Not created (the purchasing precedent). Mut M30.
  it('a 404 shows the not-found sentence under Not created', async () => {
    stubFetch([CUSTOMERS(), ADDRESSES(), problem(404, 'not-found')]);
    const u = userEvent.setup();
    show();
    await fill(u);
    await u.click(submit());
    await waitFor(() => expect(screen.getByText('Not created')).toHaveFocus());
    expect(screen.getByText(PAGE_STATES.notFoundInline)).toBeInTheDocument();
    expect(screen.queryByText(GENERIC)).toBeNull();
  });

  it('a 403 names the Create sales orders permission under "Not created"; a malformed 201 says something went wrong and nothing navigates', async () => {
    stubFetch([CUSTOMERS(), ADDRESSES(), problem(403, 'permission-denied'), json(201, { order_number: 'SO-1' })]);
    const u = userEvent.setup();
    show();
    await fill(u);
    await u.click(submit());
    await waitFor(() => expect(screen.getByText('Not created')).toHaveFocus());
    expect(screen.getByText('Create sales orders')).toBeInTheDocument();
    await u.click(submit());
    expect(await screen.findByText(INTERRUPTED)).toBeInTheDocument();
    expect(nav.push).not.toHaveBeenCalled();
  });
});

// Key 51 `after`: the order page speaks the arrival sentence once, after RouteFocus has moved focus to its h1 (the
// purchasing precedent). Mut: drop `useArrivalMessage` from SalesOrderPage → red. The region must already be in the page,
// empty, before the sentence arrives: a live region that mounts holding its text is not announced (run-phase D-14; mut:
// take and announce in render → red on `emptyFirst`).
describe.each([
  ['plain', false],
  ['StrictMode', true],
] as const)('/sales-orders/[id] speaks "{number} was created as a draft." once, after the h1 has focus (%s)', (_name, strict) => {
  const controls: { go: (path: string) => void } = { go: () => {} };
  const go = (path: string) => controls.go(path);
  function Frame() {
    const [path, setPath] = useState('/sales-orders/new');
    useLayoutEffect(() => {
      controls.go = setPath;
    }, []);
    return (
      <>
        <main id="main-content">{path === '/sales-orders/new' ? <h1 tabIndex={-1}>New sales order</h1> : <SalesOrderPage order={CREATED} lines={null} fulfilAccess={null} viewerId="u1" canOpenCustomer={false} canOpenWarehouse={false} />}</main>
        <RouteFocus routeKey={path} />
      </>
    );
  }
  const mount = () => {
    const tree = (
      <TooltipProvider>
        <BffProvider session={{ sid: SID, tz: TZ }} reload={() => {}}>
          <Frame />
        </BffProvider>
      </TooltipProvider>
    );
    return render(strict ? <StrictMode>{tree}</StrictMode> : tree);
  };

  it('the region holds the sentence once, and the h1 is the active element when it does; a later mount says nothing', async () => {
    const first = mount();
    leaveArrivalMessage(`/sales-orders/${NEW_ID}`, 'SO-000123 was created as a draft.');
    const seen: { text: string; focusedH1: boolean }[] = [];
    let emptyFirst = false;
    const observer = new MutationObserver(() => {
      const r = document.querySelector('[role="status"]');
      if (r && r.textContent === '' && seen.length === 0) emptyFirst = true;
      if (r && r.textContent !== '') seen.push({ text: r.textContent ?? '', focusedH1: document.activeElement?.tagName === 'H1' });
    });
    observer.observe(document.body, { subtree: true, childList: true, characterData: true });
    act(() => go(`/sales-orders/${NEW_ID}`));
    await waitFor(() => expect(seen.length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 20));
    observer.disconnect();
    expect(seen).toEqual([{ text: 'SO-000123 was created as a draft.', focusedH1: true }]);
    expect(emptyFirst, 'the status region was in the page, empty, before the sentence arrived').toBe(true);
    first.unmount();
    mount();
    act(() => go(`/sales-orders/${NEW_ID}`));
    await new Promise((r) => setTimeout(r, 20));
    expect(document.querySelector('[role="status"]')!.textContent).toBe('');
  });
});

// §1c-1 M-2 / key 38: the create action, live view only, only with the whole gate set (`canCreate`, decided on the server).
describe('/sales-orders — New sales order and Create sales order (key 38, newOrder, createOrder)', () => {
  const EMPTY = (tenantHasRows: boolean) => ({ kind: 'ok' as const, items: [], nextCursor: null, previousCursor: null, tenantHasRows });

  it('the live header links New sales order to /sales-orders/new for a creator; none without', () => {
    const { unmount } = renderWired(<SalesOrdersList initial={EMPTY(true)} rowLinks canCreate />);
    expect(screen.getByRole('link', { name: 'New sales order' })).toHaveAttribute('href', '/sales-orders/new');
    unmount();
    renderWired(<SalesOrdersList initial={EMPTY(true)} rowLinks />);
    expect(screen.queryByRole('link', { name: 'New sales order' })).toBeNull();
  });

  it('noneYet in its final form, with Create sales order for a creator only', () => {
    const NONE_YET = 'No sales orders yet. A sales order is what a customer asks you for: it appears here as a draft when someone creates it.';
    const { unmount } = renderWired(<SalesOrdersList initial={EMPTY(false)} rowLinks canCreate />);
    expect(screen.getByText(NONE_YET)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Create sales order' })).toHaveAttribute('href', '/sales-orders/new');
    unmount();
    renderWired(<SalesOrdersList initial={EMPTY(false)} rowLinks />);
    expect(screen.getByText(NONE_YET)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Create sales order' })).toBeNull();
  });

  // Moved at S-5a (s5-ux-copy.md key 38): emptyDraft names confirming, which ships there.
  it('emptyDraft in its S-5 form, with Create sales order for a creator only', () => {
    const { unmount } = renderWired(<SalesOrdersList initial={EMPTY(true)} initialSegment="draft" rowLinks canCreate />);
    expect(screen.getByText("No drafts. A new sales order stays a draft until it's confirmed.")).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('starts as a draft');
    expect(screen.getByRole('link', { name: 'Create sales order' })).toHaveAttribute('href', '/sales-orders/new');
    unmount();
    renderWired(<SalesOrdersList initial={EMPTY(true)} initialSegment="draft" rowLinks />);
    expect(screen.queryByRole('link', { name: 'Create sales order' })).toBeNull();
  });

  it('no Create sales order on Open, Fully shipped, Cancelled, the Archived view (whose header has no New sales order either), or a search with no match', async () => {
    for (const segment of ['open', 'fulfilled', 'cancelled'] as const) {
      const { unmount } = renderWired(<SalesOrdersList initial={EMPTY(true)} initialSegment={segment} rowLinks canCreate />);
      expect(screen.queryByRole('link', { name: 'Create sales order' })).toBeNull();
      unmount();
    }
    const { unmount } = renderWired(<SalesOrdersList initial={EMPTY(true)} initialArchived rowLinks canCreate />);
    expect(screen.queryByRole('link', { name: 'Create sales order' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'New sales order' })).toBeNull();
    unmount();
    stubFetch([json(200, page([], { tenant_has_rows: true }))]);
    const u = userEvent.setup();
    renderWired(<SalesOrdersList initial={EMPTY(true)} initialSegment="draft" rowLinks canCreate />);
    await u.type(screen.getByRole('searchbox'), 'SO-9');
    await waitFor(() => expect(screen.getByText(/starts with “SO-9”/, { selector: 'p' })).toBeInTheDocument(), { timeout: 3000 });
    expect(screen.queryByRole('link', { name: 'Create sales order' })).toBeNull();
  });
});
