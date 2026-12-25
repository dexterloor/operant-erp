import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => nav, usePathname: () => '/x' }));
import { RolesList } from '@/app/(app)/admin/roles/RolesList';
import { UsersList } from '@/app/(app)/admin/users/UsersList';
import { CustomersList } from '@/app/(app)/customers/CustomersList';
import { GoodsReceiptsList } from '@/app/(app)/goods-receipts/GoodsReceiptsList';
import { ItemsList } from '@/app/(app)/items/ItemsList';
import { PurchaseOrdersList } from '@/app/(app)/purchase-orders/PurchaseOrdersList';
import { StockMovementsList } from '@/app/(app)/stock-movements/StockMovementsList';
import { SuppliersList } from '@/app/(app)/suppliers/SuppliersList';
import { WarehousesList } from '@/app/(app)/warehouses/WarehousesList';
import type { Customer } from '@/lib/api/customers';
import type { Item } from '@/lib/api/items';
import { PURCHASE_ORDER_SEGMENTS, type GoodsReceipt, type PurchaseOrder } from '@/lib/api/purchasing';
import type { StockMovement } from '@/lib/api/stock';
import type { Supplier } from '@/lib/api/suppliers';
import type { Warehouse } from '@/lib/api/warehouses';
import type { PageRequest, Read } from '@/lib/bff/reads';
import type { ExportList } from '@/lib/bff/surface';
import { loadCustomers } from '@/lib/customers/load';
import { loadItems } from '@/lib/items/load';
import { loadUsers } from '@/lib/people/load';
import { loadRoles } from '@/lib/permissions/load';
import { loadPurchaseOrders, loadReceipts, supplierFilter } from '@/lib/purchasing/load';
import { loadMovements } from '@/lib/stock/load';
import { loadSuppliers } from '@/lib/suppliers/load';
import { loadWarehouses } from '@/lib/warehouses/load';
import { ROLE_A, VIEWER_ID, refused, renderWired, role, stubFetch, user } from '../wired/harness';
import { captureSaves } from './capture';
import { firstQuery, stubListAndExports, walkPaged, type PagedCase } from './parity';

// Export CSV on the nine lists outside sales (csv-export-red.md H-1, M-5, L-6; csv-export-sec.md L-1, L-2). The real lists
// over their real loaders: every request is read off the wire.

afterEach(() => {
  vi.unstubAllGlobals();
  nav.replace.mockReset();
});

const FIRST: PageRequest = { q: '', cursor: null };
const paged = <T,>(row: T) => ({ kind: 'ok' as const, items: [row], nextCursor: 'n1', previousCursor: null, tenantHasRows: true });
const PARTY = 'c1b2c3d4-0000-4000-8000-0000000000a1';
const ITEM_ID = 'c1b2c3d4-0000-4000-8000-000000000001';

const ITEM: Item = { id: ITEM_ID, sku: 'A-1', name: 'Widget', unit_of_measure_code: 'EA', reorder_point: '10.000000', reorder_quantity: '5.500000', safety_stock: '0.000000', supplier: null, archived_at: null, holds_stock: false };
const CUSTOMER: Customer = { id: 'c5b2c3d4-0000-4000-8000-000000000001', code: 'ACME', name: 'Acme Retail', country_code: 'GB', currency_code: 'GBP', payment_terms_days: 30, archived_at: null };
const SUPPLIER: Supplier = { id: PARTY, code: 'ACME', name: 'Acme Supplies', country_code: 'GB', currency_code: 'GBP', payment_terms_days: 30, archived_at: null };
const ORDER: PurchaseOrder = {
  id: 'd1b2c3d4-0000-4000-8000-000000000001',
  order_number: 'PO-000001',
  status: 'ordered',
  supplier: { id: PARTY, name: 'Acme Supplies' },
  warehouse: { id: 'c1b2c3d4-0000-4000-8000-0000000000b1', name: 'Main warehouse' },
  currency_code: 'GBP',
  total_amount: '1250.5000',
  ordered_at: '2026-03-04T11:00:00Z',
  expected_at: null,
  created_by: { id: 'e1b2c3d4-0000-4000-8000-000000000001', display_name: 'Bea Buyer' },
  archived_at: null,
  version: 1,
};
const RECEIPT: GoodsReceipt = {
  id: 'e1b2c3d4-0000-4000-8000-000000000001',
  receipt_number: 'GR-000001',
  received_at: '2026-03-04T11:00:00Z',
  purchase_order: { id: ORDER.id, order_number: 'PO-000001' },
  received_by: null,
  lines: [
    {
      id: 'a1b2c3d4-0000-4000-8000-000000000001',
      purchase_order_line: { id: 'b1b2c3d4-0000-4000-8000-000000000001', line_number: 1 },
      inventory_item: { id: ITEM_ID, sku: 'A-1', name: 'Widget' },
      quantity: '10.500000',
      storage_location: { id: 'c9b2c3d4-0000-4000-8000-000000000001', code: 'A-01' },
      unit_of_measure_code: 'EA',
    },
  ],
};
const MOVEMENT: StockMovement = {
  id: 'a1b2c3d4-0000-4000-8000-000000000001',
  quantity: '12.000000',
  occurred_at: '2026-03-04T11:00:00Z',
  reason: 'adjustment',
  source_type: null,
  source_id: null,
  inventory_item: { id: ITEM_ID, sku: 'A-1', name: 'Widget' },
  storage_location: { id: 'c9b2c3d4-0000-4000-8000-000000000001', code: 'A-01' },
  unit_of_measure_code: 'EA',
};
const GATES = { goodsReceipt: true, movement: true, shipment: true, customerReturn: true };
const movements = (itemId: string | null, initial = paged(MOVEMENT), canOpenItem = true) => (
  <StockMovementsList initial={initial} itemId={itemId} itemName={itemId === null ? null : { sku: 'A-1', name: 'Widget' }} gates={GATES} canOpenItem={canOpenItem} canListOrders />
);

const CASES: PagedCase[] = [
  { name: 'Items', list: 'ListItems', ui: <ItemsList initial={paged(ITEM)} />, first: (read) => loadItems(read, false, FIRST), row: ITEM, search: { typed: ' a-1', sent: ' a-1' }, segments: null, archived: true },
  { name: 'Customers', list: 'ListCustomers', ui: <CustomersList initial={paged(CUSTOMER)} />, first: (read) => loadCustomers(read, false, FIRST), row: CUSTOMER, search: { typed: 'acm', sent: 'acm' }, segments: null, archived: true },
  { name: 'Suppliers', list: 'ListSuppliers', ui: <SuppliersList initial={paged(SUPPLIER)} />, first: (read) => loadSuppliers(read, false, FIRST), row: SUPPLIER, search: { typed: 'acm', sent: 'acm' }, segments: null, archived: true },
  {
    name: 'Purchase orders',
    list: 'ListPurchaseOrders',
    ui: <PurchaseOrdersList initial={paged(ORDER)} />,
    first: (read) => loadPurchaseOrders(read, false, FIRST, undefined, PURCHASE_ORDER_SEGMENTS[0]),
    row: ORDER,
    search: { typed: 'PO-0', sent: 'PO-0' },
    segments: 'Status',
    archived: true,
  },
  {
    name: "One supplier's purchase orders",
    list: 'ListPurchaseOrders',
    ui: <PurchaseOrdersList initial={paged(ORDER)} party={{ id: PARTY, supplier: null }} />,
    first: (read) => loadPurchaseOrders(read, false, FIRST, undefined, PURCHASE_ORDER_SEGMENTS[0], supplierFilter(PARTY)),
    row: ORDER,
    search: { typed: 'PO-0', sent: 'PO-0' },
    segments: 'Status',
    archived: false,
    fixed: { supplier_id: PARTY },
  },
  { name: 'Goods receipts', list: 'ListGoodsReceipts', ui: <GoodsReceiptsList initial={paged(RECEIPT)} canOpenReceipt canOpenOrder />, first: (read) => loadReceipts(read, FIRST), row: RECEIPT, search: { typed: 'GR-0', sent: 'GR-0' }, segments: null, archived: false },
  { name: 'Stock movements', list: 'ListStockMovements', ui: movements(null), first: (read) => loadMovements(read, FIRST), row: MOVEMENT, search: null, segments: null, archived: false },
  {
    name: "One item's stock movements",
    list: 'ListStockMovements',
    ui: movements(ITEM_ID),
    first: (read) => loadMovements(read, FIRST, undefined, { name: 'inventory_item_id', value: ITEM_ID }),
    row: MOVEMENT,
    search: null,
    segments: null,
    archived: false,
    fixed: { inventory_item_id: ITEM_ID },
  },
];

describe('H-1: a paged list asks for the rows its last read asked for, cursor aside', () => {
  it.each(CASES)(
    '$name',
    async (c) => {
      const asked = await walkPaged(c);
      // Every segment was exported, not only the one the page opened on.
      if (c.segments !== null) expect(new Set(asked.map((a) => a.filters.status).filter((s) => s !== undefined))).toEqual(new Set(PURCHASE_ORDER_SEGMENTS));
    },
    20_000,
  );
});

const WAREHOUSE: Warehouse = { id: 'a1b2c3d4-0000-4000-8000-000000000001', code: 'MAIN', name: 'Main warehouse', country_code: 'GB', archived_at: null };

interface WholeCase {
  readonly name: string;
  readonly list: ExportList;
  readonly resource: string;
  readonly ui: ReactElement;
  readonly load: (read: Read, archived: boolean) => Promise<unknown>;
  readonly row: object;
  readonly search: string;
}
const PEOPLE: WholeCase = { name: 'People', list: 'ListUsers', resource: 'app_user', ui: <UsersList initial={{ kind: 'ok', users: [user()] }} viewerId={VIEWER_ID} />, load: loadUsers, row: user(), search: 'ada' };
const ROLES: WholeCase = { name: 'Roles', list: 'ListRoles', resource: 'role', ui: <RolesList initial={{ kind: 'ok', roles: [role(ROLE_A, 'Buyer', [])] }} />, load: loadRoles, row: role(ROLE_A, 'Buyer', []), search: 'buy' };
const WAREHOUSES: WholeCase = { name: 'Warehouses', list: 'ListWarehouses', resource: 'warehouse', ui: <WarehousesList initial={{ kind: 'ok', warehouses: [WAREHOUSE], tenantHasRows: true }} />, load: loadWarehouses, row: WAREHOUSE, search: 'main' };

let saves: ReturnType<typeof captureSaves>;
beforeEach(() => {
  saves = captureSaves();
});
afterEach(() => saves.restore());
const button = () => screen.getByRole('button', { name: 'Export CSV' });
const press = async (u: ReturnType<typeof userEvent.setup>) => {
  const before = saves.saved.length;
  await u.click(button());
  await waitFor(() => expect(saves.saved).toHaveLength(before + 1));
};
const committed = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));

describe('H-1: a list searched in the browser asks for its loader’s rows, and for the text in the box', () => {
  it.each([PEOPLE, ROLES])('$name: the live view, a search, the Archived view', async ({ ui, load, row, resource, search }) => {
    const { reads, asked } = stubListAndExports(row, {});
    const u = userEvent.setup();
    renderWired(ui);
    await press(u);
    expect(asked.at(-1)).toEqual({ resource, filters: await firstQuery((read) => load(read, false)) });
    await u.type(screen.getByRole('searchbox'), search);
    await press(u);
    expect(asked.at(-1)).toEqual({ resource, filters: { q: search } });
    // The box filters rows already here: typing reads nothing.
    expect(reads).toEqual([]);
    await u.clear(screen.getByRole('searchbox'));
    await u.click(screen.getByRole('button', { name: 'Archived' }));
    await waitFor(() => expect(reads).toHaveLength(1));
    await committed();
    await press(u);
    expect(asked.at(-1)).toEqual({ resource, filters: reads[0] });
    expect(reads[0]).toEqual({ archived: 'true' });
  });

  it('M-5: Warehouses can’t be exported while the box has text, and says why; clearing it brings the export back', async () => {
    const { asked } = stubListAndExports(WAREHOUSE, {});
    const u = userEvent.setup();
    renderWired(WAREHOUSES.ui);
    await u.type(screen.getByRole('searchbox'), WAREHOUSES.search);
    expect(button()).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByText('Clear the search to export this list.')).toBeVisible();
    expect(button()).toHaveAccessibleDescription(expect.stringContaining('Clear the search to export this list.'));
    await u.click(button());
    await committed();
    expect(asked).toEqual([]);
    await u.clear(screen.getByRole('searchbox'));
    expect(button()).not.toHaveAttribute('aria-disabled');
    expect(screen.queryByText('Clear the search to export this list.')).toBeNull();
    await press(u);
    expect(asked).toEqual([{ resource: 'warehouse', filters: await firstQuery((read) => loadWarehouses(read, false)) }]);
  });
});

describe('what stands beside the button', () => {
  it('L-1: Stock movements says the file shows location codes only and names quarantine; the page’s own location note stays', () => {
    renderWired(movements(null));
    const caution = "The file shows locations by code only. It doesn't say which ones are in quarantine, so don't add it up to work out what can be sold.";
    expect(screen.getByText(`Exports every row in this view. The file has more details than this page. ${caution}`)).toBeVisible();
    expect(button()).toHaveAccessibleDescription(expect.stringContaining(caution));
    expect(screen.getByText("Locations are shown by their code only. A code doesn't say which warehouse the location is in, or whether it's a quarantine location, where stock is on hold.")).toBeVisible();
  });

  it('no other list says it', () => {
    renderWired(CASES[0]!.ui);
    expect(screen.queryByText(/quarantine/)).toBeNull();
    expect(screen.getByText('Exports every row in this view. The file has more details than this page.')).toBeVisible();
  });

  const TOO_MANY = 'This view has more than 10,000 rows. Narrow the filters and export again.';
  const CANT = "This page has no filter that makes the file smaller, so this view can't be exported.";
  it.each([
    ['every stock movement: the way to a smaller file', movements(null), `${TOO_MANY} To export fewer rows, open an item and follow the link to its stock movements.`],
    ['one item’s: that way is used up', movements(ITEM_ID), `${TOO_MANY} ${CANT}`],
    ['a viewer who can’t open an item', movements(null, undefined, false), `${TOO_MANY} ${CANT}`],
    ['warehouses: the search doesn’t reach the file', WAREHOUSES.ui, `${TOO_MANY} ${CANT}`],
    ['items: the search does', CASES[0]!.ui, TOO_MANY],
  ])('too many rows, %s', async (_n, ui, words) => {
    stubFetch([refused('export.too_many_rows', TOO_MANY)]);
    const u = userEvent.setup();
    renderWired(ui);
    await u.click(button());
    expect(await screen.findByText(words)).toHaveAttribute('role', 'status');
  });

  it('L-6: a list with no rows offers no file', () => {
    renderWired(movements(null, { ...paged(MOVEMENT), items: [] }));
    expect(screen.queryByRole('button', { name: 'Export CSV' })).toBeNull();
  });
});
