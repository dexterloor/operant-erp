// @vitest-environment node
import { describe, expect, it } from 'vitest';
import * as SALES from '@/copy/sales';
import { FULFIL, PICK_QUEUE } from '@/copy/sales';
import { BUILT_PAGE_HREFS } from '@/lib/routes';
import { BUILT_TARGET_PAGES } from '@/lib/sales/arrival';

// Sales S-1a T19 (b4-architecture.md Revision 14 R14-4 "The copy"; sales-plan.md Revision 1c §1c-5): no string producible
// by any export of `copy/sales.ts` holds a whole-word, case-insensitive `available` (owner ruling R1: on hand, never a
// figure free to promise), nor "in stock". The strings come from the `strings()` walker of `test/stock/copy.test.ts`,
// functions called on sample arguments. "unavailable" never matches; whether it may appear is a UX review rule, not a check.

/** Every string a copy value can produce: strings as they are, functions called with sample arguments, objects walked. */
function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (typeof value === 'function') {
    const f = value as (...a: unknown[]) => unknown;
    // A count first (the `shown` functions), else every argument a string (`searchBody(q)`); both forms when both run.
    const tries = [['S1', 'S2', 'S3', 'S4', 'S5'].map((s, i) => (i === 0 ? 2 : s)), ['S1', 'S2', 'S3', 'S4', 'S5']];
    return tries.flatMap((args) => {
      try {
        return strings(f(...args));
      } catch {
        return [];
      }
    });
  }
  if (value !== null && typeof value === 'object') return Object.values(value).flatMap(strings);
  return [];
}

describe('sales S-1a T19 — no sales sentence says "available" or "in stock" (R14-4, R1)', () => {
  it('the walker reads every export (not vacuous) and finds neither word', () => {
    const all = strings(SALES);
    expect(all.length).toBeGreaterThan(60);
    expect(all).toEqual(expect.arrayContaining(['Orders to pick', FULFIL.refreshed, FULFIL.binAfter, SALES.SALES_FORBIDDEN.after]));
    // S-1b removes key 19's read-only form (s1b §R1-1): no sentence says the page is for reading only.
    expect(Object.keys(FULFIL)).not.toContain('readOnlyNote');
    expect(all.filter((s) => /for reading only/.test(s))).toEqual([]);
    expect(all.filter((s) => /\bavailable\b|in stock/i.test(s))).toEqual([]);
  });

  it('the pattern is whole word: "unavailable" passes, "Available" and "in stock" fail', () => {
    const banned = (s: string) => /\bavailable\b|in stock/i.test(s);
    expect(banned('unavailable')).toBe(false);
    expect(banned('5 Available')).toBe(true);
    expect(banned('kept in stock')).toBe(true);
  });

  it('UX key 15 and key 5 read as written (on hand; the {at} slot; the sent search)', () => {
    expect(`${FULFIL.binBefore('A-01')}5 ea${FULFIL.binAfter}`).toBe('A-01: 5 ea on hand');
    expect(PICK_QUEUE.shown(1, '', null)).toBe('1 order to pick shown.');
    expect(PICK_QUEUE.shown(3, 'SO-1', 'Main')).toBe('3 orders to pick shown at Main. Order number starts with “SO-1”.');
    expect(PICK_QUEUE.pageShown(2, 'SO-000123', '', 'Main')).toBe('2 orders to pick shown at Main, starting with SO-000123.');
    expect(PICK_QUEUE.searchBody('SO-1')).toBeNull();
    expect(PICK_QUEUE.searchBody('12')).toBe('Order numbers start with SO-.');
  });
});

// Sales S-1b (s1b-ux-copy.md Revision 1 — FINAL §R1-4, with s1b-ux-copy-final-red.md L-3): the keys whose words a later
// edit could drift, read as written.
describe('sales S-1b — the Ship sentences read as written', () => {
  it('key 31 (F1/F2 in the client\'s words, line numbers only), key 21, key 22b, key 24, key 25', () => {
    expect(FULFIL.overShipped('3')).toBe('Nothing was shipped: line 3 would then have more shipped than was ordered.');
    expect(FULFIL.shortOnHand(1, '2')).toBe("Nothing was shipped: the location chosen for line 2 doesn't have as much on hand as you entered.");
    expect(FULFIL.shortOnHand(2, '2 and 5')).toBe("Nothing was shipped: the location chosen for lines 2 and 5 doesn't have enough on hand for all of them.");
    expect(FULFIL.quantityInvalid).toBe('Enter a number like 2 or 2.5, or leave the box empty. Use a point for decimals, no commas, at most 13 digits before the point and at most 6 after it.');
    expect(FULFIL.tooManyLines(201, 200)).toBe('At most 200 lines can be shipped at once, and 201 lines have a quantity. Ship 200 or fewer now, and the rest afterwards.');
    expect(`${FULFIL.after('FUL-000007', 2, 'Main')} ${FULFIL.afterStatus('partly shipped')}`).toBe('FUL-000007 recorded: 2 lines shipped from Main, and stock there is updated. The order is now partly shipped.');
    expect(FULFIL.after('FUL-000007', 1, 'Main')).toBe('FUL-000007 recorded: 1 line shipped from Main, and stock there is updated.');
    expect(FULFIL.afterStatusUnknown).toBe("The order's status couldn't be loaded, and what's shown here may be out of date. Reload the page before you ship anything else.");
    expect(FULFIL.statusUnknown).toBe("Couldn't be loaded");
  });
});

// Commit RED L-2: three back-link labels were UX PLACEHOLDERS (`FULFIL.backToOrder`, `.backToFulfilments`, `.backToShipment`),
// unreachable while their targets are unbuilt. This trips the day a target becomes reachable; the slice that writes the
// label's final copy removes its line. S-2 wrote `backToOrder`'s FINAL copy (s2-ux-copy.md §4) and built the order page,
// so its line is gone; the other two stay.
describe('sales S-1a — the placeholder back-link labels stay unreachable (commit RED L-2)', () => {
  it('no target of a placeholder label is built yet', () => {
    expect(BUILT_TARGET_PAGES.shipment, 'UX owes FULFIL.backToShipment before the shipment page is built').toBe(false);
    expect(BUILT_PAGE_HREFS, 'UX owes FULFIL.backToFulfilments before /fulfilments is built').not.toContain('/fulfilments');
  });
});

// Sales S-5b T-20b (s5-fe-lead-design.md Revision 1 — FINAL F-7 test 17; G-7: no reservation at confirm or cancel): no string
// a `CANCEL_SALES_ORDER` value produces speaks of stock set aside, nor says "available" (the S-1a ban, whole word).
describe('sales S-5b T-20b — Cancel order says nothing about reserved or available stock', () => {
  const BANNED = /reserv|allocat|set aside|secured|guarantee/i;
  const banned = (s: string) => BANNED.test(s) || /\bavailable\b/i.test(s);

  it('every CANCEL_SALES_ORDER string is clean (walker not vacuous)', () => {
    const all = strings(SALES.CANCEL_SALES_ORDER);
    expect(all.length).toBeGreaterThanOrEqual(14);
    expect(all).toEqual(expect.arrayContaining([SALES.CANCEL_SALES_ORDER.bodyPartly, SALES.CANCEL_SALES_ORDER.after('S1')]));
    expect(all.filter(banned)).toEqual([]);
  });

  it('the pattern catches the words it bans (plant: "reserved" in after → red)', () => {
    expect(banned('SO-1 was cancelled. Its reserved stock is released.')).toBe(true);
    expect(banned('Stock allocated to it is freed.')).toBe(true);
    expect(banned('2 available')).toBe(true);
    expect(banned('unavailable')).toBe(false);
  });

  it('the S-5b keys read as written (UX F-3 keys 62, 62b; F-2 key 41)', () => {
    const C = SALES.CANCEL_SALES_ORDER;
    expect([C.action, C.confirm, C.dismiss, C.close, C.reason]).toEqual(['Cancel order', 'Cancel order', 'Keep order', 'Close', 'Reason (optional)']);
    expect(C.title('SO-000123')).toBe('Cancel SO-000123?');
    expect(C.reasonHint).toBe('Kept with the record of the cancellation. Nothing in the app shows it yet.');
    expect(C.after('SO-000123')).toBe('SO-000123 was cancelled. Nothing more will be shipped on it.');
    expect(C.afterPartly('SO-000123')).toBe('SO-000123 was cancelled. What was already shipped stays shipped, and nothing more will be.');
    expect(C.alreadyCancelled('SO-000123')).toBe('SO-000123 had already been cancelled elsewhere, so this press changed nothing.');
    expect(C.shippedInFull('SO-000123')).toBe("SO-000123 was shipped in full meanwhile, so there's nothing left to cancel.");
    expect(C.interrupted('SO-000123')).toBe("We can't tell whether SO-000123 was cancelled. Press Cancel order to try again.");
    expect(Object.keys(C)).toHaveLength(14);
  });
});
