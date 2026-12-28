import type { Page } from '@playwright/test';
import { dayFromToday, draft, expectInList, expectNotInList, fact, orderOn, status, supplierPaidIn, supplierWith } from '../support/purchasing.ts';
import { chooseFrom, heading, loseAnswer, main, pick } from '../support/screens.ts';
import { expect, test } from '../support/test.ts';

const NO_ACCESS = "You don't have access to creating purchase orders.";

const create = (page: Page) => main(page).getByRole('button', { name: 'Create purchase order', exact: true });
const deliverTo = (page: Page) => main(page).getByRole('combobox', { name: 'Deliver to' });
const expected = (page: Page) => main(page).getByLabel('Expected delivery (optional)');
const newItemChoice = (page: Page) => main(page).getByRole('combobox', { name: 'Item, new line' });

// Given Bea is on New purchase order
// When she chooses a supplier, Main and a day 14 days from today, and creates it
// Then it is a Draft without lines, 0.00 EUR, in the Draft list and not in the Open list
test('PUR-2.a A new order starts as a draft that commits nobody', async ({ openAs }) => {
  const supplier = await supplierWith();
  const day = dayFromToday(14);
  const bea = await openAs('bea', '/purchase-orders/new');
  await chooseFrom(bea, 'Choose a supplier', 'Search by name or code', supplier.code);
  await pick(deliverTo(bea), 'MAIN');
  await expected(bea).fill(day);
  await create(bea).click();

  await expect(heading(bea)).toHaveText(new RegExp(`^PO-\\d{6} — ${supplier.name}$`));
  await test.step('focus moves to the new page (STATES.md, ST-11)', () => expect.soft(heading(bea)).toBeFocused());
  await expect(status(bea)).toHaveText('Draft');
  await expect(main(bea).getByText('This draft has no lines yet.', { exact: true })).toBeVisible();
  await expect(fact(bea, 'Total')).toHaveText('0.00 EUR');
  await expect(expected(bea)).toHaveValue(day);
  await expect(main(bea).getByText("This is a draft. It can be changed or deleted until it's approved.", { exact: true })).toBeVisible();
  const { number } = await orderOn(bea);
  await expectInList(bea, 'draft', number);
  await expectNotInList(bea, 'open', number);
});

// Given Bea is on New purchase order
// When she chooses a supplier who is paid in euros
// Then the page says that the order's currency is EUR, the supplier's
test("PUR-2.b The order takes the supplier's currency", async ({ openAs }) => {
  const euros = await supplierWith();
  const pounds = await supplierPaidIn('GBP');
  const says = (code: string) => `Currency: ${code}, this supplier's. Costs on this order are in it, and it can't be changed later.`;
  const bea = await openAs('bea', '/purchase-orders/new');
  await chooseFrom(bea, 'Choose a supplier', 'Search by name or code', euros.code);
  await expect(main(bea).getByText(says('EUR'), { exact: true })).toBeVisible();
  // Another supplier's currency, or a page that always says EUR would pass.
  await chooseFrom(bea, 'Change supplier', 'Search by name or code', pounds.code);
  await expect(main(bea).getByText(says('GBP'), { exact: true })).toBeVisible();
});

// Given Bea is on New purchase order and has chosen nothing
// When she presses Create purchase order
// Then she is told to choose both, and no order is made
test('PUR-2.c Supplier and warehouse are needed', async ({ openAs }) => {
  const bea = await openAs('bea', '/purchase-orders/new');
  const sent: string[] = [];
  bea.on('request', (r) => {
    if (r.method() === 'POST' && new URL(r.url()).pathname.endsWith('/purchase-orders')) sent.push(r.url());
  });
  await create(bea).click();
  await expect(main(bea).getByRole('group', { name: 'Supplier' }).getByText('Choose a supplier.', { exact: true })).toBeVisible();
  await expect(main(bea).getByText("Choose where it's delivered to.", { exact: true })).toBeVisible();
  await expect(deliverTo(bea)).toHaveAccessibleDescription(/Choose where it's delivered to\./);
  await test.step('focus moves to the first field that is wrong (STATES.md, ST-3)', () => expect.soft(main(bea).getByRole('button', { name: 'Choose a supplier', exact: true })).toBeFocused());
  await expect(bea).toHaveURL(/\/purchase-orders\/new$/);
  // An order without a supplier would have no name to look for in the Draft list, so the request is what is watched.
  expect(sent).toEqual([]);
});

// Given a new draft for a supplier who lists the item at 4.50 EUR
// When Bea adds 12 and changes the cost from 4.50 to 4.20
// Then the line is 12 at 4.20, 50.40 EUR in all, and the supplier's page still says 4.50
test("PUR-2.d A line starts at the supplier's catalogue cost", async ({ openAs }) => {
  const supplier = await supplierWith('4.50');
  const [{ sku }] = supplier.items;
  const order = await draft(supplier, []);
  const bea = await openAs('bea', order.path);
  await pick(newItemChoice(bea), sku);
  const cost = main(bea).getByRole('textbox', { name: 'Unit cost, new line' });
  // The boxes show the cost as it is stored, 4.5000, where the rest of the app shows 4.50. The amount is what counts here.
  await expect(cost).toHaveValue(/^4\.50(00)?$/);
  await main(bea).getByRole('textbox', { name: 'Quantity, new line' }).fill('12');
  await cost.fill('4.20');
  await main(bea).getByRole('button', { name: 'Add line', exact: true }).click();
  await expect(fact(bea, 'Total')).toHaveText('50.40 EUR');
  await expect(main(bea).getByRole('row').filter({ hasText: sku }).filter({ has: bea.getByRole('button', { name: 'Save line 1' }) })).toHaveCount(1);
  await expect(main(bea).getByRole('textbox', { name: 'Quantity, line 1' })).toHaveValue('12');
  await expect(main(bea).getByRole('textbox', { name: 'Unit cost, line 1' })).toHaveValue(/^4\.20(00)?$/);

  await bea.goto(`/suppliers/${supplier.id}`);
  const listed = main(bea).getByRole('row').filter({ hasText: sku });
  await expect(listed).toContainText('4.50');
  await expect(listed).not.toContainText('4.20');
});

// Given two suppliers, each with items of their own
// When Bea opens the items for a line of the first supplier's draft
// Then only that supplier's items are there, and the page says so
test('PUR-2.e Only what the supplier sells can be ordered from them', async ({ openAs }) => {
  const supplier = await supplierWith('4.50', '7.25');
  await supplierWith('12.00');
  const bea = await openAs('bea', (await draft(supplier, [])).path);
  await expect(newItemChoice(bea).getByRole('option')).toHaveText(['Choose an item', ...supplier.items.map(({ sku }) => `${sku} — End-to-end ${sku}`)]);
  await expect(main(bea).getByText(`Only items in ${supplier.name}'s catalogue can be added.`)).toBeVisible();
});

// Given Wes may look at purchase orders but not create them
// When he opens the list, and then the address of a new order
// Then nothing is offered, and the address names the permission it needs
test("PUR-2.f An order can't be raised by someone who may not", async ({ openAs }) => {
  const wes = await openAs('wes', '/purchase-orders');
  await expect(heading(wes)).toHaveText('Purchase orders');
  await expect(main(wes).getByRole('searchbox', { name: 'Search by order number' })).toBeVisible();
  await expect(main(wes).getByRole('link', { name: 'New purchase order' })).toHaveCount(0);
  await wes.goto('/purchase-orders/new');
  await expect(heading(wes)).toHaveText(NO_ACCESS);
  await expect(main(wes).getByText('Create purchase orders', { exact: true })).toBeVisible();
});

// Given Bea has filled in a new order
// When it is saved and the answer never reaches her
// Then she is told to check the Draft list, her choices are kept, and the list has the order once
test('PUR-2.g The answer is lost while an order is being created', async ({ openAs }) => {
  const supplier = await supplierWith();
  const day = dayFromToday(14);
  const bea = await openAs('bea', '/purchase-orders/new');
  await chooseFrom(bea, 'Choose a supplier', 'Search by name or code', supplier.code);
  await pick(deliverTo(bea), 'MAIN');
  await expected(bea).fill(day);
  const { status: answered } = await loseAnswer(bea, '/purchase-orders');
  await create(bea).click();
  expect(await answered).toBe(201);
  await expect(main(bea).getByText("We couldn't reach the server.", { exact: true })).toBeVisible();
  await expect(main(bea).getByText("We can't tell whether the purchase order was created. Check the Draft list before you try again.", { exact: true })).toBeVisible();
  await expect(main(bea).getByRole('group', { name: 'Supplier' })).toContainText(supplier.name);
  await expect(deliverTo(bea).getByRole('option', { selected: true })).toContainText('MAIN');
  await expect(expected(bea)).toHaveValue(day);

  await bea.goto(`/purchase-orders?supplier_id=${supplier.id}&status=draft`);
  await expect(main(bea).getByRole('link', { name: /^PO-\d{6}$/ })).toHaveCount(1);
});
