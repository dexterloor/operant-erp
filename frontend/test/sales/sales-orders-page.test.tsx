import { isValidElement, type ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ROLES } from '@/components/preview/fixtures/roles';

// Sales S-2, the list page's server half (sales-plan.md §1c-1 N-12, M-2): the gate (ListSalesOrders) is checked before any
// read; the first read is the addressed view; the row link is decided here as ORDER_GATES.every(viewerMay) and crosses as a
// boolean. A recording `serverRead` (the fulfil-page harness) records every operation the page causes.

const v = vi.hoisted(() => ({
  codes: [] as string[],
  recorded: [] as { op: string; query?: string }[],
}));
vi.mock('@/app/(app)/currentViewer', async (actual) => ({
  ...(await actual<typeof import('@/app/(app)/currentViewer')>()),
  currentViewer: async () => ({ session: { sid: 's' }, viewer: { id: 'viewer', displayName: '', email: '', permissionCodes: v.codes } }),
}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
  notFound: () => {
    throw new Error('not found');
  },
}));
vi.mock('@/lib/bff/server/reads', () => ({
  serverRead: () => async (op: string, req: { query?: URLSearchParams } = {}) => {
    v.recorded.push({ op, query: req.query?.toString() });
    return { kind: 'ok', body: { items: [], next_cursor: null, previous_cursor: null, tenant_has_rows: false } };
  },
}));

const { default: ListRoute } = await import('@/app/(app)/sales-orders/page');
const { SalesOrdersList } = await import('@/app/(app)/sales-orders/SalesOrdersList');
const { SalesOrdersDenied } = await import('@/app/(app)/sales-orders/SalesOrderStates');
const { FilteredView } = await import('@/app/(app)/FilteredView');

beforeEach(() => {
  v.recorded = [];
});

async function list(codes: string[], query: Record<string, string> = {}): Promise<ReactElement> {
  v.codes = codes;
  const el = await ListRoute({ searchParams: Promise.resolve(query) });
  if (!isValidElement(el)) throw new Error('not an element');
  return el as ReactElement;
}
/** What the filter wrapper holds: the list, or the unknown-filter page. */
function inside(el: ReactElement): ReactElement {
  expect(el.type).toBe(FilteredView);
  return (el.props as { children: ReactElement }).children;
}

describe('/sales-orders — the page decides the gate and the row link (N-12)', () => {
  it('no sales_order.view → ST-4b; nothing read', async () => {
    const el = await list(['inventory_item.view']);
    expect(el.type).toBe(SalesOrdersDenied);
    expect(v.recorded).toEqual([]);
  });

  it('N-12 — a sales_order.view seat without inventory_item.view gets plain-text rows (rowLinks false); with it, links', async () => {
    const plain = inside(await list(['sales_order.view']));
    expect(plain.type).toBe(SalesOrdersList);
    expect((plain.props as { rowLinks: boolean }).rowLinks).toBe(false);
    const linked = inside(await list(['sales_order.view', 'inventory_item.view']));
    expect((linked.props as { rowLinks: boolean }).rowLinks).toBe(true);
    const owner = inside(await list([...ROLES.find((r) => r.name === 'owner')!.permission_codes]));
    expect((owner.props as { rowLinks: boolean }).rowLinks).toBe(true);
  });

  it('the first read is the addressed view: Open by default (status=open), ?status=draft, ?archived=true (no status)', async () => {
    await list(['sales_order.view']);
    await list(['sales_order.view'], { status: 'draft' });
    await list(['sales_order.view'], { archived: 'true', status: 'draft' });
    expect(v.recorded).toEqual([
      { op: 'ListSalesOrders', query: 'status=open' },
      { op: 'ListSalesOrders', query: 'status=draft' },
      { op: 'ListSalesOrders', query: 'archived=true' },
    ]);
  });
});
