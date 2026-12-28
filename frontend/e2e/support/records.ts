import { randomBytes } from 'node:crypto';
import { request, type Json } from './people.ts';

interface Row extends Json {
  readonly id: string;
}
interface Rows {
  readonly items: readonly Row[];
}

/** New for each run, so a scenario meets only its own records and stock can be compared exactly. */
export const runId = () => `${Date.now().toString(36)}${randomBytes(2).toString('hex')}`.toUpperCase();

async function findBy(path: string, field: string, value: string): Promise<string> {
  const { items } = await request<Rows>('olivia', 'GET', path);
  const row = items.find((r) => r[field] === value);
  if (!row) throw new Error(`The demo has no ${value}: fill it with make demo-populate.`);
  return row.id;
}
export const mainWarehouse = () => findBy('/warehouses', 'code', 'MAIN');
export const shelf = async () => findBy(`/warehouses/${await mainWarehouse()}/locations`, 'code', 'A-01');

/** An item with no stock and no history, made by the administrator. */
export async function newItem(sku: string): Promise<string> {
  return (await request<Row>('adam', 'POST', '/items', { sku, name: `End-to-end ${sku}`, unit_of_measure_code: 'EA' })).id;
}

/** The first count of an item on shelf A-01, by the warehouse operator. */
export async function countIn(itemId: string, quantity: string): Promise<void> {
  await request('wes', 'POST', '/stock-movements/adjustments', { inventory_item_id: itemId, storage_location_id: await shelf(), counted_quantity: quantity, version: null, note: 'End-to-end test: first count' });
}

/** What is on hand of one item, by location code. */
export async function onHand(itemId: string): Promise<Record<string, number>> {
  const { items } = await request<{ items: readonly { storage_location: { code: string }; qty_on_hand: string }[] }>('wes', 'GET', `/stock?inventory_item_id=${itemId}`);
  return Object.fromEntries(items.map((r) => [r.storage_location.code, Number(r.qty_on_hand)]));
}

export async function shipmentsOf(orderId: string): Promise<number> {
  return (await request<Rows>('sara', 'GET', `/fulfilments?sales_order_id=${orderId}`)).items.length;
}

/** A draft sales order for CUS-001, made as the sales rep. */
export async function newSalesOrder(itemId: string): Promise<Row & { readonly order_number: string }> {
  const customer = await findBy('/customers?q=CUS-001', 'code', 'CUS-001');
  const [address] = (await request<Rows>('olivia', 'GET', `/customers/${customer}/addresses`)).items;
  return request('sara', 'POST', '/sales-orders', {
    customer_id: customer,
    ship_to_address_id: address?.id,
    warehouse_id: await mainWarehouse(),
    currency_code: 'EUR',
    lines: [{ inventory_item_id: itemId, quantity: '1', unit_price: '9.90' }],
  });
}

export async function customersWithCode(code: string): Promise<number> {
  return (await request<Rows>('sara', 'GET', `/customers?q=${code}`)).items.length;
}
