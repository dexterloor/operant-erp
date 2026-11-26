// Hand-mirrored from the served schemas `PickQueueEntryCollection.items[]` (ListPickQueueEntries) and `PickList`
// (GetPickList) in `contracts/openapi.json`. Checked both ways by C-1 (`test/contract/wireParity.test.ts`; names only).
// This file imports nothing (b4-architecture.md Revision 14 R14-1; A-18). Wire field names stay snake_case, as served.
// Sales S-1a reads only: the pick queue and one order's pick list. No money is served on either (R14-4, PC-9).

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
