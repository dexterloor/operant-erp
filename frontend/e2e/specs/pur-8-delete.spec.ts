import type { Page } from '@playwright/test';
import { request } from '../support/people.ts';
import { approve, dayFromToday, expectNotInList, fact, inArchived, status, theDraft, written, type Order } from '../support/purchasing.ts';
import { box, button, confirmed, heading, loseAnswer, main, says } from '../support/screens.ts';
import { expect, test } from '../support/test.ts';

const DELETE = 'Delete purchase order';
const RESTORE = 'Restore purchase order';

const deleted = (order: Order) => request('bea', 'DELETE', order.path);

/** The page of a deleted draft: when it was deleted, and the way back. */
async function expectDeleted(page: Page): Promise<void> {
  await expect(main(page).getByText(`This draft was deleted on ${written(dayFromToday(0))}.`)).toBeVisible();
  await expect(button(page, RESTORE)).toBeVisible();
}

/** The draft as it was, on its own page, opened again. */
async function expectWhole(page: Page, order: Order): Promise<void> {
  await page.goto(order.path);
  await expect(status(page)).toHaveText('Draft');
  await expect(heading(page)).toContainText(order.number);
  await expect(main(page).getByRole('textbox', { name: 'Quantity, line 1' })).toHaveValue('30');
  await expect(fact(page, 'Total')).toHaveText('93.00 EUR');
  await expect(button(page, RESTORE)).toHaveCount(0);
}

// Given Bea has the draft open
// When she deletes it
// Then the page says when, offers to restore it, and it has moved from Draft to Archived
test('PUR-8.a A draft is deleted', async ({ openAs }) => {
  const { order } = await theDraft();
  const bea = await openAs('bea', order.path);
  await confirmed(bea, DELETE);
  await expectDeleted(bea);
  await expectNotInList(bea, 'draft', order.number);
  await expect(await inArchived(bea, order.number)).toContainText(written(dayFromToday(0)));
});

// Given Bea has deleted the draft
// When she opens it from Archived and restores it
// Then it is a Draft again, with its number, its line and its total
test('PUR-8.b A deleted draft is restored with its lines', async ({ openAs }) => {
  const { order } = await theDraft();
  await deleted(order);
  const bea = await openAs('bea', '/purchase-orders');
  await (await inArchived(bea, order.number)).getByRole('link', { name: order.number, exact: true }).click();
  await expectDeleted(bea);
  await button(bea, RESTORE).click();
  // The chip says Draft on a deleted draft too; the button goes only once the page has the restored order.
  await expect(button(bea, RESTORE)).toHaveCount(0);
  await expectWhole(bea, order);
});

// Given a deleted draft, whose supplier has then been deleted too
// When Bea tries to restore the draft
// Then she is refused and told what comes first, and it is still under Archived
test("PUR-8.c An order can't be restored while its supplier is archived", async ({ openAs }) => {
  const { supplier, order } = await theDraft();
  await deleted(order);
  await request('bea', 'DELETE', `/suppliers/${supplier.id}`);
  const bea = await openAs('bea', order.path);
  await button(bea, RESTORE).click();
  await expect(says(bea, 'Not restored')).toBeVisible();
  await expect(says(bea, "This order's supplier is archived, so the order can't be restored. It can be restored once its supplier is restored.")).toBeVisible();
  await inArchived(bea, order.number);
});

// Given an order that is Ordered, and Paul, who may both delete drafts and cancel orders
// When he opens it
// Then he can cancel it and not delete it
test("PUR-8.d An approved order can't be deleted", async ({ openAs }) => {
  const { order } = await theDraft();
  const paul = await openAs('paul', order.path);
  // He could delete it while it was a draft.
  await expect(button(paul, DELETE)).toBeVisible();
  await approve(order, 'olivia');
  await paul.goto(order.path);
  await expect(button(paul, 'Cancel order')).toBeVisible();
  await expect(button(paul, DELETE)).toHaveCount(0);
});

// Given a draft and its supplier are both deleted
// When Bea restores the supplier, and then the draft
// Then the order is a Draft again, with its line
test('PUR-8.e The order can be restored once its supplier is back', async ({ openAs }) => {
  const { supplier, order } = await theDraft();
  await deleted(order);
  await request('bea', 'DELETE', `/suppliers/${supplier.id}`);
  const bea = await openAs('bea', `/suppliers/${supplier.id}`);
  await button(bea, 'Restore supplier').click();
  await expect(button(bea, 'Delete supplier')).toBeVisible();
  await bea.goto(order.path);
  await button(bea, RESTORE).click();
  // The chip says Draft on a deleted draft too; the button goes only once the page has the restored order.
  await expect(button(bea, RESTORE)).toHaveCount(0);
  await expectWhole(bea, order);
});

// Given Bea has the box open
// When the draft is deleted, the answer never reaches her, and she presses Delete again
// Then she was told how, the box closes, and the page says when it was deleted and offers to restore it
test('PUR-8.f The answer is lost while a draft is being deleted', async ({ openAs }) => {
  const { order } = await theDraft();
  const bea = await openAs('bea', order.path);
  const { status: answered, later } = await loseAnswer(bea, order.path, 'DELETE');
  await confirmed(bea, DELETE);
  expect(await answered).toBe(204);
  await expect(box(bea).getByText("We couldn't reach the server.", { exact: true })).toBeVisible();
  await expect(box(bea).getByText(`We can't tell whether ${order.number} was deleted. Press Delete purchase order to try again.`, { exact: true })).toBeVisible();
  await box(bea).getByRole('button', { name: DELETE, exact: true }).click();
  await expect(box(bea)).toHaveCount(0);
  // The second press is what settled it: the server says that it was done already.
  expect(later).toEqual([409]);
  await expectDeleted(bea);
  await bea.goto(order.path);
  await expectDeleted(bea);
});

// Given Bea has the page of the deleted draft open
// When it is restored, the answer never reaches her, and she presses Restore again
// Then she was told how, and the order is a Draft with its line and total
test('PUR-8.g The answer is lost while a draft is being restored', async ({ openAs }) => {
  const { order } = await theDraft();
  await deleted(order);
  const bea = await openAs('bea', order.path);
  const { status: answered, later } = await loseAnswer(bea, `${order.path}/restoration`);
  await button(bea, RESTORE).click();
  expect(await answered).toBe(200);
  await expect(says(bea, "We couldn't reach the server.")).toBeVisible();
  await expect(says(bea, `We can't tell whether ${order.number} was restored. Press Restore purchase order to try again.`)).toBeVisible();
  await button(bea, RESTORE).click();
  await expect(button(bea, RESTORE)).toHaveCount(0);
  // The second press is what settled it: the server says that it was done already.
  expect(later).toEqual([409]);
  await expectWhole(bea, order);
});
