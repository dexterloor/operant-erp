import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import type { ReactElement, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BffProvider } from '@/app/(app)/BffProvider';
import { TooltipProvider } from '@/components/ui/Tooltip';
import type { SalesOrder } from '@/lib/api/sales';
import { addressedParty, partyKey } from '@/lib/bff/paths';
import type { SalesOrdersLoad } from '@/lib/sales/orders';
import { SID, TZ, held, json, page, stubFetch, type Recorded } from '../wired/harness';

// `/sales-orders?customer_id=…`, the register for one customer (party-documents design). The rule every test here serves: no path may
// show other customers' orders under one customer's heading. The page's half runs the REAL loaders over a recording server read; the
// list's half runs them over the browser transport, and every request is read off the wire.

const nav = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
  useRouter: () => ({ replace: nav.replace }),
  usePathname: () => '/sales-orders',
}));
vi.mock('next/link', () => import('../wired/linkStub'));
const v = vi.hoisted(() => ({ codes: [] as string[], reads: [] as string[], list: undefined as unknown, customer: undefined as unknown }));
vi.mock('@/app/(app)/currentViewer', async (actual) => ({
  ...(await actual<typeof import('@/app/(app)/currentViewer')>()),
  currentViewer: async () => ({ session: { sid: 's' }, viewer: { id: 'v', permissionCodes: v.codes } }),
}));
vi.mock('@/lib/bff/server/reads', () => ({
  serverRead: () => async (op: string, req: { params?: { id?: string }; query?: URLSearchParams } = {}) => {
    v.reads.push([op, req.params?.id, req.query?.toString()].filter((x) => x !== undefined).join(' '));
    return op === 'ListSalesOrders' ? v.list : v.customer;
  },
}));

const { default: Page } = await import('@/app/(app)/sales-orders/page');
const { SalesOrdersList } = await import('@/app/(app)/sales-orders/SalesOrdersList');
const { SalesOrdersUnknownFilter } = await import('@/app/(app)/sales-orders/SalesOrderStates');
const { FilteredView } = await import('@/app/(app)/FilteredView');
const { sessionEndedPath } = await import('@/app/(app)/currentViewer');

const A = 'c1b2c3d4-0000-4000-8000-0000000000a1';
const B = 'c1b2c3d4-0000-4000-8000-0000000000b2';
const ACME = { code: 'C-001', name: 'Acme' };
const VIEW = ['sales_order.view', 'inventory_item.view', 'customer.view'];
const so = (n: number, status = 'confirmed', customer = { id: A, ...ACME }): SalesOrder => ({
  id: `d1b2c3d4-0000-4000-8000-${String(n).padStart(12, '0')}`,
  version: 1,
  order_number: `SO-${String(n).padStart(6, '0')}`,
  status,
  customer,
  warehouse: { id: 'c1b2c3d4-0000-4000-8000-0000000000c3', name: 'Main' },
  currency_code: 'GBP',
  total_amount: '10.0000',
  ordered_at: status === 'draft' ? null : '2026-03-04T11:00:00Z',
  created_by: null,
  ship_to_line: '1 High Street',
  ship_to_city: 'Leeds',
  ship_to_postal_code: 'LS1 1AA',
  ship_to_country_code: 'GB',
  archived_at: null,
});
const ok = (items: SalesOrder[], over: Partial<Extract<SalesOrdersLoad, { kind: 'ok' }>> = {}): SalesOrdersLoad => ({ kind: 'ok', items, nextCursor: null, previousCursor: null, tenantHasRows: true, ...over });
const PARTY = { id: A, customer: { ...ACME, archived: false } };

type Query = Record<string, string | string[] | undefined>;
type El = ReactElement<Record<string, unknown>>;
const open = async (query: Query = {}) => (await Page({ searchParams: Promise.resolve(query) })) as El;
const inside = (el: El) => {
  expect(el.type).toBe(FilteredView);
  return el.props.children as El;
};
const wrap = (el: ReactNode) => (
  <TooltipProvider>
    <BffProvider session={{ sid: SID, tz: TZ }} reload={() => {}}>
      {el}
    </BffProvider>
  </TooltipProvider>
);
const h1 = () => screen.getByRole('heading', { level: 1 });
const button = (name: string) => screen.getByRole('button', { name });
const pressed = (name: string) => waitFor(() => expect(button(name)).toHaveAttribute('aria-pressed', 'true'));
const region = () => h1().closest('section')!.querySelector<HTMLElement>(':scope > [role="status"]')!;
const queries = (calls: readonly Recorded[]) => calls.map((c) => Object.fromEntries(new URL(c.url, 'http://localhost').searchParams));

beforeEach(() => {
  v.codes = VIEW;
  v.reads = [];
  v.list = { kind: 'ok', body: page([so(1)]) };
  v.customer = { kind: 'ok', body: { id: A, ...ACME, archived_at: null, country_code: 'GB', payment_terms_days: 30 } };
});
afterEach(() => {
  vi.unstubAllGlobals();
  nav.replace.mockReset();
});

describe('the customer an address names', () => {
  it.each<[string, Query, ReturnType<typeof addressedParty>]>([
    ['nothing', {}, { kind: 'none' }],
    ['a record id', { customer_id: A }, { kind: 'party', id: A }],
    ['a record id and a status', { customer_id: A, status: 'draft' }, { kind: 'party', id: A }],
    ['empty', { customer_id: '' }, { kind: 'invalid' }],
    ['malformed', { customer_id: 'acme' }, { kind: 'invalid' }],
    ['upper case', { customer_id: A.toUpperCase() }, { kind: 'invalid' }],
    ['repeated', { customer_id: [A, A] }, { kind: 'invalid' }],
    ['with the Archived view, which the server refuses', { customer_id: A, archived: 'true' }, { kind: 'invalid' }],
    ['the Archived view alone', { archived: 'true' }, { kind: 'none' }],
    ['another parameter', { supplier_id: A }, { kind: 'none' }],
  ])('%s', (_, query, want) => {
    expect(addressedParty(query, 'customer_id')).toEqual(want);
  });

  it('two customers, none and an unusable value have four keys', () => {
    expect(new Set([partyKey({ kind: 'none' }), partyKey({ kind: 'invalid' }), partyKey({ kind: 'party', id: A }), partyKey({ kind: 'party', id: B })]).size).toBe(4);
  });
});

describe('/sales-orders?customer_id — the page', () => {
  it.each<[string, Query]>([
    ['malformed', { customer_id: 'acme' }],
    ['empty', { customer_id: '' }],
    ['repeated', { customer_id: [A, B] }],
    ['with archived=true', { customer_id: A, archived: 'true' }],
  ])('%s: nothing is read, and the page offers the whole list', async (_, query) => {
    const el = inside(await open(query));
    expect(el.type).toBe(SalesOrdersUnknownFilter);
    expect(v.reads).toEqual([]);
    const { container } = render(el);
    expect(h1()).toHaveAttribute('tabindex', '-1');
    expect(screen.getByText("This link asks for a filter we don't recognise.")).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Show all sales orders' })).toHaveAttribute('href', '/sales-orders');
    expect((await axe.run(container, { rules: { region: { enabled: false } } })).violations).toEqual([]);
  });

  it('the first read carries the customer and the status, and nothing else; the name is read beside it', async () => {
    await open({ customer_id: A });
    await open({ customer_id: A, status: 'draft' });
    expect(v.reads).toEqual([`ListSalesOrders status=open&customer_id=${A}`, `GetCustomer ${A}`, `ListSalesOrders status=draft&customer_id=${A}`, `GetCustomer ${A}`]);
  });

  it('only the id, the code, the name and whether they are archived reach the browser', async () => {
    expect(inside(await open({ customer_id: A })).props.party).toEqual({ id: A, customer: { code: 'C-001', name: 'Acme', archived: false } });
  });

  it('without customer.view the customer is not read, and the list still shows, for one customer', async () => {
    v.codes = ['sales_order.view'];
    const el = await open({ customer_id: A });
    expect(v.reads).toEqual([`ListSalesOrders status=open&customer_id=${A}`]);
    render(wrap(el));
    expect(h1()).toHaveTextContent(/^Sales orders for one customer$/);
    expect(screen.getByText('SO-000001')).toBeInTheDocument();
  });

  it.each([['not-found'], ['forbidden'], ['server-error'], ['unreachable']])('a name read answered %s: the list still shows, for one customer', async (kind) => {
    v.customer = { kind };
    render(wrap(await open({ customer_id: A })));
    expect(h1()).toHaveTextContent(/^Sales orders for one customer$/);
    expect(screen.getByText('SO-000001')).toBeInTheDocument();
  });

  // A code can be used again after its customer is archived, so two customers' headings could otherwise read the same.
  it('an archived customer: the heading says so, with no further read', async () => {
    v.customer = { kind: 'ok', body: { id: A, ...ACME, archived_at: '2026-03-04T11:00:00Z' } };
    render(wrap(await open({ customer_id: A })));
    expect(h1()).toHaveTextContent(/^Sales orders for C-001 — Acme \(archived\)$/);
    expect(v.reads).toHaveLength(2);
  });

  it("another customer's answer is not used for the heading", async () => {
    v.customer = { kind: 'ok', body: { id: B, code: 'C-002', name: 'Bolt', archived_at: null } };
    expect(inside(await open({ customer_id: A })).props.party).toEqual({ id: A, customer: null });
  });

  it('a session that ends in either read returns to the whole filtered address', async () => {
    const query = { customer_id: A, status: 'draft' };
    const to = sessionEndedPath('/sales-orders', query);
    expect(new URL(to, 'https://x.invalid').searchParams.get('return_to')).toBe(`/sales-orders?customer_id=${A}&status=draft`);
    v.customer = { kind: 'session-ended' };
    await expect(open(query)).rejects.toThrow(`redirect ${to}`);
    v.customer = { kind: 'ok', body: { id: A, ...ACME, archived_at: null } };
    v.list = { kind: 'session-ended' };
    await expect(open(query)).rejects.toThrow(`redirect ${to}`);
  });

  it('the status is not in the key: a status press keeps the list and the focus (mut: add the status to the key → red)', async () => {
    const first = await open({ customer_id: A });
    const { rerender } = render(wrap(first));
    act(() => button('Draft').focus());
    const kept = button('Draft');
    v.list = { kind: 'ok', body: page([]) };
    const next = await open({ customer_id: A, status: 'draft' });
    expect(next.props.filterKey).toBe(first.props.filterKey);
    rerender(wrap(next));
    expect(kept).toHaveFocus();
    expect(screen.getByText('SO-000001')).toBeInTheDocument();
  });

  it('another customer, then none: only the new rows, the new heading, and focus on it (mut: one key for every filter → red)', async () => {
    const { rerender } = render(wrap(await open({ customer_id: A })));
    expect(document.body).toHaveFocus();
    v.list = { kind: 'ok', body: page([so(2, 'confirmed', { id: B, code: 'C-002', name: 'Acme' })]) };
    v.customer = { kind: 'ok', body: { id: B, code: 'C-002', name: 'Acme', archived_at: null } };
    rerender(wrap(await open({ customer_id: B })));
    expect(h1()).toHaveTextContent(/^Sales orders for C-002 — Acme$/);
    expect(h1()).toHaveFocus();
    expect(screen.queryByText('SO-000001')).toBeNull();
    expect(screen.getByText('SO-000002')).toBeInTheDocument();
    act(() => button('Draft').focus());
    v.list = { kind: 'ok', body: page([so(3)]) };
    rerender(wrap(await open()));
    expect(h1()).toHaveTextContent(/^Sales orders$/);
    expect(h1()).toHaveFocus();
    expect(screen.queryByText('SO-000002')).toBeNull();
    expect(screen.getByText('SO-000003')).toBeInTheDocument();
  });

  it('from an unusable address to the whole list: focus on the heading (mut: the unknown page outside the wrapper → red)', async () => {
    const { rerender } = render(wrap(await open({ customer_id: 'acme' })));
    expect(document.body).toHaveFocus();
    rerender(wrap(await open()));
    expect(screen.getByText('SO-000001')).toBeInTheDocument();
    expect(h1()).toHaveFocus();
  });
});

describe('/sales-orders?customer_id — every later read', () => {
  const settled = async (n: number, calls: Recorded[]) => waitFor(() => expect(calls).toHaveLength(n), { timeout: 2000 });

  it('status, search, Clear search, Next and Previous all carry the customer (mut: drop the filter from the list’s load → red)', async () => {
    const calls = stubFetch([
      json(200, page([so(11, 'draft')], { next_cursor: 'n1' })),
      json(200, page([so(12, 'draft')], { previous_cursor: 'p1' })),
      json(200, page([so(11, 'draft')], { next_cursor: 'n1' })),
      json(200, page([], { tenant_has_rows: true })),
      json(200, page([so(11, 'draft')])),
    ]);
    const u = userEvent.setup();
    render(wrap(<SalesOrdersList initial={ok([so(1)])} rowLinks party={PARTY} />));
    await u.click(button('Draft'));
    await pressed('Draft');
    await u.click(button('Next'));
    await screen.findByText('SO-000012');
    expect(region()).toHaveTextContent('1 sales order for C-001 — Acme shown, SO-000012.');
    await u.click(button('Previous'));
    await screen.findByText('SO-000011');
    await u.type(screen.getByRole('searchbox'), 'so-9');
    await settled(4, calls);
    await screen.findByText('No draft order for C-001 — Acme has a number starting with “SO-9”.', { selector: 'p' });
    await u.click(button('Clear search'));
    await screen.findByText('SO-000011');
    expect(queries(calls)).toEqual([
      { status: 'draft', customer_id: A },
      { status: 'draft', customer_id: A, after: 'n1' },
      { status: 'draft', customer_id: A, before: 'p1' },
      { status: 'draft', customer_id: A, q: 'SO-9' },
      { status: 'draft', customer_id: A },
    ]);
  });

  it('Retry after a failed first load and after a failed status press, and Back to the first page, carry it too', async () => {
    const calls = stubFetch([json(200, page([so(1)], { next_cursor: 'n1' })), json(500, {}), json(200, page([so(11, 'draft')], { next_cursor: 'n2' })), json(200, page([], { previous_cursor: 'p1' })), json(200, page([so(11, 'draft')]))]);
    const u = userEvent.setup();
    render(wrap(<SalesOrdersList initial={{ kind: 'server-error' }} rowLinks party={PARTY} />));
    expect(h1()).toHaveTextContent(/^Sales orders for C-001 — Acme$/);
    expect(screen.getByRole('link', { name: 'Show all sales orders' })).toBeInTheDocument();
    await u.click(button('Retry'));
    await screen.findByText('SO-000001');
    await u.click(button('Draft'));
    await screen.findByRole('button', { name: 'Retry' });
    // The press failed: the rows, the pressed status and the heading are still the ones that were read.
    expect(button('Open')).toHaveAttribute('aria-pressed', 'true');
    expect(nav.replace).not.toHaveBeenCalled();
    await u.click(button('Retry'));
    await screen.findByText('SO-000011');
    await u.click(button('Next'));
    await u.click(await screen.findByRole('button', { name: 'Back to the first page' }));
    await screen.findByText('SO-000011');
    expect(queries(calls)).toEqual([
      { status: 'open', customer_id: A },
      { status: 'draft', customer_id: A },
      { status: 'draft', customer_id: A },
      { status: 'draft', customer_id: A, after: 'n2' },
      { status: 'draft', customer_id: A },
    ]);
  });

  it('a status press writes the customer and the status; the default status, the customer alone (mut: drop `kept` → red)', async () => {
    stubFetch([json(200, page([])), json(200, page([]))]);
    const u = userEvent.setup();
    render(wrap(<SalesOrdersList initial={ok([so(1)])} rowLinks party={PARTY} />));
    await u.click(button('Draft'));
    await pressed('Draft');
    await u.click(button('Open'));
    await pressed('Open');
    expect(nav.replace.mock.calls).toEqual([
      [`/sales-orders?customer_id=${A}&status=draft`, { scroll: false }],
      [`/sales-orders?customer_id=${A}`, { scroll: false }],
    ]);
  });
});

describe('/sales-orders?customer_id — leaving the filter', () => {
  it('after Show all is pressed, a late status answer writes no address (mut: drop the `leaving` check → red)', async () => {
    const late = held();
    const calls = stubFetch([late.reply]);
    const u = userEvent.setup();
    render(wrap(<SalesOrdersList initial={ok([so(1)])} rowLinks party={PARTY} />));
    await u.click(button('Draft'));
    await waitFor(() => expect(calls).toHaveLength(1));
    await u.click(screen.getByRole('link', { name: 'Show all sales orders' }));
    await act(async () => late.release(json(200, page([so(11, 'draft')]))));
    await screen.findByText('SO-000011');
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it('opening Show all in a new tab is not leaving: the address is still written', async () => {
    const late = held();
    const calls = stubFetch([late.reply]);
    const u = userEvent.setup();
    render(wrap(<SalesOrdersList initial={ok([so(1)])} rowLinks party={PARTY} />));
    await u.click(button('Draft'));
    await waitFor(() => expect(calls).toHaveLength(1));
    await u.keyboard('{Meta>}');
    await u.click(screen.getByRole('link', { name: 'Show all sales orders' }));
    await u.keyboard('{/Meta}');
    await act(async () => late.release(json(200, page([so(11, 'draft')]))));
    await screen.findByText('SO-000011');
    expect(nav.replace).toHaveBeenCalledTimes(1);
  });

  it('once the list has gone, a late answer writes nothing', async () => {
    const late = held();
    const calls = stubFetch([late.reply]);
    const u = userEvent.setup();
    const { unmount } = render(wrap(<SalesOrdersList initial={ok([so(1)])} rowLinks party={PARTY} />));
    await u.click(button('Draft'));
    await waitFor(() => expect(calls).toHaveLength(1));
    unmount();
    await act(async () => {
      late.release(json(200, page([so(11, 'draft')])));
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(nav.replace).not.toHaveBeenCalled();
  });
});

describe('/sales-orders?customer_id — the words', () => {
  const CAPTIONS = { open: 'Ordered longest ago first', draft: 'Lowest order number first', fulfilled: 'Ordered longest ago first', cancelled: 'Lowest order number first' } as const;
  it.each([
    ['open', CAPTIONS.open, 'No open sales orders for C-001 — Acme.'],
    ['draft', CAPTIONS.draft, 'No draft sales orders for C-001 — Acme.'],
    ['fulfilled', CAPTIONS.fulfilled, 'No fully shipped sales orders for C-001 — Acme.'],
    ['cancelled', CAPTIONS.cancelled, 'No cancelled sales orders for C-001 — Acme.'],
  ] as const)('%s: its order line, and an empty state that names the customer and offers no create', (segment, caption, empty) => {
    render(wrap(<SalesOrdersList initial={ok([], { tenantHasRows: false })} initialSegment={segment} rowLinks canCreate party={PARTY} />));
    expect(screen.getByText(caption, { selector: 'p' })).toBeInTheDocument();
    expect(screen.getByText(empty)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /new|create/i })).toBeNull();
  });

  it('the whole register keeps its own order lines', () => {
    render(wrap(<SalesOrdersList initial={ok([so(21, 'fulfilled')])} initialSegment="fulfilled" rowLinks />));
    expect(screen.getByText('Lowest order number first', { selector: 'p' })).toBeInTheDocument();
  });

  it('a name that already ends a sentence gets no second full stop; no name says "this customer"', () => {
    const { unmount } = render(wrap(<SalesOrdersList initial={ok([])} rowLinks party={{ id: A, customer: { code: 'C-9', name: 'Demo Co.', archived: false } }} />));
    expect(screen.getByText('No open sales orders for C-9 — Demo Co.')).toBeInTheDocument();
    unmount();
    render(wrap(<SalesOrdersList initial={ok([])} rowLinks party={{ id: A, customer: null }} />));
    expect(screen.getByText('No open sales orders for this customer.')).toBeInTheDocument();
  });

  it('a status press speaks the customer', async () => {
    stubFetch([json(200, page([so(11, 'draft'), so(12, 'draft')]))]);
    const u = userEvent.setup();
    render(wrap(<SalesOrdersList initial={ok([so(1)])} rowLinks party={PARTY} />));
    await u.click(button('Draft'));
    await waitFor(() => expect(region()).toHaveTextContent('2 draft sales orders for C-001 — Acme shown.'));
  });

  it('Archived and New sales order are absent; without a customer they are there', () => {
    const { unmount } = render(wrap(<SalesOrdersList initial={ok([so(1)])} rowLinks canCreate party={PARTY} />));
    expect(screen.queryByRole('button', { name: 'Archived' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'New sales order' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Show all sales orders' })).toHaveAttribute('href', '/sales-orders');
    unmount();
    render(wrap(<SalesOrdersList initial={ok([so(1)])} rowLinks canCreate />));
    expect(button('Archived')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'New sales order' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Show all sales orders' })).toBeNull();
  });

  it('told to open the Archived view, a register for one customer still opens live (mut: leave the Archived view on → red)', () => {
    render(wrap(<SalesOrdersList initial={ok([so(1)])} rowLinks initialArchived party={PARTY} />));
    expect(button('Draft')).toBeInTheDocument();
  });

  it('no accessibility violation', async () => {
    const { container } = render(wrap(<SalesOrdersList initial={ok([so(1)], { nextCursor: 'n1' })} rowLinks party={PARTY} />));
    expect(within(container).getByRole('table')).toBeInTheDocument();
    expect((await axe.run(container, { rules: { region: { enabled: false } } })).violations).toEqual([]);
  });
});
