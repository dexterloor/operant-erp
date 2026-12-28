// Hand-mirrored from the served schemas `PickQueueEntryCollection.items[]` (ListPickQueueEntries), `PickList`
// (GetPickList), `Fulfilment` and `Fulfilment.CreateFulfilmentInput` (CreateFulfilment; from Shipments F-1a also
// GetFulfilment, and `FulfilmentCollection` for ListFulfilments), and from S-2 `SalesOrder` and
// `SalesOrderLine` (ListSalesOrders, GetSalesOrder, ListSalesOrderLines), and from S-3 `SalesOrder.CreateSalesOrderInput` (CreateSalesOrder), and from S-4a `SalesOrder.UpdateSalesOrderInput.jsonMergePatch` (UpdateSalesOrder), and from Invoices F-2a `Invoice` (GetInvoice; ListInvoices' item), `InvoiceCollection` (ListInvoices) and `InvoiceLineCollection` with its item (ListInvoiceLines), in `contracts/openapi.json`. Checked both ways by C-1 (`test/contract/wireParity.test.ts`; names only).
// This file imports nothing (b4-architecture.md Revision 14 R14-1; A-18). Wire field names stay snake_case, as served.
// Sales S-1a reads the pick queue and one order's pick list; S-1b ships from the pick list. No money is served on any of
// them (R14-4, PC-9). Sales S-2 reads the orders and their lines, which DO carry money (a total, a unit price), rendered
// only by the S-2 pages through `renderMoney` (R14-5).
// From S-3 it also holds three subset read types of other families' items (`SalesCustomerChoice`, `SalesCustomerAddress`,
// `SalesWarehouseChoice`; R14-1: a sales file imports no other family's type). They are not in C-1: each loader validates
// exactly the members it reads.

/** A reference served inline by id and name: the warehouse on a sales document (BK-48 N-5). */
export interface SalesNamedReference {
  id: string;
  name: string;
}

/** The customer on a sales document, served inline by id, code and name (BK-48); shown as `{code} — {name}` (S-2c). */
export interface SalesCustomerReference {
  id: string;
  code: string;
  name: string;
}

/** `ListPickQueueEntries` item: an open order waiting to be picked (the fifth PC-9 exception's columns, nothing more). */
export interface PickQueueEntry {
  id: string;
  order_number: string;
  /** `confirmed` or `partially_fulfilled` (the served enum). */
  status: string;
  ordered_at: string;
  customer: SalesCustomerReference;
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
  /** The item's current unit code, served on every pick line beside the item reference, never inside it (BK-49). */
  unit_of_measure_code: string;
  candidate_bins: PickListBin[];
}

/** `GetPickList`: one order as the pick screen reads it. */
export interface PickList {
  id: string;
  order_number: string;
  status: string;
  customer: SalesCustomerReference;
  warehouse: SalesNamedReference;
  ship_to_line: string;
  ship_to_city: string;
  ship_to_postal_code: string;
  ship_to_country_code: string;
  lines: PickListLine[];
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

/** `Fulfilment.sales_order`: the order a shipment was made against, by id and number. */
export interface FulfilmentOrderReference {
  id: string;
  order_number: string;
}

/** `Fulfilment.lines[]`: one row of a shipment, one per order line and location. `quantity` is a decimal string (QR-1). */
export interface FulfilmentLine {
  id: string;
  sales_order_line: { id: string; line_number: number };
  inventory_item: { id: string; sku: string; name: string };
  quantity: string;
  storage_location: { id: string; code: string };
  /** The item's current unit code, served on every shipment line beside the item reference, never inside it (BK-49). */
  unit_of_measure_code: string;
}

/**
 * A shipment (`Fulfilment`): `CreateFulfilment`'s 201, `GetFulfilment`, and the item of `ListFulfilments`. Shipments F-1a types
 * its members for the register and the shipment page; the Ship action still keeps `fulfilment_number` alone and drops the
 * rest (SEC s1b F-3, held by `ship-sec.test.ts`'s own text). No money is served on it; each line carries its item's unit (BK-49).
 */
export interface Fulfilment {
  id: string;
  fulfilment_number: string;
  shipped_at: string;
  sales_order: FulfilmentOrderReference;
  /** Who recorded the shipment; never null (unlike a goods receipt's `received_by`). */
  shipped_by: SalesActorReference;
  lines: FulfilmentLine[];
  /** Whom the shipment went to: the order's customer (BK-53). Always served now; absent only from an older API. */
  customer?: SalesCustomerReference;
  /** Where the goods left from: the shipment's own warehouse (BK-53). Always served now; absent only from an older API. */
  warehouse?: SalesNamedReference;
}

/** `ListFulfilments`' answer: one page of shipments. */
export interface FulfilmentCollection {
  items: Fulfilment[];
  next_cursor: string | null;
  previous_cursor: string | null;
  tenant_has_rows: boolean;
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
  customer: SalesCustomerReference;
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
  /** Moves whenever the order or one of its lines changes (BK-66). Compare for equality with the server's only; never shown. */
  version: number;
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
  /** The item's current unit code, served on every order line beside the item reference, never inside it (BK-49). */
  unit_of_measure_code: string;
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

// ---- Sales S-3: the new sales order page ----

/**
 * One line of `CreateSalesOrder`'s optional nested lines (served `SalesOrder.CreateSalesOrderInput.lines[]`), never sent there
 * from the app; from S-4b1 also Add line's body (served `SalesOrderLine.CreateSalesOrderLineInput`, the same three members),
 * the quantity and the unit price as typed.
 */
export interface CreateSalesOrderLineInput {
  inventory_item_id: string;
  quantity: string;
  unit_price: string;
}

/**
 * `CreateSalesOrder`'s body (served `SalesOrder.CreateSalesOrderInput`). The app sends the chosen customer, its chosen
 * shipping address, the chosen warehouse and the chosen customer's served currency (PO D-6), copied by name; never `lines`
 * (lines are added on the order's page; the server refuses an empty list).
 */
export interface CreateSalesOrderInput {
  customer_id: string;
  warehouse_id: string;
  ship_to_address_id: string;
  currency_code?: string | null;
  lines?: CreateSalesOrderLineInput[] | null;
}

/** A customer as the sales choice list reads it (`ListCustomers` items, the fields the choice shows and the body copies). */
export interface SalesCustomerChoice {
  id: string;
  code: string;
  name: string;
  currency_code: string;
  archived_at: string | null;
}

/** A customer address as the ship-to select reads it (`ListCustomerAddresses` items); only `kind: 'shipping'` is offered. */
export interface SalesCustomerAddress {
  id: string;
  kind: string;
  line: string;
  city: string;
  postal_code: string;
  country_code: string;
}

/** A warehouse as the warehouse select reads it (`ListWarehouses` items, live view). */
export interface SalesWarehouseChoice {
  id: string;
  code: string;
  name: string;
}

/**
 * The `CreateSalesOrder` refusal rules whose served sentence is shown under Not created (s3-s2c-ux-copy.md Revision 1 —
 * FINAL F-3), chosen by rule, never by text. The platform's contention rule is compared through `PLATFORM_REFUSAL`. Any
 * other refusal shows the generic sentence.
 */
export const SALES_ORDER_CREATE_REFUSAL = {
  numberRace: 'sales_order.order_number_is_unique_per_workspace',
  numbersExhausted: 'sales_order.number_series_is_exhausted',
} as const;

// ---- Sales S-4a: the draft order's header editor ----

/**
 * `UpdateSalesOrder`'s body (served `SalesOrder.UpdateSalesOrderInput.jsonMergePatch`, a merge patch of three uuid strings,
 * `additionalProperties: false`). The editor sends only the changed members (`changedFields`); the kept ship-to copy is never
 * sent, neither as `''` nor as `null` (s4a-fe-lead-confirms.md D-8).
 */
export interface UpdateSalesOrderInput {
  customer_id?: string;
  ship_to_address_id?: string;
  warehouse_id?: string;
}

/**
 * The `UpdateSalesOrder` refusal rules the Save compares (s4a-ux-copy.md Revision 1 — FINAL F-E; s4a-fe-lead-confirms.md
 * D-3), chosen by code, never by text, and only after the re-read: a failed re-read turns either into the changed-since
 * sentence. `archived` repeats `FULFILMENT_REFUSAL.orderArchived`'s served code on purpose (two names, one code). The
 * platform's contention rule is compared through `PLATFORM_REFUSAL`.
 */
export const SALES_ORDER_REFUSAL = {
  notDraft: 'sales_order.is_editable_only_while_draft',
  archived: 'sales_order.is_archived',
} as const;

// ---- Sales S-4b1: adding and editing a draft order's lines ----

/**
 * `UpdateSalesOrderLine`'s body (served `SalesOrderLine.UpdateSalesOrderLineInput.jsonMergePatch`): only the changed boxes,
 * as typed. The item is never sent (a line's item cannot change).
 */
export interface UpdateSalesOrderLineInput {
  quantity?: string;
  unit_price?: string;
}

/**
 * An item as the new line's item choice dialog reads it (`ListItems` items, live view): the four members the dialog shows
 * and the line sends. A sales subset type (R14-1: the suppliers `ItemChoice` is not reused); the loader validates it.
 */
export interface SalesItemChoice {
  id: string;
  sku: string;
  name: string;
  unit_of_measure_code: string;
}

/**
 * The line write refusal rules the line actions compare (s4b-fe-lead-confirms.md F-2 item 17), by code, never by text, and
 * only in `lib/sales/wired.ts`. `lineArchived`: the line was deleted when the write arrived (Save line re-reads to tell
 * deleted from deleted-and-restored). `numberRace`: Add line lost the line-number race; its served sentence renders.
 */
export const SALES_ORDER_LINE_REFUSAL = {
  lineArchived: 'sales_order_line.is_archived',
  numberRace: 'sales_order_line.line_number_is_unique_per_order',
  /** S-4b2 (Restore line): the line is live, so there is nothing to restore. */
  lineNotArchived: 'sales_order_line.is_not_archived',
  numberTaken: 'sales_order_line.line_number_is_taken_by_a_live_line',
  keyTaken: 'sales_order_line.retry_key_is_held_by_a_live_line',
  restoreTotal: 'sales_order.total_would_exceed_the_limit_on_restore',
} as const;

// ---- Sales S-5: the order's transitions on its page (s5-fe-lead-design.md Revision 1 — FINAL F-4; "Final-check fixes applied" A-1) ----

/**
 * `CancelSalesOrder`'s body (served `SalesOrder.CancelSalesOrderInput`; S-5b; the body is required). The reason dialog sends
 * `{}` when the Reason box is empty and `{ reason }` exactly as typed otherwise (the server trims, and a blank reason is none
 * there: `SalesOrderCancellation`). `null` is never sent. At most 500 characters after trimming; the server refuses more. The purchasing
 * `CancelPurchaseOrderInput` twin.
 */
export interface CancelSalesOrderInput {
  reason?: string | null;
}

/**
 * `ConfirmSalesOrder`'s body (served `SalesOrder.ConfirmSalesOrderInput`; optional, as is its one field). `expected_version` is the
 * version of the order and lines on screen when the dialog opened (`expectedVersion`, BK-66): a confirmation of anything
 * newer is refused (`changedSinceRead`). With no body nothing is checked.
 */
export interface ConfirmSalesOrderInput {
  expected_version?: number;
}

/**
 * The rules the transitions compare, by code, never by text, in `lib/sales/wired.ts` (`salesOrderCancel`,
 * `salesOrderConfirm`) and, for `customerArchived` only, by the order page's Restore wrapper (S-6a, its sentence chosen by operation). `illegalTransition` is the status guard (`SalesOrder::cancel()` / `confirm()`,
 * `guard:sales_order.status`): after it the cut re-reads and commits whatever it read, and the reading decides what is said.
 * Sales S-5a adds Confirm's two preconditions (`SalesOrder::confirm()`): `noLiveLine` (an empty draft) and `customerArchived`
 * (the customer was deleted). BK-66 adds `changedSinceRead` (the order or a line changed since the version sent), the one rule
 * here whose served sentence is shown. `SALES_ORDER_REFUSAL.archived` is reused, not repeated.
 */
export const SALES_ORDER_TRANSITION_REFUSAL = {
  illegalTransition: 'sales_order.status_transition_is_legal',
  noLiveLine: 'sales_order.has_a_live_line',
  customerArchived: 'sales_order.customer_is_live',
  changedSinceRead: 'sales_order.changed_since_read',
} as const;

// ---- Sales S-6a: Restore order (s6-fe-lead-design.md Revision 1 — FINAL R1-3) ----

/**
 * The `RestoreSalesOrder` refusal rules the page names by code, never by text (`SalesOrderWriter`'s restore path), in source
 * order: the order is live (`notArchived`, after which the cut re-reads), its warehouse is deleted (`warehouseArchived`),
 * the three collisions a restore can meet, and an item on the order is deleted (`itemArchived`, BK-62; `RestoreSalesOrderLine`
 * answers it too, where the page has its own sentence). The customer rule is `SALES_ORDER_TRANSITION_REFUSAL.customerArchived`,
 * reused, not repeated: one code from two operations, so its sentence is chosen by operation. The served sentence is never
 * shown, except `itemArchived`'s on an order: only the server knows which items are deleted.
 */
export const SALES_ORDER_RESTORE_REFUSAL = {
  notArchived: 'sales_order.is_not_archived',
  warehouseArchived: 'sales_order.warehouse_is_live',
  orderKeyHeld: 'sales_order.retry_key_is_held_by_a_live_order',
  lineKeyHeld: 'sales_order.line_retry_key_is_held_by_another_order',
  lineNumberTaken: 'sales_order.line_number_is_taken_on_this_order',
  itemArchived: 'sales_order.item_is_live',
} as const;

// ---- Invoices F-2a: the invoices register and the read-only invoice page (f2-fe-lead-design.md D-14) ----

/** `Invoice.fulfilment`: the shipment an invoice bills, by id and number. */
export interface InvoiceShipmentReference {
  id: string;
  fulfilment_number: string;
}

/**
 * An invoice (`Invoice`): `GetInvoice` and the item of `ListInvoices`. Amounts are decimal strings in `currency_code`, never
 * computed on the client; `status` is a served enum (BK-55: `issued`, `paid`, `overdue`, `void`), read only through
 * `invoiceStatusKey()`. `amount_due` is served as zero on a paid and on a void invoice (BK-56). `paid_at` and `paid_by` are
 * null until a payment is recorded. No sales order and no issuer are served.
 */
export interface Invoice {
  id: string;
  invoice_number: string;
  status: string;
  total_amount: string;
  currency_code: string;
  issued_at: string;
  due_at: string;
  paid_at: string | null;
  /** Who recorded the payment, or null while unpaid. */
  paid_by: SalesActorReference | null;
  fulfilment: InvoiceShipmentReference;
  customer: SalesCustomerReference;
  amount_credited: string;
  amount_due: string;
  credited_in_full: boolean;
  /** FE-R46: a payment on it was reversed at least once, whatever followed. Read only through `hadReversedPayment`: `isInvoice` doesn't check it, an older API serves none. */
  payment_ever_reversed?: boolean;
  /** BK-69: rises whenever the invoice changes. A payment or a reversal sends the version that was read (`expectedInvoiceVersion`). `isInvoice` doesn't check it: an older API serves none. */
  version?: number;
}

/** `ListInvoices`' answer: one page of invoices. */
export interface InvoiceCollection {
  items: Invoice[];
  next_cursor: string | null;
  previous_cursor: string | null;
  tenant_has_rows: boolean;
}

/** `InvoiceLine.fulfilment_line`: the shipment line billed, with its order line, item and shipped quantity. */
export interface InvoiceShipmentLine {
  id: string;
  sales_order_line: { id: string; line_number: number };
  inventory_item: { id: string; sku: string; name: string };
  quantity: string;
}

/**
 * One invoice line (`InvoiceLineCollection.items[]`, ListInvoiceLines). Quantities and amounts are decimal strings. The line
 * carries its item's unit (BK-54), and `isInvoiceLine` requires it (R23-1's rule): the invoice page shows
 * every quantity with it (R26-1).
 */
export interface InvoiceLine {
  id: string;
  fulfilment_line: InvoiceShipmentLine;
  inventory_item: { id: string; sku: string; name: string };
  quantity_billed: string;
  unit_price: string;
  amount_billed: string;
  quantity_credited: string;
  amount_credited: string;
  /** The item's current unit code, beside the item reference and never inside it (BK-54). */
  unit_of_measure_code: string;
}

/** `ListInvoiceLines`' answer: every line of one invoice (bounded: the cursors are always null). */
export interface InvoiceLineCollection {
  items: InvoiceLine[];
  next_cursor: string | null;
  previous_cursor: string | null;
  tenant_has_rows: boolean;
}

// ---- Invoices F-2b: Issue invoice on the shipment page (f2-fe-lead-design.md D-6 as replaced by Revision 1 R-3 and FA-1) ----

/**
 * `IssueInvoice`'s 409 rules (backend `InvoiceIssuer.php`), the codes the Issue action maps by rule (Revision 1 H-3): four to
 * the page's own sentences, two (the numbering refusals) rendered as served, and the already-invoiced refusal, whose number
 * the page takes from its own re-read and never from the served text (R-14). The platform's contention rule is compared
 * through `PLATFORM_REFUSAL`. Any other refusal says nothing of its own.
 */
export const INVOICE_ISSUE_REFUSAL = {
  alreadyInvoiced: 'invoice.fulfilment_is_not_already_invoiced',
  termsUnusable: 'invoice.payment_terms_are_usable',
  nothingToBill: 'invoice.fulfilment_has_something_to_bill',
  negativeTotal: 'invoice.total_is_not_negative',
  totalTooLarge: 'invoice.total_fits',
  numbersExhausted: 'invoice.number_series_is_exhausted',
  numberRace: 'invoice.invoice_number_is_unique_per_workspace',
} as const;

// ---- Invoices F-2c: Record payment and Reverse payment on the invoice page (f2-fe-lead-design.md D-8 as replaced by
// Revision 1 R-3, D-11, D-12, FA-2) ----

/**
 * `PayInvoice`'s body (`Invoice.PayInvoiceInput`). Every member is served and optional. Record payment never sends `paid_at`
 * (D-12: the server records the payment at its own time, so no date field and no zone). It sends `{}` exactly unless the payer
 * ticked the pay-past box (Credit family F-3e, D-14): then exactly `{acknowledged_return_ids: [...every listed id]}`. Either way
 * `expected_version` is added when the API serves a version (BK-69): the invoice's when the window opened, so a payment on
 * anything newer is refused. Left out, the server doesn't check, and an older API refuses the field.
 */
export interface PayInvoiceInput {
  paid_at?: string | null;
  acknowledged_return_ids?: string[] | null;
  expected_version?: number;
}

/** `ReverseInvoicePayment`'s body (`Invoice.ReverseInvoicePaymentInput`): the reason, required, sent exactly as typed; `expected_version` as in `PayInvoiceInput`. */
export interface ReverseInvoicePaymentInput {
  reason: string;
  expected_version?: number;
}

/**
 * The rules Record payment and Reverse payment compare, by code, never by text, in `lib/sales/wired.ts` (`invoicePay`,
 * `invoiceReverse`; backend `InvoicePayment.php`, `InvoicePaymentReversal.php`, `Invoice::assertPayable()` /
 * `reversePayment()`). `illegalTransition` is the status guard (`IllegalTransition::RULE` under the `invoice` prefix): after it
 * the action re-reads `GetInvoice` and the reading decides what is said. The next four are said in UX's words, never the
 * served text (Revision 1 H-3; the uncredited-return detail carries return ids and an API field name). `errorReturn` is
 * reachable from F-3e (a ticked list holding a return recorded in error): UX's `waitingError` naming the one such listed
 * return, else its served sentence. `paidAfterIssue` (and a 422 `in_the_future`) stay unreachable: no date is ever sent.
 * `changedSinceRead` (BK-69) answers an `expected_version` that is no longer the invoice's, straight after the status guard; its
 * served sentence is shown.
 */
export const INVOICE_PAYMENT_REFUSAL = {
  illegalTransition: 'invoice.status_transition_is_legal',
  hasAnAmountDue: 'invoice.has_an_amount_due',
  uncreditedReturn: 'invoice.has_no_uncredited_return',
  errorReturn: 'invoice.error_return_cannot_be_acknowledged',
  paidAfterIssue: 'invoice.paid_after_issue',
  notTheRecorder: 'invoice.reverser_is_not_the_recorder',
  changedSinceRead: 'invoice.changed_since_read',
} as const;

// ---- Invoices F-2d: Void invoice on the invoice page (f2-fe-lead-design.md D-8 as replaced by Revision 1 R-3; FA-2) ----

/**
 * `VoidInvoice`'s body (served `Invoice.VoidInvoiceInput`; `reason` required, no length served — SEC's cap is owed). The
 * dialog sends `{ reason }` exactly as typed, and only when it is not blank (the server trims and refuses a blank one with a
 * 422 at `/reason`, `InvoiceVoiding.php` step 4). No Idempotency-Key: a repeat is refused by the status guard.
 */
export interface VoidInvoiceInput {
  reason: string;
}

/**
 * `VoidInvoice`'s 409 rules (backend `InvoiceVoiding.php`), compared by code, never by text, in `lib/sales/wired.ts`
 * (`invoiceVoid`): `illegalTransition` is the status guard (`Invoice::void()`, the platform's `status_transition_is_legal`
 * with the table prefix), after which the cut re-reads and the reading decides what is said; `credited` is V2-R-17 (any
 * credit note); `paymentReversed` is B′ (a payment was ever reversed and the caller has no owner marker). The served
 * sentences are never shown (UX key 85: the page's own words, by rule).
 */
export const INVOICE_VOID_REFUSAL = {
  illegalTransition: 'invoice.status_transition_is_legal',
  credited: 'invoice.is_not_credited',
  paymentReversed: 'invoice.is_not_payment_reversed',
} as const;

// ---- Credit family F-3c: the credit-note register, the read-only credit-note page and the credit-note sections on the return
// and invoice pages (f3-fe-lead-design.md D-11, D-12, D-13, D-16). Amounts and quantities stay decimal strings; the client does
// no arithmetic. Amounts render only through `renderMoney`, on credit-note and invoice surfaces (R17-2).

/** One credit-note line's shipment line (`CreditNote.lines[].fulfilment_line`): the shipped line it credits, as shipped. */
export interface CreditNoteShipmentLine {
  id: string;
  sales_order_line: { id: string; line_number: number };
  inventory_item: { id: string; sku: string; name: string };
  quantity: string;
}

/**
 * One credit-note line (`CreditNote.lines[]`). `quantity` is what this line credits; `amount` is money in the note's currency.
 * `return_decisions` is served for an adjustment's lines and never rendered (F3-R1), so it is optional and opaque here.
 */
export interface CreditNoteLine {
  id: string;
  fulfilment_line: CreditNoteShipmentLine;
  inventory_item: { id: string; sku: string; name: string };
  quantity: string;
  amount: string;
  /** The item's current unit code, served on every credit-note line beside the item reference (BK-57). */
  unit_of_measure_code: string;
  return_decisions?: unknown[];
}

/**
 * A credit note (`CreditNote`): `GetCreditNote` and the item of `ListCreditNotes`, both gated on `invoice.view`. `reason` is a
 * served enum (BK-59), read only through `creditReasonKey()`. `sales_return` is null for a credit made without a return.
 */
export interface CreditNote {
  id: string;
  credit_note_number: string;
  reason: string;
  invoice: { id: string; invoice_number: string };
  sales_return: { id: string; sales_return_number: string } | null;
  currency_code: string;
  total_amount: string;
  issued_at: string;
  issued_by: SalesActorReference;
  lines: CreditNoteLine[];
  /** Whose credit note it is: the shipment's order's customer (BK-68). Always served now; absent only from an older API. */
  customer?: SalesCustomerReference;
}

/** One line of `IssueCreditNote`'s body (`CreditNote.IssueCreditNoteInput.lines[]`): a shipped line and the quantity credited on it. */
export interface IssueCreditNoteLineInput {
  fulfilment_line_id: string;
  quantity: string;
}

/**
 * `IssueCreditNote`'s body (`CreditNote.IssueCreditNoteInput`), sent from F-3d to `/invoices/{credit_target.id}/credit-notes`:
 * the one reason the web app sends (`goods_returned`), the return, and each line whose served `quantity_creditable` is not
 * `0.000000`, with that quantity as served (FP-2; never computed).
 */
export interface IssueCreditNoteInput {
  reason: 'goods_returned';
  sales_return_id: string;
  lines: IssueCreditNoteLineInput[];
}

/**
 * The `IssueCreditNote` refusal rules the return page branches on (f3-ux-copy.md key 100 with R1-1 and RF-3; F-3d). Chosen by
 * rule, never by the served text. Only `numbersExhausted`, `numberRace` and contention render as served; the rest take the
 * page's own words (unit-less quantities, a line number counted in the request, a remedy that pushes toward the final route: §4.2).
 */
export const CREDIT_NOTE_ISSUE_REFUSAL = {
  notPaid: 'invoice.is_not_paid',
  notVoid: 'invoice.is_not_void',
  againstThisInvoice: 'credit_note.return_is_against_this_invoice',
  withinReturned: 'credit_note.quantity_within_returned',
  withinBilled: 'credit_note.quantity_within_billed',
  lineIsCreditable: 'credit_note.line_is_creditable',
  amountIsPositive: 'credit_note.amount_is_positive',
  decisionOwed: 'credit_note.adjustment_decision_owed',
  numbersExhausted: 'credit_note.number_series_is_exhausted',
  numberRace: 'credit_note.credit_note_number_is_unique_per_workspace',
} as const;

/**
 * `IssueAdjustmentCreditNote`'s body (`CreditNote.IssueAdjustmentCreditNoteInput`): a credit without a return. Only the shipped lines
 * with a quantity typed, as typed. `acknowledged_return_ids` holds the returns whose goods were confirmed to be different; it is
 * left out when there are none.
 */
export interface IssueAdjustmentCreditNoteInput {
  reason: 'damaged_goods_kept' | 'short_shipped';
  lines: IssueCreditNoteLineInput[];
  acknowledged_return_ids?: string[];
}

/**
 * The `IssueAdjustmentCreditNote` refusal rules the credit page branches on, by rule and never by the served text. Only the two
 * numbering rules and contention show their served sentence. `errorReturnTicked` can't be caused from the page, which offers no box for
 * a return recorded by mistake.
 */
export const ADJUSTMENT_CREDIT_REFUSAL = {
  notPaid: 'invoice.is_not_paid',
  notVoid: 'invoice.is_not_void',
  notPaymentReversed: 'invoice.is_not_payment_reversed',
  withinBilled: 'credit_note.quantity_within_billed',
  lineIsCreditable: 'credit_note.line_is_creditable',
  amountIsPositive: 'credit_note.amount_is_positive',
  withinPendingReturns: 'credit_note.adjustment_within_pending_returns',
  noPendingReturn: 'credit_note.has_no_pending_return',
  errorReturnTicked: 'credit_note.error_return_cannot_be_acknowledged',
  distinctNeedsTheOwner: 'adjustment_decision.distinct_needs_the_owner',
  numbersExhausted: 'credit_note.number_series_is_exhausted',
  numberRace: 'credit_note.credit_note_number_is_unique_per_workspace',
} as const;

/** `ListCreditNotes`' answer: one page of credit notes. */
export interface CreditNoteCollection {
  items: CreditNote[];
  next_cursor: string | null;
  previous_cursor: string | null;
  tenant_has_rows: boolean;
}

// ---- Credit family F-3a: the returns register, the read-only return page and the shipment page's Returns section
// (f3-fe-lead-design.md D-16). Quantities stay decimal strings; the client does no decimal arithmetic.

/**
 * One return line's shipment line (`SalesReturn.lines[].fulfilment_line`): the shipped line it brings back, with its order
 * line, item and the bin it was picked from.
 */
export interface SalesReturnShipmentLine {
  id: string;
  sales_order_line: { id: string; line_number: number };
  inventory_item: { id: string; sku: string; name: string };
  storage_location: { id: string; code: string };
}

/**
 * One credit without a return that may cover goods on a return line, not decided yet (`SalesReturn.lines[].undecided_adjustments[]`).
 * `id` is the credit note's line: it is what `credit_note_line_id` sends. `shipped_from` is where the credited units left from.
 * `quantity_at_most` is always above zero: the most that can be recorded as the same goods. The most of two entries is never
 * added up. `quantity_at_least` is what is proven to be the same for this pair alone: above zero, `distinct` is refused; at
 * `0.000000` it still can be, because of other pairs.
 */
export interface UndecidedAdjustment {
  id: string;
  credit_note: { id: string; credit_note_number: string };
  reason: string;
  shipped_from: { id: string; code: string };
  quantity_at_most: string;
  quantity_at_least: string;
}

/**
 * One recorded decision (`SalesReturn.lines[].adjustment_decisions[]`), oldest first. `kind`: `same` (with a quantity),
 * `distinct`, or `reversal` (names the decision it undoes). `shipped_from`: always
 * served now; absent only from an older API.
 */
export interface AdjustmentDecision {
  id: string;
  credit_note: { id: string; credit_note_number: string };
  shipped_from?: { id: string; code: string };
  kind: string;
  quantity: string | null;
  reverses_decision_id: string | null;
  recorded_by: SalesActorReference;
  recorded_at: string;
}

/**
 * `CreateAdjustmentDecision`'s body (`SalesReturn.CreateAdjustmentDecisionInput`). `same`: both line ids and the quantity.
 * `distinct`: both line ids and no quantity. `reversal`: the decision it undoes and the returns somebody confirmed.
 */
export interface CreateAdjustmentDecisionInput {
  kind: 'same' | 'distinct' | 'reversal';
  sales_return_line_id?: string;
  credit_note_line_id?: string;
  quantity?: string;
  reverses_decision_id?: string;
  acknowledged_return_ids?: string[];
}

/** The `CreateAdjustmentDecision` refusal rules the return page branches on. Chosen by rule, never by the served text. */
export const ADJUSTMENT_DECISION_REFUSAL = {
  withinReturned: 'adjustment_decision.within_returned',
  withinAdjusted: 'adjustment_decision.within_adjusted',
  distinctNeedsTheOwner: 'adjustment_decision.distinct_needs_the_owner',
  distinctIsImpossible: 'adjustment_decision.distinct_is_impossible',
  alreadyDecided: 'adjustment_decision.already_decided',
  nothingToDecide: 'adjustment_decision.nothing_to_decide',
  againstThisInvoice: 'adjustment_decision.return_is_against_this_invoice',
  invoiceVoided: 'invoice.is_not_void',
  reversalNeedsTheOwner: 'adjustment_decision.reversal_needs_the_owner',
  alreadyReversed: 'adjustment_decision.already_reversed',
  reversesADecision: 'adjustment_decision.reverses_a_decision',
  unmasksACreditedReturn: 'adjustment_decision.reversal_unmasks_a_credited_return',
} as const;

/**
 * One return line (`SalesReturn.lines[]`). `quantity_creditable`, `quantity_covered_by_adjustment`, `adjustment_decisions` and
 * `undecided_adjustments` are served to `invoice.view` holders only, so they are optional here. `undecided_adjustments` is also
 * absent from an older API; `[]` means the line owes no decision.
 */
export interface SalesReturnLine {
  id: string;
  fulfilment_line: SalesReturnShipmentLine;
  inventory_item: { id: string; sku: string; name: string };
  quantity: string;
  storage_location: { id: string; code: string };
  quantity_credited: string;
  /** The item's current unit code, served on every return line beside the item reference (BK-57). */
  unit_of_measure_code: string;
  /**
   * What `IssueCreditNote` takes for this line now, served to `invoice.view` holders only (BK-58): a scale-6 decimal string,
   * `0.000000` when the line credits nothing now. Sent as served, never computed (FP-2).
   */
  quantity_creditable?: string;
  quantity_covered_by_adjustment?: string;
  adjustment_decisions?: AdjustmentDecision[];
  undecided_adjustments?: UndecidedAdjustment[];
}

/**
 * A sales return (`SalesReturn`): `GetSalesReturn` and the item of `ListSalesReturns`. `reason` is a served enum (BK-59), read
 * only through `returnReasonKey()`. `invoice` is the stamp (null until invoiced); `credit_target` is non-null exactly when the
 * return is creditable now. `credit_blocked_by_payment` and `adjustment_decision_owed` are served to `invoice.view` holders
 * only, so they are optional; the credit state is read only through `returnCreditKey()`.
 */
export interface SalesReturn {
  id: string;
  sales_return_number: string;
  reason: string;
  returned_at: string;
  fulfilment: { id: string; fulfilment_number: string };
  invoice: { id: string; invoice_number: string } | null;
  credit_target: { id: string; invoice_number: string } | null;
  deducts: boolean;
  credit_blocked_by_payment?: boolean;
  adjustment_decision_owed?: boolean;
  recorded_by: SalesActorReference;
  created_at: string;
  lines: SalesReturnLine[];
  /** Whose return it is: the shipment's order's customer (BK-68). Always served now; absent only from an older API. */
  customer?: SalesCustomerReference;
}

/** `ListSalesReturns`' answer: one page of returns. */
export interface SalesReturnCollection {
  items: SalesReturn[];
  next_cursor: string | null;
  previous_cursor: string | null;
  tenant_has_rows: boolean;
}

/** One line of `CreateSalesReturn`'s body (`SalesReturn.CreateSalesReturnInput.lines[]`); sent from F-3b. */
export interface CreateSalesReturnLineInput {
  fulfilment_line_id: string;
  quantity: string;
  storage_location_id?: string | null;
}

/** `CreateSalesReturn`'s body (`SalesReturn.CreateSalesReturnInput`); sent from F-3b. */
export interface CreateSalesReturnInput {
  reason: string;
  returned_at?: string | null;
  lines: CreateSalesReturnLineInput[];
}

/**
 * The `CreateSalesReturn` refusal rules the Record return page branches on (f3-ux-copy.md key 96 with FC-3; F-3b). Chosen by
 * rule, never by the served text. `errorReturnsToOrigin` and `quantityWithinShipped` are said in the page's own words (their
 * served sentences carry a line number counted in the request or unit-less quantities); `recordedInErrorInvoiced` in the page's words too.
 * The rest in `SALES_RETURN_SERVED_RULES` render as served.
 */
export const SALES_RETURN_REFUSAL = {
  quantityWithinShipped: 'sales_return.quantity_within_shipped',
  recordedInErrorInvoiced: 'sales_return.recorded_in_error_before_invoice',
  errorReturnsToOrigin: 'sales_return.error_returns_to_its_bin',
  originBinIsLive: 'sales_return.origin_bin_is_live',
  warehouseIsLive: 'warehouse.is_live',
  onHandFits: 'stock_level.on_hand_fits',
  numbersExhausted: 'sales_return.number_series_is_exhausted',
  numberRace: 'sales_return.sales_return_number_is_unique_per_workspace',
  /** A 422 code on `/lines/n/quantity`, not a 409 rule: the summed quantity is larger than a stock level can hold. */
  returnedQuantityFits: 'stock_level.returned_quantity_fits',
} as const;

/** F-3b (b4-architecture.md R17-1 / R17-3 (d), AC-4): a warehouse as the Record return page's bin walk reads it (`Warehouse`, narrowed). */
export interface ReturnWarehouse {
  id: string;
  name: string;
}

/** F-3b (AC-4): a location the Record return page offers (`StorageLocation`, narrowed to its id, code and kind). */
export interface ReturnBin {
  id: string;
  code: string;
  kind: string;
}
