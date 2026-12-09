import type { SalesReturn, SalesReturnLine } from '../api/sales';
import { pageQuery, type PageRequest, type Read, type ReadFailure } from '../bff/reads';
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

// The Record a return page's gate set (`CreateSalesReturn`, `GetFulfilment`, `GetItem`) enters with F-3b, which wires its write:
// a literal operation name in this file counts as a wired call (C-2), so it cannot be named before it is wired.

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
  typeof x.quantity_credited === 'string';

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
