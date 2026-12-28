import type { Page } from '@playwright/test';
import { request, type Person } from '../support/people.ts';
import { approve, dayFromToday, deliver, draft, expectLine, expectNoReceipts, expectStock, receipts, receive, status, supplierWith } from '../support/purchasing.ts';
import { runId } from '../support/records.ts';
import { confirmed, heading, loseAnswer, main, pick, says, spoken } from '../support/screens.ts';
import { expect, test, type OpenAs } from '../support/test.ts';

const NO_ACCESS = "You don't have access to receiving deliveries.";
const KEPT = "What's still to come has been updated, and your entries are kept on the lines still listed, so check them before you record again.";
const TOO_MANY = `Nothing was received: line 1 would then have more received than was ordered. ${KEPT}`;
const UNSURE = "We can't tell whether the receipt was recorded. Stay on this page and press Record receipt again: it won't be recorded twice.";

const quantity = (page: Page) => main(page).getByRole('textbox', { name: 'Receiving now, line 1' });
const place = (page: Page) => main(page).getByRole('combobox', { name: 'Location, line 1' });
const record = (page: Page) => main(page).getByRole('button', { name: 'Record receipt', exact: true });

/** One line of an order that is approved: the scenarios' 50 brackets unless said otherwise. */
async function ordered(ordered = '50', cost = '3.10') {
  const supplier = await supplierWith(cost);
  const order = await draft(supplier, [{ quantity: ordered, cost }], { expected: dayFromToday(5) });
  await approve(order);
  return { order, item: supplier.items[0] };
}
const theBrackets = () => ordered();

/** The receive page, with a quantity and a location filled in. */
async function filledIn(openAs: OpenAs, path: string, n: string, into: string, by: Person = 'wes'): Promise<Page> {
  const page = await openAs(by, `${path}/receive`);
  await quantity(page).fill(n);
  await pick(place(page), into);
  return page;
}

/** Opens the order again and reads what its one line has received, and how many receipts it has. */
async function expectReceived(page: Page, path: string, received: string, toCome: string, count: number): Promise<void> {
  await page.goto(path);
  await expectLine(page, 1, { Received: received, 'Still to come': toCome });
  if (count === 0) await expectNoReceipts(page);
  else await expect(receipts(page)).toHaveCount(count);
}

// Given 50 are ordered and none is on hand
// When Wes receives 20 into B-01
// Then the order is Partly received, 20 and 30, with one receipt, and 20 are on hand in B-01
test('PUR-5.a Part of an order arrives', async ({ openAs }) => {
  const { order, item } = await theBrackets();
  const wes = await openAs('wes', order.path);
  await receive(wes, order, { quantity: '20', into: 'B-01' });
  await expect(spoken(wes, 'The order is now partly received.')).toBeAttached();
  await expect(status(wes)).toHaveText('Partly received');
  await expectReceived(wes, order.path, '20', '30', 1);
  await expectStock(wes, item, { 'B-01': '20' });
});

// Given Wes has entered 20 and chosen B-01
// When he presses Record receipt
// Then he is told that a receipt is final, and Go back keeps his entries and records nothing
test('PUR-5.b The person is told that a receipt is final before it is recorded', async ({ openAs }) => {
  const { order } = await theBrackets();
  const wes = await filledIn(openAs, order.path, '20', 'B-01');
  await record(wes).click();
  const box = wes.getByRole('dialog');
  await expect(box.getByRole('heading', { name: 'Record this receipt?', exact: true })).toBeVisible();
  await expect(box.getByText("This records 1 line into Main, in the locations you chose, straight away. A receipt can't be changed or deleted afterwards.", { exact: true })).toBeVisible();
  await box.getByRole('button', { name: 'Go back', exact: true }).click();
  await expect(box).toHaveCount(0);
  await expect(quantity(wes)).toHaveValue('20');
  await expect(place(wes).getByRole('option', { selected: true })).toContainText('B-01');
  await expectReceived(wes, order.path, '0', '50', 0);
});

// Given 50 are ordered
// When Wes records 51
// Then he is refused, his 51 is kept, and nothing is received
test('PUR-5.c More arrives than was ordered', async ({ openAs }) => {
  const { order, item } = await theBrackets();
  const wes = await filledIn(openAs, order.path, '51', 'B-01');
  await confirmed(wes, 'Record receipt');
  await expect(says(wes, 'Not recorded')).toBeVisible();
  await expect(says(wes, TOO_MANY)).toBeVisible();
  await test.step('focus moves to what was refused (STATES.md, ST-3)', () => expect.soft(says(wes, 'Not recorded')).toBeFocused());
  await expect(quantity(wes)).toHaveValue('51');
  await expectReceived(wes, order.path, '0', '50', 0);
  await expectStock(wes, item, {});
});

// Given Wes and Olivia both have the receive page open, and Olivia records all 15
// When Wes records 15 on his older page
// Then he is told that it is received in full, and nothing is recorded twice
test('PUR-5.d Two people record the same delivery', async ({ openAs }) => {
  const { order, item } = await ordered('15', '12.00');
  const wes = await filledIn(openAs, order.path, '15', 'A-01');
  await deliver(order, 'olivia', { quantity: '15', into: 'A-01' });
  await confirmed(wes, 'Record receipt');
  await expect(says(wes, `${order.number} changed while you were on this page: it's now received in full, so nothing was recorded.`)).toBeVisible();
  await expect(says(wes, `There's nothing to receive on ${order.number}: it's received in full.`)).toBeVisible();
  await expectReceived(wes, order.path, '15', '0', 1);
  await expectStock(wes, item, { 'A-01': '15' });
});

// Given Wes has entered 20
// When the receipt is saved, the answer never reaches him, and he records the same again
// Then he was told how, and there is one receipt of 20
test('PUR-5.e The answer is lost while a receipt is being recorded', async ({ openAs }) => {
  const { order, item } = await theBrackets();
  const wes = await filledIn(openAs, order.path, '20', 'B-01');
  const { status: answered, later } = await loseAnswer(wes, `${order.path}/goods-receipts`);
  await confirmed(wes, 'Record receipt');
  expect(await answered).toBe(201);
  await expect(says(wes, UNSURE)).toBeVisible();
  await confirmed(wes, 'Record receipt');
  await expect(heading(wes)).toHaveText(new RegExp(`^${order.number} — `));
  // The same answer again, for the receipt that was recorded the first time.
  expect(later).toEqual([201]);
  await expectReceived(wes, order.path, '20', '30', 1);
  await expectStock(wes, item, { 'B-01': '20' });
});

// Given the first try was saved and its answer was lost
// When Wes changes 20 to 25 and records again
// Then he is told that the first one counts, and the order has one receipt, for 20
test('PUR-5.f The answer is lost, and the person changes the quantity before trying again', async ({ openAs }) => {
  const { order, item } = await theBrackets();
  const wes = await filledIn(openAs, order.path, '20', 'B-01');
  const { status: answered, later } = await loseAnswer(wes, `${order.path}/goods-receipts`);
  await confirmed(wes, 'Record receipt');
  expect(await answered).toBe(201);
  await expect(says(wes, UNSURE)).toBeVisible();
  await quantity(wes).fill('25');
  await confirmed(wes, 'Record receipt');
  await expect(says(wes, 'Not recorded')).toBeVisible();
  await expect(says(wes, `Your earlier attempt was recorded, so this one wasn't. ${KEPT}`)).toBeVisible();
  expect(later).toEqual([409]);
  const line = main(wes).getByRole('row').filter({ has: wes.getByRole('textbox', { name: 'Receiving now, line 1' }) });
  await expect(line.getByRole('cell').nth(3)).toHaveText('20 EA');
  await expect(line.getByRole('cell').nth(4)).toHaveText('30 EA');
  await expectReceived(wes, order.path, '20', '30', 1);
  await expectStock(wes, item, { 'B-01': '20' });
});

// Given Wes has entered 20 and no location
// When he presses Record receipt
// Then he is told to choose one, and nothing is recorded
test('PUR-5.g Every line that arrived needs a place', async ({ openAs }) => {
  const { order } = await theBrackets();
  const wes = await openAs('wes', `${order.path}/receive`);
  await quantity(wes).fill('20');
  await record(wes).click();
  await expect(says(wes, 'Choose where line 1 goes.')).toBeVisible();
  await expect(place(wes)).toHaveAccessibleDescription(/Choose where line 1 goes\./);
  await test.step('focus moves to the field that is wrong (STATES.md, ST-3)', () => expect.soft(place(wes)).toBeFocused());
  await expect(wes.getByRole('dialog')).toHaveCount(0);
  await expectReceived(wes, order.path, '0', '50', 0);
});

// Given the boxes on the receive page are empty
// When Wes presses Record receipt
// Then he is told to enter something, and nothing is recorded
test("PUR-5.h An empty receipt isn't recorded", async ({ openAs }) => {
  const { order } = await theBrackets();
  const wes = await openAs('wes', `${order.path}/receive`);
  await expect(quantity(wes)).toHaveValue('');
  await record(wes).click();
  await expect(says(wes, "Enter what arrived on at least one line. A line left empty or at 0 isn't recorded.")).toBeVisible();
  await test.step('focus moves to the field that is wrong (STATES.md, ST-3)', () => expect.soft(quantity(wes)).toBeFocused());
  await expect(wes.getByRole('dialog')).toHaveCount(0);
  await expectReceived(wes, order.path, '0', '50', 0);
});

// Given 5 of 50 arrived damaged
// When Wes records 5 into quarantine and then 45 into B-01
// Then the order is Received with two receipts, and only the 5 are marked Quarantine
test('PUR-5.i Damaged goods go into quarantine', async ({ openAs }) => {
  const { order, item } = await theBrackets();
  const wes = await openAs('wes', order.path);
  await receive(wes, order, { quantity: '5', into: 'Q-01 — Quarantine' });
  await expect(status(wes)).toHaveText('Partly received');
  await receive(wes, order, { quantity: '45', into: 'B-01' });
  await expect(status(wes)).toHaveText('Received');
  await expectReceived(wes, order.path, '50', '0', 2);
  await expectStock(wes, item, { 'Q-01 Quarantine': '5', 'B-01': '45' });
});

// Given the order is delivered to Main
// When Wes opens the list of locations
// Then it has Main's four and none of Overflow's
test("PUR-5.j Only the order's own warehouse can be chosen", async ({ openAs }) => {
  const { order } = await theBrackets();
  const wes = await openAs('wes', `${order.path}/receive`);
  await expect(place(wes).getByRole('option')).toHaveText(['Choose a location', /^A-01\b/, /^A-02\b/, /^B-01\b/, /^Q-01\b/]);
});

// Given Bea may see goods receipts but not record them
// When she opens the order, and then its receive address
// Then nothing is offered, and the address names the permission it needs
test("PUR-5.k A buyer can't record a delivery", async ({ openAs }) => {
  const { order } = await theBrackets();
  const bea = await openAs('bea', order.path);
  await expect(main(bea).getByRole('button', { name: 'Change expected delivery', exact: true })).toBeVisible();
  await expect(main(bea).getByRole('link', { name: 'Receive', exact: true })).toHaveCount(0);
  await bea.goto(`${order.path}/receive`);
  await expect(heading(bea)).toHaveText(NO_ACCESS);
  await expect(says(bea, 'Receive deliveries')).toBeVisible();
});

// Given a draft
// When Wes opens it, and then its receive address
// Then nothing is offered, and the address says why
test("PUR-5.l A draft can't be received", async ({ openAs }) => {
  const order = await draft(await supplierWith('3.10'), [{ quantity: '30', cost: '3.10' }]);
  const wes = await openAs('wes', order.path);
  await expect(status(wes)).toHaveText('Draft');
  await expect(main(wes).getByRole('link', { name: 'Receive', exact: true })).toHaveCount(0);
  await wes.goto(`${order.path}/receive`);
  await expect(says(wes, `There's nothing to receive on ${order.number}: it's a draft.`)).toBeVisible();
});

// Given Wes has entered 20 and chosen a location, and Adam then deletes that location
// When Wes records it
// Then he is told beside Location, has to choose again, keeps his 20, and nothing is received
test('PUR-5.m The chosen location is deleted while the delivery is being entered', async ({ openAs, undo }) => {
  // In a warehouse of its own: the demo and other tests use the locations in Main.
  const code = `W${runId()}`;
  const { id: warehouse } = await request<{ id: string }>('adam', 'POST', '/warehouses', { code, name: `End-to-end ${code}`, country_code: 'DE' });
  // Or it would stay in everyone's Deliver to. An order that is still open keeps it from being deleted, so that goes first.
  undo(() => request('adam', 'DELETE', `/warehouses/${warehouse}`));
  await request('adam', 'POST', `/warehouses/${warehouse}/locations`, { code: 'STAYS' });
  const { id: goes } = await request<{ id: string }>('adam', 'POST', `/warehouses/${warehouse}/locations`, { code: 'GOES' });
  const order = await draft(await supplierWith('3.10'), [{ quantity: '50', cost: '3.10' }], { warehouse });
  undo(async () => {
    const { status: now } = await request<{ status: string }>('paul', 'GET', order.path);
    // A draft can only be deleted, and an approved order only cancelled.
    if (now === 'draft') await request('bea', 'DELETE', order.path);
    else await request('paul', 'POST', `${order.path}/cancellation`, { reason: 'End-to-end test: finished' });
  });
  await approve(order);

  const wes = await filledIn(openAs, order.path, '20', 'GOES');
  await request('adam', 'DELETE', `/warehouses/${warehouse}/locations/${goes}`);
  await confirmed(wes, 'Record receipt');
  await expect(place(wes)).toHaveAccessibleDescription(/This location can't take goods: it's archived, or it isn't in this order's warehouse\./);
  await expect(says(wes, "This location can't take goods: it's archived, or it isn't in this order's warehouse.")).toBeVisible();
  await expect(place(wes).getByRole('option', { selected: true })).toHaveText('Choose a location');
  await expect(place(wes).getByRole('option')).toHaveText(['Choose a location', /^STAYS\b/]);
  await expect(quantity(wes)).toHaveValue('20');
  await expectReceived(wes, order.path, '0', '50', 0);
});

// Given 20 of 50 have been received
// When Wes records 31 more
// Then he is refused, his 31 is kept, and the order still has 20 and one receipt
test('PUR-5.n The second delivery is larger than what is still to come', async ({ openAs }) => {
  const { order, item } = await theBrackets();
  await deliver(order, 'wes', { quantity: '20', into: 'B-01' });
  const wes = await filledIn(openAs, order.path, '31', 'B-01');
  await confirmed(wes, 'Record receipt');
  await expect(says(wes, 'Not recorded')).toBeVisible();
  await expect(says(wes, TOO_MANY)).toBeVisible();
  await expect(quantity(wes)).toHaveValue('31');
  await expectReceived(wes, order.path, '20', '30', 1);
  await expectStock(wes, item, { 'B-01': '20' });
});

// Given 50 are ordered
// When Wes records 2.5
// Then 2.5 are received and 47.5 are still to come
test("PUR-5.o A quantity that isn't whole is received", async ({ openAs }) => {
  const { order, item } = await theBrackets();
  const wes = await openAs('wes', order.path);
  await receive(wes, order, { quantity: '2.5', into: 'B-01' });
  await expect(status(wes)).toHaveText('Partly received');
  await expectReceived(wes, order.path, '2.5', '47.5', 1);
  await expectStock(wes, item, { 'B-01': '2.5' });
});
