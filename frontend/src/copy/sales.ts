// Every sales-family screen sentence (b4-architecture.md Revision 14 R14-1: one `sales` family; `COPY_GROUPS.sales`), from
// `docs/design/sales-ux-copy.md` (the S-1a copy, Revision 1 — FINAL; the 19 keys, the two `resourcePlural` strings and the
// reused texts) and `docs/design/s1b-ux-copy.md` (the S-1b copy, Revision 1 — FINAL, with its final RED's fixes). Each
// entry names its key. Sales S-1a: the pick queue (`/pick-queue`) and one order's pick list (`/sales-orders/[id]/fulfil`).
// Sales S-1b: Ship from that pick list, for a viewer the server lets ship (`FULFIL` keys 20b–31 and the form's labels).
// Sales S-2: the sales orders list (`/sales-orders`) and the read-only order page (`/sales-orders/[id]`), from s2-ux-copy.md
// Revision 1 — FINAL (keys 33–44 and 42b; key 45 arrives with S-4a).
// Sales S-2c: the customer is `{code} — {name}` on every sales screen (salesCustomerRef; s3-s2c-ux-copy.md §3, BK-48),
// superseding N-11 (name only).
// Sales S-3: the new sales order page (`/sales-orders/new`: NEW_SALES_ORDER, CUSTOMER_CHOICES) and the list's create action
// (`newOrder`, `createOrder`, `noneYet` final, `emptyDraft` S-3 form), from s3-s2c-ux-copy.md Revision 1 — FINAL (keys 38, 46–52, 52b).
// Sales S-4a: a draft order's header editor on its own page (SALES_ORDER_PAGE editor keys, key 45; SALES_ORDER_HEADER), from
// sales-wip/s4a/s4a-ux-copy.md Revision 1 — FINAL (keys 45, 53–55, the currency warning L-13 / PO P-1).
// Sales S-4b: a draft order's lines (ADD_SALES_LINE, EDIT_SALES_LINE, DELETE_SALES_LINE, RESTORE_SALES_LINE, SALES_ITEM_CHOICES; Deleted lines in SALES_ORDER_LINES; SALES_ORDER_HEADER.addressChangedElsewhere), from sales-wip/s4b/s4b-ux-copy.md Revision 1 — FINAL (keys 54c, 56–60, 56b, 59b, 59c).
// Sales S-5: confirming and cancelling an order on its page (CONFIRM_SALES_ORDER, CANCEL_SALES_ORDER; the S-5 forms of draftNote, confirmedNote, partlyShippedNote and emptyDraft), from sales-wip/s5/s5-ux-copy.md (keys 38, 41, 61, 61b, 61c, 62, 62b).
// Sales S-6: deleting a draft and restoring it (DELETE_SALES_ORDER, RESTORE_SALES_ORDER; the S-6 forms of draftNote, noneArchived and CONFIRM_SALES_ORDER.customerDeleted), from sales-wip/s6/s6-ux-copy.md (keys 38, 41, 61b, 63, 63b, 64–67).
// Shipments F-1a: the shipments register (`/fulfilments`: SHIPMENTS_LIST, SHIPMENTS_PAGING), the shipment page
// (`/fulfilments/[id]`: SHIPMENT_PAGE), the queue's View shipments, and the fulfil page's two back-link labels made final, from
// fulfilments-wip/f1-ux-copy.md Revision 1 — FINAL (keys 68–70, 72, 73). On screen the thing is a shipment; the address stays
// `/fulfilments`.
// Shipments F-1b: the order page's Shipments section (SHIPMENTS_FOR_ORDER), from the same Revision 1 — FINAL (key 71).
// Invoices F-2a: the invoices register (`/invoices`: INVOICE_STATUS, INVOICES_LIST, INVOICES_PAGING) and the read-only invoice
// page (`/invoices/[id]`: INVOICE_PAGE), from fulfilments-wip/f2-ux-copy.md Revision 1 with its reconcile and final-check fixes
// (keys 77–80). Money is rendered by the invoice pages through renderMoney; no string here holds an amount of its own.
// Invoices F-2b: Issue invoice on the shipment page (ISSUE_INVOICE, key 82) and the shipment page's Invoices section
// (INVOICES_FOR_SHIPMENT, key 81), from the same file (Revision 1, RF-1…RF-7, UX-1). No string in either holds an amount.
// Rules for every key (R1-1): every quantity goes through `renderQuantity` and is followed by the line item's unit code;
// nothing is computed; quotes are “ ”; "at", never "in", before a served name; no money in PICK_QUEUE or FULFIL (R14-4;
// the S-2 objects carry money through renderMoney, rendered by their pages).
// A server sentence renders as served only where its key says so: under NOT_SHIPPED, an archived order (F5) and the two numbering refusals (F7a, F7b) (S-1b); on the new order page, the number race, numbers exhausted and contention (S-3); on the header Save, contention (S-4a); on the line actions, contention, and on Add line the add race (S-4b); on Confirm order and Cancel order, contention (S-5); on Delete order and Restore order, contention (S-6), and on Restore order the deleted-item rule (BK-62); on Issue invoice, the two numbering refusals and contention (F-2b). Every other refusal, and every served sentence that carries a quantity, is said in these words.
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

/**
 * S-2c (s3-s2c-ux-copy.md §3.1): a customer on any sales screen — cells, fields, titles and row-link names — the code first,
 * as the customer page titles itself, so two namesakes read apart (ST-9a; BK-48). Both parts as served.
 */
export const salesCustomerRef = (code: string, name: string) => `${code} — ${name}`;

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
  /** Key 10 `rowLinkName(orderNumber, code, name)`: the order-number link's accessible name, only when the row is a link; the code is in it (S-2c §3.3). */
  rowLinkName: (orderNumber: string, code: string, name: string) => `${orderNumber}, ${salesCustomerRef(code, name)}`,
  /** ST-2c: an unknown warehouse's name. */
  chosenWarehouse: 'the chosen warehouse',
  /** ST-2c, no filter. */
  noneWaiting: 'No orders are waiting to be picked.',
  noneWaitingBody: 'Orders appear here once they are confirmed, and leave once they are fully shipped or cancelled.',
  /** Key 73: ST-2c's link on the unfiltered empty state, only when `/fulfilments` is built and the viewer may use `ListFulfilments`. */
  viewShipments: 'View shipments',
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
  title: (orderNumber: string, code: string, name: string) => `Pick list for ${orderNumber} — ${salesCustomerRef(code, name)}`,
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
  /** S-2 back link, FINAL (s2-ux-copy.md §4): the `order` target; the twin of `RECEIVE.backToOrder`. */
  backToOrder: (orderNumber: string) => `Back to ${orderNumber}`,
  /**
   * Key 72, FINAL from Shipments F-1a: the back link's two shipment targets. A back link names its page as the page names
   * itself (Shipments). Still not "Back to {FUL-number}": the pick page holds only the carried id (R14-3, no extra read). The
   * shipment target is reached from the shipment page's Pick list link; the list target only through D-5's fallback.
   */
  backToFulfilments: 'Back to shipments',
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

/** FE-R42: a 403 after an earlier press lost its answer. After the action's own `cantTell`; the label goes between. UX TO CONFIRM. */
export const SALES_FORBIDDEN_AGAIN = {
  before: ' Trying again needs the ',
  after: SALES_FORBIDDEN.after,
} as const;

// ---- S-2: the sales orders list and the read-only order page (s2-ux-copy.md Revision 1 — FINAL) ----

/** S-2 key 34: the segment tabs, keyed by the served `?status=` value. `fulfilled` is the status's own label (key 11, L-6). */
const SEGMENT_LABELS: Readonly<Record<string, string>> = { open: 'Open', draft: 'Draft', fulfilled: 'Fully shipped', cancelled: 'Cancelled' };
/** The segment in lower case, inside a sentence (`shown`, `noMatch`): open, draft, fully shipped, cancelled. */
const SEGMENT_WORDS: Readonly<Record<string, string>> = { open: 'open', draft: 'draft', fulfilled: 'fully shipped', cancelled: 'cancelled' };
/** A segment's word, or the served value for an unknown one (the `salesStatusLabel` fallback). */
const segmentWord = (segment: string) => (Object.hasOwn(SEGMENT_WORDS, segment) ? SEGMENT_WORDS[segment]! : segment);

/** `SALES_ORDERS_LIST` (`/sales-orders`): S-2 keys 33–36, 38, 39, the region's settle sentence and the row link's name. */
export const SALES_ORDERS_LIST = {
  /** Key 33 `heading(archived)` (h1 and `<title>`; the nav label). */
  heading: (archived: boolean) => (archived ? 'Archived sales orders' : 'Sales orders'),
  /** Key 33 `resourcePlural`: ST-4b's resource on the list and on the order page ("You don't have access to sales orders."). */
  resourcePlural: 'sales orders',
  /** Key 33 `archived` (the Archived view control) · `backToList` (the link out of it). */
  archived: 'Archived',
  backToList: 'Back to sales orders',
  /** Key 34 `segment(key)`: an unknown key renders as served. `segmentsName`: the control's group name (UX confirmed, s2 §2). */
  segment: (key: string) => (Object.hasOwn(SEGMENT_LABELS, key) ? SEGMENT_LABELS[key]! : key),
  segmentsName: 'Status',
  /** Key 34 `caption(segment)`: each live segment's served order, through the list's `notice` (R10-1); Archived has its table caption. */
  caption: (segment: string) => (segment === 'open' ? 'Ordered longest ago first' : 'Lowest order number first'),
  archivedCaption: 'Most recently deleted first',
  /**
   * Key 35 columns. Open: Order · Customer · Warehouse · Status · Ordered on · Total. Draft: Order · Customer · Warehouse · Total.
   * Fully shipped, Cancelled: Order · Customer · Warehouse · Ordered on · Total. Archived: Order · Customer · Deleted on.
   * Customer is `salesCustomerRef(code, name)`, the code first (S-2c; BK-48; supersedes N-11); Total is `renderMoney` in the order's currency (R14-5).
   */
  order: 'Order',
  customer: 'Customer',
  warehouse: 'Warehouse',
  status: 'Status',
  orderedOn: 'Ordered on',
  total: 'Total',
  deletedOn: 'Deleted on',
  /** Key 35: an Ordered on cell with no `ordered_at` (an order cancelled before it was confirmed). A word, never a dash. */
  notConfirmed: 'Not confirmed',
  /** The order-number link's accessible name, only when the row is a link (`ORDER_GATES.every`); the `PICK_QUEUE.rowLinkName` shape (S-2c §3.3). */
  rowLinkName: (orderNumber: string, code: string, name: string) => `${orderNumber}, ${salesCustomerRef(code, name)}`,
  /** Key 36: the search box (R14-2 sends it trimmed, in capitals and cut to 20, so no "use capitals" hint; `maxLength={20}`). */
  searchFor: (archived: boolean) => (archived ? 'Search archived orders by order number' : 'Search by order number'),
  searchPlaceholder: 'Order number, e.g. SO-000123',
  /**
   * The settled announcement (the core's `shown`, never called with 0): the segment word, or `archived`, so two views with equal
   * counts never read alike; then the search as sent.
   */
  shown: (n: number, q: string, archived: boolean, segment?: string) => {
    const kind = archived ? 'archived' : segment !== undefined ? segmentWord(segment) : null;
    const head = `${n} ${kind !== null ? `${kind} ` : ''}${n === 1 ? 'sales order' : 'sales orders'} shown.`;
    return q !== '' ? `${head} Order number starts with “${q}”.` : head;
  },
  /** Key 39 `loadFailed` (under the core's heading by cause, with Retry). */
  loadFailed: "The list of sales orders couldn't be loaded.",
  /** Key 38 `noneYet`, final form from S-3 (ST-2b's three slots): it names creating, which ships here. Its action is `createOrder`. */
  noneYet: 'No sales orders yet. A sales order is what a customer asks you for: it appears here as a draft when someone creates it.',
  /** `newOrder` (the live header's link) · `createOrder` (the `noneYet` and `emptyDraft` action); both only with the full create gate set, live view only. */
  newOrder: 'New sales order',
  createOrder: 'Create sales order',
  /** Key 38: each segment's empty state with no search. `noneArchived` is the final form from S-6a (the purchasing twin). */
  emptyOpen: "No open sales orders. Open orders are confirmed orders that haven't been shipped in full or cancelled.",
  /** Key 38 `emptyDraft`, S-5 form (Confirm order ships on the order page). Action `createOrder`. */
  emptyDraft: "No drafts. A new sales order stays a draft until it's confirmed.",
  emptyFulfilled: 'No orders have been shipped in full yet.',
  emptyCancelled: 'No cancelled orders.',
  noneArchived: 'No archived sales orders. Drafts that are deleted appear here and can be restored from here.',
  /** Key 38: a search with no match names its segment (the search is sent with it); `{q}` is the search as sent. */
  noMatch: (q: string, segment: string) => `No ${segmentWord(segment)} order's number starts with “${q}”.`,
  noArchivedMatch: (q: string) => `No archived order's number starts with “${q}”.`,
  /** Key 38: the no-match body, or null when `{q}` starts with `SO-` (ST-2c's line). */
  searchBody: (q: string) => (q.startsWith('SO-') ? null : SEARCH_BODY),
  clearSearch: 'Clear search',
  footer: (n: number) => `${n} shown`,
} as const;

/** The customer a register is filtered to: the code first, as everywhere; null when the name can't be shown (no permission, or the read failed). */
type FilteredCustomer = { readonly code: string; readonly name: string; readonly archived: boolean } | null;
/** In a register's heading. An archived customer's code can be used again, so the heading says which one this is. */
const oneCustomer = (c: FilteredCustomer) => (c === null ? 'one customer' : `${salesCustomerRef(c.code, c.name)}${c.archived ? ' (archived)' : ''}`);
/** Inside a sentence. */
const thisCustomer = (c: FilteredCustomer) => (c === null ? 'this customer' : salesCustomerRef(c.code, c.name));
/** One full stop: a name that already ends a sentence (`Demo Trading Co.`) is not given another. */
const stopped = (sentence: string) => (/[.!?…]$/u.test(sentence) ? sentence : `${sentence}.`);

/** A register's address asks for a customer the page can't look up; nothing was read. */
export const UNKNOWN_CUSTOMER_FILTER = "This link asks for a filter we don't recognise.";

/**
 * `/sales-orders?customer_id=…`: the register for one customer, opened from the customer's page. Every sentence names the customer, or
 * it would be false: another customer's order may match. Its order lines differ from the whole register's because the server sorts a
 * customer's confirmed and shipped orders by date.
 */
export const CUSTOMER_SALES_ORDERS = {
  heading: (c: FilteredCustomer) => `Sales orders for ${oneCustomer(c)}`,
  showAll: 'Show all sales orders',
  caption: (segment: string) => (segment === 'open' || segment === 'fulfilled' ? 'Ordered longest ago first' : 'Lowest order number first'),
  shown: (n: number, q: string, segment: string, c: FilteredCustomer) => {
    const head = `${n} ${segmentWord(segment)} ${n === 1 ? 'sales order' : 'sales orders'} for ${thisCustomer(c)} shown.`;
    return q !== '' ? `${head} Order number starts with “${q}”.` : head;
  },
  empty: (segment: string, c: FilteredCustomer) => stopped(`No ${segmentWord(segment)} sales orders for ${thisCustomer(c)}`),
  noMatch: (q: string, segment: string, c: FilteredCustomer) => `No ${segmentWord(segment)} order for ${thisCustomer(c)} has a number starting with “${q}”.`,
  range: (n: number, first: string, last: string, c: FilteredCustomer) => (n === 1 ? `1 sales order for ${thisCustomer(c)} shown, ${first}.` : `${n} sales orders for ${thisCustomer(c)} shown, ${first} to ${last}.`),
} as const;

/** `SALES_ORDERS_PAGING`: S-2 key 37. Live views Previous · Next (served by date or number, oldest or lowest first); Archived Newer · Older. */
export const SALES_ORDERS_PAGING = {
  pager: (archived: boolean) => (archived ? { previous: 'Newer', next: 'Older' } : { previous: 'Previous', next: 'Next' }),
  /** `liveRange(n, first, last)`: the first and last rows' order numbers, in the order shown. */
  liveRange: (n: number, first: string, last: string) => (n === 1 ? `1 sales order shown, ${first}.` : `${n} sales orders shown, ${first} to ${last}.`),
  /** Follows the page sentence when `{q}` is not empty. */
  searched: (q: string) => `Order number starts with “${q}”.`,
  /** The Archived view's page sentence; dates DT-1, formatted by the caller. */
  archivedRange: (n: number, newest: string, oldest: string, first: string) => `${n} archived sales orders shown, deleted ${newest} to ${oldest}, starting with ${first}.`,
  archivedOneDate: (n: number, date: string, first: string) => `${n} archived sales orders shown, deleted on ${date}, starting with ${first}.`,
  archivedOne: (first: string, date: string) => `1 archived sales order shown, ${first}, deleted on ${date}.`,
  /** An empty page reached by a cursor (R8-1 item 5). */
  noMore: (archived: boolean) => ({
    heading: archived ? 'There are no more archived sales orders here.' : 'There are no more sales orders here.',
    body: 'The list changed after the page you were on was loaded.',
    action: 'Back to the first page',
  }),
} as const;

/**
 * `SALES_ORDER_PAGE` (`/sales-orders/[id]`; from S-4a a live draft's page is its editor, IA L-5): S-2 keys 40–42, 42b and 44; S-4a keys 45 and 53. ST-4b uses
 * `SALES_ORDERS_LIST.resourcePlural` with View sales orders or View items. The notes name no action; each is its S-5 form.
 */
export const SALES_ORDER_PAGE = {
  /** Key 40 `title(number, code, name)`: h1 and `<title>` (S-2c). */
  title: (number: string, code: string, name: string) => `${number} — ${salesCustomerRef(code, name)}`,
  /**
   * Key 40 labels, in order. Ship to is three lines: line / city and postal code / country code. Ordered on renders only when
   * `ordered_at` is set (DT date and time). Total is `renderMoney` in the order's currency.
   */
  customer: 'Customer',
  warehouse: 'Warehouse',
  shipTo: 'Ship to',
  currency: 'Currency',
  orderedOn: 'Ordered on',
  raisedBy: 'Raised by',
  total: 'Total',
  /** Key 40 `raisedByYou(name)` (display only) · `raisedByUnknown` (`created_by` null). */
  raisedByYou: (name: string) => `${name} (you)`,
  raisedByUnknown: 'Not recorded',
  /**
   * Key 41: the status's note, never on a deleted draft (`archived_at` set: key 44's banner only). S-4…S-6 replace them as
   * actions ship. draftNote is the S-6 form: Confirm order and Delete order ship on a live draft. confirmedNote (confirmed) and
   * partlyShippedNote (partly shipped) are the S-5 forms: Cancel order ships on both.
   */
  draftNote: "This is a draft. It can be changed or deleted until it's confirmed.",
  confirmedNote: "This order has been confirmed, so it can't be changed. It can still be cancelled.",
  partlyShippedNote: "This order is partly shipped, so it can't be changed. What hasn't been shipped yet can still be cancelled.",
  closedFulfilled: 'This order is closed: it was shipped in full.',
  closedCancelled: 'This order is closed: it was cancelled.',
  /**
   * Key 42 `ship` · key 42b `pickList`: the header link to `/sales-orders/{id}/fulfil`, computed on the server, only while the
   * order is confirmed or partly shipped. Ship: `FULFIL_GATES.every` and `CreateFulfilment`; Pick list: `FULFIL_GATES.every`
   * alone. Either press leaves the arrival target `order`. No separate spoken form (the `RECEIVE.action` precedent).
   */
  ship: 'Ship',
  pickList: 'Pick list',
  /** Key 44: the ST-9 banner on a deleted draft, "This draft was deleted on {date}." (DT-1). Its action is RESTORE_SALES_ORDER.action (S-6a). */
  deletedBefore: 'This draft was deleted on ',
  deletedAfter: '.',
  /** Key 53 `save` · `saveNothing` (Save's visible reason while nothing differs) · `saved(number)` (the page's status region, focus on the h1). */
  save: 'Save',
  saveNothing: 'Nothing to save.',
  saved: (number: string) => `${number} was saved.`,
  /** Key 53 `interrupted(number)`: a Save whose answer was lost (purchasing twin). */
  interrupted: (number: string) => `We can't tell whether your changes to ${number} were saved. Reload the page to check.`,
  /**
   * Key 53 `noLongerDraft(number, status)`: after any refused Save whose re-read finds a live order that is not a draft (R4
   * replacement); the page then shows that reading. `status` is spoken from SALES_STATUS; an unknown one as served.
   */
  noLongerDraft: (number: string, status: string) =>
    `${number} is no longer a draft: it's ${Object.hasOwn(SALES_STATUS, status) ? SALES_STATUS[status]!.spoken : status}, so it can't be changed.`,
  /** Key 53 `changedSinceLoaded(number)`: a not-draft or deleted refusal whose re-read failed. */
  changedSinceLoaded: (number: string) => `${number} changed since this page was loaded, so this wasn't done. Reload the page to see where it stands.`,
  /** `deletedElsewhere(number)`: a refused Save whose re-read finds the draft deleted (key 44's banner shows). Never the served "archived". */
  deletedElsewhere: (number: string) => `${number} has been deleted, so it can't be changed.`,
  /** Key 45 `rereadFailed`: the page's region error, with Retry, when a re-read after a Save (refused, or 200 under F-A (a)) did not answer. */
  rereadFailed: "We couldn't load this sales order again, so what's shown may be out of date.",
} as const;

/**
 * `SALES_ORDER_LINES`: S-2 key 43, the order page's lines, read-only. The quantity columns use the pick list's words; each
 * quantity is `{qty} {unit}` with the unit spoken; Unit price is `renderMoney`. The read is whole, so there is no partial sentence.
 */
export const SALES_ORDER_LINES = {
  heading: 'Lines',
  line: 'Line',
  item: 'Item',
  /** S-4b1 (key 56, D-1): a draft's one quantity column, for every viewer of a draft. */
  quantity: 'Quantity',
  /** S-4b1: the draft table's last column, only while a line action is shown. */
  actions: 'Actions',
  ordered: 'Ordered',
  shippedSoFar: 'Shipped so far',
  stillToShip: 'Still to ship',
  unitPrice: (currency: string) => `Unit price (${currency})`,
  /** The Item cell (`FULFIL.itemCell`'s shape): a link to the item page. */
  itemCell: (sku: string, name: string) => `${sku} — ${name}`,
  /** `count(n)`: spoken only after a load in the browser (the section's Retry), never on first paint. */
  count: (n: number) => (n === 1 ? '1 line.' : `${n} lines.`),
  /** No live lines: a draft · any other status (in practice a draft cancelled with no lines). */
  empty: 'This draft has no lines yet.',
  emptyNotDraft: 'This order has no lines.',
  /** S-4b1 (key 56): under `empty`, only while the Add row is shown. */
  emptyNote: "Add what the customer is ordering, one item per line.",
  /** Under the table, draft only (names no action). */
  totalNote: 'The total is worked out from the lines.',
  loadFailed: "This order's lines couldn't be loaded.",
  /** S-4b2 key 60: the Deleted lines section (a RestoreSalesOrderLine holder, a live draft whose lines are read). */
  deletedLines: 'Deleted lines',
  deletedLinesEmpty: 'No deleted lines.',
  deletedLinesNote: "Lines deleted from this draft can be restored while it's still a draft.",
  /** Also when a deleted line arrives without its unit (UX row z). */
  deletedLinesLoadFailed: "This draft's deleted lines couldn't be loaded.",
} as const;

// ---- S-4a: the draft order's header editor (sales-wip/s4a/s4a-ux-copy.md Revision 1 — FINAL) ----

/**
 * `SALES_ORDER_HEADER`: a live draft's header editor on `/sales-orders/[id]` (keys 54, 55, L-13), for a viewer passing
 * UpdateSalesOrder, ListCustomers, ListCustomerAddresses and ListWarehouses. Labels, prompts, options and the dialog are
 * NEW_SALES_ORDER's and CUSTOMER_CHOICES'. A refusal at a field is chosen by its pointer, only for a field the Save sent; none
 * renders a served sentence.
 */
export const SALES_ORDER_HEADER = {
  /** Customer's second hint (the first is NEW_SALES_ORDER.customerHint), tied to Change (key 54). */
  customerChangeHint: "Changing the customer means choosing one of the new customer's shipping addresses too.",
  /** Key 55: the read-only Currency field's note. */
  currencyFixed: "The currency can't be changed after the order is created.",
  /** L-13 / PO P-1: under Customer, tied to Change and Save, while the chosen customer's served currency differs from the order's. A warning, never a refusal. */
  currencyDiffers: (customerCurrency: string, orderCurrency: string) => `This customer's currency is ${customerCurrency}, but the order stays in ${orderCurrency}: an order's currency can't be changed.`,
  /** Ship to with the customer unchanged: the copy the order holds (no address id is served), then how it changes. */
  shipToNow: (line: string, city: string, postalCode: string, countryCode: string) => `The order ships to ${line}, ${city} ${postalCode}, ${countryCode}.`,
  shipToChangeHint: "It can be changed to another of the customer's shipping addresses. The order keeps a copy, so changing the customer's address later doesn't change this order.",
  /** The select's first option: keep the copy (value '', not sent). */
  shipToKeep: 'Keep this address',
  /** Customer unchanged, none on file now; followed by NEW_SALES_ORDER.addShippingAddress (link) or .shippingAddressesWhere. */
  noOtherShippingAddress: 'This customer has no shipping address on file now, so there is no other address of theirs to change to.',
  /** Customer changed (unsaved): the copy is the previous customer's (key 54), then NEW_SALES_ORDER.shipToHint or .noShippingAddress. */
  shipToCleared: "The order's address is the previous customer's, so it can't stay.",
  /** Key 54, on Save (client; or a served `required` at /ship_to_address_id). A statement: the new customer may have none (H-1). */
  shipToRequiredNewCustomer: "The order needs one of the new customer's shipping addresses.",
  /** Rendered only while something differs; puts every field back to the order as last committed on the page. */
  undo: 'Undo changes',
  /** By pointer, for a field the Save sent (never the served text). Customer: the choice stays shown, focus on Change. */
  customerGone: "The customer you chose has since been deleted, so the order can't use it. Press Change to choose another.",
  /** The warehouse list is re-read once. */
  warehouseGone: "The warehouse you chose has since been deleted, so the order can't use it.",
  /** The customer's addresses are re-read once. */
  addressGone: "The address you chose is no longer one of this customer's shipping addresses, so the order can't use it.",
  /**
   * Key 54c (FE-R20 (c)): only when the Save sent no customer_id AND the one addresses re-read after a /ship_to_address_id
   * unknown_reference still lists the chosen address; otherwise addressGone.
   */
  addressChangedElsewhere: "The address you chose can't be used, because this order or that address was changed somewhere else after this page was loaded. Reload the page to see the order as it is now.",
} as const;

// ---- S-4b1: a draft order's lines (sales-wip/s4b/s4b-ux-copy.md Revision 1 — FINAL F-3) ----

/** `ADD_SALES_LINE` (keys 56–59, 59b): the new line, the table's last row. Heading on a refusal: NOT_ADDED. */
export const ADD_SALES_LINE = {
  rowName: 'New line',
  chooseItem: 'Choose an item',
  chooseItemName: 'Choose an item for the new line',
  chosenItem: (sku: string, name: string) => `${sku} — ${name}`,
  change: 'Change',
  changeName: 'Change item, new line',
  quantityName: 'Quantity, new line',
  unitPriceName: 'Unit price, new line',
  quantity: 'Quantity',
  quantityHint: "In the item's unit. Use a point for decimals and no commas, for example 2.5.",
  unitPrice: (currency: string) => `Unit price (${currency})`,
  unitPriceHint: "The price of one of the item's units on this order. It can be changed while the order is a draft.",
  perUnit: (code: string) => `per ${code}`,
  itemRequired: 'Choose an item for this line.',
  quantityRequired: 'Enter a quantity greater than 0.',
  unitPriceRequired: 'Enter the unit price, or 0.',
  /** Keys 57, 58: by code at the pointer, never the served text. Shared with EDIT_SALES_LINE's boxes. */
  quantityInvalid: 'Enter a number greater than 0, like 2 or 2.5. Use a point for decimals and no commas, with at most 13 digits before the point and 6 after it.',
  unitPriceInvalid: 'Enter a price of 0 or more, like 12 or 12.50. Use a point for decimals and no commas, with at most 15 digits before the point and 4 after it.',
  totalTooLarge: "This would make the order's total too large to store: a total can have at most 15 digits before the point. Lower the quantity or the unit price.",
  /** By pointer /inventory_item_id: the choice stays, focus on Change; a new choice or Change drops it (the S-3 key 52b shape). */
  itemGone: "The item you chose has since been deleted, so it can't go on this order. Press Change to choose another.",
  submit: 'Add line',
  after: (n: number, sku: string) => `Line ${n} added: ${sku}.`,
  afterListStale: (n: number, sku: string) => `Line ${n} added: ${sku}. We couldn't load the lines again, so they may be out of date.`,
  /** Under COULD_NOT_REACH / WENT_WRONG: true because the row holds one key until a 201 or a conflict (the Ship twin, key 26). */
  interrupted: (sku: string) => `We can't tell whether ${sku} was added. Stay on this page and press Add line again: it won't be added twice.`,
  /** Key 59b: a 409 idempotency-key-conflict, after the re-read, only while the re-read's order is a live draft; status region, focus stays on Add line. */
  earlierAdded: "Your earlier press of Add line was recorded, so this one wasn't. The line it added now shows above, and your entries are still in the row with Add line, so check them before you press Add line again.",
  /** Key 59b: the same conflict when the re-read failed. */
  earlierAddedReload: "Your earlier press of Add line was recorded, so this one wasn't. Before you add anything else, reload the page to see the lines as they are now.",
} as const;

/**
 * `EDIT_SALES_LINE` (key 59, 59c): each live line of a live draft. Heading on a refusal: NOT_SAVED. Labels, hints and the
 * field sentences are ADD_SALES_LINE's; Save line's aria-disabled reason is SALES_ORDER_PAGE.saveNothing (reused).
 */
export const EDIT_SALES_LINE = {
  quantityName: (n: number) => `Quantity, line ${n}`,
  unitPriceName: (n: number) => `Unit price, line ${n}`,
  save: 'Save line',
  saveName: (n: number) => `Save line ${n}`,
  saved: (n: number) => `Line ${n} was saved.`,
  savedListStale: (n: number) => `Line ${n} was saved. We couldn't load this order again, so the total may be out of date.`,
  /** Under COULD_NOT_REACH / WENT_WRONG: no re-read, typed values kept, Save line stays enabled. */
  interrupted: (n: number) => `We can't tell whether your changes to line ${n} were saved. Press Save line to try again.`,
  /** Key 56: only while Add, Edit and Delete are all shown. */
  itemNote: 'To change the item on a line, delete the line and add a new one.',
  /**
   * S-4b2 form (replaces S-4b1's one-argument form). restorable = the re-read that followed this 409 is ok and its Deleted lines
   * reading holds the line; a failed re-read, or a line 404 → false.
   */
  lineGone: (n: number, restorable: boolean) =>
    restorable ? `Line ${n} has been deleted, so your changes weren't saved. It can be restored from Deleted lines.` : `Line ${n} has been deleted, so your changes weren't saved.`,
  /** Key 59c: 409 is_archived with the line live in the re-read (deleted and restored elsewhere); row banner, typed values kept. */
  lineChanged: (n: number) => `Line ${n} was deleted and restored somewhere else while you were editing it, so your changes weren't saved. What you typed is still in its boxes.`,
} as const;

/** `DELETE_SALES_LINE` (key 59, 59c): a direct row action, no dialog. Heading on a refusal: NOT_DELETED. */
export const DELETE_SALES_LINE = {
  action: 'Delete',
  deleteName: (n: number) => `Delete line ${n}`,
  after: (n: number, sku: string, restorable: boolean) => (restorable ? `Line ${n} (${sku}) was deleted. It can be restored from Deleted lines.` : `Line ${n} (${sku}) was deleted.`),
  afterListStale: (n: number, sku: string) => `Line ${n} (${sku}) was deleted. We couldn't load this order again, so its lines and total may be out of date.`,
  /** 409 is_archived with the re-read not holding the line live (or the re-read failed: use the stale form). */
  alreadyDeleted: (n: number, sku: string, restorable: boolean) =>
    restorable ? `Line ${n} (${sku}) was already deleted. It can be restored from Deleted lines.` : `Line ${n} (${sku}) was already deleted.`,
  alreadyDeletedListStale: (n: number, sku: string) => `Line ${n} (${sku}) was already deleted. We couldn't load this order again, so its lines and total may be out of date.`,
  /** Key 59c: 409 is_archived with the line live in the re-read; above the table; the row and Delete stay. */
  lineChanged: (n: number, sku: string) => `Line ${n} (${sku}) was deleted and restored somewhere else just now, so it's still on this order. Press Delete again to delete it.`,
  /** True because there is no re-read after a lost answer: the row and Delete stay, and a repeat answers "already deleted". */
  interrupted: (n: number) => `We can't tell whether line ${n} was deleted. Press Delete to try again.`,
} as const;

/** `RESTORE_SALES_LINE` (key 59): Restore in each Deleted lines row, no dialog. Heading on a refusal: NOT_RESTORED. */
export const RESTORE_SALES_LINE = {
  action: 'Restore',
  /** Two deleted lines can share number and SKU; recorded, not solved (purchasing has the same limit). */
  name: (n: number, sku: string) => `Restore line ${n} (${sku})`,
  after: (n: number, sku: string) => `Line ${n} (${sku}) was restored and counts in the total again.`,
  afterListStale: (n: number, sku: string) => `Line ${n} (${sku}) was restored. We couldn't load this order again, so its lines and total may be out of date.`,
  alreadyRestored: (n: number, sku: string) => `Line ${n} (${sku}) was already restored.`,
  alreadyRestoredListStale: (n: number, sku: string) => `Line ${n} (${sku}) was already restored. We couldn't load this order again, so its lines and total may be out of date.`,
  /** True because there is no re-read after a lost answer: the row and Restore stay, and a repeat answers "already restored". */
  interrupted: (n: number, sku: string) => `We can't tell whether line ${n} (${sku}) was restored. Press Restore to try again.`,
  /** R9a replacement; "another", never "newer": the colliding live line can be older. */
  numberTaken: (n: number, sku: string) => `Line ${n} (${sku}) can't be restored, because another line now has number ${n}. Delete that line first, or add ${sku} again as a new line.`,
  /** R9b replacement; "another", never "newer" (the colliding live line can be older); reachable after one lost Add answer, a delete and another press under the held key, and through the API. */
  keyTaken: (n: number, sku: string) => `Line ${n} (${sku}) can't be restored, because another line on this order came from the same attempt to add it. Check this order's lines before you add ${sku} again.`,
  totalTooLarge: (n: number, sku: string) => `Line ${n} (${sku}) can't be restored, because the order's total would then be too large to store. Lower another line's quantity or unit price first.`,
  /** BK-62: the line's item is deleted. States the next step only: the line's number can still be taken afterwards. */
  itemDeleted: (n: number, sku: string) => `Line ${n} (${sku}) can't be restored while its item is deleted: the item has to be restored first.`,
} as const;

/** `SALES_ITEM_CHOICES` (key 56b): the new line's item choice dialog over ListItems, live items only. Unit cell: unitLabel(code). 403: SALES_FORBIDDEN + ListItems' label. */
export const SALES_ITEM_CHOICES = {
  title: 'Choose an item',
  heading: 'Items',
  dismiss: 'Go back',
  archivedNote: "Deleted items aren't listed.",
  search: 'Search by SKU',
  placeholder: 'Start of a SKU',
  hint: "Item names can't be searched. SKUs are matched as typed, so capitals and spaces count.",
  sku: 'SKU',
  name: 'Name',
  unit: 'Unit',
  choose: 'Choose',
  chooseItem: (sku: string) => `Choose ${sku}`,
  shown: (n: number, q: string) => [n === 1 ? '1 item shown.' : `${n} items shown.`, q !== '' ? `SKU starts with “${q}”.` : null].filter(Boolean).join(' '),
  pageShown: (n: number, first: string, last: string) => (n === 1 ? `1 item shown, ${first}.` : `${n} items shown, ${first} to ${last}.`),
  searched: (q: string) => `SKU starts with “${q}”.`,
  pager: { previous: 'Previous', next: 'Next' },
  noMore: { heading: 'There are no more items here.', body: 'The list changed after the page you were on was loaded.', action: 'Back to the first page' },
  noneYet: 'No items yet. A sales order line needs an item, and items are added on the Items page.',
  allArchived: 'No items to choose from. Every item here has been deleted, and a deleted item can be restored from the archived items.',
  noMatch: (q: string) => `No item's SKU starts with “${q}”.`,
  clearSearch: 'Clear search',
  loadFailed: "The items couldn't be loaded.",
  loading: 'Loading items',
} as const;

// ---- S-3: the new sales order page (s3-s2c-ux-copy.md Revision 1 — FINAL) ----

/**
 * `NEW_SALES_ORDER` (`/sales-orders/new`): keys 46–52 and 52b. The create page of a DRAFT, header only: lines are added on the
 * order's page. Screen order: Customer · Currency · Ship to · Warehouse. A refusal at a field is chosen by its pointer, and a
 * banner refusal by its rule, never by the served text; no field shows a served sentence.
 */
export const NEW_SALES_ORDER = {
  /** Key 46 `heading` (h1, `<title>`) · `deniedResource` (ST-4b's noun). */
  heading: 'New sales order',
  deniedResource: 'creating sales orders',
  /** Key 46: the customer field (chosen in `CUSTOMER_CHOICES`). */
  customer: 'Customer',
  customerHint: "Deleted customers can't be chosen.",
  /** Keys 46/49: the read-only Currency field. Its value is the chosen customer's code, or `currencyBeforeCustomer` (PO D-6 point 2: never the workspace's). */
  currency: 'Currency',
  currencyNote: (code: string) => `This order will be in ${code}, the customer's currency. The currency can't be changed after the order is created.`,
  currencyBeforeCustomer: "The order's currency is the customer's, once you choose one.",
  /** Key 46: the ship-to select, `aria-disabled` with `chooseCustomerFirst` until a customer is chosen; shipping addresses only. */
  shipTo: 'Ship to',
  shipToHint: "One of the customer's shipping addresses. The order keeps a copy, so changing the customer's address later doesn't change this order.",
  chooseCustomerFirst: 'Choose a customer first.',
  shipToPrompt: 'Choose an address',
  shipToOption: (line: string, city: string, postalCode: string, countryCode: string) => `${line}, ${city} ${postalCode}, ${countryCode}`,
  addressesLoadFailed: "This customer's addresses couldn't be loaded.",
  /** S-3 D-7 (s4a-ux-copy.md §8): Ship to's ST-4f reason while the chosen customer's addresses load; shared with the S-4a editor. */
  addressesLoading: "Loading this customer's shipping addresses.",
  /**
   * Key 48: no shipping address. `addShippingAddress` (a link to `/customers/{id}`) only for a viewer who holds
   * `CreateCustomerAddress`'s codes; `shippingAddressesWhere` for anyone else.
   */
  noShippingAddress: 'This customer has no shipping address yet, and an order needs one.',
  addShippingAddress: "Add a shipping address on the customer's page",
  shippingAddressesWhere: "Shipping addresses are added on the customer's page.",
  /** Key 46: the warehouse select, `{code} — {name}`, served order, no preselection. */
  warehouse: 'Warehouse',
  warehouseHint: 'The warehouse the order is picked and shipped from.',
  warehousePrompt: 'Choose a warehouse',
  warehouseOption: (code: string, name: string) => `${code} — ${name}`,
  noWarehouses: 'No warehouse can be chosen: none has been created yet, or every one has been deleted. Warehouses are added and restored on the Warehouses page.',
  warehousesLoadFailed: "The warehouses couldn't be loaded.",
  /** Key 50 (client; no request). Ship to's is a statement: with no shipping address, "choose one" would advise the impossible (H-1). */
  customerRequired: 'Choose a customer.',
  shipToRequired: 'An order needs a shipping address.',
  warehouseRequired: "Choose the warehouse it's shipped from.",
  /** Key 51 `submit` · `cancel` (a link to `/sales-orders`). */
  submit: 'Create sales order',
  cancel: 'Go back',
  /** Key 51 `after(number)`: spoken once on the new order's page, focus on its h1. */
  after: (number: string) => `${number} was created as a draft.`,
  /** Key 51 `interrupted`: the number is minted by the server, so it cannot be named; a new press is a new key. */
  interrupted: "We can't tell whether the sales order was created. Check the Draft list before you try again.",
  /**
   * Key 52b, by pointer (`/customer_id`, `/warehouse_id`): the customer's choice stays shown, focus on Change, and a new choice
   * or Change drops the sentence; the warehouse field re-reads its list once. Key 52 (`/ship_to_address_id`, the R12
   * replacement): the ship-to field re-reads the customer's addresses once.
   */
  customerGone: "The customer you chose has since been deleted, so a new order can't use it. Press Change to choose another.",
  warehouseGone: "The warehouse you chose has since been deleted, so a new order can't use it.",
  addressGone: "The address you chose is no longer one of this customer's shipping addresses, so a new order can't use it.",
} as const;

/**
 * `CUSTOMER_CHOICES`: key 47, the create page's customer choice (the `SUPPLIER_CHOICES` shape; the search and paging words are
 * the customers list's). No create in the dialog (an inline create would need the shared-name dialog, G-48).
 */
export const CUSTOMER_CHOICES = {
  open: 'Choose a customer',
  title: 'Choose a customer',
  chosen: (code: string, name: string) => salesCustomerRef(code, name),
  change: 'Change',
  changeName: 'Change customer',
  dismiss: 'Go back',
  heading: 'Customers',
  archivedNote: "Deleted customers aren't listed.",
  search: 'Search by name or code',
  placeholder: 'Start of a name or code',
  hint: "Capitals don't matter for names. For codes they do, and so do spaces.",
  code: 'Code',
  name: 'Name',
  currency: 'Currency',
  choose: 'Choose',
  chooseCustomer: (code: string) => `Choose ${code}`,
  shown: (n: number, q: string) => [n === 1 ? '1 customer shown.' : `${n} customers shown.`, q !== '' ? `Name or code starts with “${q}”.` : null].filter(Boolean).join(' '),
  /** `{first}`, `{last}`: the first and last rows' names (the `SUPPLIER_CHOICES` caller's rule). */
  pageShown: (n: number, first: string, last: string) => (n === 1 ? `1 customer shown, ${first}.` : `${n} customers shown, ${first} to ${last}.`),
  searched: (q: string) => `Name or code starts with “${q}”.`,
  pager: { previous: 'Previous', next: 'Next' },
  noMore: { heading: 'There are no more customers here.', body: 'The list changed after the page you were on was loaded.', action: 'Back to the first page' },
  noneYet: 'No customers yet. A sales order needs a customer, and customers are added on the Customers page.',
  allArchived: 'No customers to choose from. Every customer here has been deleted, and a deleted customer can be restored from the archived customers.',
  noMatch: (q: string) => `No customer's name or code starts with “${q}”.`,
  clearSearch: 'Clear search',
  loadFailed: "The customers couldn't be loaded.",
} as const;

// ---- S-5: Confirm order and Cancel order on the order page (sales-wip/s5/s5-ux-copy.md Revision 1 — FINAL F-3, keys 61, 61b,
// 61c, 62 and 62b, with its final-check fixes) ----

/** `CONFIRM_SALES_ORDER` (keys 61, 61b, 61c): Confirm order on a live draft's page, through its dialog. Heading on a refusal: NOT_CONFIRMED. */
export const CONFIRM_SALES_ORDER = {
  action: 'Confirm order',
  confirm: 'Confirm order',
  dismiss: 'Go back',
  title: (number: string) => `Confirm ${number}?`,
  summaryCustomer: (code: string, name: string) => `Customer: ${salesCustomerRef(code, name)}`,
  summaryShipTo: (line: string, city: string, postalCode: string, countryCode: string) => `Ship to: ${line}, ${city} ${postalCode}, ${countryCode}`,
  summaryWarehouse: (name: string) => `Warehouse: ${name}`,
  summaryTotal: (total: string) => `Total: ${total}`,
  body: "Once it's confirmed it can't be changed or deleted; until it's fully shipped it can still be cancelled. Its customer, address, warehouse, lines and prices can no longer be changed on it.",
  bodyStock: "It then waits to be picked and shipped. Confirming doesn't set any stock aside for it: another order shipped first can use the same stock, and if there isn't enough when this one is shipped, the shipment is refused.",
  bodyRecord: "You're recorded as the person who confirmed it. The app doesn't tell the customer: let them know yourself.",
  /** R-2: first in the Confirm dialog's description, for the Add row's 'entries' state; Confirm order stays pressable. */
  unaddedLine: "The new line you started isn't on this order yet. To include it, go back and press Add line first.",
  /** R-2 / RED M-1: the same place, for the Add row's 'interrupted' state, instead of unaddedLine. */
  unaddedLineInterrupted: "We can't tell whether your new line was added. To be sure it's on this order, go back and press Add line again first: it won't be added twice.",
  /** Confirm order's visible reasons, in this precedence: header, hidden lines, lines. */
  unsavedHeader: 'Save or undo your changes to Customer, Ship to or Warehouse before confirming.',
  unsavedLinesHidden: "Your changes to the lines aren't saved, and the lines couldn't be loaded. Press Retry under Lines, then save or undo your changes before confirming.",
  unsavedLines: 'Save or undo your changes to the lines before confirming.',
  /** UX TO CONFIRM (BK-66): the lines area shows a failed read. After the unsaved-change reasons, which win. */
  linesFailed: "This order's lines couldn't be loaded. Press Retry under Lines and check them before confirming.",
  /** UX TO CONFIRM (FE-R44): beside Confirm order, and spoken, once Go back has read an order refused as changed again. */
  readAgain: (withLines: boolean) => (withLines ? 'This order and its lines have been loaded again. Check them before you confirm it.' : 'This order has been loaded again. Check it before you confirm it.'),
  after: (number: string, warehouse: string) => `${number} is confirmed: its lines and prices are now fixed. It's waiting to be picked and shipped from ${warehouse}.`,
  /**
   * UX TO CONFIRM: a repeat press after a lost answer finds the order confirmed. The server doesn't say who confirmed it, so neither
   * do these. `status` is SALES_STATUS[...].spoken, once it is partly or fully shipped.
   */
  confirmedNow: (number: string) => `${number} is confirmed.`,
  confirmedMovedOn: (number: string, status: string) => `${number} is confirmed, and it's now ${status}.`,
  confirmedCancelled: (number: string) => `${number} was confirmed, and it's now cancelled.`,
  /** The next sentence, unless the earlier press named a version and the order is not as it was read: it confirmed nothing then. */
  byEither: 'Your earlier press may have done it, or someone else did.',
  /** After `confirmedCancelled`, where "done it" could be read as the cancelling. */
  confirmedByEither: 'Your earlier press may have confirmed it, or someone else did.',
  /** Never "someone else changed it": a line whose Add got no answer may be this person's own change. */
  changedSinceRead: 'It was changed after you read it and before it was confirmed, so check it.',
  /** Instead of the "earlier press" sentence when the lines were read before and can't be now: they may have been changed. */
  linesUnread: "Its lines couldn't be loaded again, so check them.",
  /** UX TO CONFIRM: the heading, instead of NOT_CONFIRMED, when an earlier press's answer was lost and this one's says nothing about it. */
  stillUnknown: (number: string) => `We can't tell whether ${number} was confirmed.`,
  /** Under `stillUnknown`, instead of REFUSED_WITHOUT_MESSAGE ("This change wasn't made"), for the same reason. */
  refusedUnknown: 'This press was refused. Reload the page to see where the order stands.',
  /** Under `stillUnknown`, instead of contention's served sentence ("Nothing was saved" would be read as being about both presses). */
  busyUnknown: 'This press changed nothing: some of the same records were being changed at the same moment. Try again.',
  /** Key 61c: after `after`, each whose condition holds: customer (or the combined note), ship-to, total, warehouse. */
  customerChanged: (code: string, name: string) => `It was confirmed for ${salesCustomerRef(code, name)}: its customer changed after this page last read it.`,
  shipToChanged: (line: string, city: string, postalCode: string, countryCode: string) => `It was confirmed to ship to ${line}, ${city} ${postalCode}, ${countryCode}: its address changed after this page last read it.`,
  totalChanged: (total: string) => `It was confirmed with a total of ${total}: its lines changed after this page last read them.`,
  warehouseChanged: (name: string) => `It was confirmed to ship from ${name}: its warehouse changed after this page last read it.`,
  /** L-5: replaces customerChanged + shipToChanged when both hold. */
  customerAndShipToChanged: (code: string, name: string, line: string, city: string, postalCode: string, countryCode: string) =>
    `It was confirmed for ${salesCustomerRef(code, name)}, to ship to ${line}, ${city} ${postalCode}, ${countryCode}: its customer changed after this page last read it.`,
  /** Key 61b: by rule code, never the served text. */
  noLines: (number: string) => `${number} has no lines, so it can't be confirmed. Add at least one line under Lines, then confirm it.`,
  noLinesPassive: (number: string) => `${number} has no lines, so it can't be confirmed until a line is added.`,
  customerDeleted: (number: string) => `${number} can't be confirmed, because its customer has been deleted. It can be confirmed once another customer is chosen for it or the customer is restored, or it can be deleted.`,
  /** M-2: only when no earlier press of Confirm order lost its answer (the page holds that); otherwise the dialog closes as on a 200. */
  alreadyConfirmed: (number: string) => `${number} had already been confirmed, so this press changed nothing.`,
  cancelledMeanwhile: (number: string) => `${number} was cancelled meanwhile, so it can't be confirmed.`,
  deletedMeanwhile: (number: string) => `${number} has been deleted, so it can't be confirmed.`,
  /** Under COULD_NOT_REACH / WENT_WRONG; the dialog stays open. */
  interrupted: (number: string) => `We can't tell whether ${number} was confirmed. Press Confirm order to try again.`,
} as const;

/** `CANCEL_SALES_ORDER` (keys 62, 62b): Cancel order on a confirmed or partly shipped order's page, through its reason dialog. Heading on a refusal: NOT_CANCELLED. Never a bare "Cancel". */
export const CANCEL_SALES_ORDER = {
  action: 'Cancel order',
  confirm: 'Cancel order',
  dismiss: 'Keep order',
  close: 'Close',
  title: (number: string) => `Cancel ${number}?`,
  bodyConfirmed: "Nothing more will be shipped on it, and it can't be reopened. The app doesn't tell the customer: let them know yourself.",
  bodyPartly: "What has already been shipped stays shipped, and its shipments stay as they are. Nothing more will be shipped on it, and it can't be reopened. The app doesn't tell the customer: let them know yourself.",
  reason: 'Reason (optional)',
  reasonHint: "Shown in this order's History with your name, to people who can open the order. It can't be changed or deleted, so leave out people's names.",
  after: (number: string) => `${number} was cancelled. Nothing more will be shipped on it.`,
  afterPartly: (number: string) => `${number} was cancelled. What was already shipped stays shipped, and nothing more will be.`,
  /** M-2: only when no earlier press of Cancel order lost its answer; otherwise the dialog closes as on a 200. */
  alreadyCancelled: (number: string) => `${number} had already been cancelled elsewhere, so this press changed nothing.`,
  shippedInFull: (number: string) => `${number} was shipped in full meanwhile, so there's nothing left to cancel.`,
  /** Under COULD_NOT_REACH / WENT_WRONG; the dialog stays open and the typed reason stays in its box. */
  interrupted: (number: string) => `We can't tell whether ${number} was cancelled. Press Cancel order to try again.`,
} as const;

/** `RESTORE_SALES_ORDER` (keys 64–67; S-6a): Restore order in a deleted draft's banner, no dialog (RestoreActions). Heading on a refusal: NOT_RESTORED. */
export const RESTORE_SALES_ORDER = {
  action: 'Restore order',
  /**
   * deletedLines: the count in the Deleted lines reading the committed re-read shows this viewer (a RestoreSalesOrderLine holder,
   * live draft, reading ok); null when there is no such reading. Also the repeat-press success path (flag set, 409 is_not_archived, re-read live).
   */
  after: (number: string, deletedLines: number | null) =>
    deletedLines === null
      ? `${number} was restored as a draft, with the lines it had when it was deleted. Lines deleted on their own before then stay deleted.`
      : deletedLines > 0
        ? `${number} was restored as a draft, with the lines it had when it was deleted. Lines deleted on their own before then stay deleted: they can be restored from Deleted lines.`
        : `${number} was restored as a draft, with the lines it had when it was deleted.`,
  /** 409 is_not_archived, re-read live, no earlier lost answer to Restore on this page. */
  alreadyRestored: (number: string) => `${number} was already restored.`,
  interrupted: (number: string) => `We can't tell whether ${number} was restored. Press Restore order to try again.`,
  /** Keys 65–67: by rule code, built by the page from the committed order (reconcile row 11). No promise (RED L-4). */
  warehouseDeleted: (number: string, warehouse: string) => `${number} can't be restored while its warehouse, ${warehouse}, is deleted: ${warehouse} has to be restored first.`,
  customerDeleted: (number: string, code: string, name: string) => `${number} can't be restored while its customer, ${salesCustomerRef(code, name)}, is deleted: that customer has to be restored first.`,
  clashes: (number: string) => `${number} can't be restored, because an order or line created since it was deleted clashes with it. Nothing was changed.`,
} as const;

/** `DELETE_SALES_ORDER` (keys 63, 63b; S-6b): Delete order on a live draft's page, through DeleteDialog. Every refusal is final. Heading on a refusal: NOT_DELETED. */
export const DELETE_SALES_ORDER = {
  action: 'Delete order',
  confirm: 'Delete order',
  dismiss: 'Go back',
  close: 'Close',
  title: (number: string) => `Delete ${number}?`,
  bodyLines: "It moves to the archived sales orders with its lines. Until it's restored from there, it can't be changed or confirmed.",
  bodyEmpty: "It moves to the archived sales orders. Until it's restored from there, it can't be changed or confirmed.",
  bodyUnknown: "It moves to the archived sales orders with any lines it has. Until it's restored from there, it can't be changed or confirmed.",
  unsavedLost: "Your unsaved changes to this draft will be lost. If it's restored, it comes back as it was last saved.",
  addInterruptedLost: "We can't tell whether your new line was added. If it wasn't, what you typed will be lost.",
  after: (number: string) => `${number} was deleted. It's now in the archived sales orders.`,
  afterRestored: (number: string) => `${number} was deleted, and has since been restored.`,
  interrupted: (number: string) => `We can't tell whether ${number} was deleted. Press Delete order to try again.`,
  /** Key 63b. alreadyDeleted only with no earlier lost answer to Delete on this page. */
  alreadyDeleted: (number: string) => `${number} had already been deleted somewhere else, so there was nothing to delete. It's in the archived sales orders.`,
  restoredMeanwhile: (number: string) => `${number} was deleted and restored somewhere else just now, so it's still a draft. To delete it, close this and press Delete order again.`,
  /** status = SALES_STATUS[...].spoken; an unknown status as served -> noLongerDraft. */
  noLongerDraftCancellable: (number: string, status: string) => `${number} is no longer a draft: it's ${status}, so it can't be deleted. It can still be cancelled.`,
  noLongerDraftPartly: (number: string) => `${number} is no longer a draft: it's partly shipped, so it can't be deleted. What hasn't been shipped yet can still be cancelled.`,
  noLongerDraft: (number: string, status: string) => `${number} is no longer a draft: it's ${status}, so it can't be deleted.`,
  cancelledMeanwhile: (number: string) => `${number} was cancelled meanwhile, so it can't be deleted.`,
} as const;

// ---- Shipments F-1a: the shipments register and the shipment page (f1-ux-copy.md Revision 1 — FINAL, R1-3) ----

/** Key 68: the shipments register (`/fulfilments`), the goods-receipt register's twin. */
export const SHIPMENTS_LIST = {
  heading: 'Shipments',
  resourcePlural: 'shipments',
  shipment: 'Shipment',
  customer: 'Customer',
  salesOrder: 'Sales order',
  warehouse: 'Warehouse',
  shipped: 'Shipped',
  shippedBy: 'Shipped by',
  /** The shipment's row count: one per order line and location (L-9). */
  lines: 'Lines',
  caption: 'Highest shipment number first',
  searchFor: 'Search by shipment number',
  searchPlaceholder: 'Shipment number, e.g. FUL-000123',
  searched: (q: string) => `Shipment number starts with “${q}”.`,
  shown: (n: number, q: string) => {
    const head = n === 1 ? '1 shipment shown.' : `${n} shipments shown.`;
    return q !== '' ? `${head} Shipment number starts with “${q}”.` : head;
  },
  noMatch: (q: string) => `No shipment number starts with “${q}”.`,
  searchBody: (q: string) => (q.startsWith('FUL-') ? null : 'Shipment numbers start with FUL-.'),
  clearSearch: 'Clear search',
  noneYet: 'No shipments recorded yet. A shipment appears here when an order is shipped from its pick list.',
  noneYetQueue: 'Go to orders to pick',
  noneYetOrders: 'Go to sales orders',
  loadFailed: "The list of shipments couldn't be loaded.",
} as const;

/** Key 69: the register's pager. Ordered by a number, so Previous · Next (A-4). */
export const SHIPMENTS_PAGING = {
  pager: { previous: 'Previous', next: 'Next' },
  liveRange: (n: number, first: string, last: string) => (n === 1 ? `1 shipment shown, ${first}.` : `${n} shipments shown, ${first} to ${last}.`),
  noMore: { heading: 'There are no more shipments here.', body: 'The page you asked for came back empty.', action: 'Back to the first page' },
} as const;

/** Key 70: the shipment page (`/fulfilments/[id]`), read-only. */
export const SHIPMENT_PAGE = {
  title: (number: string) => number,
  customer: 'Customer',
  salesOrder: 'Sales order',
  warehouse: 'Warehouse',
  shipped: 'Shipped',
  shippedBy: 'Shipped by',
  readOnlyNote: "A shipment can't be changed or deleted.",
  linesHeading: 'Lines',
  orderLine: 'Order line',
  item: 'Item',
  quantity: 'Quantity',
  pickedFrom: 'Picked from',
  itemCell: (sku: string, name: string) => `${sku} — ${name}`,
  /** FINAL in F-1a (RED M-1; FE-LEAD D-5′, reconcile X-1′ 2026-12-07): only a viewer who passes FULFIL_GATES but not ORDER_GATES; leaves {kind: 'shipment', id}. */
  pickListLink: (orderNumber: string) => `Pick list for ${orderNumber}`,
} as const;

// ---- Shipments F-1b: the order page's Shipments section (f1-ux-copy.md Revision 1 — FINAL, R1-1, R1-3) ----

/**
 * Key 71: the sales order page's Shipments section (ListFulfilments?sales_order_id=; newest shipped first: Newer · Older).
 * `shown`: reuse SHIPMENTS_LIST.shown(n, '') (RED L-10). The 403 sentence: SALES_FORBIDDEN around the fulfilment.view label
 * (RED M-2). Its four column headers reuse key 68's members.
 */
export const SHIPMENTS_FOR_ORDER = {
  heading: (number: string) => `Shipments for ${number}`,
  caption: 'Most recently shipped first',
  empty: 'Nothing has been shipped on this order yet.',
  emptyCancelled: 'Nothing was shipped on this order.',
  loadFailed: "This order's shipments couldn't be loaded.",
  pager: { previous: 'Newer', next: 'Older' },
  liveRange: (n: number, first: string, last: string) => (n === 1 ? `1 shipment shown, ${first}.` : `${n} shipments shown, newest shipped ${first}, oldest ${last}.`),
  noMore: { heading: 'There are no more shipments for this order here.', body: 'The page you asked for came back empty.', action: 'Back to the first page' },
} as const;

// ---- Invoices F-2a: the invoices register and the invoice page (f2-ux-copy.md Revision 1, RF-1…RF-7, UX-1…UX-4) ----

/** Key 77: an invoice's status label · spoken, keyed by `invoiceStatusKey()` (D-13). `unknown` renders the served string. */
export const INVOICE_STATUS: Readonly<Record<'unpaid' | 'overdue' | 'paid' | 'void' | 'credited', { label: string; spoken: string }>> = {
  unpaid: { label: 'Not due yet', spoken: 'not due yet' },
  overdue: { label: 'Overdue', spoken: 'overdue' },
  paid: { label: 'Paid', spoken: 'paid' },
  void: { label: 'Void', spoken: 'void' },
  credited: { label: 'Credited in full', spoken: 'credited in full' },
};
/** A status key's label; `unknown` is the served status, as text (D-13: fail visible, never a guess). */
export const invoiceStatusLabel = (key: string, served: string) => (key !== 'unknown' && Object.hasOwn(INVOICE_STATUS, key) ? INVOICE_STATUS[key as keyof typeof INVOICE_STATUS].label : served);

/** Key 78 `shown`'s `{word}`, keyed by the served `?status=` segment. */
const INVOICE_SEGMENT_WORDS: Readonly<Record<string, string>> = { unpaid: 'unpaid', paid: 'paid', credited: 'credited in full', void: 'void' };

const invoiceWord = (segment: string) => (Object.hasOwn(INVOICE_SEGMENT_WORDS, segment) ? INVOICE_SEGMENT_WORDS[segment]! : segment);
/** "2 unpaid invoices", "2 invoices credited in full": "credited in full" can't stand before the noun, as the other words can. */
const invoicesCounted = (n: number, segment: string) => {
  const noun = n === 1 ? 'invoice' : 'invoices';
  return segment === 'credited' ? `${n} ${noun} ${invoiceWord(segment)}` : `${n} ${invoiceWord(segment)} ${noun}`;
};

/** Key 78: `/invoices`. Money through renderMoney(amount, currency_code); dates DT-1 in cells. */
export const INVOICES_LIST = {
  heading: 'Invoices',
  resourcePlural: 'invoices',
  segmentsName: 'Status',
  segmentLabels: { unpaid: 'Unpaid', paid: 'Paid', credited: 'Credited', void: 'Void' } as Readonly<Record<string, string>>,
  captionDue: 'Earliest due first',
  captionNumber: 'Lowest invoice number first',
  invoice: 'Invoice',
  customer: 'Customer',
  status: 'Status',
  issued: 'Issued',
  due: 'Due',
  paid: 'Paid',
  total: 'Total',
  credited: 'Credited',
  amountDue: 'Amount due',
  rowLinkName: (number: string, code: string, name: string) => `${number}, ${code} — ${name}`,
  searchFor: 'Search by invoice number',
  searchPlaceholder: 'Invoice number, e.g. INV-000123',
  searched: (q: string) => (q !== '' ? ` Invoice number starts with “${q}”.` : ''),
  /** `segment` is one of unpaid · paid · credited · void (R1-1: its word is unpaid · paid · credited in full · void); never called with 0. */
  shown: (n: number, q: string, segment: string) =>
    `${invoicesCounted(n, segment)} shown.${q !== '' ? ` Invoice number starts with “${q}”.` : ''}`,
  /** Names the status: the search looks inside one status only, so the number may be another status's. */
  noMatch: (q: string, segment: string) => `No invoice that is ${invoiceWord(segment)} has a number starting with “${q}”.`,
  searchBody: 'Invoice numbers start with INV-.',
  clearSearch: 'Clear search',
  noneYet: "No invoices issued yet. An invoice appears here when one is issued from a shipment's page.",
  noneYetShipments: 'Go to shipments',
  noneYetPassive: "Invoices are issued from a shipment's page.",
  emptyUnpaid: 'Nothing is waiting to be paid.',
  emptyPaid: 'No invoices are marked paid.',
  emptyCredited: 'No invoices have been credited in full.',
  emptyVoid: 'No invoices have been voided.',
  loadFailed: "The list of invoices couldn't be loaded.",
} as const;

/**
 * `/invoices?customer_id=…`: the register for one customer. The server sorts a customer's invoices by the day they were issued, in
 * every status, so one order line serves all four.
 */
export const CUSTOMER_INVOICES = {
  heading: (c: FilteredCustomer) => `Invoices for ${oneCustomer(c)}`,
  showAll: 'Show all invoices',
  caption: 'Issued longest ago first',
  shown: (n: number, q: string, segment: string, c: FilteredCustomer) =>
    `${invoicesCounted(n, segment)} for ${thisCustomer(c)} shown.${q !== '' ? ` Invoice number starts with “${q}”.` : ''}`,
  empty: (segment: string, c: FilteredCustomer) => (segment === 'credited' ? `No invoices for ${thisCustomer(c)} have been credited in full.` : stopped(`No ${invoiceWord(segment)} invoices for ${thisCustomer(c)}`)),
  noMatch: (q: string, segment: string, c: FilteredCustomer) =>
    segment === 'credited' ? `No invoice for ${thisCustomer(c)} that is credited in full has a number starting with “${q}”.` : `No ${invoiceWord(segment)} invoice for ${thisCustomer(c)} has a number starting with “${q}”.`,
  range: (n: number, first: string, last: string, c: FilteredCustomer) => (n === 1 ? `1 invoice for ${thisCustomer(c)} shown, ${first}.` : `${n} invoices for ${thisCustomer(c)} shown, ${first} to ${last}.`),
} as const;

/** Key 79: the register's pager. Ordered by a date or a number, so Previous · Next. */
export const INVOICES_PAGING = {
  previous: 'Previous',
  next: 'Next',
  liveRange: (n: number, first: string, last: string) => (n === 1 ? `1 invoice shown, ${first}.` : `${n} invoices shown, ${first} to ${last}.`),
  noMoreHeading: 'There are no more invoices here.',
  noMoreBody: 'The page you asked for came back empty.',
  noMoreAction: 'Back to the first page',
} as const;

/** Key 80: `/invoices/[id]`, read-only (IA L-5a). `{due}` is DT-3's date and time. */
export const INVOICE_PAGE = {
  title: (number: string) => number,
  customer: 'Customer',
  shipment: 'Shipment',
  issued: 'Issued',
  due: 'Due',
  total: 'Total',
  credited: 'Credited',
  amountDue: 'Amount due',
  paid: 'Paid',
  recordedBy: 'Recorded by',
  readOnlyNote: "An invoice can't be changed or deleted.",
  noteUnpaid: (due: string) => `Not paid yet. It's due ${due}.`,
  noteOverdue: (due: string) => `Not paid, and overdue: it was due ${due}.`,
  notePartlyCredited: (credited: string) => `${credited} of it has been credited, so less is now due.`,
  noteCredited: "It's been credited in full, so nothing is owed on it. It can't be marked paid or voided.",
  /** Credit family F-3c (key 99; UX I-2): follows `notePartlyCredited` only when the Credit notes section shows at least one row. */
  notePartlyCreditedSee: 'Its credit notes are listed below.',
  /** Credit family F-3c (key 104; UX I-2): follows `noteCredited` only when the Credit notes section shows at least one row. */
  noteCreditedSee: 'Its credit notes are listed below.',
  notePaid: (date: string, name: string) => `Marked paid on ${date} by ${name}.`,
  /** Only for a `VoidInvoice` holder (R1-1), after `notePaid` (F-2d; F-2a held it back, its D-1). */
  notePaidNoVoid: "A paid invoice can't be voided. If its payment is reversed, only an owner can void it.",
  noteVoid: "This invoice was voided. It no longer bills anything, and its number isn't used again.",
  linesHeading: 'Lines',
  orderLine: 'Order line',
  item: 'Item',
  quantity: 'Quantity',
  unitPrice: (currency: string) => `Unit price (${currency})`,
  amount: 'Amount',
  creditedQuantity: 'Credited',
  creditedAmount: 'Credited amount',
  itemCell: (sku: string, name: string) => `${sku} — ${name}`,
  linesLoadFailed: "This invoice's lines couldn't be loaded.",
  /** FE-R30 (UX 2026-12-22): under the lines table, when the read that follows a new credited total failed. `linesLoadFailed` is for no table. */
  creditedLoadFailed: "The credited figures for these lines couldn't be loaded.",
  /** Invoices F-2c: the page's region error, with Retry, after a re-read following Record or Reverse payment failed (the key-45 shape). */
  rereadFailed: "We couldn't load this invoice again, so what's shown may be out of date.",
  /** Invoices F-2c: a status refusal whose re-read failed, or a 404 (reused wording of SALES_ORDER_PAGE.changedSinceLoaded). */
  changedSinceLoaded: (number: string) => `${number} changed since this page was loaded, so this wasn't done. Reload the page to see where it stands.`,
} as const;

// ---- Invoices F-2b: the shipment page's Invoices section and Issue invoice (f2-ux-copy.md Revision 1 R1-1, RF-1…RF-4, UX-1) ----

/**
 * Key 81: the shipment page's Invoices section (`ListInvoices?fulfilment_id=`; newest first, as served: Newer · Older). Its
 * three column headers reuse key 78's members (Invoice · Status · Issued; no Total: R15-3). The 403 sentence: SALES_FORBIDDEN
 * around the `ListInvoices` permission label. `liveOne` / `allVoid` are information only, never a verdict on Issue invoice.
 * `shown` is FE-LEAD's (the list's settled announcement; key 81 names none; F-2b deviation D-1, UX TO CONFIRM).
 */
export const INVOICES_FOR_SHIPMENT = {
  heading: (number: string) => `Invoices for ${number}`,
  caption: 'Newest invoice first',
  empty: "This shipment hasn't been invoiced yet.",
  liveOne: (number: string) => `${number} is this shipment's invoice.`,
  allVoid: 'Every invoice for this shipment was voided, so it can be invoiced again.',
  loadFailed: "This shipment's invoices couldn't be loaded.",
  pager: { previous: 'Newer', next: 'Older' },
  liveRange: (n: number, first: string, last: string) => (n === 1 ? `1 invoice shown, ${first}.` : `${n} invoices shown, newest ${first}, oldest ${last}.`),
  shown: (n: number) => (n === 1 ? '1 invoice shown.' : `${n} invoices shown.`),
  noMore: { heading: 'There are no more invoices for this shipment here.' },
} as const;

/**
 * Key 82: Issue invoice (the shipment page's header button; its confirm dialog; refusals under NOT_ISSUED). Nothing is typed
 * and no amount is shown before issuing. `after` is left for the invoice page (number only, RF-3); `afterNoLink` is said on
 * the shipment page to an issuer who can't open invoices, with the number from the 201 only, never a link (UX-1; SEC
 * CONFIRM-SHOW (a)–(d)). `issuedMeanwhile` closes the dialog after a lost answer when the re-read lists a live invoice
 * (RF-4); `notIssued` (RF-2) and `unknown` stay in the dialog under COULD_NOT_REACH / WENT_WRONG. The four rule sentences
 * replace the served text (never shown); the two numbering refusals and contention render as served.
 */
export const ISSUE_INVOICE = {
  action: 'Issue invoice',
  confirm: 'Issue invoice',
  cancel: 'Go back',
  close: 'Close',
  title: (shipment: string) => `Issue an invoice for ${shipment}?`,
  bodyAmount: "It bills what this shipment shipped, at each order line's price, less anything returned before now that was set against the bill. The amount is worked out when it's issued.",
  bodyDue: "Its due date comes from the customer's payment terms.",
  bodyFinal: "Once issued, it can't be changed or deleted. Only someone allowed to void invoices can withdraw it.",
  bodyRecord: "The app doesn't tell the customer: let them know yourself.",
  after: (invoice: string) => `${invoice} was issued.`,
  afterNoLink: (shipment: string, invoice: string) => `${invoice} was issued for ${shipment}.`,
  alreadyInvoiced: (shipment: string, invoice: string) => `${shipment} already has an invoice that hasn't been voided: ${invoice}. A second one can't be issued.`,
  alreadyInvoicedNoNumber: (shipment: string) => `${shipment} already has an invoice that hasn't been voided, so a second one can't be issued.`,
  termsUnusable: (shipment: string) => `${shipment} can't be invoiced, because its customer's payment terms aren't between 0 and 365 days. It can be invoiced once the customer's terms are corrected.`,
  nothingToBill: (shipment: string) => `Everything on ${shipment} came back before it was invoiced, so there's nothing to bill.`,
  negativeTotal: (shipment: string) => `${shipment}'s prices add up to less than zero, so it can't be invoiced. Your workspace administrator will need to look into it.`,
  totalTooLarge: (shipment: string) => `${shipment}'s total is too large for an invoice to hold (at most 15 digits before the decimal point), so it can't be invoiced.`,
  issuedMeanwhile: (shipment: string, invoice: string) => `An invoice now exists for ${shipment}: ${invoice}.`,
  notIssued: (shipment: string) => `No invoice shows for ${shipment} yet. Press Issue invoice to try again: a second invoice is refused, never made.`,
  unknown: (shipment: string) => `We can't tell whether an invoice was issued for ${shipment}. Pressing Issue invoice again is safe: a second invoice is refused, never made.`,
} as const;

// ---- Invoices F-2c: Record payment and Reverse payment on the invoice page (f2-ux-copy.md keys 83, 84, 86 with Revision 1
// R1-1, RF-5 and UX-2) ----

/**
 * Key 83: Record payment (on `/invoices/[id]`, for a PayInvoice holder, on a Not due yet / Overdue invoice not credited in
 * full; refusals under NOT_RECORDED). A confirm dialog: nothing is typed, the body is `{}` and the payment is recorded at the
 * server's time for the full amount due (D-12; PO). `summaryAmount` takes the served `amount_due` already rendered by the
 * page (`renderMoney`). The rule sentences replace the served text, which is never shown (R-14; `uncreditedReturn`'s served
 * detail carries return ids). Revision 1: `bodyRecord` and `uncreditedReturn` reworded; the date-field members deleted; `cancel`
 * was `dismiss`.
 */
export const RECORD_PAYMENT = {
  action: 'Record payment',
  confirm: 'Record payment',
  cancel: 'Go back',
  close: 'Close',
  title: (number: string) => `Record payment for ${number}?`,
  summaryCustomer: (code: string, name: string) => `Customer: ${code} — ${name}`,
  summaryAmount: (amount: string) => `Amount due: ${amount}`,
  body: "This records that the amount due was paid in full. A part payment can't be recorded.",
  bodyWhen: "It's recorded as paid now.",
  bodyRecord: "Your name is kept with this payment. If it's wrong, someone else who records payments can reverse it. An owner can also reverse a payment they recorded themselves.",
  after: (number: string) => `Payment recorded for ${number}: it's now paid.`,
  afterUnpaidList: "It's no longer in the Unpaid list.",
  // FE-R46. `reversedSince`: on the page, in the window and spoken; it doesn't say who: the History does. `ownReversed`:
  // spoken when the payment this person just recorded is read back already reversed, instead of `after` or `afterAnyway` (so the
  // returns left uncredited aren't named: the payment is gone), `afterUnpaidList` and `reversedSince`.
  reversedSince: (number: string) => `A payment on ${number} was recorded and then reversed since this page was loaded. Check why before you record another one.`,
  // The API says so, and the page didn't see it happen: loaded after it, or read paid in between. Shown where `reversedSince` would
  // be, never with it, and never spoken by the page (UX to confirm).
  reversedBefore: (number: string) => `A payment on ${number} was recorded and then reversed. Check why before you record another one.`,
  ownReversed: (number: string) => `The payment you recorded for ${number} has since been reversed. Check why before you record another one.`,
  // The same when no other payment can be recorded: voided, or credited in full (UX to confirm).
  ownReversedOnly: (number: string) => `The payment you recorded for ${number} has since been reversed.`,
  // After `reversedSince`, `reversedBefore` or `ownReversed` when the page has a History (UX to confirm). It shows who, never why. The window's button
  // is Go back or, once its answer is final, Close: "close this window" fits both.
  seeWhoReversed: 'To see who to ask, go to History at the end of this page.',
  seeWhoReversedFromWindow: 'To see who to ask, close this window, then go to History at the end of the page.',
  // FE-R32 (fe-r32-amount-due-ux.md). `checking` is spoken while the invoice is read again before the dialog opens; `amountChanged`
  // goes directly under `summaryAmount`; `creditedSince` is shown and spoken after a payment; `nothingToRecord` when no dialog opens.
  checking: 'Checking the amount due…',
  amountChanged: 'A credit was issued since this page was loaded. This is the amount due now.',
  creditedSince: (number: string) => `A credit was issued on ${number} after you were shown the amount due, so less was due than that. If the customer paid the amount you were shown, they paid too much. See Credited above.`,
  nothingToRecord: (number: string) => `${number} has already been marked paid, so there's no payment to record.`,
  alreadyPaid: (number: string) => `${number} had already been marked paid elsewhere, so this press changed nothing.`,
  voidedMeanwhile: (number: string) => `${number} was voided meanwhile, so no payment can be recorded on it.`,
  creditedInFull: (number: string) => `${number} has been credited in full, so nothing is owed on it and no payment can be recorded.`,
  uncreditedReturn: (number: string, shipment: string) => `${shipment} has a return that hasn't been credited yet, so a payment on ${number} can't be recorded here. It can be recorded once that return is settled.`,
  interrupted: (number: string) => `We can't tell whether the payment for ${number} was recorded. Press Record payment to try again: it won't be recorded twice.`,
  cantTell: (number: string) => `We can't tell whether the payment for ${number} was recorded.`,
  // FE-R46: after a press whose answer was lost, the invoice is paid and someone else recorded it. On the page, spoken, and in the window. UX TO CONFIRM.
  paidByOther: (number: string, when: string, name: string) => `${number} is paid, but not by your press: ${name} recorded the payment on ${when}.`,
  // Credit family F-3e (f3-ux-copy.md key 103 Revision 1, D-14's single required box; RECONCILE R-16): the block the dialog
  // shows when the shipment has returns still to credit. `rets` arrives already joined ("a, b and c"); no member names a role.
  waitingHeading: 'Returns not yet credited',
  returnsWaiting: (n: number, invoice: string) => (n === 1 ? `1 return against ${invoice} hasn't been credited yet.` : `${n} returns against ${invoice} haven't been credited yet.`),
  returnsWaitingRoute: "Usually each is credited first; then the payment is recorded for what's still due.",
  returnsWaitingRoutePassive: "Usually someone allowed to issue credit notes credits each one first; then the payment is recorded for what's still due.",
  creditFirst: (ret: string) => `Credit ${ret} first`,
  /** Instead of `creditFirst` while a decision is owed: crediting that return would be refused. */
  decideFirst: (ret: string) => `Record a decision on ${ret} first`,
  waitingAnywayIntro: 'Record the payment now only if the customer has paid the full amount anyway, for example because they were sent a replacement for the goods that came back:',
  payPastLabel: (rets: string) => `Record the payment without crediting ${rets}`,
  waitingConsequence: (invoice: string) => `After this, these returns can be credited only if this payment is reversed, and you can't reverse it yourself unless you're an owner. After that reversal only an owner can void ${invoice}.`,
  tickRequired: 'Tick the box to record the payment without crediting these returns, or go back and credit them first.',
  confirmAnyway: 'Record payment anyway',
  tooMany: 'There are too many returns waiting to record the payment past them here. Credit them first, or ask your workspace administrator.',
  returnsLoadFailed: "The returns waiting on this shipment couldn't be loaded, so the payment can't be recorded past them here.",
  returnsChanged: "Another return was recorded meanwhile. It's now in the list; tick the box again if you still want to record the payment.",
  waitingError: (ret: string) => `${ret} records a shipment that didn't happen, so it must be credited before the payment is recorded.`,
  waitingDecision: (ret: string) => `A decision is still owed on ${ret}. If its goods later turn out to be different from units already credited, crediting it will need this payment reversed.`,
  afterAnyway: (number: string, rets: string, n: number) => `Payment recorded for ${number}: it's now paid. ${rets} ${n === 1 ? 'stays' : 'stay'} uncredited.`,
} as const;

/**
 * Key 84: Reverse payment (on a Paid invoice, for a ReverseInvoicePayment holder, enabled for every holder: the recorder rule
 * is the server's and answers after the click as `notTheRecorder`; before it, `ownPayment` states the rule in words true for
 * every reader, owners included; refusals under NOT_REVERSED). A short form carrying a
 * required Reason, sent exactly as typed; empty or spaces only is `reasonRequired` before any request, and a served 422 on
 * `/reason` shows the same sentence. Revision 1: `ownRecordReason` deleted; `bodyFinal`, `interrupted` reworded; `bodyRecord`
 * and `voidedMeanwhile` new; `cancel` was `dismiss`.
 */
export const REVERSE_PAYMENT = {
  action: 'Reverse payment',
  confirm: 'Reverse payment',
  cancel: 'Keep payment',
  close: 'Close',
  title: (number: string) => `Reverse the payment on ${number}?`,
  body: (number: string) => `Use this when a payment was recorded by mistake. ${number} goes back to unpaid, and to the Unpaid list.`,
  bodyFinal: 'If the payment did arrive after all, record it again. This reversal stays on record.',
  bodyVoid: (number: string) => `After this, only an owner can void ${number}.`,
  ownPayment: "If you recorded this payment, someone else has to reverse it, unless you're an owner.",
  bodyRecord: "The app doesn't tell the customer: let them know yourself.",
  reason: 'Reason',
  reasonHint: 'Kept with the record of the reversal.',
  reasonRequired: 'Enter a reason for reversing the payment.',
  after: (number: string) => `The payment on ${number} was reversed: it's unpaid again.`,
  afterVoid: 'Only an owner can now void it.',
  alreadyReversed: (number: string) => `The payment on ${number} had already been reversed elsewhere, so this press changed nothing.`,
  notTheRecorder: 'You recorded this payment, so someone else needs to reverse it.',
  voidedMeanwhile: (number: string) => `${number} has been voided, so there's no payment to reverse.`,
  interrupted: (number: string) => `We can't tell whether the payment on ${number} was reversed. Press Reverse payment to try again: it won't be reversed twice.`,
  cantTell: (number: string) => `We can't tell whether the payment on ${number} was reversed.`,
  // FE-R42: the payment the person meant to reverse is gone and another stands in its place. The second only in the window. UX TO CONFIRM.
  paidAgain: (number: string, when: string, name: string) => `The payment on ${number} that you meant to reverse has already been reversed. Another payment was recorded on ${when} by ${name}.`,
  paidAgainNotSent: "This press didn't reverse that one. If it should be reversed too, close this window and press Reverse payment again.",
} as const;

// ---- Invoices F-2d: Void invoice on the invoice page (f2-ux-copy.md key 85 as changed by Revision 1 R1-1; §4.1, UX-2) ----

/**
 * Key 85: Void invoice (the invoice page's action, on an unpaid or overdue invoice not credited in full; its reason dialog;
 * refusals under NOT_VOIDED). `creditedReason` is deleted (R1-1: nothing on the page decides a server-owned refusal; a partly
 * credited invoice is refused after the click with `credited`). The dismiss is Keep invoice, never a bare "Cancel"; a final
 * refusal leaves Close. `after` goes to the page's status region with focus on the h1 (X-19); its durable twin is the Void
 * badge and `noteVoid`. `credited` and `onlyOwner` replace the served sentences (never shown).
 */
export const VOID_INVOICE = {
  action: 'Void invoice',
  confirm: 'Void invoice',
  cancel: 'Keep invoice',
  close: 'Close',
  title: (number: string) => `Void ${number}?`,
  body: (number: string, code: string, name: string, shipment: string) =>
    `${number} will no longer bill ${code} — ${name}, and nothing will be owed on it. ${shipment} can then be invoiced again, under a new number.`,
  bodyFinal: (number: string) => `Voiding can't be undone, and ${number}'s number isn't used again.`,
  bodyRecord: "The app doesn't tell the customer: let them know yourself.",
  reason: 'Reason',
  reasonHint: 'Kept with the record of the void.',
  reasonRequired: 'Enter a reason for voiding the invoice.',
  after: (number: string, shipment: string) => `${number} was voided. Nothing is owed on it, and ${shipment} can be invoiced again.`,
  /** Only when no earlier Void press on this page lost its answer; otherwise the dialog closes as on a 200 (§4.1). */
  alreadyVoided: (number: string) => `${number} had already been voided elsewhere, so this press changed nothing.`,
  paidMeanwhile: (number: string) => `${number} was marked paid meanwhile, so it can't be voided.`,
  credited: (number: string) => `Credit notes have been issued against ${number}, so it can no longer be voided. It can be corrected only with a further credit note.`,
  onlyOwner: (number: string) => `A payment on ${number} was reversed, so only an owner can void it.`,
  /** Under COULD_NOT_REACH / WENT_WRONG; the dialog stays open and the typed reason stays in its box. */
  interrupted: (number: string) => `We can't tell whether ${number} was voided. Press Void invoice to try again: it won't be voided twice.`,
  cantTell: (number: string) => `We can't tell whether ${number} was voided.`,
} as const;

// ---- Credit family F-3c: the credit-note register, the credit-note page, and the credit-note sections on the return and
// invoice pages (fulfilments-wip/f3-ux-copy.md keys 90, 93 R1 `creditNotes*`, 97 R1, 98, 99 R1, 106). Amounts are never in a
// string here: the two sentences that carry money (`CREDIT_NOTE_PAGE.noteEffect` and nothing on a return) take an already
// rendered amount (`renderMoney`, R17-2). "Credit", never "refund" (key rule §2).

/** Key 90: a credit note's reason, keyed by the served `reason`. */
export const CREDIT_NOTE_REASON: Readonly<Record<'goods_returned' | 'damaged_goods_kept' | 'short_shipped', { label: string }>> = {
  goods_returned: { label: 'Goods returned' },
  damaged_goods_kept: { label: 'Received damaged, kept' },
  short_shipped: { label: 'Not received' },
};
/** A credit reason's label; any other served string is shown as served (D-16: fail visible, never a guess). */
export const creditReasonLabel = (served: string) => (Object.hasOwn(CREDIT_NOTE_REASON, served) ? CREDIT_NOTE_REASON[served as keyof typeof CREDIT_NOTE_REASON].label : served);

/** Key 97 (+ R1-1): `/credit-notes`. Dates DT-1 in cells; Total through `renderMoney`. */
export const CREDIT_NOTES_LIST = {
  heading: 'Credit notes',
  resourcePlural: 'credit notes',
  caption: 'Newest credit note first',
  creditNote: 'Credit note',
  customer: 'Customer',
  invoice: 'Invoice',
  returnCol: 'Return',
  reason: 'Reason',
  issued: 'Issued',
  total: 'Total',
  /** The *Return* cell for a credit made without a return (R1-1). */
  noReturn: 'None: no goods came back',
  rowLinkName: (number: string, invoice: string) => `${number}, crediting ${invoice}`,
  searchFor: 'Search by credit note number',
  searchPlaceholder: 'Credit note number, e.g. CN-000123',
  searched: (q: string) => (q !== '' ? ` Credit note number starts with “${q}”.` : ''),
  /** Never called with 0. */
  shown: (n: number, q: string) => `${n} ${n === 1 ? 'credit note' : 'credit notes'} shown.${q !== '' ? ` Credit note number starts with “${q}”.` : ''}`,
  noMatch: (q: string) => `No credit note number starts with “${q}”.`,
  searchBody: 'Credit note numbers start with CN-.',
  clearSearch: 'Clear search',
  /** The first run (UX key 97 R1; F-3d BN-6): then `noneYetReturns` (a link) for a viewer who may list returns, else `noneYetPassive`. */
  noneYet: "No credit notes issued yet. A credit note is issued from a return's page.",
  noneYetReturns: 'Go to returns',
  noneYetPassive: "Credit notes are issued from a return's page.",
  loadFailed: "The list of credit notes couldn't be loaded.",
} as const;

/** `/credit-notes?customer_id=…`: the register for one customer, in the register's own order. The heading names the customer: an empty list has no row to do it. */
export const CUSTOMER_CREDIT_NOTES = {
  heading: (c: FilteredCustomer) => `Credit notes for ${oneCustomer(c)}`,
  showAll: 'Show all credit notes',
  shown: (n: number, q: string, c: FilteredCustomer) => `${n} ${n === 1 ? 'credit note' : 'credit notes'} for ${thisCustomer(c)} shown.${q !== '' ? ` Credit note number starts with “${q}”.` : ''}`,
  empty: (c: FilteredCustomer) => stopped(`No credit notes for ${thisCustomer(c)}`),
  noMatch: (q: string, c: FilteredCustomer) => `No credit note for ${thisCustomer(c)} has a number starting with “${q}”.`,
  range: (n: number, first: string, last: string, c: FilteredCustomer) => (n === 1 ? `1 credit note for ${thisCustomer(c)} shown, ${first}.` : `${n} credit notes for ${thisCustomer(c)} shown, newest ${first}, oldest ${last}.`),
} as const;

/** Key 97's pager (R1-1): newest first, so Newer · Older. */
export const CREDIT_NOTES_PAGING = {
  previous: 'Newer',
  next: 'Older',
  liveRange: (n: number, first: string, last: string) => (n === 1 ? `1 credit note shown, ${first}.` : `${n} credit notes shown, newest ${first}, oldest ${last}.`),
  noMoreHeading: 'There are no more credit notes here.',
  noMoreBody: 'The page you asked for came back empty.',
  noMoreAction: 'Back to the first page',
} as const;

/** Key 98: `/credit-notes/[id]`, read-only from the moment it exists (`matches*` parked: F3-R1). */
export const CREDIT_NOTE_PAGE = {
  title: (number: string) => number,
  customer: 'Customer',
  invoice: 'Invoice',
  returnFact: 'Return',
  reason: 'Reason',
  issued: 'Issued',
  issuedBy: 'Issued by',
  total: 'Total',
  noReturn: 'None: credited without a return',
  /** `total` is the served `total_amount`, already rendered by `renderMoney`, never computed. */
  noteEffect: (total: string, invoice: string) => `It lowers what ${invoice} bills by ${total}.`,
  readOnlyNote: "A credit note can't be changed, deleted or undone.",
  noteAdjustment: 'No goods came back for this credit: it was issued without a return, and moved no stock.',
  linesHeading: 'Lines',
  orderLine: 'Order line',
  item: 'Item',
  credited: 'Credited',
  /** The Amount column's header (named so AC-7's money scan, which reads `.amount`, sees only served amounts). */
  lineAmount: 'Amount',
  itemCell: (sku: string, name: string) => `${sku} — ${name}`,
} as const;

/** Key 99 (+ R1-1: `empty` whenever the list is empty; `mismatch` withdrawn): the invoice page's Credit notes section. */
export const CREDIT_NOTES_FOR_INVOICE = {
  heading: (number: string) => `Credit notes for ${number}`,
  caption: 'Newest credit note first',
  /** The *Return* cell for a credit made without a return. */
  noneNo: 'None',
  empty: 'Nothing has been credited on this invoice.',
  loadFailed: "This invoice's credit notes couldn't be loaded.",
  pager: { previous: 'Newer', next: 'Older' },
  liveRange: (n: number, first: string, last: string) => (n === 1 ? `1 credit note shown, ${first}.` : `${n} credit notes shown, newest ${first}, oldest ${last}.`),
  /** FE-LEAD's (the list's settled announcement; the F-2b D-1 shape). */
  shown: (n: number) => (n === 1 ? '1 credit note shown.' : `${n} credit notes shown.`),
  noMore: { heading: 'There are no more credit notes for this invoice here.' },
} as const;

/**
 * Key 93 R1-1's `creditNotes*` members: the return page's Credit notes section (R-22; no total, N-F3-2). Kept in their own
 * constant beside key 93's (FE-LEAD's choice, so the return page's facts constant is not edited by two slices at once).
 */
export const RETURN_CREDIT_NOTES = {
  heading: 'Credit notes for this return',
  caption: 'Newest credit note first',
  empty: 'No credit note has been issued for this return.',
  loadFailed: "This return's credit notes couldn't be loaded.",
  pager: { previous: 'Newer', next: 'Older' },
  liveRange: (n: number, first: string, last: string) => (n === 1 ? `1 credit note shown, ${first}.` : `${n} credit notes shown, newest ${first}, oldest ${last}.`),
  /** FE-LEAD's (the list's settled announcement). */
  shown: (n: number) => (n === 1 ? '1 credit note shown.' : `${n} credit notes shown.`),
  noMore: { heading: 'There are no more credit notes for this return here.' },
} as const;

// ---- Credit family F-3a: the returns register, the return page and the shipment page's Returns section (fulfilments-wip/
// f3-ux-copy.md keys 89, 91–94 with Revision 1 R1-1, the reconcile fixes RF-1…RF-5 and the final-check fixes FC-1…FC-5). No
// string here holds an amount: every return surface is money-free (R17-3).

/** Key 89: a return's reason, keyed by the served `reason` (labels; the form's hints come with F-3b). */
export const SALES_RETURN_REASON: Readonly<Record<'damaged_in_transit' | 'wrong_item_shipped' | 'defective' | 'no_longer_wanted' | 'other' | 'recorded_in_error', { label: string }>> = {
  damaged_in_transit: { label: 'Damaged in transit' },
  wrong_item_shipped: { label: 'Wrong item shipped' },
  defective: { label: 'Defective' },
  no_longer_wanted: { label: 'No longer wanted' },
  other: { label: 'Other reason' },
  recorded_in_error: { label: 'Shipment recorded by mistake' },
};
/** A reason's label; any other served string is shown as served (D-16: fail visible, never a guess). */
export const returnReasonLabel = (served: string) => (Object.hasOwn(SALES_RETURN_REASON, served) ? SALES_RETURN_REASON[served as keyof typeof SALES_RETURN_REASON].label : served);

/** Key 91 (R1-1): where a return's credit stands, keyed by `returnCreditKey()` (RECONCILE R-3). Text, never colour alone. */
export const SALES_RETURN_CREDIT: Readonly<Record<'decisionOwed' | 'blockedByPayment' | 'toCredit' | 'deducted' | 'notOpen', { label: string; spoken: string }>> = {
  decisionOwed: { label: 'Decision needed', spoken: 'decision needed' },
  blockedByPayment: { label: 'Invoice already paid', spoken: 'invoice already paid' },
  toCredit: { label: 'Credit owed', spoken: 'credit owed' },
  deducted: { label: 'Set against the bill', spoken: 'set against the bill' },
  notOpen: { label: 'Nothing to credit now', spoken: 'nothing to credit now' },
};
export const returnCreditLabel = (key: keyof typeof SALES_RETURN_CREDIT) => SALES_RETURN_CREDIT[key].label;

/** Key 92 (+ R1-1 paging): `/sales-returns`. Dates DT-1 in cells. No quantity, no money. */
export const SALES_RETURNS_LIST = {
  heading: 'Returns',
  resourcePlural: 'returns',
  viewsName: 'Show',
  viewLabels: { all: 'All returns', creditable: 'Credit owed', deducts: 'Set against the bill', blocked: 'Invoice already paid', decision: 'Decision needed', matched: 'Recorded as already credited' } as Readonly<Record<string, string>>,
  caption: 'Newest return first',
  returnCol: 'Return',
  customer: 'Customer',
  shipment: 'Shipment',
  reason: 'Reason',
  cameBack: 'Came back',
  credit: 'Credit',
  rowLinkName: (number: string, shipment: string) => `${number}, from ${shipment}`,
  searchFor: 'Search by return number',
  searchPlaceholder: 'Return number, e.g. RET-000123',
  searched: (q: string) => (q !== '' ? ` Return number starts with “${q}”.` : ''),
  /** `view` is the view's label as shown; never called with 0. */
  shown: (n: number, q: string, view: string) => `${n} ${n === 1 ? 'return' : 'returns'} shown in ${view}.${q !== '' ? ` Return number starts with “${q}”.` : ''}`,
  /** Names the view, by its label as shown: the search looks inside one view only. `view` is null in All returns, where nothing is left out. */
  noMatch: (q: string, view: string | null) => (view === null ? `No return number starts with “${q}”.` : `No return in ${view} has a number starting with “${q}”.`),
  searchBody: 'Return numbers start with RET-.',
  clearSearch: 'Clear search',
  noneYet: "No returns recorded yet. A return appears here when one is recorded from a shipment's page.",
  noneYetShipments: 'Go to shipments',
  noneYetPassive: "Returns are recorded from a shipment's page.",
  emptyCreditable: 'No return is waiting for a credit note.',
  emptyDeducts: 'No return has been set against a bill.',
  emptyBlocked: 'No return is waiting because its invoice was already paid.',
  emptyDecision: 'No return is waiting for a decision.',
  emptyMatched: 'No return has goods recorded as already credited.',
  /** Above that view's list. "Can": a return credited later may already have paid for the goods, and then nobody is short. */
  matchedNote: "Check that these are right. A wrong one can leave the customer short of credit. Only an owner can undo one, on the return's page.",
  loadFailed: "The list of returns couldn't be loaded.",
} as const;

/** Key 92's pager (R1-1): newest first, so Newer · Older. */
export const SALES_RETURNS_PAGING = {
  previous: 'Newer',
  next: 'Older',
  liveRange: (n: number, first: string, last: string) => (n === 1 ? `1 return shown, ${first}.` : `${n} returns shown, newest ${first}, oldest ${last}.`),
  noMoreHeading: 'There are no more returns here.',
  noMoreBody: 'The page you asked for came back empty.',
  noMoreAction: 'Back to the first page',
} as const;

/** Key 93 (+ R1-1): `/sales-returns/[id]`, read-only (F-3a: facts, credit note, lines; Issue and credit notes come later). */
export const SALES_RETURN_PAGE = {
  title: (number: string) => number,
  customer: 'Customer',
  shipment: 'Shipment',
  invoice: 'Invoice',
  reason: 'Reason',
  cameBack: 'Came back',
  recorded: 'Recorded',
  recordedBy: 'Recorded by',
  credit: 'Credit',
  noInvoice: 'Not invoiced when this was recorded',
  readOnlyNote: "A return can't be changed or deleted.",
  /** RF-3 / FP-10: the note while a decision is owed and the server doesn't say which goods it is about. */
  decisionOwedReason: (ret: string) =>
    `Before ${ret} can be credited, someone needs to record whether its goods are units already credited without a return. Someone who issues credit notes can record that they are; only an owner can record that they're different goods.`,
  /** RF-3 / RA-1: names no invoice and links none (the paid live invoice is not served while `credit_target` is null). */
  noteBlocked: "A credit note is owed for this return, but the shipment's invoice has already been paid, so it can't be credited.",
  /** Instead of `noteBlocked` while a decision is owed: whether a credit is owed isn't known yet. */
  noteBlockedUndecided: "The shipment's invoice has already been paid, so this return can't be credited now. The decision can still be recorded.",
  noteOwed: (invoice: string) => `A credit note is owed for this return, on ${invoice}.`,
  noteOwedPassive: 'Someone allowed to issue credit notes needs to issue it.',
  noteDeducts: "It's set against the shipment's invoice, so it doesn't need a credit note.",
  noteNone: 'No credit note can be issued for this return now.',
  /** Beside `noteNone`, when some units on the return are recorded as already credited without a return. */
  coveredNote: "Units recorded as already credited aren't credited again.",
  linesHeading: 'Lines',
  orderLine: 'Order line',
  item: 'Item',
  quantity: 'Came back',
  putBackInto: 'Put back into',
  credited: 'Credited',
  covered: 'Already credited without a return',
  itemCell: (sku: string, name: string) => `${sku} — ${name}`,
} as const;

// ---- Deciding whether goods that came back are units already credited without a return, and undoing a decision. No amount
// anywhere. Quantities go through `SpokenQuantity`: a sentence with one is written as the words before and after it. `from` is
// where the returned goods shipped from; `creditFrom` is where the credited units did, null when it's the same place.

/** What was decided, keyed by the served `kind`. */
export const ADJUSTMENT_DECISION_KIND: Readonly<Record<'same' | 'distinct' | 'reversal', { label: string }>> = {
  same: { label: 'Already credited' },
  distinct: { label: 'All different' },
  reversal: { label: 'Undone' },
};
/** A decision's words; any other served string is shown as served. */
export const decisionKindLabel = (served: string) => (Object.hasOwn(ADJUSTMENT_DECISION_KIND, served) ? ADJUSTMENT_DECISION_KIND[served as keyof typeof ADJUSTMENT_DECISION_KIND].label : served);

/** The owed decisions under the credit note, and the Decisions section. */
export const RETURN_DECISIONS = {
  owed: (ret: string) => `Some goods on ${ret} may be units already credited without a return. Someone needs to record whether they are.`,
  row: (line: number, item: string, from: string, cn: string, creditFrom: string | null) =>
    creditFrom === null ? `Order line ${line}, ${item}, shipped from ${from}: may be units ${cn} credited.` : `Order line ${line}, ${item}, shipped from ${from}: may be units ${cn} credited, which were recorded as shipped from ${creditFrom}.`,
  record: 'Record decision',
  recordName: (line: number, from: string, cn: string, creditFrom: string | null) => `Record decision: order line ${line}, shipped from ${from}, ${cn}${creditFrom === null ? '' : `, credited units from ${creditFrom}`}`,
  passive: "Someone who issues credit notes can record that they are. Only an owner can record that they're different goods.",
  reload: 'Reload the page to see what to record.',
  heading: 'Decisions',
  onlyOwnerUndoes: 'Only an owner can undo a decision.',
  orderLine: 'Order line',
  what: 'Decision',
  quantity: 'Quantity',
  creditNote: 'Credit note',
  shippedFrom: 'Shipped from',
  shippedFromBoth: (from: string, creditFrom: string) => `${from}; credited units from ${creditFrom}`,
  recordedBy: 'Recorded by',
  recordedAt: 'Recorded',
  /** A decision that something has undone. */
  undone: (what: string) => `${what} (undone)`,
  /** An undoing: these words around what it undid ("Undone: Already credited, 2 KG, recorded 6 Mar 2026, 22:00"). */
  undidBefore: 'Undone: ',
  undidAt: ', recorded ',
  undoColumn: 'Undo',
  undo: 'Undo decision',
  /** `quantity` is ready to be read out ("2 kilograms"), or null for a decision with none. `recorded` tells two decisions alike apart. */
  undoName: (line: number, from: string, what: string, quantity: string | null, cn: string, creditFrom: string | null, recorded: string) =>
    `Undo decision: order line ${line}, shipped from ${from}, ${what}${quantity === null ? '' : ` ${quantity}`}, ${cn}${creditFrom === null ? '' : `, credited units from ${creditFrom}`}, recorded ${recorded}`,
} as const;

/** The Record decision dialog. Refusals sit under NOT_RECORDED. */
export const RECORD_DECISION = {
  title: (line: number, ret: string, from: string) => `Order line ${line} on ${ret}, shipped from ${from}: are these goods units already credited?`,
  body: (cn: string, reason: string) => `${cn} credited units on this order line without a return (${reason}). Record whether the goods that came back are those same units.`,
  /** Under the body when the two locations differ, so nobody takes that for proof of different goods. */
  otherLocation: (creditFrom: string) => `The credited units were recorded as shipped from ${creditFrom}. That alone doesn't make them different goods: the return or the credit may name the wrong location.`,
  atLeastBefore: (cn: string) => `Going by what's recorded so far, ${cn} already credited at least `,
  atLeastAfter: ' of these goods.',
  legend: 'Were these goods already credited?',
  same: 'Already credited',
  sameHint: (cn: string) => `Some or all of these goods are units ${cn} credited. Those won't be credited again.`,
  howMany: 'Quantity already credited',
  /** The unit stands beside the field, which reads it out with this. */
  atMost: (quantity: string) => `At most ${quantity}.`,
  distinct: 'All different',
  distinctHint: (cn: string) => `None of the goods still undecided here are units ${cn} credited, so ${cn} no longer stops them being credited. If that's wrong, the customer can be credited twice for the same goods. Only an owner can record this.`,
  notPossibleBefore: 'Not possible yet. Record at least ',
  notPossibleAfter: ' as already credited first.',
  someOnly: 'If only some were already credited, record those first. Then decide the rest.',
  closing: "Record only what you know. Until this is decided, this order line can't be credited, and this page holds back the rest of the return too. Only an owner can undo a decision.",
  cancel: 'Go back',
  close: 'Close',
  confirm: 'Record decision',
  choiceRequired: 'Choose whether these goods were already credited.',
  quantityRequired: 'Enter the quantity already credited.',
  quantityInvalid: 'Enter a number greater than 0, like 2 or 2.5. Use a point for decimals and no commas, with at most 13 digits before the point and 6 after it.',
  recorded: (line: number) => `Your decision for order line ${line} was recorded.`,
  recordedMeanwhile: (line: number) => `A decision is now recorded for order line ${line}.`,
  earlierRecorded: "Your earlier attempt was recorded, so this one wasn't. Check the decisions on this page before you try again.",
  cantTell: "We can't tell whether your decision was recorded. Press Record decision again: it won't be recorded twice.",
  overBefore: "That's more than is still undecided here. Enter ",
  overAfter: ' or less.',
  overUnread: "That's more than is still undecided here. Close this and reload the page to see what's left.",
  distinctOwner: (ret: string) => `Only an owner can record that these are different goods. Ask an owner to open ${ret}. If some are units already credited, you can record that yourself.`,
  distinctImpossible: "Going by what's recorded so far, these goods can't all be different: the shipment's invoice doesn't bill enough units on this order line. Record the ones already credited first, then decide the rest. If an earlier “All different” on this order line was wrong, undo that instead. It may be on another return from this shipment.",
  alreadyDecided: (cn: string) => `These goods are already recorded as different from ${cn}'s units. An owner can undo that if it was wrong.`,
  nothingToDecide: (cn: string) => `There's no longer anything to decide between these goods and ${cn}. Close this to see what's recorded on this return.`,
  notCredited: (ret: string) => `No invoice credits ${ret} now, so decisions about it can't be recorded or undone.`,
  voided: (ret: string) => `The invoice for ${ret} was voided, so decisions about this return can't be recorded or undone.`,
  changed: (ret: string) => `${ret} changed since this page was loaded, so this wasn't done. Reload the page to see where it stands.`,
} as const;

/** The Undo decision dialog. Refusals sit under NOT_UNDONE; those it shares with the other dialog come from there. */
export const UNDO_DECISION = {
  title: 'Undo this decision?',
  which: (line: number, ret: string, from: string, cn: string, creditFrom: string | null) => `Order line ${line} on ${ret}, shipped from ${from}, and ${cn}${creditFrom === null ? '' : `'s units from ${creditFrom}`}: `,
  always: "The decision stays on record, with your undoing after it. An undoing can't be undone, but the decision can be recorded again.",
  same: (cn: string) => `These goods will need deciding again. Any “All different” decision about these goods, or about the same units from ${cn}, is undone too, on this return or another.`,
  sameNoTarget: 'Undoing it may not let these goods be credited: the invoice may be paid, or everything billed for them may already be credited.',
  distinct: "If these goods haven't been credited since, they may need deciding again. If they have, undoing this doesn't take that credit back.",
  cancel: 'Keep decision',
  close: 'Close',
  confirm: 'Undo decision',
  undone: 'The decision was undone.',
  undoneMeanwhile: 'The decision now shows as undone.',
  cantTell: "We can't tell whether the decision was undone. Press Undo decision again: it won't be undone twice.",
  owner: (ret: string) => `Only an owner can undo a decision. Ask an owner to open ${ret}.`,
  already: 'This decision has already been undone.',
  impossible: "This can't be undone: the shipment's invoice doesn't bill enough units on this order line for the goods on the returns you ticked to be different. The decision stays.",
  checkBelow: 'Other goods on this order line came back and were credited. Check them below.',
  creditedSince: 'Other goods credited on the same order line. Undoing the decision could pay for the same goods twice.',
  different: (ret: string, cn: string) => `The goods from this order line on ${ret} are different from the units ${cn} credited.`,
  /** The other part of the return whose decision is being undone. */
  differentOwn: (ret: string, from: string, cn: string) => `The other goods from this order line on ${ret}, shipped from ${from}, are different from the units ${cn} credited.`,
  tickOnlyIfSure: "Tick a return only if you're sure. Goods already recorded as “Already credited” don't count. A tick is your confirmation, and is recorded where one is needed.",
  cantConfirmBefore: "If you can't confirm, keep the decision. Keeping it doesn't pay for anything twice, but the customer may be short of credit for up to ",
  cantConfirmAfter: ". That can't be put right here without the risk of paying twice.",
  stillNeedsConfirming: "A return that isn't ticked still needs confirming. Tick it only if you're sure, or keep the decision.",
  notAllShown: "The other goods credited on this order line couldn't all be shown, so this can't be undone here now.",
} as const;

/**
 * Key 100 (+ R1-1, RF-3; FC-2's unitMissing was removed by R27-1): Issue credit note on `/sales-returns/[id]`, beside `noteOwed`; its confirm dialog; refusals under
 * NOT_ISSUED. No amount anywhere (the server works it out; the credit note page shows it). Quantities render through
 * `SpokenQuantity` after `linePrefix` (lineWithQty's words before `{qty}`; R15-4: never a hand-built quantity + unit string).
 */
export const ISSUE_CREDIT_NOTE = {
  action: 'Issue credit note',
  confirm: 'Issue credit note',
  cancel: 'Go back',
  close: 'Close',
  title: (ret: string) => `Issue a credit note for ${ret}?`,
  summaryInvoice: (invoice: string) => `Credits: ${invoice}`,
  body: (ret: string, invoice: string) => `It credits ${invoice} for what is still owed on each line that came back on ${ret}, at each order line's price. The amount is worked out when it's issued and shows on the credit note.`,
  linesHeading: 'What it credits',
  /** `lineWithQty(line, item, qty)` = "Order line {line}: {item}, {qty}": the words before `{qty}`. */
  linePrefix: (line: number, item: string) => `Order line ${line}: ${item}, `,
  bodyFinal: "Once issued, a credit note can't be changed, deleted or undone.",
  /** Any credit note, ever, stops its invoice being voided. True too when the invoice already has one. */
  noVoid: (invoice: string) => `Once a credit note is issued, ${invoice} can't be voided.`,
  bodyRecord: "The app doesn't tell the customer: let them know yourself.",
  /** Announced once on the credit note page (number only). */
  issuedArrival: (cn: string, invoice: string) => `${cn} was issued. It lowers what ${invoice} bills.`,
  /** On the return page, for a viewer who can't open credit notes. */
  issuedStayed: (cn: string) => `Credited as ${cn}.`,
  issuedMeanwhile: (cn: string) => `${cn} now shows for this return, so it has been credited. Nothing more needs pressing.`,
  noneYetAfterLoss: "No new credit note shows for this return yet. Pressing Issue credit note again is safe: it won't be issued twice.",
  unknownAfterLoss: "We can't tell whether the credit note was issued. Pressing Issue credit note again is safe: it won't be issued twice.",
  /** RF-3: the defensive arm (no line with a non-zero remainder). */
  nothingToCredit: (ret: string) => `Nothing is left to credit on ${ret}. Reload the page to see where it stands.`,
  /** `invoice.is_not_paid` (race): never the served remedy (§4.2, BP-11). */
  paidNoCredit: (invoice: string) => `${invoice} has been paid, so it can't be credited.`,
  goToInvoice: (invoice: string) => `Go to ${invoice}`,
  /** R1-1: `credit_note.adjustment_decision_owed` (race), never the served sentence. */
  decisionOwed: (ret: string) => `Some goods on ${ret} may be units already credited without a return. Before it can be credited, someone needs to record whether they are. Close this to see what to record.`,
  /** R-29 and the 422 rows: the house sentence. */
  changedSinceLoaded: (number: string) => `${number} changed since this page was loaded, so this wasn't done. Reload the page to see where it stands.`,
} as const;

/**
 * Credit without a return: the invoice page's link, its page, and its dialog. No total anywhere: the server works it out. A quantity goes
 * through `SpokenQuantity`, so a sentence with one is written as the words around it. Refusals sit under NOT_CREDITED.
 */
export const CREDIT_WITHOUT_RETURN = {
  /** The invoice page's link, and the form's button. */
  action: 'Credit without a return',
  title: (invoice: string) => `Credit ${invoice} without a return`,
  /** For who may not credit without a return: what the refusal names, and the tab's title. */
  deniedResource: 'crediting without a return',
  deniedTitle: 'Credit without a return',
  introBefore: (invoice: string) =>
    `Use this when the customer is owed a credit for billed goods that aren't coming back. It lowers what the customer owes on ${invoice}. It moves no stock. If the goods did come back, credit their return instead. If no return is recorded yet, record one from `,
  introShipment: "the shipment's page",
  introAfter: '.',
  earlierHeading: 'Already credited without a return',
  /** After a credit note's number, which is a link. The date goes last. */
  earlierRow: (reason: string) => `: ${reason}, `,
  /** Under the list, whenever it has a row. */
  earlierNote: 'Check that none of these already covers the units you mean. If one does, the customer can be credited twice for the same goods.',
  earlierNotAllShown: "Earlier credits on this invoice can't all be shown here. Check the invoice before crediting.",
  reasonLegend: 'Why are you crediting these goods?',
  reasons: {
    short_shipped: { label: CREDIT_NOTE_REASON.short_shipped.label, hint: "The customer says these units didn't arrive." },
    damaged_goods_kept: { label: CREDIT_NOTE_REASON.damaged_goods_kept.label, hint: 'The units arrived damaged and the customer is keeping them.' },
  },
  reasonRequired: "Choose why you're crediting these goods.",
  leaveEmpty: "Enter only the units you're crediting, and leave the other lines empty. The reason above applies to every line. For another reason, issue a separate credit note.",
  /** Above the table, only when an order line has several rows. */
  partsNote: "An order line shipped from more than one location has a row for each. If you don't know which location the units came from, use either row: the unit price is the same.",
  orderLine: 'Order line',
  item: 'Item',
  unitPrice: (currency: string) => `Unit price (${currency})`,
  shipped: 'Shipped',
  billed: 'Billed',
  credited: 'Already credited',
  credit: 'Quantity to credit',
  itemCell: (sku: string, name: string) => `${sku} — ${name}`,
  /** A row's order line. `part` is given only when the order line has several rows, and `from` when their locations are known. */
  lineCell: (line: number, part: { from: string | null; row: number; of: number } | null) => (part === null ? String(line) : part.from !== null ? `${line}, shipped from ${part.from}` : `${line}, part ${part.row} of ${part.of}`),
  creditName: (line: string, item: string) => `Quantity to credit, order line ${line}: ${item}`,
  quantityInvalid: RECORD_DECISION.quantityInvalid,
  noLines: 'Enter a quantity on at least one line.',
  returnsHeading: 'Check these returns first',
  returnWaiting: (ret: string) => `${ret} brought back goods from an order line you're crediting, and they may not all be credited yet. If those are the goods you mean, credit the return instead.`,
  returnDecide: (ret: string) => `Before ${ret} can be credited, someone needs to record whether its goods are units already credited without a return.`,
  returnInError: (ret: string) => `${ret} says this shipment was recorded by mistake. Credit ${ret} before crediting anything else on its order lines.`,
  returnLink: (ret: string) => `Go to ${ret}`,
  different: (ret: string) => `The units I'm crediting are different from the goods on ${ret}. Only an owner can confirm this.`,
  tickNote: "Tick a return only if you're sure. If you're wrong, the customer can be credited twice for the same goods. A tick is your confirmation, and is recorded where one is needed. It doesn't credit the return.",
  returnsNotAllShown: "Returns from this shipment can't all be shown here. If one that isn't shown is still waiting to be credited on these order lines, this credit will be refused.",
  /** Spoken when a quantity brings returns into the list. */
  returnsShown: (returns: string) => `Check these returns first: ${returns}. They're listed below the order lines.`,
  cancel: 'Go back',
  dialogTitle: (invoice: string) => `Credit ${invoice} without a return?`,
  dialogCustomer: (customer: string) => `Customer: ${customer}`,
  dialogReason: (reason: string) => `Reason: ${reason}`,
  dialogLines: 'What it credits',
  dialogLineBefore: (line: string, item: string) => `Order line ${line}: ${item}, `,
  dialogLineAfter: (unitPrice: string) => `, unit price ${unitPrice}`,
  dialogDifferent: (ret: string) => `You're confirming that these are different goods from those on ${ret}.`,
  /** Once, after the last of those. */
  dialogTwice: "If that's wrong, the customer can be credited twice for the same goods.",
  dialogFinal: `The amount is worked out when it's issued and shows on the credit note. ${ISSUE_CREDIT_NOTE.bodyFinal}`,
  dialogNoVoid: ISSUE_CREDIT_NOTE.noVoid,
  dialogTell: "The app doesn't tell the customer: let them know yourself.",
  confirm: 'Issue credit note',
  paid: ISSUE_CREDIT_NOTE.paidNoCredit,
  voided: (invoice: string) => `${invoice} was voided, so it can't be credited.`,
  creditedInFull: (invoice: string) => `${invoice} has been credited in full, so there's nothing left to credit.`,
  notOpen: (invoice: string) => `${invoice} can't be credited here now. Open the invoice to see where it stands.`,
  goToInvoice: ISSUE_CREDIT_NOTE.goToInvoice,
  /** The check before a press found another figure. `lost`: an earlier press lost its answer, so the credit may be this person's own. */
  creditedMeanwhile: (invoice: string, lost: boolean) =>
    `${invoice} was credited after these figures were loaded, so nothing was issued just now. ${lost ? 'It may be from your own earlier press. ' : ''}The figures below are up to date. If that credit covers the units you mean, stop here: the customer can be credited twice. If it doesn't, press Credit without a return again.`,
  checkFailed: (invoice: string) => `We couldn't check ${invoice} for newer credits, so nothing was issued just now. Try again.`,
  paymentReversed: (invoice: string) => `A payment on ${invoice} was reversed, so only an owner can credit it without a return. Ask an owner to open this invoice.`,
  overBilled: "On one of these lines, that's more than was billed, counting what has already been credited. Credit less on that line, or leave it empty.",
  /** Added when that refusal brought other figures than the ones shown. */
  overBilledSince: (invoice: string) => `${invoice} was credited after these figures were loaded. The figures below are up to date. If that credit covers the units you mean, stop here: the customer can be credited twice.`,
  /** Added when one of the lines has several rows, because the refusal doesn't say which row it is about. */
  severalRows: 'An order line with more than one row was shipped from more than one location. Each row has its own limit, so another row of that order line may still have units to credit.',
  freeLine: "One of these lines was sold at no charge, so there's nothing to credit on it. Leave its quantity empty.",
  noAmount: "At these prices the quantities come to no money, so there's nothing to credit. Check the quantities, or go back.",
  decideFirst: (ret: string) => `Some goods on ${ret} may be units already credited without a return. Someone needs to record whether they are, on that return's page. That may leave more to credit here.`,
  returnTakesRoom: (ret: string) =>
    `On one of these lines, part of what was billed is kept for goods that came back and aren't credited yet. Check ${ret}. If those are the goods you mean, credit the return instead. If not, credit less on that line, or leave it empty.`,
  tickReturn: (ret: string) => `Check the returns listed below. Goods on ${ret} may still be waiting to be credited. If they're the goods you mean, credit the return instead. If they're different goods, tick its box. Only an owner can confirm that.`,
  /** For who can't list returns. */
  returnNotShown: "A return from this shipment is still waiting to be credited on one of these lines, but you can't view sales returns. Ask someone who can to check it.",
  /** For who can: the return wasn't found, or the returns couldn't be read. */
  returnNotLoaded: "A return from this shipment is still waiting to be credited on one of these lines, but it couldn't be shown here. Try again. If that doesn't help, check the returns on the shipment's page.",
  distinctOwner: "Only an owner can confirm that returned goods are different from the units being credited. Ask an owner to issue this credit. If they're the same goods, credit the return instead.",
  changed: (invoice: string) => `${invoice} changed since this page was loaded, so this wasn't done.`,
  reload: 'Reload the page',
  /** After the new credit note's number, which is a link. */
  landedAfter: (invoice: string) => ` now shows for ${invoice}. Check it: if it credits what you entered, there's nothing more to do. If it doesn't, press Credit without a return again without changing anything.`,
  cantTell: (invoice: string) => `We can't tell whether ${invoice} was credited. Stay on this page and press Credit without a return again without changing anything: it won't be credited twice.`,
  earlierIssued: "Your earlier attempt was issued, so this one wasn't. Check the earlier credits on this page before crediting anything else.",
  issuedArrival: ISSUE_CREDIT_NOTE.issuedArrival,
} as const;

/** Key 94 (+ RECONCILE R-19's Credit column): the shipment page's Returns section, newest first (Newer · Older). */
export const RETURNS_FOR_SHIPMENT = {
  heading: (number: string) => `Returns for ${number}`,
  caption: 'Newest return first',
  empty: 'Nothing has come back from this shipment.',
  loadFailed: "This shipment's returns couldn't be loaded.",
  pager: { previous: 'Newer', next: 'Older' },
  liveRange: (n: number, first: string, last: string) => (n === 1 ? `1 return shown, ${first}.` : `${n} returns shown, newest ${first}, oldest ${last}.`),
  shown: (n: number) => (n === 1 ? '1 return shown.' : `${n} returns shown.`),
  noMore: { heading: 'There are no more returns for this shipment here.' },
} as const;

// ---- Credit family F-3b: Record a return (fulfilments-wip/f3-ux-copy.md key 96 with Revision 1 R1-1, RF-1, RF-2, FC-3, the
// F-3b sentences FS-1/FS-2; key 89's form hints, R1-1). Money-free. The form's kind words come from `copy/kinds.ts`.

/** Key 89: each reason's hint, shown under its choice on the Record return form (R1-1 for `recorded_in_error`). */
export const SALES_RETURN_REASON_HINT: Readonly<Record<keyof typeof SALES_RETURN_REASON, string>> = {
  damaged_in_transit: 'The goods arrived damaged.',
  wrong_item_shipped: 'We sent something other than what was ordered.',
  defective: "The goods don't work as they should.",
  no_longer_wanted: 'The customer changed their mind.',
  other: 'None of the above.',
  recorded_in_error: "The goods never left: this shipment was recorded but didn't happen. They go back to the location they were picked from. Not possible once the shipment has an invoice that hasn't been voided.",
};

/** Key 96: `/fulfilments/[id]/return`, and its link on the shipment page. Heading on a refusal: `NOT_RECORDED`. */
export const RECORD_RETURN = {
  /** The shipment page's link, and the submit button (one verb per action, §2). */
  action: 'Record return',
  submit: 'Record return',
  cancel: 'Go back',
  title: (shipment: string) => `Record goods that came back from ${shipment}`,
  intro: 'Enter what came back on each line. Leave a line empty if none of it came back.',
  /** RF-2 / FC-3: when the location select is offered, for every reason. */
  bodyStock: 'The goods go back into stock at the locations chosen below.',
  /** RF-2: on the fallback (origin locations as facts). */
  bodyStockFallback: 'The goods go back into stock, each line to the location it was picked from.',
  bodyCredit: 'If the shipment is already invoiced, the customer is credited separately, with a credit note.',
  bodyFinal: "A return can't be changed or deleted once it's recorded. Check the quantities and locations first.",
  cameBackNow: "It's recorded as having come back now.",
  reasonLegend: 'Why did the goods come back?',
  reasonRequired: 'Choose why the goods came back.',
  line: 'Order line',
  item: 'Item',
  shipped: 'Shipped',
  cameBack: 'Came back',
  putBackInto: 'Put back into',
  itemCell: (sku: string, name: string) => `${sku} — ${name}`,
  lineQuantity: (line: number) => `Quantity that came back, order line ${line}`,
  lineLocation: (line: number) => `Put back into, order line ${line}`,
  optionLabel: (code: string, kind: string) => `${code} — ${kind}`,
  optionOrigin: (code: string, kind: string) => `${code} — ${kind}, where it was picked from`,
  /** FS-1: the prompt of a select that starts with no location chosen (FE-LEAD's words, the Ship form's `locationPrompt`). */
  locationPrompt: 'Choose a location',
  lineLocationHint: 'It starts on the location it was picked from. Choose a quarantine location if the goods need checking before they can be sold again.',
  /** FC-3: added to `lineLocationHint` when the reason is *Shipment recorded by mistake*. */
  lineLocationHintInError: "Because this shipment didn't happen, leave each line on the location it was picked from.",
  goesBackTo: (code: string) => `Goes back to ${code}, where it was picked from.`,
  locationsLoadFailed: "Other locations couldn't be loaded, so each line goes back to the location it was picked from.",
  /** FS-2: the shipment's warehouse isn't active; or, from an API that doesn't serve it, both walks completed and neither found it. */
  locationsNoWarehouse: "The warehouse these goods were shipped from isn't among the active warehouses, so no other location can be offered. Each line is set to the location it was picked from.",
  /** UX D-2: the fallback for a viewer without `warehouse.view` or `storage_location.view` (no read is made). */
  locationsNotPermitted: "Other locations aren't offered, because choosing one needs the View warehouses and View locations permissions. Each line goes back to the location it was picked from.",
  /** FS-1: under a line's select whose origin location is archived (the select starts with none chosen). */
  lineLocationOriginArchived: (code: string) => `${code}, where this was picked from, has been archived, so it can't take the goods back. Choose another location.`,
  /** FS-1: after Record return is pressed with no location chosen on that line. */
  locationRequired: (line: number) => `Choose a location for order line ${line}.`,
  quantityInvalid: 'Enter a number, with at most 13 digits before the point and 6 after.',
  quantityZero: 'Enter a quantity greater than 0.',
  noLines: 'Enter a quantity on at least one line.',
  /** RF-2: a 422 on a line's location, with the select. */
  locationRefused: "This location can't take the goods back: it's archived, or it's in a different warehouse from the one they were shipped from. Choose another.",
  /** RF-2: a 422 on a line's location, on the fallback. */
  locationRefusedFallback: (code: string) => `${code} can't take the goods back: it's been archived since the shipment. Ask someone who manages locations to restore it, or record this line later.`,
  quantityFits: 'This is more than one location can hold on record. Split it across locations, or record it as two returns.',
  quantityOver: "More is being returned on a line than this shipment shipped of it, counting what has already come back. Check the quantities against the shipment's lines and its earlier returns.",
  inErrorInvoiced: (shipment: string) => `${shipment} has been invoiced, so it can no longer be recorded as a shipment made by mistake. Choose another reason.`,
  /**
   * FC-3: the house banner for `error_returns_to_its_bin`, never the served sentence: its line number is the line's place in
   * the request, which a reader would take for one of the order lines this page names.
   */
  errorReturnsToOrigin: 'A shipment recorded by mistake puts every line back where it was picked from. Set each line to its first location, or choose a different reason.',
  changedSinceLoaded: (number: string) => `${number} changed since this page was loaded, so this wasn't done. Reload the page to see where it stands.`,
  /** RF-1: under COULD_NOT_REACH / WENT_WRONG; the form stays editable and keeps its entries. */
  lostAnswer: "We can't tell whether the return was recorded. Stay on this page and press Record return again: it won't be recorded twice.",
  /** RF-1: the 409 `idempotency-key-conflict`, after the re-read; never "recorded as {number}". */
  earlierRecordedBefore: 'Your earlier attempt was recorded, so this one wasn\'t. The newest return from this shipment is ',
  earlierRecordedAfter: ': check it before recording anything else.',
  earlierRecordedNoNumber: "Your earlier attempt was recorded, so this one wasn't. Before recording anything else, reload the page to see this shipment's returns.",
  /**
   * Announced once on the return page after the 201. Revision 1's second sentence ("The goods are back in stock.") was withdrawn
   * by UX (`f3b-ux-confirm.md` D-5): a line put into quarantine is not sellable, so it overclaimed; the return page lists each
   * line under *Put back into*.
   */
  recordedArrival: (number: string) => `${number} was recorded.`,
  /** On the shipment page, for a viewer who can't open the return (UX D-5): says where the goods went, never a stock state. */
  recordedStayed: (number: string) => `Recorded as ${number}. The goods were put back into the locations shown on the form.`,
  /** On the page once an earlier attempt is known to have been recorded, whenever the notice doesn't already say so. */
  earlierStands: "An earlier attempt from this page was recorded. Check this shipment's returns before you record another one.",
  confirmTitle: 'Record this return?',
  confirmBody: (n: number) =>
    n === 1
      ? "This records a return of 1 line now, and puts the goods into the location shown on the form. A return can't be changed or deleted afterwards."
      : `This records a return of ${n} lines now, and puts the goods into the locations shown on the form. A return can't be changed or deleted afterwards.`,
  /** First in the box after a lost answer. True after an edit too: the server then says the earlier attempt was recorded, and saves nothing new. */
  confirmUnsure: "Your earlier attempt may already have been recorded. If it was, this won't record it again.",
  /** First in the box once an earlier attempt is known to have been recorded: this one is a second return. */
  confirmEarlier: 'Your earlier attempt was already recorded. This records another return.',
  confirmConfirm: 'Record return',
  confirmDismiss: 'Go back',
} as const;
