// Every item screen sentence (Revision 8 R8-2), from `docs/design/items-ux-copy.md`: Revision 0 Part B, as amended by its
// "Response to RED — Revision 1" (R1-n) and "Revision 1 — FINAL" (F-n); each entry names its row. Server refusals are
// never stored here: they render as sent (Part A, UX-I1…UX-I12). Each sentence holds for the web app in the commit that
// renders it (the ST-3 action rule): I-1 has the list, the Archived view, the item page (edit) and Restore item; I-2 adds
// the create page (`/items/new`), so **New item** and **Create item** are offered from I-2 (R1-16).

/** B-1 (live list) and B-2 (Archived view), as amended by R1-3, R1-5, R1-6, R1-8, R1-14, R1-16, F-2. */
export const ITEMS_LIST = {
  /** B-1 nav label / h1 / title (RULED); B-2 heading **Archived items** (ST-9a). */
  heading: (archived: boolean) => (archived ? 'Archived items' : 'Items'),
  /** ST-4b's `{resource}` (B-1 403 row, RULED shape). */
  resourcePlural: 'items',
  /** B-1 header control (RULED, ST-9a) · B-2's replacement for it. */
  archived: 'Archived',
  backToList: 'Back to items',
  /** Columns, live (R1-5): SKU · Name · Unit · Preferred supplier. Archived adds **Archived on** in place of the last two. */
  sku: 'SKU',
  name: 'Name',
  unit: 'Unit',
  supplier: 'Preferred supplier',
  archivedOn: 'Archived on',
  /** R1-6: the one word for no supplier, in the list cell and on the page. */
  noSupplier: 'None',
  /** B-1 / B-2 search label, placeholder (NEW) and R1-14's hint (visible, tied to the box). */
  searchFor: (archived: boolean) => (archived ? 'Search archived items by SKU' : 'Search by SKU'),
  searchPlaceholder: 'Start of a SKU',
  searchHint: "Item names can't be searched. SKUs are matched as typed, so capitals and spaces count.",
  /** B-1 settled announcement as amended by R1-8 (the Archived view says "archived items"). Never called with 0. */
  shown: (n: number, q: string, archived: boolean) =>
    [archived ? (n === 1 ? '1 archived item shown.' : `${n} archived items shown.`) : n === 1 ? '1 item shown.' : `${n} items shown.`, q !== '' ? `SKU starts with “${q}”.` : null].filter(Boolean).join(' '),
  /** B-1 load failed (NEW). */
  loadFailed: "The list of items couldn't be loaded.",
  /** B-1 header action (RULED, §3 New/Create; from I-2, with `inventory_item.create`): a link to `/items/new`. */
  newItem: 'New item',
  /** R1-16 empty-state action (from I-2, with `inventory_item.create`): the live none-yet and all-archived states only. */
  createItem: 'Create item',
  /** R1-16 empty states. */
  noneYet: 'No items yet.',
  allArchived: "No items to show. Every item here has been deleted, and they're in the archived items.",
  viewArchived: 'View archived items',
  noMatch: (q: string) => `No item's SKU starts with “${q}”.`,
  noMatchNote: "Item names can't be searched.",
  noneArchived: 'No archived items. Items that are deleted appear here and can be restored from here.',
  noArchivedMatch: (q: string) => `No archived item's SKU starts with “${q}”.`,
  clearSearch: 'Clear search',
  /** B-2 caption (ST-9a RULED with "archived"). */
  archivedCaption: 'Most recently archived first',
  /** R1-3 footer **{n} shown** (RULED): the rows on this page, never a total. */
  footer: (n: number) => `${n} shown`,
} as const;

/** The paged list's own words (R1-3 pager, R1-8 / F-2 page sentences, R1-7 / F-3 the empty page a cursor reached). */
export const ITEMS_PAGING = {
  /** R1-3: live (ordered by SKU) Previous / Next; Archived (newest archived first) Newer / Older (RULED). */
  pager: (archived: boolean) => (archived ? { previous: 'Newer', next: 'Older' } : { previous: 'Previous', next: 'Next' }),
  /** R1-8, live: **{n} items shown, {firstSku} to {lastSku}.** / **1 item shown, {sku}.** */
  liveRange: (n: number, firstSku: string, lastSku: string) => (n === 1 ? `1 item shown, ${firstSku}.` : `${n} items shown, ${firstSku} to ${lastSku}.`),
  /** F-2, Archived: dates differ / one date / one row. Dates are DT-1, formatted by the caller. */
  archivedRange: (n: number, newest: string, oldest: string, firstSku: string) => `${n} archived items shown, archived ${newest} to ${oldest}, starting with ${firstSku}.`,
  archivedOneDate: (n: number, date: string, firstSku: string) => `${n} archived items shown, archived on ${date}, starting with ${firstSku}.`,
  archivedOne: (sku: string, date: string) => `1 archived item shown, ${sku}, archived on ${date}.`,
  /** R1-8: a settled search adds B-1's sentence after the page sentence. */
  searched: (q: string) => `SKU starts with “${q}”.`,
  /** R1-7 heading and action, F-3 body. */
  noMore: (archived: boolean) => ({
    heading: archived ? 'There are no more archived items here.' : 'There are no more items here.',
    body: 'The list changed after the page you were on was loaded.',
    action: 'Back to the first page',
  }),
} as const;

/** B-3's SKU hint (NEW), shared by the item page (with its relabel sentence) and the create form (B-4, alone). */
const SKU_HINT = 'The code your team uses for this item. Each item needs its own, and capitals and spaces count.';

/** B-3: the item page (the detail page is the editor, IA L-4), as amended by R1-1, R1-2, R1-6, F-4. */
export const ITEM_PAGE = {
  /** h1 and title: **{sku} — {name}** (NEW). */
  title: (sku: string, name: string) => `${sku} — ${name}`,
  sku: 'SKU',
  name: 'Name',
  unit: 'Unit of measure',
  supplier: 'Preferred supplier',
  /** The supplier as a choice, for someone who may edit the item and see suppliers. */
  supplierHint: 'Optional. The supplier this item is usually bought from. When the item needs reordering, Overview can suggest an order from them, if their catalogue lists it.',
  supplierNone: 'No preferred supplier',
  supplierChoose: 'Choose a supplier',
  supplierChange: 'Change',
  supplierRemove: 'Remove',
  /** What Change and Remove are called when read aloud. */
  supplierChangeName: 'Change preferred supplier',
  supplierRemoveName: 'Remove preferred supplier',
  /** The server refused the chosen supplier: it came from the list, so it has been deleted since. */
  supplierGone: 'This supplier was deleted after you opened the list. Choose another one.',
  reorderPoint: 'Reorder point',
  reorderQuantity: 'Reorder quantity',
  safetyStock: 'Safety stock',
  /**
   * SKU hint (NEW) + its edit-only relabel sentence (NEW, recommended; PO TO CONFIRM, IO-2). Shown only in edit: an
   * archived or read-only page shows no edit hints (B-3 archived row).
   */
  skuHint: `${SKU_HINT} A new SKU also changes it on every order, receipt, shipment, invoice and stock record that already names this item.`,
  /** B-3's SKU hint alone, without the relabel sentence: the create form's (B-4, "first SKU sentence only"). */
  skuHintFirst: SKU_HINT,
  /** Name hint, edit only (NEW, recommended; PO TO CONFIRM, IO-2). */
  nameHint: 'Renaming also changes the name on every order, receipt, shipment and invoice that already names this item.',
  /** Reorder point help (NEW). */
  reorderPointHint: "When the stock on hand plus what's on order falls to this number or below, the item is due to be reordered. Stock in quarantine doesn't count.",
  /** Reorder quantity help (NEW; PO TO CONFIRM the wording). */
  reorderQuantityHint: "How much to order when it's due. A larger amount is suggested if stock has fallen further than this below the reorder point.",
  /** Safety stock help (NEW; changes with PO's D-C1-7 ruling). */
  safetyStockHint: "For your records only: it doesn't change when the item is due. Include it in the reorder point.",
  /**
   * items-i4-ux.md Revision 1 — FINAL (U4-6, NEW; second sentence as ruled on the final RED's M-2): the Unit select's
   * hint, edit only. REPLACES B-3's "Unit hint, edit only — meaning change" and R1-1's last bullet (never built). PO TO
   * CONFIRM.
   */
  unitHint: "Once stock, orders or supplier catalogues record quantities of this item, its unit can't be changed. The three numbers below are in this unit, so check them when you change it.",
  /** The shared line under the three numbers (NEW). */
  numbersNote: "Leave both reorder numbers at 0 if this item isn't reordered. Use a point for decimals, for example 2.5, and no commas.",
  /** R1-9: an emptied number field on Save, beside the field; no request is sent. */
  numberRequired: 'Enter a number, or 0 for none.',
  save: 'Save',
  /** `PICKER.saveNothing`'s RULED reason, reused (B-3). */
  saveNothing: 'Nothing to save.',
  saved: (sku: string) => `${sku} was saved.`,
  /** Interrupted save (NEW, the warehouse B-3 shape). */
  interrupted: (sku: string) => `We can't tell whether your changes to ${sku} were saved. Reload the page to check.`,
  /** Re-read failed (NEW, the `rereadFailed` shape). */
  rereadFailed: "We couldn't load this item again, so what's shown may be out of date.",
  /** Archived item page banner (ST-9, RULED shape): "This item was archived on {date}." Its action is `RESTORE_ITEM.action`. */
  archivedOn: 'This item was archived on ',
  archivedAfter: '.',
  /**
   * `movementsLink` (stock-ux-copy.md B-7, NEW; stock ST-1): a link to this item's movements, only for a
   * ListStockMovements holder, on a live and an archived item. A link, not a stock panel: no stock figure is shown.
   */
  movementsLink: 'Stock movements of this item',
  /**
   * `stockLink` (stock-st2-ux-copy.md B-7, NEW; stock ST-2): a link to this item's stock on hand, only for a viewer who
   * may see stock rows and every location check, on a live and an archived item. A link, not a stock panel.
   */
  stockLink: 'Stock on hand of this item',
} as const;

/**
 * The dialog that chooses an item's preferred supplier. Its words are the ones a new purchase order uses for the same choice
 * (`SUPPLIER_CHOICES` in copy/purchasing.ts), kept equal by test/wired/item-supplier.test.tsx, except
 * `noneYet`, which is about an item.
 */
export const ITEM_SUPPLIER_CHOICES = {
  title: 'Choose a supplier',
  dismiss: 'Go back',
  heading: 'Suppliers',
  archivedNote: "Archived suppliers aren't listed.",
  search: 'Search by name or code',
  placeholder: 'Start of a name or code',
  hint: "Capitals don't matter for names. For codes they do, and so do spaces.",
  code: 'Code',
  name: 'Name',
  currency: 'Currency',
  choose: 'Choose',
  chooseSupplier: (code: string) => `Choose ${code}`,
  shown: (n: number, q: string) => [n === 1 ? '1 supplier shown.' : `${n} suppliers shown.`, q !== '' ? `Name or code starts with “${q}”.` : null].filter(Boolean).join(' '),
  pageShown: (n: number, first: string, last: string) => (n === 1 ? `1 supplier shown, ${first}.` : `${n} suppliers shown, ${first} to ${last}.`),
  searched: (q: string) => `Name or code starts with “${q}”.`,
  pager: { previous: 'Previous', next: 'Next' },
  noMore: { heading: 'There are no more suppliers here.', body: 'The list changed after the page you were on was loaded.', action: 'Back to the first page' },
  noneYet: 'No suppliers yet. One can be chosen here once it has been added on the Suppliers page.',
  allArchived: 'No suppliers to choose from. Every supplier here is archived, and an archived supplier can be restored from the archived suppliers.',
  noMatch: (q: string) => `No supplier's name or code starts with “${q}”.`,
  clearSearch: 'Clear search',
  loadFailed: "The suppliers couldn't be loaded.",
} as const;

/** B-4: `/items/new` (create), as amended by R1-1 (the Unit is a select over the served units, BK-22). */
export const NEW_ITEM = {
  /** h1 · `<title>` (NEW). */
  heading: 'New item',
  /** ST-4b's `{resource}` on `/items/new` without `inventory_item.create` (NEW; `UX` TO CONFIRM the noun). */
  deniedResource: 'new items',
  /** Submit · cancel (RULED, §3). */
  submit: 'Create item',
  cancel: 'Cancel',
  /** After (NEW), spoken once on the new item's page. */
  after: (sku: string) => `${sku} was created.`,
  /** Interrupted (NEW): not "press Create item to try again" (the create does not replay on its key). */
  interrupted: (sku: string) => `We can't tell whether ${sku} was created. Search the list for ${sku} before you try again.`,
  /**
   * items-i3-ux.md Revision 1 FINAL F-5 #2 (AMENDED, L-9): the interrupted sentence when the SKU as sent is empty after
   * trimming. The trim only chooses the sentence; `interrupted` keeps the SKU exactly as sent.
   */
  interruptedNoSku: "We can't tell whether the new item was created. Check the list of items before you try again.",
  /** R1-1: the Unit select's empty first option (no `disabled`) and the client refusal when nothing is chosen. */
  unitPrompt: 'Choose a unit',
  unitRequired: 'Choose a unit for this item.',
  /**
   * items-i4-ux.md Revision 1 — FINAL (U4-7, NEW in I-4 = items-i3-ux.md L-10): the create form's Unit hint. REPLACES
   * items-i3-ux.md F-5 #3's "no Unit hint on the create form" (the "no suffix on create" half stays). PO TO CONFIRM.
   */
  unitHint: "Once stock, orders or supplier catalogues record quantities of this item, its unit can't be changed.",
} as const;

/** B-5 Restore rows + R1-17 "already live" (the W4 treatment). In the archived banner, no dialog. */
export const RESTORE_ITEM = {
  action: 'Restore item',
  after: (sku: string) => `${sku} was restored.`,
  alreadyRestored: (sku: string) => `${sku} was already restored.`,
  interrupted: (sku: string) => `We can't tell whether ${sku} was restored. Press Restore item to try again.`,
} as const;

/**
 * B-5 Delete item (RULED) + items-i3-ux.md Revision 1 — FINAL F-1 (I-3): the page action on a live item, its dialog, and
 * what it says after. Heading `NOT_DELETED`. `holdsStock` is shown only when the committed item's `holds_stock` is true,
 * first in the dialog's description; it names no figure, place or sale word (I3-3, M-4). Since G-51's closing work (owner
 * ruling 2026-12-14) the server refuses an item that still holds stock (409 `inventory_item.holds_stock`); the dialog does
 * no pre-check and keeps Delete item, because the page's reading may be out of date (g51 RED M-1), and the server's
 * sentence then shows under "Not deleted" like any refusal.
 */
export const DELETE_ITEM = {
  action: 'Delete item',
  title: (sku: string, name: string) => `Delete ${sku} — ${name}?`,
  /** stock-st3-red.md L-10 ("Which text wins", version A). */
  holdsStock: "This item still holds stock in at least one location, so it can't be deleted until none is left. Stock in quarantine is included.",
  /**
   * stock-st3-sec-po.md P-3 version A (`PO`): "Once it's deleted" so it does not contradict the warning above it. The last
   * sentence holds because a customer's return still posts to an archived item (G-51), which a backend test shows. Orders
   * are no longer named as a source: an item an open order still needs can't be deleted (BK-62).
   */
  body: "Once it's deleted, it moves to the archived items. Until it's restored, it can't be added to orders or supplier catalogues, and it isn't due for reordering. Orders that already name it keep showing it. Any of it that customers return after this can't be counted or moved between locations until it's restored.",
  confirm: 'Delete item',
  cancel: 'Cancel',
  /** ST-9b: after a refusal other than P1, a 403 or an interrupted press, the Delete button is removed and only this remains. */
  close: 'Close',
  after: (sku: string) => `${sku} was deleted. It's now in the archived items.`,
  /**
   * items-i4-ux.md "S-2 sentences" (U4-24, NEW): after a 204 whose re-read commits a LIVE item (restored in between).
   * REPLACES `after` for that case only; the normal and the failed re-read cases keep `after`.
   */
  afterRestored: (sku: string) => `${sku} was deleted, and has since been restored.`,
  interrupted: (sku: string) => `We can't tell whether ${sku} was deleted. Press Delete item to try again.`,
} as const;

/**
 * Deleting or restoring several items from the list. `deleteEffect` is `DELETE_ITEM.body`'s own claim, in the plural.
 */
export const ITEMS_BULK = {
  nouns: { singular: 'item', plural: 'items' },
  deleteEffect: "Until they're restored, they can't be added to orders or supplier catalogues, and any that customers return can't be counted or moved between locations.",
} as const;

/** B-9: lost permission mid-action (R1-5's form, RULED). The label is read from `permissionLabels.ts` by code. */
export const ITEM_FORBIDDEN = {
  before: 'This needs the ',
  after: ' permission, which you no longer have. Your workspace administrator can grant it.',
} as const;
