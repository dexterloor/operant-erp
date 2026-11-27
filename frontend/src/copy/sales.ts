// Every sales-family screen sentence (b4-architecture.md Revision 14 R14-1: one `sales` family; `COPY_GROUPS.sales`), from
// `docs/design/sales-ux-copy.md` (the S-1a copy, Revision 1 — FINAL; the 19 keys, the two `resourcePlural` strings and the
// reused texts) and `docs/design/s1b-ux-copy.md` (the S-1b copy, Revision 1 — FINAL, with its final RED's fixes). Each
// entry names its key. Sales S-1a: the pick queue (`/pick-queue`) and one order's pick list (`/sales-orders/[id]/fulfil`).
// Sales S-1b: Ship from that pick list, for a viewer the server lets ship (`FULFIL` keys 20b–31 and the form's labels).
// Rules for every key (R1-1): every quantity goes through `renderQuantity` and is followed by the line item's unit code;
// nothing is computed; quotes are “ ”; "at", never "in", before a served name; no money. From S-1b (s1b final RED L-8)
// only three server sentences render, as served, under `NOT_SHIPPED`: an archived order (F5) and the two numbering
// refusals (F7a, F7b). Every other refusal, and every served sentence that carries a quantity, is said in these words.
// R14-4: no string here says that stock is free to promise (the word is checked by test, whole word, case-insensitive).
// This file imports nothing.

/** UX key 11 `SALES_STATUS` (shared): label · spoken, keyed by the served status. */
export const SALES_STATUS: Readonly<Record<string, { label: string; spoken: string }>> = {
  draft: { label: 'Draft', spoken: 'a draft' },
  confirmed: { label: 'Confirmed', spoken: 'confirmed' },
  partially_fulfilled: { label: 'Partly shipped', spoken: 'partly shipped' },
  fulfilled: { label: 'Fully shipped', spoken: 'fully shipped' },
  cancelled: { label: 'Cancelled', spoken: 'cancelled' },
};
/** A served status's label; an unknown one renders as served (`purchasing.ts:42`'s fallback). */
export const salesStatusLabel = (status: string) => (Object.hasOwn(SALES_STATUS, status) ? SALES_STATUS[status]!.label : status);

/** `{at}`: ` at {warehouse}` when a warehouse filter is active, else empty (key 5). */
const at = (warehouse: string | null) => (warehouse !== null ? ` at ${warehouse}` : '');
/** The search sentence that follows a shown sentence when `{q}` is not empty (key 5; `purchasing.ts:146`). */
const searched = (q: string) => (q !== '' ? ` Order number starts with “${q}”.` : '');
/** ST-2c's body on a search, shown only when `{q}` does not start with `SO-`. */
const SEARCH_BODY = 'Order numbers start with SO-.';

/** `PICK_QUEUE` (`/pick-queue`): UX keys 1–8 and 10, ST-2c's four empty states. */
export const PICK_QUEUE = {
  /** `heading` (h1 and `<title>`): REUSED, `bk21-roles/ux.md:84-86`. */
  heading: 'Orders to pick',
  /** `resourcePlural`: ST-4b's resource ("You don't have access to orders to pick."). */
  resourcePlural: 'orders to pick',
  /** Key 1 `columns`. */
  order: 'Order',
  status: 'Status',
  orderedOn: 'Ordered on',
  customer: 'Customer',
  warehouse: 'Warehouse',
  /** Key 2 `caption` (REUSED, `purchasing.ts:88`). */
  caption: 'Ordered longest ago first',
  /** Key 3 `searchFor` · `searchPlaceholder` (REUSED). No hint. */
  searchFor: 'Search by order number',
  searchPlaceholder: 'Order number, e.g. SO-000123',
  /** Key 4 `warehouses` (the links group's name) · `allWarehouses`. The current entry carries `aria-current`. */
  warehouses: 'Warehouse',
  allWarehouses: 'All warehouses',
  /** Key 5 `shown(n, q, warehouse)`: the core's `copy.shown`. Never called with no rows. */
  shown: (n: number, q: string, warehouse: string | null) => `${n === 1 ? '1 order to pick shown' : `${n} orders to pick shown`}${at(warehouse)}.${searched(q)}`,
  /** Key 5 `pageShown(n, first, q, warehouse)`: the core's `paging.pageShown` (`{first}` is the first row's order number). */
  pageShown: (n: number, first: string, q: string, warehouse: string | null) =>
    `${n === 1 ? `1 order to pick shown${at(warehouse)}, ${first}.` : `${n} orders to pick shown${at(warehouse)}, starting with ${first}.`}${searched(q)}`,
  /** Key 6 `pager` · `noMore.body` (REUSED); key 7 `noMore.heading` · `noMore.action`. */
  pager: { previous: 'Previous', next: 'Next' },
  noMore: { heading: 'There are no more orders to pick here.', body: 'The list changed after the page you were on was loaded.', action: 'Back to the first page' },
  /** Key 8 `loadFailed` (under the core's heading by cause, with Retry). */
  loadFailed: "The list of orders to pick couldn't be loaded.",
  /** Key 10 `rowLinkName(orderNumber, customer)`: the order-number link's accessible name, only when the row is a link. */
  rowLinkName: (orderNumber: string, customer: string) => `${orderNumber}, ${customer}`,
  /** ST-2c: an unknown warehouse's name. */
  chosenWarehouse: 'the chosen warehouse',
  /** ST-2c, no filter. No action in S-1a (View fulfilments waits for `/fulfilments`). */
  noneWaiting: 'No orders are waiting to be picked.',
  noneWaitingBody: 'Orders appear here once they are confirmed, and leave once they are fully shipped or cancelled.',
  /** ST-2c, warehouse filter. */
  noneWaitingAt: (warehouse: string) => `No orders are waiting to be picked at ${warehouse}.`,
  showAllWarehouses: 'Show all warehouses',
  /** ST-2c, search. */
  noMatch: (q: string) => `No orders waiting to be picked match “${q}”.`,
  clearSearch: 'Clear search',
  /** ST-2c, both. */
  noMatchAt: (warehouse: string, q: string) => `No orders waiting to be picked at ${warehouse} match “${q}”.`,
  clearFilters: 'Clear filters',
  /** ST-2c's search body, or null when `{q}` starts with `SO-`. */
  searchBody: (q: string) => (q.startsWith('SO-') ? null : SEARCH_BODY),
} as const;

/** `FULFIL` (`/sales-orders/[id]/fulfil`, read-only in S-1a): UX keys 12–20. */
export const FULFIL = {
  /** `resourcePlural`: ST-4b's resource ("You don't have access to pick lists."). */
  resourcePlural: 'pick lists',
  /** Key 12 `heading` · `title` (the title goes through `pageTitle()`). */
  heading: (orderNumber: string) => `Pick list for ${orderNumber}`,
  title: (orderNumber: string, customer: string) => `Pick list for ${orderNumber} — ${customer}`,
  /** Key 13 `labels`. */
  customer: 'Customer',
  warehouse: 'Warehouse',
  shipTo: 'Ship to',
  status: 'Status',
  /** Key 14 `columns`. */
  line: 'Line',
  item: 'Item',
  ordered: 'Ordered',
  shippedSoFar: 'Shipped so far',
  stillToShip: 'Still to ship',
  pickFrom: 'Pick from',
  /** Key 14's Item cell: `{sku} — {name}` (`purchasing.ts:331`). */
  itemCell: (sku: string, name: string) => `${sku} — ${name}`,
  /** Key 15 `binLabel`: `{code}: ` then `{onHand} {unit}` (the quantity and its unit) then ` on hand`. */
  binBefore: (code: string) => `${code}: `,
  binAfter: ' on hand',
  /** Key 16 `onHandNote`, shown only when at least one line lists a location (sentence 1 is `stock.ts:200` verbatim). */
  onHandNote: (warehouse: string) =>
    `On hand is everything physically in the location, including stock already promised on confirmed sales orders. Only locations at ${warehouse} are listed, and never a quarantine location: stock there is never picked for a shipment.`,
  /** Key 17 `nothingLeftToShip`. */
  nothingLeftToShip: 'Nothing left to ship',
  /** Key 18 `nothingToPick`. */
  nothingToPick: "None of this item is on hand where it can be picked from at this order's warehouse.",
  /**
   * Key 19's S-1b form `cannotShipNote` (s1b §R1-5): a viewer the server does not let ship, only while the order is
   * confirmed or partly shipped. The permission's label goes between the two halves, emphasised.
   */
  cannotShipBefore: 'You can see this pick list but not ship from it. Shipping needs the ',
  cannotShipAfter: ' permission.',
  /** Key 20 `closedFulfilled` · `closedCancelled` · `noBinsWarehouse`. */
  closedFulfilled: (orderNumber: string) => `There's nothing left to pick on ${orderNumber}: it's fully shipped.`,
  closedCancelled: (orderNumber: string) => `There's nothing left to pick on ${orderNumber}: it's cancelled.`,
  noBinsWarehouse: (orderNumber: string, warehouse: string) =>
    `Nothing on ${orderNumber} can be picked right now: none of what's still to ship is on hand where it can be picked from at ${warehouse}.`,
  /** The back link (REUSED, `bk21-roles/ux.md:105`): the only target that can render in S-1a. */
  backToQueue: 'Back to orders to pick',
  /**
   * PLACEHOLDER (UX owes; unreachable in S-1a): the back link's other three targets. None can render until its page is built
   * (`/sales-orders/[id]` at S-2, `/fulfilments` and `/fulfilments/[id]` in a later family); UX writes them with that slice.
   */
  backToOrder: (orderNumber: string) => `Back to ${orderNumber}`,
  backToFulfilments: 'Back to fulfilments',
  backToShipment: 'Back to the shipment',
  /** ST-5's fallback link when the viewer may not use the queue (M-2; `shell.ts`'s `deniedBack` words). */
  startPage: 'Go to your start page',

  // ---- S-1b: Ship (s1b-ux-copy.md Revision 1 — FINAL §R1-4, §R1-5, as fixed by s1b-ux-copy-final-red.md) ----
  /** §R1-5: the input column's header, the per-row accessible names, and the select's unchosen option. */
  shippingNow: 'Shipping now',
  shippingNowName: (n: number) => `Shipping now, line ${n}`,
  pickFromName: (n: number) => `Pick from, line ${n}`,
  locationPrompt: 'Choose a location',
  /** Key 21b `prefillNote` and §R1-5 `splitNote`: above the lines, only when the form renders. */
  prefillNote: "Enter what you're shipping on each line, and choose where it's picked from. A line left empty or at 0 isn't shipped.",
  splitNote: 'Each line is picked from one location per shipment. To take more from a second location, ship again afterwards.',
  /** Key 21: field errors, tied by `aria-describedby`. */
  quantityInvalid: 'Enter a number like 2 or 2.5, or leave the box empty. Use a point for decimals, no commas, at most 13 digits before the point and at most 6 after it.',
  locationRequired: (n: number) => `Choose where line ${n} is picked from.`,
  /** Key 22: beside the first row's box when every box is empty or zero. */
  nothingToShip: "Enter a quantity on at least one line. A line left empty or at 0 isn't shipped.",
  /** Key 22b: more filled rows than one shipment takes (`{max}` is `MAXIMUM_FULFILMENT_LINES`, passed in). */
  tooManyLines: (n: number, max: number) => `At most ${max} lines can be shipped at once, and ${n} lines have a quantity. Ship ${max} or fewer now, and the rest afterwards.`,
  /** Key 23: Ship and its confirm dialog (initial focus on Go back). */
  submit: 'Ship',
  confirmTitle: (warehouse: string) => `Ship from ${warehouse}?`,
  confirmBody: (n: number) =>
    n === 1
      ? "This records a shipment of 1 line straight away, and takes that quantity out of the location you chose. A shipment can't be changed or deleted afterwards."
      : `This records a shipment of ${n} lines straight away, and takes those quantities out of the locations you chose. A shipment can't be changed or deleted afterwards.`,
  confirmConfirm: 'Ship',
  confirmDismiss: 'Go back',
  /** Key 24 `after` (the 201's number only, SEC F-3) and `afterStatus` (B1N-12's sentence). */
  after: (shipment: string, n: number, warehouse: string) =>
    n === 1 ? `${shipment} recorded: 1 line shipped from ${warehouse}, and stock there is updated.` : `${shipment} recorded: ${n} lines shipped from ${warehouse}, and stock there is updated.`,
  afterStatus: (statusWords: string) => `The order is now ${statusWords}.`,
  /** Key 25: after `after` when the status could not be loaded; `statusUnknown` is the header's Status value then. */
  afterStatusUnknown: "The order's status couldn't be loaded, and what's shown here may be out of date. Reload the page before you ship anything else.",
  statusUnknown: "Couldn't be loaded",
  /** Key 26: under `COULD_NOT_REACH` / `WENT_WRONG`; true because the page holds one key until a 201 or a conflict. */
  interrupted: "We can't tell whether the shipment was recorded. Stay on this page and press Ship again: it won't be recorded twice.",
  /** Key 27: a key conflict, after the re-read. */
  earlierRecorded: "Your earlier attempt was recorded, so this one wasn't. What's still to ship has been updated, and your entries are kept on the lines still listed, so check them before you ship again.",
  earlierRecordedNoForm: "Your earlier attempt was recorded, so this one wasn't.",
  earlierRecordedReload: "Your earlier attempt was recorded, so this one wasn't. Before you ship anything else, reload the page to see what's still to ship.",
  /** Key 28: the order's status moved (from the re-read, never the served text); `nothingShipped` when that re-read failed. */
  orderChanged: (orderNumber: string, statusWords: string) => `${orderNumber} changed while you were on this page: it's now ${statusWords}, so nothing was shipped.`,
  nothingShipped: 'Nothing was shipped.',
  /** Key 29: in place of F3. */
  warehouseArchived: (warehouse: string) => `Nothing was shipped: ${warehouse} has been archived, so nothing can be shipped from it.`,
  /** Key 30: in place of F4 (and of a served unknown location). */
  locationReset: (n: number) => `The location chosen for line ${n} can no longer be picked from, so it was cleared. Choose another.`,
  locationGone: (n: number, warehouse: string) => `Nothing was shipped. Line ${n} can no longer be picked from the location you chose, and nothing else at ${warehouse} can be picked for it.`,
  /** Key 31: in place of F1 and F2 (line numbers only, SEC F-4), and `refreshed` after them while the form still renders. */
  refreshed: "What's still to ship and what's on hand have been updated, and your entries are kept on the lines still listed, so check them before you ship again.",
  overShipped: (n: string) => `Nothing was shipped: line ${n} would then have more shipped than was ordered.`,
  overShippedUnnamed: 'Nothing was shipped: a line would then have more shipped than was ordered.',
  /** `{list}` (one line number, or several) arrives already joined by the caller (`lib/format/lists.ts`; s1b final RED L-3): this file imports nothing. */
  shortOnHand: (count: number, list: string) =>
    count === 1
      ? `Nothing was shipped: the location chosen for line ${list} doesn't have as much on hand as you entered.`
      : `Nothing was shipped: the location chosen for lines ${list} doesn't have enough on hand for all of them.`,
  shortOnHandUnnamed: "Nothing was shipped: a location you chose doesn't have as much on hand as you entered.",
  /** Key 20b: appended to a refusal banner (F1–F4, the stale status) when its re-read fails. Never after a 201 or a conflict. */
  reloadFailed: "The pick list couldn't be loaded again, so what's shown may be out of date. Reload the page before you ship again.",
} as const;

/** §R1-5 `SALES_FORBIDDEN`: a 403 from Ship (the permission removed after the page loaded); the label goes between. */
export const SALES_FORBIDDEN = {
  before: 'This needs the ',
  after: ' permission, which you no longer have. Your workspace administrator can grant it.',
} as const;
