import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: nav.push, refresh: nav.refresh, replace: nav.replace }), usePathname: () => '/sales-orders/x', useSearchParams: () => new URLSearchParams() }));
import { SalesOrderPage, type SalesOrderEdit, type SalesOrderPageProps } from '@/app/(app)/sales-orders/[id]/SalesOrderPage';
import { ADD_SALES_LINE, CONFIRM_SALES_ORDER, DELETE_SALES_ORDER } from '@/copy/sales';
import type { SalesOrder, SalesOrderLine } from '@/lib/api/sales';
import type { Read } from '@/lib/bff/reads';
import { loadDeletedSalesOrderLines, loadSalesOrderLines, type OrderLinesLoad } from '@/lib/sales/orders';
import { expectedVersion } from '@/lib/sales/results';
import { VIEWER_ID, empty, held, json, page, problem, refused, renderWired, stubFetch, type Recorded, type Reply } from '../wired/harness';

// BK-66: a confirmation names the version of the order AND lines the person read (`expected_version`), so the server refuses
// it if either changed since. The page shows two things that can each be out of date; the number sent is the lower of the
// order's own and the one its lines were read after. The page, its lines section, the wired actions and the loaders are the
// real ones. The purchase order twin is test/wired/purchase-order-approve-version.test.tsx.

afterEach(() => vi.unstubAllGlobals());

const OID = '5a1b2c3d-0000-4000-8000-0000000000a1';
const MAIN = 'c1b2c3d4-0000-4000-8000-0000000000b1';
const NORTH = 'c1b2c3d4-0000-4000-8000-0000000000b2';
const orderAt = (version: number, over: Partial<SalesOrder> = {}): SalesOrder => ({
  id: OID,
  order_number: 'SO-000123',
  status: 'draft',
  customer: { id: 'c1b2c3d4-0000-4000-8000-0000000000c1', code: 'NW', name: 'Northwind' },
  warehouse: { id: MAIN, name: 'Main warehouse' },
  currency_code: 'GBP',
  total_amount: '50.0000',
  ordered_at: null,
  created_by: { id: 'e1b2c3d4-0000-4000-8000-000000000001', display_name: 'Sam Rep' },
  ship_to_line: '1 High Street',
  ship_to_city: 'Leeds',
  ship_to_postal_code: 'LS1 1AA',
  ship_to_country_code: 'GB',
  archived_at: null,
  version,
  ...over,
});
const northAt = (version: number) => orderAt(version, { warehouse: { id: NORTH, name: 'North' } });
const line = (n: number, over: Partial<SalesOrderLine> = {}): SalesOrderLine => ({
  id: `f1b2c3d4-0000-4000-8000-${String(n).padStart(12, '0')}`,
  line_number: n,
  inventory_item: { id: `a1b2c3d4-0000-4000-8000-${String(n).padStart(12, '0')}`, sku: `SKU-${n}`, name: `Item ${n}` },
  quantity: '2.000000',
  quantity_fulfilled: '0.000000',
  quantity_outstanding: '2.000000',
  unit_price: '12.5000',
  unit_of_measure_code: 'EA',
  archived_at: null,
  ...over,
});
const LINES: OrderLinesLoad = { kind: 'ok', lines: [line(1), line(2)], orderVersion: 5 };
const SAVED_1 = line(1, { quantity: '3.000000' });
/** Line 2 swapped for another item by someone else, at the same total. */
const SWAPPED = [SAVED_1, line(9)];
const EDIT: SalesOrderEdit = {
  warehouses: { kind: 'ok', warehouses: [{ id: MAIN, code: 'MAIN', name: 'Main warehouse' }, { id: NORTH, code: 'NTH', name: 'North' }] },
  addresses: { kind: 'ok', addresses: [{ id: '9d1e2f30-0000-4000-8000-00000000d001', kind: 'shipping', line: '1 High Street', city: 'Leeds', postal_code: 'LS1 1AA', country_code: 'GB' }] },
};
const CHANGED = "This sales order has changed since you last checked it, so it hasn't been confirmed. Check it again before you confirm it.";
const stale = () => refused('sales_order.changed_since_read', CHANGED);
const lost: Reply = () => {
  throw new TypeError('Failed to fetch');
};

const show = (over: Partial<SalesOrderPageProps> = {}) =>
  renderWired(<SalesOrderPage order={orderAt(5)} lines={LINES} fulfilAccess={null} viewerId={VIEWER_ID} canOpenCustomer={false} canOpenWarehouse={false} canRestore canReadLines canConfirm canEditLine {...over} />);

const URL = `/bff/api/sales-orders/${OID}`;
const LINES_URL = `${URL}/lines`;
const DELETED_URL = `${LINES_URL}?archived=true`;
const region = () => document.querySelector<HTMLElement>('section > [role="status"]')!;
const dialog = () => screen.getByRole('dialog');
const inDialog = (name: string) => within(dialog()).getByRole('button', { name });
const qty = (n: number) => screen.getByRole('textbox', { name: `Quantity, line ${n}` });
type U = ReturnType<typeof userEvent.setup>;

async function saveLine1(u: U) {
  await u.clear(qty(1));
  await u.type(qty(1), '3');
  await u.click(screen.getByRole('button', { name: 'Save line 1' }));
  await waitFor(() => expect(region()).toHaveTextContent('Line 1 was saved.'));
}
async function saveNorth(u: U) {
  await u.selectOptions(screen.getByRole('combobox', { name: 'Warehouse' }), NORTH);
  await u.click(screen.getByRole('button', { name: 'Save' }));
}
async function pressConfirm(u: U) {
  await u.click(screen.getByRole('button', { name: 'Confirm order' }));
  await u.click(inDialog('Confirm order'));
}
const LINES_FAILED = "This order's lines couldn't be loaded. Press Retry under Lines and check them before confirming.";
const READ_AGAIN = 'This order and its lines have been loaded again. Check them before you confirm it.';
const READ_AGAIN_ORDER = 'This order has been loaded again. Check it before you confirm it.';
const confirm = () => screen.getByRole('button', { name: 'Confirm order' });
/** The lines area shows a failed read: Confirm order says why it is unavailable, and a press opens nothing and sends nothing. */
async function expectBlocked(u: U, calls: readonly Recorded[]) {
  expect(confirm()).toHaveAttribute('aria-disabled', 'true');
  expect(confirm()).toHaveAccessibleDescription(LINES_FAILED);
  expect(screen.getByText(LINES_FAILED, { selector: 'p' })).toBeInTheDocument();
  const sent = calls.length;
  await u.click(confirm());
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(calls).toHaveLength(sent);
}
function expectOffered() {
  expect(confirm()).not.toHaveAttribute('aria-disabled');
  expect(screen.queryByText(LINES_FAILED, { selector: 'p' })).toBeNull();
}
const confirmations = (calls: readonly Recorded[]) => calls.filter((c) => c.url === `${URL}/confirmation`).map((c) => c.body);
const paths = (calls: readonly Recorded[]) => calls.map((c) => [c.method, c.url]);

describe('/sales-orders/[id] — a confirmation names the version of the order and lines that were read (BK-66)', () => {
  it('a line changed elsewhere, this page saves another line and the lines re-read fails → Confirm order is unavailable; the section’s Retry shows the change and the new version is sent', async () => {
    const calls = stubFetch([json(200, SAVED_1), json(200, orderAt(8)), problem(503, 'x'), json(200, page(SWAPPED)), stale()]);
    const u = userEvent.setup();
    show();
    await saveLine1(u);
    await expectBlocked(u, calls);
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('SKU-9 — Item 9')).toBeInTheDocument();
    expectOffered();
    await pressConfirm(u);
    await waitFor(() => expect(confirmations(calls)).toEqual(['{"expected_version":8}']));
  });

  it('the same with the re-read working → the changed line is shown and the new version is sent', async () => {
    const calls = stubFetch([json(200, SAVED_1), json(200, orderAt(8)), json(200, page(SWAPPED)), stale()]);
    const u = userEvent.setup();
    show();
    await saveLine1(u);
    expect(screen.getByText('SKU-9 — Item 9')).toBeInTheDocument();
    expect(screen.queryByText('SKU-2 — Item 2')).toBeNull();
    await pressConfirm(u);
    await waitFor(() => expect(within(dialog()).getByText('Not confirmed')).toHaveFocus());
    expect(confirmations(calls)).toEqual(['{"expected_version":8}']);
  });

  it('a newer order over lines that were kept → the version of the lines is sent', async () => {
    const north = northAt(6);
    const calls = stubFetch([json(200, north), json(200, north), stale()]);
    const u = userEvent.setup();
    // Without the lines read, a header Save re-reads the order alone and the lines on screen stay.
    show({ canReadLines: false, canEdit: true, edit: EDIT });
    await saveNorth(u);
    await waitFor(() => expect(region()).toHaveTextContent('SO-000123 was saved.'));
    expect(qty(2)).toBeInTheDocument();
    await pressConfirm(u);
    await waitFor(() => expect(confirmations(calls)).toEqual(['{"expected_version":5}']));
  });

  it('the first lines read failed → Confirm order is unavailable; after the section’s Retry the lines are shown and the version is sent', async () => {
    const calls = stubFetch([json(200, page([line(1), line(2)])), stale()]);
    const u = userEvent.setup();
    show({ lines: { kind: 'server-error' } });
    await expectBlocked(u, calls);
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(qty(1)).toHaveValue('2'));
    expectOffered();
    await pressConfirm(u);
    await waitFor(() => expect(confirmations(calls)).toEqual(['{"expected_version":5}']));
  });

  it('a section Retry answering after a newer reading of the page is not shown, and Confirm order stays unavailable', async () => {
    const h = held();
    const north = northAt(9);
    const calls = stubFetch([json(200, SAVED_1), json(200, orderAt(8)), problem(503, 'x'), h.reply, json(200, north), json(200, north), problem(503, 'x')]);
    const u = userEvent.setup();
    show({ canEdit: true, edit: EDIT });
    await saveLine1(u);
    // Pressed over the order at 8; a header Save then reads the order at 9, and its lines fail again: a newer reading.
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await saveNorth(u);
    await waitFor(() => expect(region()).toHaveTextContent('SO-000123 was saved.'));
    await act(async () => h.release(json(200, page(SWAPPED))));
    expect(screen.queryByText('SKU-9 — Item 9')).toBeNull();
    await expectBlocked(u, calls);
  });

  it('a Retry that fails again leaves Confirm order unavailable; a good one offers it; a later failed read takes it away again', async () => {
    const calls = stubFetch([problem(503, 'x'), json(200, page([line(1), line(2)])), json(200, SAVED_1), json(200, orderAt(8)), problem(503, 'x')]);
    const u = userEvent.setup();
    show({ lines: { kind: 'server-error' } });
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Something went wrong on our side.' })).toHaveFocus());
    await expectBlocked(u, calls);
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(qty(1)).toHaveValue('2'));
    expectOffered();
    await saveLine1(u);
    await expectBlocked(u, calls);
  });

  it('a section Retry answered "not allowed" leaves no Retry to press, so Confirm order no longer asks for one', async () => {
    const calls = stubFetch([problem(403, 'permission-denied'), stale()]);
    const u = userEvent.setup();
    show({ lines: { kind: 'server-error' } });
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull());
    expectOffered();
    await pressConfirm(u);
    await waitFor(() => expect(confirmations(calls)).toEqual(['{"expected_version":5}']));
  });

  // Permission to read the lines lost while the page is open is the one failed read that leaves Confirm order available: what was
  // read before it is still what the person confirms.
  it('lines shown, then a line Save whose lines re-read is "not allowed" → the version of the lines last shown is sent', async () => {
    const calls = stubFetch([json(200, SAVED_1), json(200, orderAt(8)), problem(403, 'permission-denied'), stale()]);
    const u = userEvent.setup();
    show();
    await saveLine1(u);
    expectOffered();
    await pressConfirm(u);
    await waitFor(() => expect(confirmations(calls)).toEqual(['{"expected_version":5}']));
  });

  it('the same after a delete and a restore here: a deleted order does not forget the version of the lines last shown', async () => {
    const calls = stubFetch([empty(204), json(200, orderAt(6, { archived_at: '2026-03-04T11:00:00Z' })), json(200, orderAt(7)), json(200, orderAt(7)), problem(403, 'permission-denied'), stale()]);
    const u = userEvent.setup();
    show({ canDelete: true });
    await u.click(screen.getByRole('button', { name: 'Delete order' }));
    await u.click(inDialog('Delete order'));
    await u.click(await screen.findByRole('button', { name: 'Restore order' }));
    await screen.findByRole('button', { name: 'Confirm order' });
    await pressConfirm(u);
    await waitFor(() => expect(confirmations(calls)).toEqual(['{"expected_version":5}']));
  });

  it('a section Retry answering after a newer reading that is "not allowed" is not shown, and its version is not taken', async () => {
    const h = held();
    const north = northAt(9);
    const calls = stubFetch([json(200, SAVED_1), json(200, orderAt(8)), problem(503, 'x'), h.reply, json(200, north), json(200, north), problem(403, 'permission-denied'), stale()]);
    const u = userEvent.setup();
    show({ canEdit: true, edit: EDIT });
    await saveLine1(u);
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await saveNorth(u);
    await waitFor(() => expect(region()).toHaveTextContent('SO-000123 was saved.'));
    await act(async () => h.release(json(200, page(SWAPPED))));
    expect(screen.queryByText('SKU-9 — Item 9')).toBeNull();
    await pressConfirm(u);
    await waitFor(() => expect(confirmations(calls)).toEqual(['{"expected_version":5}']));
  });

  it('refused, then Go back with the lines re-read failing: Confirm order turns unavailable, keeps the focus, and its reason is spoken', async () => {
    const calls = stubFetch([stale(), json(200, orderAt(8)), problem(503, 'x'), json(200, page(SWAPPED))]);
    const u = userEvent.setup();
    show();
    await pressConfirm(u);
    await u.click(await within(dialog()).findByRole('button', { name: 'Go back' }));
    await waitFor(() => expect(confirm()).toHaveAttribute('aria-disabled', 'true'));
    expect(confirm()).toHaveFocus();
    // The button changed under the focus: its reason is spoken too, not only its description.
    await waitFor(() => expect(region()).toHaveTextContent(LINES_FAILED));
    expect(confirm()).toHaveFocus();
    expect(confirm()).toHaveAccessibleDescription(LINES_FAILED);
    const sent = calls.length;
    await u.click(confirm());
    expect(calls).toHaveLength(sent);
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(region()).not.toHaveTextContent(LINES_FAILED));
  });

  // FE-R44: the page changed under the closed dialog, so it says so, beside the button and spoken.
  it('refused, then Go back with the lines re-read "not allowed", or working: the page says what was loaded again, Confirm order is offered and keeps the focus', async () => {
    for (const [answer, words] of [[problem(403, 'permission-denied'), READ_AGAIN_ORDER], [json(200, page(SWAPPED)), READ_AGAIN]] as const) {
      const calls = stubFetch([stale(), json(200, orderAt(8)), answer]);
      const u = userEvent.setup();
      const { unmount } = show();
      await pressConfirm(u);
      await u.click(await within(dialog()).findByRole('button', { name: 'Go back' }));
      await waitFor(() => expect(region()).toHaveTextContent(words));
      expect(calls).toHaveLength(3);
      expect(screen.queryByText('SKU-2 — Item 2')).toBeNull();
      expect(screen.getByText(words, { selector: 'p' })).toBeInTheDocument();
      expectOffered();
      expect(confirm()).toHaveFocus();
      // Opening the dialog again ends it; a dismiss with nothing pressed does not bring it back.
      await u.click(confirm());
      expect(screen.queryByText(words, { selector: 'p' })).toBeNull();
      await u.click(inDialog('Go back'));
      expect(screen.queryByText(words, { selector: 'p' })).toBeNull();
      expect(calls).toHaveLength(3);
      unmount();
      vi.unstubAllGlobals();
    }
  });

  it('another refusal, then Go back: nothing says the order was loaded again; and a later line Save clears that sentence', async () => {
    const again = refused('transaction.contention', 'Try again.');
    const calls = stubFetch([again, json(200, orderAt(5)), json(200, page([line(1), line(2)])), stale(), json(200, orderAt(8)), json(200, page([line(1), line(2)])), json(200, SAVED_1), json(200, orderAt(9)), json(200, page([SAVED_1, line(2)]))]);
    const u = userEvent.setup();
    show();
    await pressConfirm(u);
    await within(dialog()).findByText('Try again.');
    await u.click(inDialog('Go back'));
    await waitFor(() => expect(calls).toHaveLength(3));
    await act(async () => new Promise((done) => setTimeout(done, 0)));
    expect(document.body.textContent).not.toContain(READ_AGAIN);
    await pressConfirm(u);
    await within(dialog()).findByText('Not confirmed');
    await u.click(inDialog('Go back'));
    expect(await screen.findByText(READ_AGAIN, { selector: 'p' })).toBeInTheDocument();
    await saveLine1(u);
    expect(screen.queryByText(READ_AGAIN, { selector: 'p' })).toBeNull();
  });

  it('the shipping address changed by someone else: refused; Go back shows the new address, and the next confirmation sends the new version', async () => {
    const moved = orderAt(6, { ship_to_line: '2 Dock Road', ship_to_city: 'Hull', ship_to_postal_code: 'HU1 2BB' });
    const calls = stubFetch([stale(), json(200, moved), json(200, page([line(1), line(2)])), stale()]);
    const u = userEvent.setup();
    show();
    await u.click(confirm());
    expect(dialog()).toHaveTextContent('Ship to: 1 High Street, Leeds LS1 1AA, GB');
    await u.click(inDialog('Confirm order'));
    await within(dialog()).findByText('Not confirmed');
    await u.click(inDialog('Go back'));
    await waitFor(() => expect(region()).toHaveTextContent(READ_AGAIN));
    await u.click(confirm());
    expect(dialog()).toHaveTextContent('Ship to: 2 Dock Road, Hull HU1 2BB, GB');
    await u.click(inDialog('Confirm order'));
    await waitFor(() => expect(confirmations(calls)).toEqual(['{"expected_version":5}', '{"expected_version":6}']));
  });

  it('typed line text hidden by the failed read keeps its own reason, the only one shown', async () => {
    stubFetch([json(200, SAVED_1), json(200, orderAt(8)), problem(503, 'x')]);
    const u = userEvent.setup();
    show();
    await u.type(qty(2), '7');
    await saveLine1(u);
    expect(confirm()).toHaveAttribute('aria-disabled', 'true');
    expect(confirm()).toHaveAccessibleDescription(/^Your changes to the lines aren't saved, and the lines couldn't be loaded\./);
    expect(screen.queryByText(LINES_FAILED)).toBeNull();
  });

  it('the same line changed elsewhere between its Save and the lines read → the row shows the reading, not its own Save answer', async () => {
    const calls = stubFetch([json(200, SAVED_1), json(200, orderAt(8)), json(200, page([line(1, { quantity: '99.000000' }), line(2)])), stale()]);
    const u = userEvent.setup();
    show();
    await saveLine1(u);
    expect(qty(1)).toHaveValue('99');
    await pressConfirm(u);
    await waitFor(() => expect(confirmations(calls)).toEqual(['{"expected_version":8}']));
  });

  it('refused as changed: the sentence under "Not confirmed", only Go back, which re-reads the order and its lines; a second confirmation sends the new version', async () => {
    const confirmed = orderAt(9, { status: 'confirmed', ordered_at: '2026-03-05T09:00:00Z' });
    const calls = stubFetch([stale(), json(200, orderAt(8)), json(200, page(SWAPPED)), json(200, confirmed), json(200, confirmed), json(200, page(SWAPPED))]);
    const u = userEvent.setup();
    show();
    await pressConfirm(u);
    await waitFor(() => expect(within(dialog()).getByText('Not confirmed')).toHaveFocus());
    expect(dialog()).toHaveTextContent(CHANGED);
    expect(within(dialog()).getAllByRole('button').map((b) => b.textContent)).toEqual(['Go back']);
    expect(calls).toHaveLength(1);
    await u.click(inDialog('Go back'));
    expect(await screen.findByText('SKU-9 — Item 9')).toBeInTheDocument();
    expect(paths(calls).slice(1)).toEqual([['GET', URL], ['GET', LINES_URL]]);
    await pressConfirm(u);
    await waitFor(() => expect(region()).toHaveTextContent('SO-000123 is confirmed'));
    expect(confirmations(calls)).toEqual(['{"expected_version":5}', '{"expected_version":8}']);
  });

  it('the version is the one on screen when the window opened: a reading that lands under it changes nothing', async () => {
    const h = held();
    const calls = stubFetch([json(200, SAVED_1), problem(503, 'x'), h.reply, json(200, page(SWAPPED)), stale()]);
    const u = userEvent.setup();
    show();
    await saveLine1(u);
    // The page's own Retry, still waiting when Confirm order is opened.
    await u.click(await screen.findByRole('button', { name: 'Retry' }));
    await u.click(screen.getByRole('button', { name: 'Confirm order' }));
    await act(async () => h.release(json(200, orderAt(8))));
    expect(await screen.findByText('SKU-9 — Item 9')).toBeInTheDocument();
    await u.click(inDialog('Confirm order'));
    await waitFor(() => expect(confirmations(calls)).toEqual(['{"expected_version":5}']));
  });

  it('deleted and restored here, and the restored lines can’t be read → Confirm order is unavailable until the section’s Retry shows them', async () => {
    const calls = stubFetch([empty(204), json(200, orderAt(6, { archived_at: '2026-03-04T11:00:00Z' })), json(200, orderAt(7)), json(200, orderAt(7)), problem(503, 'x'), json(200, page(SWAPPED)), stale()]);
    const u = userEvent.setup();
    show({ canDelete: true });
    await u.click(screen.getByRole('button', { name: 'Delete order' }));
    await u.click(inDialog('Delete order'));
    await u.click(await screen.findByRole('button', { name: 'Restore order' }));
    await screen.findByRole('button', { name: 'Confirm order' });
    await expectBlocked(u, calls);
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('SKU-9 — Item 9')).toBeInTheDocument();
    await pressConfirm(u);
    await waitFor(() => expect(confirmations(calls)).toEqual(['{"expected_version":7}']));
  });

  it('opened deleted and restored here, and the restored lines can’t be read → Confirm order is unavailable: no line was ever shown', async () => {
    const calls = stubFetch([json(200, orderAt(7)), json(200, orderAt(7)), problem(503, 'x')]);
    const u = userEvent.setup();
    show({ order: orderAt(6, { archived_at: '2026-03-04T11:00:00Z' }), lines: null });
    await u.click(screen.getByRole('button', { name: 'Restore order' }));
    await screen.findByRole('button', { name: 'Confirm order' });
    await expectBlocked(u, calls);
  });

  it('a role that can’t read lines has no lines area: the order’s own version is sent', async () => {
    const calls = stubFetch([stale()]);
    const u = userEvent.setup();
    show({ lines: null, canReadLines: false });
    expectOffered();
    await pressConfirm(u);
    await waitFor(() => expect(confirmations(calls)).toEqual(['{"expected_version":5}']));
  });

  it('an API that serves no version is sent none (it would refuse the field)', async () => {
    const old: Partial<SalesOrder> = { ...orderAt(5) };
    delete old.version;
    const calls = stubFetch([json(200, page([line(1), line(2)])), stale()]);
    const u = userEvent.setup();
    show({ order: old as SalesOrder, lines: { kind: 'server-error' } });
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(qty(1)).toHaveValue('2'));
    await pressConfirm(u);
    await waitFor(() => expect(confirmations(calls)).toEqual([null]));
  });
});

describe('/sales-orders/[id] — the order and its lines are read again together (BK-66)', () => {
  it('after a line Save: the order, then its lines, then the deleted lines while they are shown; another row keeps its typed text', async () => {
    const gone3 = line(3, { archived_at: '2026-03-04T11:00:00Z' });
    const calls = stubFetch([json(200, SAVED_1), json(200, orderAt(8)), json(200, page([SAVED_1, line(2, { quantity: '7.000000' })])), json(200, page([gone3]))]);
    const u = userEvent.setup();
    show({ canRestoreLine: true, deletedLines: { kind: 'ok', lines: [] } });
    const price2 = screen.getByRole('textbox', { name: 'Unit price, line 2' });
    await u.clear(price2);
    await u.type(price2, '4');
    await saveLine1(u);
    expect(paths(calls)).toEqual([['PATCH', `${LINES_URL}/${line(1).id}`], ['GET', URL], ['GET', LINES_URL], ['GET', DELETED_URL]]);
    expect(price2).toHaveValue('4');
    expect(qty(2)).toHaveValue('7');
    expect(screen.getByRole('button', { name: 'Restore line 3 (SKU-3)' })).toBeInTheDocument();
  });

  it('after a line Save whose lines re-read fails: "saved" is said, the lines section shows its own Retry, and nothing is left unsaved', async () => {
    stubFetch([json(200, SAVED_1), json(200, orderAt(8)), problem(503, 'x'), json(200, page([SAVED_1, line(2)]))]);
    const u = userEvent.setup();
    show();
    await saveLine1(u);
    expect(region()).toHaveTextContent(/^Line 1 was saved\.$/);
    expect(screen.getByRole('heading', { level: 2, name: 'Lines' })).toHaveFocus();
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(qty(1)).toHaveValue('3'));
    expectOffered();
    expect(screen.getByRole('button', { name: 'Save line 1' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('the page’s Retry reads the lines too while lines are shown, and the new version is sent', async () => {
    const calls = stubFetch([json(200, SAVED_1), problem(503, 'x'), json(200, orderAt(8)), json(200, page(SWAPPED)), stale()]);
    const u = userEvent.setup();
    show();
    await saveLine1(u);
    await u.click(await screen.findByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('SKU-9 — Item 9')).toBeInTheDocument();
    expect(paths(calls).slice(2)).toEqual([['GET', URL], ['GET', LINES_URL]]);
    await pressConfirm(u);
    await waitFor(() => expect(confirmations(calls)).toEqual(['{"expected_version":8}']));
  });
});

describe('the version a confirmation expects', () => {
  it('the lower of the order’s and its lines’; the order’s own when no lines were read; none when the order serves none', () => {
    expect(expectedVersion(orderAt(8), 5)).toBe(5);
    expect(expectedVersion(orderAt(5), 8)).toBe(5);
    expect(expectedVersion(orderAt(5), 5)).toBe(5);
    expect(expectedVersion(orderAt(5), null)).toBe(5);
    expect(expectedVersion({ ...orderAt(5), version: undefined } as unknown as SalesOrder, 5)).toBeUndefined();
  });

  it('loadSalesOrderLines tags its answer with the version of the order it was given; a failed answer and the deleted lines carry none', async () => {
    const answer: Read = async () => ({ kind: 'ok', body: page([line(1)]) });
    expect(await loadSalesOrderLines(answer, orderAt(7))).toEqual({ kind: 'ok', lines: [line(1)], orderVersion: 7 });
    expect(await loadSalesOrderLines(async () => ({ kind: 'server-error' }), orderAt(7))).toEqual({ kind: 'server-error' });
    expect(await loadDeletedSalesOrderLines(answer, OID)).toEqual({ kind: 'ok', lines: [line(1)] });
  });
});

describe('/sales-orders/[id] — a half-typed new line outlives a lines read (BK-66)', () => {
  const newLine = { id: 'a1b2c3d4-0000-4000-8000-000000000003', sku: 'SKU-3', name: 'Item 3', unit_of_measure_code: 'EA', supplier: null, holds_stock: true, reorder_point: null, reorder_quantity: null, archived_at: null };
  const addQty = () => screen.getByRole('textbox', { name: 'Quantity, new line' });
  const addPrice = () => screen.getByRole('textbox', { name: 'Unit price, new line' });
  async function typeNewLine(u: U) {
    await u.click(screen.getByRole('button', { name: ADD_SALES_LINE.chooseItemName }));
    await u.click(within(await screen.findByRole('dialog', { name: 'Choose an item' })).getByRole('button', { name: 'Choose SKU-3' }));
    await u.type(addQty(), '4');
    await u.type(addPrice(), '9');
  }

  it('through a failed lines read and the section’s Retry; while the row is gone, Delete order still says what would be lost', async () => {
    stubFetch([json(200, page([newLine])), json(200, SAVED_1), json(200, orderAt(8)), problem(503, 'x'), json(200, page([SAVED_1, line(2)]))]);
    const u = userEvent.setup();
    show({ canAddLine: true, canDelete: true });
    await typeNewLine(u);
    await saveLine1(u);
    expect(screen.queryByRole('textbox', { name: 'Quantity, new line' })).toBeNull();
    await u.click(screen.getByRole('button', { name: 'Delete order' }));
    expect(dialog()).toHaveTextContent(DELETE_SALES_ORDER.unsavedLost);
    await u.click(inDialog('Go back'));
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(addQty()).toHaveValue('4'));
    expect(addPrice()).toHaveValue('9');
    expect(screen.getByText(ADD_SALES_LINE.chosenItem('SKU-3', 'Item 3'))).toBeInTheDocument();
  });

  it('typed over while the last one is being added: the next line stays, and so does the focus', async () => {
    const h = held();
    const third = line(3, { quantity: '4.000000', unit_price: '9.0000' });
    stubFetch([json(200, page([newLine])), h.reply, json(200, orderAt(6)), json(200, page([line(1), line(2), third]))]);
    const u = userEvent.setup();
    show({ canAddLine: true });
    await typeNewLine(u);
    await u.click(screen.getByRole('button', { name: ADD_SALES_LINE.submit }));
    await u.clear(addQty());
    await u.type(addQty(), '7');
    await act(async () => h.release(json(201, third)));
    await waitFor(() => expect(region()).toHaveTextContent(ADD_SALES_LINE.after(3, 'SKU-3')));
    expect(addQty()).toHaveValue('7');
    expect(addPrice()).toHaveValue('9');
    expect(addQty()).toHaveFocus();
  });

  it('an Add whose answer was lost, then a failed lines read: the warning stays with it, in the section and then in the row, and the confirmation still warns', async () => {
    const calls = stubFetch([json(200, page([newLine])), lost, json(200, SAVED_1), json(200, orderAt(8)), problem(503, 'x'), json(200, page([SAVED_1, line(2)]))]);
    const u = userEvent.setup();
    show({ canAddLine: true });
    await typeNewLine(u);
    await u.click(screen.getByRole('button', { name: ADD_SALES_LINE.submit }));
    await screen.findByText(ADD_SALES_LINE.interrupted('SKU-3'));
    await saveLine1(u);
    expect(screen.queryByRole('textbox', { name: 'Quantity, new line' })).toBeNull();
    expect(screen.getByText(ADD_SALES_LINE.interrupted('SKU-3'))).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(addQty()).toHaveValue('4'));
    expect(within(screen.getByRole('table')).getByText(ADD_SALES_LINE.interrupted('SKU-3'))).toBeInTheDocument();
    await u.click(confirm());
    expect(dialog()).toHaveTextContent(CONFIRM_SALES_ORDER.unaddedLineInterrupted);
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('an Add whose answer is lost after its row has gone: the warning shows at once, with the focus, and a newer good reading ends it', async () => {
    const h = held();
    const north = northAt(8);
    stubFetch([json(200, page([newLine])), h.reply, json(200, north), json(200, north), problem(503, 'x'), json(200, page([line(1), line(2)])), json(200, SAVED_1), json(200, northAt(9)), json(200, page([SAVED_1, line(2)]))]);
    const u = userEvent.setup();
    show({ canAddLine: true, canEdit: true, edit: EDIT });
    await typeNewLine(u);
    await u.click(screen.getByRole('button', { name: ADD_SALES_LINE.submit }));
    await saveNorth(u);
    await waitFor(() => expect(region()).toHaveTextContent('SO-000123 was saved.'));
    expect(screen.queryByRole('textbox', { name: 'Quantity, new line' })).toBeNull();
    await act(async () => h.release(problem(503, 'x')));
    expect(await screen.findByText(ADD_SALES_LINE.interrupted('SKU-3'))).toBeInTheDocument();
    expect(document.activeElement!.closest('div[class]')).toHaveTextContent(ADD_SALES_LINE.interrupted('SKU-3'));
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(addQty()).toHaveValue('4'));
    expect(screen.getByText(ADD_SALES_LINE.interrupted('SKU-3'))).toBeInTheDocument();
    await saveLine1(u);
    expect(screen.queryByText(ADD_SALES_LINE.interrupted('SKU-3'))).toBeNull();
    expect(addQty()).toHaveValue('4');
  });

  it('an earlier Add that was recorded, with the lines failing: the advice is shown until the lines are, and then says to check them', async () => {
    const third = line(3, { quantity: '4.000000', unit_price: '9.0000' });
    const conflict = problem(409, 'idempotency-key-conflict', { detail: 'This Idempotency-Key was already used with a different request.' });
    stubFetch([json(200, page([newLine])), conflict, json(200, orderAt(6)), problem(503, 'x'), json(200, page([line(1), line(2), third]))]);
    const u = userEvent.setup();
    show({ canAddLine: true });
    await typeNewLine(u);
    await u.click(screen.getByRole('button', { name: ADD_SALES_LINE.submit }));
    expect(await screen.findByText(ADD_SALES_LINE.earlierAddedReload, { selector: 'p' })).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(addQty()).toHaveValue('4'));
    expect(within(screen.getByRole('table')).getByText(ADD_SALES_LINE.earlierAdded)).toBeInTheDocument();
    expect(screen.queryByText(ADD_SALES_LINE.earlierAddedReload, { selector: 'p' })).toBeNull();
  });
});
