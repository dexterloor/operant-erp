import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ROLES } from '@/components/preview/fixtures/roles';

// Sales S-3 (s3-s2c-ux-copy.md Revision 1 — FINAL §2.1, F-1; §1c-1 M-2; the purchasing PO-3 gate test's shape):
// `/sales-orders/new` checks GetSalesOrder first (a creator who cannot open the order would land on ST-4b right after the
// 201), then NEW_ORDER_GATES — CreateSalesOrder, ListCustomers, ListCustomerAddresses, ListWarehouses — each answered by
// ST-4b naming the missing permission, never an empty choice. Its one first read is the LIVE warehouses over the server
// transport. Key 48's link is decided here (CreateCustomerAddress and GetCustomer) and crosses as a boolean. The list
// offers the create action only to a viewer who passes every one of the five (`canCreate`).

const v = vi.hoisted(() => ({
  byOperation: null as ((operation: string) => boolean) | null,
  codes: [] as string[],
  warehouseCalls: [] as unknown[][],
  warehouses: 'ok' as 'ok' | 'session-ended' | 'forbidden' | 'server-error',
}));
vi.mock('@/app/(app)/currentViewer', async (actual) => ({
  ...(await actual<typeof import('@/app/(app)/currentViewer')>()),
  currentViewer: async () => ({ session: { sid: 's' }, viewer: { id: 'viewer', permissionCodes: v.codes } }),
}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
  notFound: () => {
    throw new Error('not found');
  },
}));
vi.mock('@/lib/bff/server/reads', () => ({ serverRead: () => 'read' }));
vi.mock('@/lib/bff/surface', async (actual) => {
  const real = await actual<typeof import('@/lib/bff/surface')>();
  return { ...real, viewerMay: (operation: Parameters<typeof real.viewerMay>[0], codes: Parameters<typeof real.viewerMay>[1]) => (v.byOperation ? v.byOperation(operation) : real.viewerMay(operation, codes)) };
});
vi.mock('@/lib/sales/orders', async (actual) => {
  const real = await actual<typeof import('@/lib/sales/orders')>();
  return {
    ...real,
    loadSalesOrders: async () => ({ kind: 'ok', items: [], nextCursor: null, previousCursor: null, tenantHasRows: false }),
    loadSalesWarehouseChoices: async (...args: unknown[]) => {
      v.warehouseCalls.push(args);
      return v.warehouses === 'ok' ? { kind: 'ok', warehouses: [] } : { kind: v.warehouses };
    },
  };
});

const { default: NewPage, metadata } = await import('@/app/(app)/sales-orders/new/page');
const { NewSalesOrderPage } = await import('@/app/(app)/sales-orders/new/NewSalesOrderPage');
const { NewSalesOrderDenied } = await import('@/app/(app)/sales-orders/SalesOrderStates');
const { default: ListPage } = await import('@/app/(app)/sales-orders/page');
const { SalesOrdersList } = await import('@/app/(app)/sales-orders/SalesOrdersList');
const { FilteredView } = await import('@/app/(app)/FilteredView');

const ALL = ['GetSalesOrder', 'CreateSalesOrder', 'ListCustomers', 'ListCustomerAddresses', 'ListWarehouses'];
const at = async (ops: string[]) => {
  v.byOperation = (op) => ops.includes(op) || op === 'ListSalesOrders';
  v.warehouseCalls = [];
  try {
    return (await NewPage()) as ReactElement;
  } finally {
    v.byOperation = null;
  }
};

describe('/sales-orders/new — the gates', () => {
  it('title New sales order; with all five operations → the page, given the first warehouse read, which is the live view read once over the server transport', async () => {
    expect(metadata.title).toBe('New sales order');
    v.warehouses = 'ok';
    const el = await at(ALL);
    expect(el.type).toBe(NewSalesOrderPage);
    expect(el.props).toEqual({ warehouses: { kind: 'ok', warehouses: [] }, canAddAddress: false });
    expect(v.warehouseCalls).toEqual([['read']]);
  });

  // Deviations RED L-1 (UX §2.1: every missing gate → ST-4b with `deniedResource`, "creating sales orders").
  it('without GetSalesOrder → ST-4b for creating sales orders naming GetSalesOrder, even with every other operation, and nothing is read', async () => {
    const el = await at(ALL.filter((o) => o !== 'GetSalesOrder'));
    expect(el.type).toBe(NewSalesOrderDenied);
    expect(el.props).toEqual({ operation: 'GetSalesOrder' });
    expect(v.warehouseCalls).toEqual([]);
  });

  it.each(['CreateSalesOrder', 'ListCustomers', 'ListCustomerAddresses', 'ListWarehouses'])('without %s → ST-4b for creating sales orders naming that operation’s permission, never an empty choice; nothing is read', async (missing) => {
    const el = await at(ALL.filter((o) => o !== missing));
    expect(el.type).toBe(NewSalesOrderDenied);
    expect(el.props).toEqual({ operation: missing });
    expect(v.warehouseCalls).toEqual([]);
  });

  it('the gate order: the first missing operation is named (GetSalesOrder before CreateSalesOrder before ListCustomers before ListCustomerAddresses before ListWarehouses)', async () => {
    // GetSalesOrder is checked before the rest (run-phase D-15: with only every-other-gate missing too, it is still named).
    expect(((await at([])).props as { operation: string }).operation).toBe('GetSalesOrder');
    expect(((await at(['CreateSalesOrder', 'ListCustomers', 'ListCustomerAddresses'])).props as { operation: string }).operation).toBe('GetSalesOrder');
    expect(((await at(['GetSalesOrder'])).props as { operation: string }).operation).toBe('CreateSalesOrder');
    expect(((await at(['GetSalesOrder', 'CreateSalesOrder'])).props as { operation: string }).operation).toBe('ListCustomers');
    expect(((await at(['GetSalesOrder', 'CreateSalesOrder', 'ListCustomers'])).props as { operation: string }).operation).toBe('ListCustomerAddresses');
  });

  it('the first warehouse read: 401 → the session-ended notice for /sales-orders/new; 403 → ST-4b naming ListWarehouses; any other failure → the page, which shows its own Retry', async () => {
    v.warehouses = 'session-ended';
    await expect(at(ALL)).rejects.toThrow(encodeURIComponent('/sales-orders/new'));
    v.warehouses = 'forbidden';
    const denied = await at(ALL);
    expect(denied.type).toBe(NewSalesOrderDenied);
    expect(denied.props).toEqual({ operation: 'ListWarehouses' });
    v.warehouses = 'server-error';
    const el = await at(ALL);
    expect(el.type).toBe(NewSalesOrderPage);
    expect((el.props as { warehouses: unknown }).warehouses).toEqual({ kind: 'server-error' });
    v.warehouses = 'ok';
  });

  // Plan S-3 test 6's server half (F-1): the link needs CreateCustomerAddress's codes, and the customer page's own gate.
  it('key 48: canAddAddress only with CreateCustomerAddress and GetCustomer', async () => {
    v.warehouses = 'ok';
    expect(((await at([...ALL, 'CreateCustomerAddress', 'GetCustomer'])).props as { canAddAddress: boolean }).canAddAddress).toBe(true);
    expect(((await at([...ALL, 'CreateCustomerAddress'])).props as { canAddAddress: boolean }).canAddAddress).toBe(false);
    expect(((await at([...ALL, 'GetCustomer'])).props as { canAddAddress: boolean }).canAddAddress).toBe(false);
  });

  it('the default roles, unmocked: sales_rep and owner reach the page; viewer does not', async () => {
    v.warehouses = 'ok';
    const role = (name: string) => [...ROLES.find((r) => r.name === name)!.permission_codes];
    for (const name of ['owner', 'sales_rep']) {
      v.codes = role(name);
      expect(((await NewPage()) as ReactElement).type, name).toBe(NewSalesOrderPage);
    }
    v.codes = role('viewer');
    expect(((await NewPage()) as ReactElement).type).not.toBe(NewSalesOrderPage);
  });
});

describe('/sales-orders — canCreate is the create page’s own gate set (a link never leads to ST-4b)', () => {
  it.each([
    [ALL, true],
    ...ALL.map((missing) => [ALL.filter((o) => o !== missing), false] as [string[], boolean]),
  ])('operations %j → canCreate %s', async (ops, expected) => {
    v.byOperation = (op) => op === 'ListSalesOrders' || ops.includes(op);
    try {
      const view = (await ListPage({ searchParams: Promise.resolve({}) })) as ReactElement;
      expect(view.type).toBe(FilteredView);
      const el = (view.props as { children: ReactElement }).children;
      expect(el.type).toBe(SalesOrdersList);
      expect((el.props as { canCreate: boolean }).canCreate).toBe(expected);
    } finally {
      v.byOperation = null;
    }
  });
});
