import { isValidElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

// Purchase orders PO-5 (purchase-orders-plan.md §2.3, Revision 1 R1-3 / R1-5 PO-5; final RED L-5): the order page's server
// half of Add line and Delete line. Add (`add`) is given only for a LIVE DRAFT whose lines were read, to a viewer holding
// CreatePurchaseOrderLine's AND ListSupplierProducts' codes (each on its own operation), with the order's supplier's
// catalogue read for the new row's Item; never for another status, a deleted draft, or a viewer without either. A 401 on
// that read → the session-ended notice; any other failure is the row's own state. Delete (`canDeleteLine`) follows
// DeletePurchaseOrderLine's codes; the page offers it only on a live draft.

const ORDER_ID = 'd1b2c3d4-0000-4000-8000-000000000001';
const SUPPLIER_ID = 'c1b2c3d4-0000-4000-8000-0000000000a1';
const v = vi.hoisted(() => ({
  byOperation: null as ((operation: string) => boolean) | null,
  codes: [] as string[],
  status: 'draft',
  archived: false,
  catalogueReads: [] as string[],
  catalogue: 'ok' as 'ok' | 'session-ended' | 'forbidden' | 'server-error',
  deletedReads: [] as string[],
  deleted: 'ok' as 'ok' | 'session-ended' | 'forbidden' | 'server-error',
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
const ENTRY = { id: 'e', inventory_item: { id: 'i', sku: 'BOLT-7', name: 'Bolt' }, unit_cost: '1.0000', currency_code: 'GBP', unit_of_measure_code: 'EA' };
vi.mock('@/lib/purchasing/load', async (actual) => {
  const real = await actual<typeof import('@/lib/purchasing/load')>();
  return {
    ...real,
    loadPurchaseOrder: async () => ({
      kind: 'ok',
      order: {
        id: ORDER_ID,
        order_number: 'PO-000001',
        status: v.status,
        supplier: { id: SUPPLIER_ID, name: 'Acme Supplies' },
        warehouse: { id: 'w', name: 'Main' },
        currency_code: 'GBP',
        total_amount: '0.0000',
        ordered_at: null,
        expected_at: null,
        created_by: null,
        archived_at: v.archived ? '2026-03-04T11:00:00Z' : null,
      },
    }),
    loadLines: async () => ({ kind: 'ok', lines: [], nextCursor: null }),
    loadWarehouseChoices: async () => ({ kind: 'ok', warehouses: [] }),
    // Goods receipts GR-1: the order page reads its Receipts section for a ListGoodsReceipts holder (this file's
    // "everything but ListPurchaseOrderLines" seat holds it); an empty page here, so the page renders as before.
    loadReceipts: async () => ({ kind: 'ok', items: [], nextCursor: null, previousCursor: null, tenantHasRows: false }),
    // PO-9: the live draft's deleted lines (`?archived=true`), recorded per read.
    loadDeletedLines: async (_read: unknown, orderId: string) => {
      v.deletedReads.push(orderId);
      return v.deleted === 'ok' ? { kind: 'ok', lines: [], nextCursor: null } : { kind: v.deleted };
    },
    loadCatalogueChoices: async (_read: unknown, supplierId: string) => {
      v.catalogueReads.push(supplierId);
      return v.catalogue === 'ok' ? { kind: 'ok', entries: [ENTRY] } : { kind: v.catalogue };
    },
  };
});

const { default: Page } = await import('@/app/(app)/purchase-orders/[id]/page');
const { PurchaseOrderPage } = await import('@/app/(app)/purchase-orders/[id]/PurchaseOrderPage');

async function render(codes: string[]): Promise<ReactElement> {
  v.codes = codes;
  v.catalogueReads = [];
  v.deletedReads = [];
  const el = await Page({ params: Promise.resolve({ id: ORDER_ID }) });
  expect(isValidElement(el)).toBe(true);
  return el as ReactElement;
}
const addOf = (el: ReactElement) => (el.props as { add: unknown }).add;
const deleteOf = (el: ReactElement) => (el.props as { canDeleteLine: unknown }).canDeleteLine;
const BUYER = ['purchase_order.view', 'purchase_order.edit', 'supplier_product.view'];

describe('/purchase-orders/[id] — Add line’s and Delete line’s gates (PO-5)', () => {
  it('a live draft and purchase_order.edit + supplier_product.view: Add, with the order’s supplier’s catalogue read once; Delete', async () => {
    const el = await render(BUYER);
    expect(el.type).toBe(PurchaseOrderPage);
    expect(addOf(el)).toEqual({ catalogue: { kind: 'ok', entries: [ENTRY] } });
    expect(v.catalogueReads).toEqual([SUPPLIER_ID]);
    expect(deleteOf(el)).toBe(true);
  });

  it('without supplier_product.view: no Add and no catalogue read, but Delete; without purchase_order.edit: neither', async () => {
    let el = await render(['purchase_order.view', 'purchase_order.edit']);
    expect(addOf(el)).toBeNull();
    expect(v.catalogueReads).toEqual([]);
    expect(deleteOf(el)).toBe(true);
    el = await render(['purchase_order.view', 'supplier_product.view']);
    expect(addOf(el)).toBeNull();
    expect(v.catalogueReads).toEqual([]);
    expect(deleteOf(el)).toBe(false);
  });

  it.each(['CreatePurchaseOrderLine', 'ListSupplierProducts'] as const)('each on its own operation: only GetPurchaseOrder, ListPurchaseOrderLines and %s granted → no Add', async (operation) => {
    v.byOperation = (op) => op === 'GetPurchaseOrder' || op === 'ListPurchaseOrderLines' || op === operation;
    try {
      expect(addOf(await render([]))).toBeNull();
      expect(v.catalogueReads).toEqual([]);
    } finally {
      v.byOperation = null;
    }
  });

  it('without ListPurchaseOrderLines (no lines section): no Add, nothing read', async () => {
    // The order's History is read for real (its loader isn't replaced here), and has its own test.
    v.byOperation = (op) => op !== 'ListPurchaseOrderLines' && op !== 'ListAuditRecords';
    try {
      expect(addOf(await render([]))).toBeNull();
      expect(v.catalogueReads).toEqual([]);
    } finally {
      v.byOperation = null;
    }
  });

  it('every other status, and a deleted draft: no Add, nothing read, whatever the viewer holds', async () => {
    try {
      for (const status of ['ordered', 'partially_received', 'received', 'cancelled']) {
        v.status = status;
        expect(addOf(await render(BUYER))).toBeNull();
        expect(v.catalogueReads).toEqual([]);
      }
      v.status = 'draft';
      v.archived = true;
      expect(addOf(await render(BUYER))).toBeNull();
      expect(v.catalogueReads).toEqual([]);
    } finally {
      v.status = 'draft';
      v.archived = false;
    }
  });

  it('a 401 on the catalogue read → the session-ended notice; a 403 or another failure is the row’s own state', async () => {
    try {
      v.catalogue = 'session-ended';
      await expect(render(BUYER)).rejects.toThrow(encodeURIComponent(`/purchase-orders/${ORDER_ID}`));
      v.catalogue = 'forbidden';
      expect(addOf(await render(BUYER))).toEqual({ catalogue: { kind: 'forbidden' } });
      v.catalogue = 'server-error';
      expect(addOf(await render(BUYER))).toEqual({ catalogue: { kind: 'server-error' } });
    } finally {
      v.catalogue = 'ok';
    }
  });
});

// PO-9: Deleted lines and Restore line. `deletedLines` is read only for a LIVE DRAFT whose lines were read, for a viewer
// holding RestorePurchaseOrderLine's codes; `canRestoreLine` follows those codes. A 401 on that read → the session-ended
// notice; any other failure is the subsection's own state.
describe('/purchase-orders/[id] — Deleted lines’ gate (PO-9)', () => {
  const deletedOf = (el: ReactElement) => (el.props as { deletedLines: unknown }).deletedLines;
  const restoreOf = (el: ReactElement) => (el.props as { canRestoreLine: unknown }).canRestoreLine;

  it('a live draft and purchase_order.edit: the deleted lines read once, and Restore line', async () => {
    const el = await render(['purchase_order.view', 'purchase_order.edit']);
    expect(deletedOf(el)).toEqual({ kind: 'ok', lines: [], nextCursor: null });
    expect(v.deletedReads).toEqual([ORDER_ID]);
    expect(restoreOf(el)).toBe(true);
  });

  it('without RestorePurchaseOrderLine, without ListPurchaseOrderLines, on any other status, or on a deleted draft: nothing read', async () => {
    let el = await render(['purchase_order.view']);
    expect(deletedOf(el)).toBeNull();
    expect(restoreOf(el)).toBe(false);
    expect(v.deletedReads).toEqual([]);
    // The order's History is read for real (its loader isn't replaced here), and has its own test.
    v.byOperation = (op) => op !== 'ListPurchaseOrderLines' && op !== 'ListAuditRecords';
    try {
      el = await render([]);
      expect(deletedOf(el)).toBeNull();
      expect(v.deletedReads).toEqual([]);
    } finally {
      v.byOperation = null;
    }
    try {
      for (const status of ['ordered', 'partially_received', 'received', 'cancelled']) {
        v.status = status;
        expect(deletedOf(await render(BUYER))).toBeNull();
        expect(v.deletedReads).toEqual([]);
      }
      v.status = 'draft';
      v.archived = true;
      expect(deletedOf(await render(BUYER))).toBeNull();
      expect(v.deletedReads).toEqual([]);
    } finally {
      v.status = 'draft';
      v.archived = false;
    }
  });

  it('a 401 on the deleted lines read → the session-ended notice; a 403 or another failure is the subsection’s own state', async () => {
    try {
      v.deleted = 'session-ended';
      await expect(render(BUYER)).rejects.toThrow(encodeURIComponent(`/purchase-orders/${ORDER_ID}`));
      v.deleted = 'forbidden';
      expect(deletedOf(await render(BUYER))).toEqual({ kind: 'forbidden' });
      v.deleted = 'server-error';
      expect(deletedOf(await render(BUYER))).toEqual({ kind: 'server-error' });
    } finally {
      v.deleted = 'ok';
    }
  });
});
