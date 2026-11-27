import type { PickList } from '../api/sales';
import type { Forbidden, NotFound, ServerError, SessionEnded, Unreachable } from '../results';

// The sales family's gate sets and pure decisions (b4-architecture.md Revision 14 R14-1 "Gate sets"). Pure: no read, no
// write, nothing kept between calls.

/**
 * The fulfil page's gate set, checked in this order before `isRecordId` and before any read (R14-1; owner notice N-12):
 * the pick read, then the item read every quantity's unit needs (ST-4b "View items"). Every link into the fulfil page is
 * computed on the server as `FULFIL_GATES.every(viewerMay)` (the queue row, and from S-2 "Pick list" and "Ship").
 */
export const FULFIL_GATES = ['GetPickList', 'GetItem'] as const;

/** The order page's gate set (built from S-2): the back link's `order` target needs it AND the order page on disk (R14-3). */
export const ORDER_GATES = ['GetSalesOrder', 'GetItem'] as const;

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
