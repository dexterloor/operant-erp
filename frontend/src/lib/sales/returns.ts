import type { AdjustmentDecision, CreateAdjustmentDecisionInput, CreateSalesReturnInput, CreateSalesReturnLineInput, FulfilmentLine, IssueCreditNoteInput, ReturnBin, ReturnWarehouse, SalesReturn, SalesReturnLine, UndecidedAdjustment } from '../api/sales';
import { pageQuery, type PageRequest, type Read, type ReadFailure } from '../bff/reads';
import { readCreditNotesPage } from './creditNotes';

// Credit family F-3a (f3-fe-lead-design.md D-4, D-5, D-6 as replaced by Revision 1 R-3, D-9, D-16; §5.1): the returns
// register's, the return page's and the shipment page's Returns section's gate sets, reads and the two label keys, pure, over
// the transport they are given (b4-architecture.md Revision 14 R14-1). Money-free (R17-3): a return carries no amount, and
// this file never reaches the money helper.

/** The register's gate (`sales_return.view`), checked in its page file before any read; the nav item's operation already. */
export const RETURNS_LIST_GATE = 'ListSalesReturns';

/**
 * The return page's gate set (D-5), checked before `isRecordId` and before any read. `GetItem` is NOT in it: it
 * decides only whether an item is a link; the units come with the lines (R27-1). Every link to a return page is
 * computed on the server as `RETURN_GATES.every(viewerMay)`.
 */
export const RETURN_GATES = ['GetSalesReturn'] as const;

/**
 * The Record a return page's gate set (D-8, F-3b), checked in its page file in this order before `isRecordId` and before any
 * read: the write, the shipment it returns from, and the item read. The item permission is still required here. The unit now
 * comes with the line; whether to drop it is a separate decision (SEC + FE-LEAD). The shipment page's *Record return* link
 * is `RECORD_RETURN_GATES.every(viewerMay)`, decided on the server.
 */
export const RECORD_RETURN_GATES = ['CreateSalesReturn', 'GetFulfilment', 'GetItem'] as const;

/** The six served reasons (`CreateSalesReturnInput.reason`'s enum, in order; test 3). */
export const RETURN_REASONS = ['damaged_in_transit', 'wrong_item_shipped', 'defective', 'no_longer_wanted', 'other', 'recorded_in_error'] as const;
export type ReturnReason = (typeof RETURN_REASONS)[number];
export type ReturnReasonKey = ReturnReason | 'unknown';

/** D-16: a served reason's label key; any other served string is `unknown`, which renders as served (fail visible). */
export const returnReasonKey = (reason: string): ReturnReasonKey => ((RETURN_REASONS as readonly string[]).includes(reason) ? (reason as ReturnReason) : 'unknown');

/** What a return's credit label says (key 91). */
export type ReturnCreditKey = 'decisionOwed' | 'deducted' | 'blockedByPayment' | 'toCredit' | 'notOpen';

/**
 * R-3 (replaces D-6): one credit label per return, from served fields only, in this order. `adjustment_decision_owed` and
 * `credit_blocked_by_payment` are served to `invoice.view` holders only, so anyone else reads `toCredit` or `notOpen` for such
 * a return. No arithmetic, no date compare. `decisionOwed` and `deducted` cannot coexist on served data (their relative
 * order is untested, FP-11).
 */
export function returnCreditKey(r: { adjustment_decision_owed?: boolean; deducts: boolean; credit_blocked_by_payment?: boolean; credit_target: unknown }): ReturnCreditKey {
  if (r.adjustment_decision_owed === true) return 'decisionOwed';
  if (r.deducts === true) return 'deducted';
  if (r.credit_blocked_by_payment === true) return 'blockedByPayment';
  if (r.credit_target !== null) return 'toCredit';
  return 'notOpen';
}

/**
 * D-4: the register's views (R10-1, a segment control over non-exclusive filters; no sentence may say a return is in exactly
 * one view), each one served filter with its own value, or none for *All* (the default). `matched` is the owner's review list: the
 * returns with a decision *Already credited* that hasn't been undone.
 */
export const RETURN_VIEWS = [
  { key: 'all', filter: null },
  { key: 'creditable', filter: 'creditable', value: 'true' },
  { key: 'deducts', filter: 'deducts', value: 'true' },
  { key: 'blocked', filter: 'credit_blocked_by_payment', value: 'true' },
  { key: 'decision', filter: 'adjustment_decision_owed', value: 'true' },
  { key: 'matched', filter: 'adjustment_decided', value: 'same' },
] as const;
export type ReturnView = (typeof RETURN_VIEWS)[number]['key'];
export const isReturnView = (s: unknown): s is ReturnView => typeof s === 'string' && RETURN_VIEWS.some((v) => v.key === s);

/** The views whose filter the server refuses without `invoice.view`. */
const INVOICE_VIEWS: readonly ReturnView[] = ['blocked', 'decision', 'matched'];
/** The views a viewer is offered: *Invoice already paid*, *Decision needed* and *Recorded as already credited* only when the server page computed `viewerMay('ListInvoices')`. */
export const returnViewsFor = (canSeePaymentBlock: boolean) => RETURN_VIEWS.filter((v) => canSeePaymentBlock || !INVOICE_VIEWS.includes(v.key));

/**
 * The view the register's address names (`?status=`, the shared segment address `useSegmentAddress` writes), or *All*; a view
 * the viewer is not offered is never sent (never a 422).
 */
export function addressedReturnView(query: Readonly<Record<string, string | string[] | undefined>>, canSeePaymentBlock: boolean): ReturnView {
  const v = query.status;
  return typeof v === 'string' && returnViewsFor(canSeePaymentBlock).some((x) => x.key === v) ? (v as ReturnView) : 'all';
}

const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object';
const isCursor = (x: unknown): x is string | null => x === null || typeof x === 'string';
const isRef = (x: unknown, key: string): boolean => isObject(x) && typeof x.id === 'string' && typeof x[key] === 'string';
const isItemRef = (x: unknown): boolean => isObject(x) && typeof x.id === 'string' && typeof x.sku === 'string' && typeof x.name === 'string';
const isCustomer = (x: unknown): boolean => isObject(x) && typeof x.id === 'string' && typeof x.code === 'string' && typeof x.name === 'string';
const isOptionalBool = (x: unknown): boolean => x === undefined || typeof x === 'boolean';

const isUndecided = (x: unknown): x is UndecidedAdjustment =>
  isObject(x) &&
  typeof x.id === 'string' &&
  isRef(x.credit_note, 'credit_note_number') &&
  typeof x.reason === 'string' &&
  isRef(x.shipped_from, 'code') &&
  typeof x.quantity_at_most === 'string' &&
  typeof x.quantity_at_least === 'string';

const isDecision = (x: unknown): x is AdjustmentDecision =>
  isObject(x) &&
  typeof x.id === 'string' &&
  isRef(x.credit_note, 'credit_note_number') &&
  (x.shipped_from === undefined || isRef(x.shipped_from, 'code')) &&
  typeof x.kind === 'string' &&
  (x.quantity === null || typeof x.quantity === 'string') &&
  (x.reverses_decision_id === null || typeof x.reverses_decision_id === 'string') &&
  isRef(x.recorded_by, 'display_name') &&
  typeof x.recorded_at === 'string';

const isOptionalListOf = (x: unknown, each: (y: unknown) => boolean): boolean => x === undefined || (Array.isArray(x) && x.every(each));

const isReturnLine = (x: unknown): x is SalesReturnLine =>
  isObject(x) &&
  typeof x.id === 'string' &&
  isObject(x.fulfilment_line) &&
  typeof x.fulfilment_line.id === 'string' &&
  isObject(x.fulfilment_line.sales_order_line) &&
  typeof x.fulfilment_line.sales_order_line.id === 'string' &&
  Number.isInteger(x.fulfilment_line.sales_order_line.line_number) &&
  isItemRef(x.inventory_item) &&
  typeof x.quantity === 'string' &&
  isRef(x.storage_location, 'code') &&
  typeof x.quantity_credited === 'string' &&
  // The line's own unit (BK-57; R27-1): a line without it fails the read.
  typeof x.unit_of_measure_code === 'string' &&
  // BK-58: served to invoice.view holders only, so optional.
  (x.quantity_creditable === undefined || typeof x.quantity_creditable === 'string') &&
  (x.quantity_covered_by_adjustment === undefined || typeof x.quantity_covered_by_adjustment === 'string') &&
  // Served, each must be whole: a decision made from half a row could credit the same goods twice.
  isOptionalListOf(x.adjustment_decisions, isDecision) &&
  isOptionalListOf(x.undecided_adjustments, isUndecided);

/** The served return, every member the pages read checked (quantities as strings, QR-1). */
export const isSalesReturn = (x: unknown): x is SalesReturn =>
  isObject(x) &&
  typeof x.id === 'string' &&
  typeof x.sales_return_number === 'string' &&
  typeof x.reason === 'string' &&
  typeof x.returned_at === 'string' &&
  isRef(x.fulfilment, 'fulfilment_number') &&
  (x.invoice === null || isRef(x.invoice, 'invoice_number')) &&
  (x.credit_target === null || isRef(x.credit_target, 'invoice_number')) &&
  typeof x.deducts === 'boolean' &&
  isOptionalBool(x.credit_blocked_by_payment) &&
  isOptionalBool(x.adjustment_decision_owed) &&
  isRef(x.recorded_by, 'display_name') &&
  typeof x.created_at === 'string' &&
  Array.isArray(x.lines) &&
  x.lines.every(isReturnLine) &&
  // An older API serves no customer, and the return is still readable without one. Served, it must be whole.
  (x.customer === undefined || isCustomer(x.customer));

export type ReturnsLoad =
  | { readonly kind: 'ok'; readonly items: SalesReturn[]; readonly nextCursor: string | null; readonly previousCursor: string | null; readonly tenantHasRows: boolean }
  | { readonly kind: ReadFailure };
export type SalesReturnLoad = { readonly kind: 'ok'; readonly salesReturn: SalesReturn } | { readonly kind: ReadFailure };

async function readReturnsPage(read: Read, query: URLSearchParams, signal: AbortSignal | undefined): Promise<ReturnsLoad> {
  const a = await read('ListSalesReturns', { query, signal });
  if (a.kind !== 'ok') return a;
  const body = a.body as { items?: unknown; next_cursor?: unknown; previous_cursor?: unknown; tenant_has_rows?: unknown } | null;
  const items = body?.items;
  if (!Array.isArray(items) || !items.every(isSalesReturn) || !isCursor(body?.next_cursor) || !isCursor(body?.previous_cursor) || typeof body?.tenant_has_rows !== 'boolean') {
    return { kind: 'server-error' };
  }
  return { kind: 'ok', items, nextCursor: body.next_cursor, previousCursor: body.previous_cursor, tenantHasRows: body.tenant_has_rows };
}

/** What `ListSalesReturns` sends: the one place its query is built, for a page of rows and for the view's file (csv-export-design.md §3). */
export function returnsQuery(page: PageRequest, view: ReturnView): URLSearchParams {
  const v = RETURN_VIEWS.find((x) => x.key === view);
  return pageQuery(false, page, undefined, v === undefined || v.filter === null ? undefined : { name: v.filter, value: v.value });
}

/**
 * `ListSalesReturns`: one page of one view for a search and a cursor, its query built only by `pageQuery(false, page,
 * undefined, filter)` with the view's one filter and its value as the fixed one, or none for *All*. Never `sort` (the server's one
 * order: newest number first), never `limit`, at most one cursor, `q` only when not empty.
 */
export async function loadReturns(read: Read, page: PageRequest, signal: AbortSignal | undefined, view: ReturnView): Promise<ReturnsLoad> {
  return readReturnsPage(read, returnsQuery(page, view), signal);
}

/** `GetSalesReturn`: the return page's one document read. */
export async function loadSalesReturn(read: Read, id: string, signal?: AbortSignal): Promise<SalesReturnLoad> {
  const a = await read('GetSalesReturn', { params: { id }, signal });
  if (a.kind !== 'ok') return a;
  return isSalesReturn(a.body) ? { kind: 'ok', salesReturn: a.body } : { kind: 'server-error' };
}

// ---- The shipment page's Returns section (D-9; RECONCILE R-19): a row crosses with number, date, reason and credit key only.

/** A row of the shipment page's Returns section as it crosses to the client. No invoice, no bin, no quantity, no money. */
export type ShipmentReturnRow = {
  readonly id: string;
  readonly number: string;
  readonly returnedAt: string;
  readonly reason: string;
  readonly creditKey: ReturnCreditKey;
};
export type ShipmentReturnsLoad =
  | { readonly kind: 'ok'; readonly items: ShipmentReturnRow[]; readonly nextCursor: string | null; readonly previousCursor: string | null; readonly tenantHasRows: boolean }
  | { readonly kind: ReadFailure };

/** The section's row: the served return cut to what the section shows (the R16-4 (b) shape). Nothing else crosses. */
export const toShipmentReturnRow = (r: SalesReturn): ShipmentReturnRow => ({ id: r.id, number: r.sales_return_number, returnedAt: r.returned_at, reason: r.reason, creditKey: returnCreditKey(r) });

/**
 * `ListSalesReturns?fulfilment_id=`: one page of one shipment's returns, the shipment as the one fixed filter (no view, no
 * search, never `sort` or `limit`, at most one cursor). Every row is cut to a `ShipmentReturnRow` here, before anything
 * reaches the shipment page.
 */
export async function loadShipmentReturns(read: Read, fulfilmentId: string, page: PageRequest, signal?: AbortSignal): Promise<ShipmentReturnsLoad> {
  const a = await readReturnsPage(read, pageQuery(false, { q: '', cursor: page.cursor }, undefined, { name: 'fulfilment_id', value: fulfilmentId }), signal);
  if (a.kind !== 'ok') return a;
  return { ...a, items: a.items.map(toShipmentReturnRow) };
}

// ---- Credit family F-3b: Record a return (f3-fe-lead-design.md D-8 as replaced by R-4, R-5, FP-8, AC-1 as replaced by AC-8,
// AC-9, AC-13; b4-architecture.md Revision 17 R17-3 (d), R17-5). Money-free: nothing here reads or passes an amount.

/** D-8: the server's own quantity shape (`SalesReturnWriter::QUANTITY`), checked on the trimmed text before any request. */
export const RETURN_QUANTITY = /^\d{1,13}(\.\d{1,6})?$/;
/** D-8: a well-shaped quantity that is all zeros (`0`, `0.000`), refused with its own sentence: a pattern, never arithmetic. */
export const isAllZeros = (quantity: string): boolean => /^0+(\.0+)?$/.test(quantity);
/** A line left empty is not returned (D-8: blank = not returned). */
export const isBlankQuantity = (quantity: string): boolean => quantity.trim() === '';

const isNamed = (x: unknown): x is ReturnWarehouse => isObject(x) && typeof x.id === 'string' && typeof x.name === 'string';
const isBin = (x: unknown): x is ReturnBin => isObject(x) && typeof x.id === 'string' && typeof x.code === 'string' && typeof x.kind === 'string';

/** The record page's bin read: the shipping warehouse and its live locations, or no match, or the read's failure. */
export type ReturnBinsLoad =
  | { readonly kind: 'ok'; readonly warehouse: ReturnWarehouse; readonly bins: readonly ReturnBin[] }
  | { readonly kind: 'no-match' }
  | { readonly kind: ReadFailure };

type ListRead = { readonly kind: 'ok'; readonly items: unknown[] } | { readonly kind: ReadFailure };
const itemsOf = async (read: Read, operation: string, request: { params?: Record<string, string>; query: URLSearchParams; signal?: AbortSignal }): Promise<ListRead> => {
  const a = await read(operation, request);
  if (a.kind !== 'ok') return a;
  const items = (a.body as { items?: unknown } | null)?.items;
  return Array.isArray(items) ? { kind: 'ok', items } : { kind: 'server-error' };
};

/**
 * The shipping warehouse's live locations. The shipment names its warehouse (`warehouseId`, BK-53): `ListWarehouses` once,
 * to tell whether it is still active (absent from it, `no-match`, as before), then that one warehouse's locations.
 *
 * Without it (an older API), AC-8 / AC-9 / AC-13: the warehouse is found without a stock read. `ListWarehouses` (live, `archived` not sent),
 * then `ListStorageLocations` for each warehouse in served order, ONE AFTER ANOTHER, stopping at the first whose live
 * locations include any line's origin location. If none does, a second walk in the same order reads the archived
 * locations (`archived=true`) and stops at the first warehouse holding any line's origin there; its live locations (read
 * in the first walk) are the options. Neither matches → `no-match`. Any failure is returned as itself (the page sends a
 * `session-ended` to its 401 path, anything else to the fallback). A warehouse crosses as `{id, name}`, a location as
 * `{id, code, kind}`; nothing else is kept, and no stock figure is read.
 */
export async function loadReturnBins(read: Read, originIds: readonly string[], warehouseId?: string, signal?: AbortSignal): Promise<ReturnBinsLoad> {
  const origins = new Set(originIds);
  const w = await itemsOf(read, 'ListWarehouses', { query: new URLSearchParams(), signal });
  if (w.kind !== 'ok') return w;
  if (!w.items.every(isNamed)) return { kind: 'server-error' };
  const all = w.items.map(({ id, name }) => ({ id, name }));
  const warehouses = warehouseId === undefined ? all : all.filter((warehouse) => warehouse.id === warehouseId);
  const live = new Map<string, ReturnBin[]>();
  for (const warehouse of warehouses) {
    const b = await itemsOf(read, 'ListStorageLocations', { params: { id: warehouse.id }, query: new URLSearchParams(), signal });
    if (b.kind !== 'ok') return b;
    if (!b.items.every(isBin)) return { kind: 'server-error' };
    const bins = b.items.map(({ id, code, kind }) => ({ id, code, kind }));
    live.set(warehouse.id, bins);
    if (warehouseId !== undefined || bins.some((bin) => origins.has(bin.id))) return { kind: 'ok', warehouse, bins };
  }
  for (const warehouse of warehouses) {
    const b = await itemsOf(read, 'ListStorageLocations', { params: { id: warehouse.id }, query: new URLSearchParams({ archived: 'true' }), signal });
    if (b.kind !== 'ok') return b;
    if (!b.items.every(isBin)) return { kind: 'server-error' };
    if (b.items.some((bin) => origins.has(bin.id))) return { kind: 'ok', warehouse, bins: live.get(warehouse.id) ?? [] };
  }
  return { kind: 'no-match' };
}

/** One row of the record form as typed: the quantity text and the chosen location id ('' = none chosen). */
export interface ReturnEntry {
  readonly quantity: string;
  readonly location: string;
}

/**
 * D-8 / FP-8: the exact body for the filled lines only, in the shipment's order. Quantities trimmed and otherwise as typed;
 * `returned_at` never sent (D-8b: the server records the return at its own time). Every line names a location: the chosen
 * one when the select is offered (every reason, `recorded_in_error` included), the origin on the fallback.
 */
export function returnBody(reason: string, lines: readonly FulfilmentLine[], entries: ReadonlyMap<string, ReturnEntry>, withSelect: boolean): CreateSalesReturnInput {
  const sent: CreateSalesReturnLineInput[] = [];
  for (const l of lines) {
    const e = entries.get(l.id);
    if (e === undefined || isBlankQuantity(e.quantity)) continue;
    sent.push({ fulfilment_line_id: l.id, quantity: e.quantity.trim(), storage_location_id: withSelect ? e.location : l.storage_location.id });
  }
  return { reason, lines: sent };
}

/** A return the page can name after a conflict: the newest of the shipment's first page (never "the one you recorded"). */
export interface NamedReturn {
  readonly id: string;
  readonly number: string;
}

/**
 * What Record return answers (key 96, RF-1, FC-3). The 201 is cut to the return's id and number here. Refusals are chosen by
 * rule or pointer, never by the served text; a served sentence passes only for the rules key 96 marks *served*.
 */
export type RecordReturnResult =
  | { readonly kind: 'recorded'; readonly id: string; readonly number: string }
  | { readonly kind: 'earlier-recorded'; readonly newest: NamedReturn | null }
  | { readonly kind: 'quantity-over' }
  | { readonly kind: 'in-error-invoiced' }
  | { readonly kind: 'error-returns-to-origin' }
  | { readonly kind: 'served'; readonly message: string }
  | { readonly kind: 'lines-refused'; readonly location: readonly string[]; readonly quantity: readonly string[]; readonly quantityFits: readonly string[]; readonly unknownLine: boolean; readonly noLines: boolean; readonly reason: boolean }
  | { readonly kind: 'refused' }
  | { readonly kind: 'forbidden' | 'not-found' | 'session-ended' | 'unreachable' | 'server-error' };

/** The Record return action: one per page instance (the page creates it in a `useState` initializer, R17-5). */
export type RecordReturnAction = (body: CreateSalesReturnInput) => Promise<RecordReturnResult>;

// ---- Credit family F-3d: Issue credit note on the return page (f3-fe-lead-design.md R-6 as amended by FP-2, FP-5, FP-10, FP-12;
// UX key 100 with R1-1, RF-3, FC-2). Money-free: the body carries quantities only, and the 201 is cut to the note's id and number
// in `lib/sales/wired.ts` before it reaches this page (R17-4).

/** The scale API-23c pins: a served remainder of exactly this is "nothing to credit on this line" (FP-2). */
export const NOTHING_CREDITABLE = '0.000000';

/** One line the confirm lists: its order line, item and the served remainder with the served line unit (FP-5; never GetItem). */
export interface CreditLine {
  readonly id: string;
  readonly lineNumber: number;
  readonly sku: string;
  readonly name: string;
  readonly quantity: string;
  readonly unit: string;
}

/**
 * How the return page offers Issue credit note. `hidden`: not rendered (no `canIssueCredit`, or `credit_target` null, a paid
 * invoice included: R-6; or a line that doesn't say what is left on it). `decision-owed`: rendered `aria-disabled`, pointing at `decisionOwedReason` (FP-10; the server refuses
 * 409 even though lines serve their room). `nothing-to-credit`: the defensive arm, `aria-disabled` with UX's reason, no
 * confirm (R-6; not wire-possible). `ready`: the body and the confirm's lines.
 */
export type IssueState =
  | { readonly kind: 'hidden' | 'decision-owed' | 'nothing-to-credit' }
  | { readonly kind: 'ready'; readonly invoice: { readonly id: string; readonly invoice_number: string }; readonly body: IssueCreditNoteInput; readonly lines: readonly CreditLine[] };

/**
 * Issue's state from served fields only (no arithmetic). `canIssueCredit` is the page's `viewerMay('IssueCreditNote') &&
 * viewerMay('ListInvoices')` (FP-12). The body names `credit_target` (never the stamp `invoice`) and sends each line whose served
 * `quantity_creditable` is not `0.000000`, with that string as served (FP-2): never `quantity`, never a computed figure.
 */
export function issueState(r: SalesReturn, canIssueCredit: boolean): IssueState {
  if (!canIssueCredit || r.credit_target === null) return { kind: 'hidden' };
  if (r.adjustment_decision_owed === true) return { kind: 'decision-owed' };
  // Not served to someone who may no longer see invoices: what is left isn't known then, so nothing is claimed about it.
  if (r.lines.some((l) => typeof l.quantity_creditable !== 'string')) return { kind: 'hidden' };
  const credited = r.lines.filter((l) => l.quantity_creditable !== NOTHING_CREDITABLE);
  if (credited.length === 0) return { kind: 'nothing-to-credit' };
  return {
    kind: 'ready',
    invoice: { id: r.credit_target.id, invoice_number: r.credit_target.invoice_number },
    body: { reason: 'goods_returned', sales_return_id: r.id, lines: credited.map((l) => ({ fulfilment_line_id: l.fulfilment_line.id, quantity: l.quantity_creditable! })) },
    lines: credited.map((l) => ({ id: l.id, lineNumber: l.fulfilment_line.sales_order_line.line_number, sku: l.inventory_item.sku, name: l.inventory_item.name, quantity: l.quantity_creditable!, unit: l.unit_of_measure_code })),
  };
}

/**
 * Whether the return, read again, shows that a lost Issue did not go through. Issue always credits all that is left on each
 * line it sends, so a sent line with some OTHER amount left was changed by someone else. Limit: a reversed decision can also
 * raise what is left after the press landed; the page may then say no new note shows, and pressing again stays safe.
 */
export function didNotLand(sent: IssueCreditNoteInput, now: SalesReturn): boolean {
  return sent.lines.some((l) => {
    const left = now.lines.find((x) => x.fulfilment_line.id === l.fulfilment_line_id)?.quantity_creditable;
    return typeof left === 'string' && left !== NOTHING_CREDITABLE && left !== l.quantity;
  });
}

/**
 * What Issue credit note answers (key 100, R1-1, RF-3), chosen by rule or pointer, never by the served text. `issued` is the
 * 201 cut to the note's id and number (R17-4). `earlier-issued`: a 409 `idempotency-key-conflict` (an earlier press of this key
 * issued it). `paid`: `invoice.is_not_paid`. `changed`: every refusal that, for a body built from served remainders, means the
 * return or its invoice changed since the page read it (R-29). `decision-owed`: the step-8c race. The lost answers carry this
 * return's credit notes re-read (money-free rows) when the page may list them, else null.
 */
export type CreditNoteIssueResult =
  | { readonly kind: 'issued'; readonly id: string; readonly creditNoteNumber: string }
  | { readonly kind: 'earlier-issued'; readonly notes: ReturnCreditNotesLoad | null }
  | { readonly kind: 'paid' | 'changed' | 'decision-owed' | 'refused' | 'forbidden' | 'not-found' | 'session-ended' }
  | { readonly kind: 'served'; readonly message: string; readonly final: boolean }
  | { readonly kind: 'unreachable' | 'server-error'; readonly notes: ReturnCreditNotesLoad | null };

/**
 * What the Issue credit note dialog is told by the page (it branches on `kind` only). `done`: it closes and the page says what
 * happened. `refused`: under NOT_ISSUED, the page's sentence and an optional link after it; `final` removes Issue and leaves
 * Close. `lost`: under COULD_NOT_REACH / WENT_WRONG, Issue stays.
 */
export type IssueCreditDialogResult =
  | { readonly kind: 'done' }
  | { readonly kind: 'refused'; readonly message: string; readonly final: boolean; readonly link?: { readonly text: string; readonly href: string } }
  | { readonly kind: 'forbidden' }
  | { readonly kind: 'lost'; readonly cause: 'unreachable' | 'server-error'; readonly message: string }
  | { readonly kind: 'session-ended' };

/** The Issue credit note action: one per return page instance (created in a `useState` initializer, R17-5). */
export type CreditNoteIssueAction = (invoiceId: string, body: IssueCreditNoteInput) => Promise<CreditNoteIssueResult>;

// ---- Decide and Undo on the return page: are the goods that came back units already credited without a return? Quantities are
// compared as served text, never worked out here.

/** A return line as the decision rows name it. `location` is where the returned goods shipped from. */
interface DecidedLine {
  readonly lineId: string;
  readonly orderLineId: string;
  readonly lineNumber: number;
  readonly sku: string;
  readonly name: string;
  readonly unit: string;
  readonly location: { readonly id: string; readonly code: string };
}
/** One decision that is owed: a return line and one credit that may already cover it. */
export interface UndecidedRow extends DecidedLine {
  readonly entry: UndecidedAdjustment;
}
/**
 * One recorded decision. `undoable`: it isn't an undoing and nothing has undone it. `undone`: something has. `undoes`: for an
 * undoing, the decision it undid, which the server keeps on the same line; null when it isn't there.
 */
export interface DecisionRow extends DecidedLine {
  readonly decision: AdjustmentDecision;
  readonly undoable: boolean;
  readonly undone: boolean;
  readonly undoes: AdjustmentDecision | null;
}

const decidedLine = (l: SalesReturnLine): DecidedLine => ({
  lineId: l.id,
  orderLineId: l.fulfilment_line.sales_order_line.id,
  lineNumber: l.fulfilment_line.sales_order_line.line_number,
  sku: l.inventory_item.sku,
  name: l.inventory_item.name,
  unit: l.unit_of_measure_code,
  location: l.fulfilment_line.storage_location,
});

/** Every decision owed, in served order; null when the server doesn't say which (an older API, or no `invoice.view`). */
export function undecidedRows(r: SalesReturn): readonly UndecidedRow[] | null {
  if (r.lines.every((l) => l.undecided_adjustments === undefined)) return null;
  return r.lines.flatMap((l) => (l.undecided_adjustments ?? []).map((entry) => ({ ...decidedLine(l), entry })));
}

/** The same owed decision in a return read again, or undefined when nothing is left to decide on it. */
export const sameUndecided = (r: SalesReturn, row: UndecidedRow): UndecidedRow | undefined => undecidedRows(r)?.find((x) => x.lineId === row.lineId && x.entry.id === row.entry.id);

/** Every recorded decision, line by line in served order. */
export function decisionRows(r: SalesReturn): readonly DecisionRow[] {
  const byId = new Map(r.lines.flatMap((l) => (l.adjustment_decisions ?? []).map((d) => [d.id, d] as const)));
  const undone = new Set(r.lines.flatMap((l) => (l.adjustment_decisions ?? []).flatMap((d) => (d.reverses_decision_id === null ? [] : [d.reverses_decision_id]))));
  return r.lines.flatMap((l) => (l.adjustment_decisions ?? []).map((decision) => ({ ...decidedLine(l), decision, undoable: (decision.kind === 'same' || decision.kind === 'distinct') && !undone.has(decision.id), undone: undone.has(decision.id), undoes: decision.reverses_decision_id === null ? null : (byId.get(decision.reverses_decision_id) ?? null) })));
}

/** The ids of the decisions on one line: what a lost answer is compared with. */
export const decisionIdsOn = (r: SalesReturn, lineId: string): readonly string[] => (r.lines.find((l) => l.id === lineId)?.adjustment_decisions ?? []).map((d) => d.id);

/**
 * Whether a decision like the one just sent is on the row's line and wasn't when the dialog opened (`before`): the same kind, about
 * the same credit note and, when served, the same credited units' location. A replayed answer holds none, and a colleague's
 * decision about another credit is no answer to this press.
 */
export const decisionLanded = (now: SalesReturn, row: UndecidedRow, kind: DecisionChoice['kind'], before: readonly string[]): boolean =>
  (now.lines.find((l) => l.id === row.lineId)?.adjustment_decisions ?? []).some(
    (d) => !before.includes(d.id) && d.kind === kind && d.credit_note.id === row.entry.credit_note.id && (d.shipped_from === undefined || d.shipped_from.id === row.entry.shipped_from.id),
  );

/** Whether some units on the line are recorded as already credited without a return. */
export const isCovered = (l: SalesReturnLine): boolean => l.quantity_covered_by_adjustment !== undefined && l.quantity_covered_by_adjustment !== NOTHING_CREDITABLE;

/** `All different` is ruled out when the served figures already prove that some units are the same. Zero promises nothing. */
export const distinctIsRuledOut = (entry: UndecidedAdjustment): boolean => entry.quantity_at_least !== NOTHING_CREDITABLE;

/** What the person chose in the Record decision dialog. */
export type DecisionChoice = { readonly kind: 'same'; readonly quantity: string } | { readonly kind: 'distinct' };

/** The body for one choice: `same` with the typed quantity, `distinct` with none. */
export const decisionBody = (row: UndecidedRow, choice: DecisionChoice): CreateAdjustmentDecisionInput =>
  choice.kind === 'same'
    ? { kind: 'same', sales_return_line_id: row.lineId, credit_note_line_id: row.entry.id, quantity: choice.quantity }
    : { kind: 'distinct', sales_return_line_id: row.lineId, credit_note_line_id: row.entry.id };

/**
 * A return with other goods credited on the same order line. `own`: this return's other part, so its box names the `locations`
 * those goods shipped from.
 */
export interface CreditedReturn {
  readonly id: string;
  readonly number: string;
  readonly own: boolean;
  readonly locations: readonly string[];
}
export type CreditedReturnsLoad = { readonly kind: 'ok'; readonly items: readonly CreditedReturn[] } | { readonly kind: 'too-many' } | { readonly kind: ReadFailure };

/**
 * `ListSalesReturns?fulfilment_id=&limit=200`: every return of the shipment with a line, other than the one whose decision is
 * being undone, on the same order line with something credited. It may name one too many, which the server ignores. A
 * `next_cursor` fails closed as `too-many`.
 */
export async function loadCreditedReturns(read: Read, r: SalesReturn, undoing: DecisionRow, signal?: AbortSignal): Promise<CreditedReturnsLoad> {
  const a = await readReturnsPage(read, new URLSearchParams({ fulfilment_id: r.fulfilment.id, limit: String(PAY_PAST_LIMIT) }), signal);
  if (a.kind !== 'ok') return a;
  if (a.nextCursor !== null) return { kind: 'too-many' };
  const items = a.items.flatMap((x) => {
    const credited = x.lines.filter((l) => l.id !== undoing.lineId && l.fulfilment_line.sales_order_line.id === undoing.orderLineId && l.quantity_credited !== NOTHING_CREDITABLE);
    if (credited.length === 0) return [];
    return [{ id: x.id, number: x.sales_return_number, own: x.id === r.id, locations: [...new Set(credited.map((l) => l.fulfilment_line.storage_location.code))] }];
  });
  return { kind: 'ok', items };
}

/**
 * What recording or undoing a decision answers, chosen by rule or pointer, never by the served text. `recorded` carries the
 * return as it now reads. `earlier-recorded`: an earlier press with this key was recorded with another body.
 */
export type AdjustmentDecisionResult =
  | { readonly kind: 'recorded'; readonly salesReturn: SalesReturn }
  | { readonly kind: 'served'; readonly message: string }
  | {
      readonly kind:
        | 'earlier-recorded'
        | 'quantity'
        | 'over'
        | 'distinct-owner'
        | 'distinct-impossible'
        | 'already-decided'
        | 'nothing-to-decide'
        | 'not-credited'
        | 'voided'
        | 'undo-owner'
        | 'already-undone'
        | 'credited-since'
        | 'changed'
        | 'refused'
        | 'forbidden'
        | 'session-ended'
        | 'unreachable'
        | 'server-error';
    };

/** The action behind both dialogs: one per dialog and page instance, so each holds its own key. */
export type AdjustmentDecisionAction = (body: CreateAdjustmentDecisionInput) => Promise<AdjustmentDecisionResult>;

/**
 * What the page tells either dialog. `done`: it closes and the page says what happened. `refused`: the page's sentence, `final`
 * leaving only the closing button. `over`: more than is open, with the new most. `quantity`: under the field. `confirm`: the
 * returns with goods credited after the credit note, to tick; `unlisted`: they couldn't all be shown. `lost`: the button stays.
 */
export type DecisionDialogResult =
  | { readonly kind: 'done' | 'quantity' | 'unlisted' | 'session-ended' }
  /** `unknown`: an earlier press of the same decision lost its answer, so it may have landed. */
  | { readonly kind: 'forbidden'; readonly unknown: boolean }
  | { readonly kind: 'refused'; readonly message: string; readonly final: boolean }
  | { readonly kind: 'over'; readonly atMost: string }
  | { readonly kind: 'confirm'; readonly returns: readonly CreditedReturn[] }
  | { readonly kind: 'lost'; readonly cause: 'unreachable' | 'server-error'; readonly message: string };

// ---- The return page's Credit notes section (Credit family F-3c; R-7; R17-3 (c)): a row crosses with number, reason and issue
// date only. No amount or currency is rendered on, or passed as a prop to, a return surface (N-F3-2, R17-3). The section's own
// page and Retry reads run this loader in the browser, so the full document is in transit there before the cut. The viewer
// always holds `invoice.view` (the section exists only for a `ListCreditNotes` holder), as F-2b's shipment Invoices section.

/** A row of the return page's Credit notes section as it crosses to the client. No amount, no currency, no lines. */
export type ReturnCreditNoteRow = {
  readonly id: string;
  readonly number: string;
  readonly reason: string;
  readonly issuedAt: string;
};
export type ReturnCreditNotesLoad =
  | { readonly kind: 'ok'; readonly items: ReturnCreditNoteRow[]; readonly nextCursor: string | null; readonly previousCursor: string | null; readonly tenantHasRows: boolean }
  | { readonly kind: ReadFailure };

/**
 * `ListCreditNotes?sales_return_id=`: one page of one return's credit notes, the return as the one fixed filter (no search,
 * never `sort` or `limit`, at most one cursor). Every row is cut to exactly `{id, number, reason, issuedAt}` here, before
 * anything reaches the return page (the R16-4 (b) shape).
 */
export async function loadReturnCreditNotes(read: Read, salesReturnId: string, page: PageRequest, signal?: AbortSignal): Promise<ReturnCreditNotesLoad> {
  const a = await readCreditNotesPage(read, pageQuery(false, { q: '', cursor: page.cursor }, undefined, { name: 'sales_return_id', value: salesReturnId }), signal);
  if (a.kind !== 'ok') return a;
  return { ...a, items: a.items.map((c) => ({ id: c.id, number: c.credit_note_number, reason: c.reason, issuedAt: c.issued_at })) };
}

// ---- Credit family F-3e: the Record payment dialog's creditable returns (f3-fe-lead-design.md §4.14 D-14 as replaced by
// Revision 1 R-10). Read by the invoice page when its Record payment dialog opens, never on page load, for a viewer who may
// both pay and list returns, on a pay source status (`readsPayPastReturns`). The same predicate `PayInvoice` checks (B-10):
// the shipment's returns that a credit note is still owed for. A row crosses with number, reason, return date and whether a decision is owed only.

/** The largest page `ListSalesReturns` serves; the pay-past read asks for it, so one page is the whole list or too many. */
export const PAY_PAST_LIMIT = 200;

/** A creditable return as the Record payment dialog lists it. No invoice, no line, no quantity, no actor; `decisionOwed` is the served `adjustment_decision_owed` (an `invoice.view` holder's, which every payer on the invoice page is). */
export type PayPastReturn = {
  readonly id: string;
  readonly number: string;
  readonly reason: string;
  readonly returnedAt: string;
  readonly decisionOwed: boolean;
};
/**
 * `ok`: every creditable return of the shipment (possibly none). `too-many`: the read came back with a next page, so the list
 * is incomplete and no box is offered (the server requires every one named; a partial set is a sure refusal). Otherwise the
 * read's failure, as itself.
 */
export type PayPastReturnsLoad = { readonly kind: 'ok'; readonly items: readonly PayPastReturn[] } | { readonly kind: 'too-many' } | { readonly kind: ReadFailure };

/**
 * `ListSalesReturns?fulfilment_id=&creditable=true&limit=200`: the shipment and the creditable view as fixed filters, the
 * largest page, never `sort`, `q` or a cursor. A `next_cursor` fails closed as `too-many`. No reason is filtered out here: a
 * return recorded in error is listed like any other (R16-5 (a)); the server answers for it after the click.
 */
export async function loadPayPastReturns(read: Read, fulfilmentId: string, signal?: AbortSignal): Promise<PayPastReturnsLoad> {
  const query = new URLSearchParams({ fulfilment_id: fulfilmentId, creditable: 'true', limit: String(PAY_PAST_LIMIT) });
  const a = await readReturnsPage(read, query, signal);
  if (a.kind !== 'ok') return a;
  if (a.nextCursor !== null) return { kind: 'too-many' };
  return { kind: 'ok', items: a.items.map((r) => ({ id: r.id, number: r.sales_return_number, reason: r.reason, returnedAt: r.returned_at, decisionOwed: r.adjustment_decision_owed === true })) };
}

// ---- Credit without a return: the shipment's returns that may still be owed a credit, so that nobody credits the same goods twice.

/** Where one line of a waiting return came from: its order line, and the part of it that was shipped. */
export interface PendingReturnLine {
  readonly orderLineId: string;
  readonly shippedLineId: string;
  /** The return's own credit would still pay for this line, so the server asks about the return. False for a settled line, or an unpriced one. */
  readonly demanded: boolean;
  /** Someone still has to record whether these goods are ones already credited without a return. */
  readonly undecided: boolean;
}
/** A return with goods that may not be credited yet, cut to what the credit page needs. `lines` holds only the lines still open. */
export interface PendingReturn {
  readonly id: string;
  readonly number: string;
  /** The shipment was recorded by mistake: it must be credited first, and can't be confirmed as different goods. */
  readonly inError: boolean;
  /** Some line of it needs a decision, open or not (each line's own answer is `undecided`). */
  readonly decisionOwed: boolean;
  readonly lines: readonly PendingReturnLine[];
}
/** `complete` is false when the shipment has more returns than one page holds. */
export type PendingReturnsLoad = { readonly kind: 'ok'; readonly items: readonly PendingReturn[]; readonly complete: boolean } | { readonly kind: ReadFailure };

/**
 * `ListSalesReturns?fulfilment_id=&limit=200`: every return of the shipment that isn't set against the bill, with a line whose quantity
 * is neither all credited nor all recorded as already credited. The figures are compared as served text. It isn't narrowed to
 * `creditable=true`, which would leave out some that the server still counts. It may name one too many, which the server ignores.
 */
export async function loadPendingReturns(read: Read, fulfilmentId: string, signal?: AbortSignal): Promise<PendingReturnsLoad> {
  const a = await readReturnsPage(read, new URLSearchParams({ fulfilment_id: fulfilmentId, limit: String(PAY_PAST_LIMIT) }), signal);
  if (a.kind !== 'ok') return a;
  const items = a.items.flatMap((r): PendingReturn[] => {
    if (r.deducts) return [];
    const open = r.lines.filter((l) => l.quantity !== l.quantity_credited && l.quantity !== l.quantity_covered_by_adjustment);
    if (open.length === 0) return [];
    return [
      {
        id: r.id,
        number: r.sales_return_number,
        inError: r.reason === 'recorded_in_error',
        decisionOwed: r.adjustment_decision_owed === true,
        lines: open.map((l) => ({ orderLineId: l.fulfilment_line.sales_order_line.id, shippedLineId: l.fulfilment_line.id, demanded: l.quantity_creditable === undefined || !isAllZeros(l.quantity_creditable), undecided: (l.undecided_adjustments ?? []).length > 0 })),
      },
    ];
  });
  return { kind: 'ok', items, complete: a.nextCursor === null };
}

/** Recorded by mistake, and still owed its credit: it goes before any other credit on its order lines. */
export const comesFirst = (r: PendingReturn): boolean => r.inError && r.lines.some((l) => l.demanded);

/** The waiting returns with goods from any of these order lines, whichever part of the line they were shipped in. */
export const returnsOnOrderLines = (returns: readonly PendingReturn[], orderLineIds: ReadonlySet<string>): readonly PendingReturn[] => returns.filter((r) => r.lines.some((l) => orderLineIds.has(l.orderLineId)));

/** The waiting returns with goods from exactly these shipped lines: the ones that take up a line's room. */
export const returnsOnShippedLines = (returns: readonly PendingReturn[], shippedLineIds: ReadonlySet<string>): readonly PendingReturn[] => returns.filter((r) => r.lines.some((l) => shippedLineIds.has(l.shippedLineId)));
