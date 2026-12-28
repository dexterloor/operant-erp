import type { PickList, SalesOrder, SalesOrderLine, UpdateSalesOrderInput } from '../api/sales';
import type { DeleteResult, EarlierUnknown, Forbidden, NotFound, RestoreResult, ServerError, SessionEnded, Unreachable } from '../results';

// The sales family's gate sets and pure decisions (b4-architecture.md Revision 14 R14-1 "Gate sets"). Pure: no read, no
// write, nothing kept between calls.

/**
 * The fulfil page's gate set, checked in this order before `isRecordId` and before any read (R14-1; owner notice N-12):
 * the pick read, then the item read (ST-4b "View items"). The item permission is still required here. The unit now comes with
 * the line; whether to drop it is a separate decision (SEC + FE-LEAD). Every link into the fulfil page is computed on the
 * server as `FULFIL_GATES.every(viewerMay)` (the queue row, and from S-2 "Pick list" and "Ship").
 */
export const FULFIL_GATES = ['GetPickList', 'GetItem'] as const;

/**
 * The order page's gate set (built from S-2): the back link's `order` target needs it AND the order page on disk (R14-3). The
 * item permission is still required here. The unit now comes with the line; whether to drop it is a separate decision (SEC +
 * FE-LEAD).
 */
export const ORDER_GATES = ['GetSalesOrder', 'GetItem'] as const;

/**
 * The shipment page's gate set (Shipments F-1a, D-3), checked in this order before `isRecordId` and before any read: the
 * shipment read, then the item read (ST-4b "View items"). The item permission is still required here. The unit now comes with
 * the line; whether to drop it is a separate decision (SEC + FE-LEAD). Every link to a shipment page is computed on the
 * server as `SHIPMENT_GATES.every(viewerMay)`, so no link leads to ST-4b.
 */
export const SHIPMENT_GATES = ['GetFulfilment', 'GetItem'] as const;

/** A served decimal that is zero (`0`, `0.000000`): the family's zero helper, `isNotReceived`'s twin. Nothing is computed. */
export function isZeroQuantity(served: string): boolean {
  return /^0+(\.0+)?$/.test(served.trim());
}

/** What the fulfil page says above the lines (UX key 20), decided by the served status and remainders only. */
export type PickListState = 'fulfilled' | 'cancelled' | 'no-bins' | 'pickable';

/** The order's state for the pick screen: fully shipped, cancelled, nothing pickable at its warehouse, or pickable. */
export function pickListState(list: { status: string; lines: readonly { quantity_outstanding: string; candidate_bins: readonly unknown[] }[] }): PickListState {
  if (list.status === 'fulfilled') return 'fulfilled';
  if (list.status === 'cancelled') return 'cancelled';
  const open = list.lines.filter((l) => !isZeroQuantity(l.quantity_outstanding));
  return open.length > 0 && open.every((l) => l.candidate_bins.length === 0) ? 'no-bins' : 'pickable';
}

/**
 * R14-2: the sales lists' sent search (`Paging.searchSent`). Trimmed, then upper-cased, then cut to `SEARCH_MAX` characters
 * (UX R1-3: 20; order numbers are 9 characters, so cutting never changes what matches). An empty result sends no `q`.
 */
export const SEARCH_MAX = 20;
export const salesSearchSent = (typed: string): string => typed.trim().toUpperCase().slice(0, SEARCH_MAX);

// ---------------------------------------------------------------------------------------------------------------------
// Sales S-1b: Ship from the pick list (s1b-ux-copy.md Revision 1 — FINAL; s1b-sec.md F-1…F-4; b4-architecture.md
// Revision 14 R14-6). The string tests, the one row bound, and the result kinds the page branches on.
// ---------------------------------------------------------------------------------------------------------------------

/**
 * sales-plan.md L-9 (sales-plan R1-3 D-3): at most this many filled rows in one shipment, the server's own bound
 * (`CreateFulfilmentInput.lines` `maxItems`). The one home of the figure: the client refusal and its sentence read it.
 */
export const MAXIMUM_FULFILMENT_LINES = 200;

/**
 * The zero rule (the `isNotReceived` twin): a Shipping-now box whose text, with surrounding spaces removed, is empty or
 * only zeros is NOT shipped and is not sent. A string test only: the client does no decimal arithmetic.
 */
export function isNotShipped(text: string): boolean {
  const t = text.trim();
  return t === '' || isZeroQuantity(t);
}

/** Key 21's format check, the server's own pattern (13 digits before the point, 6 after), on the trimmed text. */
export const SHIP_QUANTITY = /^\d{1,13}(\.\d{1,6})?$/;

/** An order goods can be shipped from: confirmed, or partly shipped (R1-1). */
export const isShippable = (status: string): boolean => status === 'confirmed' || status === 'partially_fulfilled';

/** One row the Ship form sends, in the request's order (the request index is the position here, receive M-6). */
export interface FulfilLineValues {
  sales_order_line_id: string;
  /** The box's text, trimmed (s1b final RED L-2: what passed the check is what is sent). */
  quantity: string;
  storage_location_id: string;
}

/** The browser `GetPickList` re-read after the write (SEC F-1): the list, a failure of any kind, or the order gone. */
export type PickListReread = { kind: 'ok'; list: PickList } | { kind: 'failed' } | { kind: 'not-found' };

/**
 * What the Ship action answers (s1b-ux-copy.md §R1-6). `recorded`: the 201's `fulfilment_number` ONLY (SEC F-3) and the
 * re-read. `over-shipped` (F1) and `short-on-hand` (F2): the line numbers the served text names by R1-3's anchored
 * patterns, as digit strings (null when it does not match), never the served text (SEC F-4). `warehouse-archived` (F3),
 * `location-refused` (F4: the REQUEST indexes, mapped to rows by the page), `stale` (any other 409, e.g. the order's
 * status moved) and `earlier-recorded` (an idempotency-key conflict): each with its re-read. `quantity-invalid`: the
 * request indexes of a served `not_a_positive_decimal`. `served`: F5, F7a, F7b, whose sentences render as served.
 * `unexplained`: every refusal the app cannot cause (REFUSED_WITHOUT_MESSAGE).
 */
export type FulfilResult =
  | { kind: 'recorded'; fulfilmentNumber: string; reread: PickListReread }
  | { kind: 'over-shipped'; lineNumbers: string[] | null; reread: PickListReread }
  | { kind: 'short-on-hand'; lineNumbers: string[] | null; reread: PickListReread }
  | { kind: 'warehouse-archived'; reread: PickListReread }
  | { kind: 'location-refused'; sentIndexes: string[]; reread: PickListReread }
  | { kind: 'stale'; reread: PickListReread }
  | { kind: 'earlier-recorded'; reread: PickListReread }
  | { kind: 'quantity-invalid'; sentIndexes: string[] }
  | { kind: 'nothing-to-ship' }
  | { kind: 'too-many-lines' }
  | { kind: 'served'; message: string }
  | { kind: 'unexplained' }
  | Forbidden
  | NotFound
  | SessionEnded
  | Unreachable
  | ServerError;

export type FulfilAction = (lines: readonly FulfilLineValues[]) => Promise<FulfilResult>;

// ---- Sales S-3: the new sales order page (sales-plan.md §1.3 R15/R16; s3-s2c-ux-copy.md Revision 1 — FINAL §2) ----

/**
 * The create page's own gates after `GetSalesOrder` (checked first: a creator who cannot open the order would land on ST-4b
 * right after the 201): the create itself, then the three reads its choices need. A missing one is answered by ST-4b naming
 * that operation's permission, never an empty choice. The list's create action needs all of `CREATE_ORDER_GATES` (§1c-1 M-2:
 * a link never leads to ST-4b).
 */
export const NEW_ORDER_GATES = ['CreateSalesOrder', 'ListCustomers', 'ListCustomerAddresses', 'ListWarehouses'] as const;
export const CREATE_ORDER_GATES = ['GetSalesOrder', ...NEW_ORDER_GATES] as const;

/** The three choices a 422 can point at, in screen order (focus goes to the first refused). */
export const NEW_ORDER_FIELDS = ['customer_id', 'ship_to_address_id', 'warehouse_id'] as const;
export type NewOrderField = (typeof NEW_ORDER_FIELDS)[number];

/** What the form sends: the three chosen ids and the chosen customer's served currency (PO D-6), never `lines`. */
export interface NewSalesOrderValues {
  customer_id: string;
  ship_to_address_id: string;
  warehouse_id: string;
  currency_code: string;
}

/**
 * The answer to one press of Create sales order. `invalid` names the refused choices by pointer (never a served sentence);
 * `refused` carries the served sentence only for the three rules F-3 shows (`message` null = `REFUSED_WITHOUT_MESSAGE`).
 */
export type NewSalesOrderResult =
  | { kind: 'created'; id: string; orderNumber: string }
  | { kind: 'invalid'; fields: NewOrderField[]; formErrors: boolean }
  | { kind: 'refused'; message: string | null }
  | Forbidden
  | NotFound
  | SessionEnded
  | Unreachable
  | ServerError;
export type NewSalesOrderAction = (values: NewSalesOrderValues) => Promise<NewSalesOrderResult>;

// ---- Sales S-4a: the draft order's header editor (s4a-fe-lead-confirms.md Revision 1 — FINAL; s4a-ux-copy.md Revision 1 —
// FINAL F-A…F-E) ----

/**
 * The editor's gate set (D-1): the write, then the three reads its fields need (S-3's create page uses the same reads). The
 * order page checks it only after ORDER_GATES passed and the first GetSalesOrder read says the order is a live draft. A
 * viewer failing it gets the S-2 read-only page, with no ST-4b (the editor is an extra on a page the viewer may already see).
 */
export const ORDER_EDIT_GATES = ['UpdateSalesOrder', 'ListCustomers', 'ListCustomerAddresses', 'ListWarehouses'] as const;

/** The editor's three fields in screen order after Customer (a 422's focus goes to the first refused: Change, Ship to, Warehouse). */
export const ORDER_HEADER_FIELDS = ['customer_id', 'ship_to_address_id', 'warehouse_id'] as const satisfies readonly (keyof UpdateSalesOrderInput & string)[];
export type OrderHeaderField = (typeof ORDER_HEADER_FIELDS)[number];
/** What the editor hands to Save: only the changed members (`changedFields`), never the kept ship-to copy (D-8). */
export type OrderHeaderChange = Pick<UpdateSalesOrderInput, OrderHeaderField>;

/**
 * One field a 422 refused, for a field the Save SENT (D-9; F-D): `unknown_reference` (the field's "gone" sentence), or
 * `required` at `/ship_to_address_id` when the body held `customer_id` (the server's rule; unreachable behind the client check).
 */
export interface RefusedHeaderField {
  field: OrderHeaderField;
  code: 'unknown_reference' | 'required';
}

/**
 * The answer to one press of Save (F-D, F-E; D-3, D-9). `saved` carries the 200 body (the page already committed the re-read,
 * or the body with its lines read again). `invalid` names the refused sent fields in field order; `formErrors` is set only
 * by a violation that names no field (a violation at an UNSENT field is dropped and sets nothing). `refused`: the editor's
 * banner under Not saved, choices kept — the served contention sentence, or `null` (REFUSED_WITHOUT_MESSAGE). After a 409:
 * `no-longer-draft` (a live non-draft reading, committed), `deleted-elsewhere` (a deleted reading, committed, whatever the
 * rule), `changed-since-loaded` (the not-draft or archived rule with a failed re-read; key 45 shows too).
 */
export type SalesOrderSaveResult =
  | { kind: 'saved'; order: SalesOrder }
  | { kind: 'invalid'; fields: RefusedHeaderField[]; formErrors: boolean }
  | { kind: 'refused'; message: string | null }
  | { kind: 'no-longer-draft'; order: SalesOrder }
  | { kind: 'deleted-elsewhere'; order: SalesOrder }
  | { kind: 'changed-since-loaded' }
  | Forbidden
  | NotFound
  | SessionEnded
  | Unreachable
  | ServerError;
export type SalesOrderSaveAction = (changes: OrderHeaderChange) => Promise<SalesOrderSaveResult>;

// ---- Sales S-4b1: adding and editing a draft order's lines (s4b-fe-lead-confirms.md Revision 1 — FINAL F-2; s4b-ux-copy.md
// Revision 1 — FINAL keys 56–59c) ----

/**
 * The line actions' gate sets (F-2 item 1), each decided on the server as `LINE_*_GATES.every(viewerMay)` only, never from
 * the lines read and never widened in the browser. Add line needs the item list its dialog reads; Save line needs only the
 * write. Independent of `ORDER_EDIT_GATES`. The browser shows each control while its flag holds, the committed order is a
 * live draft and the lines the section shows are `ok`.
 */
export const LINE_ADD_GATES = ['CreateSalesOrderLine', 'ListItems'] as const;
export const LINE_EDIT_GATES = ['UpdateSalesOrderLine'] as const;
/** S-4b2: Delete line and Restore line (with the Deleted lines section), decided on the server like the two above. */
export const LINE_DELETE_GATES = ['DeleteSalesOrderLine'] as const;
export const LINE_RESTORE_GATES = ['RestoreSalesOrderLine'] as const;

/** What Add line sends: the chosen item's id, the quantity and the unit price as typed (never trimmed). */
export interface AddSalesLineValues {
  inventory_item_id: string;
  quantity: string;
  unit_price: string;
}

/** A line box a 422 can point at (`/quantity`, `/unit_price`); `total` is `total_out_of_range` (said as `totalTooLarge`). */
export type LineBox = 'quantity' | 'unit_price';
export interface RefusedLineBox {
  field: LineBox;
  code: 'invalid' | 'total';
}

/** The S-4a kinds a line write's order re-read can answer with (F-0.1): the reading committed, named as Save's. */
export type LineStaleResult = { kind: 'no-longer-draft'; order: SalesOrder } | { kind: 'deleted-elsewhere'; order: SalesOrder } | { kind: 'changed-since-loaded' };

/**
 * The answer to one press of Add line (F-2 item 12's table). `added`: the 201's line number and SKU, with `listStale` when the
 * lines re-read failed. `earlier-added`: a key conflict on a live draft (`listStale` = the re-read failed). `item-gone`: a 422
 * `unknown_reference` at `/inventory_item_id`. `invalid`: the refused boxes by pointer, `formErrors` for any other violation.
 * `refused`: the served sentence for `numberRace` or contention, `null` otherwise. The lost answers (`unreachable`,
 * `server-error`) keep the key and re-read nothing.
 */
export type AddSalesLineResult =
  | { kind: 'added'; lineNumber: number; sku: string; listStale: boolean }
  | { kind: 'earlier-added'; listStale: boolean }
  | { kind: 'item-gone' }
  | { kind: 'invalid'; fields: RefusedLineBox[]; formErrors: boolean }
  | { kind: 'refused'; message: string | null }
  | LineStaleResult
  | Forbidden
  | SessionEnded
  | Unreachable
  | ServerError;
export type AddSalesLineAction = (values: AddSalesLineValues) => Promise<AddSalesLineResult>;

/** Save line's merge patch: only the changed boxes, as typed. */
export type SalesLineChange = Partial<Record<LineBox, string>>;

/**
 * The answer to one press of Save line (F-2 item 14's table). `saved`: the 200 body with the stamp of the re-read of the order
 * and its lines (`asOf`, BK-66), `orderStale` when the order could not be read (lines that could not are the section's own error). `line-changed`: the line was deleted when the PATCH arrived and is live in
 * the re-read. `line-gone`: absent from an ok re-read, a failed re-read after the archived rule, or a 404. `invalid`: by
 * pointer. `refused`: contention's served sentence, `null` otherwise.
 */
export type SaveSalesLineResult =
  | { kind: 'saved'; line: SalesOrderLine; asOf: number; orderStale: boolean }
  | { kind: 'line-changed' }
  | { kind: 'line-gone'; restorable: boolean }
  | { kind: 'invalid'; fields: RefusedLineBox[]; formErrors: boolean }
  | { kind: 'refused'; message: string | null }
  | LineStaleResult
  | Forbidden
  | SessionEnded
  | Unreachable
  | ServerError;
export type SaveSalesLineAction = (line: { id: string }, changes: SalesLineChange) => Promise<SaveSalesLineResult>;

/**
 * S-4b2 Delete line (F-3 item 2). `restorable` (never hard-coded true): the Deleted lines reading sent with this outcome is
 * ok and holds the line, and the page shows that section. `listStale`: the order read or the live lines read failed (a
 * deleted-lines failure alone keeps the plain sentence; that section shows its own failed state).
 */
export type SalesLineDeleteResult =
  | { kind: 'deleted'; restorable: boolean; listStale: boolean }
  | { kind: 'already-deleted'; restorable: boolean; listStale: boolean }
  | { kind: 'line-changed' }
  | { kind: 'refused'; message: string | null }
  | LineStaleResult
  | Forbidden
  | SessionEnded
  | Unreachable
  | ServerError;
export type SalesLineDeleteAction = (line: { id: string }) => Promise<SalesLineDeleteResult>;

/** S-4b2 Restore line (F-3 item 4). */
export type SalesLineRestoreResult =
  | { kind: 'restored'; listStale: boolean }
  | { kind: 'already-restored'; listStale: boolean }
  | { kind: 'number-taken' }
  | { kind: 'key-taken' }
  | { kind: 'total-too-large' }
  | { kind: 'item-deleted' }
  | { kind: 'refused'; message: string | null }
  | LineStaleResult
  | Forbidden
  | SessionEnded
  | Unreachable
  | ServerError;
export type SalesLineRestoreAction = (line: { id: string }) => Promise<SalesLineRestoreResult>;

// ---- Sales S-5b: Cancel order on a confirmed or partly shipped order's page (s5-fe-lead-design.md Revision 1 — FINAL F-1,
// F-4, F-6, with its "Final-check fixes applied" A-1, A-3; s5-ux-copy.md Revision 1 — FINAL F-2, F-4) ----

/**
 * Cancel order's gate set, decided on the server as `CANCEL_GATES.every(viewerMay)` only (permission-only); the browser adds
 * the committed status (a live confirmed or partly shipped order). Never on a draft: a draft is deleted, never cancelled
 * (UX D-1, IA L-8).
 */
export const CANCEL_GATES = ['CancelSalesOrder'] as const;

/** A live order that Cancel order is offered on: confirmed, or partly shipped (the purchasing `cancellable` twin). */
export const isCancellable = (order: { archived_at: string | null; status: string }): boolean => order.archived_at === null && (order.status === 'confirmed' || order.status === 'partially_fulfilled');

/**
 * What `salesOrderCancel` answers (F-4; A-1's Cancel rows). `cancelled`: a 200, after its stamped re-read was committed (or the
 * 200 body with a lines read for it); `shipped` is what the committed lines say — any non-zero shipped quantity → true, none →
 * false, no lines read ok → null (the page then falls back on the status held before the press). After the status guard's
 * 409 the cut re-reads and commits whatever it read: `already-cancelled` (a live cancelled reading, `shipped` as above; the
 * page decides between the repeat-press success path and the banner), `shipped-in-full` (a live fully shipped reading),
 * `source-status` (a live confirmed or partly shipped reading: nothing tells why, the press may be repeated),
 * `changed-since-loaded` (the re-read failed, a deleted reading, any other reading, or the archived rule). `contention`
 * carries its served sentence, and so does `reason-refused` (a 422 at `/reason`); no other is shown. `refused`: any other refusal
 * or 422, said in no words of its own.
 */
export type SalesOrderCancelResult =
  | { kind: 'cancelled'; shipped: boolean | null }
  | { kind: 'already-cancelled'; shipped: boolean | null }
  | { kind: 'shipped-in-full' }
  | { kind: 'source-status' }
  | { kind: 'changed-since-loaded' }
  | { kind: 'contention'; message: string }
  | { kind: 'reason-refused'; message: string }
  | { kind: 'refused' }
  | Forbidden
  | NotFound
  | SessionEnded
  | Unreachable
  | ServerError;

/** Cancel order with the Reason box's text as typed (`''` = none: the body is then `{}`). */
export type SalesOrderCancelAction = (reason: string) => Promise<SalesOrderCancelResult>;

/**
 * What `components/sales/CancelSalesOrderDialog` branches on (kinds only, never a code): the page turns every refusal into
 * `refused` with its sentence and whether it is final (Close only; the purchasing `refused` / `contention` split, carried as
 * a flag). `forbidden`, `reason-refused` (shown at the Reason box) and an interrupted request keep Cancel order.
 */
export type SalesOrderCancelDialogResult = { kind: 'cancelled' } | { kind: 'reason-refused'; message: string } | ({ kind: 'refused'; message: string; final: boolean } & EarlierUnknown) | (Forbidden & EarlierUnknown) | SessionEnded | Unreachable | ServerError;

// ---- Sales S-5a: Confirm order on a live draft's page (s5-fe-lead-design.md Revision 1 — FINAL F-1, F-3, F-4, F-6, with its
// "Final-check fixes applied" A-1…A-5; s5-ux-copy.md Revision 1 — FINAL F-2, F-4) ----

/**
 * Confirm order's gate set, decided on the server as `CONFIRM_GATES.every(viewerMay)` only (permission-only); the browser adds
 * the committed status (a live draft).
 */
export const CONFIRM_GATES = ['ConfirmSalesOrder'] as const;

/**
 * What the Add line row tells the page, for the Confirm dialog's first note (F-3 as amended by A-4, A-5): `'interrupted'`
 * from a lost Add answer until the row's next answer or an entry change; `'entries'` while an item is chosen or a box holds
 * text (not after an earlier-added answer until an entry changes); `'empty'` otherwise, and on unmount. It never blocks.
 */
export type AddLineState = 'empty' | 'entries' | 'interrupted';

/** A live order that Confirm order answers as landed (A-1's target): confirmed, partly shipped or fully shipped. */
export const isConfirmTarget = (order: { archived_at: string | null; status: string }): boolean => order.archived_at === null && (order.status === 'confirmed' || order.status === 'partially_fulfilled' || order.status === 'fulfilled');

/**
 * BK-66: the version a confirmation says was read. The page shows two things that can each be out of date, the order and its
 * lines, so it is the LOWER of the order's version and the one its lines were last read after (`linesVersion`): a version only
 * rises, so the lower is never newer than anything on screen. `linesVersion` is null when no lines were ever read: the order's
 * version alone. `undefined` = send none: an API that serves no version refuses the field.
 */
export function expectedVersion(order: SalesOrder, linesVersion: number | null): number | undefined {
  if (typeof order.version !== 'number') return undefined;
  return linesVersion !== null && linesVersion < order.version ? linesVersion : order.version;
}

/**
 * What `salesOrderConfirm` answers (F-4; A-1's Confirm rows). `confirmed`: a 200, with its body (61c compares the body, never
 * the re-read), after the stamped re-read was committed (or the 200 body with a lines read for it). After the status guard's
 * 409 the cut re-reads and commits whatever it read: `already-confirmed` (a live confirmed, partly or fully shipped reading,
 * carried: the page decides between the repeat-press success path and the banner), `cancelled-meanwhile` (a live cancelled
 * reading), `deleted-meanwhile` (a deleted reading, after the status guard or the archived rule), `source-status` (a live
 * draft: nothing tells why, the press may be repeated), `changed-since-loaded` (the re-read failed, the archived rule with a
 * live reading, or any reading not named). `no-lines` and `customer-deleted` are Confirm's two preconditions (no re-read in
 * the cut). `changed-since-read` (BK-66: the order or a line changed since the version sent) and `contention` carry the served
 * sentence, the only two shown. `refused`: any other refusal or a 422.
 */
export type SalesOrderConfirmResult =
  | { kind: 'confirmed'; order: SalesOrder }
  | { kind: 'already-confirmed'; order: SalesOrder }
  | { kind: 'cancelled-meanwhile'; order: SalesOrder }
  | { kind: 'deleted-meanwhile' }
  | { kind: 'source-status' }
  | { kind: 'changed-since-loaded' }
  | { kind: 'no-lines' }
  | { kind: 'customer-deleted' }
  | { kind: 'changed-since-read'; message: string }
  | { kind: 'contention'; message: string }
  | { kind: 'refused' }
  | Forbidden
  | NotFound
  | SessionEnded
  | Unreachable
  | ServerError;

/** Confirm what was read at this version (`expectedVersion`); `undefined` sends no body. */
export type SalesOrderConfirmAction = (version: number | undefined) => Promise<SalesOrderConfirmResult>;

/**
 * What `components/sales/ConfirmSalesOrderDialog` branches on (kinds only, never a code): the page turns every refusal into
 * `refused` with its sentence and whether it is final (Go back only). `forbidden` and an interrupted request keep Confirm order.
 * `unknown`: an earlier press's answer was lost and this one's says nothing about it, so the heading can't be "Not confirmed".
 */
export type SalesOrderConfirmDialogResult = { kind: 'confirmed' } | { kind: 'refused'; message: string; final: boolean; unknown?: boolean } | (Forbidden & { unknown?: boolean }) | SessionEnded | Unreachable | ServerError;

// ---- Sales S-6a: Restore order on a deleted draft's page (s6-fe-lead-design.md Revision 1 — FINAL R1-3, R1-4, with its
// "Final-check fixes applied"; s6-ux-copy.md Revision 1 — FINAL F-2, F-4) ----

/**
 * Restore order's gate set, decided on the server as `RESTORE_GATES.every(viewerMay)` only (permission-only, the code
 * `sales_order.delete`); the browser adds the committed state (a deleted draft), and the shared banner shows no button without it.
 */
export const RESTORE_GATES = ['RestoreSalesOrder'] as const;

/**
 * What the after-sentence needs (the shared banner's payload): the order number and, for a viewer shown Deleted lines, how
 * many lines that reading holds (a Restore line holder, a live draft, the reading ok); `null` when there is no such reading.
 */
export interface SalesOrderRestored {
  number: string;
  deletedLines: number | null;
}

/**
 * What `salesOrderRestore` answers (R1-4), in the shared banner's kinds. `restored`: a 200, after the stamped re-read was
 * committed (or the 200 body with a lines read for it); also a 409 "not archived" whose re-read reads live when an earlier
 * press on this page lost its answer. `already-live`: any other refusal whose re-read reads live (its message is always
 * empty: the family's own sentence is spoken). `refused`: the order is still deleted, or its re-read failed; its served
 * message is never passed on, except contention's and the deleted-item rule's (BK-62); the page builds any other sentence by
 * rule. 403, 404 and a lost answer as answered.
 */
export type SalesOrderRestoreOutcome = RestoreResult<SalesOrderRestored>;

/** Restore order (no body). */
export type SalesOrderRestoreAction = () => Promise<SalesOrderRestoreOutcome>;

// ---- Sales S-6b: Delete order on a live draft's page (s6-fe-lead-design.md Revision 1 — FINAL R1-3, R1-4, R1-6, with its
// "Final-check fixes applied"; s6-ux-copy.md Revision 1 — FINAL F-3, F-4) ----

/**
 * Delete order's gate set, decided on the server as `DELETE_GATES.every(viewerMay)` only (permission-only, the code
 * `sales_order.delete`, the same as Restore order's); the browser adds the committed state (a live draft, not deleted here).
 */
export const DELETE_GATES = ['DeleteSalesOrder'] as const;

/**
 * What `salesOrderDelete` answers (R1-4): the shared dialog's kinds, plus four the page turns into a final refusal in its own
 * words. `already-deleted`: a 409 "archived" whose re-read reads deleted, with no earlier lost answer on this page (with
 * one, the cut answers `deleted`). `deleted-and-restored`: a 409 "archived" whose re-read reads a live draft.
 * `no-longer-draft`: a refusal whose re-read reads a live order that is not a draft (its status names the sentence).
 * `changed-since-loaded`: a stale refusal whose re-read failed: "not a draft" whatever the flag, "archived" with no earlier
 * lost answer.
 */
export type SalesOrderDeleteOutcome = DeleteResult | { kind: 'already-deleted' } | { kind: 'deleted-and-restored' } | { kind: 'no-longer-draft'; order: SalesOrder } | { kind: 'changed-since-loaded' };

/** Delete order (no body). */
export type SalesOrderDeleteAction = () => Promise<SalesOrderDeleteOutcome>;
