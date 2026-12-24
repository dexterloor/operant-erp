import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: nav.replace, refresh: nav.refresh, push: nav.push }), usePathname: () => '/sales-orders/x', useSearchParams: () => new URLSearchParams() }));
import { SalesOrderPage, type SalesOrderPageProps } from '@/app/(app)/sales-orders/[id]/SalesOrderPage';
import { CANCEL_SALES_ORDER, CONFIRM_SALES_ORDER, SHIPMENTS_FOR_ORDER } from '@/copy/sales';
import type { Fulfilment, SalesOrder } from '@/lib/api/sales';
import { formatDateTime } from '@/lib/format/dates';
import { toShipmentRow, type ShipmentsLoad } from '@/lib/sales/shipments';
import { expectNoFileControl, json, page, problem, renderWired, stubFetch, textsOf, TZ, VIEWER_ID, type Recorded } from './harness';

// Shipments F-1b, the sales order page's Shipments section (f1-fe-lead-design.md D-6, D-7, Revision 1 — FINAL R-7 tests 41–44
// and 42′; f1-ux-copy.md Revision 1 — FINAL key 71; b4-architecture.md Revision 15 R15-1; the purchasing Receipts section's
// twin, `purchase-order-receipts.test.tsx`). One fixed filter, `sales_order_id`, on every request of that list, never in the
// address (R10-4); no Archived view (R10-3); absent and not fetched without a server load (A-20); hidden on a draft and a
// deleted draft; the empty sentence follows the page's current status; one region named by its heading (through the core's
// `header`, repeated in `denied`); the caption *Most recently shipped first* through `notice`; Newer · Older (served newest
// shipped first). The page is the real `SalesOrderPage`; the section's reads go through the REAL `lib/sales/shipments.ts`
// and the browser transport. The server half (the read itself, test 40′) is in `test/sales/sales-order-page.test.tsx`.

afterEach(() => {
  vi.unstubAllGlobals();
  nav.replace.mockReset();
});

const ORDER_ID = '5a1b2c3d-0000-4000-8000-0000000000a1';
const order = (status: string, over: Partial<SalesOrder> = {}): SalesOrder => ({
  id: ORDER_ID,
  order_number: 'SO-000123',
  status,
  customer: { id: 'c1b2c3d4-0000-4000-8000-0000000000c1', code: 'NW-01', name: 'Northwind' },
  warehouse: { id: 'c1b2c3d4-0000-4000-8000-0000000000d1', name: 'Main warehouse' },
  currency_code: 'GBP',
  total_amount: '1234.5000',
  ordered_at: status === 'draft' ? null : '2026-03-04T11:00:00Z',
  created_by: null,
  ship_to_line: '1 High Street',
  ship_to_city: 'Leeds',
  ship_to_postal_code: 'LS1 1AA',
  ship_to_country_code: 'GB',
  archived_at: null,
  version: 1,
  ...over,
});
const line = (n: number) => ({
  id: `a1b2c3d4-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`,
  sales_order_line: { id: `b1b2c3d4-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`, line_number: n },
  inventory_item: { id: 'c1b2c3d4-0000-4000-8000-000000000001', sku: 'SKU-1', name: 'Widget' },
  quantity: '2.000000',
  storage_location: { id: 'c9b2c3d4-0000-4000-8000-000000000001', code: 'A-01' },
  unit_of_measure_code: 'EA',
});
const shipment = (n: number, over: Partial<Fulfilment> = {}): Fulfilment => ({
  id: `e1b2c3d4-0000-4000-8000-${String(n).padStart(12, '0')}`,
  fulfilment_number: `FUL-${String(n).padStart(6, '0')}`,
  shipped_at: '2026-03-05T09:30:00Z',
  sales_order: { id: ORDER_ID, order_number: 'SO-000123' },
  shipped_by: { id: 'f1b2c3d4-0000-4000-8000-000000000001', display_name: 'Wanda Warehouse' },
  lines: [line(1), line(2)],
  ...over,
});
const ok = (items: Fulfilment[], over: Partial<Extract<ShipmentsLoad, { kind: 'ok' }>> = {}): ShipmentsLoad => ({ kind: 'ok', items: items.map(toShipmentRow), nextCursor: null, previousCursor: null, tenantHasRows: items.length > 0, ...over });
const show = (over: Partial<SalesOrderPageProps> = {}) =>
  renderWired(<SalesOrderPage order={order('partially_fulfilled')} lines={null} fulfilAccess={null} viewerId={VIEWER_ID} canOpenCustomer={false} canOpenWarehouse={false} {...over} />);
const HEADING = 'Shipments for SO-000123';
const section = () => screen.getByRole('heading', { name: HEADING }).closest('section')!;
const noSection = () => expect(screen.queryByRole('heading', { name: /Shipments for/ })).toBeNull();

/** Every request the section sent: each carries the order's id as `sales_order_id`, and never `archived` (R10-3, R10-4). */
function sectionRequests(calls: readonly Recorded[]) {
  const reqs = calls.filter((c) => c.method === 'GET').map((c) => new URL(c.url, 'http://localhost'));
  expect(reqs.length).toBeGreaterThan(0);
  for (const u of reqs) {
    expect(u.pathname).toBe('/bff/api/fulfilments');
    expect(u.searchParams.get('sales_order_id'), `R10-4: every request of the section carries the fixed filter (${u.search})`).toBe(ORDER_ID);
    expect(u.searchParams.has('archived'), `R10-3: never archived (${u.search})`).toBe(false);
    expect([...u.searchParams.keys()].every((k) => ['sales_order_id', 'after', 'before'].includes(k)), `only the filter and one cursor (${u.search})`).toBe(true);
  }
  return reqs.map((u) => Object.fromEntries(u.searchParams));
}

describe('/sales-orders/[id] — the Shipments section (Shipments F-1b, UX key 71)', () => {
  it('S-2 (csv-export-sec.md): no control exports, downloads or prints', () => {
    show({ shipments: ok([shipment(1)]), canOpenShipment: true });
    expectNoFileControl();
  });

  // Test 42 / 42′. Plant: `withOrder: true` in the section → red (a Sales order column).
  it('42 — under "Shipments for {number}" after Lines: Shipment · Shipped · Shipped by · Lines from the shared columns; the shipment links to its page for a SHIPMENT_GATES holder', () => {
    show({ shipments: ok([shipment(2), shipment(1, { lines: [line(1)] })]), canOpenShipment: true });
    const s = section();
    expect(within(s).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Shipment', 'Shipped', 'Shipped by', 'Lines']);
    expect(within(s).getByRole('link', { name: 'FUL-000002' })).toHaveAttribute('href', '/fulfilments/e1b2c3d4-0000-4000-8000-000000000002');
    // No Sales order column, so no link to the page it is on.
    expect(within(s).queryByText('SO-000123')).toBeNull();
    const cells = (n: string) => within(within(s).getByText(n).closest('tr')!).getAllByRole('cell').map((c) => c.textContent);
    // Shipped: DT-1's date-and-time form in the viewer's zone; Lines: the row count, never a quantity.
    expect(cells('FUL-000002')).toEqual(['FUL-000002', formatDateTime(shipment(2).shipped_at, TZ), 'Wanda Warehouse', '2']);
    expect(cells('FUL-000001')[3]).toBe('1');
    expect(within(s).getByText(SHIPMENTS_FOR_ORDER.caption, { selector: 'p' })).toBeInTheDocument();
    // No search, no Archived, no view control (R10-3; the section is one order's shipments).
    expect(within(s).queryByRole('searchbox')).toBeNull();
    expect(within(s).queryByRole('button', { name: /archived/i })).toBeNull();
    expect(s.querySelector('[aria-pressed]')).toBeNull();
  });

  it('without SHIPMENT_GATES the shipment number is text, not a link', () => {
    show({ shipments: ok([shipment(1)]), canOpenShipment: false });
    expect(within(section()).queryAllByRole('link')).toEqual([]);
    expect(within(section()).getByText('FUL-000001')).toBeInTheDocument();
  });

  it('exactly one region is named "Shipments for SO-000123", and the heading (level 2) is inside it', () => {
    show({ shipments: ok([shipment(1)]), canOpenShipment: true });
    const regions = screen.getAllByRole('region', { name: HEADING });
    expect(regions).toHaveLength(1);
    expect(within(regions[0]!).getByRole('heading', { level: 2, name: HEADING })).toBeInTheDocument();
  });

  // Test 44 (first half): the empty sentence for each open or closed status the section shows on.
  it('44 — empty on a confirmed, partly or fully shipped order: "Nothing has been shipped on this order yet."; on a cancelled one: "Nothing was shipped on this order."', () => {
    for (const status of ['confirmed', 'partially_fulfilled', 'fulfilled']) {
      const { unmount } = show({ order: order(status), shipments: ok([], { tenantHasRows: true }), canOpenShipment: true });
      expect(within(section()).getByText(SHIPMENTS_FOR_ORDER.empty), status).toBeInTheDocument();
      expect(within(section()).queryByText(SHIPMENTS_FOR_ORDER.emptyCancelled), status).toBeNull();
      unmount();
    }
    show({ order: order('cancelled'), shipments: ok([], { tenantHasRows: true }), canOpenShipment: true });
    expect(within(section()).getByText('Nothing was shipped on this order.')).toBeInTheDocument();
    expect(within(section()).queryByText('Nothing has been shipped on this order yet.')).toBeNull();
  });

  it('a cancelled order that shipped goods shows its shipments', () => {
    show({ order: order('cancelled'), shipments: ok([shipment(1)]), canOpenShipment: true });
    expect(within(section()).getByText('FUL-000001')).toBeInTheDocument();
  });

  // Test 44 (second half). Plant: the section reads the first render's status (`initial.status`) → red after the Cancel.
  it('44 — a Cancel on the page switches the empty sentence to the cancelled form, with no server render', async () => {
    const cancelled = order('cancelled');
    stubFetch([json(200, cancelled), json(200, cancelled)]);
    const u = userEvent.setup();
    show({ order: order('confirmed'), shipments: ok([], { tenantHasRows: true }), canOpenShipment: true, canCancel: true });
    expect(within(section()).getByText('Nothing has been shipped on this order yet.')).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: CANCEL_SALES_ORDER.action }));
    await u.click(within(screen.getByRole('dialog')).getByRole('button', { name: CANCEL_SALES_ORDER.confirm }));
    await waitFor(() => expect(within(section()).getByText('Nothing was shipped on this order.')).toBeInTheDocument());
    expect(within(section()).queryByText('Nothing has been shipped on this order yet.')).toBeNull();
    expect(nav.refresh).not.toHaveBeenCalled();
  });

  // Test 44 (F1-R3 pinned). Plant: give the section an empty load when the server gave none → red.
  it('44 — F1-R3: a draft confirmed on this page shows no Shipments section until the page is next loaded', async () => {
    const confirmed = order('confirmed');
    stubFetch([json(200, confirmed), json(200, confirmed)]);
    const u = userEvent.setup();
    show({ order: order('draft'), shipments: null, canConfirm: true });
    noSection();
    await u.click(screen.getByRole('button', { name: CONFIRM_SALES_ORDER.action }));
    await u.click(within(screen.getByRole('dialog')).getByRole('button', { name: CONFIRM_SALES_ORDER.confirm }));
    await waitFor(() => expect(screen.getByText('Confirmed', { selector: 'span' })).toBeInTheDocument());
    noSection();
    expect(screen.queryByText(SHIPMENTS_FOR_ORDER.empty)).toBeNull();
  });

  // UX key 71: never on a draft or a deleted draft, whatever the page was given.
  it('a live draft and a deleted draft show no Shipments section', () => {
    const a = show({ order: order('draft'), shipments: ok([]), canOpenShipment: true });
    noSection();
    a.unmount();
    show({ order: order('draft', { archived_at: '2026-03-04T11:00:00Z' }), shipments: ok([]), canOpenShipment: true });
    noSection();
    // The read half is held on the server: sales-order-page.test.tsx test 40′.
  });

  // A-20: absent, not fetched, without a server load (no ListFulfilments code, or a draft at first render).
  it('A-20 — without shipments the section is absent and nothing is fetched', () => {
    const calls = stubFetch([]);
    show({ shipments: null });
    noSection();
    expect(calls).toEqual([]);
  });

  // Tests 41 and 43 (R10-4's fails-if: a request of that list lacks the filter). Served newest shipped first, so Newer ·
  // Older, and Older sends `after=<next_cursor>`. Plants: drop the filter on a page press → red (41); the register's
  // Previous · Next → red (43).
  it('41/43 — Older, Newer and a banner Retry each carry sales_order_id; Older sends after=<next_cursor>; Newer · Older, never Previous · Next; the address is never written', async () => {
    const calls = stubFetch([json(200, page([shipment(1)], { previous_cursor: 'p1' })), json(500, {}), json(200, page([shipment(3), shipment(2)], { next_cursor: 'n1' }))]);
    const u = userEvent.setup();
    show({ shipments: ok([shipment(3), shipment(2)], { nextCursor: 'n1' }), canOpenShipment: true });
    expect(within(section()).queryByRole('button', { name: 'Next' })).toBeNull();
    expect(within(section()).queryByRole('button', { name: 'Previous' })).toBeNull();
    await u.click(within(section()).getByRole('button', { name: 'Older' }));
    await waitFor(() => expect(within(section()).getByText('FUL-000001')).toBeInTheDocument());
    await u.click(within(section()).getByRole('button', { name: 'Newer' }));
    await waitFor(() => expect(within(section()).getByRole('button', { name: 'Retry' })).toBeInTheDocument());
    await u.click(within(section()).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(within(section()).getByText('FUL-000003')).toBeInTheDocument());
    expect(sectionRequests(calls)).toEqual([
      { sales_order_id: ORDER_ID, after: 'n1' },
      { sales_order_id: ORDER_ID, before: 'p1' },
      { sales_order_id: ORDER_ID, before: 'p1' },
    ]);
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it('a failed first read is the section’s own region error (the page still renders); its Retry reads with the filter and says "1 shipment shown."', async () => {
    const calls = stubFetch([json(200, page([shipment(1)]))]);
    const u = userEvent.setup();
    show({ shipments: { kind: 'server-error' }, canOpenShipment: true });
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
    expect(screen.getByText("This order's shipments couldn't be loaded.")).toBeInTheDocument();
    const said = textsOf(section().querySelector<HTMLElement>(':scope > [role="status"]')!);
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.getByText('FUL-000001')).toBeInTheDocument());
    await waitFor(() => expect(said.texts).toContain('1 shipment shown.'));
    said.stop();
    expect(sectionRequests(calls)).toEqual([{ sales_order_id: ORDER_ID }]);
  });

  it('the page sentence after a page press names the newest and oldest shipment shown', async () => {
    stubFetch([json(200, page([shipment(2), shipment(1)], { previous_cursor: 'p1' }))]);
    const u = userEvent.setup();
    show({ shipments: ok([shipment(3)], { nextCursor: 'n1' }), canOpenShipment: true });
    const said = textsOf(section().querySelector<HTMLElement>(':scope > [role="status"]')!);
    await u.click(within(section()).getByRole('button', { name: 'Older' }));
    await waitFor(() => expect(said.texts).toContain('2 shipments shown, newest shipped FUL-000002, oldest FUL-000001.'));
    said.stop();
  });

  it('a page press that comes back empty: "There are no more shipments for this order here." · "The page you asked for came back empty."', async () => {
    stubFetch([json(200, page([], { tenant_has_rows: true }))]);
    const u = userEvent.setup();
    show({ shipments: ok([shipment(3)], { nextCursor: 'n1' }), canOpenShipment: true });
    await u.click(within(section()).getByRole('button', { name: 'Older' }));
    await waitFor(() => expect(within(section()).getByText('There are no more shipments for this order here.', { selector: 'p' })).toBeInTheDocument());
    expect(within(section()).getByText('The page you asked for came back empty.')).toBeInTheDocument();
    expect(within(section()).getByRole('button', { name: 'Back to the first page' })).toBeInTheDocument();
  });

  it('a 403 in the section is the lost-permission sentence naming View shipments and pick lists, still under the section heading', async () => {
    stubFetch([problem(403, 'permission-denied')]);
    const u = userEvent.setup();
    show({ shipments: ok([shipment(2)], { nextCursor: 'n1' }), canOpenShipment: true });
    await u.click(screen.getByRole('button', { name: 'Older' }));
    await waitFor(() => expect(screen.getByText('View shipments and pick lists')).toBeInTheDocument());
    expect(screen.getByText('View shipments and pick lists').closest('p')!.textContent).toBe('This needs the View shipments and pick lists permission, which you no longer have. Your workspace administrator can grant it.');
    expect(screen.getByRole('heading', { level: 2, name: HEADING })).toBeInTheDocument();
  });

  /**
   * A smoke check: a shipment serves no money, so this cannot go red. No money reaches the section because no shipment
   * surface can reach `renderMoney` (`architecture.test.ts`, R15-3, which counts this section from F-1b).
   */
  it('no money is shown in the section', () => {
    show({ shipments: ok([shipment(1)]), canOpenShipment: true });
    expect(section().textContent).not.toMatch(/GBP|price|cost/i);
  });
});
