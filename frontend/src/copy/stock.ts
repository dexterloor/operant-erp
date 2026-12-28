// Every stock-family screen sentence (Revision 8 R8-2; b4-architecture.md Revision 11 R11-1: one `stock` family), from
// `docs/design/stock-ux-copy.md` Revision 0 as amended by `stock-st1-red.md` (which wins for the keys it names: `clear`,
// `noneForThisItem`, the paging cue, `rowLinkName`, the `inventory_item_id` address). Each entry names its key. Stock ST-1
// is reading only: `/stock-movements` and `/stock-movements/[id]`. On those pages a past count or move is named as a fact,
// never as an action; the actions are on Stock on hand only: Record count (Stock ST-3a-2, `STOCK_COUNT`) and Move (Stock
// ST-3c-2, `STOCK_MOVE`, `STOCK_MOVE_DESTINATION`, `stock-st3c-ux-copy.md` FINAL). No
// sentence says or implies that stock is available, pickable or in stock (G-7, G-47's R-4). Each movement carries its item's
// unit (BK-41): the list and the page show it as its own Unit column or fact, straight after Change (owner Q-ST1's interim ended).
// Stock ST-2 (`stock-st2-ux-copy.md` Revision 1 + 1a) adds Stock on hand (`/stock`): its badges, its hint and the page
// shown when a marker permission is missing. No stock-on-hand sentence says a location's stock can be picked or is free;
// a badge says what a location IS (quarantine, archived), and Status unknown says a check did not load. This file never
// names an operation: its importers include the movement pages, which must reach no stock-on-hand file (G-47).
// This file imports only lib/api types.

/** One reason's words: `label` is shown, `spoken` goes inside a composed accessible name. */
export interface ReasonWords {
  readonly label: string;
  readonly spoken: string;
}

/**
 * UX B-1 `STOCK_MOVEMENT_REASON`, keyed by the served `reason` (the entity's six; no enum is served). *Shipped*, not
 * "Fulfilled" (that word is the order's segment, TB-4; PO confirmed 2026-11-19). `other` is the fallback for any other value: never
 * the raw value, which is an internal code.
 */
export const STOCK_MOVEMENT_REASON = {
  receipt: { label: 'Received', spoken: 'received' },
  fulfilment: { label: 'Shipped', spoken: 'shipped' },
  return: { label: 'Returned', spoken: 'returned' },
  adjustment: { label: 'Count correction', spoken: 'count correction' },
  transfer_out: { label: 'Moved out', spoken: 'moved out' },
  transfer_in: { label: 'Moved in', spoken: 'moved in' },
  other: { label: 'Other change', spoken: 'other change' },
} as const satisfies Record<string, ReasonWords>;

/** The words for a served `reason`, or `other`'s (never the raw value). */
export function reasonWords(reason: string): ReasonWords {
  return reason !== 'other' && Object.hasOwn(STOCK_MOVEMENT_REASON, reason) ? STOCK_MOVEMENT_REASON[reason as keyof typeof STOCK_MOVEMENT_REASON] : STOCK_MOVEMENT_REASON.other;
}

/**
 * UX B-2 `STOCK_MOVEMENT_SOURCE` (the keys of `lib/stock/source.ts`'s `SourceWord`): a word, never a dash, never a number
 * the viewer has not read, never an id. `receiptWithNumber`, `movedTo` and `movedFrom` are the movement page's, after its
 * one allowed read.
 */
export const STOCK_MOVEMENT_SOURCE = {
  goodsReceipt: 'Goods receipt',
  fulfilment: 'Shipment',
  customerReturn: 'Customer return',
  matchingMoveIn: 'Matching move in',
  matchingMoveOut: 'Matching move out',
  none: 'None',
  other: 'Other',
  receiptWithNumber: (number: string) => `Goods receipt ${number}`,
  movedTo: (bin: string) => `Moved to ${bin}`,
  movedFrom: (bin: string) => `Moved from ${bin}`,
} as const;

/** UX B-3 `STOCK_MOVEMENTS_LIST` (`/stock-movements`). */
export const STOCK_MOVEMENTS_LIST = {
  /** `heading` (CONFIRMS nav): h1 and `<title>`. */
  heading: 'Stock movements',
  /** ST-4b's `{resource}`: *"You don't have access to stock movements."* */
  resourcePlural: 'stock movements',
  /** Columns: Date · What happened · Item · Location · Change · Unit · Source (the unit served on each movement, BK-41). */
  date: 'Date',
  whatHappened: 'What happened',
  item: 'Item',
  location: 'Location',
  /** `change`: the signed figure's heading, list and page alike; its unit is the next column (or fact). */
  change: 'Change',
  /** `unit`: the movement's served unit code, as sent (this family's own key; `STOCK_LEVELS.unit` is Stock on hand's). */
  unit: 'Unit',
  source: 'Source',
  /** `itemCell(sku, name)`: the purchasing shape, redefined here (A-3 forbids importing another family's copy). */
  itemCell: (sku: string, name: string) => `${sku} — ${name}`,
  /** `caption` (the served order, through the list's one `notice` slot). */
  caption: 'Most recent first',
  /** `locationNote` (always shown above the table; M-4 no warehouse, R-4 no quarantine marker). */
  locationNote: "Locations are shown by their code only. A code doesn't say which warehouse the location is in, or whether it's a quarantine location, where stock is on hold.",
  /**
   * `rowLinkName(when, spoken, change, sku, bin)`: the Date link's accessible name, starting with its visible text
   * (stock-st1-red.md L-3). Limit, stated: two rows in the same rendered minute with the same item,
   * location and change read alike.
   */
  rowLinkName: (when: string, spoken: string, change: string, sku: string, bin: string) => `${when}, ${spoken} ${change}, ${sku} in ${bin}`,
  /**
   * `sourceLinkName(word, sku, when)`: a Source link's accessible name (many rows say "Goods receipt"). Limit, stated (commit
   * RED L-8; UX `stock-st1-ux-confirm.md` ruling 7): two Source links read alike when their rows share the source word, the
   * SKU and the rendered minute. They may then open different records: two goods receipts (the list carries no receipt
   * number), or the matching legs of two transfers of the same item. Two lines of one receipt sharing a name is fine: both
   * open the same page.
   */
  sourceLinkName: (word: string, sku: string, when: string) => `${word} for ${sku}, ${when}`,
  /** `loadFailed`. */
  loadFailed: "The list of stock movements couldn't be loaded.",
  /** `noneYet` (`tenant_has_rows` false; IA H-1 slots 1–2): names the receive flow only; it names no count or move. */
  noneYet: 'No stock movements yet. A stock movement is recorded each time stock comes into or goes out of a location, for example when a delivery is received against a purchase order.',
  /** `noneYetLink` (H-1 slot 3, only for a ListPurchaseOrders holder). */
  noneYetLink: 'Go to purchase orders',
  /** `footer(n)`: the rows on this page, never a total (TB-2b). */
  footer: (n: number) => `${n} shown`,
  /** `shown(n)`: the settled announcement (never called with 0); a filtered list appends `filteredTo` or `filteredUnnamed`. */
  shown: (n: number) => (n === 1 ? '1 stock movement shown.' : `${n} stock movements shown.`),
} as const;

/** UX B-4 `STOCK_MOVEMENTS_FILTER`: the one item filter, held in the address (`?inventory_item_id=`, RED D-4), chosen by a link. */
export const STOCK_MOVEMENTS_FILTER = {
  /** `clear` (RED D-3 item 3): the link back to every movement. */
  clear: 'Show all stock movements',
  /** `filteredTo(sku, name)`: one line above the table while filtered and the item is named; also follows `shown`. */
  filteredTo: (sku: string, name: string) => `Showing only ${sku} — ${name}.`,
  /** `filteredUnnamed`: filtered, rows on screen, the item's name not read (fail-soft; the rows name it). */
  filteredUnnamed: 'Showing only one item.',
  /** `noneForItem(sku)`: filtered, empty, the workspace has movements, the item named (UX `stock-st1-ux-confirm.md` ruling 1). */
  noneForItem: (sku: string) => `No stock movements for ${sku} yet.`,
  /**
   * `noneForThisItem` (RED D-3 item 1; UX `stock-st1-ux-confirm.md` ruling 2): the same state when the item cannot be named.
   * Limit, stated: without `GetItem`, an address naming an item that does not exist reads the same (the server answers an
   * unknown item with an empty page, never a 404).
   */
  noneForThisItem: 'No stock movements for this item yet.',
  /** `unknownItem`: the address names no item this workspace can find (or a malformed one); ST-5's second sentence. */
  unknownItem: "We couldn't find the item this list is filtered to. It may have been deleted, or you may not have access.",
} as const;

/**
 * UX Part C `STOCK_MOVEMENTS_PAGING`: served newest first by time, so Newer · Older (Older sends `next_cursor`). Each page
 * sentence ends with the first row's item and location (RED D-3 item 2; R8-1's "two full equal pages" rule). Limit,
 * stated (R11-8, FE-R14): two full pages inside one rendered minute that start with the same item and location read alike.
 * Dates are DT-1's date-and-time form, formatted by the caller.
 */
export const STOCK_MOVEMENTS_PAGING = {
  pager: { previous: 'Newer', next: 'Older' },
  liveRange: (n: number, newest: string, oldest: string, sku: string, bin: string) => `${n} movements shown, from ${newest} back to ${oldest}, starting with ${sku} in ${bin}.`,
  liveRangeSameTime: (n: number, when: string, sku: string, bin: string) => `${n} movements shown, all at ${when}, starting with ${sku} in ${bin}.`,
  /** `liveOne(when, sku, bin)` (UX `stock-st1-ux-confirm.md` ruling 5): the one-row form names its row, as every house one-row form does. */
  liveOne: (when: string, sku: string, bin: string) => `1 movement shown, ${when}, ${sku} in ${bin}.`,
  noMore: {
    heading: 'There are no more stock movements here.',
    body: 'The page you asked for came back empty.',
    action: 'Back to the first page',
  },
} as const;

/** UX B-6 `STOCK_MOVEMENT_PAGE` (`/stock-movements/[id]`; read-only, deletion class none). */
export const STOCK_MOVEMENT_PAGE = {
  /** `title(label, sku)`: h1 and `<title>` (a movement has no number). */
  title: (label: string, sku: string) => `${label} — ${sku}`,
  /** `locationHint` (always under the Location value; also under Source beside a moved-to/-from location, RED L-10). */
  locationHint: "Shown by its code only. The warehouse it's in, and whether it's a quarantine location, aren't shown here.",
  /** `readOnlyNote`: a state; names no remedy (a further count is made on `/stock`, not here; a mirror move is not in the web app). */
  readOnlyNote: "A stock movement can't be changed or deleted.",
  /** `itemMovementsLink(sku)`: this item's movements (the filter, R11-2). */
  itemMovementsLink: (sku: string) => `All movements of ${sku}`,
  /** `backToList`. */
  backToList: 'Back to stock movements',
} as const;

/**
 * UX B-3, B-4, B-7, B-8, B-9 `STOCK_LEVELS` (`/stock`, the one-location and the one-item views). A phrase that carries a
 * badge inside it (`scopeLocation`, `captionLocation`) is given as its parts, so a badge is its own text element after
 * the code it qualifies (§B-5 rule 3); joined with no badge they read exactly as UX wrote them.
 */
export const STOCK_LEVELS = {
  /** Nav label · h1 (unscoped) · `<title>` (CONFIRMS nav). */
  heading: 'Stock on hand',
  /** ST-4b's `{resource}`: *"You don't have access to stock on hand."* */
  resourcePlural: 'stock on hand',
  /** `titleLocation(code, warehouse)`: h1 and `<title>`; `{warehouse}` is the warehouse's name. */
  titleLocation: (code: string, warehouse: string) => `Stock on hand — ${code}, ${warehouse}`,
  /** `titleItem(sku)`: h1 and `<title>`. */
  titleItem: (sku: string) => `Stock on hand — ${sku}`,
  /**
   * `scopeLocation(code, warehouseCode, warehouse)`: *"Showing what's stored in {code} in {warehouseCode} — {warehouse}."*
   * The location's badges follow `{code}`; the warehouse's follow `{warehouse}`.
   */
  scopeLocation: {
    lead: "Showing what's stored in ",
    in: ' in ',
    warehouse: (warehouseCode: string, warehouse: string) => `${warehouseCode} — ${warehouse}`,
    end: '.',
  },
  /** `scopeItem(sku, name)`. */
  scopeItem: (sku: string, name: string) => `Showing ${sku} — ${name} in every location it has been stored in.`,
  /** `changeLocation` (→ the warehouse's step 2). */
  changeLocation: 'Choose another location',
  /** `captionLocation(code)`: *"Items in {code}, by SKU"*; the location's badges follow `{code}`. */
  captionLocation: { lead: 'Items in ', end: ', by SKU' },
  /** `captionItem(sku)`. */
  captionItem: (sku: string) => `Locations for ${sku}, by location code`,
  /** Column headings. */
  item: 'Item',
  warehouse: 'Warehouse',
  location: 'Location',
  /** `onHand`: the On hand heading, every view. */
  onHand: 'On hand',
  /** `unit`: the Unit column of both views, each row's own served code, as sent (BK-42). */
  unit: 'Unit',
  /** `onHandHint` (IA H-3a; PO TO CONFIRM the words, UX Q-2): one line directly above the table, always shown. */
  onHandHint: 'On hand is everything physically in the location, including stock already promised on confirmed sales orders.',
  /** `warehouseCell(code, name)`. */
  warehouseCell: (code: string, name: string) => `${code} — ${name}`,
  /** `itemCell(sku, name)` (the ST-1 shape, redefined here as `STOCK_MOVEMENTS_LIST.itemCell` is). */
  itemCell: (sku: string, name: string) => `${sku} — ${name}`,
  /** `noneInLocation(code)` (no rows, `tenant_has_rows` true). */
  noneInLocation: (code: string) => `Nothing has been stored in ${code} yet.`,
  /** `noneForItem(sku)` (no rows, `tenant_has_rows` true, the item named). */
  noneForItem: (sku: string) => `${sku} hasn't been stored in any location yet.`,
  /** `noneForThisItem` (no rows, the item not named). */
  noneForThisItem: "This item hasn't been stored in any location yet.",
  /** `noneYet` (`tenant_has_rows` false; H-1 slots 1–2): the two ways the web app records stock (Stock ST-3b, UX §1). */
  noneYet: "No stock has been recorded yet. In this app, stock is recorded in a location when a delivery is received against a purchase order, or when it's counted there.",
  /** `noneYetLink` (only with `purchase_order.view`). */
  noneYetLink: 'Go to purchase orders',
  /** `loadFailed` (S-12). */
  loadFailed: "Stock on hand couldn't be loaded.",
  /** `warehouseLoadFailed` (S-9a). */
  warehouseLoadFailed: "The warehouse couldn't be loaded.",
  /** `itemMovementsLink` (item scope, `stock_movement.view` only). */
  itemMovementsLink: 'Stock movements of this item',
  /** `backToItem` (item scope, `inventory_item.view` only). */
  backToItem: 'Back to the item',
  /** `chooseLocationInstead` (item scope; S-10). */
  chooseLocationInstead: 'Choose a warehouse and location instead',
  /** `chooseItemInstead`: the same place, for a viewer who sees stock by item only. */
  chooseItemInstead: 'Choose another item',
  /** `shippingNote`: one line under the table, for a viewer who sees stock by item only, in place of `markerNote`. */
  shippingNote: "Stock marked Quarantine or Archived can't be shipped from where it is. This doesn't show how much is already promised to customers.",
} as const;

/** UX B-2 and Part C `STOCK_SCOPE`: the picker (step 1, step 2), the bad address, and the not-found headings. */
export const STOCK_SCOPE = {
  /** `intro` (under the h1 on `/stock`). */
  intro: "Choose a warehouse, then a location, to see what's stored there. To see one item in every location, open it from the item's page.",
  /** `introItems` (under the h1 on `/stock`, for a viewer who sees stock by item only). */
  introItems: 'Choose an item to see how much is on hand in each location.',
  /** `badAddressItems`: `badAddress` for that viewer. */
  badAddressItems: "That link didn't name one item, so nothing is shown. Choose an item to start.",
  /** `locationNeeds(labels)`: above the items, when the address named a warehouse or a location: only the permissions the viewer lacks. */
  locationNeeds: (labels: readonly string[]) =>
    `Looking at one location needs the ${labels.length === 1 ? `${labels[0]} permission` : `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]} permissions`}. You can choose an item instead.`,
  /** `chooseWarehouse` (h2, step 1). */
  chooseWarehouse: 'Choose a warehouse',
  /** `warehouseOption(code, name)`: one link per live warehouse, served order. */
  warehouseOption: (code: string, name: string) => `${code} — ${name}`,
  /** `noWarehousesYet` (`tenant_has_rows` false). */
  noWarehousesYet: "No warehouses yet. Stock is kept in a warehouse's locations, so there is nothing to show here until one exists.",
  /** `noWarehousesYetLink` (→ /warehouses). */
  noWarehousesYetLink: 'Go to warehouses',
  /** `allWarehousesArchived` (live view empty, `tenant_has_rows` true); followed by `noWarehousesYetLink`. */
  allWarehousesArchived: 'All warehouses are archived.',
  /** `chooseLocation(warehouse)` (h2, step 2); followed by the warehouse's Archived badge when it is archived. */
  chooseLocation: (warehouse: string) => `Choose a location in ${warehouse}`,
  /** `locationOption(code, kind)`: `{kind}` = the kind's label. */
  locationOption: (code: string, kind: string) => `${code} — ${kind}`,
  /** `archivedNote` (under step 2's list, always). */
  archivedNote: "Archived locations aren't listed.",
  /** `noLiveLocations(warehouse)`. */
  noLiveLocations: (warehouse: string) => `${warehouse} has no locations that aren't archived.`,
  /** `changeWarehouse` (→ /stock). */
  changeWarehouse: 'Choose another warehouse',
  /** `pickerLoadFailed`: the warehouse list's sentence (S-13) and the location list's (S-13, S-9a). */
  pickerLoadFailed: {
    warehouses: "The list of warehouses couldn't be loaded.",
    locations: "The list of locations couldn't be loaded.",
  },
  /** `findLocation`: the label of step 2's client-side search box (never in the address, never sent). */
  findLocation: 'Search by location code',
  /** `findNoMatch(q)`: `{q}` as typed. */
  findNoMatch: (q: string) => `No location code starts with “${q}”.`,
  /** `clearFind`. */
  clearFind: 'Clear search',
  /** `badAddress` (S-11): one line above step 1. */
  badAddress: "That link didn't name one location or one item, so nothing is shown. Choose a warehouse to start.",
  /** S-8's heading; body `PAGE_STATES.notFoundBody`; link `changeWarehouse`. */
  unknownWarehouse: "We couldn't find that warehouse.",
  /** S-9's heading; body `PAGE_STATES.notFoundBody`; link `STOCK_LEVELS.changeLocation`. */
  unknownLocation: (warehouse: string) => `We couldn't find that location in ${warehouse}.`,
  /** S-10's heading; body `PAGE_STATES.notFoundBody`; link `STOCK_LEVELS.chooseLocationInstead`, or `chooseItemInstead` by item only. */
  unknownItem: "We couldn't find that item.",
} as const;

/**
 * UX B-5 `STOCK_LOCATION_MARKER` (G-47's badge copy key, C2). Each badge is its own text element after the code it
 * qualifies, never colour only. Display order: Quarantine, then Archived, then Status unknown; a warehouse's Archived
 * goes on the warehouse. `quarantine` equals the location kind's label (held equal by test, UX rule 4).
 */
export const STOCK_LOCATION_MARKER = {
  quarantine: 'Quarantine',
  archived: 'Archived',
  unknown: 'Status unknown',
  /** `markerNote` (one line under the hint, always shown when rows show). */
  markerNote: "Stock in a location marked Quarantine or Archived, or in an archived warehouse, isn't picked for a shipment while it's marked.",
  /** `unknownBanner` (item scope, above the table when any row says Status unknown), with Retry, which re-runs the location checks only. */
  unknownBanner: "We couldn't check whether some locations are in quarantine or archived. Their rows say Status unknown.",
  /**
   * `unknownBannerLocation(code)` (location scope, above the table or the empty state, whenever the location says Status
   * unknown; Rev 1c), with Retry, which re-runs the location checks only. True beside any proven badge: it claims only that
   * a check did not finish. Also the sentence a failing Retry announces in that scope.
   */
  unknownBannerLocation: (code: string) => `We couldn't finish checking ${code}, so it's marked Status unknown.`,
  /** `markerChecked`: announced once when a marker Retry resolves every Status unknown (copy doc Part C, Revision 1b). */
  markerChecked: 'Locations checked.',
} as const;

/**
 * UX B-6 `STOCK_WITHHELD`: a viewer who may read stock on hand sees no rows and this page when they can't list the items it
 * starts from, or when a location or warehouse read was refused although they hold its permission. `labels` are the missing permissions' labels (`permissionLabels`), in order; there are one or two.
 */
export const STOCK_WITHHELD = {
  /** `heading(n)` (h1; `<title>` stays *Stock on hand*). */
  heading: (n: number) => (n === 1 ? 'Stock on hand needs one more permission.' : 'Stock on hand needs two more permissions.'),
  /** `body(labels)`. */
  body: (labels: readonly string[]) =>
    labels.length === 1 ? `To see stock here you also need the ${labels[0]} permission.` : `To see stock here you also need the ${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]} permissions.`,
  /** `whyItems`: the missing permission is the items'. */
  whyItems: "It's needed to choose an item. Your workspace administrator can grant it.",
  /** `why`: the missing permissions are the locations' or the warehouses'. */
  why: "It's needed so that each location can be marked when its stock is in quarantine or archived. Your workspace administrator can grant it.",
} as const;

/** A sentence around its one figure, which goes between the two parts with its unit when that is known. */
export interface AroundFigure {
  readonly before: string;
  readonly after: string;
}

/**
 * Stock ST-3a-2 `STOCK_COUNT` (UX `stock-st3-ux-copy.md`, as corrected by its review): Count on a row of `/stock`, the form
 * it opens, and what is said once the form has closed. A phrase that holds a figure with its unit is given as its parts, so
 * the figure is shown as the unit's code and read as its word. The page joins the parts: on screen with the code, announced
 * with `quantitySpoken` (`copy/units`). No sentence says what can be picked, and none says where else
 * an item is stored or held; `heldHint` says only that some of it is, and only where the page's own rows already show it.
 */
export const STOCK_COUNT = {
  /** The row's button, in both views. */
  count: 'Count',
  /** Its name in the one-location view; it starts with the visible label. */
  countNameItem: (sku: string, name: string) => `Count ${sku} — ${name}`,
  /** Its name in the one-item view. A code is unique only inside its warehouse; the warehouse's own code may be unknown. */
  countNameLocation: (code: string, warehouseCode: string | null, warehouse: string) => (warehouseCode === null ? `Count in ${code}, ${warehouse}` : `Count in ${code}, ${warehouseCode} — ${warehouse}`),
  /** The button column's heading. */
  actions: 'Actions',
  /** Why Count can't be used, beside it (facts the page already shows). */
  archivedLocation: (code: string) => `${code} is archived, so stock can't be counted in it until it's restored.`,
  archivedWarehouse: (warehouse: string) => `${warehouse} is archived, so stock can't be counted in it until it's restored.`,
  archivedItem: (sku: string) => `${sku} is archived, so its stock can't be counted until it's restored.`,

  /** The form's heading: it names both, because the person may be holding a list. */
  title: (sku: string, code: string) => `Count ${sku} in ${code}`,
  /** The figure the form opened with. Not "On hand": the count is checking that figure. */
  onRecord: 'On record',
  onRecordHint: "Includes stock already promised on confirmed sales orders, so count everything that's physically there.",
  /** Stock ST-3b: under On record (0) where the item has no row in the location yet, in place of `onRecordHint`. */
  onRecordNoneHint: "Nothing of this item has been recorded here before. If it's from a delivery that hasn't been received yet, receive the purchase order instead.",
  /** Stock ST-3b: the form's way back to the choice it was opened from. */
  back: 'Go back',
  /** Stock ST-3b: count where no row exists yet. One-location view: with rows, and with none (`another` is false then). */
  countAnother: 'Count another item in this location',
  countFirst: 'Count an item in this location',
  /** One-item view: with rows, and with none. */
  countElsewhere: 'Count in another location',
  countSomewhere: 'Count in a location',
  counted: 'Counted quantity',
  /** Under Counted while its unit is shown beside it. */
  countedHint: 'Enter everything you counted, not the difference. Use a point for decimals and no commas, for example 2.5.',
  /** Under Counted while the unit isn't known. */
  quantityHintNoUnit: "In the item's unit. Enter everything you counted, not the difference. Use a point for decimals and no commas, for example 2.5.",
  /** Added under Counted for every reader: a rule of the location, never a statement about the reader. */
  quarantineHint: 'This is a quarantine location, so only an owner can count its stock down.',
  quarantineUnknownHint: 'If this is a quarantine location, only an owner can count its stock down.',
  /** Added under Counted, in the one-item view only, while one of the rows shown is stock in quarantine. Never for the quarantine location itself. */
  heldHint: 'Some of this item is in quarantine, so only an owner can count it up.',
  /** `preview(change, from, to)`: *"Change: {change}. The record would go from {from} to {to}."*, as its parts. */
  preview: { change: (change: string) => `Change: ${change}. The record would go from `, to: ' to ', end: '.' },
  previewSame: 'Same as the record. Record count checks it and changes nothing, so no reason is needed.',
  note: 'Why does the count differ?',
  noteHint:
    "Say what happened to the stock, and leave out people's names. The note is shown on the movement's page with your name, to people who can open it. It can't be changed or deleted.",
  /** Above the buttons. */
  finalNote: "A recorded count can't be changed or deleted. It's corrected by recording another count.",
  submit: 'Record count',
  cancel: 'Cancel',
  /** The only button once nothing in the form can succeed. */
  close: 'Close',

  /** Beside Counted, by what is wrong with it. */
  countedErrors: {
    empty: "Enter the quantity you counted, or 0 if there's none.",
    'not-a-number': 'Enter a number like 12 or 12.5. Use a point for decimals and no commas, with at most 13 digits before the point and 6 after it.',
    negative: "A count can't be less than zero. Enter everything you counted, not the difference.",
  },
  /** Beside Note, by what is wrong with it. */
  noteErrors: {
    blank: 'Say why the stock is being corrected.',
    'too-long': 'The note must be at most 500 characters.',
    characters: "The note can't contain control characters other than tabs and line breaks.",
  },

  /** 403: around the permission's label. */
  forbidden: { before: 'This needs the ', after: ' permission, which you no longer have. Your workspace administrator can grant it.' },
  /** No answer: the form stays, and pressing again can't count twice. */
  interrupted: "We can't tell whether the count was recorded. Keep this open and press Record count again: it won't be recorded twice.",
  /** An earlier press was recorded and its answer lost; this one, with other entries, wasn't. */
  earlierRecorded: "Your earlier attempt was recorded, so this one wasn't. Close this to see the figure now on record. If it isn't right, count again.",
  /**
   * `closedUnsure(sku, code)`, on the page after the form closes while it can't be told whether the count was recorded:
   * the two sentences joined. In the form, the first heads a refusal that can't rule an earlier press out.
   */
  unsure: (sku: string, code: string) => `We can't tell whether your count of ${sku} in ${code} was recorded.`,
  unsureNext: 'Check its figure before you count it again.',

  /** The record moved while the form was open. */
  staleHeading: 'Not recorded: the stock here changed while you were counting.',
  /** `staleBody(was, now, counted)`, as its parts; `counted` is as typed. */
  staleBody: { was: 'When you started, the record showed ', now: '. It now shows ', counted: (counted: string) => `. You counted ${counted}.` },
  /** `staleBodySame(now, counted)`: the figure went away and came back. */
  staleBodySame: { now: 'The record changed after you started, and shows ', counted: (counted: string) => ` again. You counted ${counted}.` },
  /** The new figure isn't known. */
  staleBodyUnknown: (counted: string) => `The figure on record has changed since you started. You counted ${counted}.`,
  staleUnknownNext: 'Close this to see it, then count again.',
  staleNext: 'Count this location again and enter what you find.',
  countAgain: 'Count again',
  /** Link to the item's movements. */
  seeChanges: 'See what changed',

  /** After the form has closed. `was` and `change` carry no unit: the sentence says it once. */
  recorded: (code: string, sku: string, was: string, change: string): AroundFigure => ({ before: `Count recorded. ${code} now holds `, after: ` of ${sku} (was ${was}, change ${change}).` }),
  /** Recorded, after an earlier press got no answer: "now holds" may no longer be true. */
  recordedEarlier: (code: string, sku: string, was: string, change: string): AroundFigure => ({ before: `Count recorded. ${sku} in ${code} was counted at `, after: ` (was ${was}, change ${change}).` }),
  matches: (code: string, sku: string): AroundFigure => ({ before: `Nothing to change: your count of ${sku} in ${code} matches the record (`, after: '). Nothing was recorded.' }),
  /** Matches, after an earlier press got no answer: that press may still be recorded, so nothing is said about it. */
  matchesUnsure: (code: string, sku: string): AroundFigure => ({ before: `Nothing to change: your count of ${sku} in ${code} matches the record (`, after: ').' }),

  /** Stock ST-3c-2 (item 13; UX `stock-st3c-ux-copy.md` §10): after a press that couldn't reach the server, the page isn't read again. */
  refreshFigures: 'Refresh figures',
  mayBeOutOfDate: "We couldn't reach the server, so the figures on this page may be out of date.",
  /** Added to the outcome said again on a render whose rows didn't load. */
  listStale: "We couldn't load the list again, so it may be out of date.",
} as const;

/** Stock ST-3b, UX §4.1: choosing an item to count in one location. The sales choice list's words, redefined here (house rule A-3). */
export const STOCK_COUNT_ITEM_CHOICES = {
  title: (code: string) => `Choose an item to count in ${code}`,
  heading: 'Items',
  dismiss: 'Go back',
  archivedNote: "Deleted items aren't listed.",
  search: 'Search by SKU',
  placeholder: 'Start of a SKU',
  hint: "Item names can't be searched. SKUs are matched as typed, so capitals and spaces count.",
  sku: 'SKU',
  name: 'Name',
  unit: 'Unit',
  here: 'In this location',
  choose: 'Choose',
  chooseItem: (sku: string) => `Choose ${sku}`,
  /** The item already has a row here: choosing it opens that row's count. `{n}` as rendered. */
  alreadyHere: (n: string) => `On record here: ${n}`,
  notHere: 'None on record here',
  shown: (n: number, q: string) => [n === 1 ? '1 item shown.' : `${n} items shown.`, q !== '' ? `SKU starts with “${q}”.` : null].filter(Boolean).join(' '),
  pageShown: (n: number, first: string, last: string) => (n === 1 ? `1 item shown, ${first}.` : `${n} items shown, ${first} to ${last}.`),
  searched: (q: string) => `SKU starts with “${q}”.`,
  pager: { previous: 'Previous', next: 'Next' },
  noMore: { heading: 'There are no more items here.', body: 'The list changed after the page you were on was loaded.', action: 'Back to the first page' },
  noneYet: 'No items yet. A count needs an item, and items are added on the Items page.',
  allArchived: 'No items to choose from. Every item here has been deleted, and a deleted item can be restored from the archived items.',
  noMatch: (q: string) => `No item's SKU starts with “${q}”.`,
  clearSearch: 'Clear search',
  loadFailed: "The items couldn't be loaded.",
  /** The lost-permission sentence around the permission's label: `STOCK_COUNT`'s, by reference. */
  forbidden: STOCK_COUNT.forbidden,
} as const;

/** Choosing the item to see on `/stock`, for a viewer who sees stock by item only: the words of the count's item choice, less the count. */
export const STOCK_ITEMS = {
  heading: 'Items',
  archivedNote: STOCK_COUNT_ITEM_CHOICES.archivedNote,
  search: STOCK_COUNT_ITEM_CHOICES.search,
  placeholder: STOCK_COUNT_ITEM_CHOICES.placeholder,
  hint: STOCK_COUNT_ITEM_CHOICES.hint,
  sku: STOCK_COUNT_ITEM_CHOICES.sku,
  name: STOCK_COUNT_ITEM_CHOICES.name,
  unit: STOCK_COUNT_ITEM_CHOICES.unit,
  shown: STOCK_COUNT_ITEM_CHOICES.shown,
  pageShown: STOCK_COUNT_ITEM_CHOICES.pageShown,
  searched: STOCK_COUNT_ITEM_CHOICES.searched,
  pager: STOCK_COUNT_ITEM_CHOICES.pager,
  noMore: STOCK_COUNT_ITEM_CHOICES.noMore,
  noneYet: 'No items yet, so there is nothing to show here.',
  allArchived: STOCK_COUNT_ITEM_CHOICES.allArchived,
  noMatch: STOCK_COUNT_ITEM_CHOICES.noMatch,
  clearSearch: STOCK_COUNT_ITEM_CHOICES.clearSearch,
  loadFailed: STOCK_COUNT_ITEM_CHOICES.loadFailed,
  forbidden: STOCK_COUNT_ITEM_CHOICES.forbidden,
} as const;

/** Stock ST-3b, UX §4.2: choosing where one item was counted. */
export const STOCK_COUNT_LOCATION_CHOICES = {
  title: (sku: string) => `Choose where you counted ${sku}`,
  warehouse: 'Warehouse',
  warehousePrompt: 'Choose a warehouse',
  noWarehouses: 'No warehouse can be chosen: none has been created yet, or every one is archived. Warehouses are added and restored on the Warehouses page.',
  warehousesLoadFailed: "The warehouses couldn't be loaded.",
  location: 'Location',
  locationPrompt: 'Choose a location',
  locationWaiting: 'Choose a warehouse first.',
  locationOption: (code: string, kind: string) => `${code} — ${kind}`,
  archivedNote: "Archived locations aren't listed.",
  noLocations: (warehouse: string) => `${warehouse} has no locations that aren't archived. A location can be added or restored on the warehouse's page.`,
  locationsLoadFailed: "The list of locations couldn't be loaded.",
  /** ST3-R3, UX §14.3 Revision 1 FINAL: a kept value the re-read no longer lists (a location's code, a warehouse's name). */
  noLongerListed: (word: string) => `${word} isn't listed any more. Choose another.`,
  alreadyHere: (n: string) => `On record here: ${n}`,
  notHere: 'None on record here',
  locationRequired: 'Choose the location you counted.',
  next: 'Count in this location',
  dismiss: 'Go back',
  /** UX §14.2: a 403 on either read; `STOCK_COUNT`'s sentence, by reference. */
  forbidden: STOCK_COUNT.forbidden,
} as const;

/** Joins a quantity the person typed with its unit code, when known (QR-5: echoed as typed). */
const typed = (q: string, unit: string | null) => (unit === null ? q : `${q} ${unit}`);

/**
 * Stock ST-3c-2 `STOCK_MOVE` (UX `stock-st3c-ux-copy.md` FINAL §1, §2, §4–§7): Move on a row of `/stock`, its form, the states
 * after a press, the notice of moves that need checking and the outcome line. A phrase holding a served figure with its unit is
 * given as its parts (`AroundFigure`). `{q}` is a quantity as the person typed it; `unit` is its unit code when known.
 */
export const STOCK_MOVE = {
  move: 'Move',
  moveNameItem: (sku: string, name: string) => `Move ${sku} — ${name}`,
  moveNameLocation: (from: string, wcode: string | null, fromWh: string) => (wcode === null ? `Move from ${from}, ${fromWh}` : `Move from ${from}, ${wcode} — ${fromWh}`),
  archivedLocation: (from: string) => `${from} is archived, so stock can't be moved out of it until it's restored.`,
  archivedWarehouse: (fromWh: string) => `${fromWh} is archived, so stock can't be moved out of it until it's restored.`,
  archivedItem: (sku: string) => `${sku} is archived, so its stock can't be moved until it's restored.`,
  nothingHere: "None on record here, so there's nothing to move.",

  title: (sku: string, from: string) => `Move ${sku} from ${from}`,
  item: 'Item',
  itemValue: (sku: string, name: string) => `${sku} — ${name}`,
  fromLabel: 'From',
  place: (code: string, wcode: string | null, wh: string) => (wcode === null ? `${code}, ${wh}` : `${code}, ${wcode} — ${wh}`),
  /** To, when its warehouse's code isn't known and the stock leaves another warehouse of the same name. */
  placeInAnother: (code: string, wh: string) => `${code}, another warehouse named ${wh}`,
  toLabel: 'To',
  onRecordFrom: (from: string) => `On record in ${from}`,
  onRecordHint: 'Includes stock already promised on confirmed sales orders.',
  back: 'Go back',
  holdHint: (to: string) => `${to} is a quarantine location, so the stock you move there will be held in quarantine.`,

  quantity: 'Quantity to move',
  quantityHint: 'Use a point for decimals and no commas, for example 2.5.',
  quantityHintNoUnit: "In the item's unit. Use a point for decimals and no commas, for example 2.5.",
  previewFrom: (from: string): AroundFigure => ({ before: `${from} would then hold `, after: '.' }),
  previewTo: (to: string): AroundFigure => ({ before: `${to} would then hold `, after: '.' }),
  previewNote: 'These figures assume nothing else changes first.',
  moreThanHeld: (from: string): AroundFigure => ({ before: "That's more than the ", after: ` on record in ${from} when you started this move.` }),

  note: 'Note (optional)',
  noteHint:
    "Say why the stock is moving, if it helps, and leave out people's names. The note is shown on the page of each movement with your name, to people who can open it. It can't be changed or deleted.",

  submit: 'Move stock',
  cancel: 'Cancel',
  close: 'Close',
  finalNote: "A recorded move can't be changed or deleted. It's corrected by moving the stock back.",
  quantityRequired: 'Enter the quantity to move.',
  destinationRequired: 'Choose where the stock is going.',

  unknownHeading: "We can't tell whether the move was recorded.",
  sentOne: 'You sent:',
  sentMany: 'You sent these, in this order. At most one of them can be recorded:',
  sendLine: (q: string, unit: string | null, sku: string, from: string, to: string) => `${typed(q, unit)} of ${sku} from ${from} to ${to}`,
  unknownSafe: "Send again repeats the last one exactly. Whatever you send from here, the stock can't be moved twice.",
  /** UX §13 (L-6): the stored figure is from when the move was started, whichever opening shows it. */
  figureAtOpen: (from: string): AroundFigure => ({ before: `When you started this move, ${from} held `, after: '.' }),
  figureNow: (from: string): AroundFigure => ({ before: `${from} now holds `, after: '.' }),
  figuresNote: "Other people's changes move these figures too, so they can't show whether your move was recorded.",
  noteNotKept: "Your note isn't kept when the page reloads, so Send again sends the move without it. To add it again, choose Change the move.",
  dontReload: "This move can't be kept if the page reloads, so don't reload or leave this page until it's settled.",
  seeChanges: (from: string) => `See what changed in ${from}`,
  sendAgain: 'Send again',
  changeMove: 'Change the move',

  destinationNotFound: "We couldn't find that location. It may have been deleted. Choose Change the move to pick another.",
  sameAsSource: 'Choose a location other than the one the stock is moving from.',
  quantityNotANumber: 'Enter a number like 12 or 12.5. Use a point for decimals and no commas, with at most 13 digits before the point and 6 after it.',
  quantityNotPositive: 'The quantity to move must be more than zero.',
  /** Beside Note, by what is wrong with it. */
  noteErrors: {
    'too-long': 'The note must be at most 500 characters.',
    characters: "The note can't contain control characters other than tabs and line breaks.",
  },
  /** 403: around the permission's label (`STOCK_COUNT`'s, by reference). */
  forbidden: STOCK_COUNT.forbidden,
  earlierRecorded: (sku: string, from: string) => `An earlier attempt at this move was recorded, so this one wasn't. Close this to see the figures now, and check them before you move more ${sku} out of ${from}.`,
  startNewMove: 'Start a new move',
  afterUnansweredHeading: (sku: string, from: string) => `We can't tell whether your earlier move of ${sku} from ${from} was recorded.`,
  thisAttemptRefused: 'This attempt was refused:',
  /** UX §14.1 (ST-3c-2 commit RED L-4): after a lost answer, when the reasons are beside the fields (`n` fields marked). */
  thisAttemptRefusedField: (n: number) =>
    n === 1 ? 'This attempt was refused. The reason is beside the marked field below.' : 'This attempt was refused. The reasons are beside the marked fields below.',

  dontMakeThisMove: "Don't make this move",
  /** UX §13 Revision 1 (roles review H-1): the promise is tied to this tab. */
  dontMakeHint:
    "An earlier attempt that got no answer may still be recorded once. If you make this move again from this tab, it can't be recorded twice, unless you sign out here first. Check the figures before you make it anywhere else.",
  /** Roles final RED M-2 F-2(b) (UX TO CONFIRM, ships with these words): the browser isn't keeping the move (storage refused). */
  dontMakeHintNotKept:
    "An earlier attempt that got no answer may still be recorded once. This browser isn't keeping this move, so if the page reloads, making it again could record it twice. Check the figures before you make it again.",
  dropped: (sku: string, from: string) => `You won't be asked about this move of ${sku} from ${from} again.`,

  noticeHeading: (n: number) => (n === 1 ? '1 move needs checking' : `${n} moves need checking`),
  pendingNotice: (q: string, unit: string | null, sku: string, from: string, to: string) => `${typed(q, unit)} of ${sku} from ${from} to ${to}: we can't tell whether it was recorded.`,
  refusedNotice: (q: string, unit: string | null, sku: string, from: string, to: string) => `${typed(q, unit)} of ${sku} from ${from} to ${to}: refused when last sent.`,
  refusedAfterLostNotice: (q: string, unit: string | null, sku: string, from: string, to: string) =>
    `${typed(q, unit)} of ${sku} from ${from} to ${to}: refused when last sent, and an earlier attempt got no answer.`,
  checkMove: 'Check this move',
  checkMoveName: (sku: string, from: string) => `Check this move of ${sku} from ${from}`,
  noticeAnnounce: (n: number) => (n === 1 ? "1 move needs checking. It's listed at the top of the page." : `${n} moves need checking. They're listed at the top of the page.`),

  /** Around the quantity moved, shown and read as the figures after it are (ST3-R7). */
  moved: (sku: string, from: string, to: string): AroundFigure => ({ before: 'Moved ', after: ` of ${sku} from ${from} to ${to}.` }),
  recordedAfterUnanswered: (sku: string, from: string, to: string): AroundFigure => ({
    before: 'A move of ',
    after: ` of ${sku} from ${from} to ${to} is recorded, once. It may be your earlier attempt rather than the last one.`,
  }),
  updatingFigures: 'Updating the figures…',
  nowHolds: (code: string): AroundFigure => ({ before: `${code} now holds `, after: '' }),
  and: ', and ',
  end: '.',
  seeItemView: (sku: string) => `See ${sku} in every location`,
  notRefreshed: "The figures on this page couldn't be updated, so they're from before this move.",
  mayBeOutOfDate: "We couldn't reach the server, so the figures on this page may be out of date.",
  refreshFigures: 'Refresh figures',
  recordedNotShown: (from: string, to: string): AroundFigure => ({ before: 'Your move of ', after: ` from ${from} to ${to} is recorded, but the figures here don't show it yet.` }),
} as const;

/** Stock ST-3c-2, UX §3: choosing where the stock is going. Every key of `STOCK_COUNT_LOCATION_CHOICES`, redefined (house rule A-3). */
export const STOCK_MOVE_DESTINATION = {
  title: (sku: string, from: string) => `Choose where to move ${sku} from ${from}`,
  warehouse: 'Warehouse',
  warehousePrompt: 'Choose a warehouse',
  noWarehouses: 'No warehouse can be chosen: none has been created yet, or every one is archived. Warehouses are added and restored on the Warehouses page.',
  warehousesLoadFailed: "The warehouses couldn't be loaded.",
  location: 'Location',
  locationPrompt: 'Choose a location',
  locationWaiting: 'Choose a warehouse first.',
  locationOption: (code: string, kind: string) => `${code} — ${kind}`,
  archivedNote: "Archived locations aren't listed.",
  sourceNote: (from: string) => `${from} isn't listed: it's where the stock is now.`,
  noLocations: (warehouse: string) => `${warehouse} has no locations that aren't archived. A location can be added or restored on the warehouse's page.`,
  noOtherLocations: (warehouse: string) => `${warehouse} has no other location that isn't archived. Choose another warehouse, or add a location on the warehouse's page.`,
  locationsLoadFailed: "The list of locations couldn't be loaded.",
  /** ST3-R3, UX §14.3 Revision 1 FINAL: a kept value the re-read no longer lists (a location's code, a warehouse's name). */
  noLongerListed: (word: string) => `${word} isn't listed any more. Choose another.`,
  alreadyHere: (n: string) => `On record here: ${n}`,
  notHere: 'None on record here',
  locationRequired: STOCK_MOVE.destinationRequired,
  next: 'Move to this location',
  dismiss: 'Cancel',
  forbidden: STOCK_MOVE.forbidden,
} as const;
