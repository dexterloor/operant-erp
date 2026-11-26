// Every sales-family screen sentence (b4-architecture.md Revision 14 R14-1: one `sales` family; `COPY_GROUPS.sales`), from
// `docs/design/sales-ux-copy.md` (the S-1a copy, Revision 1 — FINAL; the 19 keys, the two `resourcePlural` strings and the
// reused texts). Each entry names its key. Sales S-1a is reading only: the pick queue (`/pick-queue`) and one order's pick
// list (`/sales-orders/[id]/fulfil`), read-only for every viewer. Nothing here offers shipping: Ship arrives with S-1b.
// Rules for every key (R1-1): every quantity goes through `renderQuantity` and is followed by the line item's unit code;
// nothing is computed; quotes are “ ”; "at", never "in", before a served name; no money; no server sentence renders.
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
  /** Key 19 `readOnlyNote`: every viewer in S-1a. */
  readOnlyNote: 'This pick list is for reading only: nothing can be shipped from this page.',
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
} as const;
