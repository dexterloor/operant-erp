import type { Page } from '@playwright/test';
import { approve, dayFromToday, deliver, draft, expectInList, fact, history, status, supplierWith, written } from '../support/purchasing.ts';
import { box, inBox, loseAnswer, main } from '../support/screens.ts';
import { expect, test } from '../support/test.ts';

const ACTION = 'Change expected delivery';
const APPROVED = 'Approved a purchase order';
// Every sentence of a changed, set or cleared day has these words.
const DAY_CHANGED = 'the expected delivery';
const OLD = -5;
const NEW = 3;

const change = (page: Page) => main(page).getByRole('button', { name: ACTION, exact: true });
const day = (page: Page) => box(page).getByLabel('Expected delivery (optional)');
const save = (page: Page) => box(page).getByRole('button', { name: 'Save', exact: true });

/** The scenarios' late order: approved, and expected five days ago. */
async function lateOrder() {
  const supplier = await supplierWith('4.50');
  const order = await draft(supplier, [{ quantity: '20', cost: '4.50' }], { expected: dayFromToday(OLD) });
  await approve(order);
  return { supplier, order };
}

// Given an order that was expected 5 days ago and is still Ordered
// When Bea chooses 3 days from today and saves
// Then the order and the Open list show the new day, and History has both days and her name
test('PUR-6.a The supplier gives a new day', async ({ openAs }) => {
  const { supplier, order } = await lateOrder();
  const [before, after] = [written(dayFromToday(OLD)), written(dayFromToday(NEW))];
  const bea = await openAs('bea', order.path);
  await expect(status(bea)).toHaveText('Ordered');
  await change(bea).click();
  await expect(inBox(bea, `Now: ${before}.`)).toBeVisible();
  await expect(inBox(bea, `The app doesn't tell ${supplier.name}: agree the new day with them yourself.`)).toBeVisible();
  await day(bea).fill(dayFromToday(NEW));
  await save(bea).click();
  await expect(box(bea)).toHaveCount(0);

  await bea.goto(order.path);
  await expect(fact(bea, 'Expected delivery')).toContainText(after);
  await expect(history(bea, `Changed the expected delivery from ${before} to ${after}`)).toContainText('Bea Buyer');
  await expectInList(bea, 'open', order.number);
  await expect(main(bea).getByRole('row').filter({ hasText: order.number })).toContainText(after);
});

// Given an approved order with an expected day
// When Bea clears the day and saves
// Then the order shows "Not set"
test("PUR-6.b The supplier can't say when", async ({ openAs }) => {
  const { order } = await lateOrder();
  const bea = await openAs('bea', order.path);
  await change(bea).click();
  await day(bea).fill('');
  await save(bea).click();
  await expect(box(bea)).toHaveCount(0);
  await bea.goto(order.path);
  await expect(fact(bea, 'Expected delivery')).toContainText('Not set');
});

// Given Bea has the box open
// When she saves without changing the day
// Then she is told to choose another, and History has no new row
test('PUR-6.c Saving the same day does nothing', async ({ openAs }) => {
  const { order } = await lateOrder();
  const bea = await openAs('bea', order.path);
  await change(bea).click();
  await save(bea).click();
  await expect(inBox(bea, 'Choose a different day, or clear the date.')).toBeVisible();
  await test.step('focus moves to the field that is wrong (STATES.md, ST-3)', () => expect.soft(day(bea)).toBeFocused());
  await bea.goto(order.path);
  // The approval shows that History has been read, so a missing change means that there is none.
  await expect(history(bea, APPROVED)).toHaveCount(1);
  await expect(history(bea, DAY_CHANGED)).toHaveCount(0);
  await expect(fact(bea, 'Expected delivery')).toContainText(written(dayFromToday(OLD)));
});

// Given an order that has been received in full
// When Bea opens it
// Then her button to change the day is gone
test('PUR-6.d A closed order keeps its day', async ({ openAs }) => {
  const { order } = await lateOrder();
  const bea = await openAs('bea', order.path);
  // It is there while the order is open, so that it is gone afterwards means something.
  await expect(change(bea)).toBeVisible();
  await deliver(order, 'wes', { quantity: '20', into: 'A-01' });
  await bea.goto(order.path);
  await expect(main(bea).getByText('This order is closed: it was received in full.', { exact: true })).toBeVisible();
  await expect(change(bea)).toHaveCount(0);
});

// Given Bea has chosen a new day
// When it is saved, the answer never reaches her, and she presses Save again
// Then she was told how, the box closes, the order has the new day, and History has one change
test('PUR-6.e The answer is lost while the day is being changed', async ({ openAs }) => {
  const { order } = await lateOrder();
  const bea = await openAs('bea', order.path);
  await change(bea).click();
  await day(bea).fill(dayFromToday(NEW));
  const { status: answered, later } = await loseAnswer(bea, `${order.path}/expected-date-change`);
  await save(bea).click();
  expect(await answered).toBe(200);
  await expect(inBox(bea, "We couldn't reach the server.")).toBeVisible();
  await expect(inBox(bea, "We can't tell whether the day was changed. Press Save to try again.")).toBeVisible();
  await save(bea).click();
  await expect(box(bea)).toHaveCount(0);
  expect(later).toEqual([200]);
  await bea.goto(order.path);
  await expect(fact(bea, 'Expected delivery')).toContainText(written(dayFromToday(NEW)));
  await expect(history(bea, DAY_CHANGED)).toHaveCount(1);
});
