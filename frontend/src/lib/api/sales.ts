// Hand-mirrored from the served schemas `PickQueueEntryCollection.items[]` (ListPickQueueEntries), `PickList`
// (GetPickList), `Fulfilment` and `Fulfilment.CreateFulfilmentInput` (CreateFulfilment), and from S-2 `SalesOrder` and
// `SalesOrderLine` (ListSalesOrders, GetSalesOrder, ListSalesOrderLines), in `contracts/openapi.json`. Checked both ways by C-1 (`test/contract/wireParity.test.ts`; names only).
// This file imports nothing (b4-architecture.md Revision 14 R14-1; A-18). Wire field names stay snake_case, as served.
// Sales S-1a reads the pick queue and one order's pick list; S-1b ships from the pick list. No money is served on any of
// them (R14-4, PC-9). Sales S-2 reads the orders and their lines, which DO carry money (a total, a unit price), rendered
// only by the S-2 pages through `renderMoney` (R14-5).

/** A reference served inline by id and name (customer, warehouse). */
export interface SalesNamedReference {
  id: string;
  name: string;
}

/** `ListPickQueueEntries` item: an open order waiting to be picked (the fifth PC-9 exception's columns, nothing more). */
export interface PickQueueEntry {
  id: string;
  order_number: string;
  /** `confirmed` or `partially_fulfilled` (the served enum). */
  status: string;
  ordered_at: string;
  customer: SalesNamedReference;
  warehouse: SalesNamedReference;
}

/** `PickList.lines[].candidate_bins[]`: one location of the order's warehouse holding the item, with its on-hand figure. */
export interface PickListBin {
  storage_location: { id: string; code: string };
  /** A decimal string (QR-1), on hand: everything physically there. Never an available figure (owner ruling R1). */
  qty_on_hand: string;
}

/** `PickList.lines[]`: one order line, its three quantities as decimal strings, and where it can be picked from. */
export interface PickListLine {
  sales_order_line: { id: string; line_number: number };
  inventory_item: { id: string; sku: string; name: string };
  quantity: string;
  quantity_fulfilled: string;
  quantity_outstanding: string;
  candidate_bins: PickListBin[];
}

/** `GetPickList`: one order as the pick screen reads it. */
export interface PickList {
  id: string;
  order_number: string;
  status: string;
  customer: SalesNamedReference;
  warehouse: SalesNamedReference;
  ship_to_line: string;
  ship_to_city: string;
  ship_to_postal_code: string;
  ship_to_country_code: string;
  lines: PickListLine[];
}

/** The one `GetItem` field the pick screen keeps (SEC C-2a): the item's unit code. */
export interface ItemUnitRead {
  id: string;
  unit_of_measure_code: string;
}

/** `CreateFulfilment`'s body (`Fulfilment.CreateFulfilmentInput.lines[]`): one row per order line shipped, in row order. */
export interface CreateFulfilmentLineInput {
  sales_order_line_id: string;
  /** As typed, with surrounding spaces removed (a decimal string; the server checks it). */
  quantity: string;
  storage_location_id: string;
}

/** `CreateFulfilment`'s body. `shipped_at` is served but never sent from the pick screen (sales-plan R1-3 D-7: "now"). */
export interface CreateFulfilmentInput {
  lines: CreateFulfilmentLineInput[];
  shipped_at?: string | null;
}

/**
 * `CreateFulfilment`'s 201 (`Fulfilment`), top level. Mirrored for the parity check only: the Ship action keeps
 * `fulfilment_number` and drops the rest (SEC s1b F-3), so the nested shapes are not typed here.
 */
export interface Fulfilment {
  id: string;
  fulfilment_number: string;
  shipped_at: string;
  sales_order: unknown;
  shipped_by: unknown;
  lines: unknown[];
}

/**
 * The `CreateFulfilment` refusal rules the Ship action branches on (s1b-ux-copy.md §R1-6; the `PURCHASE_ORDER_REFUSAL`
 * shape). F1, F2, F3 re-read and are said in the client's words; F5, F7a, F7b render as served. Any other 409 re-reads.
 */
export const FULFILMENT_REFUSAL = {
  overShipped: 'sales_order_line.is_not_over_fulfilled',
  shortOnHand: 'stock_level.on_hand_covers_the_depletion',
  warehouseArchived: 'warehouse.is_live',
  orderArchived: 'sales_order.is_archived',
  numberRace: 'fulfilment.fulfilment_number_is_unique_per_workspace',
  numbersExhausted: 'fulfilment.number_series_is_exhausted',
} as const;

// ---- Sales S-2: the sales orders list and the read-only order page ----

/** `SalesOrder.created_by` (served `SalesActorReference`): who raised the order (O-5: visible to `sales_order.view`). */
export interface SalesActorReference {
  id: string;
  display_name: string;
}

/** `SalesOrder` (GetSalesOrder; the item of ListSalesOrders): the order's header, its ship-to snapshot and its total. */
export interface SalesOrder {
  id: string;
  order_number: string;
  /** `draft`, `confirmed`, `partially_fulfilled`, `fulfilled` or `cancelled` (rendered through `salesStatusLabel`). */
  status: string;
  customer: SalesNamedReference;
  warehouse: SalesNamedReference;
  currency_code: string;
  /** A decimal string, as served (QR-1: never a double); rendered only through `renderMoney` (R14-5). */
  total_amount: string;
  /** Set once the order is confirmed; null on a draft and on an order cancelled before it was confirmed. */
  ordered_at: string | null;
  created_by: SalesActorReference | null;
  ship_to_line: string;
  ship_to_city: string;
  ship_to_postal_code: string;
  ship_to_country_code: string;
  /** Set on a deleted draft (only a draft can be deleted). */
  archived_at: string | null;
}

/** `SalesOrderLine` (ListSalesOrderLines): one line, its three quantities as decimal strings, and its unit price. */
export interface SalesOrderLine {
  id: string;
  line_number: number;
  inventory_item: { id: string; sku: string; name: string };
  quantity: string;
  quantity_fulfilled: string;
  /** As served: reads 0 on a cancelled order (V2-C-14(b)); never computed here. */
  quantity_outstanding: string;
  /** A decimal string, as served; rendered only through `renderMoney` (R14-5). */
  unit_price: string;
  archived_at: string | null;
}

/**
 * The live segments of `ListSalesOrders`, in the served enum's order (`?status=`; IA TB-4): the order of the segment
 * control. Held equal to the served enum by `test/sales/sales-orders-list.test.tsx`, so no live read can be refused
 * `unknown_segment`. The first is the default: the address omits it (`?status=` only for the others).
 */
export const SALES_ORDER_SEGMENTS = ['open', 'draft', 'fulfilled', 'cancelled'] as const;
export type SalesOrderSegment = (typeof SALES_ORDER_SEGMENTS)[number];
export const isSalesOrderSegment = (x: unknown): x is SalesOrderSegment => typeof x === 'string' && (SALES_ORDER_SEGMENTS as readonly string[]).includes(x);
