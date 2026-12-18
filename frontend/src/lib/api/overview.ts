// The Overview page's wire shape, hand-written and held equal to the served schema by test/contract/wireParity.test.ts (C-1).
// This file imports nothing.

/** `GET /api/v1/forecast/reorder/summary` (`forecast.view`): how many items need reordering (the rule is in `copy/overview.ts`). */
export interface ReorderSummary {
  items_below_reorder_point: number;
}
