import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { isValidElement, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { peekArrivalTarget, takeArrivalTarget } from '@/app/(app)/arrivalTarget';
import { ROLES } from '@/components/preview/fixtures/roles';
import { SALES_FORBIDDEN, SALES_ORDER_LINES, SALES_ORDER_PAGE } from '@/copy/sales';
import type { SalesOrder, SalesOrderLine } from '@/lib/api/sales';
import { json, renderWired, shownText, stubFetch } from '../wired/harness';

// Sales S-2, the read-only order page (sales-plan.md §7 S-2 tests 4, 5, 6; §1c-1 M-2, M-6; the unit served on each line;
// s2-ux-copy.md Revision 1 — FINAL §3 keys 40–44, 42b). The server half runs the page's default export over a RECORDING
// `serverRead` (the fulfil-page test's harness): the gates in order before any read, the reads it causes, and the one
// decision that crosses to the client (Ship, Pick list or none). The client half renders `SalesOrderPage` under the real
// providers: money through renderMoney, quantities with the line item's unit, the served remainder, the deleted-draft
// banner, and the lines section's own Retry in the browser.

const ORDER = '5a1b2c3d-0000-4000-8000-0000000000a1';
const ITEM_A = '6b2c3d4e-0000-4000-8000-0000000000b1';
const ITEM_B = '6b2c3d4e-0000-4000-8000-0000000000b2';
const VIEWER = 'e1b2c3d4-0000-4000-8000-000000000001';

type Answer = { kind: 'ok'; body: unknown } | { kind: 'session-ended' | 'forbidden' | 'not-found' | 'server-error' | 'unreachable' };
const v = vi.hoisted(() => ({
  codes: [] as string[],
  recorded: [] as { op: string; params?: Readonly<Record<string, string>>; query?: string }[],
  answer: null as null | ((op: string, params?: Readonly<Record<string, string>>) => Answer),
}));
vi.mock('@/app/(app)/currentViewer', async (actual) => ({
  ...(await actual<typeof import('@/app/(app)/currentViewer')>()),
  currentViewer: async () => ({ session: { sid: 's' }, viewer: { id: 'e1b2c3d4-0000-4000-8000-000000000001', displayName: '', email: '', permissionCodes: v.codes } }),
}));
class Redirected extends Error {
  constructor(readonly to: string) {
    super(`redirect ${to}`);
  }
}
class NotFoundThrown extends Error {}
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Redirected(to);
  },
  notFound: () => {
    throw new NotFoundThrown('not found');
  },
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => `/sales-orders/5a1b2c3d-0000-4000-8000-0000000000a1`,
}));
vi.mock('@/lib/bff/server/reads', () => ({
  serverRead: () => async (op: string, req: { params?: Readonly<Record<string, string>>; query?: URLSearchParams } = {}) => {
    v.recorded.push({ op, params: req.params, query: req.query?.toString() });
    return v.answer!(op, req.params);
  },
}));

const { default: OrderRoute, generateMetadata } = await import('@/app/(app)/sales-orders/[id]/page');
const { SalesOrderPage } = await import('@/app/(app)/sales-orders/[id]/SalesOrderPage');
const { SalesOrderDenied } = await import('@/app/(app)/sales-orders/SalesOrderStates');
const { gateCode } = await import('@/lib/bff/surface');

const order = (over: Partial<SalesOrder> = {}): SalesOrder => ({
  id: ORDER,
  order_number: 'SO-000123',
  status: 'confirmed',
  customer: { id: 'c1b2c3d4-0000-4000-8000-0000000000c1', code: 'NW-01', name: 'Northwind' },
  warehouse: { id: 'c1b2c3d4-0000-4000-8000-0000000000d1', name: 'Main warehouse' },
  currency_code: 'GBP',
  total_amount: '1234.5000',
  ordered_at: '2026-03-04T11:00:00Z',
  created_by: { id: 'e1b2c3d4-0000-4000-8000-000000000009', display_name: 'Sam Rep' },
  ship_to_line: '1 High Street',
  ship_to_city: 'Leeds',
  ship_to_postal_code: 'LS1 1AA',
  ship_to_country_code: 'GB',
  archived_at: null,
  version: 1,
  ...over,
});
const line = (n: number, itemId: string, over: Partial<SalesOrderLine> = {}): SalesOrderLine => ({
  id: `l${n}`,
  line_number: n,
  inventory_item: { id: itemId, sku: `SKU-${n}`, name: `Item ${n}` },
  quantity: '5.000000',
  quantity_fulfilled: '2.000000',
  quantity_outstanding: '3.000000',
  unit_price: '19.9900',
  unit_of_measure_code: itemId === ITEM_B ? 'KG' : 'EA',
  archived_at: null,
  ...over,
});
const LINES = [line(1, ITEM_A), line(2, ITEM_A), line(3, ITEM_B)];
/** Shipments F-1b: one served shipment of this order (two lines), for the section's first page. */
const SHIPMENT = {
  id: 'e1b2c3d4-0000-4000-8000-000000000101',
  fulfilment_number: 'FUL-000101',
  shipped_at: '2026-03-05T09:30:00Z',
  sales_order: { id: ORDER, order_number: 'SO-000123' },
  shipped_by: { id: 'f1b2c3d4-0000-4000-8000-000000000001', display_name: 'Wanda Warehouse' },
  lines: [1, 2].map((n) => ({ id: `a${n}`, sales_order_line: { id: `l${n}`, line_number: n }, inventory_item: { id: ITEM_A, sku: 'SKU-1', name: 'Item 1' }, quantity: '1.000000', storage_location: { id: 's1', code: 'A-01' }, unit_of_measure_code: 'EA' })),
};
const defaultAnswer = (o: SalesOrder) => (op: string): Answer => {
  if (op === 'GetSalesOrder') return { kind: 'ok', body: o };
  if (op === 'ListSalesOrderLines') return { kind: 'ok', body: { items: LINES, next_cursor: null, previous_cursor: null } };
  // N-11: the page reads no item. A read of one would fail here, so nothing on the page can lean on it.
  if (op === 'GetItem') return { kind: 'server-error' };
  if (op === 'ListFulfilments') return { kind: 'ok', body: { items: [SHIPMENT], next_cursor: null, previous_cursor: null, tenant_has_rows: true } };
  return { kind: 'server-error' };
};
const codesOf = (name: string) => [...ROLES.find((r) => r.name === name)!.permission_codes];

beforeEach(() => {
  v.recorded = [];
  v.answer = defaultAnswer(order());
  takeArrivalTarget(`/sales-orders/${ORDER}/fulfil`);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

async function route(codes: string[], id = ORDER): Promise<ReactElement> {
  v.codes = codes;
  const el = await OrderRoute({ params: Promise.resolve({ id }) });
  if (!isValidElement(el)) throw new Error('not an element');
  return el as ReactElement;
}
const ops = () => new Set(v.recorded.map((r) => r.op));

describe('the order page’s gates: GetSalesOrder, then GetItem, then the id, then the reads (ORDER_GATES, N-12)', () => {
  it('no GetSalesOrder → ST-4b naming View sales orders; nothing read', async () => {
    const el = await route(['inventory_item.view']);
    expect(el.type).toBe(SalesOrderDenied);
    expect((el.props as { operation: string }).operation).toBe('GetSalesOrder');
    expect(v.recorded).toEqual([]);
    render(el);
    expect(document.body.textContent).toContain('sales orders');
    expect(document.body.textContent).toContain('View sales orders');
  });

  it('no GetItem → ST-4b naming View items; nothing read', async () => {
    const el = await route(['sales_order.view']);
    expect(el.type).toBe(SalesOrderDenied);
    expect((el.props as { operation: string }).operation).toBe('GetItem');
    expect(v.recorded).toEqual([]);
  });

  it('a non-record id → ST-5; nothing read', async () => {
    await expect(route(codesOf('owner'), 'not-an-id')).rejects.toBeInstanceOf(NotFoundThrown);
    expect(v.recorded).toEqual([]);
  });

  it('GetSalesOrder 404 → ST-5; 401 → the session-ended notice with the order page as return path', async () => {
    v.answer = () => ({ kind: 'not-found' });
    await expect(route(codesOf('owner'))).rejects.toBeInstanceOf(NotFoundThrown);
    v.answer = () => ({ kind: 'session-ended' });
    const err = await route(codesOf('owner')).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Redirected);
    expect(new URL((err as Redirected).to, 'https://x.invalid').searchParams.get('return_to')).toBe(`/sales-orders/${ORDER}`);
  });

  it('a 401 on the lines read → the session-ended notice with the order page as return path (plant: delete that redirect in page.tsx → red)', async () => {
    v.answer = (op) => (op === 'ListSalesOrderLines' ? { kind: 'session-ended' } : defaultAnswer(order())(op));
    const err = await route(codesOf('owner')).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Redirected);
    expect(new URL((err as Redirected).to, 'https://x.invalid').searchParams.get('return_to')).toBe(`/sales-orders/${ORDER}`);
  });

  // N-11 (Tue 22 Dec 2026, moved on purpose): each line carries its own unit. Plant: restore the item read in page.tsx → red.
  it('reads GetSalesOrder, ListSalesOrderLines, (a confirmed order) ListFulfilments and the History, and nothing else; the lines render with a failing GetItem', async () => {
    const el = await route(codesOf('owner'));
    // Shipments F-1b (test 40′) moved this pin: a live, non-draft order read by a ListFulfilments holder adds the Shipments
    // section's first page.
    expect(ops()).toEqual(new Set(['GetSalesOrder', 'ListSalesOrderLines', 'ListFulfilments', 'ListAuditRecords']));
    expect((el.props as { lines: unknown }).lines).toEqual({ kind: 'ok', lines: LINES, orderVersion: 1 });
    renderWired(el);
    expect(shownText(within(row(3)).getAllByRole('cell')[2]!)).toBe('5 KG');
  });

  // S-5b (A-6): the fulfil link's null on a deleted draft is the component's (T-5), no longer the route's.
  it('a deleted draft: its History, but no lines read and no lines section', async () => {
    v.answer = defaultAnswer(order({ status: 'draft', ordered_at: null, archived_at: '2026-03-05T09:00:00Z' }));
    const el = await route(codesOf('owner'));
    expect(ops()).toEqual(new Set(['GetSalesOrder', 'ListAuditRecords']));
    expect((el.props as { lines: unknown }).lines).toBeNull();
  });

  it('a line without a unit → the Lines section says it could not load; the page does not throw and the facts show (plant: drop the check in `isSalesOrderLine` → red)', async () => {
    const { unit_of_measure_code: _unit, ...bare } = line(2, ITEM_A);
    void _unit;
    v.answer = (op) => (op === 'ListSalesOrderLines' ? { kind: 'ok', body: { items: [line(1, ITEM_A), bare], next_cursor: null, previous_cursor: null } } : defaultAnswer(order())(op));
    renderWired(await route(codesOf('owner')));
    expect(screen.getByText(SALES_ORDER_LINES.loadFailed)).toBeInTheDocument();
    expect(screen.getByText('1234.50 GBP')).toBeInTheDocument();
    expect(screen.queryByRole('cell', { name: /SKU-1/ })).toBeNull();
  });
});

describe('M-6 / M-2 — the header link is decided on the server: Ship, Pick list or none (keys 42, 42b; test 6)', () => {
  it('M-6 — an owner (CreateFulfilment) gets Ship; a sales_rep (no fulfilment.create) gets Pick list', async () => {
    expect(((await route(codesOf('owner'))).props as { fulfilAccess: unknown }).fulfilAccess).toBe('ship');
    expect(((await route(codesOf('sales_rep'))).props as { fulfilAccess: unknown }).fulfilAccess).toBe('pick-list');
  });

  // S-5b (s5-fe-lead-design.md "Final-check fixes applied" A-6, D-4): the route decides from permissions alone; the page adds
  // the committed status (T-5). Plant: restore `isShippable` in the initialiser → red.
  it('test 6 — the route decides from permissions alone: an owner gets Ship on a draft, a fully shipped, a cancelled and a deleted order; a sales_rep gets Pick list', async () => {
    const readings = [order({ status: 'draft', ordered_at: null }), order({ status: 'fulfilled' }), order({ status: 'cancelled' }), order({ status: 'draft', ordered_at: null, archived_at: '2026-03-05T09:00:00Z' })];
    for (const o of readings) {
      v.answer = defaultAnswer(o);
      expect(((await route(codesOf('owner'))).props as { fulfilAccess: unknown }).fulfilAccess, `${o.status} ${o.archived_at}`).toBe('ship');
      expect(((await route(codesOf('sales_rep'))).props as { fulfilAccess: unknown }).fulfilAccess, `${o.status} ${o.archived_at}`).toBe('pick-list');
    }
  });

  it('M-2 — a seat without the pick list’s view code sees neither; a seat without inventory_item.view never reaches the page', async () => {
    // sales_order.view + inventory_item.view, no fulfilment.view: FULFIL_GATES fail (GetPickList), so no link.
    expect(((await route(['sales_order.view', 'inventory_item.view', 'fulfilment.create'])).props as { fulfilAccess: unknown }).fulfilAccess).toBeNull();
    // fulfilment.view + fulfilment.create + sales_order.view, no inventory_item.view: ORDER_GATES fail first (ST-4b, View items).
    const el = await route(['sales_order.view', 'fulfilment.view', 'fulfilment.create']);
    expect(el.type).toBe(SalesOrderDenied);
  });

  it('the customer and warehouse links follow GetCustomer and GetWarehouse', async () => {
    const owner = (await route(codesOf('owner'))).props as { canOpenCustomer: boolean; canOpenWarehouse: boolean };
    expect([owner.canOpenCustomer, owner.canOpenWarehouse]).toEqual([true, true]);
    const narrow = (await route(['sales_order.view', 'inventory_item.view'])).props as { canOpenCustomer: boolean; canOpenWarehouse: boolean };
    expect([narrow.canOpenCustomer, narrow.canOpenWarehouse]).toEqual([false, false]);
  });
});

const page = (o: SalesOrder, over: Record<string, unknown> = {}) =>
  renderWired(<SalesOrderPage order={o} lines={{ kind: 'ok', lines: LINES, orderVersion: 1 }} fulfilAccess={null} viewerId={VIEWER} canOpenCustomer canOpenWarehouse {...over} />);
const row = (n: number) => screen.getAllByRole('row').find((r) => within(r).queryAllByRole('cell')[0]?.textContent === String(n))!;

describe('the order page renders (keys 40–44)', () => {
  it('title, facts, total via renderMoney; the status chip and the confirmed note', () => {
    page(order());
    expect(screen.getByRole('heading', { level: 1, name: 'SO-000123 — NW-01 — Northwind' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'NW-01 — Northwind' })).toHaveAttribute('href', '/customers/c1b2c3d4-0000-4000-8000-0000000000c1');
    expect(screen.getByRole('link', { name: 'Main warehouse' })).toHaveAttribute('href', '/warehouses/c1b2c3d4-0000-4000-8000-0000000000d1');
    expect(screen.getByText('1234.50 GBP')).toBeInTheDocument();
    expect(screen.getByText(SALES_ORDER_PAGE.confirmedNote)).toBeInTheDocument();
    expect(screen.getByText('Confirmed')).toBeInTheDocument();
    expect(screen.getByText(SALES_ORDER_PAGE.orderedOn)).toBeInTheDocument();
  });

  it('test 5 — created_by null → "Not recorded"; the viewer’s own order → "{name} (you)"', () => {
    const { unmount } = page(order({ created_by: null }));
    expect(screen.getByText('Not recorded')).toBeInTheDocument();
    unmount();
    page(order({ created_by: { id: VIEWER, display_name: 'Sam Rep' } }));
    expect(screen.getByText('Sam Rep (you)')).toBeInTheDocument();
  });

  it('a draft: no Ordered on, the draft note, the total note under the lines; no customer link without GetCustomer', () => {
    page(order({ status: 'draft', ordered_at: null }), { canOpenCustomer: false });
    expect(screen.queryByText(SALES_ORDER_PAGE.orderedOn)).toBeNull();
    expect(screen.getByText(SALES_ORDER_PAGE.draftNote)).toBeInTheDocument();
    expect(screen.getByText(SALES_ORDER_LINES.totalNote)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Northwind/ })).toBeNull();
    // S-2c: without GetCustomer the Customer field is the same "{code} — {name}", as plain text.
    expect(screen.getByText('NW-01 — Northwind', { selector: 'dd' })).toBeInTheDocument();
  });

  it('key 44 — a deleted draft: the banner with its date, no note, no lines section', () => {
    page(order({ status: 'draft', ordered_at: null, archived_at: '2026-03-05T09:00:00Z' }), { lines: null });
    expect(document.body.textContent).toContain(SALES_ORDER_PAGE.deletedBefore);
    expect(screen.queryByText(SALES_ORDER_PAGE.draftNote)).toBeNull();
    expect(screen.queryByRole('heading', { name: SALES_ORDER_LINES.heading })).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('lines: Line · Item · Ordered · Shipped so far · Still to ship · Unit price (GBP); each quantity with its item’s unit, spoken; price via renderMoney', () => {
    page(order());
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Line', 'Item', 'Ordered', 'Shipped so far', 'Still to ship', 'Unit price (GBP)']);
    const cells = within(row(3)).getAllByRole('cell');
    expect(cells.map((c) => shownText(c))).toEqual(['3', 'SKU-3 — Item 3', '5 KG', '2 KG', '3 KG', '19.99 GBP']);
    expect(within(row(1)).getAllByRole('cell')[2]!.querySelector('.visually-hidden')!.textContent).toBe('each');
    // F-0 test 1′ (R15-4): the code is shown but hidden from assistive technology, through the shared component.
    expect(within(row(1)).getAllByRole('cell')[2]!.querySelector('[aria-hidden="true"]')!.textContent).toBe('EA');
    expect(within(row(1)).getByRole('link', { name: 'SKU-1 — Item 1' })).toHaveAttribute('href', `/items/${ITEM_A}`);
  });

  it('test 4 — a cancelled order’s line shows still-to-ship 0 as served, never ordered − shipped', () => {
    const cancelled = [line(1, ITEM_A, { quantity: '5.000000', quantity_fulfilled: '2.000000', quantity_outstanding: '0.000000' })];
    page(order({ status: 'cancelled' }), { lines: { kind: 'ok', lines: cancelled, orderVersion: 1 } });
    expect(shownText(within(row(1)).getAllByRole('cell')[4]!)).toBe('0 EA');
    expect(screen.getByText(SALES_ORDER_PAGE.closedCancelled)).toBeInTheDocument();
  });

  it('no lines: the draft sentence on a draft, the other sentence otherwise', () => {
    const { unmount } = page(order({ status: 'draft', ordered_at: null }), { lines: { kind: 'ok', lines: [], orderVersion: 1 } });
    expect(screen.getByText(SALES_ORDER_LINES.empty)).toBeInTheDocument();
    unmount();
    page(order({ status: 'cancelled' }), { lines: { kind: 'ok', lines: [], orderVersion: 1 } });
    expect(screen.getByText(SALES_ORDER_LINES.emptyNotDraft)).toBeInTheDocument();
  });

  it('test 6 — Ship / Pick list link to the fulfil page; a plain click leaves the arrival target `order`', async () => {
    const href = `/sales-orders/${ORDER}/fulfil`;
    const { unmount } = page(order(), { fulfilAccess: 'pick-list' });
    expect(screen.getByRole('link', { name: 'Pick list' })).toHaveAttribute('href', href);
    expect(screen.queryByRole('link', { name: 'Ship' })).toBeNull();
    unmount();
    page(order(), { fulfilAccess: 'ship' });
    const ship = screen.getByRole('link', { name: 'Ship' });
    expect(screen.queryByRole('link', { name: 'Pick list' })).toBeNull();
    ship.addEventListener('click', (e) => e.preventDefault());
    await userEvent.setup().click(ship);
    expect(peekArrivalTarget(href)).toEqual({ kind: 'order' });
  });

  it('no fulfil link when the server said none', () => {
    page(order());
    expect(screen.queryByRole('link', { name: /^(Ship|Pick list)$/ })).toBeNull();
  });

  it('a 403 on the lines says which permission is missing', () => {
    page(order(), { lines: { kind: 'forbidden' } });
    expect(document.body.textContent).toContain(SALES_FORBIDDEN.before);
    expect(document.body.textContent).toContain('View sales orders');
  });

  it('a failed lines read: the region error; Retry re-reads the lines alone in the browser, then speaks the count', async () => {
    const calls = stubFetch([json(200, { items: [line(1, ITEM_A)], next_cursor: null, previous_cursor: null })]);
    page(order(), { lines: { kind: 'server-error' } });
    expect(screen.getByText(SALES_ORDER_LINES.loadFailed)).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(within(row(1)).getAllByRole('cell')[2]!.textContent).toContain('5'));
    expect(calls.map((c) => new URL(c.url, 'http://localhost').pathname)).toEqual([`/bff/api/sales-orders/${ORDER}/lines`]);
    await waitFor(() => expect(document.body.textContent).toContain(SALES_ORDER_LINES.count(1)));
  });
});

// S-2c (s3-s2c-ux-copy.md §3.2): the order page's <title> carries the customer as "{code} — {name}", like its h1.
describe('S-2c — the order page title', () => {
  it('generateMetadata titles the page "{number} — {code} — {name}"', async () => {
    v.codes = codesOf('owner');
    const meta = await generateMetadata({ params: Promise.resolve({ id: ORDER }) });
    expect(meta.title).toBe('SO-000123 — NW-01 — Northwind');
  });
});

// Sales S-4a (s4a-fe-lead-confirms.md Revision 1 — FINAL D-1, D-10 L-4; s4a-ux-copy.md F-A, T-1, T-2, T-32, T-33): the server
// computes `canEdit` on the first render and reads the editor's two loads, AFTER the lines: the live warehouses, then
// the order's customer's shipping addresses. Sales S-6a (s6-fe-lead-design.md Revision 1 — FINAL R1-3 D-2, R1-9 T-A37, T-A38;
// FE-R20): `canEdit` is now ORDER_EDIT_GATES alone and `canAddAddress` its own permission-only prop, so S-4a's T-2/T-32 and
// T-1's `canAddAddress` assertion moved on purpose (the reads still run only for a live draft).
describe('S-4a — the editor’s server half (canEdit, the two editor reads)', () => {
  const editAnswer = (o: SalesOrder) => (op: string): Answer => {
    if (op === 'ListWarehouses') return { kind: 'ok', body: { items: [{ id: 'w1', code: 'MAIN', name: 'Main warehouse', country_code: 'GB', archived_at: null }], next_cursor: null, previous_cursor: null } };
    if (op === 'ListCustomerAddresses') return { kind: 'ok', body: { items: [{ id: 'a1', kind: 'shipping', line: '1 High Street', city: 'Leeds', postal_code: 'LS1 1AA', country_code: 'GB' }], next_cursor: null, previous_cursor: null } };
    return defaultAnswer(o)(op);
  };
  const draftOrder = () => order({ status: 'draft', ordered_at: null });

  it('T-1 — a live draft and all four gates: canEdit, and the editor reads run after the lines, warehouses first (mut: read before the lines → red)', async () => {
    v.answer = editAnswer(draftOrder());
    const el = await route(codesOf('owner'));
    const props = el.props as { canEdit: boolean; edit: { warehouses: { kind: string }; addresses: { kind: string } } | null; canReadLines: boolean };
    expect(props.canEdit).toBe(true);
    expect(props.canReadLines).toBe(true);
    expect(props.edit!.warehouses.kind).toBe('ok');
    expect(props.edit!.addresses.kind).toBe('ok');
    const order_ = v.recorded.map((r) => r.op);
    expect(order_.slice(-3)).toEqual(['ListWarehouses', 'ListCustomerAddresses', 'ListAuditRecords']);
    expect(order_.indexOf('ListSalesOrderLines')).not.toBe(-1);
    expect(order_.indexOf('ListWarehouses')).toBeGreaterThan(order_.lastIndexOf('ListSalesOrderLines'));
    expect(v.recorded.find((r) => r.op === 'ListCustomerAddresses')!.params).toEqual(expect.objectContaining({ id: 'c1b2c3d4-0000-4000-8000-0000000000c1' }));
  });

  it('T-1/T-33 — missing any one of ORDER_EDIT_GATES: the read-only page, no editor read, no ST-4b (mut: drop a gate from the page\'s check → red; dropping ListCustomers from the constant is equivalent here, caught by order-save-wired\'s literal pin)', async () => {
    // The D-1 set as a literal, not ORDER_EDIT_GATES itself: a gate dropped from the constant must still be tested here.
    for (const operation of ['UpdateSalesOrder', 'ListCustomers', 'ListCustomerAddresses', 'ListWarehouses']) {
      v.recorded = [];
      v.answer = editAnswer(draftOrder());
      const code = gateCode(operation);
      const el = await route(codesOf('owner').filter((c) => c !== code));
      expect(el.type, operation).not.toBe(SalesOrderDenied);
      expect((el.props as { canEdit: boolean }).canEdit, operation).toBe(false);
      expect((el.props as { edit: unknown }).edit, operation).toBeNull();
      expect(ops().has('ListWarehouses') || ops().has('ListCustomerAddresses'), operation).toBe(false);
    }
  });

  it('T-A37 (S-4a T-2/T-32 moved, D-2) — canEdit is ORDER_EDIT_GATES alone: a confirmed order and a deleted draft get canEdit true, edit null and no editor read (mut: re-add the status half → red)', async () => {
    for (const o of [order({ status: 'confirmed' }), order({ status: 'draft', ordered_at: null, archived_at: '2026-03-05T09:00:00Z' })]) {
      v.recorded = [];
      v.answer = editAnswer(o);
      const el = await route(codesOf('owner'));
      expect((el.props as { canEdit: boolean }).canEdit).toBe(true);
      expect((el.props as { edit: unknown }).edit).toBeNull();
      expect(ops().has('ListWarehouses') || ops().has('ListCustomerAddresses')).toBe(false);
    }
  });

  it('T-A38 (S-4a T-1’s canAddAddress moved) — canAddAddress is permission-only, its own prop, present on a deleted draft (mut: compute it inside edit only → red)', async () => {
    const deleted = order({ status: 'draft', ordered_at: null, archived_at: '2026-03-05T09:00:00Z' });
    for (const o of [draftOrder(), deleted]) {
      v.recorded = [];
      v.answer = editAnswer(o);
      expect((await route(codesOf('owner'))).props).toEqual(expect.objectContaining({ canAddAddress: true }));
      v.answer = editAnswer(o);
      expect((await route(codesOf('owner').filter((c) => c !== gateCode('CreateCustomerAddress')))).props).toEqual(expect.objectContaining({ canAddAddress: false }));
      v.answer = editAnswer(o);
      expect((await route(codesOf('owner').filter((c) => c !== gateCode('GetCustomer')))).props).toEqual(expect.objectContaining({ canAddAddress: false }));
    }
  });

  it('T-A2 (server half) — canRestore is RESTORE_GATES alone: a sales_order.delete holder gets it on any order; a view-only seat does not', async () => {
    expect(gateCode('RestoreSalesOrder')).toBe('sales_order.delete');
    for (const o of [order({ status: 'draft', ordered_at: null, archived_at: '2026-03-05T09:00:00Z' }), order()]) {
      v.answer = editAnswer(o);
      expect((await route(codesOf('sales_rep'))).props).toEqual(expect.objectContaining({ canRestore: true }));
      v.answer = editAnswer(o);
      expect((await route(codesOf('owner').filter((c) => c !== 'sales_order.delete'))).props).toEqual(expect.objectContaining({ canRestore: false }));
    }
  });

  it('T-B1 (server half) — canDelete is DELETE_GATES alone: a sales_order.delete holder gets it on any order; a seat without the code does not', async () => {
    expect(gateCode('DeleteSalesOrder')).toBe('sales_order.delete');
    for (const o of [order({ status: 'draft', ordered_at: null, archived_at: '2026-03-05T09:00:00Z' }), draftOrder(), order()]) {
      v.answer = editAnswer(o);
      expect((await route(codesOf('sales_rep'))).props).toEqual(expect.objectContaining({ canDelete: true }));
      v.answer = editAnswer(o);
      expect((await route(codesOf('owner').filter((c) => c !== 'sales_order.delete'))).props).toEqual(expect.objectContaining({ canDelete: false }));
    }
  });

  it('a 401 on an editor read → the session-ended notice (the page’s rule); any other failure crosses as that field’s load (F-C)', async () => {
    v.answer = (op) => (op === 'ListCustomerAddresses' ? { kind: 'forbidden' } : op === 'ListWarehouses' ? { kind: 'server-error' } : editAnswer(draftOrder())(op));
    const el = await route(codesOf('owner'));
    const edit = (el.props as { edit: { warehouses: { kind: string }; addresses: { kind: string } } }).edit;
    expect([edit.warehouses.kind, edit.addresses.kind]).toEqual(['server-error', 'forbidden']);
    v.recorded = [];
    v.answer = (op) => (op === 'ListWarehouses' ? { kind: 'session-ended' } : editAnswer(draftOrder())(op));
    await expect(route(codesOf('owner'))).rejects.toBeInstanceOf(Redirected);
  });
});

// Sales S-4b1 T-2's server half (s4b-fe-lead-confirms.md Revision 1 — FINAL F-2 item 2): `canAddLine` / `canEditLine` are
// decided on the server from LINE_ADD_GATES / LINE_EDIT_GATES alone (never from ORDER_GATES, never from the lines read).
describe('S-4b1 — the line flags’ server half (T-2)', () => {
  const lineAnswer = (o: SalesOrder) => (op: string): Answer => {
    if (op === 'ListWarehouses') return { kind: 'ok', body: { items: [{ id: 'w1', code: 'MAIN', name: 'Main warehouse', country_code: 'GB', archived_at: null }], next_cursor: null, previous_cursor: null } };
    if (op === 'ListCustomerAddresses') return { kind: 'ok', body: { items: [], next_cursor: null, previous_cursor: null } };
    return defaultAnswer(o)(op);
  };
  const flags = (el: ReactElement) => {
    const p = el.props as { canAddLine: boolean; canEditLine: boolean };
    return { canAddLine: p.canAddLine, canEditLine: p.canEditLine };
  };

  it('T-2 — a full editor gets both flags; a role lacking only sales_order.edit gets neither (mut: decide from ORDER_GATES → red)', async () => {
    v.answer = lineAnswer(order({ status: 'draft', ordered_at: null }));
    expect(flags(await route(codesOf('owner')))).toEqual({ canAddLine: true, canEditLine: true });
    const noEdit = codesOf('owner').filter((c) => c !== 'sales_order.edit');
    expect(flags(await route(noEdit))).toEqual({ canAddLine: false, canEditLine: false });
  });

  it('T-2 — the flags do not depend on the lines read (mut: decide the flag on lines-read success → red)', async () => {
    const o = order({ status: 'draft', ordered_at: null });
    v.answer = (op) => (op === 'ListSalesOrderLines' ? { kind: 'server-error' } : lineAnswer(o)(op));
    expect(flags(await route(codesOf('owner')))).toEqual({ canAddLine: true, canEditLine: true });
  });
});

// Sales S-4b2 T-2′'s server half (s4b-fe-lead-confirms.md FINAL F-3 items 1, 3): `canDeleteLine` / `canRestoreLine` come from
// LINE_DELETE_GATES / LINE_RESTORE_GATES alone; the Deleted lines reading is made only for a Restore holder whose live lines read ok.
describe('S-4b2 — the delete/restore flags’ server half and the deleted read (T-2′)', () => {
  const lineAnswer = (o: SalesOrder) => (op: string): Answer => {
    if (op === 'ListWarehouses') return { kind: 'ok', body: { items: [{ id: 'w1', code: 'MAIN', name: 'Main warehouse', country_code: 'GB', archived_at: null }], next_cursor: null, previous_cursor: null } };
    if (op === 'ListCustomerAddresses') return { kind: 'ok', body: { items: [], next_cursor: null, previous_cursor: null } };
    return defaultAnswer(o)(op);
  };
  const flags = (el: ReactElement) => {
    const p = el.props as { canDeleteLine: boolean; canRestoreLine: boolean; deletedLines: unknown };
    return { canDeleteLine: p.canDeleteLine, canRestoreLine: p.canRestoreLine, read: p.deletedLines !== null };
  };

  it('T-2′ — a full editor gets both flags and a deleted reading; without sales_order.edit, neither and no reading (mut: decide Delete from ORDER_GATES → red)', async () => {
    v.answer = lineAnswer(order({ status: 'draft', ordered_at: null }));
    expect(flags(await route(codesOf('owner')))).toEqual({ canDeleteLine: true, canRestoreLine: true, read: true });
    const noEdit = codesOf('owner').filter((c) => c !== 'sales_order.edit');
    expect(flags(await route(noEdit))).toEqual({ canDeleteLine: false, canRestoreLine: false, read: false });
  });

  it('T-2′ — the flags do not depend on the lines read; a failed live lines read makes no deleted read (mut: read deleted lines on failed live lines → red)', async () => {
    const o = order({ status: 'draft', ordered_at: null });
    v.answer = (op) => (op === 'ListSalesOrderLines' ? { kind: 'server-error' } : lineAnswer(o)(op));
    expect(flags(await route(codesOf('owner')))).toEqual({ canDeleteLine: true, canRestoreLine: true, read: false });
  });
});

// Shipments F-1b test 40′ (f1-fe-lead-design.md D-7, §5.2, Revision 1 — FINAL R-7; UX key 71): the Shipments section's server
// half. Its first page is read LAST, only when the first reading is live and not a draft and the viewer may use
// ListFulfilments (A-20: absent, not fetched, otherwise), with this order's id as its one fixed filter (R10-4); rows cross as
// `ShipmentRow` (42′: never with their lines); `canOpenShipment` is SHIPMENT_GATES.every(viewerMay).
describe('Shipments F-1b — the Shipments section’s first read (test 40′)', () => {
  const fulfilmentsReads = () => v.recorded.filter((r) => r.op === 'ListFulfilments');
  const props = (el: ReactElement) => el.props as { shipments: { kind: string; items?: Record<string, unknown>[] } | null; canOpenShipment: boolean };

  it('40′ — a confirmed order and a ListFulfilments holder: one read, last but the History, query sales_order_id = the order’s id only; rows cross as ShipmentRow; canOpenShipment', async () => {
    const el = await route(codesOf('owner'));
    expect(fulfilmentsReads().map((r) => r.query)).toEqual([`sales_order_id=${ORDER}`]);
    expect(v.recorded.slice(-2).map((r) => r.op)).toEqual(['ListFulfilments', 'ListAuditRecords']);
    const p = props(el);
    expect(p.shipments!.kind).toBe('ok');
    // 42′: the section's props hold no `lines` key (plant: pass raw rows → red).
    expect(Object.keys(p.shipments!.items![0]!).sort()).toEqual(['customer', 'fulfilment_number', 'id', 'line_count', 'sales_order', 'shipped_at', 'shipped_by', 'warehouse']);
    expect(p.shipments!.items![0]!.line_count).toBe(2);
    expect(p.canOpenShipment).toBe(true);
  });

  // Plant: read on a draft (drop `order.status !== 'draft'`) → red.
  it('40′ — read on a confirmed, partly shipped, fully shipped and cancelled order; never on a draft or a deleted draft (shipments null)', async () => {
    for (const status of ['confirmed', 'partially_fulfilled', 'fulfilled', 'cancelled']) {
      v.recorded = [];
      v.answer = defaultAnswer(order({ status }));
      const el = await route(codesOf('owner'));
      expect(fulfilmentsReads(), status).toHaveLength(1);
      expect(props(el).shipments, status).not.toBeNull();
    }
    for (const o of [order({ status: 'draft', ordered_at: null }), order({ status: 'draft', ordered_at: null, archived_at: '2026-03-05T09:00:00Z' })]) {
      v.recorded = [];
      v.answer = defaultAnswer(o);
      const el = await route(codesOf('owner'));
      expect(fulfilmentsReads(), `${o.status} ${o.archived_at}`).toEqual([]);
      expect(props(el).shipments, `${o.status} ${o.archived_at}`).toBeNull();
    }
  });

  // Plant: read without the permission (drop `viewerMay('ListFulfilments', codes)`) → red.
  it('40′ — without fulfilment.view: not read, shipments null, canOpenShipment false; the default sales_rep and viewer get the read', async () => {
    const el = await route(codesOf('owner').filter((c) => c !== 'fulfilment.view'));
    expect(fulfilmentsReads()).toEqual([]);
    expect(props(el).shipments).toBeNull();
    expect(props(el).canOpenShipment).toBe(false);
    for (const name of ['sales_rep', 'viewer']) {
      v.recorded = [];
      const p = props(await route(codesOf(name)));
      expect(fulfilmentsReads(), name).toHaveLength(1);
      expect(p.canOpenShipment, name).toBe(true);
    }
  });

  it('40′ — a 401 on the read → the session-ended notice returning to the order page; any other failure crosses as the section’s own load (no throw)', async () => {
    v.answer = (op) => (op === 'ListFulfilments' ? { kind: 'session-ended' } : defaultAnswer(order())(op));
    const err = await route(codesOf('owner')).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Redirected);
    expect(new URL((err as Redirected).to, 'https://x.invalid').searchParams.get('return_to')).toBe(`/sales-orders/${ORDER}`);
    for (const kind of ['forbidden', 'server-error', 'unreachable'] as const) {
      v.answer = (op) => (op === 'ListFulfilments' ? { kind } : defaultAnswer(order())(op));
      expect(props(await route(codesOf('owner'))).shipments, kind).toEqual({ kind });
    }
  });

  // 40′ (D-1: the design names an order page client-props key pin; none existed, so F-1b writes one).
  it('40′ — the client props are exactly these keys, the section’s two and the History last', async () => {
    const el = await route(codesOf('owner'));
    expect(Object.keys(el.props as object)).toEqual(['order', 'lines', 'fulfilAccess', 'viewerId', 'canOpenCustomer', 'canOpenWarehouse', 'canReadLines', 'canEdit', 'canAddLine', 'canEditLine', 'edit', 'canAddAddress', 'canDeleteLine', 'canRestoreLine', 'deletedLines', 'canCancel', 'canConfirm', 'canRestore', 'canDelete', 'shipments', 'canOpenShipment', 'history']);
  });
});
