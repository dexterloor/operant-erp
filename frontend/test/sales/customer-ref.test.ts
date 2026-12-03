import { describe, expect, it } from 'vitest';
import { CUSTOMER_PAGE } from '@/copy/customers';
import { FULFIL, PICK_QUEUE, SALES_ORDER_PAGE, SALES_ORDERS_LIST, salesCustomerRef } from '@/copy/sales';
import { isPickList, isPickQueueEntry } from '@/lib/sales/load';
import { isSalesOrder } from '@/lib/sales/orders';

// Sales S-2c (s3-s2c-ux-copy.md Revision 1 — FINAL §3 and F-4; BK-48): a customer on a sales screen is `{code} — {name}`,
// the code first, as the customer page titles itself. The three loaders' guards require the served `code`, so a body
// whose customer lacks it is a server error rather than a row reading "undefined — {name}". The warehouse reference is
// unchanged: `{id, name}` (BK-48 N-5).

const CUSTOMER = { id: 'c1', code: 'NW-01', name: 'Northwind' };
const WAREHOUSE = { id: 'w1', name: 'Main' };
const ENTRY = { id: 'o1', order_number: 'SO-000001', status: 'confirmed', ordered_at: '2026-03-01T09:00:00Z', customer: CUSTOMER, warehouse: WAREHOUSE };
const PICK = { id: 'o1', order_number: 'SO-000001', status: 'confirmed', customer: CUSTOMER, warehouse: WAREHOUSE, ship_to_line: '1 High Street', ship_to_city: 'Leeds', ship_to_postal_code: 'LS1 1AA', ship_to_country_code: 'GB', lines: [] };
const ORDER = {
  id: 'o1',
  order_number: 'SO-000001',
  status: 'draft',
  customer: CUSTOMER,
  warehouse: WAREHOUSE,
  currency_code: 'GBP',
  total_amount: '0.0000',
  ordered_at: null,
  created_by: null,
  ship_to_line: '1 High Street',
  ship_to_city: 'Leeds',
  ship_to_postal_code: 'LS1 1AA',
  ship_to_country_code: 'GB',
  archived_at: null,
};

const GUARDS: [string, (x: unknown) => boolean, Record<string, unknown>][] = [
  ['isPickQueueEntry', isPickQueueEntry, ENTRY],
  ['isPickList', isPickList, PICK],
  ['isSalesOrder', isSalesOrder, ORDER],
];

describe('S-2c F-4 — the customer guard requires the served code', () => {
  it.each(GUARDS)('%s accepts {id, code, name}', (_name, guard, body) => {
    expect(guard(body)).toBe(true);
  });

  it.each(GUARDS)('%s refuses a customer without code, or with a non-string code', (_name, guard, body) => {
    expect(guard({ ...body, customer: { id: CUSTOMER.id, name: CUSTOMER.name } })).toBe(false);
    expect(guard({ ...body, customer: { ...CUSTOMER, code: null } })).toBe(false);
  });

  it.each(GUARDS)('%s keeps the warehouse at {id, name} (BK-48 N-5)', (_name, guard, body) => {
    expect(guard({ ...body, warehouse: { id: 'w1', name: 'Main' } })).toBe(true);
  });
});

describe('S-2c §3.1 — one form, the customer page’s', () => {
  it('salesCustomerRef is "{code} — {name}", the same string CUSTOMER_PAGE.title gives', () => {
    expect(salesCustomerRef('NW-01', 'Northwind')).toBe('NW-01 — Northwind');
    expect(salesCustomerRef('NW-01', 'Northwind')).toBe(CUSTOMER_PAGE.title('NW-01', 'Northwind'));
  });

  it('both parts render as served: no trimming, no fallback for an empty code', () => {
    expect(salesCustomerRef('', ' Northwind ')).toBe(' —  Northwind ');
  });

  it('the four keys that carry a customer carry the code first (§3.2, §3.3)', () => {
    expect(PICK_QUEUE.rowLinkName('SO-000123', 'NW-01', 'Northwind')).toBe('SO-000123, NW-01 — Northwind');
    expect(SALES_ORDERS_LIST.rowLinkName('SO-000123', 'NW-01', 'Northwind')).toBe('SO-000123, NW-01 — Northwind');
    expect(FULFIL.title('SO-000123', 'NW-01', 'Northwind')).toBe('Pick list for SO-000123 — NW-01 — Northwind');
    expect(SALES_ORDER_PAGE.title('SO-000123', 'NW-01', 'Northwind')).toBe('SO-000123 — NW-01 — Northwind');
  });
});
