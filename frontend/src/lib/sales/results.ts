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
