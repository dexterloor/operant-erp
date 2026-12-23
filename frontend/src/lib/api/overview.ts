// The Overview page's wire shape, hand-written and held equal to the served schema by test/contract/wireParity.test.ts (C-1).
// This file imports nothing.

/** `GET /api/v1/forecast/reorder/summary` (`forecast.view`): how many items need reordering (the rule is in `copy/overview.ts`). */
export interface ReorderSummary {
  items_below_reorder_point: number;
}

/** The item on a suggestion. */
export interface ReorderSuggestionItem {
  id: string;
  sku: string;
  name: string;
}

/** The preferred supplier on a suggestion. */
export interface ReorderSuggestionSupplier {
  id: string;
  name: string;
}

/**
 * One row of `ListReorderSuggestions`: an item at or below its reorder point. Quantities and the cost are decimal strings, and
 * stay strings. Lead time, cost and currency come from the preferred supplier's catalogue entry for the item: all three, or
 * none when there is no such entry or no supplier.
 */
export interface ReorderSuggestion {
  id: string;
  inventory_item: ReorderSuggestionItem;
  unit_of_measure_code: string;
  qty_on_hand_total: string;
  qty_on_order: string;
  reorder_point: string;
  reorder_quantity: string;
  suggested_quantity: string;
  preferred_supplier: ReorderSuggestionSupplier | null;
  lead_time_days: number | null;
  unit_cost: string | null;
  currency_code: string | null;
}

/** `GET /api/v1/forecast/reorder`: every suggestion in one answer, by SKU and then id. Both cursors are always null. */
export interface ReorderSuggestionCollection {
  items: ReorderSuggestion[];
  next_cursor: string | null;
  previous_cursor: string | null;
  tenant_has_rows: boolean;
}
