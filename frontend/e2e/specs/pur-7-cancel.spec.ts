import type { Page } from '@playwright/test';
import type { Person } from '../support/people.ts';
import { approve, deliver, draft, expectInList, expectLine, expectNotInList, expectStock, history, receipts, status, supplierWith } from '../support/purchasing.ts';
import { box, button, confirmed, inBox, loseAnswer, main } from '../support/screens.ts';
import { expect, test } from '../support/test.ts';

const ACTION = 'Cancel order';
const CANCELLED = 'Cancelled a purchase order';
const receive = (page: Page) => main(page).getByRole('link', { name: 'Receive', exact: true });

/** An approved order of one line: the scenarios' 15 sprockets unless said otherwise. */
async function ordered({ quantity = '15', cost = '12.00', by = 'bea', approver = 'paul' }: { quantity?: string; cost?: string; by?: Person; approver?: Person } = {}) {
  const supplier = await supplierWith(cost);
  const order = await draft(supplier, [{ quantity, cost }], { by });
  await approve(order, approver);
  return { order, item: supplier.items[0] };
}

// Given an order that is Ordered, with nothing received
// When Paul cancels it and gives a reason
// Then it is Cancelled and closed, it is in that list and not in Open, and History names him
test('PUR-7.a An order we no longer want is cancelled', async ({ openAs }) => {
  const { order } = await ordered();
  const paul = await openAs('paul', order.path);
  await expect(button(paul, ACTION)).toBeVisible();
  await button(paul, ACTION).click();
  await box(paul).getByRole('textbox', { name: 'Reason (optional)' }).fill('Customer changed their mind');
  await box(paul).getByRole('button', { name: ACTION, exact: true }).click();
  await expect(box(paul)).toHaveCount(0);
  await expect(status(paul)).toHaveText('Cancelled');
  await expect(main(paul).getByText('This order is closed: it was cancelled.', { exact: true })).toBeVisible();
  await expect(history(paul, CANCELLED)).toContainText('Paul Purchasing');
  await expect(history(paul, CANCELLED)).toContainText('Customer changed their mind');
  await expectInList(paul, 'cancelled', order.number);
  await expectNotInList(paul, 'open', order.number);
  // Paul never receives, so Wes's page is the one that would offer it.
  const wes = await openAs('wes', order.path);
  await expect(status(wes)).toHaveText('Cancelled');
  await expect(receive(wes)).toHaveCount(0);
});

// Given 20 of 50 have been received into B-01
// When Paul cancels the order
// Then he was told that they stay, the line has 20 and 30 never received, and the receipt and the stock are still there
test('PUR-7.b The rest of a part-received order is cancelled', async ({ openAs }) => {
  const { order, item } = await ordered({ quantity: '50', cost: '3.10' });
  await deliver(order, 'wes', { quantity: '20', into: 'B-01' });
  const paul = await openAs('paul', order.path);
  await expect(status(paul)).toHaveText('Partly received');
  await button(paul, ACTION).click();
  await expect(box(paul).getByText('Goods already received stay in stock, and their receipts stay as they are.')).toBeVisible();
  await box(paul).getByRole('button', { name: ACTION, exact: true }).click();
  await expect(box(paul)).toHaveCount(0);
  await paul.goto(order.path);
  await expect(status(paul)).toHaveText('Cancelled');
  await expectLine(paul, 1, { Received: '20', 'Never received': '30' });
  await expect(receipts(paul)).toHaveCount(1);
  await expectStock(await openAs('wes', '/stock'), item, { 'B-01': '20' });
});

// Given Paul raised an order and Olivia approved it
// When he tries to cancel it
// Then he was told beforehand, is refused, and it is still Ordered
test('PUR-7.c Nobody cancels an order they raised', async ({ openAs }) => {
  const { order } = await ordered({ by: 'paul', approver: 'olivia' });
  const paul = await openAs('paul', order.path);
  await button(paul, ACTION).click();
  await expect(inBox(paul, "You raised this order, so someone else has to cancel it, unless you're an owner.")).toBeVisible();
  await box(paul).getByRole('button', { name: ACTION, exact: true }).click();
  await expect(inBox(paul, 'Not cancelled')).toBeVisible();
  await expect(inBox(paul, "You raised this order, so you can't cancel it yourself.")).toBeVisible();
  await paul.goto(order.path);
  await expect(status(paul)).toHaveText('Ordered');
});

// Given Bea may raise orders but not cancel them
// When she opens one that is Ordered
// Then there is no Cancel order button
test("PUR-7.d A buyer isn't offered to cancel", async ({ openAs }) => {
  const { order } = await ordered();
  const bea = await openAs('bea', order.path);
  await expect(button(bea, 'Change expected delivery')).toBeVisible();
  await expect(button(bea, ACTION)).toHaveCount(0);
});

// Given Paul has the order open, and Wes then receives all of it
// When Paul cancels without reloading
// Then he is told that it was received meanwhile, and the order is Received
test('PUR-7.e The goods arrive while the order is being cancelled', async ({ openAs }) => {
  const { order } = await ordered();
  const paul = await openAs('paul', order.path);
  await expect(status(paul)).toHaveText('Ordered');
  await deliver(order, 'wes', { quantity: '15', into: 'A-01' });
  await confirmed(paul, ACTION);
  await expect(inBox(paul, 'Not cancelled')).toBeVisible();
  await expect(inBox(paul, `${order.number} was received in full meanwhile, so it can't be cancelled.`)).toBeVisible();
  await paul.goto(order.path);
  await expect(status(paul)).toHaveText('Received');
});

// Given Olivia, an owner, has raised an order and approved it
// When she cancels it
// Then it is Cancelled, and History names her
test('PUR-7.f An owner may cancel their own order', async ({ openAs }) => {
  const { order } = await ordered({ quantity: '5', cost: '4.50', by: 'olivia', approver: 'olivia' });
  const olivia = await openAs('olivia', order.path);
  await confirmed(olivia, ACTION);
  await expect(status(olivia)).toHaveText('Cancelled');
  await expect(history(olivia, CANCELLED)).toContainText('Olivia Owner');
});

// Given Paul has the box open
// When the cancellation is saved, the answer never reaches him, and he presses Cancel order again
// Then he was told how, the box closes, the order is Cancelled, and History has one cancellation
test('PUR-7.g The answer is lost while cancelling', async ({ openAs }) => {
  const { order } = await ordered();
  const paul = await openAs('paul', order.path);
  const { status: answered, later } = await loseAnswer(paul, `${order.path}/cancellation`);
  await confirmed(paul, ACTION);
  expect(await answered).toBe(200);
  await expect(inBox(paul, "We couldn't reach the server.")).toBeVisible();
  await expect(inBox(paul, `We can't tell whether ${order.number} was cancelled. Press Cancel order to try again.`)).toBeVisible();
  await box(paul).getByRole('button', { name: ACTION, exact: true }).click();
  await expect(box(paul)).toHaveCount(0);
  // The second press is what settled it: the server says that the order is already cancelled.
  expect(later).toEqual([409]);
  await paul.goto(order.path);
  await expect(status(paul)).toHaveText('Cancelled');
  await expect(history(paul, CANCELLED)).toHaveCount(1);
});
