import type { ReorderSuggestion } from '@/lib/api/overview';

// Overview O-2: reorder suggestions as the API serves them (six decimals on a quantity, four on a cost), shared by the loader,
// page and view tests.

/** A distinct record id per number, so a link to the wrong record is seen. */
export const uuid = (family: number, n: number) => `${String(family).padStart(8, '0')}-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** Row `n`: 4 on hand, 2 on order, point 10, quantity 20, suggested 20, a supplier with terms. */
export const suggestion = (n = 1, over: Partial<ReorderSuggestion> = {}): ReorderSuggestion => ({
  id: uuid(1, n),
  inventory_item: { id: uuid(1, n), sku: `SKU-${n}`, name: `Item ${n}` },
  unit_of_measure_code: 'EA',
  qty_on_hand_total: '4.000000',
  qty_on_order: '2.000000',
  reorder_point: '10.000000',
  reorder_quantity: '20.000000',
  suggested_quantity: '20.000000',
  preferred_supplier: { id: uuid(2, n), name: `Supplier ${n}` },
  lead_time_days: 14,
  unit_cost: '4.5000',
  currency_code: 'EUR',
  ...over,
});

export const suggestions = (count: number): ReorderSuggestion[] => Array.from({ length: count }, (_, i) => suggestion(i + 1));

/** The served collection. */
export const listBody = (items: readonly unknown[], over: Record<string, unknown> = {}) => ({ items, next_cursor: null, previous_cursor: null, tenant_has_rows: true, ...over });
