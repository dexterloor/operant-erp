import { describe, expect, it } from 'vitest';
import { gateCode, viewerMay } from '@/lib/bff/surface';
import { BUILT_PAGE_HREFS } from '@/lib/routes';
import { BUILT_TARGET_PAGES } from '@/lib/sales/arrival';
import { CREATE_ORDER_GATES, FULFIL_GATES, ORDER_EDIT_GATES, ORDER_GATES } from '@/lib/sales/results';

// Sales S-1a: the fulfil page and the queue's row links gate on FULFIL_GATES through `viewerMay` (and ST-4b names the
// failed gate through `gateCode`). Both read the client projection, so every gate operation must be wired there, or the
// fulfil page and the whole queue page throw for every viewer. Unmocked on purpose. (It found the gap at S-1a: GetPickList was
// not wired, so both helpers threw; it was then added to scripts/api-surface.client-ops.json.)
describe('FULFIL_GATES are readable by the gate helpers the pages use', () => {
  for (const operation of FULFIL_GATES) {
    it(`viewerMay('${operation}') and gateCode('${operation}') answer without throwing`, () => {
      expect(() => viewerMay(operation, ['fulfilment.view', 'inventory_item.view'])).not.toThrow();
      expect(() => gateCode(operation)).not.toThrow();
    });
  }
});

// Commit RED L-3: the back link's other targets gate on operations that are NOT wired today (GetSalesOrder, ListFulfilments,
// GetFulfilment); each call sits behind its target's built flag, which is false. The commit that flips a flag wires the
// operations it gates in the same commit, or this goes red (the same defect `GetPickList` had, as a named test).
const BACK_TARGET_GATES: readonly (readonly [string, boolean, readonly string[]])[] = [
  ['order', BUILT_TARGET_PAGES.order, ORDER_GATES],
  ['shipment', BUILT_TARGET_PAGES.shipment, ['GetFulfilment']],
  ['fulfilments', BUILT_PAGE_HREFS.includes('/fulfilments'), ['ListFulfilments']],
];
const isWired = (operation: string) => {
  try {
    viewerMay(operation, []);
    return true;
  } catch {
    return false;
  }
};
describe('the back link’s target gates are wired whenever their target is built (commit RED L-3)', () => {
  for (const [target, built, operations] of BACK_TARGET_GATES) {
    it(`${target}: each gate operation is wired, or the target's built flag is false`, () => {
      for (const operation of operations) expect(isWired(operation) || !built, `${operation}: wire it in the commit that flips its flag (${target})`).toBe(true);
      if (built) for (const operation of operations) expect(() => viewerMay(operation, [])).not.toThrow();
    });
  }
});

// Sales S-2 (final check F-2: wire exactly what the browser calls or a gate names, `surface.ts:9-11`): one case per wired
// operation an S-2 gate names. GetSalesOrder: ORDER_GATES on the order page, the list's row links and the fulfil page's
// `canOrder`. ListSalesOrders: the list page's gate and the fulfil not-found's `canSalesOrders` (B-1). ListSalesOrderLines:
// the order page's gate on the lines read and the lines section's ST-4c label (`gateCode`). CreateFulfilment (Ship vs Pick
// list, key 42 / 42b) is wired since S-1b. Each would throw for every viewer if it were not wired.
describe('S-2 gates are readable by the gate helpers the pages use (F-2)', () => {
  for (const operation of ['GetSalesOrder', 'ListSalesOrders', 'ListSalesOrderLines', 'CreateFulfilment'] as const) {
    it(`viewerMay('${operation}') and gateCode('${operation}') answer without throwing`, () => {
      expect(() => viewerMay(operation, ['sales_order.view', 'inventory_item.view'])).not.toThrow();
      expect(() => gateCode(operation)).not.toThrow();
      expect(gateCode(operation)).not.toBeNull();
    });
  }
});

// Sales S-3 (F-2's rule: wire exactly what the browser calls or a gate names): the create page's gates and the list's
// `canCreate` (CREATE_ORDER_GATES), and key 48's link gate (CreateCustomerAddress, GetCustomer). CreateSalesOrder is wired
// by S-3 (the browser calls it); the others were wired by their own families. Each would throw for every viewer if not.
describe('S-3 gates are readable by the gate helpers the pages use', () => {
  for (const operation of [...CREATE_ORDER_GATES, 'CreateCustomerAddress', 'GetCustomer'] as const) {
    it(`viewerMay('${operation}') and gateCode('${operation}') answer without throwing`, () => {
      expect(() => viewerMay(operation, ['sales_order.view', 'sales_order.create'])).not.toThrow();
      expect(gateCode(operation)).not.toBeNull();
    });
  }

  it('CreateSalesOrder is gated on sales_order.create alone (the contract)', () => {
    expect(gateCode('CreateSalesOrder')).toBe('sales_order.create');
    expect(viewerMay('CreateSalesOrder', ['sales_order.create'])).toBe(true);
    expect(viewerMay('CreateSalesOrder', ['sales_order.view'])).toBe(false);
  });
});

// Sales S-4a (s4a-fe-lead-confirms.md Revision 1 — FINAL F-1 D-1, L-2): the order page's editor shows only for a viewer
// passing ORDER_EDIT_GATES, read on the server through `viewerMay`, and the editor names its lost permissions through
// `gateCode`. UpdateSalesOrder is wired by S-4a (the browser calls it); the three reads were wired by their own families.
// Each would throw for every viewer if it were not wired.
describe('S-4a: ORDER_EDIT_GATES are readable by the gate helpers the order page uses (D-1)', () => {
  for (const operation of ORDER_EDIT_GATES) {
    it(`viewerMay('${operation}') and gateCode('${operation}') answer without throwing, gateCode non-null`, () => {
      expect(() => viewerMay(operation, ['sales_order.view', 'sales_order.edit'])).not.toThrow();
      expect(() => gateCode(operation)).not.toThrow();
      expect(gateCode(operation)).not.toBeNull();
    });
  }

  it('UpdateSalesOrder is gated on its one served code, sales_order.edit (re-derived from contracts/api-surface.json)', () => {
    expect(gateCode('UpdateSalesOrder')).toBe('sales_order.edit');
    expect(viewerMay('UpdateSalesOrder', ['sales_order.edit'])).toBe(true);
    expect(viewerMay('UpdateSalesOrder', ['sales_order.view'])).toBe(false);
  });
});
