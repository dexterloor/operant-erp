// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { Read } from '@/lib/bff/reads';
import { loadSalesCustomerChoices, loadSalesShippingAddresses, loadSalesWarehouseChoices } from '@/lib/sales/orders';

// Sales S-3: the create page's three choice loaders (lib/sales/orders.ts), over a recording `Read`. Each sends exactly what
// its read takes, validates the members the page reads, and keeps nothing else: the customer choice is the live view only
// (never archived, limit, sort); the addresses are the whole set, shipping ones only, a non-null cursor a server error; the
// warehouses are the live view, no query.

const recording = (body: unknown) => {
  const calls: { op: string; query: string | undefined; params: unknown }[] = [];
  const read: Read = async (op, req = {}) => {
    calls.push({ op, query: req.query?.toString(), params: req.params });
    return { kind: 'ok', body } as Awaited<ReturnType<Read>>;
  };
  return { read, calls };
};
const CUSTOMER = { id: 'c1', code: 'NW', name: 'Northwind', country_code: 'GB', currency_code: 'GBP', payment_terms_days: 30, archived_at: null };
const SHIP = { id: 'a1', kind: 'shipping', line: '1 High Street', city: 'Leeds', postal_code: 'LS1 1AA', country_code: 'GB' };
const BILL = { id: 'a2', kind: 'billing', line: '9 Bank Row', city: 'York', postal_code: 'YO1 9CC', country_code: 'GB' };

describe('S-3 choice loaders', () => {
  it('ListCustomers: the live view, q only when typed, at most one cursor; keeps the five chosen members only', async () => {
    const { read, calls } = recording({ items: [CUSTOMER], next_cursor: 'n', previous_cursor: null, tenant_has_rows: true });
    const r = await loadSalesCustomerChoices(read, { q: 'NO', cursor: { after: 'x' } });
    expect(calls).toEqual([{ op: 'ListCustomers', query: 'q=NO&after=x', params: undefined }]);
    expect(r).toEqual({ kind: 'ok', items: [{ id: 'c1', code: 'NW', name: 'Northwind', currency_code: 'GBP', archived_at: null }], nextCursor: 'n', previousCursor: null, tenantHasRows: true });
  });

  it('ListCustomers: a row without code or currency_code, or no tenant_has_rows, is a server error', async () => {
    for (const body of [
      { items: [{ ...CUSTOMER, code: undefined }], next_cursor: null, previous_cursor: null, tenant_has_rows: true },
      { items: [{ ...CUSTOMER, currency_code: undefined }], next_cursor: null, previous_cursor: null, tenant_has_rows: true },
      { items: [CUSTOMER], next_cursor: null, previous_cursor: null },
    ]) expect(await loadSalesCustomerChoices(recording(body).read, { q: '', cursor: null })).toEqual({ kind: 'server-error' });
  });

  it('ListCustomerAddresses: the customer id and nothing else; only shipping addresses, served order', async () => {
    const { read, calls } = recording({ items: [BILL, SHIP], next_cursor: null, previous_cursor: null, tenant_has_rows: true });
    expect(await loadSalesShippingAddresses(read, 'c1')).toEqual({ kind: 'ok', addresses: [SHIP] });
    expect(calls).toEqual([{ op: 'ListCustomerAddresses', query: undefined, params: { id: 'c1' } }]);
  });

  it('ListCustomerAddresses: a non-null cursor (a cut set) or a malformed address is a server error, never a silent cut', async () => {
    expect(await loadSalesShippingAddresses(recording({ items: [SHIP], next_cursor: 'n', previous_cursor: null }).read, 'c1')).toEqual({ kind: 'server-error' });
    expect(await loadSalesShippingAddresses(recording({ items: [SHIP], next_cursor: null, previous_cursor: 'p' }).read, 'c1')).toEqual({ kind: 'server-error' });
    expect(await loadSalesShippingAddresses(recording({ items: [{ ...SHIP, city: undefined }], next_cursor: null, previous_cursor: null }).read, 'c1')).toEqual({ kind: 'server-error' });
  });

  it('ListWarehouses: no query at all; keeps id, code and name', async () => {
    const { read, calls } = recording({ items: [{ id: 'w1', code: 'MAIN', name: 'Main', country_code: 'GB', archived_at: null }], next_cursor: null, previous_cursor: null, tenant_has_rows: true });
    expect(await loadSalesWarehouseChoices(read)).toEqual({ kind: 'ok', warehouses: [{ id: 'w1', code: 'MAIN', name: 'Main' }] });
    expect(calls).toEqual([{ op: 'ListWarehouses', query: '', params: undefined }]);
  });

  it('a failed read passes through as its kind', async () => {
    const failing: Read = async () => ({ kind: 'forbidden' }) as Awaited<ReturnType<Read>>;
    expect(await loadSalesWarehouseChoices(failing)).toEqual({ kind: 'forbidden' });
    expect(await loadSalesShippingAddresses(failing, 'c1')).toEqual({ kind: 'forbidden' });
  });
});
