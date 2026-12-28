// Hand-mirrored from `backend/src/Modules/Purchasing/ApiResource/` (served schemas `PurchaseOrder`, `PurchaseOrderLine`,
// `NamedReference`, `ActorReference` in `contracts/openapi.json`). Checked both ways by C-1
// (`test/contract/wireParity.test.ts`; names only). This file imports nothing (A-18). Wire field names stay snake_case,
// as served. Purchase orders PO-1 mirrors the three shapes the list and the read-only order page read
// (purchase-orders-plan.md §3; Revision 10 R10-2: one `purchasing` family for the order and receipt folders); each later
// commit adds the input it first sends; GR-1 adds `GoodsReceipt` and its inline references (read only). It also holds the
// served enum of `ListPurchaseOrders`' `status` parameter (the list's segments, Revision 10 R10-1), so copy may name them
// (copy imports only lib/api).

/** `PurchaseOrder.supplier` / `.warehouse` (served `NamedReference`, PC-15 display fields): the record's id and name. */
export interface NamedReference {
  id: string;
  name: string;
}

/** `PurchaseOrder.created_by` (served `ActorReference`): who raised the order (O-4: visible to `purchase_order.view`). */
export interface ActorReference {
  id: string;
  display_name: string;
}

/**
 * `GetPurchaseOrder` / `ListPurchaseOrders` item. `status` is served as an enum of five values (BK-37, `3e335ce`), typed
 * here as a string and labelled from `copy/purchasing.ts`, whose keys the C-1 test holds equal to the served enum; a value
 * the server adds later renders as served. `total_amount` is a decimal string (scale 4), never a number (QR-1; rendered
 * by `lib/format/money.ts`). `ordered_at` is null until approved, and on an order cancelled as a draft; `expected_at` is
 * the buyer's one date for the order, or null.
 */
export interface PurchaseOrder {
  id: string;
  order_number: string;
  status: string;
  supplier: NamedReference;
  warehouse: NamedReference;
  currency_code: string;
  total_amount: string;
  ordered_at: string | null;
  expected_at: string | null;
  created_by: ActorReference | null;
  archived_at: string | null;
  /** Rises whenever the order or one of its lines changes, by one or more. An approval sends the version that was read (`expectedVersion`). `isPurchaseOrder` doesn't check it: an older API serves none. */
  version: number;
}

/** `PurchaseOrderLine.inventory_item` (served inline, no component): the item's id, SKU and name. No unit here: the line carries it (BK-33). */
export interface PurchaseOrderItemReference {
  id: string;
  sku: string;
  name: string;
}

/**
 * One order line (served `PurchaseOrderLine`, the item of `ListPurchaseOrderLines`). The three quantities are decimal
 * strings (scale 6, rendered by `lib/format/quantity.ts`) and `unit_cost` a decimal string (scale 4, `lib/format/money.ts`
 * in the order's currency): never numbers. `quantity_outstanding` is served as ordered − received with no status clause,
 * so on a cancelled order it is what was never received (D-3: relabelled, never recomputed).
 */
export interface PurchaseOrderLine {
  id: string;
  line_number: number;
  inventory_item: PurchaseOrderItemReference;
  quantity: string;
  quantity_received: string;
  quantity_outstanding: string;
  unit_cost: string;
  archived_at: string | null;
  /**
   * The line's unit, which its three quantities are in and `unit_cost` is the price of one of (BK-33, `bc5a4a2`; one of the
   * served `UnitsOfMeasure` codes, never null; the item's current unit, which cannot change once a line names the item —
   * BK-24). From PO-4b (final RED L-11; po-4b-ux-unit.md) the order page's Unit column and each edit box's suffix read it
   * from the same served line as the row's numbers: the List, or a line Save's 200 body (never an earlier read). Never sent.
   */
  unit_of_measure_code: string;
}

/** `GoodsReceipt.purchase_order` (served inline; GR-1): the order a receipt was recorded against, by id and number. */
export interface GoodsReceiptOrderReference {
  id: string;
  order_number: string;
}

/** `GoodsReceipt.lines[].purchase_order_line` (served inline): the order line a receipt line received, by id and number. */
export interface GoodsReceiptOrderLineReference {
  id: string;
  line_number: number;
}

/** `GoodsReceipt.lines[].storage_location` (served inline): the location received into, by id and code (no warehouse id). */
export interface GoodsReceiptLocationReference {
  id: string;
  code: string;
}

/**
 * One line of a goods receipt (served inline in `GoodsReceipt.lines`). `quantity` is a decimal string (scale 6, rendered by
 * `lib/format/quantity.ts`), never a number. The item reference is the order line's `{id, sku, name}` shape (no unit on
 * it, owner Q-A); the line's own `unit_of_measure_code` is served since BK-33 (`bc5a4a2`), and from PO-4b the receipt page's
 * Unit column reads it (final RED L-11; po-4b-ux-unit.md). No cost is served on a receipt.
 */
export interface GoodsReceiptLine {
  id: string;
  purchase_order_line: GoodsReceiptOrderLineReference;
  inventory_item: PurchaseOrderItemReference;
  quantity: string;
  storage_location: GoodsReceiptLocationReference;
  /** The unit `quantity` is in (BK-33; a served `UnitsOfMeasure` code, never null). Mirrored at the merge of `bc5a4a2`. */
  unit_of_measure_code: string;
}

/**
 * `GetGoodsReceipt` / `ListGoodsReceipts` item (GR-1; Revision 10 R10-2: the same `purchasing` family). Deletion class
 * `none`: no `archived_at` is served and a receipt is never changed (IA L-5a). `received_by` is nullable (API-O-33, PC-11
 * (4a)); `received_at` an RFC 3339 instant.
 */
export interface GoodsReceipt {
  id: string;
  receipt_number: string;
  received_at: string;
  purchase_order: GoodsReceiptOrderReference;
  received_by: ActorReference | null;
  lines: GoodsReceiptLine[];
}

/**
 * The live segments of `ListPurchaseOrders` (the `status` query parameter's served enum; IA TB-4; UX B-1), in the order
 * of the segment control. Held equal to the served enum by `test/wired/purchase-orders-list.test.tsx`, so no live read
 * can be refused `unknown_segment`. The first is the default: the address omits it (`?status=` only for the others).
 */
export const PURCHASE_ORDER_SEGMENTS = ['open', 'draft', 'received', 'cancelled'] as const;
export type PurchaseOrderSegment = (typeof PURCHASE_ORDER_SEGMENTS)[number];
export const isPurchaseOrderSegment = (x: unknown): x is PurchaseOrderSegment => typeof x === 'string' && (PURCHASE_ORDER_SEGMENTS as readonly string[]).includes(x);

/** One member of `CreatePurchaseOrderInput.lines` (served inline). Sent only by an order started from the reorder suggestions. */
export interface CreatePurchaseOrderNestedLine {
  inventory_item_id: string;
  quantity: string;
  unit_cost: string;
}

/**
 * `CreatePurchaseOrder`'s body (served `PurchaseOrder.CreatePurchaseOrderInput`; PO-3). The create page sends
 * `supplier_id`, `warehouse_id`, `currency_code` = the chosen supplier's served code (PO D-5 (a)) and, when a day was chosen,
 * `expected_at` = noon UTC of that day (`lib/format/dates.ts`). `lines` only when the order starts from a supplier's reorder
 * suggestions; otherwise never: the draft is created header-first and its lines are added on its page (plan §2.4; a
 * `lines: []` would be refused by the server's minimum of one).
 */
export interface CreatePurchaseOrderInput {
  supplier_id: string;
  warehouse_id: string;
  currency_code?: string | null;
  expected_at?: string | null;
  lines?: CreatePurchaseOrderNestedLine[] | null;
}

/**
 * `UpdatePurchaseOrder`'s body (served `PurchaseOrder.UpdatePurchaseOrderInput.jsonMergePatch`; PO-4a). Mirrored whole so
 * C-1's names-both-ways check holds; the draft's header editor sends the changed ones of `warehouse_id` and `expected_at` (`null` clears it):
 * never `supplier_id` (the supplier is never changed in the app, PO D-6). No
 * `currency_code` is served: an order's currency is fixed at create.
 */
export interface UpdatePurchaseOrderInput {
  supplier_id?: string;
  warehouse_id?: string;
  expected_at?: string | null;
}

/**
 * `CreatePurchaseOrderLine`'s body (served `PurchaseOrderLine.CreatePurchaseOrderLineInput`; PO-5). The new line row sends
 * exactly these three members: the chosen catalogue entry's item id, and the quantity and unit cost as typed (QR-1: strings,
 * never numbers). No line number (the server mints it) and no lead time (snapshotted from the catalogue by the server).
 */
export interface CreatePurchaseOrderLineInput {
  inventory_item_id: string;
  quantity: string;
  unit_cost: string;
}

/**
 * `UpdatePurchaseOrderLine`'s body (served `PurchaseOrderLine.UpdatePurchaseOrderLineInput.jsonMergePatch`; PO-4b). A line's
 * row sends exactly its changed members, as typed (QR-1: strings, never numbers); an untouched one is never sent. The item
 * and the unit are not in it: a different item is a new line (Delete line + Add line), and a line's unit is its item's.
 */
export interface UpdatePurchaseOrderLineInput {
  quantity?: string;
  unit_cost?: string;
}

/**
 * `CancelPurchaseOrder`'s body (served `PurchaseOrder.CancelPurchaseOrderInput`; PO-7; the body is required). The reason
 * dialog sends `{}` when the Reason box is empty and `{ reason }` exactly as typed otherwise (the server trims, and a blank
 * reason is none there: `PurchaseOrderCancellation::reason()`). `null` is never sent. At most 500 characters after trimming;
 * the server refuses more.
 */
export interface CancelPurchaseOrderInput {
  reason?: string | null;
}

/**
 * `ChangePurchaseOrderExpectedDate`'s body: the day as noon UTC, or null for none, and the version of the order it was chosen
 * against. Both are required.
 */
export interface ChangePurchaseOrderExpectedDateInput {
  expected_at: string | null;
  expected_version: number;
}

/**
 * `ApprovePurchaseOrder`'s body (served `PurchaseOrder.ApprovePurchaseOrderInput`; PO-8; the body is required, `{}` allowed).
 * Absent `expected_at` keeps the order's date; a value sets it; `null` clears it (`ApprovePurchaseOrderInput.php`). The confirm
 * dialog shows the date and never sends it. It sends `expected_version`: the version of
 * the order and lines on screen when it opened (`expectedVersion`, BK-40), so an approval of anything newer is refused. Left out,
 * nothing is checked.
 */
export interface ApprovePurchaseOrderInput {
  expected_at?: string | null;
  expected_version?: number;
}

/** One line of `CreateGoodsReceipt`'s body (served `GoodsReceipt.CreateGoodsReceiptInput.lines[]`; GR-2): one per order line received. */
export interface CreateGoodsReceiptLineInput {
  purchase_order_line_id: string;
  quantity: string;
  storage_location_id: string;
}

/**
 * `CreateGoodsReceipt`'s body (served `GoodsReceipt.CreateGoodsReceiptInput`; GR-2). The receive page never sends
 * `received_at` (no received-date field, UX E-1 S-9): the server records the time it is received.
 */
export interface CreateGoodsReceiptInput {
  lines: CreateGoodsReceiptLineInput[];
  received_at?: string | null;
}

/**
 * The purchase-order refusal rules the family branches on (UX D-2: a status refusal is matched by rule code, the page
 * re-reads and says what it found). `notDraft` (`PurchaseOrderWriter::refuseUnlessDraft`, P9): an edit of an order that
 * is no longer a draft. `notListed` (PO-5, plan L1, `PurchaseOrderWriter::insertLineInside`): the order's supplier has no
 * catalogue entry for the item any more, so the new line row reads the catalogue again. `illegalTransition` (PO-7, plan
 * C2): `PurchaseOrder::cancel()`'s status guard (`IllegalTransition::RULE` on the `purchase_order` table) — cancelled or
 * received in full elsewhere; from PO-8 also `place()`'s (plan A2: approved, or cancelled, elsewhere). `approverIsCreator`
 * (PO-8, plan A1, `PurchaseOrderDutySeparation`): DSoD-1 on Approve, checked by the server before the status guard, so the
 * page re-reads after it too (po-8-red.md L-1). `lineArchived` (PO-4b, po-4b-red.md L-4: `PurchaseOrderWriter::updateLine`'s
 * refusal for a deleted line): a line Save refused with it whose re-read shows the line live again says UX D-2's changed-since
 * sentence, never "archived" over a live row. GR-2: `overReceived` (R1, `GoodsReceiptWriter` step 5: the request would
 * take a line past what was ordered — usually too much entered, sometimes another receipt first) re-reads the lines, keeps
 * typed values (X-15) and is shown in the client's words (N-19), never the served sentence; `onHandFits` (R3) is shown in
 * the client's words (final RED M-1), never the served detail. Compared in `lib/purchasing/wired.ts` (convention; not
 * pinned — the roles precedent; po-4a-red.md L-4). `archived` (Delete) and `notArchived` (Restore purchase order): after a press
 * whose answer was lost, these say that press may have done it (FE-R58).
 */
export const PURCHASE_ORDER_REFUSAL = { notDraft: 'purchase_order.is_editable_only_while_draft', notListed: 'purchase_order_line.supplier_lists_the_item', illegalTransition: 'purchase_order.status_transition_is_legal', changedSinceRead: 'purchase_order.changed_since_read', awaitingDelivery: 'purchase_order.is_awaiting_delivery', approverIsCreator: 'purchase_order.approver_is_not_the_creator', lineNotArchived: 'purchase_order_line.is_not_archived', lineArchived: 'purchase_order_line.is_archived', overReceived: 'purchase_order_line.is_not_over_received', onHandFits: 'stock_level.on_hand_fits', archived: 'purchase_order.is_archived', notArchived: 'purchase_order.is_not_archived' } as const;
