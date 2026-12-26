import type { Page } from '@playwright/test';
import { newItem, onHand, runId, sellTo } from '../support/records.ts';
import { chooseFrom, confirmed, heading, idIn, main, pick } from '../support/screens.ts';
import { expect, test } from '../support/test.ts';

// Given two items we have never held
// When the buyer orders 10 and 6 of them, and someone else approves the order
// And the warehouse receives 4 and 1, and later the remaining 6 and 5
// Then the order is received in full, with two receipts, and stock is up by exactly 10 and 6
test('B. Buying: ordered, approved by someone else, received in two deliveries', async ({ openAs }) => {
  const run = runId();
  const skus = [`E2E-${run}-A`, `E2E-${run}-B`] as const;
  const items: string[] = [];
  for (const sku of skus) {
    const id = await newItem(sku);
    await sellTo('SUP-001', id, sku);
    items.push(id);
  }
  const stock = async () => Promise.all(items.map(onHand));

  const bea = await openAs('bea', '/purchase-orders/new');
  await chooseFrom(bea, 'Choose a supplier', 'Search by name or code', 'SUP-001');
  await pick(main(bea).getByRole('combobox', { name: 'Deliver to' }), 'MAIN');
  await main(bea).getByRole('button', { name: 'Create purchase order', exact: true }).click();
  await expect(heading(bea)).toHaveText(/^PO-\d+/);
  const number = /^PO-\d+/.exec(await heading(bea).innerText())?.[0] ?? '';
  const order = `/purchase-orders/${idIn(bea)}`;
  for (const [i, quantity] of ['10', '6'].entries()) {
    await pick(main(bea).getByRole('combobox', { name: 'Item, new line' }), skus[i] ?? '');
    await main(bea).getByRole('textbox', { name: 'Quantity, new line' }).fill(quantity);
    await main(bea).getByRole('button', { name: 'Add line', exact: true }).click();
    await expect(bea.getByText(`Line ${i + 1} added: ${skus[i]}.`).first()).toBeAttached();
  }
  await expect(main(bea).getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0);

  const paul = await openAs('paul', order);
  await confirmed(paul, 'Approve');
  await expect(paul.getByText(`${number} is approved and now ordered.`).first()).toBeAttached();
  await expect(main(paul).getByText('Ordered', { exact: true }).first()).toBeVisible();

  const receive = async (page: Page, first: string, second: string) => {
    await main(page).getByRole('link', { name: 'Receive', exact: true }).click();
    await expect(heading(page)).toHaveText(`Receive a delivery for ${number}`);
    for (const [i, quantity] of [first, second].entries()) {
      await main(page).getByRole('textbox', { name: `Receiving now, line ${i + 1}` }).fill(quantity);
      await pick(main(page).getByRole('combobox', { name: `Location, line ${i + 1}` }), 'A-01');
    }
    await confirmed(page, 'Record receipt');
  };
  const wes = await openAs('wes', order);
  await receive(wes, '4', '1');
  await expect(wes.getByText('The order is now partly received.').first()).toBeAttached();
  expect(await stock()).toEqual([{ 'A-01': 4 }, { 'A-01': 1 }]);

  await wes.goto(order);
  await receive(wes, '6', '5');
  await expect(wes.getByText('The order is now received in full.').first()).toBeAttached();
  expect(await stock()).toEqual([{ 'A-01': 10 }, { 'A-01': 6 }]);

  await wes.goto(order);
  await expect(main(wes).getByText('This order is closed: it was received in full.')).toBeVisible();
  await expect(main(wes).getByRole('link', { name: /^GR-\d+/ })).toHaveCount(2);
});
