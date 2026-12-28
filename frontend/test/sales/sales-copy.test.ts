// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as SALES from '@/copy/sales';
import { FULFIL, PICK_QUEUE } from '@/copy/sales';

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

// Shipments F-1a test 39 (f1-ux-copy.md key 72): the commit RED L-2 placeholder describe is gone — the shipments register and
// the shipment page are built, and both back-link labels are FINAL. Their words are pinned literally instead.
describe('Shipments F-1a test 39 — the two shipment back-link labels are final copy', () => {
  it('Back to shipments · Back to the shipment', () => {
    expect(FULFIL.backToFulfilments).toBe('Back to shipments');
    expect(FULFIL.backToShipment).toBe('Back to the shipment');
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
    expect(C.reasonHint).toBe("Shown in this order's History with your name, to people who can open the order. It can't be changed or deleted, so leave out people's names.");
    expect(C.after('SO-000123')).toBe('SO-000123 was cancelled. Nothing more will be shipped on it.');
    expect(C.afterPartly('SO-000123')).toBe('SO-000123 was cancelled. What was already shipped stays shipped, and nothing more will be.');
    expect(C.alreadyCancelled('SO-000123')).toBe('SO-000123 had already been cancelled elsewhere, so this press changed nothing.');
    expect(C.shippedInFull('SO-000123')).toBe("SO-000123 was shipped in full meanwhile, so there's nothing left to cancel.");
    expect(C.interrupted('SO-000123')).toBe("We can't tell whether SO-000123 was cancelled. Press Cancel order to try again.");
    expect(Object.keys(C)).toHaveLength(14);
  });
});

// Sales S-5a T-20a (s5-fe-lead-design.md Revision 1 — FINAL F-7 test 40, with A-16: `confirmedMovedOn` included; G-7: confirming
// sets nothing aside): no string a `CONFIRM_SALES_ORDER` value produces speaks of stock set aside, nor says "available" (the
// S-1a ban, whole word), except `bodyStock`, which says confirming sets nothing aside and is pinned byte for byte instead
// (UX F-5 item 1).
describe('sales S-5a T-20a — Confirm order says nothing about reserved or available stock (bodyStock pinned instead)', () => {
  const BANNED = /reserv|allocat|set aside|secured|guarantee/i;
  const banned = (s: string) => BANNED.test(s) || /\bavailable\b/i.test(s);
  const C = SALES.CONFIRM_SALES_ORDER;

  it('every CONFIRM_SALES_ORDER string but bodyStock is clean (walker not vacuous; confirmedMovedOn walked)', () => {
    const rest = Object.fromEntries(Object.entries(C).filter(([key]) => key !== 'bodyStock'));
    // BK-66 added linesFailed and readAgain; the repeat press's sentences replaced afterMovedOn.
    expect(Object.keys(rest)).toHaveLength(40);
    const all = strings(rest);
    expect(all.length).toBeGreaterThanOrEqual(40);
    expect(all).toEqual(expect.arrayContaining([C.after('S1', 'S2'), C.confirmedMovedOn('S1', 'S2'), C.body, C.bodyRecord]));
    expect(all.filter(banned)).toEqual([]);
  });

  it('the pattern catches the words it bans (plant: "reserved" in after → red)', () => {
    expect(banned('SO-1 is confirmed: its stock is reserved.')).toBe(true);
    expect(banned('SO-1 is confirmed; stock is set aside for it.')).toBe(true);
  });

  it('the S-5a keys read as written (UX F-3 keys 61, 61b, 61c; F-5 item 1 bodyStock byte for byte; F-2 keys 38, 41)', () => {
    expect([C.action, C.confirm, C.dismiss]).toEqual(['Confirm order', 'Confirm order', 'Go back']);
    expect(C.title('SO-000123')).toBe('Confirm SO-000123?');
    expect(C.bodyStock).toBe("It then waits to be picked and shipped. Confirming doesn't set any stock aside for it: another order shipped first can use the same stock, and if there isn't enough when this one is shipped, the shipment is refused.");
    expect(C.body).toBe("Once it's confirmed it can't be changed or deleted; until it's fully shipped it can still be cancelled. Its customer, address, warehouse, lines and prices can no longer be changed on it.");
    expect(C.bodyRecord).toBe("You're recorded as the person who confirmed it. The app doesn't tell the customer: let them know yourself.");
    expect(C.after('SO-000123', 'Main')).toBe("SO-000123 is confirmed: its lines and prices are now fixed. It's waiting to be picked and shipped from Main.");
    expect(C.confirmedNow('SO-000123')).toBe('SO-000123 is confirmed.');
    expect(C.confirmedMovedOn('SO-000123', 'fully shipped')).toBe("SO-000123 is confirmed, and it's now fully shipped.");
    expect(C.confirmedCancelled('SO-000123')).toBe("SO-000123 was confirmed, and it's now cancelled.");
    expect(C.byEither).toBe('Your earlier press may have done it, or someone else did.');
    expect(C.confirmedByEither).toBe('Your earlier press may have confirmed it, or someone else did.');
    expect(C.changedSinceRead).toBe('It was changed after you read it and before it was confirmed, so check it.');
    expect(C.linesUnread).toBe("Its lines couldn't be loaded again, so check them.");
    expect(C.stillUnknown('SO-000123')).toBe("We can't tell whether SO-000123 was confirmed.");
    expect(C.refusedUnknown).toBe('This press was refused. Reload the page to see where the order stands.');
    expect(C.busyUnknown).toBe('This press changed nothing: some of the same records were being changed at the same moment. Try again.');
    expect(C.unsavedHeader).toBe('Save or undo your changes to Customer, Ship to or Warehouse before confirming.');
    expect(C.unsavedLines).toBe('Save or undo your changes to the lines before confirming.');
    expect(C.unaddedLine).toBe("The new line you started isn't on this order yet. To include it, go back and press Add line first.");
    expect(C.totalChanged('120.00 GBP')).toBe('It was confirmed with a total of 120.00 GBP: its lines changed after this page last read them.');
    expect(C.warehouseChanged('North')).toBe('It was confirmed to ship from North: its warehouse changed after this page last read it.');
    expect(C.customerChanged('AC', 'Acme')).toBe('It was confirmed for AC — Acme: its customer changed after this page last read it.');
    expect(C.linesFailed).toBe("This order's lines couldn't be loaded. Press Retry under Lines and check them before confirming.");
    expect(C.readAgain(true)).toBe('This order and its lines have been loaded again. Check them before you confirm it.');
    expect(C.readAgain(false)).toBe('This order has been loaded again. Check it before you confirm it.');
    expect(Object.keys(C)).toHaveLength(41);
    // Moved at S-6b (s6-ux-copy.md key 41): draftNote names deleting, which ships there.
    expect(SALES.SALES_ORDER_PAGE.draftNote).toBe("This is a draft. It can be changed or deleted until it's confirmed.");
    expect(SALES.SALES_ORDERS_LIST.emptyDraft).toBe("No drafts. A new sales order stays a draft until it's confirmed.");
  });
});

// Sales S-6a T-A23 (s6-fe-lead-design.md Revision 1 — FINAL R1-9; s6-ux-copy.md F-3, F-5): every RESTORE_SALES_ORDER member
// byte for byte (the three `after` forms included), and no string it produces speaks of stock set aside or says "available".
// T-A41's three `after` forms are pinned here too (null, 0, 2).
describe('sales S-6a T-A23 — Restore order reads as UX wrote it, and says nothing about reserved or available stock', () => {
  const BANNED = /reserv|allocat|set aside|secured|guarantee/i;
  const banned = (s: string) => BANNED.test(s) || /\bavailable\b/i.test(s);
  const R = SALES.RESTORE_SALES_ORDER;

  it('the S-6a keys read as written (UX F-3 keys 64–67), all 7 members', () => {
    expect(R.action).toBe('Restore order');
    expect(R.after('SO-000123', null)).toBe('SO-000123 was restored as a draft, with the lines it had when it was deleted. Lines deleted on their own before then stay deleted.');
    expect(R.after('SO-000123', 2)).toBe('SO-000123 was restored as a draft, with the lines it had when it was deleted. Lines deleted on their own before then stay deleted: they can be restored from Deleted lines.');
    expect(R.after('SO-000123', 0)).toBe('SO-000123 was restored as a draft, with the lines it had when it was deleted.');
    expect(R.alreadyRestored('SO-000123')).toBe('SO-000123 was already restored.');
    expect(R.interrupted('SO-000123')).toBe("We can't tell whether SO-000123 was restored. Press Restore order to try again.");
    expect(R.warehouseDeleted('SO-000123', 'North')).toBe("SO-000123 can't be restored while its warehouse, North, is deleted: North has to be restored first.");
    expect(R.customerDeleted('SO-000123', 'NW-01', 'Northwind')).toBe("SO-000123 can't be restored while its customer, NW-01 — Northwind, is deleted: that customer has to be restored first.");
    expect(R.clashes('SO-000123')).toBe("SO-000123 can't be restored, because an order or line created since it was deleted clashes with it. Nothing was changed.");
    expect(Object.keys(R)).toHaveLength(7);
    expect(SALES.SALES_ORDERS_LIST.noneArchived).toBe('No archived sales orders. Drafts that are deleted appear here and can be restored from here.');
    expect(SALES.SALES_ORDER_PAGE.deletedBefore + '4 Mar 2026' + SALES.SALES_ORDER_PAGE.deletedAfter).toBe('This draft was deleted on 4 Mar 2026.');
  });

  it('every RESTORE_SALES_ORDER string is clean (walker not vacuous; the three after forms walked)', () => {
    const all = [...strings(R), R.after('S1', null), R.after('S1', 0), R.after('S1', 2)];
    expect(all.length).toBeGreaterThanOrEqual(9);
    expect(all.filter(banned)).toEqual([]);
  });

  it('the pattern catches the words it bans (plant: "reserved" in after → red)', () => {
    expect(banned('SO-1 was restored as a draft; its stock is reserved again.')).toBe(true);
    expect(banned('2 available')).toBe(true);
  });
});

// Sales S-6b T-B23 (s6-fe-lead-design.md Revision 1 — FINAL R1-9; s6-ux-copy.md F-3, F-5 "T-B-copy", with its final-check fixes):
// every DELETE_SALES_ORDER member byte for byte (all 19, alreadyDeleted at UX FINAL's current string), the S-6 forms of draftNote
// and CONFIRM_SALES_ORDER.customerDeleted, and no string it produces speaks of stock set aside or says "available".
describe('sales S-6b T-B23 — Delete order reads as UX wrote it, and says nothing about reserved or available stock', () => {
  const BANNED = /reserv|allocat|set aside|secured|guarantee/i;
  const banned = (s: string) => BANNED.test(s) || /\bavailable\b/i.test(s);
  const D = SALES.DELETE_SALES_ORDER;

  it('the S-6b keys read as written (UX F-3 keys 63, 63b), all 19 members, plus the two S-6 forms', () => {
    expect(D.action).toBe('Delete order');
    expect(D.confirm).toBe('Delete order');
    expect(D.dismiss).toBe('Go back');
    expect(D.close).toBe('Close');
    expect(D.title('SO-000123')).toBe('Delete SO-000123?');
    expect(D.bodyLines).toBe("It moves to the archived sales orders with its lines. Until it's restored from there, it can't be changed or confirmed.");
    expect(D.bodyEmpty).toBe("It moves to the archived sales orders. Until it's restored from there, it can't be changed or confirmed.");
    expect(D.bodyUnknown).toBe("It moves to the archived sales orders with any lines it has. Until it's restored from there, it can't be changed or confirmed.");
    expect(D.unsavedLost).toBe("Your unsaved changes to this draft will be lost. If it's restored, it comes back as it was last saved.");
    expect(D.addInterruptedLost).toBe("We can't tell whether your new line was added. If it wasn't, what you typed will be lost.");
    expect(D.after('SO-000123')).toBe("SO-000123 was deleted. It's now in the archived sales orders.");
    expect(D.afterRestored('SO-000123')).toBe('SO-000123 was deleted, and has since been restored.');
    expect(D.interrupted('SO-000123')).toBe("We can't tell whether SO-000123 was deleted. Press Delete order to try again.");
    expect(D.alreadyDeleted('SO-000123')).toBe("SO-000123 had already been deleted somewhere else, so there was nothing to delete. It's in the archived sales orders.");
    expect(D.restoredMeanwhile('SO-000123')).toBe("SO-000123 was deleted and restored somewhere else just now, so it's still a draft. To delete it, close this and press Delete order again.");
    expect(D.noLongerDraftCancellable('SO-000123', 'confirmed')).toBe("SO-000123 is no longer a draft: it's confirmed, so it can't be deleted. It can still be cancelled.");
    expect(D.noLongerDraftPartly('SO-000123')).toBe("SO-000123 is no longer a draft: it's partly shipped, so it can't be deleted. What hasn't been shipped yet can still be cancelled.");
    expect(D.noLongerDraft('SO-000123', 'fully shipped')).toBe("SO-000123 is no longer a draft: it's fully shipped, so it can't be deleted.");
    expect(D.cancelledMeanwhile('SO-000123')).toBe("SO-000123 was cancelled meanwhile, so it can't be deleted.");
    expect(Object.keys(D)).toHaveLength(19);
    expect(SALES.SALES_ORDER_PAGE.draftNote).toBe("This is a draft. It can be changed or deleted until it's confirmed.");
    expect(SALES.CONFIRM_SALES_ORDER.customerDeleted('SO-000123')).toBe("SO-000123 can't be confirmed, because its customer has been deleted. It can be confirmed once another customer is chosen for it or the customer is restored, or it can be deleted.");
  });

  it('every DELETE_SALES_ORDER string is clean (walker not vacuous; every function form walked)', () => {
    const all = [...strings(D), D.title('S1'), D.after('S1'), D.afterRestored('S1'), D.interrupted('S1'), D.alreadyDeleted('S1'), D.restoredMeanwhile('S1'), D.noLongerDraftCancellable('S1', 'confirmed'), D.noLongerDraftPartly('S1'), D.noLongerDraft('S1', 'fully shipped'), D.cancelledMeanwhile('S1')];
    expect(all.length).toBeGreaterThanOrEqual(19);
    expect(all.filter(banned)).toEqual([]);
  });
});

// Credit family F-3a (f3-ux-copy.md keys 89, 91–94 with R1-1, RF-3, FC-1…FC-5): the words the return surfaces use, pinned word
// for word, and none says a return is in exactly one view (RECONCILE R-2) or names stock as available.
describe('Credit family F-3a — the return sentences read as UX wrote them', () => {
  it('register, page and section sentences', () => {
    expect(SALES.SALES_RETURNS_LIST.heading).toBe('Returns');
    expect(SALES.SALES_RETURNS_LIST.shown(1, '', 'All returns')).toBe('1 return shown in All returns.');
    expect(SALES.SALES_RETURNS_LIST.shown(3, 'RET-1', 'Credit owed')).toBe('3 returns shown in Credit owed. Return number starts with “RET-1”.');
    expect(SALES.SALES_RETURNS_LIST.viewLabels.matched).toBe('Recorded as already credited');
    expect(SALES.SALES_RETURNS_LIST.emptyMatched).toBe('No return has goods recorded as already credited.');
    expect(SALES.SALES_RETURNS_LIST.matchedNote).toBe("Check that these are right. A wrong one can leave the customer short of credit. Only an owner can undo one, on the return's page.");
    expect(SALES.SALES_RETURNS_PAGING.liveRange(2, 'RET-000009', 'RET-000008')).toBe('2 returns shown, newest RET-000009, oldest RET-000008.');
    expect(SALES.SALES_RETURN_PAGE.noteBlocked).toBe("A credit note is owed for this return, but the shipment's invoice has already been paid, so it can't be credited.");
    expect(SALES.SALES_RETURN_PAGE.noteBlockedUndecided).toBe("The shipment's invoice has already been paid, so this return can't be credited now. The decision can still be recorded.");
    expect(SALES.SALES_RETURN_PAGE.noteOwed('INV-000001')).toBe('A credit note is owed for this return, on INV-000001.');
    expect(SALES.SALES_RETURN_PAGE.noteNone).toBe('No credit note can be issued for this return now.');
    expect(SALES.SALES_RETURN_PAGE.noteDeducts).toBe("It's set against the shipment's invoice, so it doesn't need a credit note.");
    expect(SALES.SALES_RETURN_PAGE.decisionOwedReason('RET-000001')).toMatch(/^Before RET-000001 can be credited, someone needs to record/);
    expect(SALES.RETURNS_FOR_SHIPMENT.liveRange(1, 'RET-000001', 'RET-000001')).toBe('1 return shown, RET-000001.');
  });
  it('no shipped sentence sends a decision outside the web app (plant: put the old ending back → red)', () => {
    const files = readdirSync(join(__dirname, '../../src/copy')).filter((f) => f.endsWith('.ts'));
    expect(files.length).toBeGreaterThan(10);
    expect(files.filter((f) => readFileSync(join(__dirname, '../../src/copy', f), 'utf8').includes('in the web app yet'))).toEqual([]);
  });
  it('no return sentence says a return is in exactly one view, or names stock as available', () => {
    const all = strings({ a: SALES.SALES_RETURNS_LIST, b: SALES.SALES_RETURN_PAGE, c: SALES.RETURNS_FOR_SHIPMENT, d: SALES.SALES_RETURN_CREDIT, e: SALES.SALES_RETURN_REASON, f: SALES.SALES_RETURNS_PAGING });
    expect(all.length).toBeGreaterThan(30);
    expect(all.filter((s) => /\bonly (in|one) view\b|\bexactly one\b/i.test(s))).toEqual([]);
    expect(all.filter((s) => /\bavailable\b|in stock/i.test(s))).toEqual([]);
  });
});

// Credit family F-3c (f3-ux-copy.md keys 90, 93 R1 `creditNotes*`, 97 R1, 98, 99 R1, 106): the credit-note words, pinned word for
// word. No sentence says "refund" (key rule §2: credit, never refund), and no amount is baked into a string: the one sentence
// that carries money takes it already rendered.
describe('Credit family F-3c — the credit-note sentences read as UX wrote them', () => {
  it('register, page, the two sections and the reasons', () => {
    expect(SALES.CREDIT_NOTES_LIST.heading).toBe('Credit notes');
    expect(SALES.CREDIT_NOTES_LIST.noReturn).toBe('None: no goods came back');
    expect(SALES.CREDIT_NOTES_LIST.rowLinkName('CN-000002', 'INV-000001')).toBe('CN-000002, crediting INV-000001');
    expect(SALES.CREDIT_NOTES_LIST.shown(1, '')).toBe('1 credit note shown.');
    expect(SALES.CREDIT_NOTES_LIST.shown(3, 'CN-1')).toBe('3 credit notes shown. Credit note number starts with “CN-1”.');
    expect(SALES.CREDIT_NOTES_LIST.noMatch('CN-9')).toBe('No credit note number starts with “CN-9”.');
    expect(SALES.CREDIT_NOTES_LIST).not.toHaveProperty('noneYetBeforeIssue');
    expect(SALES.CREDIT_NOTES_LIST.noneYetReturns).toBe('Go to returns');
    expect(SALES.CREDIT_NOTES_LIST.noneYetPassive).toBe("Credit notes are issued from a return's page.");
    expect(SALES.CREDIT_NOTES_LIST.noneYet).toBe("No credit notes issued yet. A credit note is issued from a return's page.");
    expect(SALES.CREDIT_NOTES_PAGING.liveRange(2, 'CN-000009', 'CN-000008')).toBe('2 credit notes shown, newest CN-000009, oldest CN-000008.');
    expect(SALES.CREDIT_NOTE_PAGE.noReturn).toBe('None: credited without a return');
    expect(SALES.CREDIT_NOTE_PAGE.noteEffect('20.00 GBP', 'INV-000001')).toBe('It lowers what INV-000001 bills by 20.00 GBP.');
    expect(SALES.CREDIT_NOTE_PAGE.readOnlyNote).toBe("A credit note can't be changed, deleted or undone.");
    expect(SALES.CREDIT_NOTE_PAGE.noteAdjustment).toBe('No goods came back for this credit: it was issued without a return, and moved no stock.');
    expect(SALES.CREDIT_NOTES_FOR_INVOICE.heading('INV-000001')).toBe('Credit notes for INV-000001');
    expect(SALES.CREDIT_NOTES_FOR_INVOICE.empty).toBe('Nothing has been credited on this invoice.');
    expect(SALES.CREDIT_NOTES_FOR_INVOICE.loadFailed).toBe("This invoice's credit notes couldn't be loaded.");
    expect(SALES.RETURN_CREDIT_NOTES.heading).toBe('Credit notes for this return');
    expect(SALES.RETURN_CREDIT_NOTES.empty).toBe('No credit note has been issued for this return.');
    expect(SALES.RETURN_CREDIT_NOTES.loadFailed).toBe("This return's credit notes couldn't be loaded.");
    expect(SALES.INVOICE_PAGE.notePartlyCreditedSee).toBe('Its credit notes are listed below.');
    expect(SALES.INVOICE_PAGE.noteCreditedSee).toBe('Its credit notes are listed below.');
    expect(SALES.CREDIT_NOTE_REASON).toEqual({ goods_returned: { label: 'Goods returned' }, damaged_goods_kept: { label: 'Received damaged, kept' }, short_shipped: { label: 'Not received' } });
  });
  it('no credit-note sentence says refund, or names stock as available', () => {
    const all = strings({ a: SALES.CREDIT_NOTES_LIST, b: SALES.CREDIT_NOTES_PAGING, c: SALES.CREDIT_NOTE_PAGE, d: SALES.CREDIT_NOTES_FOR_INVOICE, e: SALES.RETURN_CREDIT_NOTES, f: SALES.CREDIT_NOTE_REASON });
    expect(all.length).toBeGreaterThan(30);
    expect(all.filter((s) => /\brefund/i.test(s))).toEqual([]);
    expect(all.filter((s) => /\bavailable\b|in stock/i.test(s))).toEqual([]);
  });
});

// Credit family F-3d: Issue credit note's sentences, literal (UX key 100 with R1-1, RF-3, FC-2; plant: reword any → red).
describe('Credit family F-3d — Issue credit note reads as UX wrote it', () => {
  it('the confirm, the outcomes and the refusals', () => {
    const I = SALES.ISSUE_CREDIT_NOTE;
    expect([I.action, I.confirm, I.cancel, I.close]).toEqual(['Issue credit note', 'Issue credit note', 'Go back', 'Close']);
    expect(I.title('RET-000004')).toBe('Issue a credit note for RET-000004?');
    expect(I.summaryInvoice('INV-000002')).toBe('Credits: INV-000002');
    expect(I.body('RET-000004', 'INV-000002')).toBe("It credits INV-000002 for what is still owed on each line that came back on RET-000004, at each order line's price. The amount is worked out when it's issued and shows on the credit note.");
    expect(I.linePrefix(1, 'SKU-1 — Bolt')).toBe('Order line 1: SKU-1 — Bolt, ');
    expect(I.bodyFinal).toBe("Once issued, a credit note can't be changed, deleted or undone.");
    expect(I.noVoid('INV-000002')).toBe("Once a credit note is issued, INV-000002 can't be voided.");
    expect(SALES.CREDIT_WITHOUT_RETURN.dialogNoVoid('INV-000002')).toBe(I.noVoid('INV-000002'));
    expect(I.issuedArrival('CN-000007', 'INV-000002')).toBe('CN-000007 was issued. It lowers what INV-000002 bills.');
    expect(I.issuedStayed('CN-000007')).toBe('Credited as CN-000007.');
    expect(I.issuedMeanwhile('CN-000007')).toBe('CN-000007 now shows for this return, so it has been credited. Nothing more needs pressing.');
    expect(I.paidNoCredit('INV-000002')).toBe("INV-000002 has been paid, so it can't be credited.");
    expect(I.changedSinceLoaded('RET-000004')).toBe("RET-000004 changed since this page was loaded, so this wasn't done. Reload the page to see where it stands.");
    // Commit RED L-2: the remaining shipped members, literal from f3-ux-copy.md key 100 (R1, RF-3, FC-2).
    expect(I.linesHeading).toBe('What it credits');
    expect(I.bodyRecord).toBe("The app doesn't tell the customer: let them know yourself.");
    expect(I.noneYetAfterLoss).toBe("No new credit note shows for this return yet. Pressing Issue credit note again is safe: it won't be issued twice.");
    expect(I.unknownAfterLoss).toBe("We can't tell whether the credit note was issued. Pressing Issue credit note again is safe: it won't be issued twice.");
    expect(I.nothingToCredit('RET-000004')).toBe('Nothing is left to credit on RET-000004. Reload the page to see where it stands.');
    expect(I.goToInvoice('INV-000002')).toBe('Go to INV-000002');
    expect(I.decisionOwed('RET-000004')).toBe("Some goods on RET-000004 may be units already credited without a return. Before it can be credited, someone needs to record whether they are. Close this to see what to record.");
    for (const s of [I.issuedArrival('CN-1', 'INV-1'), I.issuedStayed('CN-1'), I.issuedMeanwhile('CN-1')]) expect(s).not.toMatch(/\d+\.\d|GBP|XTS|£|\$/);
  });
});

// Credit without a return: the page's own tests write out what they show; these hold the words it shares and the ones it must not say.
describe('Credit without a return — the shared words and the rules on wording', () => {
  const C = SALES.CREDIT_WITHOUT_RETURN;
  // Plant: write one of them out differently → red.
  it('the reasons, the shared refusals and the arrival read as they do elsewhere', () => {
    expect([C.reasons.short_shipped.label, C.reasons.damaged_goods_kept.label]).toEqual(['Not received', 'Received damaged, kept']);
    expect(C.paid('INV-000002')).toBe("INV-000002 has been paid, so it can't be credited.");
    expect(C.issuedArrival('CN-000007', 'INV-000002')).toBe('CN-000007 was issued. It lowers what INV-000002 bills.');
    expect(C.dialogFinal).toBe("The amount is worked out when it's issued and shows on the credit note. Once issued, a credit note can't be changed, deleted or undone.");
    expect(C.quantityInvalid).toBe(SALES.RECORD_DECISION.quantityInvalid);
    expect([C.lineCell(2, null), C.lineCell(2, { from: null, row: 1, of: 3 }), C.lineCell(2, { from: 'A-01', row: 1, of: 3 }), C.creditName('2, shipped from A-01', 'SKU-1 — Bolt')]).toEqual(['2', '2, part 1 of 3', '2, shipped from A-01', 'Quantity to credit, order line 2, shipped from A-01: SKU-1 — Bolt']);
  });
  it('never says refund, a total, or that stock is available', () => {
    const all = strings({ C });
    expect(all.length).toBeGreaterThan(50);
    expect(all.filter((s) => /\brefund/i.test(s))).toEqual([]);
    expect(all.filter((s) => /\bavailable\b|in stock/i.test(s))).toEqual([]);
    expect(all.filter((s) => /\btotal\b/i.test(s))).toEqual([]);
  });
});
