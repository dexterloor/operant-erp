// Served answers, as the contract writes them. Typed loosely on purpose: the tests also send what the contract forbids.

export const reorder = (over: Record<string, unknown> = {}) => ({
  sku: 'BRK-10',
  item_name: 'Bracket',
  unit_of_measure_code: 'EA',
  qty_on_hand_total: '3.000000',
  qty_on_order: '0.000000',
  reorder_point: '10.000000',
  reorder_quantity: '25.000000',
  suggested_quantity: '25.000000',
  preferred_supplier: 'Bolt & Co',
  lead_time_days: 7,
  ...over,
});

export const purchase = (over: Record<string, unknown> = {}) => ({
  order_number: 'PO-000123',
  status: 'partially_received',
  supplier: 'Bolt & Co',
  warehouse: 'Main',
  ordered_day: '2026-12-01',
  expected_day: '2026-12-28',
  days_late: 0,
  sku: 'BRK-10',
  item_name: 'Bracket',
  quantity_outstanding: '40.000000',
  unit_of_measure_code: 'BOX',
  ...over,
});

export const stock = (over: Record<string, unknown> = {}) => ({
  sku: 'BRK-10',
  item_name: 'Bracket',
  unit_of_measure_code: 'EA',
  warehouse: 'Main',
  qty_on_hand: '20.000000',
  ...over,
});

export const sale = (over: Record<string, unknown> = {}) => ({
  order_number: 'SO-000456',
  status: 'partially_fulfilled',
  customer_code: 'CUST-01',
  customer: 'Acme Ltd',
  warehouse: 'Main',
  sku: 'BRK-10',
  item_name: 'Bracket',
  quantity_outstanding: '40.000000',
  unit_of_measure_code: 'BOX',
  ...over,
});

/** A topic no build knows: what a topic the server gains later looks like here. */
export const LATER = 'returns_to_check';

export const part = (over: Record<string, unknown> = {}) => ({
  outcome: 'answered',
  topic: 'items_to_reorder',
  answer: '1 item needs reordering.',
  read_as: 'I read this as: items to reorder, from all suppliers.',
  note: null,
  total: 1,
  cut_off: false,
  link: 'overview',
  items_to_reorder: null,
  item_stock: null,
  purchases_on_the_way: null,
  sales_to_ship: null,
  ...over,
});

export const reorderPart = (rows: unknown[], over: Record<string, unknown> = {}) => part({ total: rows.length, items_to_reorder: rows, ...over });
export const STOCK_NOTE = 'On hand counts everything, including any stock in quarantine or already promised on confirmed sales orders, so some of it may not be free to ship.';
export const stockPart = (rows: unknown[], over: Record<string, unknown> = {}) =>
  part({ topic: 'item_stock', answer: '20 EA on hand, in 1 warehouse.', read_as: 'I read this as: stock on hand, item "bracket".', note: STOCK_NOTE, link: 'stock', total: rows.length, item_stock: rows, ...over });
export const salesPart = (rows: unknown[], over: Record<string, unknown> = {}) =>
  part({ topic: 'sales_to_ship', answer: '1 sales order line is still to ship, for any customer and any item.', read_as: 'I read this as: sales still to ship, any customer, any item.', link: 'sales_orders', total: rows.length, sales_to_ship: rows, ...over });
export const declined = (over: Record<string, unknown> = {}) => part({ outcome: 'not_covered', topic: null, answer: "I can't answer that.", read_as: null, total: null, link: null, ...over });
