import type { Page } from '@playwright/test';
import { countIn, newItem, onHand, runId, shipmentsOf } from '../support/records.ts';
import { chooseFrom, confirmed, heading, idIn, loseAnswer, main, pick } from '../support/screens.ts';
import { expect, test } from '../support/test.ts';

// Given 20 of an item on the shelf
// When the sales rep sells 10 and the warehouse ships 4, but the answer to that press is lost
// And the operator presses Ship again
// Then there is one shipment, and stock is down by 4
// When the operator ships the other 6, the sales rep invoices the first shipment and finance records the payment
// Then there are two shipments, stock is down by 10, the order is fully shipped and the invoice is paid
test('C. Selling: shipped in two parts with one answer lost, invoiced and paid', async ({ openAs }) => {
  const sku = `E2E-${runId()}-C`;
  const item = await newItem(sku);
  await countIn(item, '20');

  const sara = await openAs('sara', '/sales-orders/new');
  await chooseFrom(sara, 'Choose a customer', 'Search by name or code', 'CUS-001');
  const shipTo = main(sara).getByRole('combobox', { name: 'Ship to' });
  await shipTo.selectOption({ index: 1 });
  await pick(main(sara).getByRole('combobox', { name: 'Warehouse' }), 'MAIN');
  await main(sara).getByRole('button', { name: 'Create sales order', exact: true }).click();
  await expect(heading(sara)).toHaveText(/^SO-\d+/);
  const number = /^SO-\d+/.exec(await heading(sara).innerText())?.[0] ?? '';
  const id = idIn(sara);
  await chooseFrom(sara, 'Choose an item for the new line', 'Search by SKU', sku);
  await main(sara).getByRole('textbox', { name: 'Quantity, new line' }).fill('10');
  await main(sara).getByRole('textbox', { name: 'Unit price, new line' }).fill('9.90');
  await main(sara).getByRole('button', { name: 'Add line', exact: true }).click();
  await expect(sara.getByText(`Line 1 added: ${sku}.`).first()).toBeAttached();
  await confirmed(sara, 'Confirm order');
  await expect(sara.getByText(`${number} is confirmed: its lines and prices are now fixed.`).first()).toBeAttached();

  const wes = await openAs('wes', `/sales-orders/${id}/fulfil`);
  const fill = async (page: Page, quantity: string) => {
    await main(page).getByRole('textbox', { name: 'Shipping now, line 1' }).fill(quantity);
    await pick(main(page).getByRole('combobox', { name: 'Pick from, line 1' }), 'A-01');
  };
  const lost = await loseAnswer(wes, `/sales-orders/${id}/fulfilments`);
  await fill(wes, '4');
  await confirmed(wes, 'Ship');
  expect(await lost.status, 'the server carried out the press whose answer was lost').toBe(201);
  await expect(main(wes).getByText("We can't tell whether the shipment was recorded.")).toBeVisible();

  await confirmed(wes, 'Ship');
  await expect(wes.getByText('The order is now partly shipped.').first()).toBeAttached();
  expect(await shipmentsOf(id), 'pressing Ship again made no second shipment').toBe(1);
  expect(await onHand(item)).toEqual({ 'A-01': 16 });

  await fill(wes, '6');
  await confirmed(wes, 'Ship');
  await expect(wes.getByText('The order is now fully shipped.').first()).toBeAttached();
  expect(await shipmentsOf(id)).toBe(2);
  expect(await onHand(item)).toEqual({ 'A-01': 10 });

  await sara.goto(`/sales-orders/${id}`);
  await expect(main(sara).getByText('Fully shipped', { exact: true }).first()).toBeVisible();
  const shipments = main(sara).getByRole('link', { name: /^FUL-\d+/ });
  await expect(shipments).toHaveCount(2);
  await shipments.last().click();
  await expect(heading(sara)).toHaveText(/^FUL-\d+/);
  // The list is newest first, so the last link is the first shipment: the one for 4.
  await expect(main(sara).getByRole('row').filter({ hasText: sku }).getByRole('cell', { name: /^4 / })).toHaveCount(1);
  await confirmed(sara, 'Issue invoice');
  await expect(heading(sara)).toHaveText(/^INV-\d+$/);
  const invoiceNumber = await heading(sara).innerText();
  await expect(main(sara).getByText(/\b39\.60\b/).first(), 'the invoice is for 4 at 9.90').toBeVisible();

  const fiona = await openAs('fiona', `/invoices/${idIn(sara)}`);
  await expect(heading(fiona)).toContainText(invoiceNumber);
  await confirmed(fiona, 'Record payment');
  await expect(fiona.getByText(`Payment recorded for ${invoiceNumber}: it's now paid.`).first()).toBeAttached();
  await fiona.reload();
  await expect(main(fiona).getByText('Paid', { exact: true }).first()).toBeVisible();
  await expect(main(fiona).getByRole('button', { name: 'Record payment', exact: true })).toHaveCount(0);
});
