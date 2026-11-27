import { describe, expect, it } from 'vitest';
import { gateCode, viewerMay } from '@/lib/bff/surface';
import { BUILT_PAGE_HREFS } from '@/lib/routes';
import { BUILT_TARGET_PAGES } from '@/lib/sales/arrival';
import { FULFIL_GATES, ORDER_GATES } from '@/lib/sales/results';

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
