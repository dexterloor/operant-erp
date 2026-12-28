import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: nav.push, refresh: nav.refresh, replace: nav.replace }), usePathname: () => '/sales-orders/5a1b2c3d-0000-4000-8000-0000000000a1', useSearchParams: () => new URLSearchParams() }));
import { BffProvider } from '@/app/(app)/BffProvider';
import { SalesOrderPage, type SalesOrderEdit, type SalesOrderPageProps } from '@/app/(app)/sales-orders/[id]/SalesOrderPage';
import { TooltipProvider } from '@/components/ui/Tooltip';
import { CANT_TELL, COULD_NOT_REACH, NOT_RESTORED, REFUSED_WITHOUT_MESSAGE, WENT_WRONG } from '@/copy/headings';
import { CONFIRM_SALES_ORDER, EDIT_SALES_LINE, NEW_SALES_ORDER, RESTORE_SALES_ORDER, SALES_ORDER_LINES, SALES_ORDER_PAGE } from '@/copy/sales';
import { PAGE_STATES } from '@/copy/shell';
import type { SalesOrder, SalesOrderLine } from '@/lib/api/sales';
import { SID, TZ, held, json, problem, refused, renderWired, stubFetch, type Recorded, type Reply } from '../wired/harness';

// Sales S-6a — Restore order on a deleted draft's page (s6-fe-lead-design.md Revision 1 — FINAL R1-3, R1-4, R1-9 T-A3…T-A19,
// T-A39, T-A41, T-A42, with its "Final-check fixes applied"; s6-ux-copy.md Revision 1 — FINAL F-3, F-4). The page is the real
// `SalesOrderPage` with the shared `RestoreActions` in key 44's banner; Restore goes through the REAL `lib/sales/wired.ts`
// `salesOrderRestore`, the loaders and the browser transport, over a stubbed fetch. The rule codes are
// `SalesOrderWriter.php`'s restore path. Each test names its plant (R1-9).

afterEach(() => {
  vi.unstubAllGlobals();
  nav.refresh.mockReset();
});

const ORDER = '5a1b2c3d-0000-4000-8000-0000000000a1';
const ITEM_A = '6b2c3d4e-0000-4000-8000-0000000000b1';
const L1 = '8c1d2e3f-0000-4000-8000-0000000000e1';
const D1 = '8c1d2e3f-0000-4000-8000-0000000000f1';
const D2 = '8c1d2e3f-0000-4000-8000-0000000000f2';
const VIEWER = 'e1b2c3d4-0000-4000-8000-000000000001';
const MAIN_ID = 'c1b2c3d4-0000-4000-8000-0000000000d1';
const NORTH_ID = 'c1b2c3d4-0000-4000-8000-0000000000d2';
const NW_ID = 'c1b2c3d4-0000-4000-8000-0000000000c1';
const ACME_ID = 'c1b2c3d4-0000-4000-8000-0000000000c2';
const AT = '2026-03-04T11:00:00Z';

const order = (over: Partial<SalesOrder> = {}): SalesOrder => ({
  id: ORDER,
  order_number: 'SO-000123',
  status: 'draft',
  customer: { id: NW_ID, code: 'NW', name: 'Northwind' },
  warehouse: { id: MAIN_ID, name: 'Main warehouse' },
  currency_code: 'GBP',
  total_amount: '100.0000',
  ordered_at: null,
  created_by: { id: 'e1b2c3d4-0000-4000-8000-0000000000ff', display_name: 'Sam Rep' },
  ship_to_line: '1 High Street',
  ship_to_city: 'Leeds',
  ship_to_postal_code: 'LS1 1AA',
  ship_to_country_code: 'GB',
  archived_at: null,
  version: 1,
  ...over,
});
const LIVE = order();
const DELETED = order({ archived_at: AT });
/** The re-read after a restore names another customer (the restored order's own reading wins over the props). */
const LIVE_ACME = order({ customer: { id: ACME_ID, code: 'AC', name: 'Acme' } });

const line = (id: string, n: number, over: Partial<SalesOrderLine> = {}): SalesOrderLine => ({
  id,
  line_number: n,
  inventory_item: { id: ITEM_A, sku: 'SKU-A', name: 'Apples' },
  quantity: '5.000000',
  quantity_fulfilled: '0.000000',
  quantity_outstanding: '5.000000',
  unit_price: '20.0000',
  unit_of_measure_code: 'EA',
  archived_at: null,
  ...over,
});
const LINE1 = line(L1, 1);
const DEL1 = line(D1, 2, { archived_at: '2026-03-01T10:00:00Z' });
const DEL2 = line(D2, 3, { archived_at: '2026-03-02T10:00:00Z' });
const linesReply = (ls: SalesOrderLine[]) => json(200, { items: ls, next_cursor: null, previous_cursor: null });
const pathOf = (c: Recorded) => new URL(c.url, 'http://localhost').pathname;
/** The re-read of a live draft for a lines reader who also sees Deleted lines: the order, its lines, its deleted lines. */
const liveSet = (o: SalesOrder = LIVE, deleted: SalesOrderLine[] = [DEL1]): Reply[] => [json(200, o), linesReply([LINE1]), linesReply(deleted)];
const WAREHOUSES = () => json(200, { items: [{ id: MAIN_ID, code: 'MAIN', name: 'Main warehouse' }, { id: NORTH_ID, code: 'NTH', name: 'North' }], next_cursor: null, previous_cursor: null });
const ADDRESSES = () => json(200, { items: [{ id: '9d1e2f30-0000-4000-8000-00000000d001', kind: 'shipping', line: '1 High Street', city: 'Leeds', postal_code: 'LS1 1AA', country_code: 'GB' }], next_cursor: null, previous_cursor: null });
const lost: Reply = () => {
  throw new TypeError('Failed to fetch');
};
const EDIT: SalesOrderEdit = {
  warehouses: { kind: 'ok', warehouses: [{ id: MAIN_ID, code: 'MAIN', name: 'Main warehouse' }, { id: NORTH_ID, code: 'NTH', name: 'North' }] },
  addresses: { kind: 'ok', addresses: [{ id: '9d1e2f30-0000-4000-8000-00000000d001', kind: 'shipping', line: '1 High Street', city: 'Leeds', postal_code: 'LS1 1AA', country_code: 'GB' }] },
};

const ORDER_URL = `/bff/api/sales-orders/${ORDER}`;
const RESTORE_URL = `${ORDER_URL}/restoration`;
const NOT_ARCHIVED = 'sales_order.is_not_archived';
const WAREHOUSE_RULE = 'sales_order.warehouse_is_live';
const CUSTOMER_RULE = 'sales_order.customer_is_live';
const COLLISIONS = ['sales_order.retry_key_is_held_by_a_live_order', 'sales_order.line_retry_key_is_held_by_another_order', 'sales_order.line_number_is_taken_on_this_order'];
const CONTENTION = 'Some of the same records were being changed at the same moment. Nothing was saved; try again.';
/** BK-62: `RestoreSalesOrder` refused because an item on the order is deleted. Its served sentence names the SKUs, so it is shown as sent. */
const ITEM_RULE = 'sales_order.item_is_live';
const ITEM_ARCHIVED = "Items SKU-A and SKU-B on this order are archived, so the order can't be restored. Those items have to be restored first.";
/** The other rules' served sentences (developer words): never shown (D-5). */
const DECOY = 'DECOY served sentence that must never be shown';
const DECOY_DETAIL = 'DECOY detail that must never be shown';

// UX F-3 keys 64–67, byte for byte (the copy test pins the members by reference).
const AFTER_NULL = 'SO-000123 was restored as a draft, with the lines it had when it was deleted. Lines deleted on their own before then stay deleted.';
const AFTER_SOME = 'SO-000123 was restored as a draft, with the lines it had when it was deleted. Lines deleted on their own before then stay deleted: they can be restored from Deleted lines.';
const AFTER_NONE = 'SO-000123 was restored as a draft, with the lines it had when it was deleted.';
const ALREADY = 'SO-000123 was already restored.';
const INTERRUPTED = "We can't tell whether SO-000123 was restored. Press Restore order to try again.";
const WAREHOUSE_DELETED = "SO-000123 can't be restored while its warehouse, Main warehouse, is deleted: Main warehouse has to be restored first.";
const CUSTOMER_DELETED = "SO-000123 can't be restored while its customer, NW — Northwind, is deleted: that customer has to be restored first.";
const CLASHES = "SO-000123 can't be restored, because an order or line created since it was deleted clashes with it. Nothing was changed.";
const FORBIDDEN = 'This needs the Delete and restore draft sales orders permission, which you no longer have. Your workspace administrator can grant it.';

const props = (over: Partial<SalesOrderPageProps> = {}): SalesOrderPageProps => ({ order: DELETED, lines: null, fulfilAccess: null, viewerId: VIEWER, canOpenCustomer: false, canOpenWarehouse: false, canReadLines: true, canAddLine: true, canEditLine: true, canDeleteLine: true, canRestoreLine: true, canConfirm: true, canRestore: true, ...over });
const show = (over: Partial<SalesOrderPageProps> = {}) => renderWired(<SalesOrderPage {...props(over)} />);
/** A seat that reads no lines (so a restore's re-read is the order alone). */
const LINELESS: Partial<SalesOrderPageProps> = { canReadLines: false, canRestoreLine: false };

const region = () => screen.getByRole('heading', { level: 1 }).closest('section')!.querySelector<HTMLElement>(':scope > [role="status"]')!;
const h1 = () => screen.getByRole('heading', { level: 1 });
const restoreButton = () => screen.getByRole('button', { name: RESTORE_SALES_ORDER.action });
const noRestoreButton = () => screen.queryByRole('button', { name: RESTORE_SALES_ORDER.action });
const banner = () => screen.queryByText(/This draft was deleted on/);
const editorSave = () => screen.queryByRole('button', { name: SALES_ORDER_PAGE.save });
const reread45 = () => screen.queryByText(SALES_ORDER_PAGE.rereadFailed);
const requests = (calls: Recorded[]) => calls.map((c) => `${c.method} ${pathOf(c)}${new URL(c.url, 'http://localhost').search}`);
/** The refusal notice under the banner: its heading has focus and holds `body`. */
async function notRestored(body: string, heading: string = NOT_RESTORED) {
  await waitFor(() => expect(screen.getByText(heading)).toHaveFocus());
  expect(document.body.textContent).toContain(body);
}
async function restoreIt(u: ReturnType<typeof userEvent.setup>) {
  await u.click(restoreButton());
}

describe('S-6a — Restore order: where it shows (T-A3)', () => {
  it('T-A3 — Restore order only in a deleted draft’s banner with canRestore; without it the banner shows with no button; never on a live order (mut: render it on canRestore over a live order → red)', () => {
    const { unmount } = show();
    expect(banner()).toHaveTextContent('This draft was deleted on');
    expect(restoreButton()).toBeInTheDocument();
    unmount();
    const second = show({ canRestore: false });
    expect(banner()).toBeInTheDocument();
    expect(noRestoreButton()).toBeNull();
    second.unmount();
    for (const status of ['draft', 'confirmed', 'partially_fulfilled', 'fulfilled', 'cancelled']) {
      const live = show({ order: order({ status, ordered_at: status === 'draft' ? null : '2026-03-05T09:00:00Z' }), lines: { kind: 'ok', lines: [LINE1], orderVersion: 1 } });
      expect(noRestoreButton(), status).toBeNull();
      expect(banner(), status).toBeNull();
      live.unmount();
    }
  });
});

describe('S-6a — Restore order: a 200 (T-A4…T-A11, T-A18, T-A39, T-A41)', () => {
  it('T-A4 — POST …/restoration with no body and no Idempotency-Key (M8b form: idempotencyKeyRequired flipped → red)', async () => {
    const calls = stubFetch([json(200, LIVE), json(200, LIVE)]);
    show(LINELESS);
    await restoreIt(userEvent.setup());
    await waitFor(() => expect(region()).toHaveTextContent(AFTER_NULL));
    expect(calls[0]!.method).toBe('POST');
    expect(pathOf(calls[0]!)).toBe(RESTORE_URL);
    expect(calls[0]!.body ?? null).toBeNull();
    expect(calls[0]!.headers.get('Idempotency-Key')).toBeNull();
  });

  it('T-A5 — 200: the committed re-read with its lines and Deleted lines; h1 focused; after(n, 1); Confirm order and line actions back; no router refresh (mut: router.refresh() in onRestored → red)', async () => {
    const calls = stubFetch([json(200, LIVE), ...liveSet(), WAREHOUSES(), ADDRESSES()]);
    show({ canEdit: true });
    const first = h1();
    expect(screen.queryByRole('button', { name: CONFIRM_SALES_ORDER.action })).toBeNull();
    await restoreIt(userEvent.setup());
    await waitFor(() => expect(region()).toHaveTextContent(AFTER_SOME));
    expect(h1()).toBe(first);
    await waitFor(() => expect(first).toHaveFocus());
    expect(banner()).toBeNull();
    expect(noRestoreButton()).toBeNull();
    expect(screen.getByRole('button', { name: CONFIRM_SALES_ORDER.action })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: EDIT_SALES_LINE.quantityName(1) })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: SALES_ORDER_LINES.deletedLines })).toBeInTheDocument();
    expect(screen.getByText(SALES_ORDER_PAGE.draftNote)).toBeInTheDocument();
    await waitFor(() => expect(editorSave()).toBeInTheDocument());
    expect(requests(calls)).toEqual([
      `POST ${RESTORE_URL}`,
      `GET ${ORDER_URL}`,
      `GET ${ORDER_URL}/lines`,
      `GET ${ORDER_URL}/lines?archived=true`,
      'GET /bff/api/warehouses',
      `GET /bff/api/customers/${NW_ID}/addresses`,
    ]);
    expect(nav.refresh).not.toHaveBeenCalled();
  });

  it('T-A6 (H-1) — after is spoken and the h1 focused before ListWarehouses is answered; then the editor shows after ListWarehouses → ListCustomerAddresses, read for the restored customer (mut: await the reads in the wrapper → red)', async () => {
    const warehouses = held();
    const calls = stubFetch([json(200, LIVE_ACME), json(200, LIVE_ACME), warehouses.reply, ADDRESSES()]);
    show({ ...LINELESS, canEdit: true });
    await restoreIt(userEvent.setup());
    await waitFor(() => expect(region()).toHaveTextContent(AFTER_NULL));
    await waitFor(() => expect(h1()).toHaveFocus());
    await waitFor(() => expect(requests(calls)).toContain('GET /bff/api/warehouses'));
    expect(requests(calls).some((r) => r.includes('/addresses'))).toBe(false);
    expect(editorSave()).toBeNull();
    warehouses.release(WAREHOUSES());
    await waitFor(() => expect(editorSave()).toBeInTheDocument());
    expect(requests(calls)).toEqual([`POST ${RESTORE_URL}`, `GET ${ORDER_URL}`, 'GET /bff/api/warehouses', `GET /bff/api/customers/${ACME_ID}/addresses`]);
  });

  it('T-A7 (D-2) — a page loaded deleted (edit null) shows the editor after Restore order (mut: read the edit prop instead of editLoads → red)', async () => {
    stubFetch([json(200, LIVE), json(200, LIVE), WAREHOUSES(), ADDRESSES()]);
    show({ ...LINELESS, canEdit: true, edit: null });
    expect(editorSave()).toBeNull();
    await restoreIt(userEvent.setup());
    await waitFor(() => expect(editorSave()).toBeInTheDocument());
    expect(screen.getByRole('combobox', { name: 'Warehouse' })).toBeInTheDocument();
  });

  it('T-A8 — a re-render with props {canEdit, edit: null} after a restore keeps the editor (mut: seed editLoads from props on every render → red)', async () => {
    stubFetch([json(200, LIVE), json(200, LIVE), WAREHOUSES(), ADDRESSES()]);
    const p = props({ ...LINELESS, canEdit: true, edit: null });
    const { rerender } = show(p);
    await restoreIt(userEvent.setup());
    await waitFor(() => expect(editorSave()).toBeInTheDocument());
    rerender(
      <TooltipProvider>
        <BffProvider session={{ sid: SID, tz: TZ }} reload={() => {}}>
          <SalesOrderPage {...p} canEdit edit={null} />
        </BffProvider>
      </TooltipProvider>,
    );
    expect(editorSave()).toBeInTheDocument();
  });

  it('T-A9 — editor read failures (403, 5xx) become each field’s own load state; no throw, no ST-4b; a 401 ends the session with nothing shown (mut: throw on a failed read → red)', async () => {
    stubFetch([json(200, LIVE), json(200, LIVE), problem(403, 'permission-denied'), json(500, {})]);
    const { unmount } = show({ ...LINELESS, canEdit: true });
    await restoreIt(userEvent.setup());
    await waitFor(() => expect(editorSave()).toBeInTheDocument());
    expect(screen.getByText(NEW_SALES_ORDER.addressesLoadFailed)).toBeInTheDocument();
    expect(document.body.textContent).toContain('which you no longer have');
    expect(h1()).toHaveTextContent('SO-000123');
    expect(screen.queryByText(PAGE_STATES.notFoundInline)).toBeNull();
    unmount();
    vi.unstubAllGlobals();
    const calls = stubFetch([json(200, LIVE), json(200, LIVE), new Response(JSON.stringify({ type: 'urn:erp:bff:session-ended', title: 'x', status: 401 }), { status: 401, headers: { 'content-type': 'application/problem+json' } })]);
    show({ ...LINELESS, canEdit: true });
    await restoreIt(userEvent.setup());
    await waitFor(() => expect(region()).toHaveTextContent(AFTER_NULL));
    await waitFor(() => expect(requests(calls)).toContain('GET /bff/api/warehouses'));
    await new Promise((r) => setTimeout(r, 50));
    // After the 401 every later call resolves session-ended and sends nothing: no addresses request, no failure shown.
    expect(requests(calls).some((r) => r.includes('/addresses'))).toBe(false);
    expect(screen.queryByText(NEW_SALES_ORDER.warehousesLoadFailed)).toBeNull();
    expect(screen.queryByText(NEW_SALES_ORDER.addressesLoadFailed)).toBeNull();
  });

  it('T-A10 (M-1, M-F1) — 200 with a failed order re-read: the 200 body is committed, after spoken, the h1 focused; key 45 shown with Retry and not focused (mut: plain failed in the Restore wiring → red)', async () => {
    stubFetch([json(200, LIVE), json(500, {})]);
    show(LINELESS);
    await restoreIt(userEvent.setup());
    await waitFor(() => expect(region()).toHaveTextContent(AFTER_NULL));
    expect(banner()).toBeNull();
    expect(reread45()).toBeInTheDocument();
    expect(screen.getByText(WENT_WRONG)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    await waitFor(() => expect(h1()).toHaveFocus());
    await new Promise((r) => setTimeout(r, 50));
    expect(h1()).toHaveFocus();
    expect(screen.getByText(WENT_WRONG)).not.toHaveFocus();
  });

  it('T-A11 — 200, both reads failed: the lines section’s own failure with Retry, never an old figure (mut: keep the committed lines → red)', async () => {
    stubFetch([json(200, LIVE), json(500, {}), json(500, {})]);
    show();
    await restoreIt(userEvent.setup());
    await waitFor(() => expect(region()).toHaveTextContent(AFTER_NULL));
    expect(screen.getByText(SALES_ORDER_LINES.loadFailed)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Retry' }).length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByRole('textbox', { name: EDIT_SALES_LINE.quantityName(1) })).toBeNull();
  });

  it('T-A18 — a seat without ListSalesOrderLines sends no lines request on a 200, a refusal’s re-read, or the fallback (mut: drop the readLines check → red)', async () => {
    const u = userEvent.setup();
    for (const replies of [[json(200, LIVE), json(200, LIVE)], [refused(WAREHOUSE_RULE, DECOY), json(200, LIVE)], [json(200, LIVE), json(500, {})]]) {
      const calls = stubFetch(replies);
      const { unmount } = show(LINELESS);
      await u.click(restoreButton());
      await waitFor(() => expect(banner()).toBeNull());
      await new Promise((r) => setTimeout(r, 30));
      expect(requests(calls)).toEqual([`POST ${RESTORE_URL}`, `GET ${ORDER_URL}`]);
      unmount();
      vi.unstubAllGlobals();
    }
  });

  it('T-A39 — a 200 for a seat without ORDER_EDIT_GATES sends no ListWarehouses and no ListCustomerAddresses (mut: drop onRestored’s canEdit check → red)', async () => {
    const calls = stubFetch([json(200, LIVE), json(200, LIVE)]);
    show(LINELESS);
    await restoreIt(userEvent.setup());
    await waitFor(() => expect(region()).toHaveTextContent(AFTER_NULL));
    await new Promise((r) => setTimeout(r, 50));
    expect(requests(calls)).toEqual([`POST ${RESTORE_URL}`, `GET ${ORDER_URL}`]);
    expect(editorSave()).toBeNull();
  });

  it('T-A41 — after with deletedLines null (no Restore line, or a failed read), 0 and 2: the three UX forms (mut: the >0 form at 0 / 0 for null → red)', async () => {
    const u = userEvent.setup();
    const cases: [Partial<SalesOrderPageProps>, Reply[], string][] = [
      [{ canRestoreLine: false }, [json(200, LIVE), json(200, LIVE), linesReply([LINE1])], AFTER_NULL],
      [{}, [json(200, LIVE), json(200, LIVE), linesReply([LINE1]), json(500, {})], AFTER_NULL],
      [{}, [json(200, LIVE), ...liveSet(LIVE, [])], AFTER_NONE],
      [{}, [json(200, LIVE), ...liveSet(LIVE, [DEL1, DEL2])], AFTER_SOME],
    ];
    for (const [over, replies, after] of cases) {
      stubFetch(replies);
      const { unmount } = show(over);
      await u.click(restoreButton());
      await waitFor(() => expect(region()).toHaveTextContent(after));
      expect(region().textContent).toBe(after);
      unmount();
      vi.unstubAllGlobals();
    }
  });
});

describe('S-6a — Restore order: refusals (T-A12…T-A17, T-A42)', () => {
  it('T-A12 — 409 warehouse_is_live → warehouseDeleted(n, warehouse) under Not restored; the served sentence and a decoy detail never appear (mut: render the served detail → red)', async () => {
    stubFetch([problem(409, 'business-rule-violated', { rule: WAREHOUSE_RULE, message: DECOY, detail: DECOY_DETAIL }), json(200, DELETED)]);
    show();
    await restoreIt(userEvent.setup());
    await notRestored(WAREHOUSE_DELETED);
    expect(document.body.textContent).not.toContain(DECOY);
    expect(document.body.textContent).not.toContain(DECOY_DETAIL);
    expect(restoreButton()).toBeInTheDocument();
    expect(banner()).toBeInTheDocument();
  });

  it('T-A13 — 409 customer_is_live → RESTORE_SALES_ORDER.customerDeleted, not Confirm’s sentence (mut: Confirm’s sentence by code → red)', async () => {
    stubFetch([refused(CUSTOMER_RULE, DECOY), json(200, DELETED)]);
    show();
    await restoreIt(userEvent.setup());
    await notRestored(CUSTOMER_DELETED);
    expect(document.body.textContent).not.toContain(CONFIRM_SALES_ORDER.customerDeleted('SO-000123'));
    expect(document.body.textContent).not.toContain(DECOY);
  });

  it('T-A14 — 409 is_not_archived, re-read live, no flag → the page live and alreadyRestored; (X-2) re-read failed → REFUSED_WITHOUT_MESSAGE, key 45 shown, banner and button stay, Not restored has focus and key 45 does not (mut: already-live on a failed re-read; plain failed → red)', async () => {
    stubFetch([refused(NOT_ARCHIVED, DECOY), json(200, LIVE)]);
    const { unmount } = show(LINELESS);
    await restoreIt(userEvent.setup());
    await waitFor(() => expect(region()).toHaveTextContent(ALREADY));
    expect(region().textContent).toBe(ALREADY);
    expect(banner()).toBeNull();
    await waitFor(() => expect(h1()).toHaveFocus());
    unmount();
    vi.unstubAllGlobals();
    stubFetch([refused(NOT_ARCHIVED, DECOY), json(500, {})]);
    show(LINELESS);
    await restoreIt(userEvent.setup());
    await notRestored(REFUSED_WITHOUT_MESSAGE);
    expect(reread45()).toBeInTheDocument();
    expect(banner()).toBeInTheDocument();
    expect(restoreButton()).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByText(NOT_RESTORED)).toHaveFocus();
    expect(screen.getByText(WENT_WRONG)).not.toHaveFocus();
    expect(region().textContent).not.toContain(ALREADY);
  });

  it('T-A15 — repeat press: a lost answer (interrupted, button kept) then 409 is_not_archived + live → after; (L-5) a later-stamped commit (key 45 Retry) clears the flag, so the next such 409 → alreadyRestored (mut: drop the flag / never clear it in commit → red)', async () => {
    const u = userEvent.setup();
    stubFetch([lost, refused(NOT_ARCHIVED, DECOY), json(200, LIVE)]);
    const { unmount } = show(LINELESS);
    await u.click(restoreButton());
    await notRestored(INTERRUPTED, COULD_NOT_REACH);
    expect(restoreButton()).toBeInTheDocument();
    await u.click(restoreButton());
    await waitFor(() => expect(region()).toHaveTextContent(AFTER_NULL));
    expect(region().textContent).toBe(AFTER_NULL);
    unmount();
    vi.unstubAllGlobals();
    // L-5: a refusal whose re-read failed shows key 45; a lost press sets the flag; key 45's Retry commits a later reading
    // (still deleted), which clears it; the next 409 is_not_archived with a live re-read is alreadyRestored.
    stubFetch([refused(WAREHOUSE_RULE, DECOY), json(500, {}), lost, json(200, DELETED), refused(NOT_ARCHIVED, DECOY), json(200, LIVE)]);
    show(LINELESS);
    await u.click(restoreButton());
    await notRestored(WAREHOUSE_DELETED);
    expect(reread45()).toBeInTheDocument();
    await u.click(restoreButton());
    await notRestored(INTERRUPTED, COULD_NOT_REACH);
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(reread45()).toBeNull());
    expect(banner()).toBeInTheDocument();
    await u.click(restoreButton());
    await waitFor(() => expect(region()).toHaveTextContent(ALREADY));
    expect(region().textContent).toBe(ALREADY);
  });

  it('a 403 in between says nothing about the lost press (FE-R58): the next one still says it was restored, not "already restored"', async () => {
    stubFetch([lost, problem(403, 'permission-denied'), refused(NOT_ARCHIVED, DECOY), json(200, LIVE)]);
    const u = userEvent.setup();
    show(LINELESS);
    await restoreIt(u);
    await notRestored(INTERRUPTED, COULD_NOT_REACH);
    await restoreIt(u);
    await notRestored(FORBIDDEN, CANT_TELL);
    await restoreIt(u);
    await waitFor(() => expect(region().textContent).toBe(AFTER_NULL));
  });

  it('a 404 after a lost answer: "can’t tell", never "Not restored" (FE-R89)', async () => {
    stubFetch([lost, problem(404, 'not-found')]);
    const u = userEvent.setup();
    show(LINELESS);
    await restoreIt(u);
    await notRestored(INTERRUPTED, COULD_NOT_REACH);
    await restoreIt(u);
    await notRestored(PAGE_STATES.notFoundInline, CANT_TELL);
    expect(screen.queryByText('Not restored')).toBeNull();
  });

  it.each([
    ['not archived, and no connection', () => refused(NOT_ARCHIVED, DECOY), lost, COULD_NOT_REACH],
    ['not archived, and a server error', () => refused(NOT_ARCHIVED, DECOY), () => json(500, {}), WENT_WRONG],
    ['busy, and a server error', () => refused('transaction.contention', CONTENTION), () => json(500, {}), WENT_WRONG],
    ['no reason named, and a server error', () => refused('', ''), () => json(500, {}), WENT_WRONG],
  ] as [string, () => Response, Reply, string][])('after a lost answer, %s when the order is read: "can’t tell" (FE-R91), never "Not restored"; the next press says it was restored', async (_, answer, reading, heading) => {
    // The first press fails under the other heading, so the second one's can be told apart.
    stubFetch([heading === COULD_NOT_REACH ? problem(503, 'x') : lost, answer(), reading, refused(NOT_ARCHIVED, DECOY), json(200, LIVE)]);
    const u = userEvent.setup();
    show(LINELESS);
    await restoreIt(u);
    await notRestored(INTERRUPTED, heading === COULD_NOT_REACH ? WENT_WRONG : COULD_NOT_REACH);
    await restoreIt(u);
    await waitFor(() => expect(reread45()).toBeInTheDocument());
    // The notice and the page's reading error have the same heading.
    await waitFor(() => expect(screen.getAllByText(heading)).toHaveLength(2));
    expect(document.body.textContent).toContain(INTERRUPTED);
    expect(document.body.textContent).not.toMatch(/Not restored|Nothing was saved/);
    expect(document.body.textContent).not.toContain(REFUSED_WITHOUT_MESSAGE);
    await restoreIt(u);
    await waitFor(() => expect(region().textContent).toBe(AFTER_NULL));
  });

  it('after a lost answer, refused for its warehouse and the order can’t be read: the server saw it deleted, so its own reason is given', async () => {
    stubFetch([lost, refused(WAREHOUSE_RULE, DECOY), json(500, {})]);
    const u = userEvent.setup();
    show(LINELESS);
    await restoreIt(u);
    await notRestored(INTERRUPTED, COULD_NOT_REACH);
    await restoreIt(u);
    await notRestored(WAREHOUSE_DELETED);
    expect(document.body.textContent).not.toContain(INTERRUPTED);
  });

  it('T-A16 — each of the three collision codes → clashes(n); the served sentence absent (mut: drop one code from the map → red)', async () => {
    const u = userEvent.setup();
    for (const rule of COLLISIONS) {
      stubFetch([refused(rule, DECOY), json(200, DELETED)]);
      const { unmount } = show();
      await u.click(restoreButton());
      await notRestored(CLASHES);
      expect(document.body.textContent, rule).not.toContain(DECOY);
      expect(document.body.textContent, rule).not.toContain(REFUSED_WITHOUT_MESSAGE);
      unmount();
      vi.unstubAllGlobals();
    }
  });

  it('T-A17 — contention → its served sentence (empty → REFUSED_WITHOUT_MESSAGE); 403 → the permission label; 404 → the default; (X-3) 409 warehouse_is_live whose re-read is live → alreadyRestored, with no flag and with the flag set (mut: contention as ""; the refusal over a live re-read; the flag for every rule → red)', async () => {
    const u = userEvent.setup();
    const refusals: [Reply, string][] = [
      [refused('transaction.contention', CONTENTION), CONTENTION],
      [refused('transaction.contention', ''), REFUSED_WITHOUT_MESSAGE],
    ];
    for (const [reply, body] of refusals) {
      stubFetch([reply, json(200, DELETED)]);
      const { unmount } = show();
      await u.click(restoreButton());
      await notRestored(body);
      unmount();
      vi.unstubAllGlobals();
    }
    for (const [reply, body] of [[problem(403, 'permission-denied'), FORBIDDEN], [problem(404, 'not-found'), PAGE_STATES.notFoundInline]] as const) {
      const calls = stubFetch([reply]);
      const { unmount } = show();
      await u.click(restoreButton());
      await notRestored(body);
      expect(calls).toHaveLength(1);
      unmount();
      vi.unstubAllGlobals();
    }
    // D-1 (commit RED L-2): contention whose re-read failed keeps its served sentence under Not restored, with key 45 shown and
    // the banner and button kept (mut: drop the message on a failed re-read → red).
    stubFetch([refused('transaction.contention', CONTENTION), json(500, {})]);
    let c = show();
    await u.click(restoreButton());
    await notRestored(CONTENTION);
    expect(reread45()).toBeInTheDocument();
    expect(banner()).toBeInTheDocument();
    expect(restoreButton()).toBeInTheDocument();
    c.unmount();
    vi.unstubAllGlobals();
    // Contention whose re-read is live → alreadyRestored, as any other non-is_not_archived rule (X-3; mut: return the refusal
    // over a live re-read for contention → red).
    stubFetch([refused('transaction.contention', CONTENTION), json(200, LIVE)]);
    c = show(LINELESS);
    await u.click(restoreButton());
    await waitFor(() => expect(region()).toHaveTextContent(ALREADY));
    expect(region().textContent).toBe(ALREADY);
    c.unmount();
    vi.unstubAllGlobals();
    // X-3, no flag.
    stubFetch([refused(WAREHOUSE_RULE, DECOY), json(200, LIVE)]);
    let r = show(LINELESS);
    await u.click(restoreButton());
    await waitFor(() => expect(region()).toHaveTextContent(ALREADY));
    expect(region().textContent).toBe(ALREADY);
    r.unmount();
    vi.unstubAllGlobals();
    // X-3, the flag set by a lost answer first (final check L-F1): still alreadyRestored, never after.
    stubFetch([lost, refused(WAREHOUSE_RULE, DECOY), json(200, LIVE)]);
    r = show(LINELESS);
    await u.click(restoreButton());
    await notRestored(INTERRUPTED, COULD_NOT_REACH);
    await u.click(restoreButton());
    await waitFor(() => expect(region()).toHaveTextContent(ALREADY));
    expect(region().textContent).toBe(ALREADY);
  });

  it('BK-62 — 409 item_is_live → its served sentence under Not restored, also when the re-read failed; a decoy detail absent; empty → REFUSED_WITHOUT_MESSAGE; re-read live → alreadyRestored (mut: drop `itemArchived` from the `salesOrderRestore` message → red)', async () => {
    const u = userEvent.setup();
    for (const reread of [json(200, DELETED), json(500, {})]) {
      stubFetch([problem(409, 'business-rule-violated', { rule: ITEM_RULE, message: ITEM_ARCHIVED, detail: DECOY_DETAIL }), reread]);
      const { unmount } = show();
      await u.click(restoreButton());
      await notRestored(ITEM_ARCHIVED);
      expect(document.body.textContent).not.toContain(REFUSED_WITHOUT_MESSAGE);
      expect(document.body.textContent).not.toContain(DECOY_DETAIL);
      expect(banner()).toBeInTheDocument();
      expect(restoreButton()).toBeInTheDocument();
      unmount();
      vi.unstubAllGlobals();
    }
    stubFetch([refused(ITEM_RULE, ''), json(200, DELETED)]);
    const { unmount } = show();
    await u.click(restoreButton());
    await notRestored(REFUSED_WITHOUT_MESSAGE);
    unmount();
    vi.unstubAllGlobals();
    stubFetch([refused(ITEM_RULE, ITEM_ARCHIVED), json(200, LIVE)]);
    show(LINELESS);
    await u.click(restoreButton());
    await waitFor(() => expect(region()).toHaveTextContent(ALREADY));
    expect(region().textContent).toBe(ALREADY);
  });

  it('T-A42 — a 422 with violations and a decoy detail → REFUSED_WITHOUT_MESSAGE, no re-read; the detail absent (mut: render detail → red)', async () => {
    const calls = stubFetch([problem(422, 'validation-failed', { detail: DECOY_DETAIL, errors: [{ pointer: '/x', code: 'y', message: 'served 422 words' }] })]);
    show();
    await restoreIt(userEvent.setup());
    await notRestored(REFUSED_WITHOUT_MESSAGE);
    expect(document.body.textContent).not.toContain(DECOY_DETAIL);
    expect(document.body.textContent).not.toContain('served 422 words');
    expect(calls).toHaveLength(1);
  });
});

describe('S-6a — two tabs (T-A19)', () => {
  it('T-A19 — a refused Save shows deletedElsewhere and the banner with Restore order; the restore clears the stale banner, so it never comes back when the editor later leaves (mut: keep staleRefusal after a restore commit → red)', async () => {
    const deleted = order({ archived_at: '2026-03-05T09:00:00Z' });
    const confirmed = order({ status: 'confirmed', ordered_at: '2026-03-06T09:00:00Z' });
    stubFetch([refused('transaction.contention', CONTENTION), json(200, deleted), json(200, LIVE), json(200, LIVE), WAREHOUSES(), ADDRESSES(), json(200, confirmed), json(200, confirmed)]);
    show({ ...LINELESS, order: LIVE, canEdit: true, edit: EDIT });
    const u = userEvent.setup();
    await u.selectOptions(screen.getByRole('combobox', { name: 'Warehouse' }), NORTH_ID);
    await u.click(editorSave()!);
    expect(await screen.findByText(SALES_ORDER_PAGE.deletedElsewhere('SO-000123'))).toBeInTheDocument();
    expect(banner()).toBeInTheDocument();
    await u.click(restoreButton());
    await waitFor(() => expect(region()).toHaveTextContent(AFTER_NULL));
    expect(screen.queryByText(SALES_ORDER_PAGE.deletedElsewhere('SO-000123'))).toBeNull();
    await waitFor(() => expect(editorSave()).toBeInTheDocument());
    expect(within(screen.getByRole('combobox', { name: 'Warehouse' })).getAllByRole('option').length).toBeGreaterThanOrEqual(1);
    // The editor hides a stale refusal while it shows; confirming removes the editor, and a refusal the restore did not
    // clear would come back here, describing a deletion that is no longer true.
    await u.click(screen.getByRole('button', { name: CONFIRM_SALES_ORDER.action }));
    await u.click(within(screen.getByRole('dialog')).getByRole('button', { name: CONFIRM_SALES_ORDER.confirm }));
    await waitFor(() => expect(editorSave()).toBeNull());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByText(SALES_ORDER_PAGE.deletedElsewhere('SO-000123'))).toBeNull();
  });

  it('T-A43 (commit RED M-1) — a page loaded live for NW, deleted elsewhere as ACME: after Restore order the editor waits for the reads and Ship to offers ACME’s addresses, never the first render’s (mut: drop `setEditLoads(null)` in the Restore wrapper → red)', async () => {
    const deletedAcme = order({ customer: { id: ACME_ID, code: 'AC', name: 'Acme' }, archived_at: '2026-03-05T09:00:00Z' });
    const addresses = held();
    const ACME_ADDRESSES = () => json(200, { items: [{ id: '9d1e2f30-0000-4000-8000-00000000d009', kind: 'shipping', line: '9 Market Street', city: 'York', postal_code: 'YO1 1AA', country_code: 'GB' }], next_cursor: null, previous_cursor: null });
    const calls = stubFetch([refused('transaction.contention', CONTENTION), json(200, deletedAcme), json(200, LIVE_ACME), json(200, LIVE_ACME), WAREHOUSES(), addresses.reply]);
    show({ ...LINELESS, order: LIVE, canEdit: true, edit: EDIT });
    const u = userEvent.setup();
    await u.selectOptions(screen.getByRole('combobox', { name: 'Warehouse' }), NORTH_ID);
    await u.click(editorSave()!);
    expect(await screen.findByText(SALES_ORDER_PAGE.deletedElsewhere('SO-000123'))).toBeInTheDocument();
    await u.click(restoreButton());
    await waitFor(() => expect(region()).toHaveTextContent(AFTER_NULL));
    await waitFor(() => expect(requests(calls)).toContain(`GET /bff/api/customers/${ACME_ID}/addresses`));
    // The editor shows only after the address read: never with the first render's loads.
    expect(editorSave()).toBeNull();
    addresses.release(ACME_ADDRESSES());
    await waitFor(() => expect(editorSave()).toBeInTheDocument());
    const options = within(screen.getByRole('combobox', { name: 'Ship to' }))
      .getAllByRole('option')
      .map((o) => o.textContent ?? '');
    expect(options).toContain(NEW_SALES_ORDER.shipToOption('9 Market Street', 'York', 'YO1 1AA', 'GB'));
    expect(options).not.toContain(NEW_SALES_ORDER.shipToOption('1 High Street', 'Leeds', 'LS1 1AA', 'GB'));
    expect(requests(calls).at(-1)).toBe(`GET /bff/api/customers/${ACME_ID}/addresses`);
  });
});
