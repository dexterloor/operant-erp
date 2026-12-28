import { dayFromToday, expectLine, expectStock, fact, orderOn, receive, status, supplierWith } from '../support/purchasing.ts';
import { chooseFrom, confirmed, heading, main, pick, spoken } from '../support/screens.ts';
import { expect, test } from '../support/test.ts';

// Given two items that aren't on hand yet
// When Bea orders 10 at 4.50 EUR and 6 at 7.25 EUR, expected 7 days from today, and Paul approves
// And Wes receives 4 and 1, and later the remaining 6 and 5
// Then the order goes from Draft, 88.50 EUR, to Ordered, Partly received and Received, with two receipts
// And stock in A-01 is 10 and 6 higher
test('PUR-1.a An order is raised, approved by someone else and received in two deliveries', async ({ openAs }) => {
  const supplier = await supplierWith('4.50', '7.25');
  const [first, second] = supplier.items;
  const day = dayFromToday(7);

  const bea = await openAs('bea', '/purchase-orders/new');
  await chooseFrom(bea, 'Choose a supplier', 'Search by name or code', supplier.code);
  await pick(main(bea).getByRole('combobox', { name: 'Deliver to' }), 'MAIN');
  await main(bea).getByLabel('Expected delivery (optional)').fill(day);
  await main(bea).getByRole('button', { name: 'Create purchase order', exact: true }).click();
  await expect(heading(bea)).toHaveText(new RegExp(`^PO-\\d{6} — ${supplier.name}$`));
  const order = await orderOn(bea);
  for (const [i, { sku, quantity, cost }] of [
    { ...first, quantity: '10', cost: '4.50' },
    { ...second, quantity: '6', cost: '7.25' },
  ].entries()) {
    await pick(main(bea).getByRole('combobox', { name: 'Item, new line' }), sku);
    await main(bea).getByRole('textbox', { name: 'Quantity, new line' }).fill(quantity);
    await main(bea).getByRole('textbox', { name: 'Unit cost, new line' }).fill(cost);
    await main(bea).getByRole('button', { name: 'Add line', exact: true }).click();
    await expect(spoken(bea, `Line ${i + 1} added: ${sku}.`)).toBeAttached();
  }
  await bea.goto(order.path);
  await expect(fact(bea, 'Total')).toHaveText('88.50 EUR');
  await expect(status(bea)).toHaveText('Draft');
  await expect(fact(bea, 'Raised by')).toHaveText('Bea Buyer (you)');
  await expect(main(bea).getByLabel('Expected delivery (optional)')).toHaveValue(day);

  const paul = await openAs('paul', order.path);
  await expect(fact(paul, 'Raised by')).toHaveText('Bea Buyer');
  await confirmed(paul, 'Approve');
  await expect(status(paul)).toHaveText('Ordered');

  const wes = await openAs('wes', order.path);
  const stock = await openAs('wes', '/stock');
  await receive(wes, order, { quantity: '4', into: 'A-01' }, { quantity: '1', into: 'A-01' });
  await expect(spoken(wes, 'The order is now partly received.')).toBeAttached();
  await wes.goto(order.path);
  await expect(status(wes)).toHaveText('Partly received');
  await expectLine(wes, 1, { Ordered: '10', Received: '4', 'Still to come': '6' });
  await expectLine(wes, 2, { Ordered: '6', Received: '1', 'Still to come': '5' });
  await expectStock(stock, first, { 'A-01': '4' });
  await expectStock(stock, second, { 'A-01': '1' });

  await receive(wes, order, { quantity: '6', into: 'A-01' }, { quantity: '5', into: 'A-01' });
  await expect(spoken(wes, 'The order is now received in full.')).toBeAttached();
  await wes.goto(order.path);
  await expect(status(wes)).toHaveText('Received');
  await expect(main(wes).getByText('This order is closed: it was received in full.', { exact: true })).toBeVisible();
  await expect(main(wes).getByRole('link', { name: /^GR-\d+/ })).toHaveCount(2);
  await expectStock(stock, first, { 'A-01': '10' });
  await expectStock(stock, second, { 'A-01': '6' });
});
