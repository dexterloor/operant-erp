import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROLES } from '@/components/preview/fixtures/roles';
import { BUILT_PAGE_HREFS, DECLARED_ROUTES, startDestination } from '@/lib/routes';
import { safeReturnPath } from '@/lib/session';

// Sales S-1a T18 and T10's source half (sales-plan.md §1c-5); T10's pin moved by S-1b and by S-2. S-2 removed T22 (the L-4
// interim): /sales-orders is built, so it declares the segment and a sign-in return to the fulfil page is kept.

// Everyone who may open Overview starts there (owner, 2026-12-23; test/wired/start.test.ts). The tests here hold the order of the
// pages behind it, which is where a person without Overview starts, so each default role is asked without Overview's code.
const own = (codes: readonly string[]) => codes.filter((c) => c !== 'forecast.view');

// T18 is sales-plan.md §7 S-1 test 22: the start page is unchanged for the eight default code sets (B-9; L-5: a composed
// seat holding `fulfilment.create` and no `.view` code of an earlier built page now lands on `/pick-queue`). From S-2
// (fe-next-build recommendation Revision 1 — FINAL, L-3): a custom role that can see sales orders and nothing earlier in
// the menu now starts on Sales orders. No default role moves: each default sales_order.view holder also holds
// inventory_item.view, whose page comes earlier in the menu.
describe('T18 — Orders to pick and Sales orders move no default role\'s start page (B-9)', () => {
  const defaults = ROLES.filter((r) => r.is_system);
  it('T18 the eight default roles start where they did before /pick-queue and /sales-orders were built', () => {
    expect(defaults).toHaveLength(8);
    const before = BUILT_PAGE_HREFS.filter((h) => h !== '/pick-queue' && h !== '/sales-orders');
    for (const r of defaults) expect([r.name, startDestination(own(r.permission_codes))]).toEqual([r.name, startDestination(own(r.permission_codes), before)]);
  });
  it('T18 a composed fulfilment.create-only seat starts on /pick-queue', () => {
    expect(startDestination(['fulfilment.create'])).toBe('/pick-queue');
  });
  it('S-2 (L-3) a composed sales_order.view-only seat starts on /sales-orders; with fulfilment.create too, still /sales-orders (first in Sales)', () => {
    expect(startDestination(['sales_order.view'])).toBe('/sales-orders');
    expect(startDestination(['sales_order.view', 'fulfilment.create'])).toBe('/sales-orders');
    expect(startDestination(['inventory_item.view', 'sales_order.view'])).toBe('/items');
  });
});

// Shipments F-1a test 13′ (f1-fe-lead-design.md R-7): building /fulfilments (Shipments, after Orders to pick in Sales) moves
// no default role's start page. Each default fulfilment.view holder (owner, admin, warehouse_operator, sales_rep, viewer)
// holds an earlier page's code. The expected pages are written out, never derived, so a navigation edit that puts
// Shipments earlier (before Goods receipts, say) turns the viewer's row red.
describe('Shipments F-1a test 13′ — Shipments moves no default role\'s start page', () => {
  const START: Readonly<Record<string, string | null>> = {
    owner: '/purchase-orders',
    admin: '/purchase-orders',
    warehouse_operator: '/purchase-orders',
    buyer: '/purchase-orders',
    purchasing_manager: '/purchase-orders',
    viewer: '/goods-receipts',
    sales_rep: '/items',
    // Invoices F-2a (test 7′) moved this row deliberately: finance, which holds no earlier page's code, now starts on
    // /invoices (its own test is below).
    finance: '/invoices',
  };
  it('13′ the eight default roles start on the pages written here, with /fulfilments built', () => {
    expect(BUILT_PAGE_HREFS).toContain('/fulfilments');
    const defaults = ROLES.filter((r) => r.is_system);
    expect(defaults.map((r) => r.name).sort()).toEqual(Object.keys(START).sort());
    for (const r of defaults) expect([r.name, startDestination(own(r.permission_codes))]).toEqual([r.name, START[r.name]]);
    // And the same as before /fulfilments was built.
    for (const r of defaults) expect([r.name, startDestination(own(r.permission_codes), BUILT_PAGE_HREFS.filter((h) => h !== '/fulfilments'))]).toEqual([r.name, START[r.name]]);
  });
  it('13′ a composed fulfilment.view-only seat starts on /fulfilments', () => {
    expect(startDestination(['fulfilment.view'])).toBe('/fulfilments');
  });
});

// Invoices F-2a test 7′ (f2-fe-lead-design.md R-7; owner notice): building /invoices (Invoices, after Shipments in Sales) gives
// finance a start page and moves no other default role's. The expected pages are written out, never derived, so a navigation
// edit that puts Invoices before Purchase orders (say) turns the owner's row red.
describe('Invoices F-2a test 7′ — finance starts on /invoices; no other default role moves', () => {
  const START: Readonly<Record<string, string | null>> = {
    owner: '/purchase-orders',
    admin: '/purchase-orders',
    warehouse_operator: '/purchase-orders',
    buyer: '/purchase-orders',
    purchasing_manager: '/purchase-orders',
    viewer: '/goods-receipts',
    sales_rep: '/items',
    finance: '/invoices',
  };
  it('7′ the eight default roles start on the pages written here, with /invoices built; only finance differs from before it was built', () => {
    expect(BUILT_PAGE_HREFS).toContain('/invoices');
    const defaults = ROLES.filter((r) => r.is_system);
    expect(defaults.map((r) => r.name).sort()).toEqual(Object.keys(START).sort());
    for (const r of defaults) expect([r.name, startDestination(own(r.permission_codes))]).toEqual([r.name, START[r.name]]);
    // Credit family F-3a: /sales-returns (after /invoices) is also built now; removing only /invoices leaves finance a start
    // page on Returns, so the "before" list removes both (finance held neither before F-2a).
    // Credit family F-3c: /credit-notes (after /invoices, invoice.view) is built too, so the "before" list removes it as well.
    const before = BUILT_PAGE_HREFS.filter((h) => h !== '/invoices' && h !== '/sales-returns' && h !== '/credit-notes');
    for (const r of defaults) expect([r.name, startDestination(own(r.permission_codes), before)]).toEqual([r.name, r.name === 'finance' ? null : START[r.name]]);
  });
  it('7′ a composed invoice.view-only seat starts on /invoices', () => {
    expect(startDestination(['invoice.view'])).toBe('/invoices');
  });
});

// Credit family F-3a test 7′/7b (f3-fe-lead-design.md D-3, R-9 7′, R-14): building /sales-returns (Returns, after Invoices)
// moves no default role's start page — every default sales_return.view holder already holds an earlier page's code — and a
// composed seat holding only sales_return.view starts on it. The return pages answer a session end with their own address.
describe('Credit family F-3a test 7′ — no default role moves; a sales_return.view-only seat starts on /sales-returns', () => {
  it('7′ every default role starts where it did before /sales-returns was built (plant: put Returns before Invoices → red for finance)', () => {
    const before = BUILT_PAGE_HREFS.filter((h) => h !== '/sales-returns');
    for (const r of ROLES.filter((x) => x.is_system)) expect([r.name, startDestination(own(r.permission_codes))]).toEqual([r.name, startDestination(own(r.permission_codes), before)]);
    expect(startDestination(own(ROLES.find((r) => r.name === 'finance')!.permission_codes))).toBe('/invoices');
  });
  it('7′ a composed sales_return.view-only seat starts on /sales-returns', () => {
    expect(startDestination(['sales_return.view'])).toBe('/sales-returns');
  });
  it('7b a sign-in return to a return page is kept (the segment is declared by the built list)', () => {
    expect(DECLARED_ROUTES).toContain('sales-returns');
    expect(safeReturnPath('/sales-returns/x', { declaredRoutes: DECLARED_ROUTES, fallback: '/' })).toBe('/sales-returns/x');
  });
});

// Credit family F-3c test 7′ (f3-fe-lead-design.md D-3, R-14): building /credit-notes (Credit notes, after Invoices, on the same
// `invoice.view`) moves no default role's start page, and an invoice.view-only seat still starts on /invoices: Invoices is the
// first built item holding that code. The credit-note pages answer a session end with their own address.
describe('Credit family F-3c test 7′ — no default role moves; an invoice.view-only seat still starts on /invoices', () => {
  it('7′ every default role starts where it did before /credit-notes was built (plant: put Credit notes before Invoices → red for finance)', () => {
    expect(BUILT_PAGE_HREFS).toContain('/credit-notes');
    const before = BUILT_PAGE_HREFS.filter((h) => h !== '/credit-notes');
    for (const r of ROLES.filter((x) => x.is_system)) expect([r.name, startDestination(own(r.permission_codes))]).toEqual([r.name, startDestination(own(r.permission_codes), before)]);
    expect(startDestination(own(ROLES.find((r) => r.name === 'finance')!.permission_codes))).toBe('/invoices');
  });
  it('7′ a composed invoice.view-only seat starts on /invoices, not /credit-notes', () => {
    expect(startDestination(['invoice.view'])).toBe('/invoices');
  });
  it('7b a sign-in return to a credit-note page is kept (the segment is declared by the built list)', () => {
    expect(DECLARED_ROUTES).toContain('credit-notes');
    expect(safeReturnPath('/credit-notes/x', { declaredRoutes: DECLARED_ROUTES, fallback: '/' })).toBe('/credit-notes/x');
  });
});

// Workspace settings T-15 (settings-design.md Revision 1 R1-4, N-5): /admin/settings is last in the menu, so the START tables above
// hold the eight default roles' pages. A composed seat that can open only Settings starts there; with Overview too, on Overview.
describe('Workspace settings T-15 — a seat that can open only Settings starts on Settings', () => {
  it('tenant_settings.view alone starts on /admin/settings; with forecast.view, on /overview', () => {
    expect(startDestination(['tenant_settings.view'])).toBe('/admin/settings');
    expect(startDestination(['tenant_settings.view', 'forecast.view'])).toBe('/overview');
  });
});

// Audit log T-10: /admin/audit-log sits just before Settings in the menu, so a composed seat that can open only those two starts on
// the log, and the START tables above still hold the eight default roles' pages.
describe('Audit log T-10 — a seat that can open only the Audit log, or only it and Settings, starts on it; no default role moves', () => {
  it('audit_log.view alone and with tenant_settings.view start on /admin/audit-log; with forecast.view too, on /overview', () => {
    expect(startDestination(['audit_log.view'])).toBe('/admin/audit-log');
    expect(startDestination(['audit_log.view', 'tenant_settings.view'])).toBe('/admin/audit-log');
    expect(startDestination(['audit_log.view', 'tenant_settings.view', 'forecast.view'])).toBe('/overview');
  });
  it('every default role starts where it did before the page was built', () => {
    const before = BUILT_PAGE_HREFS.filter((h) => h !== '/admin/audit-log');
    expect(before).toHaveLength(BUILT_PAGE_HREFS.length - 1);
    for (const r of ROLES.filter((x) => x.is_system)) expect([r.name, startDestination(own(r.permission_codes))]).toEqual([r.name, startDestination(own(r.permission_codes), before)]);
  });
});

describe('S-2 — the L-4 interim is over: a sign-in return to the fulfil page or the order page is kept', () => {
  it('safeReturnPath keeps /sales-orders/x/fulfil and /sales-orders/x (the segment is declared by the built list)', () => {
    expect(DECLARED_ROUTES).toContain('sales-orders');
    expect(safeReturnPath('/sales-orders/x/fulfil', { declaredRoutes: DECLARED_ROUTES, fallback: '/' })).toBe('/sales-orders/x/fulfil');
    expect(safeReturnPath('/sales-orders/x', { declaredRoutes: DECLARED_ROUTES, fallback: '/' })).toBe('/sales-orders/x');
  });
});

describe('T10 — the shipping write is named only where S-1b put it (pin moved at S-1b)', () => {
  const SRC = path.resolve(__dirname, '../../src');
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const p = path.join(dir, name);
      if (statSync(p).isDirectory()) return p === path.join(SRC, 'generated') ? [] : files(p);
      return [p];
    });
  it('T10 the files under src/ outside src/generated/ naming CreateFulfilment are exactly the S-1b set', () => {
    const all = files(SRC);
    expect(all.some((f) => f.includes(`${path.sep}sales-orders${path.sep}`))).toBe(true);
    // S-1a pinned this set empty. S-1b: the Ship action, its types and refusals, the form, the Ship page and the server
    // gate that decides whether the form exists. S-2: the order page's server gate that decides Ship or Pick list (keys
    // 42 / 42b), and the copy file whose docblock for those keys names the write. A new entry is a deliberate edit.
    expect(all.filter((f) => readFileSync(f, 'utf8').includes('CreateFulfilment')).map((f) => path.relative(SRC, f).split(path.sep).join('/')).sort()).toEqual([
      'app/(app)/sales-orders/[id]/fulfil/FulfilPage.tsx',
      'app/(app)/sales-orders/[id]/fulfil/ShipPage.tsx',
      'app/(app)/sales-orders/[id]/fulfil/page.tsx',
      'app/(app)/sales-orders/[id]/page.tsx',
      'components/sales/FulfilForm.tsx',
      'copy/sales.ts',
      'lib/api/sales.ts',
      'lib/sales/results.ts',
      'lib/sales/wired.ts',
    ]);
  });
});
