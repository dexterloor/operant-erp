import { describe, expect, it } from 'vitest';
import { isOrderable, orderGap, suggestionsFrom, suggestsNothing, suppliersToOrderFrom } from '@/lib/overview/orderable';
import type { ReorderSuggestion } from '@/lib/api/overview';
import { suggestion, uuid } from './suggestions';

// Which suggestions can start an order: the one rule behind Overview's links and the new-order page.

const from = (n: number, supplier: number, name: string, over: Partial<ReorderSuggestion> = {}) => suggestion(n, { preferred_supplier: { id: uuid(2, supplier), name }, ...over });

describe('orderable', () => {
  it.each<[string, Partial<ReorderSuggestion>, ReturnType<typeof orderGap>]>([
    ['a supplier, a cost and a quantity', {}, null],
    ['the smallest quantity served', { suggested_quantity: '0.000001' }, null],
    ['no supplier', { preferred_supplier: null, lead_time_days: null, unit_cost: null, currency_code: null }, 'no-supplier'],
    ['no catalogue entry', { lead_time_days: null, unit_cost: null, currency_code: null }, 'not-in-catalogue'],
    ['a quantity of 0', { suggested_quantity: '0.000000' }, 'no-quantity'],
    // Overview shows this as 0 too: the rendered figure decides, never a comparison of strings.
    ['a quantity of 0 with other decimals', { suggested_quantity: '0.0' }, 'no-quantity'],
    // Two reasons: the catalogue is said first.
    ['no catalogue entry and 0', { lead_time_days: null, unit_cost: null, currency_code: null, suggested_quantity: '0.000000' }, 'not-in-catalogue'],
  ])('%s → %s', (_name, over, gap) => {
    const row = suggestion(1, over);
    expect(orderGap(row)).toBe(gap);
    expect(isOrderable(row)).toBe(gap === null);
  });

  it('suggestsNothing is the rendered 0', () => {
    expect(suggestsNothing({ suggested_quantity: '0.000000' })).toBe(true);
    expect(suggestsNothing({ suggested_quantity: '10.000000' })).toBe(false);
  });

  it('suggestionsFrom keeps one supplier’s rows, those that can’t be ordered too, in served order', () => {
    const rows = [from(3, 1, 'Acme'), from(1, 2, 'Bolt'), from(2, 1, 'Acme', { suggested_quantity: '0.000000' }), suggestion(4, { preferred_supplier: null })];
    expect(suggestionsFrom(rows, uuid(2, 1)).map((r) => r.inventory_item.sku)).toEqual(['SKU-3', 'SKU-2']);
  });
});

describe('suppliersToOrderFrom', () => {
  it('counts only orderable rows, most items first, then name, then id; a supplier with none is left out', () => {
    const rows = [
      from(1, 1, 'Zed'),
      from(2, 3, 'Bolt'),
      from(3, 2, 'Bolt'),
      from(4, 4, 'Acme'),
      from(5, 5, 'Mill'),
      from(6, 5, 'Mill'),
      from(7, 4, 'Acme', { suggested_quantity: '0.000000' }),
      from(8, 6, 'None', { lead_time_days: null, unit_cost: null, currency_code: null }),
      suggestion(9, { preferred_supplier: null, lead_time_days: null, unit_cost: null, currency_code: null }),
    ];
    expect(suppliersToOrderFrom(rows)).toEqual([
      { id: uuid(2, 5), name: 'Mill', items: 2 },
      { id: uuid(2, 4), name: 'Acme', items: 1 },
      { id: uuid(2, 2), name: 'Bolt', items: 1 },
      { id: uuid(2, 3), name: 'Bolt', items: 1 },
      { id: uuid(2, 1), name: 'Zed', items: 1 },
    ]);
  });
});
