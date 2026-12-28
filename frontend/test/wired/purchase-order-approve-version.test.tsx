import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }), usePathname: () => '/purchase-orders/x' }));
import { PurchaseOrderPage, type PurchaseOrderPageProps } from '@/app/(app)/purchase-orders/[id]/PurchaseOrderPage';
import type { PurchaseOrder, PurchaseOrderLine } from '@/lib/api/purchasing';
import type { Read } from '@/lib/bff/reads';
import { loadDeletedLines, loadLines, type LinesLoad, type WarehouseChoicesLoad } from '@/lib/purchasing/load';
import { expectedVersion } from '@/lib/purchasing/results';
import { VIEWER_ID, empty, held, json, page, problem, refused, renderWired, stubFetch, type Recorded } from './harness';

// BK-40: an approval names the version of the order AND lines the person read (`expected_version`), so the server refuses it
// if either changed since. The page shows two things that can each be out of date; the number sent is the lower of the order's
// own and the one its lines were read after. The page, its lines section, the wired actions and the loaders are the real ones.

afterEach(() => vi.unstubAllGlobals());

const OID = 'd1b2c3d4-0000-4000-8000-000000000001';
const EAST = 'c1b2c3d4-0000-4000-8000-0000000000b2';
const orderAt = (version: number, over: Partial<PurchaseOrder> = {}): PurchaseOrder => ({
  id: OID,
  order_number: 'PO-000001',
  status: 'draft',
  supplier: { id: 'c1b2c3d4-0000-4000-8000-0000000000a1', name: 'Acme Supplies' },
  warehouse: { id: 'c1b2c3d4-0000-4000-8000-0000000000b1', name: 'Main warehouse' },
  currency_code: 'GBP',
  total_amount: '50.0000',
  ordered_at: null,
  expected_at: null,
  created_by: { id: 'e1b2c3d4-0000-4000-8000-000000000001', display_name: 'Bea Buyer' },
  archived_at: null,
  version,
  ...over,
});
const line = (n: number, over: Partial<PurchaseOrderLine> = {}): PurchaseOrderLine => ({
  id: `f1b2c3d4-0000-4000-8000-${String(n).padStart(12, '0')}`,
  line_number: n,
  inventory_item: { id: `a1b2c3d4-0000-4000-8000-${String(n).padStart(12, '0')}`, sku: `SKU-${n}`, name: `Item ${n}` },
  quantity: '2.000000',
  quantity_received: '0.000000',
  quantity_outstanding: '2.000000',
  unit_cost: '12.5000',
  archived_at: null,
  unit_of_measure_code: 'EA',
  ...over,
});
const LINES: LinesLoad = { kind: 'ok', lines: [line(1), line(2)], nextCursor: null, orderVersion: 5 };
const SAVED_1 = line(1, { quantity: '3.000000' });
/** Line 2 swapped for another item by someone else, at the same total. */
const SWAPPED = [SAVED_1, line(9)];
const EDIT: { warehouses: WarehouseChoicesLoad } = {
  warehouses: { kind: 'ok', warehouses: [{ id: orderAt(5).warehouse.id, code: 'MAIN', name: 'Main warehouse' }, { id: EAST, code: 'EAST', name: 'East depot' }] },
};
const CHANGED = "This purchase order has changed since you last checked it, so it hasn't been approved. Check it again before you approve it.";
const stale = () => refused('purchase_order.changed_since_read', CHANGED);

const show = (over: Partial<PurchaseOrderPageProps> = {}) =>
  renderWired(<PurchaseOrderPage order={orderAt(5)} lines={LINES} viewerId={VIEWER_ID} canRestore canReadLines canOpenSupplier={false} canOpenWarehouse={false} canOpenItem={false} canApprove canEditLine {...over} />);

const URL = `/bff/api/purchase-orders/${OID}`;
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
async function pressApprove(u: U) {
  await u.click(screen.getByRole('button', { name: 'Approve' }));
  await u.click(inDialog('Approve'));
}
const LINES_FAILED = "This order's lines couldn't be loaded. Press Retry under Lines and check them before approving.";
const READ_AGAIN = 'This order and its lines have been loaded again. Check them before you approve it.';
const READ_AGAIN_ORDER = 'This order has been loaded again. Check it before you approve it.';
const approve = () => screen.getByRole('button', { name: 'Approve' });
/** The lines area shows a failed read: Approve says why it is unavailable, and a press opens nothing and sends nothing. */
async function expectBlocked(u: U, calls: readonly Recorded[]) {
  expect(approve()).toHaveAttribute('aria-disabled', 'true');
  expect(approve()).toHaveAccessibleDescription(LINES_FAILED);
  expect(screen.getByText(LINES_FAILED)).toBeInTheDocument();
  const sent = calls.length;
  await u.click(approve());
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(calls).toHaveLength(sent);
}
function expectOffered() {
  expect(approve()).not.toHaveAttribute('aria-disabled');
  expect(screen.queryByText(LINES_FAILED)).toBeNull();
}
const approvals = (calls: readonly Recorded[]) => calls.filter((c) => c.url === `${URL}/approval`).map((c) => c.body);
const paths = (calls: readonly Recorded[]) => calls.map((c) => [c.method, c.url]);

describe('/purchase-orders/[id] — an approval names the version of the order and lines that were read (BK-40)', () => {
  it('a line changed elsewhere, this page saves another line and the lines re-read fails → Approve is unavailable; the section’s Retry shows the change and the new version is sent', async () => {
    const calls = stubFetch([json(200, SAVED_1), json(200, orderAt(8)), problem(503, 'x'), json(200, page(SWAPPED)), stale()]);
    const u = userEvent.setup();
    show();
    await saveLine1(u);
    await expectBlocked(u, calls);
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('SKU-9 — Item 9')).toBeInTheDocument();
    expectOffered();
    await pressApprove(u);
    await waitFor(() => expect(approvals(calls)).toEqual(['{"expected_version":8}']));
  });

  it('the same with the re-read working → the changed line is shown and the new version is sent', async () => {
    const calls = stubFetch([json(200, SAVED_1), json(200, orderAt(8)), json(200, page(SWAPPED)), stale()]);
    const u = userEvent.setup();
    show();
    await saveLine1(u);
    expect(screen.getByText('SKU-9 — Item 9')).toBeInTheDocument();
    expect(screen.queryByText('SKU-2 — Item 2')).toBeNull();
    await pressApprove(u);
    await waitFor(() => expect(within(dialog()).getByText('Not approved')).toHaveFocus());
    expect(approvals(calls)).toEqual(['{"expected_version":8}']);
  });

  it('a newer order over lines that were kept → the version of the lines is sent', async () => {
    const east = orderAt(6, { warehouse: { id: EAST, name: 'East depot' } });
    const calls = stubFetch([json(200, east), json(200, east), stale()]);
    const u = userEvent.setup();
    // Without the lines read, a header Save re-reads the order alone and the lines on screen stay.
    show({ canReadLines: false, edit: EDIT });
    await u.selectOptions(screen.getByRole('combobox', { name: 'Deliver to' }), EAST);
    await u.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(region()).toHaveTextContent('PO-000001 was saved.'));
    expect(qty(2)).toBeInTheDocument();
    await pressApprove(u);
    await waitFor(() => expect(approvals(calls)).toEqual(['{"expected_version":5}']));
  });

  it('the first lines read failed → Approve is unavailable; after the section’s Retry the lines are shown and the version is sent', async () => {
    const calls = stubFetch([json(200, page([line(1), line(2)])), stale()]);
    const u = userEvent.setup();
    show({ lines: { kind: 'server-error' } });
    await expectBlocked(u, calls);
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(qty(1)).toHaveValue('2'));
    expectOffered();
    await pressApprove(u);
    await waitFor(() => expect(approvals(calls)).toEqual(['{"expected_version":5}']));
  });

  it('a section Retry answering after a newer reading of the page is not shown, and Approve stays unavailable', async () => {
    const h = held();
    const east = orderAt(9, { warehouse: { id: EAST, name: 'East depot' } });
    const calls = stubFetch([json(200, SAVED_1), json(200, orderAt(8)), problem(503, 'x'), h.reply, json(200, east), json(200, east), problem(503, 'x')]);
    const u = userEvent.setup();
    show({ edit: EDIT });
    await saveLine1(u);
    // Pressed over the order at 8; a header Save then reads the order at 9, and its lines fail again: a newer reading.
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await u.selectOptions(screen.getByRole('combobox', { name: 'Deliver to' }), EAST);
    await u.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(region()).toHaveTextContent('PO-000001 was saved.'));
    await act(async () => h.release(json(200, page(SWAPPED))));
    expect(screen.queryByText('SKU-9 — Item 9')).toBeNull();
    await expectBlocked(u, calls);
  });

  it('a Retry that fails again leaves Approve unavailable; a good one offers it; a later failed read takes it away again', async () => {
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

  it('a section Retry answered "not allowed" leaves no Retry to press, so Approve no longer asks for one', async () => {
    const calls = stubFetch([problem(403, 'permission-denied'), stale()]);
    const u = userEvent.setup();
    show({ lines: { kind: 'server-error' } });
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull());
    expectOffered();
    await pressApprove(u);
    await waitFor(() => expect(approvals(calls)).toEqual(['{"expected_version":5}']));
  });

  // Permission to read the lines lost while the page is open is the one failed read that leaves Approve available: what was
  // read before it is still what the person approves.
  it('lines shown, then a line Save whose lines re-read is "not allowed" → the version of the lines last shown is sent', async () => {
    const calls = stubFetch([json(200, SAVED_1), json(200, orderAt(8)), problem(403, 'permission-denied'), stale()]);
    const u = userEvent.setup();
    show();
    await saveLine1(u);
    expectOffered();
    await pressApprove(u);
    await waitFor(() => expect(approvals(calls)).toEqual(['{"expected_version":5}']));
  });

  it('the same after a delete and a restore here: a deleted order does not forget the version of the lines last shown', async () => {
    const calls = stubFetch([empty(204), json(200, orderAt(6, { archived_at: '2026-03-04T11:00:00Z' })), json(200, orderAt(7)), json(200, orderAt(7)), problem(403, 'permission-denied'), stale()]);
    const u = userEvent.setup();
    show({ canDelete: true });
    await u.click(screen.getByRole('button', { name: 'Delete purchase order' }));
    await u.click(inDialog('Delete purchase order'));
    await u.click(await screen.findByRole('button', { name: 'Restore purchase order' }));
    await screen.findByRole('button', { name: 'Approve' });
    await pressApprove(u);
    await waitFor(() => expect(approvals(calls)).toEqual(['{"expected_version":5}']));
  });

  it('a section Retry answering after a newer reading that is "not allowed" is not shown, and its version is not taken', async () => {
    const h = held();
    const east = orderAt(9, { warehouse: { id: EAST, name: 'East depot' } });
    const calls = stubFetch([json(200, SAVED_1), json(200, orderAt(8)), problem(503, 'x'), h.reply, json(200, east), json(200, east), problem(403, 'permission-denied'), stale()]);
    const u = userEvent.setup();
    show({ edit: EDIT });
    await saveLine1(u);
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await u.selectOptions(screen.getByRole('combobox', { name: 'Deliver to' }), EAST);
    await u.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(region()).toHaveTextContent('PO-000001 was saved.'));
    await act(async () => h.release(json(200, page(SWAPPED))));
    expect(screen.queryByText('SKU-9 — Item 9')).toBeNull();
    await pressApprove(u);
    await waitFor(() => expect(approvals(calls)).toEqual(['{"expected_version":5}']));
  });

  it('refused, then Go back with the lines re-read failing: Approve turns unavailable, keeps the focus, and its reason is spoken', async () => {
    const calls = stubFetch([stale(), json(200, orderAt(8)), problem(503, 'x'), json(200, page(SWAPPED))]);
    const u = userEvent.setup();
    show();
    await pressApprove(u);
    await u.click(await within(dialog()).findByRole('button', { name: 'Go back' }));
    await waitFor(() => expect(approve()).toHaveAttribute('aria-disabled', 'true'));
    expect(approve()).toHaveFocus();
    // The button changed under the focus: its reason is spoken too, not only its description.
    await waitFor(() => expect(region()).toHaveTextContent(LINES_FAILED));
    expect(approve()).toHaveFocus();
    expect(approve()).toHaveAccessibleDescription(LINES_FAILED);
    const sent = calls.length;
    await u.click(approve());
    expect(calls).toHaveLength(sent);
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(region()).not.toHaveTextContent(LINES_FAILED));
  });

  // FE-R44: the page changed under the closed dialog, so it says so, beside the button and spoken.
  it('refused, then Go back with the lines re-read "not allowed", or working: the page says what was loaded again, Approve is offered and keeps the focus', async () => {
    for (const [answer, words] of [[problem(403, 'permission-denied'), READ_AGAIN_ORDER], [json(200, page(SWAPPED)), READ_AGAIN]] as const) {
      const calls = stubFetch([stale(), json(200, orderAt(8)), answer]);
      const u = userEvent.setup();
      const { unmount } = show();
      await pressApprove(u);
      await u.click(await within(dialog()).findByRole('button', { name: 'Go back' }));
      await waitFor(() => expect(calls).toHaveLength(3));
      await waitFor(() => expect(screen.queryByText('SKU-2 — Item 2')).toBeNull());
      await waitFor(() => expect(region()).toHaveTextContent(words));
      expect(screen.getByText(words, { selector: 'p' })).toBeInTheDocument();
      expectOffered();
      expect(approve()).toHaveFocus();
      // Opening the dialog again ends it; a dismiss with nothing pressed does not bring it back.
      await u.click(approve());
      expect(screen.queryByText(words, { selector: 'p' })).toBeNull();
      await u.click(inDialog('Go back'));
      expect(screen.queryByText(words, { selector: 'p' })).toBeNull();
      expect(calls).toHaveLength(3);
      unmount();
      vi.unstubAllGlobals();
    }
  });

  it('another refusal, then Go back: nothing says the order was loaded again; and a later line Save clears that sentence', async () => {
    const both = () => json(200, page([line(1), line(2)]));
    const calls = stubFetch([refused('transaction.contention', 'Try again.'), json(200, orderAt(5)), both(), stale(), json(200, orderAt(8)), both(), json(200, SAVED_1), json(200, orderAt(9)), json(200, page([SAVED_1, line(2)]))]);
    const u = userEvent.setup();
    show();
    await pressApprove(u);
    await within(dialog()).findByText('Try again.');
    await u.click(inDialog('Go back'));
    await waitFor(() => expect(calls).toHaveLength(3));
    await act(async () => new Promise((done) => setTimeout(done, 0)));
    expect(document.body.textContent).not.toContain(READ_AGAIN);
    await pressApprove(u);
    await within(dialog()).findByText('Not approved');
    await u.click(inDialog('Go back'));
    expect(await screen.findByText(READ_AGAIN, { selector: 'p' })).toBeInTheDocument();
    await saveLine1(u);
    expect(screen.queryByText(READ_AGAIN, { selector: 'p' })).toBeNull();
  });

  it('refused as changed, then Go back finds the order approved, cancelled or deleted: there is nothing to check before approving', async () => {
    for (const now of [orderAt(9, { status: 'ordered', ordered_at: '2026-03-05T09:00:00Z' }), orderAt(9, { status: 'cancelled' }), orderAt(9, { archived_at: '2026-03-04T11:00:00Z' })]) {
      stubFetch([stale(), json(200, now), json(200, page(SWAPPED))]);
      const u = userEvent.setup();
      const { unmount } = show();
      await pressApprove(u);
      await u.click(await within(dialog()).findByRole('button', { name: 'Go back' }));
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull());
      expect(document.body.textContent).not.toContain('loaded again');
      unmount();
      vi.unstubAllGlobals();
    }
  });

  it('refused, then Go back with the session ended at the lines re-read: the reason is not spoken over the sign-in notice', async () => {
    const calls = stubFetch([stale(), json(200, orderAt(8)), new Response(JSON.stringify({ type: 'urn:erp:bff:session-ended', title: 'x', status: 401 }), { status: 401, headers: { 'content-type': 'application/problem+json' } })]);
    const u = userEvent.setup();
    show();
    await pressApprove(u);
    await u.click(await within(dialog()).findByRole('button', { name: 'Go back' }));
    await waitFor(() => expect(approve()).toHaveAttribute('aria-disabled', 'true'));
    await act(async () => {});
    expect(calls).toHaveLength(3);
    expect(region().textContent).toBe('');
  });

  it('typed line text hidden by the failed read keeps its own reason, the only one shown', async () => {
    stubFetch([json(200, SAVED_1), json(200, orderAt(8)), problem(503, 'x')]);
    const u = userEvent.setup();
    show();
    await u.type(qty(2), '7');
    await saveLine1(u);
    expect(approve()).toHaveAttribute('aria-disabled', 'true');
    expect(approve()).toHaveAccessibleDescription(/^Your changes to the lines aren't saved, and the lines couldn't be loaded\./);
    expect(screen.queryByText(LINES_FAILED)).toBeNull();
  });

  it('the same line changed elsewhere between its Save and the lines read → the row shows the reading, not its own Save answer', async () => {
    const calls = stubFetch([json(200, SAVED_1), json(200, orderAt(8)), json(200, page([line(1, { quantity: '99.000000' }), line(2)])), stale()]);
    const u = userEvent.setup();
    show();
    await saveLine1(u);
    expect(qty(1)).toHaveValue('99');
    await pressApprove(u);
    await waitFor(() => expect(approvals(calls)).toEqual(['{"expected_version":8}']));
  });

  it('refused as changed: the sentence under "Not approved", only Go back, which re-reads the order and its lines; a second approval sends the new version', async () => {
    const ordered = orderAt(9, { status: 'ordered', ordered_at: '2026-03-05T09:00:00Z' });
    const calls = stubFetch([stale(), json(200, orderAt(8)), json(200, page(SWAPPED)), json(200, ordered), json(200, ordered), json(200, page(SWAPPED))]);
    const u = userEvent.setup();
    show();
    await pressApprove(u);
    await waitFor(() => expect(within(dialog()).getByText('Not approved')).toHaveFocus());
    // The focused heading is described by the server's sentence, so moving focus there says why.
    expect(within(dialog()).getByText('Not approved')).toHaveAccessibleDescription(CHANGED);
    expect(dialog()).toHaveTextContent(CHANGED);
    expect(within(dialog()).getAllByRole('button').map((b) => b.textContent)).toEqual(['Go back']);
    expect(calls).toHaveLength(1);
    await u.click(inDialog('Go back'));
    expect(await screen.findByText('SKU-9 — Item 9')).toBeInTheDocument();
    expect(paths(calls).slice(1)).toEqual([['GET', URL], ['GET', LINES_URL]]);
    await pressApprove(u);
    await waitFor(() => expect(region()).toHaveTextContent('PO-000001 is approved and now ordered.'));
    expect(approvals(calls)).toEqual(['{"expected_version":5}', '{"expected_version":8}']);
  });

  it('the version is the one on screen when the window opened: a reading that lands under it changes nothing', async () => {
    const h = held();
    const calls = stubFetch([json(200, SAVED_1), problem(503, 'x'), h.reply, json(200, page(SWAPPED)), stale()]);
    const u = userEvent.setup();
    show();
    await saveLine1(u);
    // The page's own Retry, still waiting when Approve is opened.
    await u.click(await screen.findByRole('button', { name: 'Retry' }));
    await u.click(screen.getByRole('button', { name: 'Approve' }));
    await act(async () => h.release(json(200, orderAt(8))));
    expect(await screen.findByText('SKU-9 — Item 9')).toBeInTheDocument();
    await u.click(inDialog('Approve'));
    await waitFor(() => expect(approvals(calls)).toEqual(['{"expected_version":5}']));
  });

  it('deleted and restored here, and the restored lines can’t be read → Approve is unavailable until the section’s Retry shows them', async () => {
    const calls = stubFetch([empty(204), json(200, orderAt(6, { archived_at: '2026-03-04T11:00:00Z' })), json(200, orderAt(7)), json(200, orderAt(7)), problem(503, 'x'), json(200, page(SWAPPED)), stale()]);
    const u = userEvent.setup();
    show({ canDelete: true });
    await u.click(screen.getByRole('button', { name: 'Delete purchase order' }));
    await u.click(inDialog('Delete purchase order'));
    await u.click(await screen.findByRole('button', { name: 'Restore purchase order' }));
    await screen.findByRole('button', { name: 'Approve' });
    await expectBlocked(u, calls);
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('SKU-9 — Item 9')).toBeInTheDocument();
    await pressApprove(u);
    await waitFor(() => expect(approvals(calls)).toEqual(['{"expected_version":7}']));
  });

  it('opened deleted and restored here, and the restored lines can’t be read → Approve is unavailable: no line was ever shown', async () => {
    const calls = stubFetch([json(200, orderAt(7)), json(200, orderAt(7)), problem(503, 'x')]);
    const u = userEvent.setup();
    show({ order: orderAt(6, { archived_at: '2026-03-04T11:00:00Z' }), lines: null });
    await u.click(screen.getByRole('button', { name: 'Restore purchase order' }));
    await screen.findByRole('button', { name: 'Approve' });
    await expectBlocked(u, calls);
  });

  it('a role that can’t read lines has no lines area: the order’s own version is sent', async () => {
    const calls = stubFetch([stale()]);
    const u = userEvent.setup();
    show({ lines: null, canReadLines: false });
    expectOffered();
    await pressApprove(u);
    await waitFor(() => expect(approvals(calls)).toEqual(['{"expected_version":5}']));
  });

  it('an API that serves no version is sent none (it would refuse the field)', async () => {
    const old: Partial<PurchaseOrder> = { ...orderAt(5) };
    delete old.version;
    const calls = stubFetch([json(200, page([line(1), line(2)])), stale()]);
    const u = userEvent.setup();
    show({ order: old as PurchaseOrder, lines: { kind: 'server-error' } });
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(qty(1)).toHaveValue('2'));
    await pressApprove(u);
    await waitFor(() => expect(approvals(calls)).toEqual(['{}']));
  });
});

describe('/purchase-orders/[id] — the order and its lines are read again together (BK-40)', () => {
  it('after a line Save: the order, then its lines, then the deleted lines while they are shown; another row keeps its typed text', async () => {
    const gone3 = line(3, { archived_at: '2026-03-04T11:00:00Z' });
    const calls = stubFetch([json(200, SAVED_1), json(200, orderAt(8)), json(200, page([SAVED_1, line(2, { quantity: '7.000000' })])), json(200, page([gone3]))]);
    const u = userEvent.setup();
    show({ canRestoreLine: true, deletedLines: { kind: 'ok', lines: [], nextCursor: null } });
    const cost2 = screen.getByRole('textbox', { name: 'Unit cost, line 2' });
    await u.clear(cost2);
    await u.type(cost2, '4');
    await saveLine1(u);
    expect(paths(calls)).toEqual([['PATCH', `${LINES_URL}/${line(1).id}`], ['GET', URL], ['GET', LINES_URL], ['GET', DELETED_URL]]);
    expect(cost2).toHaveValue('4');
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
    await pressApprove(u);
    await waitFor(() => expect(approvals(calls)).toEqual(['{"expected_version":8}']));
  });
});

describe('the version an approval expects', () => {
  it('the lower of the order’s and its lines’; the order’s own when no lines were read; none when the order serves none', () => {
    expect(expectedVersion(orderAt(8), 5)).toBe(5);
    expect(expectedVersion(orderAt(5), 8)).toBe(5);
    expect(expectedVersion(orderAt(5), 5)).toBe(5);
    expect(expectedVersion(orderAt(5), null)).toBe(5);
    expect(expectedVersion({ ...orderAt(5), version: undefined } as unknown as PurchaseOrder, 5)).toBeUndefined();
  });

  it('loadLines tags its answer with the version of the order it was given; a failed answer and the deleted lines carry none', async () => {
    const answer: Read = async () => ({ kind: 'ok', body: page([line(1)]) });
    expect(await loadLines(answer, orderAt(7))).toEqual({ kind: 'ok', lines: [line(1)], nextCursor: null, orderVersion: 7 });
    expect(await loadLines(async () => ({ kind: 'server-error' }), orderAt(7))).toEqual({ kind: 'server-error' });
    expect(await loadDeletedLines(answer, OID)).toEqual({ kind: 'ok', lines: [line(1)], nextCursor: null });
  });
});
