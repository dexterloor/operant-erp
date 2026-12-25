import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: nav.replace }), usePathname: () => '/fulfilments' }));
import { SEARCH_SETTLE_MS } from '@/app/(app)/ArchivableList';
import { ShipmentsList } from '@/app/(app)/fulfilments/ShipmentsList';
import type { Fulfilment } from '@/lib/api/sales';
import { formatDateTime } from '@/lib/format/dates';
import { loadShipments, toShipmentRow, type ShipmentsLoad } from '@/lib/sales/shipments';
import { json, page, renderWired, stubFetch, textsOf, TZ, type Recorded } from './harness';

// Shipments F-1a, the register (f1-fe-lead-design.md D-2, R-7 tests 18, 18b, 20–26; UX key 68). The real `ShipmentsList` over
// the REAL `lib/sales/shipments.ts` and the browser transport: every request it sends is read off the wire. No Archived view
// (R10-3), no fixed filter (R10-4), the search sent trimmed and upper-cased (R14-2 via R15-2), rows crossed as `ShipmentRow`.

afterEach(() => {
  vi.unstubAllGlobals();
  nav.replace.mockReset();
});

const ORDER = { id: 'd1b2c3d4-0000-4000-8000-000000000001', order_number: 'SO-000001' };
const CUSTOMER = { id: 'c5b2c3d4-0000-4000-8000-000000000001', code: 'NW-01', name: 'Northwind' };
const WAREHOUSE = { id: 'c6b2c3d4-0000-4000-8000-000000000001', name: 'Main warehouse' };
const line = (n: number, qty: string) => ({
  id: `a1b2c3d4-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`,
  sales_order_line: { id: `b1b2c3d4-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`, line_number: n },
  inventory_item: { id: 'c1b2c3d4-0000-4000-8000-000000000001', sku: 'SKU-1', name: 'Widget' },
  quantity: qty,
  storage_location: { id: 'c9b2c3d4-0000-4000-8000-000000000001', code: 'A-01' },
  unit_of_measure_code: 'EA',
});
const shipment = (n: number, over: Partial<Fulfilment> = {}): Fulfilment => ({
  id: `e1b2c3d4-0000-4000-8000-${String(n).padStart(12, '0')}`,
  fulfilment_number: `FUL-${String(n).padStart(6, '0')}`,
  shipped_at: '2026-03-04T11:00:00Z',
  sales_order: ORDER,
  shipped_by: { id: 'f1b2c3d4-0000-4000-8000-000000000001', display_name: 'Wanda Warehouse' },
  lines: [line(1, '10.500000'), line(2, '3.000000')],
  customer: CUSTOMER,
  warehouse: WAREHOUSE,
  ...over,
});
const F3 = shipment(3);
const F2 = shipment(2, { lines: [line(1, '7.000000'), line(2, '1.000000'), line(3, '2.000000')] });
const F1 = shipment(1, { lines: [line(1, '4.000000')] });
const ok = (items: Fulfilment[], over: Partial<Extract<ShipmentsLoad, { kind: 'ok' }>> = {}): ShipmentsLoad => ({ kind: 'ok', items: items.map(toShipmentRow), nextCursor: null, previousCursor: null, tenantHasRows: items.length > 0, ...over });
const region = () => screen.getByRole('heading', { level: 1 }).closest('section')!.querySelector<HTMLElement>(':scope > [role="status"]')!;
const settle = () => act(() => new Promise((r) => setTimeout(r, SEARCH_SETTLE_MS + 100)));
const headers = () => screen.getAllByRole('columnheader').map((h) => h.textContent);
const cells = (text: string) => within(screen.getByText(text).closest('tr')!).getAllByRole('cell').map((c) => c.textContent);
const ALL = { canOpenShipment: true, canOpenOrder: true, canOpenCustomer: true, canOpenWarehouse: true, canPickQueue: false, canListOrders: false };

/** Every ListFulfilments request the register sent, as its query, after asserting the rules on EACH one (R10-3, R10-4). */
function registerRequests(calls: readonly Recorded[]) {
  const reqs = calls.filter((c) => c.method === 'GET').map((c) => new URL(c.url, 'http://localhost'));
  expect(reqs.length).toBeGreaterThan(0);
  for (const u of reqs) {
    const p = u.searchParams;
    expect(u.pathname, 'every read goes to the fulfilments collection').toBe('/bff/api/fulfilments');
    expect(p.has('archived'), `R10-3: the register never sends archived (${u.search})`).toBe(false);
    expect(p.has('sales_order_id'), `R10-4: the register has no fixed filter (${u.search})`).toBe(false);
    expect(p.has('after') && p.has('before'), `never both cursors (${u.search})`).toBe(false);
    expect([...p.keys()].every((k) => ['q', 'after', 'before'].includes(k)), `only q and one cursor (${u.search})`).toBe(true);
  }
  return reqs.map((u) => Object.fromEntries(u.searchParams));
}

describe('lib/sales/shipments.ts — the register read', () => {
  it('loadShipments sends the fixed filter only when given one, maps rows to ShipmentRow, and refuses a malformed answer', async () => {
    const calls = stubFetch([json(200, page([F3])), json(200, page([F3])), json(200, { items: [{ ...F3, lines: 'x' }], next_cursor: null, previous_cursor: null, tenant_has_rows: true }), json(200, { items: [F3], next_cursor: null, previous_cursor: null }), json(200, page([{ ...F3, shipped_by: null }]))]);
    const { readOf } = await import('@/lib/bff/reads');
    const { testCaller } = await import('./harness');
    const read = readOf(testCaller());
    const first = await loadShipments(read, { q: '', cursor: null });
    expect(first.kind).toBe('ok');
    expect((await loadShipments(read, { q: '', cursor: null }, undefined, { name: 'sales_order_id', value: ORDER.id })).kind).toBe('ok');
    expect((await loadShipments(read, { q: '', cursor: null })).kind).toBe('server-error');
    expect((await loadShipments(read, { q: '', cursor: null })).kind).toBe('server-error');
    // shipped_by is never null on a shipment: a null is a malformed answer.
    expect((await loadShipments(read, { q: '', cursor: null })).kind).toBe('server-error');
    const queries = calls.map((c) => new URL(c.url, 'http://localhost').search);
    expect(queries.slice(0, 2)).toEqual(['', `?sales_order_id=${ORDER.id}`]);
    // Test 18b: the browser read maps every row with toShipmentRow; no row carries its lines.
    expect(first.kind === 'ok' ? first.items : null).toEqual([toShipmentRow(F3)]);
    expect(first.kind === 'ok' ? Object.keys(first.items[0]!).sort() : null).toEqual(['customer', 'fulfilment_number', 'id', 'line_count', 'sales_order', 'shipped_at', 'shipped_by', 'warehouse']);
  });

  // Plants (lib/sales/shipments.ts): require customer or warehouse → red; accept any value there → red.
  it('an older API that serves no customer and no warehouse still loads, both null on the row; one served malformed fails the read', async () => {
    const older = shipment(3, { customer: undefined, warehouse: undefined });
    stubFetch([json(200, page([older])), ...[{ customer: { code: 'NW-01', name: 'Northwind' } }, { customer: { id: CUSTOMER.id, name: 'Northwind' } }, { customer: null }, { warehouse: { id: WAREHOUSE.id } }, { warehouse: null }].map((bad) => json(200, page([{ ...F3, ...bad }])))]);
    const { readOf } = await import('@/lib/bff/reads');
    const { testCaller } = await import('./harness');
    const read = readOf(testCaller());
    const got = await loadShipments(read, { q: '', cursor: null });
    expect(got.kind === 'ok' ? got.items[0] : null).toMatchObject({ customer: null, warehouse: null });
    for (let i = 0; i < 5; i++) expect((await loadShipments(read, { q: '', cursor: null })).kind).toBe('server-error');
  });

  it('18b toShipmentRow: the header, the customer, the warehouse and line_count = lines.length, nothing else', () => {
    expect(toShipmentRow(F2)).toEqual({ id: F2.id, fulfilment_number: 'FUL-000002', sales_order: ORDER, shipped_at: F2.shipped_at, shipped_by: F2.shipped_by, line_count: 3, customer: CUSTOMER, warehouse: WAREHOUSE });
    expect(Object.hasOwn(toShipmentRow(F2), 'lines')).toBe(false);
  });
});

describe('/fulfilments — the register (UX key 68)', () => {
  it('18 Shipment · Customer · Sales order · Warehouse · Shipped · Shipped by · Lines; the caption; Lines is the row count, never a quantity or a sum', () => {
    renderWired(<ShipmentsList initial={ok([F3, F2, F1])} {...ALL} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Shipments' })).toBeInTheDocument();
    expect(headers()).toEqual(['Shipment', 'Customer', 'Sales order', 'Warehouse', 'Shipped', 'Shipped by', 'Lines']);
    expect(screen.getByText('Highest shipment number first', { selector: 'p' })).toBeInTheDocument();
    expect(cells('FUL-000003')[5]).toBe('Wanda Warehouse');
    expect(cells('FUL-000003')[6]).toBe('2');
    expect(cells('FUL-000002')[6]).toBe('3');
    expect(cells('FUL-000001')[6]).toBe('1');
    // Never the summed quantity (10.5 + 3 = 13.5, 7 + 1 + 2 = 10) nor a served quantity.
    for (const n of ['13.5', '10', '10.5', '4']) expect(screen.queryByRole('cell', { name: n })).toBeNull();
  });

  it('25 Shipped is DateTime date-time in the viewer’s zone, never the raw served value', () => {
    renderWired(<ShipmentsList initial={ok([F3])} {...ALL} />);
    expect(cells('FUL-000003')[4]).toBe(formatDateTime(F3.shipped_at, TZ));
    expect(document.body.textContent).not.toContain('2026-03-04T11:00:00Z');
  });

  it('19 / 20 the shipment number links to /fulfilments/{id} only with canOpenShipment; the order number to /sales-orders/{id} only with canOpenOrder', () => {
    const { unmount } = renderWired(<ShipmentsList initial={ok([F3])} {...ALL} />);
    const row = () => screen.getByText('FUL-000003').closest('tr')!;
    expect(within(row()).getByRole('link', { name: 'FUL-000003' })).toHaveAttribute('href', `/fulfilments/${F3.id}`);
    expect(within(row()).getByRole('link', { name: 'SO-000001' })).toHaveAttribute('href', `/sales-orders/${ORDER.id}`);
    unmount();
    renderWired(<ShipmentsList initial={ok([F3])} {...ALL} canOpenShipment={false} canOpenOrder={false} canOpenCustomer={false} canOpenWarehouse={false} />);
    expect(within(row()).queryAllByRole('link')).toEqual([]);
    expect(cells('FUL-000003')[2]).toBe('SO-000001');
  });

  // Plants (ShipmentsList.tsx): show the name alone → red; always link the customer, or the warehouse → red.
  it('each row names its customer by code and name, so two with one name differ, and its warehouse; each is a link only for a viewer who may open it', () => {
    const TWIN = { id: 'c5b2c3d4-0000-4000-8000-000000000002', code: 'NW-02', name: 'Northwind' };
    const rows = ok([F3, shipment(2, { customer: TWIN })]);
    const { unmount } = renderWired(<ShipmentsList initial={rows} {...ALL} />);
    expect(screen.getByRole('link', { name: 'NW-01 — Northwind' })).toHaveAttribute('href', `/customers/${CUSTOMER.id}`);
    expect(screen.getByRole('link', { name: 'NW-02 — Northwind' })).toHaveAttribute('href', `/customers/${TWIN.id}`);
    for (const a of screen.getAllByRole('link', { name: 'Main warehouse' })) expect(a).toHaveAttribute('href', `/warehouses/${WAREHOUSE.id}`);
    unmount();
    const second = renderWired(<ShipmentsList initial={rows} {...ALL} canOpenCustomer={false} />);
    expect(screen.queryByRole('link', { name: /Northwind/ })).toBeNull();
    expect(cells('FUL-000003')[1]).toBe('NW-01 — Northwind');
    expect(screen.getAllByRole('link', { name: 'Main warehouse' })).toHaveLength(2);
    second.unmount();
    renderWired(<ShipmentsList initial={rows} {...ALL} canOpenWarehouse={false} />);
    expect(screen.queryByRole('link', { name: 'Main warehouse' })).toBeNull();
    expect(cells('FUL-000003')[3]).toBe('Main warehouse');
    expect(screen.getAllByRole('link', { name: /Northwind/ })).toHaveLength(2);
  });

  it('a row an older API served without them has those two cells empty and the rest as before', () => {
    const older = shipment(3, { customer: undefined, warehouse: undefined });
    renderWired(<ShipmentsList initial={ok([older])} {...ALL} />);
    expect(cells('FUL-000003')).toEqual(['FUL-000003', '', 'SO-000001', '', formatDateTime(F3.shipped_at, TZ), 'Wanda Warehouse', '2']);
  });

  it('21 no Archived control, no view toggle of any kind', () => {
    renderWired(<ShipmentsList initial={ok([F3])} {...ALL} />);
    expect(screen.queryByRole('button', { name: /archived/i })).toBeNull();
    expect(document.querySelector('[aria-pressed]')).toBeNull();
  });

  it('22 (R15-2) " ful-000001 " sends q=FUL-000001; the same sent value again reads nothing; empty sends no q; the heading shows the sent value', async () => {
    const calls = stubFetch([json(200, page([], { tenant_has_rows: true })), json(200, page([F3, F2]))]);
    const u = userEvent.setup();
    renderWired(<ShipmentsList initial={ok([F3, F2])} {...ALL} />);
    const box = screen.getByRole('searchbox', { name: 'Search by shipment number' });
    expect(box).toHaveAttribute('maxLength', '20');
    expect(box).toHaveAttribute('placeholder', 'Shipment number, e.g. FUL-000123');
    await u.type(box, ' ful-000001 ');
    await settle();
    await waitFor(() => expect(screen.getByText('No shipment number starts with “FUL-000001”.', { selector: 'p' })).toBeInTheDocument());
    // The same sent value (trailing space removed, upper-cased again) reads nothing.
    await u.type(box, '{Backspace}');
    await settle();
    await u.clear(box);
    await settle();
    await waitFor(() => expect(screen.getByText('FUL-000002')).toBeInTheDocument());
    expect(registerRequests(calls)).toEqual([{ q: 'FUL-000001' }, {}]);
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it('23 Previous · Next (key-ordered); Next sends after=<next_cursor>, Previous before=<previous_cursor>; the page sentence names the first and last numbers', async () => {
    const calls = stubFetch([json(200, page([F2, F1], { previous_cursor: 'p2' })), json(200, page([F3], { next_cursor: 'n1' }))]);
    const u = userEvent.setup();
    renderWired(<ShipmentsList initial={ok([F3], { nextCursor: 'n1' })} {...ALL} />);
    expect(screen.queryByRole('button', { name: 'Older' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Newer' })).toBeNull();
    const said = textsOf(region());
    await u.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(screen.getByText('FUL-000001')).toBeInTheDocument());
    await waitFor(() => expect(said.texts).toContain('2 shipments shown, FUL-000002 to FUL-000001.'));
    await u.click(screen.getByRole('button', { name: 'Previous' }));
    await waitFor(() => expect(screen.getByText('FUL-000003')).toBeInTheDocument());
    said.stop();
    expect(registerRequests(calls)).toEqual([{ after: 'n1' }, { before: 'p2' }]);
  });

  it('a page press that comes back empty: the noMore heading, body and action', async () => {
    stubFetch([json(200, page([], { tenant_has_rows: true }))]);
    const u = userEvent.setup();
    renderWired(<ShipmentsList initial={ok([F3], { nextCursor: 'n1' })} {...ALL} />);
    await u.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(screen.getByText('There are no more shipments here.', { selector: 'p' })).toBeInTheDocument());
    expect(screen.getByText('The page you asked for came back empty.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to the first page' })).toBeInTheDocument();
  });

  it('24 a search with no match: noMatch, the FUL- body only when the search does not start with FUL-, and Clear search', async () => {
    stubFetch([json(200, page([], { tenant_has_rows: true })), json(200, page([], { tenant_has_rows: true }))]);
    const u = userEvent.setup();
    renderWired(<ShipmentsList initial={ok([F3])} {...ALL} />);
    const box = screen.getByRole('searchbox');
    await u.type(box, 'x9');
    await settle();
    await waitFor(() => expect(screen.getByText('No shipment number starts with “X9”.', { selector: 'p' })).toBeInTheDocument());
    expect(screen.getByText('Shipment numbers start with FUL-.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clear search' })).toBeInTheDocument();
    await u.clear(box);
    await u.type(box, 'FUL-9');
    await settle();
    await waitFor(() => expect(screen.getByText('No shipment number starts with “FUL-9”.', { selector: 'p' })).toBeInTheDocument());
    expect(screen.queryByText('Shipment numbers start with FUL-.')).toBeNull();
  });

  it('24 an empty workspace: noneYet, then Go to orders to pick (queue holder), else Go to sales orders (list holder), else no link', () => {
    const none = ok([], { tenantHasRows: false });
    const { unmount } = renderWired(<ShipmentsList initial={none} {...ALL} canPickQueue canListOrders />);
    expect(screen.getByText('No shipments recorded yet. A shipment appears here when an order is shipped from its pick list.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to orders to pick' })).toHaveAttribute('href', '/pick-queue');
    expect(screen.queryByRole('link', { name: 'Go to sales orders' })).toBeNull();
    unmount();
    const second = renderWired(<ShipmentsList initial={none} {...ALL} canListOrders />);
    expect(screen.getByRole('link', { name: 'Go to sales orders' })).toHaveAttribute('href', '/sales-orders');
    expect(screen.queryByRole('link', { name: 'Go to orders to pick' })).toBeNull();
    second.unmount();
    renderWired(<ShipmentsList initial={none} {...ALL} />);
    expect(screen.getByText('No shipments recorded yet. A shipment appears here when an order is shipped from its pick list.')).toBeInTheDocument();
    expect(screen.queryAllByRole('link')).toEqual([]);
  });

  it('a settled search speaks a sentence naming the sent search', async () => {
    stubFetch([json(200, page([F3]))]);
    const u = userEvent.setup();
    renderWired(<ShipmentsList initial={ok([F3, F2])} {...ALL} />);
    const said = textsOf(region());
    await u.type(screen.getByRole('searchbox'), 'ful-0');
    await settle();
    await waitFor(() => expect(said.texts).toContain('1 shipment shown. Shipment number starts with “FUL-0”.'));
    said.stop();
  });

  it('a failed first load is the region error with the list’s loadFailed sentence', () => {
    renderWired(<ShipmentsList initial={{ kind: 'unreachable' }} {...ALL} />);
    expect(screen.getByText("The list of shipments couldn't be loaded.")).toBeInTheDocument();
  });

  // CSV export (csv-export-sec.md S-2) moved this test: the register has one control that saves a file, by its one name.
  it('26 one Export CSV and no other export, download or print control; nothing says available or in stock; no money', () => {
    const { container } = renderWired(<ShipmentsList initial={ok([F3, F2, F1])} {...ALL} />);
    expect(screen.getAllByRole('button', { name: /export|download|print/i }).map((b) => b.textContent)).toEqual(['Export CSV']);
    expect(screen.queryByRole('link', { name: /export|download|print/i })).toBeNull();
    expect(container.querySelector('a[download]')).toBeNull();
    expect(container.textContent ?? '').not.toMatch(/\bavailable\b|in stock/i);
    expect(container.textContent ?? '').not.toMatch(/GBP|EUR|USD|JPY|price|cost/i);
  });
});
