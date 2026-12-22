// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ADD_SALES_LINE, DELETE_SALES_LINE, EDIT_SALES_LINE, RESTORE_SALES_LINE, SALES_ITEM_CHOICES, SALES_ORDER_HEADER, SALES_ORDER_LINES } from '@/copy/sales';

// Sales S-4b1's line copy reads as UX wrote it (s4b-ux-copy.md Revision 1 — FINAL F-3, F-5, and "Final-check fixes applied":
// keys 54c, 56, 56b, 57–59, 59b, 59c). Every literal is pinned exactly; the words are UX's, so a change here is a UX change.
// S-4b2 (keys 56–60, 59c; F-4): DELETE_SALES_LINE, RESTORE_SALES_LINE, Deleted lines (key 60), `itemNote`, and `lineGone`'s
// two-argument form (it replaced S-4b1's one-argument form, whose T-34 pin moved here as T-34b's copy half).

const SALES_FILE = join(process.cwd(), 'src', 'copy', 'sales.ts');

/** Every string a copy value produces: strings as they are, functions on sample arguments, objects walked. */
function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (typeof value === 'function') {
    const f = value as (...a: unknown[]) => unknown;
    // Both boolean branches of `restorable` (F-5: "functions called with sample arguments, both boolean branches").
    return [strings(f(3, 'SKU-C', true)), strings(f(3, 'SKU-C', false)), strings(f(3, false)), strings(f(3, true)), strings(f('SKU-C', 'Crates', 'S3'))].flat();
  }
  if (value !== null && typeof value === 'object') return Object.values(value).flatMap(strings);
  return [];
}

describe('S-4b1 line copy reads as written', () => {
  it('ADD_SALES_LINE (keys 56–59, 59b)', () => {
    expect(ADD_SALES_LINE.rowName).toBe('New line');
    expect(ADD_SALES_LINE.chooseItem).toBe('Choose an item');
    expect(ADD_SALES_LINE.chooseItemName).toBe('Choose an item for the new line');
    expect(ADD_SALES_LINE.chosenItem('SKU-C', 'Crates')).toBe('SKU-C — Crates');
    expect(ADD_SALES_LINE.change).toBe('Change');
    expect(ADD_SALES_LINE.changeName).toBe('Change item, new line');
    expect(ADD_SALES_LINE.quantityName).toBe('Quantity, new line');
    expect(ADD_SALES_LINE.unitPriceName).toBe('Unit price, new line');
    expect(ADD_SALES_LINE.quantity).toBe('Quantity');
    expect(ADD_SALES_LINE.quantityHint).toBe("In the item's unit. Use a point for decimals and no commas, for example 2.5.");
    expect(ADD_SALES_LINE.unitPrice('GBP')).toBe('Unit price (GBP)');
    expect(ADD_SALES_LINE.unitPriceHint).toBe("The price of one of the item's units on this order. It can be changed while the order is a draft.");
    expect(ADD_SALES_LINE.perUnit('KG')).toBe('per KG');
    expect(ADD_SALES_LINE.itemRequired).toBe('Choose an item for this line.');
    expect(ADD_SALES_LINE.quantityRequired).toBe('Enter a quantity greater than 0.');
    expect(ADD_SALES_LINE.unitPriceRequired).toBe('Enter the unit price, or 0.');
    expect(ADD_SALES_LINE.quantityInvalid).toBe(
      'Enter a number greater than 0, like 2 or 2.5. Use a point for decimals and no commas, with at most 13 digits before the point and 6 after it.',
    );
    expect(ADD_SALES_LINE.unitPriceInvalid).toBe(
      'Enter a price of 0 or more, like 12 or 12.50. Use a point for decimals and no commas, with at most 15 digits before the point and 4 after it.',
    );
    expect(ADD_SALES_LINE.totalTooLarge).toBe(
      "This would make the order's total too large to store: a total can have at most 15 digits before the point. Lower the quantity or the unit price.",
    );
    expect(ADD_SALES_LINE.itemGone).toBe("The item you chose has since been deleted, so it can't go on this order. Press Change to choose another.");
    expect(ADD_SALES_LINE.submit).toBe('Add line');
    expect(ADD_SALES_LINE.after(3, 'SKU-C')).toBe('Line 3 added: SKU-C.');
    expect(ADD_SALES_LINE.afterListStale(3, 'SKU-C')).toBe("Line 3 added: SKU-C. We couldn't load the lines again, so they may be out of date.");
    expect(ADD_SALES_LINE.interrupted('SKU-C')).toBe("We can't tell whether SKU-C was added. Stay on this page and press Add line again: it won't be added twice.");
    expect(ADD_SALES_LINE.earlierAdded).toBe(
      "Your earlier press of Add line was recorded, so this one wasn't. The line it added now shows above, and your entries are still in the row with Add line, so check them before you press Add line again.",
    );
    expect(ADD_SALES_LINE.earlierAddedReload).toBe(
      "Your earlier press of Add line was recorded, so this one wasn't. Before you add anything else, reload the page to see the lines as they are now.",
    );
    expect(Object.keys(ADD_SALES_LINE)).toHaveLength(26);
  });

  it('EDIT_SALES_LINE (keys 59, 59c)', () => {
    expect(EDIT_SALES_LINE.quantityName(2)).toBe('Quantity, line 2');
    expect(EDIT_SALES_LINE.unitPriceName(2)).toBe('Unit price, line 2');
    expect(EDIT_SALES_LINE.save).toBe('Save line');
    expect(EDIT_SALES_LINE.saveName(2)).toBe('Save line 2');
    expect(EDIT_SALES_LINE.saved(2)).toBe('Line 2 was saved.');
    expect(EDIT_SALES_LINE.savedListStale(2)).toBe("Line 2 was saved. We couldn't load this order again, so the total may be out of date.");
    expect(EDIT_SALES_LINE.interrupted(2)).toBe("We can't tell whether your changes to line 2 were saved. Press Save line to try again.");
    expect(EDIT_SALES_LINE.lineGone(2, false)).toBe("Line 2 has been deleted, so your changes weren't saved.");
    expect(EDIT_SALES_LINE.lineGone(2, true)).toBe("Line 2 has been deleted, so your changes weren't saved. It can be restored from Deleted lines.");
    expect(EDIT_SALES_LINE.itemNote).toBe('To change the item on a line, delete the line and add a new one.');
    expect(EDIT_SALES_LINE.lineChanged(2)).toBe(
      "Line 2 was deleted and restored somewhere else while you were editing it, so your changes weren't saved. What you typed is still in its boxes.",
    );
    expect(Object.keys(EDIT_SALES_LINE)).toHaveLength(10);
  });

  it('SALES_ITEM_CHOICES (key 56b)', () => {
    expect(SALES_ITEM_CHOICES.title).toBe('Choose an item');
    expect(SALES_ITEM_CHOICES.heading).toBe('Items');
    expect(SALES_ITEM_CHOICES.dismiss).toBe('Go back');
    expect(SALES_ITEM_CHOICES.archivedNote).toBe("Deleted items aren't listed.");
    expect(SALES_ITEM_CHOICES.search).toBe('Search by SKU');
    expect(SALES_ITEM_CHOICES.placeholder).toBe('Start of a SKU');
    expect(SALES_ITEM_CHOICES.hint).toBe("Item names can't be searched. SKUs are matched as typed, so capitals and spaces count.");
    expect([SALES_ITEM_CHOICES.sku, SALES_ITEM_CHOICES.name, SALES_ITEM_CHOICES.unit, SALES_ITEM_CHOICES.choose]).toEqual(['SKU', 'Name', 'Unit', 'Choose']);
    expect(SALES_ITEM_CHOICES.chooseItem('SKU-C')).toBe('Choose SKU-C');
    expect(SALES_ITEM_CHOICES.shown(1, '')).toBe('1 item shown.');
    expect(SALES_ITEM_CHOICES.shown(4, 'ab')).toBe('4 items shown. SKU starts with “ab”.');
    expect(SALES_ITEM_CHOICES.pageShown(1, 'A', 'A')).toBe('1 item shown, A.');
    expect(SALES_ITEM_CHOICES.pageShown(3, 'A', 'C')).toBe('3 items shown, A to C.');
    expect(SALES_ITEM_CHOICES.searched('ab')).toBe('SKU starts with “ab”.');
    expect(SALES_ITEM_CHOICES.pager).toEqual({ previous: 'Previous', next: 'Next' });
    expect(SALES_ITEM_CHOICES.noMore).toEqual({ heading: 'There are no more items here.', body: 'The list changed after the page you were on was loaded.', action: 'Back to the first page' });
    expect(SALES_ITEM_CHOICES.noneYet).toBe('No items yet. A sales order line needs an item, and items are added on the Items page.');
    expect(SALES_ITEM_CHOICES.allArchived).toBe('No items to choose from. Every item here has been deleted, and a deleted item can be restored from the archived items.');
    expect(SALES_ITEM_CHOICES.noMatch('ab')).toBe("No item's SKU starts with “ab”.");
    expect(SALES_ITEM_CHOICES.clearSearch).toBe('Clear search');
    expect(SALES_ITEM_CHOICES.loadFailed).toBe("The items couldn't be loaded.");
    expect(SALES_ITEM_CHOICES.loading).toBe('Loading items');
    expect(Object.keys(SALES_ITEM_CHOICES)).toHaveLength(23);
  });

  it('the three SALES_ORDER_LINES additions and key 54c', () => {
    expect(SALES_ORDER_LINES.quantity).toBe('Quantity');
    expect(SALES_ORDER_LINES.actions).toBe('Actions');
    expect(SALES_ORDER_LINES.emptyNote).toBe('Add what the customer is ordering, one item per line.');
    expect(SALES_ORDER_HEADER.addressChangedElsewhere).toBe(
      "The address you chose can't be used, because this order or that address was changed somewhere else after this page was loaded. Reload the page to see the order as it is now.",
    );
  });

  it('the two sales.ts header lines read as UX wrote them', () => {
    // Invoices F-2b (f2-ux-copy.md key 82): the rule line gains Issue invoice's three served sentences.
    const source = readFileSync(SALES_FILE, 'utf8');
    const lines = source.split('\n');
    expect(lines).toContain(
      "// Sales S-4b: a draft order's lines (ADD_SALES_LINE, EDIT_SALES_LINE, DELETE_SALES_LINE, RESTORE_SALES_LINE, SALES_ITEM_CHOICES; Deleted lines in SALES_ORDER_LINES; SALES_ORDER_HEADER.addressChangedElsewhere), from sales-wip/s4b/s4b-ux-copy.md Revision 1 — FINAL (keys 54c, 56–60, 56b, 59b, 59c).",
    );
    expect(lines).toContain(
      '// A server sentence renders as served only where its key says so: under NOT_SHIPPED, an archived order (F5) and the two numbering refusals (F7a, F7b) (S-1b); on the new order page, the number race, numbers exhausted and contention (S-3); on the header Save, contention (S-4a); on the line actions, contention, and on Add line the add race (S-4b); on Confirm order and Cancel order, contention (S-5); on Delete order and Restore order, contention (S-6), and on Restore order the deleted-item rule (BK-62); on Issue invoice, the two numbering refusals and contention (F-2b). Every other refusal, and every served sentence that carries a quantity, is said in these words.',
    );
    // Sales S-5a (s5-fe-lead-design.md A-17; s5-ux-copy.md F-3): the rule line names Confirm order's contention as well as Cancel
    // order's, and the S-5 header line names both slices' keys (S-5b's forms replaced).
    expect(lines).toContain(
      '// Sales S-5: confirming and cancelling an order on its page (CONFIRM_SALES_ORDER, CANCEL_SALES_ORDER; the S-5 forms of draftNote, confirmedNote, partlyShippedNote and emptyDraft), from sales-wip/s5/s5-ux-copy.md (keys 38, 41, 61, 61b, 61c, 62, 62b).',
    );
    expect(source).not.toContain('// Sales S-5: cancelling an order on its page');
    // Sales S-6a (s6-ux-copy.md F-3): the rule line gains Restore order's contention, and the S-6a header line follows the S-5 one.
    // Sales S-6b moved both (s6-ux-copy.md F-3): the rule line names Delete order's contention too, and the S-6 header line
    // replaces S-6a's.
    expect(lines).toContain(
      "// Sales S-6: deleting a draft and restoring it (DELETE_SALES_ORDER, RESTORE_SALES_ORDER; the S-6 forms of draftNote, noneArchived and CONFIRM_SALES_ORDER.customerDeleted), from sales-wip/s6/s6-ux-copy.md (keys 38, 41, 61b, 63, 63b, 64–67).",
    );
    expect(source).not.toContain('// Sales S-6a: restoring a deleted draft');
    expect(source).not.toContain('only three server sentences render');
  });
});

describe('S-4b1 line copy rules', () => {
  const lineCopy = [
    ...strings(ADD_SALES_LINE),
    ...strings(EDIT_SALES_LINE),
    SALES_ORDER_LINES.quantity,
    SALES_ORDER_LINES.actions,
    SALES_ORDER_LINES.emptyNote,
    SALES_ORDER_HEADER.addressChangedElsewhere,
  ];
  const choicesButAllArchived: Record<string, unknown> = { ...SALES_ITEM_CHOICES };
  delete choicesButAllArchived.allArchived;

  it('the walker reads every line string (not vacuous)', () => {
    expect(lineCopy.length).toBeGreaterThan(40);
  });

  it('no line sentence says "archived" or "retry key" (allArchived is the one exception: it points at the archived items view)', () => {
    for (const s of [...lineCopy, ...strings(choicesButAllArchived)]) {
      expect(s, s).not.toMatch(/archived/i);
      expect(s, s).not.toMatch(/retry key|idempotency/i);
    }
    expect(SALES_ITEM_CHOICES.allArchived).toContain('archived items');
  });

  it('neither interrupted sentence tells the person to reload (the row holds one key; a reload would lose it)', () => {
    expect(ADD_SALES_LINE.interrupted('SKU-C')).not.toMatch(/reload/i);
    expect(EDIT_SALES_LINE.interrupted(2)).not.toMatch(/reload/i);
  });

  it('each accessible name contains its visible text (WCAG 2.5.3)', () => {
    expect(ADD_SALES_LINE.chooseItemName).toContain(ADD_SALES_LINE.chooseItem);
    expect(ADD_SALES_LINE.changeName).toContain(ADD_SALES_LINE.change);
    expect(ADD_SALES_LINE.quantityName).toContain(ADD_SALES_LINE.quantity);
    expect(ADD_SALES_LINE.unitPriceName).toContain('Unit price');
    expect(EDIT_SALES_LINE.quantityName(2)).toContain(ADD_SALES_LINE.quantity);
    expect(EDIT_SALES_LINE.unitPriceName(2)).toContain('Unit price');
    expect(EDIT_SALES_LINE.saveName(2)).toContain(EDIT_SALES_LINE.save);
    expect(SALES_ITEM_CHOICES.chooseItem('SKU-C')).toContain(SALES_ITEM_CHOICES.choose);
  });

  it('earlierAdded says where the entries are (key 59b: "still in the row with Add line")', () => {
    expect(ADD_SALES_LINE.earlierAdded).toContain('still in the row with Add line');
  });

  it('T-34b (copy half) — lineGone takes two arguments; its restore clause only on true; restorable=false names no Deleted lines (mut: ship the one-argument lineGone → red)', () => {
    expect(EDIT_SALES_LINE.lineGone.length).toBe(2);
    expect(EDIT_SALES_LINE.lineGone(3, false)).not.toContain('Deleted lines');
    expect(EDIT_SALES_LINE.lineGone(3, true)).toContain('Deleted lines');
    expect(DELETE_SALES_LINE.after(3, 'SKU-C', false)).not.toContain('Deleted lines');
    expect(DELETE_SALES_LINE.alreadyDeleted(3, 'SKU-C', false)).not.toContain('Deleted lines');
  });
});

describe('S-4b2 line copy reads as written (F-4)', () => {
  it('DELETE_SALES_LINE (key 59, 59c)', () => {
    expect(DELETE_SALES_LINE.action).toBe('Delete');
    expect(DELETE_SALES_LINE.deleteName(3)).toBe('Delete line 3');
    expect(DELETE_SALES_LINE.after(3, 'SKU-C', true)).toBe('Line 3 (SKU-C) was deleted. It can be restored from Deleted lines.');
    expect(DELETE_SALES_LINE.after(3, 'SKU-C', false)).toBe('Line 3 (SKU-C) was deleted.');
    expect(DELETE_SALES_LINE.afterListStale(3, 'SKU-C')).toBe("Line 3 (SKU-C) was deleted. We couldn't load this order again, so its lines and total may be out of date.");
    expect(DELETE_SALES_LINE.alreadyDeleted(3, 'SKU-C', true)).toBe('Line 3 (SKU-C) was already deleted. It can be restored from Deleted lines.');
    expect(DELETE_SALES_LINE.alreadyDeleted(3, 'SKU-C', false)).toBe('Line 3 (SKU-C) was already deleted.');
    expect(DELETE_SALES_LINE.alreadyDeletedListStale(3, 'SKU-C')).toBe("Line 3 (SKU-C) was already deleted. We couldn't load this order again, so its lines and total may be out of date.");
    expect(DELETE_SALES_LINE.lineChanged(3, 'SKU-C')).toBe("Line 3 (SKU-C) was deleted and restored somewhere else just now, so it's still on this order. Press Delete again to delete it.");
    expect(DELETE_SALES_LINE.interrupted(3)).toBe("We can't tell whether line 3 was deleted. Press Delete to try again.");
    expect(Object.keys(DELETE_SALES_LINE)).toHaveLength(8);
  });

  it('RESTORE_SALES_LINE (key 59)', () => {
    expect(RESTORE_SALES_LINE.action).toBe('Restore');
    expect(RESTORE_SALES_LINE.name(3, 'SKU-C')).toBe('Restore line 3 (SKU-C)');
    expect(RESTORE_SALES_LINE.after(3, 'SKU-C')).toBe('Line 3 (SKU-C) was restored and counts in the total again.');
    expect(RESTORE_SALES_LINE.afterListStale(3, 'SKU-C')).toBe("Line 3 (SKU-C) was restored. We couldn't load this order again, so its lines and total may be out of date.");
    expect(RESTORE_SALES_LINE.alreadyRestored(3, 'SKU-C')).toBe('Line 3 (SKU-C) was already restored.');
    expect(RESTORE_SALES_LINE.alreadyRestoredListStale(3, 'SKU-C')).toBe("Line 3 (SKU-C) was already restored. We couldn't load this order again, so its lines and total may be out of date.");
    expect(RESTORE_SALES_LINE.interrupted(3, 'SKU-C')).toBe("We can't tell whether line 3 (SKU-C) was restored. Press Restore to try again.");
    expect(RESTORE_SALES_LINE.numberTaken(2, 'SKU-C')).toBe("Line 2 (SKU-C) can't be restored, because another line now has number 2. Delete that line first, or add SKU-C again as a new line.");
    expect(RESTORE_SALES_LINE.keyTaken(2, 'SKU-C')).toBe("Line 2 (SKU-C) can't be restored, because another line on this order came from the same attempt to add it. Check this order's lines before you add SKU-C again.");
    expect(RESTORE_SALES_LINE.totalTooLarge(2, 'SKU-C')).toBe("Line 2 (SKU-C) can't be restored, because the order's total would then be too large to store. Lower another line's quantity or unit price first.");
    expect(RESTORE_SALES_LINE.itemDeleted(3, 'WID-8')).toBe("Line 3 (WID-8) can't be restored while its item is deleted: the item has to be restored first.");
    expect(Object.keys(RESTORE_SALES_LINE)).toHaveLength(11);
  });

  it('key 60: the Deleted lines section', () => {
    expect(SALES_ORDER_LINES.deletedLines).toBe('Deleted lines');
    expect(SALES_ORDER_LINES.deletedLinesEmpty).toBe('No deleted lines.');
    expect(SALES_ORDER_LINES.deletedLinesNote).toBe("Lines deleted from this draft can be restored while it's still a draft.");
    expect(SALES_ORDER_LINES.deletedLinesLoadFailed).toBe("This draft's deleted lines couldn't be loaded.");
  });

  it('rules: no "archived"/"retry key" in Delete or Restore; no reload in their interrupted; names contain visible text; numberTaken and keyTaken say "another line", never "newer" or "above"', () => {
    for (const s of [...strings(DELETE_SALES_LINE), ...strings(RESTORE_SALES_LINE)]) {
      expect(s, s).not.toMatch(/archived/i);
      expect(s, s).not.toMatch(/retry key|idempotency/i);
    }
    expect(DELETE_SALES_LINE.interrupted(3)).not.toMatch(/reload/i);
    expect(RESTORE_SALES_LINE.interrupted(3, 'SKU-C')).not.toMatch(/reload/i);
    expect(DELETE_SALES_LINE.deleteName(3)).toContain(DELETE_SALES_LINE.action);
    expect(RESTORE_SALES_LINE.name(3, 'SKU-C')).toContain(RESTORE_SALES_LINE.action);
    for (const s of [RESTORE_SALES_LINE.numberTaken(2, 'SKU-C'), RESTORE_SALES_LINE.keyTaken(2, 'SKU-C')]) {
      expect(s).toContain('another line');
      expect(s).not.toMatch(/newer|above/);
    }
  });
});

