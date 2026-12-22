import type { CreateSalesReturnInput, CreateSalesReturnLineInput, FulfilmentLine, IssueCreditNoteInput, ReturnBin, ReturnWarehouse, SalesReturn, SalesReturnLine } from '../api/sales';
import { pageQuery, type PageRequest, type Read, type ReadFailure } from '../bff/reads';
import { readCreditNotesPage } from './creditNotes';
import { loadItemUnits, type ItemUnits } from './load';

// Credit family F-3a (f3-fe-lead-design.md D-4, D-5, D-6 as replaced by Revision 1 R-3, D-9, D-16; §5.1): the returns
// register's, the return page's and the shipment page's Returns section's gate sets, reads and the two label keys, pure, over
// the transport they are given (b4-architecture.md Revision 14 R14-1). Money-free (R17-3): a return carries no amount, and
// this file never reaches the money helper.

/** The register's gate (`sales_return.view`), checked in its page file before any read; the nav item's operation already. */
export const RETURNS_LIST_GATE = 'ListSalesReturns';

/**
 * The return page's gate set (D-5), checked before `isRecordId` and before any read. `GetItem` is NOT in it: a viewer without
 * it opens the page without quantities. Every link to a return page is computed on the server as `RETURN_GATES.every(viewerMay)`.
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
 * one view), each one served boolean filter sent as `true`, or none for *All* (the default). The decision filters are out (§1).
 */
export const RETURN_VIEWS = [
  { key: 'all', filter: null },
  { key: 'creditable', filter: 'creditable' },
  { key: 'deducts', filter: 'deducts' },
  { key: 'blocked', filter: 'credit_blocked_by_payment' },
] as const;
export type ReturnView = (typeof RETURN_VIEWS)[number]['key'];
export const isReturnView = (s: unknown): s is ReturnView => typeof s === 'string' && RETURN_VIEWS.some((v) => v.key === s);

/** The views a viewer is offered: *Invoice already paid* only when the server page computed `viewerMay('ListInvoices')`. */
export const returnViewsFor = (canSeePaymentBlock: boolean) => RETURN_VIEWS.filter((v) => v.key !== 'blocked' || canSeePaymentBlock);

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
const isOptionalBool = (x: unknown): boolean => x === undefined || typeof x === 'boolean';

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
  // BK-57: the line's unit, required on the wire; an absent one is let through so Issue's defensive arm can say so (FP-5).
  (x.unit_of_measure_code === undefined || typeof x.unit_of_measure_code === 'string') &&
  // BK-58: served to invoice.view holders only, so optional.
  (x.quantity_creditable === undefined || typeof x.quantity_creditable === 'string');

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
  x.lines.every(isReturnLine);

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

/**
 * `ListSalesReturns`: one page of one view for a search and a cursor, its query built only by `pageQuery(false, page,
 * undefined, filter)` with the view's one filter as the fixed one (`=true`), or none for *All*. Never `sort` (the server's one
 * order: newest number first), never `limit`, at most one cursor, `q` only when not empty.
 */
export async function loadReturns(read: Read, page: PageRequest, signal: AbortSignal | undefined, view: ReturnView): Promise<ReturnsLoad> {
  const filter = RETURN_VIEWS.find((v) => v.key === view)?.filter ?? null;
  return readReturnsPage(read, pageQuery(false, page, undefined, filter === null ? undefined : { name: filter, value: 'true' }), signal);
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

// ---- The return page's units (D-5): one `GetItem` per DISTINCT item, only for a `GetItem` holder (R14-1's bounded join).

export type ReturnUnitsLoad = { readonly kind: 'ok'; readonly units: ItemUnits | null } | { readonly kind: ReadFailure };

/**
 * The return page's quantity units: null without `GetItem` (no read; the page shows no quantity at all, only UX's note), else
 * each distinct item's unit. A failure is the lines part's own (the facts still render); `session-ended` is returned as itself.
 */
export async function loadReturnUnits(read: Read, salesReturn: SalesReturn, withUnits: boolean, signal?: AbortSignal): Promise<ReturnUnitsLoad> {
  if (!withUnits) return { kind: 'ok', units: null };
  const units = await loadItemUnits(read, salesReturn.lines.map((l) => l.inventory_item.id), signal);
  return units.kind === 'ok' ? { kind: 'ok', units: units.units } : units;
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
 * AC-8 / AC-9 / AC-13: the shipping warehouse, found without a stock read. `ListWarehouses` (live, `archived` not sent),
 * then `ListStorageLocations` for each warehouse in served order, ONE AFTER ANOTHER, stopping at the first whose live
 * locations include any line's origin location. If none does, a second walk in the same order reads the archived
 * locations (`archived=true`) and stops at the first warehouse holding any line's origin there; its live locations (read
 * in the first walk) are the options. Neither matches → `no-match`. Any failure is returned as itself (the page sends a
 * `session-ended` to its 401 path, anything else to the fallback). A warehouse crosses as `{id, name}`, a location as
 * `{id, code, kind}`; nothing else is kept, and no stock figure is read.
 */
export async function loadReturnBins(read: Read, originIds: readonly string[], signal?: AbortSignal): Promise<ReturnBinsLoad> {
  const origins = new Set(originIds);
  const w = await itemsOf(read, 'ListWarehouses', { query: new URLSearchParams(), signal });
  if (w.kind !== 'ok') return w;
  if (!w.items.every(isNamed)) return { kind: 'server-error' };
  const warehouses = w.items.map(({ id, name }) => ({ id, name }));
  const live = new Map<string, ReturnBin[]>();
  for (const warehouse of warehouses) {
    const b = await itemsOf(read, 'ListStorageLocations', { params: { id: warehouse.id }, query: new URLSearchParams(), signal });
    if (b.kind !== 'ok') return b;
    if (!b.items.every(isBin)) return { kind: 'server-error' };
    const bins = b.items.map(({ id, code, kind }) => ({ id, code, kind }));
    live.set(warehouse.id, bins);
    if (bins.some((bin) => origins.has(bin.id))) return { kind: 'ok', warehouse, bins };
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
 * invoice included: R-6). `decision-owed`: rendered `aria-disabled`, pointing at `decisionOwedReason` (FP-10; the server refuses
 * 409 even though lines serve their room). `unit-missing` and `nothing-to-credit`: the defensive arms, `aria-disabled` with UX's
 * reason, no confirm (FP-5; R-6; not wire-possible). `ready`: the body and the confirm's lines.
 */
export type IssueState =
  | { readonly kind: 'hidden' | 'decision-owed' | 'unit-missing' | 'nothing-to-credit' }
  | { readonly kind: 'ready'; readonly invoice: { readonly id: string; readonly invoice_number: string }; readonly body: IssueCreditNoteInput; readonly lines: readonly CreditLine[] };

/**
 * Issue's state from served fields only (no arithmetic). `canIssueCredit` is the page's `viewerMay('IssueCreditNote') &&
 * viewerMay('ListInvoices')` (FP-12). The body names `credit_target` (never the stamp `invoice`) and sends each line whose served
 * `quantity_creditable` is not `0.000000`, with that string as served (FP-2): never `quantity`, never a computed figure.
 */
export function issueState(r: SalesReturn, canIssueCredit: boolean): IssueState {
  if (!canIssueCredit || r.credit_target === null) return { kind: 'hidden' };
  if (r.adjustment_decision_owed === true) return { kind: 'decision-owed' };
  const credited = r.lines.filter((l) => typeof l.quantity_creditable === 'string' && l.quantity_creditable !== NOTHING_CREDITABLE);
  if (credited.length === 0) return { kind: 'nothing-to-credit' };
  if (credited.some((l) => typeof l.unit_of_measure_code !== 'string' || l.unit_of_measure_code === '')) return { kind: 'unit-missing' };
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
