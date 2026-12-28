import { expect, type Locator, type Page } from '@playwright/test';
import { request, type Person } from './people.ts';
import { mainWarehouse, newItem, runId } from './records.ts';
import { button, confirmed, heading, idIn, main, pick, says } from './screens.ts';

export interface Item {
  readonly id: string;
  readonly sku: string;
}
/** `Costs` is the list asked for, so that a test can take exactly that many items without checking. */
export interface Supplier<Costs extends readonly string[] = readonly string[]> {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly items: { readonly [K in keyof Costs]: Item };
}

/** A supplier of the test's own, with one new item in its catalogue for each cost. */
export const supplierWith = <const Costs extends readonly string[]>(...costs: Costs): Promise<Supplier<Costs>> => supplierPaidIn('EUR', ...costs);
export async function supplierPaidIn<const Costs extends readonly string[]>(currency: 'EUR' | 'GBP', ...costs: Costs): Promise<Supplier<Costs>> {
  const code = `E2E-${runId()}`;
  const name = `End-to-end ${code}`;
  const { id } = await request<{ id: string }>('bea', 'POST', '/suppliers', { code, name, country_code: 'DE', currency_code: currency });
  const items: Item[] = [];
  for (const [i, cost] of costs.entries()) {
    const sku = `${code}-${i + 1}`;
    const item = await newItem(sku);
    await request('bea', 'POST', `/suppliers/${id}/products`, { inventory_item_id: item, supplier_sku: sku, unit_cost: cost, lead_time_days: 7 });
    items.push({ id: item, sku });
  }
  return { id, code, name, items: items as Supplier<Costs>['items'] };
}

/** The day `n` days from today, as a date field holds it. "Today" is the day in the browser's time zone, not this machine's. */
export function dayFromToday(n: number): string {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const day = new Date(`${today}T12:00:00Z`);
  day.setUTCDate(day.getUTCDate() + n);
  return day.toISOString().slice(0, 10);
}

export interface Order {
  readonly number: string;
  readonly path: string;
}
/** The order whose page is open. */
export async function orderOn(page: Page): Promise<Order> {
  await expect(heading(page)).toHaveText(/^PO-\d{6} — /);
  return { number: (await heading(page).innerText()).slice(0, 'PO-000000'.length), path: `/purchase-orders/${idIn(page)}` };
}

/** A draft made through the API, to Main unless another warehouse's id is given. `lines` are quantities of the supplier's items, in their order. */
export async function draft(supplier: Supplier, lines: readonly { readonly quantity: string; readonly cost: string }[], { by = 'bea', expected, warehouse }: { readonly by?: Person; readonly expected?: string; readonly warehouse?: string } = {}): Promise<Order> {
  const made = await request<{ id: string; order_number: string }>(by, 'POST', '/purchase-orders', {
    supplier_id: supplier.id,
    warehouse_id: warehouse ?? (await mainWarehouse()),
    currency_code: 'EUR',
    // An empty list is refused; no list makes an order without lines.
    ...(lines.length === 0 ? {} : { lines: lines.map(({ quantity, cost }, i) => ({ inventory_item_id: supplier.items[i]?.id, quantity, unit_cost: cost })) }),
    // A day is kept as noon UTC, as the page sends it.
    ...(expected === undefined ? {} : { expected_at: `${expected}T12:00:00Z` }),
  });
  return { number: made.order_number, path: `/purchase-orders/${made.id}` };
}

/** The scenarios' draft: 30 at 3.10 EUR, to Main, in 7 days, by Bea. The supplier lists a second item, at 12.00. */
export async function theDraft() {
  const supplier = await supplierWith('3.10', '12.00');
  const day = dayFromToday(7);
  return { supplier, day, order: await draft(supplier, [{ quantity: '30', cost: '3.10' }], { expected: day }) };
}

export const approve = (order: Order, by: Person = 'paul') => request(by, 'POST', `${order.path}/approval`, {});

/** A delivery to Main recorded through the API: how many of each of the order's lines, from the first, and where. */
export async function deliver(order: Order, by: Person, ...arrived: readonly { readonly quantity: string; readonly into: string }[]): Promise<{ readonly id: string; readonly receipt_number: string }> {
  const { items: lines } = await request<{ items: readonly { id: string }[] }>(by, 'GET', `${order.path}/lines`);
  const { items: places } = await request<{ items: readonly { id: string; code: string }[] }>(by, 'GET', `/warehouses/${await mainWarehouse()}/locations`);
  return request(by, 'POST', `${order.path}/goods-receipts`, {
    lines: arrived.map(({ quantity, into }, i) => ({ purchase_order_line_id: lines[i]?.id, quantity, storage_location_id: places.find(({ code }) => code === into)?.id })),
  });
}

export type List = 'open' | 'draft' | 'received' | 'cancelled';
/** Searches one of the lists for an order's full number, among everyone's orders. */
async function search(page: Page, list: List, number: string): Promise<void> {
  await page.goto(`/purchase-orders?status=${list}`);
  await main(page).getByRole('searchbox', { name: 'Search by order number' }).fill(number);
}
export async function expectInList(page: Page, list: List, number: string): Promise<void> {
  await search(page, list, number);
  await expect(main(page).getByRole('table').getByRole('row')).toHaveCount(2);
  await expect(main(page).getByRole('table').getByRole('link', { name: number, exact: true })).toBeVisible();
}
export async function expectNotInList(page: Page, list: List, number: string): Promise<void> {
  await search(page, list, number);
  // Shown only once the search has answered. The same words are also spoken, so the paragraph is asked for.
  await expect(main(page).getByRole('paragraph').filter({ hasText: `No ${list} order's number starts with “${number}”.` })).toBeVisible();
}

/** Searches the deleted orders for a full number, and gives its one row. */
export async function inArchived(page: Page, number: string): Promise<Locator> {
  await page.goto('/purchase-orders');
  const search = main(page).getByRole('searchbox', { name: 'Search archived orders by order number' });
  // A press before the page has woken up is lost, so it is pressed until the archived orders are there.
  await expect(async () => {
    if (!(await search.isVisible())) await button(page, 'Archived').click({ timeout: 1000 });
    await expect(search).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 15_000 });
  await search.fill(number);
  const rows = main(page).getByRole('table').getByRole('row');
  await expect(rows).toHaveCount(2);
  const row = rows.filter({ has: page.getByRole('link', { name: number, exact: true }) });
  await expect(row).toBeVisible();
  return row;
}

/** Records a delivery from the order's page: for each line, how many and where. */
export async function receive(page: Page, order: Order, ...lines: readonly { readonly quantity: string; readonly into: string }[]): Promise<void> {
  await main(page).getByRole('link', { name: 'Receive', exact: true }).click();
  await expect(heading(page)).toHaveText(`Receive a delivery for ${order.number}`);
  for (const [i, { quantity, into }] of lines.entries()) {
    await main(page).getByRole('textbox', { name: `Receiving now, line ${i + 1}` }).fill(quantity);
    await pick(main(page).getByRole('combobox', { name: `Location, line ${i + 1}` }), into);
  }
  await confirmed(page, 'Record receipt');
}

/** The receipts listed on an order's page. */
export const receipts = (page: Page): Locator => main(page).getByRole('link', { name: /^GR-\d+/ });
export async function expectNoReceipts(page: Page): Promise<void> {
  // Without the sentence, receipts that failed to load would look the same.
  await expect(says(page, 'Nothing has been received on this order yet.')).toBeVisible();
  await expect(receipts(page)).toHaveCount(0);
}

/** The order's status, beside its heading. "Ordered" and "Received" are column headings too, so it is never looked for elsewhere. */
export const status = (page: Page): Locator => main(page).locator('header h1 + *');

/** What the order's page shows for one of its facts, such as Total. */
export const fact = (page: Page, name: string): Locator => main(page).locator('dl').getByText(name, { exact: true }).locator('xpath=self::dt/following-sibling::dd[1]');

/** A date field's day as the app writes it: 2026-12-28 is 28 Dec 2026. */
export function written(day: string): string {
  const [year, month, date] = day.split('-').map(Number);
  return `${date} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][(month ?? 0) - 1]} ${year}`;
}

/** The rows of the History at the end of a record's page that say this. */
export const history = (page: Page, sentence: string): Locator => main(page).getByRole('row').filter({ hasText: sentence });

/** Checks some cells of one line of an order, by column heading. */
export async function expectLine(page: Page, line: number, cells: Readonly<Record<string, string>>): Promise<void> {
  const lines = main(page).getByRole('region', { name: 'Lines', exact: true }).getByRole('table').first();
  await expect(lines).toBeVisible();
  const headings = await lines.getByRole('columnheader').allTextContents();
  const row = lines.getByRole('row').nth(line);
  for (const [column, words] of Object.entries({ Line: String(line), ...cells })) {
    expect(headings, `the lines have no column ${column}`).toContain(column);
    await expect(row.getByRole('cell').nth(headings.indexOf(column)), `line ${line}, ${column}`).toHaveText(words);
  }
}

/**
 * Checks everywhere an item is on hand, on its Stock on hand page. A place is all that its Location cell says, marks included:
 * `B-01`, or `Q-01 Quarantine`. No places means none on hand.
 */
export async function expectStock(page: Page, item: Item, places: Readonly<Record<string, string>>): Promise<void> {
  await page.goto(`/stock?inventory_item_id=${item.id}`);
  if (Object.keys(places).length === 0) {
    await expect(main(page).getByRole('paragraph').filter({ hasText: `${item.sku} hasn't been stored in any location yet.` })).toBeVisible();
    return expect(main(page).getByRole('table')).toHaveCount(0);
  }
  const rows = main(page).getByRole('table').getByRole('row');
  await expect(rows).toHaveCount(1 + Object.keys(places).length);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Stock on hand — ${item.sku}`);
  for (const [place, quantity] of Object.entries(places)) {
    const row = rows.filter({ has: page.locator('td[data-label="Location"]').filter({ hasText: new RegExp(`^${place}$`) }) });
    await expect(row.locator('td[data-label="On hand"]'), `${item.sku} in ${place}`).toHaveText(quantity);
  }
}
