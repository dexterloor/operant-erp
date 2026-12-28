import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { ROLES } from '@/components/preview/fixtures/roles';
import { describe, expect, it } from 'vitest';
import { NAVIGATION } from '@/lib/navigation';
import { ACCOUNT_PAGE_HREFS, BUILT_PAGE_HREFS, CHILD_PAGE_HREFS, DECLARED_ROUTES, startDestination } from '@/lib/routes';
import { safeReturnPath } from '@/lib/session';

// C-2c and T-ST (i) (b3b-design.md §10a, §15 C2; ux-copy-b3b.md C2-1 SEC condition 2).

const APP_GROUP = path.resolve(__dirname, '../src/app/(app)');

/** Every route path that has a page.tsx under src/app/(app), route groups stripped. */
function builtAppRoutes(dir = APP_GROUP, rel = ''): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const abs = path.join(dir, name);
    if (statSync(abs).isDirectory()) {
      const seg = /^\(.*\)$/.test(name) ? '' : `/${name}`;
      out.push(...builtAppRoutes(abs, rel + seg));
    } else if (name === 'page.tsx') out.push(rel === '' ? '/' : rel);
  }
  return out;
}

const NAV_ITEMS = NAVIGATION.flatMap((g) => g.items);

/** The codes without Overview's: what decides the start page of a person who may not open Overview. */
const withoutOverview = (codes: readonly string[]) => codes.filter((c) => c !== 'forecast.view');

/** The (app) page folders on disk that neither list names, and the listed pages with no folder (C-2c, both ways). */
function unlisted(onDisk: readonly string[], built: readonly string[], account: readonly string[]) {
  const listed = [...built, ...account, ...CHILD_PAGE_HREFS];
  return { notListed: onDisk.filter((r) => !listed.includes(r)), noFolder: listed.filter((h) => !onDisk.includes(h)) };
}

describe('C-2c — DECLARED_ROUTES are the built (app) pages, derived from navigation (Revision 6 A-13)', () => {
  it('BUILT_PAGE_HREFS ∪ ACCOUNT_PAGE_HREFS ∪ CHILD_PAGE_HREFS equals the (app) page folders on disk (excluding dynamic children), both ways', () => {
    const onDisk = builtAppRoutes().filter((r) => r !== '/' && !/\[/.test(r));
    expect([...BUILT_PAGE_HREFS, ...ACCOUNT_PAGE_HREFS, ...CHILD_PAGE_HREFS].sort()).toEqual(onDisk.sort());
    expect(unlisted(onDisk, BUILT_PAGE_HREFS, ACCOUNT_PAGE_HREFS)).toEqual({ notListed: [], noFolder: [] });
    expect(builtAppRoutes()).toContain('/');
    expect(builtAppRoutes()).toContain('/account/password');
  });

  it('every menu item has a page, and every built page is a menu item', () => {
    expect([...BUILT_PAGE_HREFS].sort()).toEqual(NAV_ITEMS.map((i) => i.href).sort());
  });

  it('planted control: an (app) folder in neither list, or a listed page with no folder, is red', () => {
    const onDisk = builtAppRoutes().filter((r) => r !== '/' && !/\[/.test(r));
    expect(unlisted([...onDisk, '/account/planted'], BUILT_PAGE_HREFS, ACCOUNT_PAGE_HREFS).notListed).toEqual(['/account/planted']);
    expect(unlisted(onDisk, BUILT_PAGE_HREFS, [...ACCOUNT_PAGE_HREFS, '/account/ghost']).noFolder).toEqual(['/account/ghost']);
  });

  it('account pages are never navigation items, never built (nav) pages, never declared routes, never a start destination', () => {
    const navHrefs = NAV_ITEMS.map((i) => i.href);
    expect(ACCOUNT_PAGE_HREFS.length).toBeGreaterThan(0);
    expect(ACCOUNT_PAGE_HREFS.filter((h) => navHrefs.includes(h))).toEqual([]);
    expect(ACCOUNT_PAGE_HREFS.filter((h) => BUILT_PAGE_HREFS.includes(h))).toEqual([]);
    for (const h of ACCOUNT_PAGE_HREFS) expect(DECLARED_ROUTES).not.toContain(h.split('/')[1]);
    expect(ACCOUNT_PAGE_HREFS).not.toContain(startDestination(NAV_ITEMS.map((i) => i.permission)));
  });

  it('child pages (§2 step 4.3) are never navigation items, account pages or built (nav) pages; planted entries are red', () => {
    const navHrefs = NAV_ITEMS.map((i) => i.href);
    // Purchase orders PO-3: `/purchase-orders/new` only (the receive page is a dynamic child, filtered above).
    // Sales S-3: `/sales-orders/new`. Add person (add-person-design.md D-1): `/admin/users/new`. New role: `/admin/roles/new`.
    // Role proposals: `/admin/users/role-proposals`.
    expect(CHILD_PAGE_HREFS).toEqual(['/warehouses/new', '/items/new', '/suppliers/new', '/purchase-orders/new', '/customers/new', '/sales-orders/new', '/admin/users/new', '/admin/users/role-proposals', '/admin/roles/new']);
    const overlap = (child: readonly string[], other: readonly string[]) => child.filter((h) => other.includes(h));
    expect(overlap(CHILD_PAGE_HREFS, navHrefs)).toEqual([]);
    expect(overlap(CHILD_PAGE_HREFS, ACCOUNT_PAGE_HREFS)).toEqual([]);
    expect(overlap(CHILD_PAGE_HREFS, BUILT_PAGE_HREFS)).toEqual([]);
    expect(overlap([...CHILD_PAGE_HREFS, '/account/password'], ACCOUNT_PAGE_HREFS)).toEqual(['/account/password']);
    expect(overlap([...CHILD_PAGE_HREFS, '/warehouses'], BUILT_PAGE_HREFS)).toEqual(['/warehouses']);
    expect(CHILD_PAGE_HREFS).not.toContain(startDestination(NAV_ITEMS.map((i) => i.permission)));
  });

  it('a return path to an account page falls back to /', () => {
    for (const h of ACCOUNT_PAGE_HREFS) expect(safeReturnPath(h, { declaredRoutes: DECLARED_ROUTES, fallback: '/' })).toBe('/');
  });

  it('every built page is a navigation item; DECLARED_ROUTES = their first segments plus "" for the start page', () => {
    for (const href of BUILT_PAGE_HREFS) expect(NAV_ITEMS.map((i) => i.href)).toContain(href);
    const want = new Set(['', ...BUILT_PAGE_HREFS.map((h) => h.split('/')[1]!)]);
    expect([...DECLARED_ROUTES].sort()).toEqual([...want].sort());
  });
});

describe('T-ST (i) — "/" never sends a viewer to a page whose gate they lack', () => {
  const allHrefs = NAV_ITEMS.map((i) => i.href);

  it('with every page built: a viewer holding exactly one gate goes to the first page that gate opens, in navigation order', () => {
    for (const item of NAV_ITEMS) {
      const dest = startDestination([item.permission], allHrefs);
      const first = NAV_ITEMS.find((i) => i.permission === item.permission)!;
      expect(dest, item.label).toBe(first.href);
    }
  });

  it('with every page built: a viewer holding no gate stays on the start page', () => {
    expect(startDestination([], allHrefs)).toBeNull();
    expect(startDestination(['not.a_gate'], allHrefs)).toBeNull();
  });

  it('every answer, for every single-code viewer and every built subset, is a page whose gate the viewer holds', () => {
    for (const item of NAV_ITEMS) {
      for (const built of [allHrefs, allHrefs.slice(5), [item.href], []]) {
        const dest = startDestination([item.permission], built);
        if (dest === null) continue;
        const gate = NAV_ITEMS.find((i) => i.href === dest)!.permission;
        expect(gate).toBe(item.permission);
        expect(built).toContain(dest);
      }
    }
  });

  it('with the real built list: a viewer holding every code goes only to a built page, or stays', () => {
    const dest = startDestination(NAV_ITEMS.map((i) => i.permission));
    expect(dest === null || BUILT_PAGE_HREFS.includes(dest)).toBe(true);
  });
  // Items I-1 owner notice (items-plan.md Final owner list item 8; UX B-11): with /items built, it is first in the menu, so
  // every viewer holding inventory_item.view starts there; a viewer without it (finance's shape) keeps the next built page.
  it('items I-1: the start page moves to /items for an inventory_item.view holder without supplier.view, and only for one', () => {
    expect(startDestination(['inventory_item.view', 'warehouse.view', 'app_user.view'])).toBe('/items');
    expect(startDestination(['inventory_item.view'])).toBe('/items');
    expect(startDestination(['warehouse.view', 'invoice.view'])).toBe('/warehouses');
  });
  // Suppliers S-1 test 12 (suppliers-plan.md §R1-4 S-1, owner notice N-1): Purchasing comes before Inventory in the menu,
  // so with /suppliers built every supplier.view holder starts there; a holder of inventory_item.view without it keeps
  // /items. Navigation order decides, never the order of BUILT_PAGE_HREFS (pinned below with /suppliers listed last).
  it('suppliers S-1: the start page moves to /suppliers for a supplier.view holder, in navigation order', () => {
    // Purchase orders PO-1 moved this pin deliberately: /purchase-orders joins BUILT_PAGE_HREFS (its own test is below).
    // Goods receipts GR-1 moved it again: /goods-receipts joins (its own test is below).
    // Stock ST-1 moved it again: /stock-movements joins (its own test is below). Stock ST-2 moved it again: /stock joins.
    // Customers C-1 moved it again: /customers joins (its own test is below). Sales S-1a moved it again: /pick-queue joins.
    // Sales S-2 moved it again: /sales-orders joins (its own test is T18's S-2 (L-3) case in test/sales/start-and-return.test.ts).
    // Shipments F-1a moved it again: /fulfilments joins (its own test is test 13′ in test/sales/start-and-return.test.ts).
    // Invoices F-2a moved it again: /invoices joins (its own test is test 7′ in test/sales/start-and-return.test.ts).
    // Credit family F-3c moved it again: /credit-notes joins, after /invoices (its own test is F-3c 7′ in start-and-return).
    // Overview O-1 moved it again: /overview joins, first in the menu (its own tests are the O-1 describe below).
    // Workspace settings moved it again: /admin/settings joins, last (its own test is T-15 in start-and-return).
    // Audit log moved it again: /admin/audit-log joins, before Settings (its own test is T-10 in start-and-return).
    expect(BUILT_PAGE_HREFS).toEqual(['/overview', '/purchase-orders', '/goods-receipts', '/suppliers', '/items', '/stock', '/stock-movements', '/warehouses', '/sales-orders', '/pick-queue', '/fulfilments', '/invoices', '/credit-notes', '/sales-returns', '/customers', '/admin/users', '/admin/roles', '/admin/audit-log', '/admin/settings']);
    expect(startDestination(['supplier.view', 'inventory_item.view', 'warehouse.view', 'app_user.view'])).toBe('/suppliers');
    expect(startDestination(['supplier.view'])).toBe('/suppliers');
    expect(startDestination(['inventory_item.view', 'warehouse.view'])).toBe('/items');
    expect(startDestination(['supplier.view', 'inventory_item.view'], ['/items', '/warehouses', '/suppliers'])).toBe('/suppliers');
  });
  // Purchase orders PO-1 test 12 (purchase-orders-plan.md §4 PO-1, owner notice N-1): Purchase orders is first in
  // Purchasing, so with /purchase-orders built every purchase_order.view holder starts there (owner, admin, buyer,
  // purchasing manager, and the warehouse operator, who moves from /items); supplier.view without it keeps /suppliers;
  // inventory_item.view alone keeps /items. Navigation order decides, never the order of BUILT_PAGE_HREFS (pinned below
  // with /purchase-orders listed last).
  it('purchase orders PO-1: the start page moves to /purchase-orders for a purchase_order.view holder, in navigation order', () => {
    expect(startDestination(['purchase_order.view', 'goods_receipt.view', 'supplier.view', 'inventory_item.view', 'warehouse.view'])).toBe('/purchase-orders');
    expect(startDestination(['purchase_order.view'])).toBe('/purchase-orders');
    expect(startDestination(['purchase_order.view', 'goods_receipt.view', 'inventory_item.view', 'warehouse.view', 'storage_location.view'])).toBe('/purchase-orders');
    expect(startDestination(['supplier.view', 'inventory_item.view'])).toBe('/suppliers');
    expect(startDestination(['inventory_item.view'])).toBe('/items');
    // Goods receipts GR-1 moved this line deliberately (owner notice N-1): goods_receipt.view now starts at /goods-receipts.
    expect(startDestination(['goods_receipt.view', 'supplier.view'])).toBe('/goods-receipts');
    expect(startDestination(['purchase_order.view', 'supplier.view', 'inventory_item.view'], ['/items', '/suppliers', '/purchase-orders'])).toBe('/purchase-orders');
  });
  // Goods receipts GR-1 (purchase-orders-plan.md §1.5, §4 GR-1 "start page for viewer → /goods-receipts", owner notice N-1):
  // Goods receipts follows Purchase orders and precedes Suppliers in Purchasing, so with /goods-receipts built a holder of
  // goods_receipt.view WITHOUT purchase_order.view — the default viewer (every .view but audit_log, supplier_product and
  // purchase_order) — moves from /suppliers to /goods-receipts; every purchase_order.view holder keeps /purchase-orders;
  // supplier.view without goods_receipt.view keeps /suppliers. Navigation order decides (pinned with /goods-receipts last).
  it('goods receipts GR-1: the viewer shape starts at /goods-receipts; purchase_order.view holders keep /purchase-orders', () => {
    const viewer = ['goods_receipt.view', 'supplier.view', 'inventory_item.view', 'stock_level.view', 'stock_movement.view', 'warehouse.view', 'storage_location.view', 'customer.view', 'sales_order.view', 'fulfilment.view', 'invoice.view', 'app_user.view', 'role.view'];
    expect(startDestination(viewer)).toBe('/goods-receipts');
    expect(startDestination(['goods_receipt.view'])).toBe('/goods-receipts');
    expect(startDestination(['purchase_order.view', 'goods_receipt.view', 'supplier.view'])).toBe('/purchase-orders');
    expect(startDestination(['supplier.view', 'inventory_item.view'])).toBe('/suppliers');
    expect(startDestination(['goods_receipt.view', 'supplier.view'], ['/suppliers', '/items', '/goods-receipts'])).toBe('/goods-receipts');
  });
  // Customers C-1 test 13 (customers-plan.md Revision 1 — FINAL R1-4, R1-6, owner notice N-9; RED L-3;
  // customers-c1-commit-red.md L-1): over the EIGHT built-in roles' real code sets (the preview fixture `ROLES`,
  // `is_system`), the start page is the same with /customers built as without it; only a composed customer.view-only seat
  // starts there. (Customers is the last group's only built entry, after Inventory, and every default customer.view holder
  // also holds inventory_item.view.) Everyone who may open Overview starts there, so these are asked without its code.
  it.each(ROLES.filter((r) => r.is_system).map((r) => [r.name, r.permission_codes] as const))('customers C-1: %s’s start page does not move', (_, codes) => {
    expect(startDestination(withoutOverview(codes))).toBe(startDestination(withoutOverview(codes), BUILT_PAGE_HREFS.filter((h) => h !== '/customers')));
  });
  it('customers C-1: eight built-in roles are checked; a customer.view-only seat starts at /customers', () => {
    expect(ROLES.filter((r) => r.is_system)).toHaveLength(8);
    expect(startDestination(['customer.view'])).toBe('/customers');
  });
  // Stock ST-1 (stock-plan.md §1.4, owner notice 1; RED L-1 of the next-family RED): Stock movements follows Items in
  // Inventory, so every default holder of stock_movement.view (owner, admin, warehouse_operator, viewer — each also holds
  // goods_receipt.view and inventory_item.view, whose pages come earlier) keeps its start page; only a composed seat with
  // stock_movement.view and none of the earlier codes now starts at /stock-movements.
  it('stock ST-1: no default holder’s start page moves; a stock_movement.view-only seat starts at /stock-movements', () => {
    expect(startDestination(['stock_movement.view'])).toBe('/stock-movements');
    expect(startDestination(['stock_movement.view', 'warehouse.view'])).toBe('/stock-movements');
    expect(startDestination(['goods_receipt.view', 'inventory_item.view', 'stock_movement.view', 'warehouse.view', 'storage_location.view'])).toBe('/goods-receipts');
    expect(startDestination(['purchase_order.view', 'goods_receipt.view', 'inventory_item.view', 'stock_movement.view'])).toBe('/purchase-orders');
    expect(startDestination(['inventory_item.view', 'stock_movement.view'])).toBe('/items');
    // Stock ST-2 moved this line deliberately (plan owner notice N-3): the stock-on-hand entry, before it in the menu, is
    // now built, so a seat holding both codes starts there, once it also holds the two codes that page needs to show a row.
    expect(startDestination(['stock_level.view', 'stock_movement.view', 'storage_location.view', 'warehouse.view'])).toBe('/stock');
    expect(startDestination(['stock_level.view', 'stock_movement.view'])).toBe('/stock-movements');
  });
  // Stock ST-2 (stock-st2-plan.md §7.6, owner notice N-3; UX B-6 "no landing page moves"): Stock on hand follows Items in
  // Inventory. Every default holder of stock_level.view also holds an earlier page's code (purchase_order.view,
  // goods_receipt.view, supplier.view or inventory_item.view), so none moves; only a composed seat whose first built page is
  // Stock on hand lands there. Without the codes that page needs to show a row, any other page they may open comes first.
  it('stock ST-2: no default holder’s start page moves; a stock_level.view-only seat starts at /stock', () => {
    expect(startDestination(['stock_level.view'])).toBe('/stock');
    expect(startDestination(['stock_level.view', 'storage_location.view', 'warehouse.view'])).toBe('/stock');
    expect(startDestination(['inventory_item.view', 'stock_level.view', 'storage_location.view', 'warehouse.view'])).toBe('/items');
    // The default holders, as composed in the ST-1 test above (each holds an earlier code).
    expect(startDestination(['goods_receipt.view', 'inventory_item.view', 'stock_level.view', 'stock_movement.view', 'warehouse.view', 'storage_location.view'])).toBe('/goods-receipts');
    expect(startDestination(['purchase_order.view', 'goods_receipt.view', 'supplier.view', 'inventory_item.view', 'stock_level.view', 'warehouse.view'])).toBe('/purchase-orders');
    expect(startDestination(['supplier.view', 'inventory_item.view', 'stock_level.view', 'warehouse.view'])).toBe('/suppliers');
  });
});

// Overview O-1 built /overview, first in the menu, as a last resort; the owner made it everyone's start page on 2026-12-23. The
// page itself, for each default role, is test/wired/start.test.ts.
describe('Overview is the start page of everyone who may open it, and a return to it is kept (O-1 test 4)', () => {
  it('forecast.view starts on /overview, alone or with any other page open', () => {
    expect(startDestination(['forecast.view'])).toBe('/overview');
    for (const item of NAV_ITEMS) expect(startDestination(['forecast.view', item.permission]), item.label).toBe('/overview');
  });

  it('test 4: a sign-in return to /overview is kept; an address that is no page falls back to /', () => {
    expect(DECLARED_ROUTES).toContain('overview');
    expect(safeReturnPath('/overview', { declaredRoutes: DECLARED_ROUTES, fallback: '/' })).toBe('/overview');
    expect(safeReturnPath('/not-a-page', { declaredRoutes: DECLARED_ROUTES, fallback: '/' })).toBe('/');
  });

  it('a page the person was on wins over Overview; only an address that is no page goes to /', () => {
    for (const href of BUILT_PAGE_HREFS) expect(safeReturnPath(`${href}?q=x`, { declaredRoutes: DECLARED_ROUTES, fallback: '/' })).toBe(`${href}?q=x`);
  });
});
