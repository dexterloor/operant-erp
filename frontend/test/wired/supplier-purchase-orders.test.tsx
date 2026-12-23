import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import type { ReactElement, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BffProvider } from '@/app/(app)/BffProvider';
import { TooltipProvider } from '@/components/ui/Tooltip';
import type { PurchaseOrder } from '@/lib/api/purchasing';
import type { PurchaseOrdersLoad } from '@/lib/purchasing/load';
import { SID, TZ, held, json, page, stubFetch, type Recorded } from './harness';

// `/purchase-orders?supplier_id=…`, the register for one supplier (party-documents design; the sales orders twin is
// `test/sales/customer-sales-orders.test.tsx`, which also tests the address parser). The rule every test here serves: no path may
// show other suppliers' orders under one supplier's heading. The page's half runs the REAL loaders over a recording server read; the
// list's half runs them over the browser transport, and every request is read off the wire.

const nav = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
  useRouter: () => ({ replace: nav.replace }),
  usePathname: () => '/purchase-orders',
}));
vi.mock('next/link', () => import('./linkStub'));
const v = vi.hoisted(() => ({ codes: [] as string[], reads: [] as string[], list: undefined as unknown, supplier: undefined as unknown }));
vi.mock('@/app/(app)/currentViewer', async (actual) => ({
  ...(await actual<typeof import('@/app/(app)/currentViewer')>()),
  currentViewer: async () => ({ session: { sid: 's' }, viewer: { id: 'v', permissionCodes: v.codes } }),
}));
vi.mock('@/lib/bff/server/reads', () => ({
  serverRead: () => async (op: string, req: { params?: { id?: string }; query?: URLSearchParams } = {}) => {
    v.reads.push([op, req.params?.id, req.query?.toString()].filter((x) => x !== undefined).join(' '));
    return op === 'ListPurchaseOrders' ? v.list : v.supplier;
  },
}));

const { default: Page } = await import('@/app/(app)/purchase-orders/page');
const { PurchaseOrdersList } = await import('@/app/(app)/purchase-orders/PurchaseOrdersList');
const { PurchaseOrdersUnknownFilter } = await import('@/app/(app)/purchase-orders/PurchaseOrderStates');
const { FilteredView } = await import('@/app/(app)/FilteredView');
const { sessionEndedPath } = await import('@/app/(app)/currentViewer');

const A = 'c1b2c3d4-0000-4000-8000-0000000000a1';
const B = 'c1b2c3d4-0000-4000-8000-0000000000b2';
const ACME = { code: 'S-001', name: 'Acme' };
const VIEW = ['purchase_order.view', 'supplier.view'];
const po = (n: number, status = 'ordered', supplier = { id: A, name: ACME.name }): PurchaseOrder => ({
  id: `d1b2c3d4-0000-4000-8000-${String(n).padStart(12, '0')}`,
  order_number: `PO-${String(n).padStart(6, '0')}`,
  status,
  supplier,
  warehouse: { id: 'c1b2c3d4-0000-4000-8000-0000000000c3', name: 'Main' },
  currency_code: 'GBP',
  total_amount: '10.0000',
  ordered_at: status === 'draft' ? null : '2026-03-04T11:00:00Z',
  expected_at: null,
  created_by: null,
  archived_at: null,
  version: 1,
});
const ok = (items: PurchaseOrder[], over: Partial<Extract<PurchaseOrdersLoad, { kind: 'ok' }>> = {}): PurchaseOrdersLoad => ({ kind: 'ok', items, nextCursor: null, previousCursor: null, tenantHasRows: true, ...over });
const PARTY = { id: A, supplier: { ...ACME, archived: false } };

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
  v.list = { kind: 'ok', body: page([po(1)]) };
  v.supplier = { kind: 'ok', body: { id: A, ...ACME, archived_at: null, country_code: 'GB', payment_terms_days: 30 } };
});
afterEach(() => {
  vi.unstubAllGlobals();
  nav.replace.mockReset();
});

describe('/purchase-orders?supplier_id — the page', () => {
  it.each<[string, Query]>([
    ['malformed', { supplier_id: 'acme' }],
    ['empty', { supplier_id: '' }],
    ['repeated', { supplier_id: [A, B] }],
    ['with archived=true', { supplier_id: A, archived: 'true' }],
  ])('%s: nothing is read, and the page offers the whole list', async (_, query) => {
    const el = inside(await open(query));
    expect(el.type).toBe(PurchaseOrdersUnknownFilter);
    expect(v.reads).toEqual([]);
    const { container } = render(el);
    expect(h1()).toHaveAttribute('tabindex', '-1');
    expect(screen.getByText("This link asks for a filter we don't recognise.")).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Show all purchase orders' })).toHaveAttribute('href', '/purchase-orders');
    expect((await axe.run(container, { rules: { region: { enabled: false } } })).violations).toEqual([]);
  });

  it('the first read carries the supplier and the status, and nothing else; the name is read beside it', async () => {
    await open({ supplier_id: A });
    await open({ supplier_id: A, status: 'draft' });
    expect(v.reads).toEqual([`ListPurchaseOrders status=open&supplier_id=${A}`, `GetSupplier ${A}`, `ListPurchaseOrders status=draft&supplier_id=${A}`, `GetSupplier ${A}`]);
  });

  it('only the id, the code, the name and whether they are archived reach the browser', async () => {
    expect(inside(await open({ supplier_id: A })).props.party).toEqual({ id: A, supplier: { code: 'S-001', name: 'Acme', archived: false } });
  });

  it('without supplier.view the supplier is not read, and the list still shows, for one supplier', async () => {
    v.codes = ['purchase_order.view'];
    const el = await open({ supplier_id: A });
    expect(v.reads).toEqual([`ListPurchaseOrders status=open&supplier_id=${A}`]);
    render(wrap(el));
    expect(h1()).toHaveTextContent(/^Purchase orders for one supplier$/);
    expect(screen.getByText('PO-000001')).toBeInTheDocument();
  });

  it.each([['not-found'], ['forbidden'], ['server-error'], ['unreachable']])('a name read answered %s: the list still shows, for one supplier', async (kind) => {
    v.supplier = { kind };
    render(wrap(await open({ supplier_id: A })));
    expect(h1()).toHaveTextContent(/^Purchase orders for one supplier$/);
    expect(screen.getByText('PO-000001')).toBeInTheDocument();
  });

  it('an archived supplier: the heading says so, with no further read', async () => {
    v.supplier = { kind: 'ok', body: { id: A, ...ACME, archived_at: '2026-03-04T11:00:00Z' } };
    render(wrap(await open({ supplier_id: A })));
    expect(h1()).toHaveTextContent(/^Purchase orders for S-001 — Acme \(archived\)$/);
    expect(v.reads).toHaveLength(2);
  });

  it("another supplier's answer is not used for the heading", async () => {
    v.supplier = { kind: 'ok', body: { id: B, code: 'S-002', name: 'Bolt', archived_at: null } };
    expect(inside(await open({ supplier_id: A })).props.party).toEqual({ id: A, supplier: null });
  });

  it('a session that ends in either read returns to the whole filtered address', async () => {
    const query = { supplier_id: A, status: 'draft' };
    const to = sessionEndedPath('/purchase-orders', query);
    expect(new URL(to, 'https://x.invalid').searchParams.get('return_to')).toBe(`/purchase-orders?supplier_id=${A}&status=draft`);
    v.supplier = { kind: 'session-ended' };
    await expect(open(query)).rejects.toThrow(`redirect ${to}`);
    v.supplier = { kind: 'ok', body: { id: A, ...ACME, archived_at: null } };
    v.list = { kind: 'session-ended' };
    await expect(open(query)).rejects.toThrow(`redirect ${to}`);
  });

  it('the status is not in the key: a status press keeps the list and the focus (mut: add the status to the key → red)', async () => {
    const first = await open({ supplier_id: A });
    const { rerender } = render(wrap(first));
    act(() => button('Draft').focus());
    const kept = button('Draft');
    v.list = { kind: 'ok', body: page([]) };
    const next = await open({ supplier_id: A, status: 'draft' });
    expect(next.props.filterKey).toBe(first.props.filterKey);
    rerender(wrap(next));
    expect(kept).toHaveFocus();
    expect(screen.getByText('PO-000001')).toBeInTheDocument();
  });

  it('another supplier, then none: only the new rows, the new heading, and focus on it (mut: one key for every filter → red)', async () => {
    const { rerender } = render(wrap(await open({ supplier_id: A })));
    expect(document.body).toHaveFocus();
    v.list = { kind: 'ok', body: page([po(2, 'ordered', { id: B, name: 'Acme' })]) };
    v.supplier = { kind: 'ok', body: { id: B, code: 'S-002', name: 'Acme', archived_at: null } };
    rerender(wrap(await open({ supplier_id: B })));
    expect(h1()).toHaveTextContent(/^Purchase orders for S-002 — Acme$/);
    expect(h1()).toHaveFocus();
    expect(screen.queryByText('PO-000001')).toBeNull();
    expect(screen.getByText('PO-000002')).toBeInTheDocument();
    act(() => button('Draft').focus());
    v.list = { kind: 'ok', body: page([po(3)]) };
    rerender(wrap(await open()));
    expect(h1()).toHaveTextContent(/^Purchase orders$/);
    expect(h1()).toHaveFocus();
    expect(screen.queryByText('PO-000002')).toBeNull();
    expect(screen.getByText('PO-000003')).toBeInTheDocument();
  });

  it('from an unusable address to the whole list: focus on the heading (mut: the unknown page outside the wrapper → red)', async () => {
    const { rerender } = render(wrap(await open({ supplier_id: 'acme' })));
    expect(document.body).toHaveFocus();
    rerender(wrap(await open()));
    expect(screen.getByText('PO-000001')).toBeInTheDocument();
    expect(h1()).toHaveFocus();
  });
});

describe('/purchase-orders?supplier_id — every later read', () => {
  const settled = async (n: number, calls: Recorded[]) => waitFor(() => expect(calls).toHaveLength(n), { timeout: 2000 });

  it('status, search, Clear search, Next and Previous all carry the supplier (mut: drop the filter from the list’s load → red)', async () => {
    const calls = stubFetch([
      json(200, page([po(11, 'draft')], { next_cursor: 'n1' })),
      json(200, page([po(12, 'draft')], { previous_cursor: 'p1' })),
      json(200, page([po(11, 'draft')], { next_cursor: 'n1' })),
      json(200, page([], { tenant_has_rows: true })),
      json(200, page([po(11, 'draft')])),
    ]);
    const u = userEvent.setup();
    render(wrap(<PurchaseOrdersList initial={ok([po(1)])} party={PARTY} />));
    await u.click(button('Draft'));
    await pressed('Draft');
    await u.click(button('Next'));
    await screen.findByText('PO-000012');
    expect(region()).toHaveTextContent('1 purchase order for S-001 — Acme shown, PO-000012.');
    await u.click(button('Previous'));
    await screen.findByText('PO-000011');
    await u.type(screen.getByRole('searchbox'), 'PO-9');
    await settled(4, calls);
    await screen.findByText('No draft order for S-001 — Acme has a number starting with “PO-9”.', { selector: 'p' });
    await u.click(button('Clear search'));
    await screen.findByText('PO-000011');
    expect(queries(calls)).toEqual([
      { status: 'draft', supplier_id: A },
      { status: 'draft', supplier_id: A, after: 'n1' },
      { status: 'draft', supplier_id: A, before: 'p1' },
      { status: 'draft', supplier_id: A, q: 'PO-9' },
      { status: 'draft', supplier_id: A },
    ]);
  });

  it('Retry after a failed first load and after a failed status press, and Back to the first page, carry it too', async () => {
    const calls = stubFetch([json(200, page([po(1)], { next_cursor: 'n1' })), json(500, {}), json(200, page([po(11, 'draft')], { next_cursor: 'n2' })), json(200, page([], { previous_cursor: 'p1' })), json(200, page([po(11, 'draft')]))]);
    const u = userEvent.setup();
    render(wrap(<PurchaseOrdersList initial={{ kind: 'server-error' }} party={PARTY} />));
    expect(h1()).toHaveTextContent(/^Purchase orders for S-001 — Acme$/);
    expect(screen.getByRole('link', { name: 'Show all purchase orders' })).toBeInTheDocument();
    await u.click(button('Retry'));
    await screen.findByText('PO-000001');
    await u.click(button('Draft'));
    await screen.findByRole('button', { name: 'Retry' });
    // The press failed: the rows, the pressed status and the heading are still the ones that were read.
    expect(button('Open')).toHaveAttribute('aria-pressed', 'true');
    expect(nav.replace).not.toHaveBeenCalled();
    await u.click(button('Retry'));
    await screen.findByText('PO-000011');
    await u.click(button('Next'));
    await u.click(await screen.findByRole('button', { name: 'Back to the first page' }));
    await screen.findByText('PO-000011');
    expect(queries(calls)).toEqual([
      { status: 'open', supplier_id: A },
      { status: 'draft', supplier_id: A },
      { status: 'draft', supplier_id: A },
      { status: 'draft', supplier_id: A, after: 'n2' },
      { status: 'draft', supplier_id: A },
    ]);
  });

  it('a status press writes the supplier and the status; the default status, the supplier alone (mut: drop `kept` → red)', async () => {
    stubFetch([json(200, page([])), json(200, page([]))]);
    const u = userEvent.setup();
    render(wrap(<PurchaseOrdersList initial={ok([po(1)])} party={PARTY} />));
    await u.click(button('Draft'));
    await pressed('Draft');
    await u.click(button('Open'));
    await pressed('Open');
    expect(nav.replace.mock.calls).toEqual([
      [`/purchase-orders?supplier_id=${A}&status=draft`, { scroll: false }],
      [`/purchase-orders?supplier_id=${A}`, { scroll: false }],
    ]);
  });
});

describe('/purchase-orders?supplier_id — leaving the filter', () => {
  it('after Show all is pressed, a late status answer writes no address (mut: drop the `leaving` check → red)', async () => {
    const late = held();
    const calls = stubFetch([late.reply]);
    const u = userEvent.setup();
    render(wrap(<PurchaseOrdersList initial={ok([po(1)])} party={PARTY} />));
    await u.click(button('Draft'));
    await waitFor(() => expect(calls).toHaveLength(1));
    await u.click(screen.getByRole('link', { name: 'Show all purchase orders' }));
    await act(async () => late.release(json(200, page([po(11, 'draft')]))));
    await screen.findByText('PO-000011');
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it('opening Show all in a new tab is not leaving: the address is still written', async () => {
    const late = held();
    const calls = stubFetch([late.reply]);
    const u = userEvent.setup();
    render(wrap(<PurchaseOrdersList initial={ok([po(1)])} party={PARTY} />));
    await u.click(button('Draft'));
    await waitFor(() => expect(calls).toHaveLength(1));
    await u.keyboard('{Meta>}');
    await u.click(screen.getByRole('link', { name: 'Show all purchase orders' }));
    await u.keyboard('{/Meta}');
    await act(async () => late.release(json(200, page([po(11, 'draft')]))));
    await screen.findByText('PO-000011');
    expect(nav.replace).toHaveBeenCalledTimes(1);
  });

  it('once the list has gone, a late answer writes nothing', async () => {
    const late = held();
    const calls = stubFetch([late.reply]);
    const u = userEvent.setup();
    const { unmount } = render(wrap(<PurchaseOrdersList initial={ok([po(1)])} party={PARTY} />));
    await u.click(button('Draft'));
    await waitFor(() => expect(calls).toHaveLength(1));
    unmount();
    await act(async () => {
      late.release(json(200, page([po(11, 'draft')])));
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(nav.replace).not.toHaveBeenCalled();
  });
});

describe('/purchase-orders?supplier_id — the words', () => {
  const CAPTIONS = { open: 'Ordered longest ago first', draft: 'Lowest order number first', received: 'Ordered longest ago first', cancelled: 'Lowest order number first' } as const;
  it.each([
    ['open', CAPTIONS.open, 'No open purchase orders for S-001 — Acme.'],
    ['draft', CAPTIONS.draft, 'No draft purchase orders for S-001 — Acme.'],
    ['received', CAPTIONS.received, 'No received purchase orders for S-001 — Acme.'],
    ['cancelled', CAPTIONS.cancelled, 'No cancelled purchase orders for S-001 — Acme.'],
  ] as const)('%s: its order line, and an empty state that names the supplier and offers no create', (segment, caption, empty) => {
    render(wrap(<PurchaseOrdersList initial={ok([], { tenantHasRows: false })} initialSegment={segment} canCreate party={PARTY} />));
    expect(screen.getByText(caption, { selector: 'p' })).toBeInTheDocument();
    expect(screen.getByText(empty)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /new|create/i })).toBeNull();
  });

  it('the whole register keeps its own order lines', () => {
    render(wrap(<PurchaseOrdersList initial={ok([po(21, 'received')])} initialSegment="received" />));
    expect(screen.getByText('Lowest order number first', { selector: 'p' })).toBeInTheDocument();
  });

  it('a name that already ends a sentence gets no second full stop; no name says "this supplier"', () => {
    const { unmount } = render(wrap(<PurchaseOrdersList initial={ok([])} party={{ id: A, supplier: { code: 'S-9', name: 'Demo Co.', archived: false } }} />));
    expect(screen.getByText('No open purchase orders for S-9 — Demo Co.')).toBeInTheDocument();
    unmount();
    render(wrap(<PurchaseOrdersList initial={ok([])} party={{ id: A, supplier: null }} />));
    expect(screen.getByText('No open purchase orders for this supplier.')).toBeInTheDocument();
  });

  it('a status press speaks the supplier', async () => {
    stubFetch([json(200, page([po(11, 'draft'), po(12, 'draft')]))]);
    const u = userEvent.setup();
    render(wrap(<PurchaseOrdersList initial={ok([po(1)])} party={PARTY} />));
    await u.click(button('Draft'));
    await waitFor(() => expect(region()).toHaveTextContent('2 draft purchase orders for S-001 — Acme shown.'));
  });

  it('Archived and New purchase order are absent; without a supplier they are there', () => {
    const { unmount } = render(wrap(<PurchaseOrdersList initial={ok([po(1)])} canCreate party={PARTY} />));
    expect(screen.queryByRole('button', { name: 'Archived' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'New purchase order' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Show all purchase orders' })).toHaveAttribute('href', '/purchase-orders');
    unmount();
    render(wrap(<PurchaseOrdersList initial={ok([po(1)])} canCreate />));
    expect(button('Archived')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'New purchase order' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Show all purchase orders' })).toBeNull();
  });

  it('told to open the Archived view, a register for one supplier still opens live (mut: leave the Archived view on → red)', () => {
    render(wrap(<PurchaseOrdersList initial={ok([po(1)])} initialArchived party={PARTY} />));
    expect(button('Draft')).toBeInTheDocument();
  });

  it('no accessibility violation', async () => {
    const { container } = render(wrap(<PurchaseOrdersList initial={ok([po(1)], { nextCursor: 'n1' })} party={PARTY} />));
    expect(within(container).getByRole('table')).toBeInTheDocument();
    expect((await axe.run(container, { rules: { region: { enabled: false } } })).violations).toEqual([]);
  });
});
