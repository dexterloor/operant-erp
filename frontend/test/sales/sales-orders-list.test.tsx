import { readFileSync } from 'node:fs';
import { StrictMode } from 'react';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: nav.replace }), usePathname: () => '/sales-orders' }));
import { SEARCH_SETTLE_MS } from '@/app/(app)/ArchivableList';
import { SalesOrdersList } from '@/app/(app)/sales-orders/SalesOrdersList';
import { SALES_ORDERS_LIST } from '@/copy/sales';
import { SALES_ORDER_SEGMENTS, type SalesOrder } from '@/lib/api/sales';
import { addressedSalesView, type SalesOrdersLoad } from '@/lib/sales/orders';
import styles from '@/app/(app)/Lists.module.css';
import { held, json, page, renderWired, stubFetch, type Recorded } from '../wired/harness';

// Sales S-2, the list (sales-plan.md §7 S-2 tests 1, 2, 3, 8; §1c-1 N-12; s2-ux-copy.md Revision 1 — FINAL §2 keys 33–39;
// b4-architecture.md Revision 10 R10-1, Revision 14 R14-2, R14-5). The real `SalesOrdersList` over the REAL
// `lib/sales/orders.ts` and the browser transport: every request it sends is read off the wire and checked — a live read
// names its segment as `status`, an Archived one sends `archived=true` and no `status`, never `limit`, `sort` or
// `customer_id`, never both cursors, `q` only when not empty and always as R14-2 sends it (trimmed, in capitals, at most 20).

afterEach(() => {
  vi.unstubAllGlobals();
  nav.replace.mockReset();
});

const CUS = { id: 'c1b2c3d4-0000-4000-8000-0000000000a1', code: 'NW-01', name: 'Northwind' };
const WH = { id: 'c1b2c3d4-0000-4000-8000-0000000000b1', name: 'Main warehouse' };
const so = (n: number, status: string, over: Partial<SalesOrder> = {}): SalesOrder => ({
  id: `d1b2c3d4-0000-4000-8000-${String(n).padStart(12, '0')}`,
  order_number: `SO-${String(n).padStart(6, '0')}`,
  status,
  customer: CUS,
  warehouse: WH,
  currency_code: 'GBP',
  total_amount: '1234.5000',
  ordered_at: status === 'draft' ? null : '2026-03-04T11:00:00Z',
  created_by: { id: 'e1b2c3d4-0000-4000-8000-000000000001', display_name: 'Sam Rep' },
  ship_to_line: '1 High Street',
  ship_to_city: 'Leeds',
  ship_to_postal_code: 'LS1 1AA',
  ship_to_country_code: 'GB',
  archived_at: null,
  version: 1,
  ...over,
});
const SEARCH_BODY_TEXT = SALES_ORDERS_LIST.searchBody('X9')!;
const O1 = so(1, 'confirmed');
const O2 = so(2, 'partially_fulfilled', { total_amount: '123456789012345.0000', currency_code: 'EUR' });
const O3 = so(3, 'confirmed', { total_amount: '250.0000', currency_code: 'JPY' });
const O4 = so(4, 'confirmed', { total_amount: '250.5000', currency_code: 'JPY' });
const D1 = so(11, 'draft');
const F1 = so(21, 'fulfilled');
const C1 = so(31, 'cancelled', { ordered_at: null, total_amount: '0.0000' });
const X1 = so(41, 'draft', { archived_at: '2026-03-04T11:00:00Z' });
const ok = (items: SalesOrder[], over: Partial<Extract<SalesOrdersLoad, { kind: 'ok' }>> = {}): SalesOrdersLoad => ({ kind: 'ok', items, nextCursor: null, previousCursor: null, tenantHasRows: items.length > 0, ...over });
const region = () => screen.getByRole('heading', { level: 1 }).closest('section')!.querySelector<HTMLElement>(':scope > [role="status"]')!;
const settle = () => act(() => new Promise((r) => setTimeout(r, SEARCH_SETTLE_MS + 100)));
const headers = () => screen.getAllByRole('columnheader').map((h) => h.textContent);
const cells = (text: string) => within(screen.getByText(text).closest('tr')!).getAllByRole('cell').map((c) => c.textContent);
const segmentButton = (name: string) => screen.getByRole('button', { name });
const pressed = () => ['Open', 'Draft', 'Fully shipped', 'Cancelled'].filter((n) => screen.queryByRole('button', { name: n })?.getAttribute('aria-pressed') === 'true');

/** Every ListSalesOrders request the real loader sent, as its query, after asserting the rules on EACH one. */
function listRequests(calls: readonly Recorded[]) {
  const reqs = calls.filter((c) => c.method === 'GET').map((c) => new URL(c.url, 'http://localhost'));
  expect(reqs.length).toBeGreaterThan(0);
  for (const u of reqs) {
    const p = u.searchParams;
    expect(u.pathname, 'every list read goes to the sales-orders collection').toBe('/bff/api/sales-orders');
    for (const never of ['limit', 'sort', 'customer_id']) expect(p.has(never), `${never} is never sent (${u.search})`).toBe(false);
    expect(p.has('after') && p.has('before'), `never both cursors (${u.search})`).toBe(false);
    expect(p.has('archived') && p.has('status'), `never archived with status (${u.search})`).toBe(false);
    expect(p.get('archived') === 'true' || p.has('status'), `every read names a segment or the Archived view (${u.search})`).toBe(true);
    expect(p.has('q') && p.get('q') === '', `an empty search sends no q (${u.search})`).toBe(false);
    expect([...p.keys()].every((k) => ['archived', 'status', 'q', 'after', 'before'].includes(k)), `only declared, wired parameters (${u.search})`).toBe(true);
  }
  return reqs.map((u) => Object.fromEntries(u.searchParams));
}

describe('S-2 — the segments are the served ones', () => {
  it('SALES_ORDER_SEGMENTS equals the served enum of ListSalesOrders’ status parameter, in order (no unknown_segment is reachable)', () => {
    const openapi = JSON.parse(readFileSync('../contracts/openapi.json', 'utf8')) as { paths: Record<string, Record<string, { operationId?: string; parameters?: { name: string; schema?: { enum?: string[] } }[] }>> };
    const op = Object.values(openapi.paths).flatMap((p) => Object.values(p)).find((o) => o.operationId === 'ListSalesOrders')!;
    expect(op.parameters!.find((p) => p.name === 'status')!.schema!.enum).toEqual([...SALES_ORDER_SEGMENTS]);
  });

  it('the address names the view: ?status= a served segment, ?archived=true wins, anything else is Open (test 2, reload half)', () => {
    expect(addressedSalesView({})).toEqual({ archived: false, segment: 'open' });
    expect(addressedSalesView({ status: 'draft' })).toEqual({ archived: false, segment: 'draft' });
    expect(addressedSalesView({ status: 'fulfilled' })).toEqual({ archived: false, segment: 'fulfilled' });
    expect(addressedSalesView({ status: 'partially_fulfilled' })).toEqual({ archived: false, segment: 'open' });
    expect(addressedSalesView({ status: ['draft', 'cancelled'] })).toEqual({ archived: false, segment: 'open' });
    expect(addressedSalesView({ archived: 'true', status: 'draft' })).toEqual({ archived: true, segment: 'open' });
  });
});

describe('/sales-orders — the Open segment (keys 33–35)', () => {
  it('Order · Customer · Warehouse · Status · Ordered on · Total; with rowLinks the number links to /sales-orders/[id] named "{number}, {code} — {name}" (S-2c §3.3); Open is pressed and captioned', () => {
    renderWired(<SalesOrdersList initial={ok([O1, O2])} rowLinks />);
    expect(screen.getByRole('heading', { level: 1, name: 'Sales orders' })).toBeInTheDocument();
    expect(headers()).toEqual(['Order', 'Customer', 'Warehouse', 'Status', 'Ordered on', 'Total']);
    expect(screen.getByRole('link', { name: 'SO-000001, NW-01 — Northwind' })).toHaveAttribute('href', `/sales-orders/${O1.id}`);
    // S-2c (s3-s2c-ux-copy.md §3.2): the Customer cell is the code first, then the name.
    expect(cells('SO-000001')[1]).toBe('NW-01 — Northwind');
    expect(pressed()).toEqual(['Open']);
    expect(screen.getByText('Ordered longest ago first', { selector: 'p' })).toBeInTheDocument();
    expect(cells('SO-000001')[3]).toBe('Confirmed');
    expect(cells('SO-000002')[3]).toBe('Partly shipped');
    expect(screen.getByText('2 shown')).toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: 'Search by order number' })).toHaveAttribute('maxlength', '20');
    // No create action (S-3) and no sort control (D-5).
    expect(screen.queryByRole('link', { name: /new/i })).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  // N-12 (§1c-1 M-2): the row link needs ORDER_GATES; the server passes rowLinks false for a seat without inventory_item.view.
  it('N-12 — without rowLinks the order number is plain text: no link in any row', () => {
    renderWired(<SalesOrdersList initial={ok([O1, O2])} rowLinks={false} />);
    expect(screen.getByText('SO-000001')).toBeInTheDocument();
    expect(within(document.querySelector('tbody')!).queryAllByRole('link')).toEqual([]);
  });

  // Test 3 (R9-2 / R14-5): the total through renderMoney, every digit kept, never through a number.
  it('test 3 — money: 1234.5000 GBP → 1234.50 GBP; 123456789012345.0000 EUR keeps every digit; JPY drops the fraction only when it is zeros, else shows it as stored', () => {
    renderWired(<SalesOrdersList initial={ok([O1, O2, O3, O4])} rowLinks />);
    expect(cells('SO-000001')[5]).toBe('1234.50 GBP');
    expect(cells('SO-000002')[5]).toBe('123456789012345.00 EUR');
    expect(cells('SO-000003')[5]).toBe('250 JPY');
    expect(cells('SO-000004')[5]).toBe('250.5000 JPY');
  });
});

describe('/sales-orders — segment switches (test 1, R10-1)', () => {
  it('test 1/2 — Draft sends status=draft and no cursor, writes ?status=draft; Open again writes no parameter; per-segment columns', async () => {
    const calls = stubFetch([json(200, page([D1])), json(200, page([F1])), json(200, page([C1])), json(200, page([O1]))]);
    const u = userEvent.setup();
    renderWired(<SalesOrdersList initial={ok([O1])} rowLinks />);
    await u.click(segmentButton('Draft'));
    await waitFor(() => expect(pressed()).toEqual(['Draft']));
    expect(headers()).toEqual(['Order', 'Customer', 'Warehouse', 'Total']);
    expect(screen.getByText('Lowest order number first', { selector: 'p' })).toBeInTheDocument();
    expect(nav.replace).toHaveBeenLastCalledWith('/sales-orders?status=draft', { scroll: false });
    await u.click(segmentButton('Fully shipped'));
    await waitFor(() => expect(pressed()).toEqual(['Fully shipped']));
    expect(headers()).toEqual(['Order', 'Customer', 'Warehouse', 'Ordered on', 'Total']);
    await u.click(segmentButton('Cancelled'));
    await waitFor(() => expect(pressed()).toEqual(['Cancelled']));
    // An order cancelled before it was confirmed has no ordered_at: a word, never a dash.
    expect(cells('SO-000031')).toEqual(['SO-000031', 'NW-01 — Northwind', 'Main warehouse', 'Not confirmed', '0.00 GBP']);
    await u.click(segmentButton('Open'));
    await waitFor(() => expect(pressed()).toEqual(['Open']));
    expect(nav.replace).toHaveBeenLastCalledWith('/sales-orders', { scroll: false });
    expect(listRequests(calls)).toEqual([{ status: 'draft' }, { status: 'fulfilled' }, { status: 'cancelled' }, { status: 'open' }]);
  });

  it('test 1 — after Next, a switch to another segment and to Archived carries no cursor; Archived sends no status (test 2)', async () => {
    const calls = stubFetch([json(200, page([O2], { previous_cursor: 'p1', next_cursor: 'n2' })), json(200, page([D1])), json(200, page([X1]))]);
    const u = userEvent.setup();
    renderWired(<SalesOrdersList initial={ok([O1], { nextCursor: 'n1' })} rowLinks />);
    await u.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(screen.getByText('SO-000002')).toBeInTheDocument());
    await u.click(segmentButton('Draft'));
    await waitFor(() => expect(pressed()).toEqual(['Draft']));
    await u.click(screen.getByRole('button', { name: 'Archived' }));
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Archived sales orders' })).toBeInTheDocument());
    expect(nav.replace).toHaveBeenLastCalledWith('/sales-orders?archived=true', { scroll: false });
    expect(screen.queryByRole('button', { name: 'Draft' })).toBeNull();
    expect(listRequests(calls)).toEqual([{ status: 'open', after: 'n1' }, { status: 'draft' }, { archived: 'true' }]);
  });
});

// The list's read isn't stopped when the list goes away, so its answer can arrive on another page.
describe('/sales-orders — an answer that arrives after the person has left', () => {
  it('writes no address once the list has gone (mut: drop the guard in useSegmentAddress → red); while it is on screen, it does', async () => {
    const late = held();
    const calls = stubFetch([json(200, page([F1])), late.reply]);
    const u = userEvent.setup();
    // StrictMode runs effects twice on mount: the guard must still allow the first write.
    const { unmount } = renderWired(
      <StrictMode>
        <SalesOrdersList initial={ok([O1])} rowLinks />
      </StrictMode>,
    );
    await u.click(segmentButton('Fully shipped'));
    await waitFor(() => expect(nav.replace.mock.calls).toEqual([['/sales-orders?status=fulfilled', { scroll: false }]]));
    await u.click(segmentButton('Draft'));
    await waitFor(() => expect(calls).toHaveLength(2));
    unmount();
    await act(async () => {
      late.release(json(200, page([D1])));
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(nav.replace).toHaveBeenCalledTimes(1);
  });
});

describe('/sales-orders — the Archived view (test 2)', () => {
  it('exactly Order · Customer · Deleted on; rows struck; captioned Most recently deleted first; pager Newer · Older', () => {
    renderWired(<SalesOrdersList initial={ok([X1], { nextCursor: 'n1' })} initialArchived rowLinks />);
    expect(screen.getByRole('heading', { level: 1, name: 'Archived sales orders' })).toBeInTheDocument();
    expect(headers()).toEqual(['Order', 'Customer', 'Deleted on']);
    expect(document.querySelector('caption')?.textContent).toBe('Most recently deleted first');
    expect(document.querySelector('tbody tr')!.className).toBe(styles.struck);
    expect(screen.getByRole('searchbox', { name: 'Search archived orders by order number' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Older' })).toBeInTheDocument();
    expect(screen.queryByText('Ordered longest ago first')).toBeNull();
  });

  // Sales S-6a T-A22 (s6-fe-lead-design.md R1-9; s6-ux-copy.md F-3, R1-5 last row): no row action in the Archived view; a row's
  // number links to the order page, whose banner offers Restore order.
  it('T-A22 — Archived: a row links to its page and offers no action (no button in any row); noneArchived reads as UX wrote it (mut: Restore order in a row → red)', () => {
    const { unmount } = renderWired(<SalesOrdersList initial={ok([X1])} initialArchived rowLinks />);
    const row = screen.getByText('SO-000041').closest('tr')!;
    expect(within(row).getByRole('link', { name: 'SO-000041, NW-01 — Northwind' })).toHaveAttribute('href', `/sales-orders/${X1.id}`);
    expect(within(row).queryAllByRole('button')).toEqual([]);
    expect(document.querySelectorAll('tbody button')).toHaveLength(0);
    expect(screen.queryByText('Restore order')).toBeNull();
    unmount();
    renderWired(<SalesOrdersList initial={ok([], { tenantHasRows: true })} initialArchived rowLinks />);
    expect(screen.getByText('No archived sales orders. Drafts that are deleted appear here and can be restored from here.')).toBeInTheDocument();
  });
});

describe('/sales-orders — search (test 8, R14-2)', () => {
  it('test 8 — the search is sent trimmed and upper-cased, with the segment; the settle sentence quotes it as sent', async () => {
    const calls = stubFetch([json(200, page([O1]))]);
    const u = userEvent.setup();
    renderWired(<SalesOrdersList initial={ok([O1, O2])} rowLinks />);
    await u.type(screen.getByRole('searchbox'), '  so-00 ');
    await settle();
    await waitFor(() => expect(screen.queryByText('SO-000002')).toBeNull());
    expect(listRequests(calls)).toEqual([{ status: 'open', q: 'SO-00' }]);
    expect(region()).toHaveTextContent('1 open sales order shown. Order number starts with “SO-00”.');
  });
});

describe('/sales-orders — empty states (key 38)', () => {
  it.each([
    ['open', "No open sales orders. Open orders are confirmed orders that haven't been shipped in full or cancelled."],
    // S-5a: emptyDraft's S-5 form (it names confirming, which ships there; its action needs canCreate).
    ['draft', "No drafts. A new sales order stays a draft until it's confirmed."],
    ['fulfilled', 'No orders have been shipped in full yet.'],
    ['cancelled', 'No cancelled orders.'],
  ] as const)('%s, no search, orders elsewhere: "%s"', (segment, sentence) => {
    renderWired(<SalesOrdersList initial={ok([], { tenantHasRows: true })} initialSegment={segment} rowLinks />);
    expect(screen.getByText(sentence)).toBeInTheDocument();
  });

  // S-3: noneYet's final form; without canCreate no action is offered (the action is tested in sales-order-create.test.tsx).
  // S-6a: noneArchived's final form (UX F-3, the purchasing twin word for word).
  it('a workspace with no order at all: noneYet (no action without canCreate); Archived: noneArchived (S-6a final form)', () => {
    const { unmount } = renderWired(<SalesOrdersList initial={ok([], { tenantHasRows: false })} rowLinks />);
    expect(screen.getByText('No sales orders yet. A sales order is what a customer asks you for: it appears here as a draft when someone creates it.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Create sales order' })).toBeNull();
    unmount();
    renderWired(<SalesOrdersList initial={ok([], { tenantHasRows: true })} initialArchived rowLinks />);
    expect(screen.getByText('No archived sales orders. Drafts that are deleted appear here and can be restored from here.')).toBeInTheDocument();
  });

  it('a search with no match names its segment and offers Clear search; the body shows only when the search does not start with SO-', async () => {
    stubFetch([json(200, page([], { tenant_has_rows: true })), json(200, page([O1])), json(200, page([], { tenant_has_rows: true }))]);
    const u = userEvent.setup();
    renderWired(<SalesOrdersList initial={ok([O1])} rowLinks />);
    await u.type(screen.getByRole('searchbox'), 'SO-9');
    await settle();
    await waitFor(() => expect(screen.getByText("No open order's number starts with “SO-9”.", { selector: 'p' })).toBeInTheDocument());
    expect(screen.queryByText(SEARCH_BODY_TEXT)).toBeNull();
    await u.click(screen.getByRole('button', { name: 'Clear search' }));
    await waitFor(() => expect(screen.getByText('SO-000001')).toBeInTheDocument());
    await u.type(screen.getByRole('searchbox'), 'x9');
    await settle();
    await waitFor(() => expect(screen.getByText("No open order's number starts with “X9”.", { selector: 'p' })).toBeInTheDocument());
    expect(screen.getByText(SEARCH_BODY_TEXT)).toBeInTheDocument();
  });
});
