import { describe, expect, it } from 'vitest';
import type { SalesOrder } from '@/lib/api/sales';
import type { Read } from '@/lib/bff/reads';
import { loadPickList } from '@/lib/sales/load';
import { loadDeletedSalesOrderLines, loadSalesOrderLines } from '@/lib/sales/orders';
import { loadShipment, loadShipments } from '@/lib/sales/shipments';

// A sales line's unit comes with the line (`unit_of_measure_code`, required and never null on the wire). Each loader's line
// guard requires it to be a string: a line without one makes the whole read a server error, so no page can show a bare
// quantity. An unknown code is still a string and renders as sent.

const ID = 'e1b2c3d4-0000-4000-8000-000000000003';
const answering = (body: unknown): Read => async () => ({ kind: 'ok', body });
/** The line's unit as a broken contract could send it: left out, or not a string. */
const BROKEN = [
  ['missing', {}],
  ['a number', { unit_of_measure_code: 5 }],
  ['null', { unit_of_measure_code: null }],
] as const;

const PICK_LINE = {
  sales_order_line: { id: 'l1', line_number: 1 },
  inventory_item: { id: 'i1', sku: 'SKU-1', name: 'Bolt' },
  quantity: '5.000000',
  quantity_fulfilled: '0.000000',
  quantity_outstanding: '5.000000',
  candidate_bins: [],
};
const pickList = (unit: object) => ({
  id: ID,
  order_number: 'SO-000001',
  status: 'confirmed',
  customer: { id: 'c', code: 'NW-01', name: 'Northwind' },
  warehouse: { id: 'w', name: 'Main' },
  ship_to_line: '1 High Street',
  ship_to_city: 'Leeds',
  ship_to_postal_code: 'LS1 1AA',
  ship_to_country_code: 'GB',
  lines: [{ ...PICK_LINE, unit_of_measure_code: 'EA' }, { ...PICK_LINE, ...unit }],
});

const SHIPMENT_LINE = {
  id: 'a1',
  sales_order_line: { id: 'l1', line_number: 1 },
  inventory_item: { id: 'i1', sku: 'SKU-1', name: 'Bolt' },
  quantity: '2.000000',
  storage_location: { id: 's1', code: 'A-01' },
};
const shipment = (unit: object) => ({
  id: ID,
  fulfilment_number: 'FUL-000001',
  shipped_at: '2026-03-04T11:00:00Z',
  sales_order: { id: 'o', order_number: 'SO-000001' },
  shipped_by: { id: 'u', display_name: 'Wanda' },
  lines: [{ ...SHIPMENT_LINE, unit_of_measure_code: 'EA' }, { ...SHIPMENT_LINE, ...unit }],
});
const page = (items: unknown[]) => ({ items, next_cursor: null, previous_cursor: null, tenant_has_rows: true });

describe('a pick list line without its unit fails the read (plant: drop the check in load.ts `isLine`)', () => {
  it('with a unit on every line the pick list loads', async () => {
    expect((await loadPickList(answering(pickList({ unit_of_measure_code: 'KG' })), ID)).kind).toBe('ok');
  });
  for (const [name, unit] of BROKEN)
    it(`${name} → server-error`, async () => {
      expect(await loadPickList(answering(pickList(unit)), ID)).toEqual({ kind: 'server-error' });
    });
});

describe('a shipment line without its unit fails the read (plant: drop the check in shipments.ts `isShipmentLine`)', () => {
  const list = (unit: object) => loadShipments(answering(page([shipment(unit)])), { q: '', cursor: null });
  it('with a unit on every line the shipment and the list load', async () => {
    expect((await loadShipment(answering(shipment({ unit_of_measure_code: 'KG' })), ID)).kind).toBe('ok');
    expect((await list({ unit_of_measure_code: 'KG' })).kind).toBe('ok');
  });
  for (const [name, unit] of BROKEN)
    it(`${name} → server-error, for the one shipment and for a list holding it`, async () => {
      expect(await loadShipment(answering(shipment(unit)), ID)).toEqual({ kind: 'server-error' });
      expect(await list(unit)).toEqual({ kind: 'server-error' });
    });
});

describe('a sales order line without its unit fails the read (plant: drop the check in orders.ts `isSalesOrderLine`)', () => {
  const ORDER_LINE = {
    id: 'l1',
    line_number: 1,
    inventory_item: { id: 'i1', sku: 'SKU-1', name: 'Bolt' },
    quantity: '5.000000',
    quantity_fulfilled: '0.000000',
    quantity_outstanding: '5.000000',
    unit_price: '2.0000',
    archived_at: null,
  };
  const lines = (unit: object) => answering(page([{ ...ORDER_LINE, unit_of_measure_code: 'EA' }, { ...ORDER_LINE, ...unit }]));
  it('with a unit on every line the live and the deleted lines load', async () => {
    expect((await loadSalesOrderLines(lines({ unit_of_measure_code: 'KG' }), { id: ID, version: 1 } as SalesOrder)).kind).toBe('ok');
    expect((await loadDeletedSalesOrderLines(lines({ unit_of_measure_code: 'KG' }), ID)).kind).toBe('ok');
  });
  for (const [name, unit] of BROKEN)
    it(`${name} → server-error, for the live and for the deleted lines`, async () => {
      expect(await loadSalesOrderLines(lines(unit), { id: ID, version: 1 } as SalesOrder)).toEqual({ kind: 'server-error' });
      expect(await loadDeletedSalesOrderLines(lines(unit), ID)).toEqual({ kind: 'server-error' });
    });
});
