import type { ReorderSuggestion, ReorderSuggestionSupplier } from '../api/overview';
import { renderQuantity } from '../format/quantity';

// Which suggestions can start a purchase order. Overview counts them on its links and the new-order page lists them, from this one
// rule, so a link's number and the page it opens can differ only when the suggestions themselves have changed.

/** The suggestion is 0: the item is exactly at its point, and nothing says how much to order. */
export const suggestsNothing = (row: Pick<ReorderSuggestion, 'suggested_quantity'>): boolean => renderQuantity(row.suggested_quantity) === '0';

/** A suggestion an order line can be made from: a supplier, their cost in their currency, and a quantity above 0. */
export type OrderableSuggestion = ReorderSuggestion & { readonly preferred_supplier: ReorderSuggestionSupplier; readonly unit_cost: string; readonly currency_code: string };

/** Why a suggestion can't start an order line. */
export type OrderGap = 'no-supplier' | 'not-in-catalogue' | 'no-quantity';

export function orderGap(row: ReorderSuggestion): OrderGap | null {
  if (row.preferred_supplier === null) return 'no-supplier';
  if (row.unit_cost === null || row.currency_code === null) return 'not-in-catalogue';
  return suggestsNothing(row) ? 'no-quantity' : null;
}

export const isOrderable = (row: ReorderSuggestion): row is OrderableSuggestion => orderGap(row) === null;

/** The suggestions whose preferred supplier is this one, in served order. */
export const suggestionsFrom = (rows: readonly ReorderSuggestion[], supplierId: string): ReorderSuggestion[] => rows.filter((row) => row.preferred_supplier?.id === supplierId);

/** One supplier an order can be started for, with the number of suggestions that can go on it. */
export interface SupplierToOrderFrom {
  readonly id: string;
  readonly name: string;
  readonly items: number;
}

/** The suppliers with something to order: most items first, then name, then id. */
export function suppliersToOrderFrom(rows: readonly ReorderSuggestion[]): SupplierToOrderFrom[] {
  const byId = new Map<string, SupplierToOrderFrom>();
  for (const row of rows) {
    if (!isOrderable(row)) continue;
    const { id, name } = row.preferred_supplier;
    byId.set(id, { id, name, items: (byId.get(id)?.items ?? 0) + 1 });
  }
  return [...byId.values()].sort((a, b) => b.items - a.items || a.name.localeCompare(b.name, 'en') || (a.id < b.id ? -1 : 1));
}
