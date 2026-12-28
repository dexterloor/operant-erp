import type { Page } from '@playwright/test';
import { request } from '../support/people.ts';
import { approve, draft, fact, orderOn, status, supplierWith, type Item, type Supplier } from '../support/purchasing.ts';
import { heading, main, pick } from '../support/screens.ts';
import { expect, test, type Undo } from '../support/test.ts';

const create = (page: Page) => main(page).getByRole('button', { name: 'Create purchase order', exact: true });
const tick = (page: Page, item: Item) => main(page).getByRole('checkbox', { name: `Order ${item.sku}`, exact: true });
const suggestion = (page: Page, item: Item) => main(page).getByRole('row').filter({ hasText: item.sku });

/** An item like the demo's WID-003: 15 on order, reorder point 20, reorder quantity 30, from a supplier of its own at 12.00 EUR. */
async function suggested(undo: Undo): Promise<{ supplier: Supplier; item: Item }> {
  const supplier = await supplierWith('12.00');
  const [item] = supplier.items;
  // Two zeros: never reorder. Otherwise it would stay on everyone's Overview.
  undo(() => request('adam', 'PATCH', `/items/${item.id}`, { reorder_point: '0', reorder_quantity: '0' }));
  await request('adam', 'PATCH', `/items/${item.id}`, { supplier_id: supplier.id, reorder_point: '20', reorder_quantity: '30' });
  await approve(await draft(supplier, [{ quantity: '15', cost: '12.00' }]));
  return { supplier, item };
}

/** From Overview to the supplier's suggestions. Overview shows the first five suppliers, so it may take one more press. */
async function follow(page: Page, supplier: Supplier, item: Item): Promise<void> {
  await page.goto('/overview');
  await expect(suggestion(page, item)).toBeVisible();
  const link = main(page).getByRole('link', { name: `Order from ${supplier.name} (1 item)`, exact: true });
  // A press before the page has woken up is lost, so it is pressed until the link is there.
  await expect(async () => {
    if ((await link.count()) === 0) await main(page).getByRole('button', { name: 'Show all suppliers', exact: true }).click({ timeout: 1000 });
    await expect(link).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 15_000 });
  await link.click();
  await expect(heading(page)).toHaveText('New purchase order');
}

// Given Overview lists an item: 15 on order, reorder point 20, reorder quantity 30
// When Bea follows the link for its supplier, leaves it ticked, delivers to Main and creates the order
// Then a new Draft for that supplier has one line: 30 at 12.00, 360.00 EUR
test('PUR-10.a Suggested items become a draft', async ({ openAs, undo }) => {
  const { supplier, item } = await suggested(undo);
  const bea = await openAs('bea', '/overview');
  const cell = (name: string) => suggestion(bea, item).locator(`td[data-label="${name}"]`);
  await expect(cell('On order')).toHaveText('15');
  await expect(cell('Reorder point')).toHaveText('20');
  await expect(cell('Reorder quantity')).toHaveText('30');
  await follow(bea, supplier, item);
  await expect(tick(bea, item)).toBeChecked();
  await pick(main(bea).getByRole('combobox', { name: 'Deliver to' }), 'MAIN');
  await create(bea).click();

  await expect(heading(bea)).toHaveText(new RegExp(`^PO-\\d{6} — ${supplier.name}$`));
  const { path } = await orderOn(bea);
  await bea.goto(path);
  await expect(status(bea)).toHaveText('Draft');
  await expect(main(bea).getByRole('row').filter({ hasText: item.sku }).filter({ has: bea.getByRole('button', { name: 'Save line 1' }) })).toHaveCount(1);
  await expect(main(bea).getByRole('textbox', { name: 'Quantity, line 1' })).toHaveValue('30');
  await expect(main(bea).getByRole('textbox', { name: 'Unit cost, line 1' })).toHaveValue(/^12\.00(00)?$/);
  await expect(main(bea).getByRole('textbox', { name: 'Quantity, line 2' })).toHaveCount(0);
  await expect(fact(bea, 'Total')).toHaveText('360.00 EUR');
});

// Given the item is already on a draft that isn't approved
// When Bea follows the same link again
// Then the item is still listed, not ticked, and says which draft it is on
test("PUR-10.b An item already on a draft isn't ordered twice by accident", async ({ openAs, undo }) => {
  const { supplier, item } = await suggested(undo);
  const order = await draft(supplier, [{ quantity: '30', cost: '12.00' }]);
  const bea = await openAs('bea', '/overview');
  await follow(bea, supplier, item);
  // The page looks for drafts after it has opened; before that, nothing is ticked anyway.
  await expect(suggestion(bea, item)).toContainText('Already on draft');
  await expect(suggestion(bea, item).getByRole('link', { name: order.number, exact: true })).toBeVisible();
  await expect(tick(bea, item)).not.toBeChecked();
});

// Given Bea has opened the suggestions of the supplier
// When she clears all and presses Create purchase order
// Then she is told to choose one, and no order is made
test('PUR-10.c At least one item must be chosen', async ({ openAs, undo }) => {
  const { supplier, item } = await suggested(undo);
  const bea = await openAs('bea', '/overview');
  await follow(bea, supplier, item);
  await expect(tick(bea, item)).toBeChecked();
  const sent: string[] = [];
  bea.on('request', (r) => {
    if (r.method() === 'POST' && new URL(r.url()).pathname.endsWith('/purchase-orders')) sent.push(r.url());
  });
  await main(bea).getByRole('button', { name: 'Clear all', exact: true }).click();
  await expect(tick(bea, item)).not.toBeChecked();
  await create(bea).click();
  await expect(main(bea).getByText('Choose at least one item.', { exact: true })).toBeVisible();
  expect(sent).toEqual([]);
  await bea.goto(`/purchase-orders?supplier_id=${supplier.id}&status=draft`);
  await expect(main(bea).getByRole('paragraph').filter({ hasText: `No draft purchase orders for ${supplier.code} — ${supplier.name}.` })).toBeVisible();
});

// Given a draft for 30 of the item
// When Paul approves it and Bea opens Overview again
// Then the item is no longer listed: 45 on order is above its reorder point of 20
test('PUR-10.d Approving the draft takes the item off the list', async ({ openAs, undo }) => {
  const { supplier, item } = await suggested(undo);
  const order = await draft(supplier, [{ quantity: '30', cost: '12.00' }]);
  const bea = await openAs('bea', '/overview');
  await expect(suggestion(bea, item)).toBeVisible();
  await approve(order);
  await bea.goto('/overview');
  // The demo's own suggestions keep the table there. Without it, a list that failed to load would look the same.
  await expect(main(bea).getByRole('table'), 'the demo has no suggestions of its own: fill it again').toBeVisible();
  await expect(suggestion(bea, item)).toHaveCount(0);
});
