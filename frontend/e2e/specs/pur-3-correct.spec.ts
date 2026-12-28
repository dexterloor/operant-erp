import type { Page } from '@playwright/test';
import { approve, dayFromToday, draft, fact, status, supplierWith } from '../support/purchasing.ts';
import { loseAnswer, main, pick } from '../support/screens.ts';
import { expect, test } from '../support/test.ts';

const box = (page: Page, name: string) => main(page).getByRole('textbox', { name });
const button = (page: Page, name: string) => main(page).getByRole('button', { name, exact: true });
const expected = (page: Page) => main(page).getByLabel('Expected delivery (optional)');

/** The scenarios' draft: 30 at 3.10 EUR, to Main, by Bea. The supplier lists a second item. */
async function theDraft() {
  const supplier = await supplierWith('3.10', '12.00');
  const day = dayFromToday(7);
  const order = await draft(supplier, [{ quantity: '30', cost: '3.10' }], { expected: day });
  const [first, second] = supplier.items;
  return { order, day, first, second };
}

// Given a draft of 30 at 3.10 EUR
// When Bea changes the quantity to 40
// Then the line shows 40 and the total is 124.00 EUR
test('PUR-3.a A quantity on a draft is changed', async ({ openAs }) => {
  const { order } = await theDraft();
  const bea = await openAs('bea', order.path);
  await expect(fact(bea, 'Total')).toHaveText('93.00 EUR');
  await box(bea, 'Quantity, line 1').fill('40');
  await button(bea, 'Save line 1').click();
  await expect(fact(bea, 'Total')).toHaveText('124.00 EUR');
  await bea.goto(order.path);
  await expect(fact(bea, 'Total')).toHaveText('124.00 EUR');
  await expect(box(bea, 'Quantity, line 1')).toHaveValue('40');
});

// Given a draft whose total is 93.00 EUR
// When Bea deletes its line and restores it
// Then the total goes to 0.00 EUR and back, with the same line
test('PUR-3.b A line is deleted and brought back', async ({ openAs }) => {
  const { order, first } = await theDraft();
  const bea = await openAs('bea', order.path);
  await expect(fact(bea, 'Total')).toHaveText('93.00 EUR');
  await button(bea, 'Delete line 1').click();
  await expect(main(bea).getByText('This draft has no lines yet.', { exact: true })).toBeVisible();
  await expect(fact(bea, 'Total')).toHaveText('0.00 EUR');
  await button(bea, `Restore line 1 (${first.sku})`).click();
  await expect(fact(bea, 'Total')).toHaveText('93.00 EUR');
  await expect(box(bea, 'Quantity, line 1')).toHaveValue('30');
  await expect(main(bea).getByRole('row').filter({ has: bea.getByRole('button', { name: 'Save line 1' }) })).toContainText(first.sku);
});

// Given Bea has chosen an item for a new line
// When she leaves the quantity empty and presses Add line
// Then she is told what is needed, and no line is added
test('PUR-3.c A line needs a quantity above zero', async ({ openAs }) => {
  const { order, second } = await theDraft();
  const bea = await openAs('bea', order.path);
  await pick(main(bea).getByRole('combobox', { name: 'Item, new line' }), second.sku);
  await button(bea, 'Add line').click();
  await expect(main(bea).getByText('Enter a quantity greater than 0.', { exact: true })).toBeVisible();
  await expect(box(bea, 'Quantity, new line')).toHaveAccessibleDescription(/Enter a quantity greater than 0\./);
  await test.step('focus moves to the field that is wrong (STATES.md, ST-3)', () => expect.soft(box(bea, 'Quantity, new line')).toBeFocused());
  await bea.goto(order.path);
  await expect(fact(bea, 'Total')).toHaveText('93.00 EUR');
  await expect(button(bea, 'Save line 1')).toBeVisible();
  await expect(button(bea, 'Save line 2')).toHaveCount(0);
});

// Given a draft that is delivered to Main
// When Bea chooses Overflow and a day 10 days from today, and saves
// Then both are still there after a reload
test('PUR-3.d The delivery warehouse and the expected day are changed', async ({ openAs }) => {
  const { order } = await theDraft();
  const day = dayFromToday(10);
  const bea = await openAs('bea', order.path);
  const deliverTo = main(bea).getByRole('combobox', { name: 'Deliver to' });
  await expect(deliverTo.getByRole('option', { selected: true })).toContainText('Main');
  await pick(deliverTo, 'Overflow');
  await expected(bea).fill(day);
  await button(bea, 'Save').click();
  await expect(main(bea).getByRole('status').filter({ hasText: `${order.number} was saved.` }).first()).toBeAttached();
  await bea.goto(order.path);
  await expect(deliverTo.getByRole('option', { selected: true })).toContainText('Overflow');
  await expect(expected(bea)).toHaveValue(day);
});

// Given Bea has the draft open and Paul has approved it in the meantime
// When she changes the expected delivery and saves
// Then she is told that it is ordered, and the order is as Paul approved it
test('PUR-3.e The order was approved while the buyer was still changing it', async ({ openAs }) => {
  const { order, day } = await theDraft();
  const bea = await openAs('bea', order.path);
  await expected(bea).fill(dayFromToday(10));
  await approve(order);
  await button(bea, 'Save').click();
  await expect(main(bea).getByText('Not saved', { exact: true })).toBeVisible();
  await expect(main(bea).getByText(`${order.number} is no longer a draft: it's ordered, so only its expected delivery can be changed.`, { exact: true })).toBeVisible();
  await test.step('focus moves to what was refused (STATES.md, ST-3)', () => expect.soft(main(bea).getByText('Not saved', { exact: true })).toBeFocused());
  await bea.goto(order.path);
  await expect(status(bea)).toHaveText('Ordered');
  await expect(fact(bea, 'Total')).toHaveText('93.00 EUR');
  await expect(fact(bea, 'Deliver to')).toContainText('Main');
  await button(bea, 'Change expected delivery').click();
  await expect(bea.getByRole('dialog').locator('input[type="date"]')).toHaveValue(day);
});

// Given Bea has filled in a new line
// When it is saved and the answer never reaches her
// Then she is told to check the lines, and after a reload it is there once
test('PUR-3.f The answer is lost while a line is being added', async ({ openAs }) => {
  const { order, second } = await theDraft();
  const bea = await openAs('bea', order.path);
  await pick(main(bea).getByRole('combobox', { name: 'Item, new line' }), second.sku);
  await box(bea, 'Quantity, new line').fill('20');
  const { status: answered } = await loseAnswer(bea, `${order.path}/lines`);
  await button(bea, 'Add line').click();
  expect(await answered).toBe(201);
  await expect(main(bea).getByText(`We can't tell whether ${second.sku} was added. Check this order's lines before you try again.`, { exact: true })).toBeVisible();
  await bea.goto(order.path);
  await expect(main(bea).getByRole('row').filter({ hasText: second.sku }).filter({ has: bea.getByRole('button', { name: /^Save line \d+$/ }) })).toHaveCount(1);
  await expect(box(bea, 'Quantity, line 2')).toHaveValue('20');
  await expect(button(bea, 'Save line 3')).toHaveCount(0);
});
