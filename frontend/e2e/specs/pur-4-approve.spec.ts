import { request } from '../support/people.ts';
import { dayFromToday, draft, expectInList, expectLine, expectNotInList, fact, history, status, supplierWith, theDraft, written } from '../support/purchasing.ts';
import { box, button, confirmed, inBox, loseAnswer, main, spoken } from '../support/screens.ts';
import { expect, test } from '../support/test.ts';

const APPROVED = 'Approved a purchase order';

// Given a draft raised by Bea
// When Paul presses Approve
// Then a box says what he commits to, and Go back leaves the order a Draft
test('PUR-4.a The approver sees what they commit to', async ({ openAs }) => {
  const { supplier, day, order } = await theDraft();
  const paul = await openAs('paul', order.path);
  await button(paul, 'Approve').click();
  await expect(box(paul).getByRole('heading', { name: `Approve ${order.number}?`, exact: true })).toBeVisible();
  for (const words of [`Supplier: ${supplier.name}`, 'Deliver to: Main', `Expected delivery: ${written(day)}`, 'Total: 93.00 EUR']) await expect(inBox(paul, words)).toBeVisible();
  await expect(box(paul).getByText(`The app doesn't send it to ${supplier.name}: send it to them yourself.`)).toBeVisible();
  await box(paul).getByRole('button', { name: 'Go back', exact: true }).click();
  await expect(box(paul)).toHaveCount(0);
  await paul.goto(order.path);
  await expect(status(paul)).toHaveText('Draft');
});

// Given Paul has that box open
// When he presses Approve
// Then the order is Ordered today, its lines are fixed, it is in the Open list, and History names him
test('PUR-4.b An approved order is open and its lines are fixed', async ({ openAs }) => {
  const { supplier, order } = await theDraft();
  const paul = await openAs('paul', order.path);
  // They are there on a draft, so that they are gone afterwards means something.
  await expect(button(paul, 'Delete purchase order')).toBeVisible();
  await expect(main(paul).getByRole('textbox', { name: 'Quantity, line 1' })).toBeVisible();
  await expect(button(paul, 'Add line')).toBeVisible();
  await confirmed(paul, 'Approve');
  await expect(spoken(paul, `${order.number} is approved and now ordered. Deliveries can be received against it. Remember to send the order to ${supplier.name}: the app doesn't.`)).toBeAttached();
  await expect(status(paul)).toHaveText('Ordered');
  await expect(fact(paul, 'Ordered on')).toContainText(written(dayFromToday(0)));
  await expectLine(paul, 1, { Ordered: '30', Received: '0' });
  await expect(main(paul).getByRole('textbox')).toHaveCount(0);
  await expect(button(paul, 'Add line')).toHaveCount(0);
  await expect(button(paul, 'Delete purchase order')).toHaveCount(0);
  await expect(history(paul, APPROVED)).toContainText('Paul Purchasing');
  await expectInList(paul, 'open', order.number);
  await expectNotInList(paul, 'draft', order.number);
});

// Given Paul has raised an order himself
// When he tries to approve it
// Then he was told beforehand, is refused, and can only go back; the order is still a Draft
test('PUR-4.c Nobody approves an order they raised', async ({ openAs }) => {
  const order = await draft(await supplierWith('4.50'), [{ quantity: '5', cost: '4.50' }], { by: 'paul' });
  const paul = await openAs('paul', order.path);
  await button(paul, 'Approve').click();
  await expect(inBox(paul, "You raised this order, so someone else has to approve it, unless you're an owner.")).toBeVisible();
  await box(paul).getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(inBox(paul, 'Not approved')).toBeVisible();
  await expect(inBox(paul, 'You raised this order. It needs a different approver.')).toBeVisible();
  await test.step('focus moves to what was refused (STATES.md, ST-3)', () => expect.soft(inBox(paul, 'Not approved')).toBeFocused());
  await expect(box(paul).getByRole('button')).toHaveText(['Go back']);
  await paul.goto(order.path);
  await expect(status(paul)).toHaveText('Draft');
});

// Given Olivia, an owner, has raised an order
// When she approves it
// Then it is Ordered, and History names her
test('PUR-4.d An owner may approve their own order', async ({ openAs }) => {
  const order = await draft(await supplierWith('4.50'), [{ quantity: '5', cost: '4.50' }], { by: 'olivia' });
  const olivia = await openAs('olivia', order.path);
  await confirmed(olivia, 'Approve');
  await expect(status(olivia)).toHaveText('Ordered');
  await expect(history(olivia, APPROVED)).toContainText('Olivia Owner');
});

// Given Bea may raise orders but not approve them
// When she opens a draft
// Then there is no Approve button
test("PUR-4.e A buyer isn't offered approval", async ({ openAs }) => {
  const { order } = await theDraft();
  const bea = await openAs('bea', order.path);
  await expect(button(bea, 'Delete purchase order')).toBeVisible();
  await expect(button(bea, 'Approve')).toHaveCount(0);
});

// Given an order without lines
// When Paul tries to approve it
// Then he is refused, and it is still a Draft
test("PUR-4.f An order without lines can't be approved", async ({ openAs }) => {
  const order = await draft(await supplierWith(), []);
  const paul = await openAs('paul', order.path);
  await confirmed(paul, 'Approve');
  await expect(inBox(paul, 'Not approved')).toBeVisible();
  await expect(inBox(paul, "This purchase order has no lines, so it can't be approved. It can be approved once it has at least one line.")).toBeVisible();
  await paul.goto(order.path);
  await expect(status(paul)).toHaveText('Draft');
});

// Given Paul has the draft open and reads 30, 93.00 EUR, and Bea then changes the quantity to 300
// When Paul approves without reloading
// Then he is refused, and after Go back the page shows 300 and 930.00 EUR, still a Draft
test('PUR-4.g The order changed after the approver read it', async ({ openAs }) => {
  const { order } = await theDraft();
  const paul = await openAs('paul', order.path);
  const quantity = main(paul).getByRole('textbox', { name: 'Quantity, line 1' });
  await expect(quantity).toHaveValue('30');
  await expect(fact(paul, 'Total')).toHaveText('93.00 EUR');
  const { items } = await request<{ items: readonly { id: string }[] }>('bea', 'GET', `${order.path}/lines`);
  await request('bea', 'PATCH', `${order.path}/lines/${items[0]?.id}`, { quantity: '300' });
  await confirmed(paul, 'Approve');
  await expect(inBox(paul, 'Not approved')).toBeVisible();
  await expect(inBox(paul, "This purchase order has changed since you last checked it, so it hasn't been approved. Check it again before you approve it.")).toBeVisible();
  await box(paul).getByRole('button', { name: 'Go back', exact: true }).click();
  // Without a reload: that the page has caught up is what the scenario is about.
  await expect(quantity).toHaveValue('300');
  await expect(fact(paul, 'Total')).toHaveText('930.00 EUR');
  await paul.goto(order.path);
  await expect(status(paul)).toHaveText('Draft');
});

// Given Paul has the box open
// When the approval is saved, the answer never reaches him, and he presses Approve again
// Then the box closes, the order is Ordered, and History has one approval
test('PUR-4.h The answer is lost while approving', async ({ openAs }) => {
  const { order } = await theDraft();
  const paul = await openAs('paul', order.path);
  const { status: answered, later } = await loseAnswer(paul, `${order.path}/approval`);
  await confirmed(paul, 'Approve');
  expect(await answered).toBe(200);
  await expect(inBox(paul, "We couldn't reach the server.")).toBeVisible();
  await expect(inBox(paul, `We can't tell whether ${order.number} was approved. Press Approve to try again.`)).toBeVisible();
  await box(paul).getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(box(paul)).toHaveCount(0);
  // The second press is what settled it: the server says that the order is no longer a draft.
  expect(later).toEqual([409]);
  await expect(status(paul)).toHaveText('Ordered');
  await paul.goto(order.path);
  // The server never approves twice, so the count proves little; that the box closed is the proof.
  await expect(history(paul, APPROVED)).toHaveCount(1);
});
