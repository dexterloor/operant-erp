// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ITEM_PAGE } from '@/copy/items';
import { LOCATION_KIND_LABELS } from '@/copy/kinds';
// @ts-expect-error — plain ESM script without type declarations
import { readInputs } from '../../scripts/api-surface-lib.mjs';
import * as STOCK from '@/copy/stock';
import { reasonWords, STOCK_COUNT, STOCK_LEVELS, STOCK_MOVE, STOCK_MOVE_DESTINATION, STOCK_LOCATION_MARKER, STOCK_MOVEMENT_PAGE, STOCK_MOVEMENT_REASON, STOCK_MOVEMENT_SOURCE, STOCK_MOVEMENTS_FILTER, STOCK_MOVEMENTS_LIST, STOCK_MOVEMENTS_PAGING, STOCK_SCOPE, STOCK_WITHHELD } from '@/copy/stock';
import { quantitySpoken } from '@/copy/units';
import type { SourceWord } from '@/lib/stock/source';

// Stock ST-1 (stock-plan.md §6.8; stock-st1-red.md L-12; UX B-0's ban): no stock-family sentence says or implies that stock
// is available, in stock, reserved or pickable (G-7, G-47's R-4), names a History or audit view (no History view is
// built, and most stock keepers can't open the audit log), or offers to undo; and no button or link label offers a move, an
// adjustment, a transfer or a correction. A past count or move named as a
// fact (*Count correction*, *Moved in*) is allowed: it is what happened. Stock ST-3a-2: counting is offered now, so `count`
// and `record` left the list, and Count's own labels joined it.
// Stock ST-3c-2 (UX `stock-st3c-ux-copy.md` §12): moving is offered now, so `move` left the list as `count` did, Move's labels
// joined it. The note is shown on the movement's page now, so neither `noteHint` says `audit` any more, and no string is excepted.

const BANNED = /\b(available|in stock|reserved|pickable|history|audit|undo)\b/i;
const ACTION_WORDS = ['adjustment', 'adjust', 'transfer', 'correct'];

/** Every string a copy value can produce: strings as they are, functions called with sample arguments, objects walked. */
function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (typeof value === 'function') {
    const f = value as (...a: unknown[]) => unknown;
    // A function of a list (STOCK_WITHHELD.body) is called with one and two labels; any other with sample arguments.
    if (f.length === 1 && /labels/.test(String(f))) return [...strings(f(['S1'])), ...strings(f(['S1', 'S2']))];
    return strings(f(...['S1', 'S2', 'S3', 'S4', 'S5'].map((s, i) => (i === 0 ? 2 : s))));
  }
  if (value !== null && typeof value === 'object') return Object.values(value).flatMap(strings);
  return [];
}

/** The copy keys this slice renders as a button or link label. */
const LABELS = (page: { itemMovementsLink: (sku: string) => string; backToList: string } = STOCK_MOVEMENT_PAGE) => [
  STOCK_MOVEMENTS_FILTER.clear,
  STOCK_MOVEMENTS_LIST.noneYetLink,
  page.itemMovementsLink('WID-001'),
  page.backToList,
  STOCK_MOVEMENTS_PAGING.pager.previous,
  STOCK_MOVEMENTS_PAGING.pager.next,
  STOCK_MOVEMENTS_PAGING.noMore.action,
  STOCK_MOVEMENT_SOURCE.goodsReceipt,
  STOCK_MOVEMENT_SOURCE.matchingMoveIn,
  STOCK_MOVEMENT_SOURCE.matchingMoveOut,
  STOCK_MOVEMENT_SOURCE.receiptWithNumber('GR-000123'),
  STOCK_MOVEMENT_SOURCE.movedTo('B-02'),
  STOCK_MOVEMENT_SOURCE.movedFrom('B-02'),
  ITEM_PAGE.movementsLink,
  // Stock ST-2 (stock-st2-plan.md §7.6): the stock-on-hand links and buttons.
  ITEM_PAGE.stockLink,
  STOCK_LEVELS.changeLocation,
  STOCK_LEVELS.noneYetLink,
  STOCK_LEVELS.itemMovementsLink,
  STOCK_LEVELS.backToItem,
  STOCK_LEVELS.chooseLocationInstead,
  STOCK_LEVELS.chooseItemInstead,
  STOCK_SCOPE.warehouseOption('WH-1', 'Main'),
  STOCK_SCOPE.locationOption('A-01', 'Bin'),
  STOCK_SCOPE.noWarehousesYetLink,
  STOCK_SCOPE.changeWarehouse,
  STOCK_SCOPE.clearFind,
  // Stock ST-3a-2: Count and its form.
  STOCK_COUNT.count,
  STOCK_COUNT.countNameItem('WID-001', 'Widget'),
  STOCK_COUNT.countNameLocation('A-01', 'WH-1', 'Main'),
  STOCK_COUNT.submit,
  STOCK_COUNT.cancel,
  STOCK_COUNT.close,
  STOCK_COUNT.countAgain,
  STOCK_COUNT.seeChanges,
  STOCK_COUNT.refreshFigures,
  // Stock ST-3c-2: Move, its choice and its form.
  STOCK_MOVE.move,
  STOCK_MOVE.moveNameItem('WID-001', 'Widget'),
  STOCK_MOVE.moveNameLocation('A-01', 'WH-1', 'Main'),
  STOCK_MOVE.back,
  STOCK_MOVE.submit,
  STOCK_MOVE.cancel,
  STOCK_MOVE.close,
  STOCK_MOVE.sendAgain,
  STOCK_MOVE.changeMove,
  STOCK_MOVE.startNewMove,
  STOCK_MOVE.dontMakeThisMove,
  STOCK_MOVE.checkMove,
  STOCK_MOVE.seeChanges('A-01'),
  STOCK_MOVE.seeItemView('WID-001'),
  STOCK_MOVE.refreshFigures,
  STOCK_MOVE_DESTINATION.next,
  STOCK_MOVE_DESTINATION.dismiss,
];
const offersAnAction = (label: string) => [...ACTION_WORDS, 'export', 'download'].includes(label.trim().split(/\s+/)[0]!.toLowerCase());

describe('6.8 — the stock copy’s word ban (UX B-0)', () => {
  it('no stock-family string names availability, a reservation, picking, a History or audit view, or undo', () => {
    const all = [...strings(STOCK), ITEM_PAGE.movementsLink];
    expect(all.length).toBeGreaterThan(40);
    expect(all.filter((s) => BANNED.test(s))).toEqual([]);
  });

  it('each note’s hint says where it is shown, with whose name, to whom, that it stays, and to leave out people’s names', () => {
    expect(STOCK_COUNT.noteHint).toBe("Say what happened to the stock, and leave out people's names. The note is shown on the movement's page with your name, to people who can open it. It can't be changed or deleted.");
    expect(STOCK_MOVE.noteHint).toBe("Say why the stock is moving, if it helps, and leave out people's names. The note is shown on the page of each movement with your name, to people who can open it. It can't be changed or deleted.");
  });

  it('no button or link label offers a move, an adjustment, a transfer or a correction', () => {
    expect(LABELS().filter(offersAnAction)).toEqual([]);
  });

  it('planted control (M31): "Transfer stock" as a link label, and "available" in a sentence, are red', () => {
    // Stock ST-3c-2: "move" left ACTION_WORDS (moving is offered now), so the planted label is a transfer.
    expect(LABELS({ ...STOCK_MOVEMENT_PAGE, backToList: 'Transfer stock' }).filter(offersAnAction)).toEqual(['Transfer stock']);
    expect(BANNED.test('Stock available in A-01.')).toBe(true);
    expect(BANNED.test('No stock movements for WID-001 yet.')).toBe(false);
  });
});

describe('the reason and source words (UX B-1, B-2)', () => {
  it('six served reasons and a fallback that never shows the raw value', () => {
    expect(Object.keys(STOCK_MOVEMENT_REASON)).toEqual(['receipt', 'fulfilment', 'return', 'adjustment', 'transfer_out', 'transfer_in', 'other']);
    expect(reasonWords('fulfilment')).toEqual({ label: 'Shipped', spoken: 'shipped' });
    expect(reasonWords('zzz')).toEqual({ label: 'Other change', spoken: 'other change' });
    expect(reasonWords('constructor')).toEqual({ label: 'Other change', spoken: 'other change' });
  });

  it('every source word the closed table can return has a copy entry', () => {
    const words: SourceWord[] = ['goodsReceipt', 'fulfilment', 'customerReturn', 'matchingMoveIn', 'matchingMoveOut', 'none', 'other'];
    for (const w of words) expect(typeof STOCK_MOVEMENT_SOURCE[w]).toBe('string');
  });
});

describe('stock ST-2 — the stock-on-hand copy (UX stock-st2-ux-copy.md Revision 1)', () => {
  const ST2 = [STOCK_LEVELS, STOCK_SCOPE, STOCK.STOCK_ITEMS, STOCK_LOCATION_MARKER, STOCK_WITHHELD, ITEM_PAGE.stockLink].flatMap(strings);

  it('the word ban widens for the new groups: also "out of stock" and "free" (UX B-0)', () => {
    expect(ST2.length).toBeGreaterThan(50);
    expect(ST2.filter((x) => BANNED.test(x) || /\b(out of stock|free)\b/i.test(x))).toEqual([]);
  });

  it('stock by item only: what the page says to a viewer who can’t list locations', () => {
    expect(STOCK_LEVELS.shippingNote).toBe("Stock marked Quarantine or Archived can't be shipped from where it is. This doesn't show how much is already promised to customers.");
    expect(STOCK_SCOPE.introItems).toBe('Choose an item to see how much is on hand in each location.');
    expect(STOCK_SCOPE.locationNeeds(['View locations'])).toBe('Looking at one location needs the View locations permission. You can choose an item instead.');
    expect(STOCK_SCOPE.locationNeeds(['View locations', 'View warehouses'])).toBe('Looking at one location needs the View locations and View warehouses permissions. You can choose an item instead.');
  });

  it('the Quarantine badge is the location kind’s label (UX rule 4)', () => {
    expect(STOCK_LOCATION_MARKER.quarantine).toBe(LOCATION_KIND_LABELS.quarantine!.label);
  });

  it('no copy/stock string names an operation (it backs G-47 rule (b): the movement pages import this file)', () => {
    const operations = Object.keys((readInputs() as { surface: { operations: Record<string, unknown> } }).surface.operations);
    expect(operations.length).toBeGreaterThan(100);
    expect(strings(STOCK).filter((x) => operations.some((op) => new RegExp(`\\b${op}\\b`).test(x)))).toEqual([]);
  });

  it('the parts of a badge-carrying phrase join, with no badge, into UX’s sentence', () => {
    const s = STOCK_LEVELS.scopeLocation;
    expect(`${s.lead}A-01${s.in}${s.warehouse('WH-1', 'Main warehouse')}${s.end}`).toBe("Showing what's stored in A-01 in WH-1 — Main warehouse.");
    expect(`${STOCK_LEVELS.captionLocation.lead}A-01${STOCK_LEVELS.captionLocation.end}`).toBe('Items in A-01, by SKU');
    expect(STOCK_WITHHELD.body(['View locations'])).toBe('To see stock here you also need the View locations permission.');
    expect(STOCK_WITHHELD.body(['View locations', 'View warehouses'])).toBe('To see stock here you also need the View locations and View warehouses permissions.');
    expect([STOCK_WITHHELD.heading(1), STOCK_WITHHELD.heading(2)]).toEqual(['Stock on hand needs one more permission.', 'Stock on hand needs two more permissions.']);
  });
});

describe('stock ST-3a-2 — Count’s copy (UX stock-st3-ux-copy.md)', () => {
  const join = (s: { before: string; after: string }, figure: string) => `${s.before}${figure}${s.after}`;

  it('the words no count sentence may use: a difference is never asked for, and nothing promises what can be picked', () => {
    const all = strings(STOCK_COUNT);
    expect(all.length).toBeGreaterThan(50);
    // Stock ST-3c-2 (item 13; UX stock-st3c-ux-copy.md §10): mayBeOutOfDate says why the page wasn't read again, and is the one
    // count sentence that names the server.
    expect(all.filter((x) => /\b(out of stock|free|adjust\w*|undo|version|server)\b/i.test(x))).toEqual([STOCK_COUNT.mayBeOutOfDate]);
  });

  it('the parts join into the sentences', () => {
    expect(join(STOCK_COUNT.recorded('A-01', 'WIDGET-1', '5', '+3'), '8 boxes')).toBe('Count recorded. A-01 now holds 8 boxes of WIDGET-1 (was 5, change +3).');
    expect(join(STOCK_COUNT.recordedEarlier('A-01', 'WIDGET-1', '5', '+3'), '8 boxes')).toBe('Count recorded. WIDGET-1 in A-01 was counted at 8 boxes (was 5, change +3).');
    expect(join(STOCK_COUNT.matches('A-01', 'WIDGET-1'), '8')).toBe('Nothing to change: your count of WIDGET-1 in A-01 matches the record (8). Nothing was recorded.');
    expect(join(STOCK_COUNT.matchesUnsure('A-01', 'WIDGET-1'), '8')).toBe('Nothing to change: your count of WIDGET-1 in A-01 matches the record (8).');
  });

  it('an announced figure takes its unit as a word, or stays bare', () => {
    expect([quantitySpoken('8', 'BOX'), quantitySpoken('8', 'EA'), quantitySpoken('8', 'ZZ'), quantitySpoken('8', null)]).toEqual(['8 boxes', '8 each', '8 ZZ', '8']);
  });
});

describe('stock ST-3c-2 — Move’s words that make a promise, pinned literally (roles final RED L-3; UX §13)', () => {
  it('Don’t make this move’s two hints, and the figure the move was started with', () => {
    expect(STOCK_MOVE.dontMakeHint).toBe(
      "An earlier attempt that got no answer may still be recorded once. If you make this move again from this tab, it can't be recorded twice, unless you sign out here first. Check the figures before you make it anywhere else.",
    );
    expect(STOCK_MOVE.dontMakeHintNotKept).toBe(
      "An earlier attempt that got no answer may still be recorded once. This browser isn't keeping this move, so if the page reloads, making it again could record it twice. Check the figures before you make it again.",
    );
    expect(STOCK_MOVE.figureAtOpen('A-01')).toEqual({ before: 'When you started this move, A-01 held ', after: '.' });
    expect(STOCK_MOVE.moreThanHeld('A-01')).toEqual({ before: "That's more than the ", after: ' on record in A-01 when you started this move.' });
    // UX §14.1 (ST-3c-2 commit RED L-4).
    expect(STOCK_MOVE.thisAttemptRefusedField(1)).toBe('This attempt was refused. The reason is beside the marked field below.');
    expect(STOCK_MOVE.thisAttemptRefusedField(2)).toBe('This attempt was refused. The reasons are beside the marked fields below.');
  });
});

// UX §14.2: the location choice's 403 sentence (the house lost-permission sentence around the refusing read's label), and the
// two codes passed from the page, never computed below it.
describe('UX §14.2 — the location choice names the refusing read’s permission', () => {
  it('both choices use the house sentence, exactly', () => {
    for (const f of [STOCK.STOCK_COUNT_LOCATION_CHOICES.forbidden, STOCK_MOVE_DESTINATION.forbidden]) {
      expect(f.before).toBe('This needs the ');
      expect(f.after).toBe(' permission, which you no longer have. Your workspace administrator can grant it.');
    }
  });

  it('the page passes ListWarehouses’ and ListStorageLocations’ codes to the count and to Move', () => {
    const page = readFileSync(path.resolve(__dirname, '../../src/app/(app)/stock/page.tsx'), 'utf8');
    expect(page).toMatch(/const locationChoicePermissions = \{ warehouses: gateCode\('ListWarehouses'\), locations: gateCode\('ListStorageLocations'\) \};/);
    expect(page).toMatch(/const count = \{[^\n]*locationChoicePermissions \};/);
    expect(page).toMatch(/const move = \{[^\n]*locationChoicePermissions \};/);
  });
});

// ST3-R3, UX §14.3 Revision 1 FINAL: a kept value the re-read no longer lists.
describe('ST3-R3 — noLongerListed', () => {
  it('says the code or name, exactly, in both choices', () => {
    for (const f of [STOCK.STOCK_COUNT_LOCATION_CHOICES.noLongerListed, STOCK_MOVE_DESTINATION.noLongerListed]) {
      expect(f('Q-09')).toBe("Q-09 isn't listed any more. Choose another.");
      expect(f('North')).toBe("North isn't listed any more. Choose another.");
    }
  });
});
