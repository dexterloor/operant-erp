import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { NAVIGATION, activeHref, deriveNavigation } from '@/lib/navigation';
import { BUILT_PAGE_HREFS } from '@/lib/routes';
import { ROLES } from '@/components/preview/fixtures/roles';

// Credit family F-3c: Credit notes is gated on `invoice.view` like Invoices (ListCreditNotes' contract gate), so the code list
// holds one code twice; `all` is the distinct codes.
const all = [...new Set(NAVIGATION.flatMap((g) => g.items.map((i) => i.permission)))];
const labels = (codes: Iterable<string>) => deriveNavigation([...codes]).map((g) => [g.label, g.items.map((i) => i.label)]);

describe('sidebar derivation from permission codes (L-5)', () => {
  it('all codes → five groups in IA order, sub-items in IA order', () => {
    expect(labels(all)).toEqual([
      [null, ['Overview']],
      ['Purchasing', ['Purchase orders', 'Goods receipts', 'Suppliers']],
      ['Inventory', ['Items', 'Stock on hand', 'Stock movements', 'Warehouses']],
      // Shipments F-1a (UX key 76): the item reads Shipments; its address stays /fulfilments.
      // Credit family F-3c (D-3, UX key 106 R1): Credit notes sits between Invoices and Returns.
      ['Sales', ['Sales orders', 'Orders to pick', 'Shipments', 'Invoices', 'Credit notes', 'Returns', 'Customers']],
      ['Administration', ['Users', 'Roles', 'Audit log', 'Settings']],
    ]);
  });

  it('a set lacking a code has that item ABSENT, not greyed', () => {
    const codes = all.filter((c) => c !== 'stock_movement.view');
    const inventory = deriveNavigation(codes).find((g) => g.label === 'Inventory');
    expect(inventory?.items.map((i) => i.label)).toEqual(['Items', 'Stock on hand', 'Warehouses']);
  });

  it('a group with no visible item is absent entirely', () => {
    const groups = deriveNavigation(['forecast.view', 'invoice.view']);
    expect(groups.map((g) => g.label)).toEqual([null, 'Sales']);
    // Credit family F-3c moved this pin: `invoice.view` also shows Credit notes (D-3).
    expect(groups[1]?.items.map((i) => i.label)).toEqual(['Invoices', 'Credit notes']);
  });

  it('only the declared codes count: role names or unknown codes render nothing', () => {
    expect(deriveNavigation(['owner', 'admin', 'purchase_order.create'])).toEqual([]);
    expect(deriveNavigation([])).toEqual([]);
  });

  it('b3b-followup C-3: with a built list, only built items remain and emptied groups are absent', () => {
    expect(deriveNavigation(all, NAVIGATION, ['/admin/users']).map((g) => [g.label, g.items.map((i) => i.label)])).toEqual([['Administration', ['Users']]]);
    expect(deriveNavigation(all, NAVIGATION, [])).toEqual([]);
  });

  it('accepts a Set as well as an array', () => {
    expect(deriveNavigation(new Set(['warehouse.view'])).map((g) => g.label)).toEqual(['Inventory']);
  });

  it('every item maps to a distinct .view code and an IA route', () => {
    // Credit family F-3c moved this pin deliberately: Credit notes shares `invoice.view` with Invoices — the contract gates
    // ListCreditNotes on it (D-3) — and is the one item allowed to share; every other item's code is its own.
    const codes = NAVIGATION.flatMap((g) => g.items.filter((i) => i.href !== '/credit-notes').map((i) => i.permission));
    expect(new Set(codes).size).toBe(codes.length);
    expect(NAVIGATION.flatMap((g) => g.items).find((i) => i.href === '/credit-notes')).toEqual(expect.objectContaining({ operation: 'ListCreditNotes', permission: 'invoice.view' }));
    for (const g of NAVIGATION) for (const i of g.items) {
      // Sales S-1a moved this pin deliberately: Orders to pick is gated on `fulfilment.create`, the one item whose screen's
      // operation (ListPickQueueEntries) is not under a `.view` code (BK-21; SECURITY_MODEL.md fifth PC-9 exception).
      if (i.href === '/pick-queue') expect(i.permission).toBe('fulfilment.create');
      else expect(i.permission).toMatch(/^[a-z_]+\.view$/);
      expect(i.href.startsWith('/')).toBe(true);
    }
  });

  it('active item follows the deepest matching route', () => {
    expect(activeHref('/purchase-orders/42/receive')).toBe('/purchase-orders');
    expect(activeHref('/stock')).toBe('/stock');
    expect(activeHref('/stock-movements/9')).toBe('/stock-movements');
    expect(activeHref('/account/password')).toBeNull();
  });

  // Cross-check against the canonical contract when the gitignored docs are present (main checkout); the worktree
  // has no docs/, so this is skipped there and says so.
  const apiMd = path.resolve(__dirname, '../../docs/API.md');
  const mainApiMd = path.resolve(__dirname, '../../../01-erp-saas-ai-powered/docs/API.md');
  const doc = existsSync(apiMd) ? apiMd : existsSync(mainApiMd) ? mainApiMd : null;
  it.skipIf(!doc)('each item\'s operation exists in API.md §4.2 with exactly that permission code', () => {
    const text = readFileSync(doc as string, 'utf8');
    for (const g of NAVIGATION)
      for (const i of g.items) {
        const row = text.split('\n').find((l) => new RegExp(`^\\| *\`${i.operation}\` *\\|`).test(l));
        expect(row, i.operation).toBeDefined();
        const cells = (row as string).split('|').map((c) => c.trim());
        expect(cells[5], i.operation).toBe(`\`${i.permission}\``);
      }
  });
});

// Customers C-1 tests 12 and 13 (customers-plan.md Revision 1 — FINAL R1-4, R1-6, owner notice N-9; RED L-3;
// customers-c1-commit-red.md L-1): over the EIGHT built-in roles' real code sets (the preview fixture `ROLES`, `is_system`),
// with /customers built the Sales group appears for the first time, holding exactly Customers, for owner, admin, sales_rep
// and viewer; the other four (buyer, purchasing_manager, warehouse_operator, finance — no customer.view) get no Sales group.
describe('customers C-1 — the Sales group appears, holding only Customers, for the default customer.view holders', () => {
  const built = (codes: string[]) => deriveNavigation(codes, NAVIGATION, BUILT_PAGE_HREFS).map((g) => [g.label, g.items.map((i) => i.href)]);
  const SALES_HOLDERS = ['admin', 'owner', 'sales_rep', 'viewer'];
  const DEFAULT_ROLES = ROLES.filter((r) => r.is_system);
  it('there are eight built-in roles, four of them customer.view holders', () => {
    expect(DEFAULT_ROLES.map((r) => r.name).sort()).toEqual(['admin', 'buyer', 'finance', 'owner', 'purchasing_manager', 'sales_rep', 'viewer', 'warehouse_operator']);
    expect(DEFAULT_ROLES.filter((r) => r.permission_codes.includes('customer.view')).map((r) => r.name).sort()).toEqual(SALES_HOLDERS);
  });
  it.each(DEFAULT_ROLES.map((r) => [r.name, r.permission_codes] as const))('%s', (name, codes) => {
    const sales = built([...codes]).find(([label]) => label === 'Sales');
    // Sales S-1a moved this pin deliberately (owner notice N-9): Orders to pick joins the group, after Sales orders, for the
    // two default fulfilment.create holders, owner and warehouse_operator; the warehouse operator gets a Sales group for it.
    // Sales S-2 moved it again: Sales orders, first in the group, joins for the default sales_order.view holders.
    const orders = codes.includes('sales_order.view') ? ['/sales-orders'] : [];
    const pick = codes.includes('fulfilment.create') ? ['/pick-queue'] : [];
    // Shipments F-1a moved it again: Shipments (/fulfilments), after Orders to pick, joins for the default fulfilment.view
    // holders (owner, admin, warehouse_operator, sales_rep, viewer).
    const shipments = codes.includes('fulfilment.view') ? ['/fulfilments'] : [];
    // Invoices F-2a moved it again: Invoices (/invoices), after Shipments, joins for the default invoice.view holders; finance,
    // which holds no customer.view, now gets a Sales group holding Invoices alone.
    const invoices = codes.includes('invoice.view') ? ['/invoices'] : [];
    // Credit family F-3a moved it again: Returns (/sales-returns), after Invoices (D-3: Credit notes will sit between them at
    // F-3c), joins for the default sales_return.view holders.
    const returns = codes.includes('sales_return.view') ? ['/sales-returns'] : [];
    // Credit family F-3c moved it again: Credit notes (/credit-notes), between Invoices and Returns, joins for the default
    // invoice.view holders (D-3).
    const creditNotes = codes.includes('invoice.view') ? ['/credit-notes'] : [];
    if (SALES_HOLDERS.includes(name)) expect(sales).toEqual(['Sales', [...orders, ...pick, ...shipments, ...invoices, ...creditNotes, ...returns, '/customers']]);
    else if (pick.length + shipments.length + invoices.length + creditNotes.length + returns.length > 0) expect(sales).toEqual(['Sales', [...pick, ...shipments, ...invoices, ...creditNotes, ...returns]]);
    else expect(sales).toBeUndefined();
  });
});
