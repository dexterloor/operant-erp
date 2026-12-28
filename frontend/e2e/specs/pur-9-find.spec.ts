import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { request } from '../support/people.ts';
import { approve, dayFromToday, deliver, draft, expectInList, history, status, supplierWith, written, type Order, type Supplier } from '../support/purchasing.ts';
import { heading, main, spoken } from '../support/screens.ts';
import { expect, test } from '../support/test.ts';

const LIMITS = /Raising the order, edits to a draft and goods received aren't listed\.$/;
const A_TIME = /\d{1,2}:\d{2}/;
const NO_ACCESS = "You don't have access to purchase orders.";

const numbers = (page: Page) => main(page).getByRole('table').getByRole('link', { name: /^PO-\d{6}$/ });
const one = (quantity: string, cost: string) => [{ quantity, cost }] as const;

/** Approves, and waits until the second it was ordered in is over: orders of one second have no order among themselves. */
async function approveAlone(order: Order): Promise<void> {
  await approve(order);
  const { ordered_at } = await request<{ ordered_at: string }>('paul', 'GET', order.path);
  await expect.poll(() => Date.now(), { intervals: [100] }).toBeGreaterThanOrEqual(Date.parse(ordered_at) + 1000);
}

/** Three open orders, ordered one after the other: sprockets, late and brackets. */
async function threeOpen(supplier: Supplier) {
  const due = [dayFromToday(5), dayFromToday(-5), dayFromToday(10)] as const;
  const sprockets = await draft(supplier, one('15', '12.00'), { expected: due[0] });
  const late = await draft(supplier, one('20', '4.50'), { expected: due[1] });
  const brackets = await draft(supplier, one('50', '3.10'), { expected: due[2] });
  for (const order of [sprockets, late, brackets]) await approveAlone(order);
  return [
    { order: sprockets, due: due[0], total: '180.00 EUR' },
    { order: late, due: due[1], total: '90.00 EUR' },
    { order: brackets, due: due[2], total: '155.00 EUR' },
  ] as const;
}

// Given a supplier with six orders: three open, a draft, a received and a cancelled one
// When Bea opens Purchase orders
// Then Open is what she sees, the open ones are there, ordered longest ago first with all their facts, and the others are in their own lists
// One supplier's list is what is compared exactly: the whole list has other tests' orders as well.
test('PUR-9.a Open orders are listed with the oldest first', async ({ openAs }) => {
  const supplier = await supplierWith('12.00');
  const open = await threeOpen(supplier);
  const drafted = await draft(supplier, one('30', '3.10'));
  const received = await draft(supplier, one('40', '4.50'));
  await approve(received);
  await deliver(received, 'wes', { quantity: '40', into: 'A-01' });
  const cancelled = await draft(supplier, one('10', '4.50'));
  await approve(cancelled);
  await request('paul', 'POST', `${cancelled.path}/cancellation`, {});

  const bea = await openAs('bea', '/purchase-orders');
  await expect(main(bea).getByRole('group', { name: 'Status' }).getByRole('button', { pressed: true })).toHaveText('Open');
  for (const { order } of open) await expectInList(bea, 'open', order.number);

  const list = (name: string) => bea.goto(`/purchase-orders?supplier_id=${supplier.id}&status=${name}`);
  await list('open');
  await expect(numbers(bea)).toHaveText(open.map(({ order }) => order.number));
  await expect(main(bea).getByText('Ordered longest ago first', { exact: true })).toBeVisible();
  for (const [i, { order, due, total }] of open.entries()) {
    const cells = main(bea).getByRole('table').getByRole('row').nth(i + 1).getByRole('cell');
    await expect(cells).toHaveText([order.number, supplier.name, 'Main', 'Ordered', written(dayFromToday(0)), written(due), total]);
  }
  for (const [name, order] of [['draft', drafted], ['received', received], ['cancelled', cancelled]] as const) {
    await list(name);
    await expect(numbers(bea)).toHaveText([order.number]);
  }
});

// Given Bea is on the Open list
// When she searches for an order's number, and then for the same number in small letters
// Then she finds that order alone, then nothing and why, and the hint had told her to use capitals
test('PUR-9.b An order is found by its number', async ({ openAs }) => {
  const order = await draft(await supplierWith('4.50'), one('20', '4.50'));
  await approve(order);
  const bea = await openAs('bea', '/purchase-orders');
  const search = main(bea).getByRole('searchbox', { name: 'Search by order number' });
  await expect(search).toHaveAccessibleDescription(/use capitals/);
  await expect(main(bea).getByText('For example PO-000123. Order numbers are matched as typed, so use capitals.', { exact: true })).toBeVisible();
  await search.fill(order.number);
  await expect(numbers(bea)).toHaveText([order.number]);
  await test.step('searching leaves the focus in the box (STATES.md, ST-2)', () => expect.soft(search).toBeFocused());
  const small = order.number.toLowerCase();
  await search.fill(small);
  await expect(main(bea).getByRole('paragraph').filter({ hasText: `No open order's number starts with “${small}”.` })).toBeVisible();
  await expect(numbers(bea)).toHaveCount(0);
});

// Given Bea is on a supplier's page, and another supplier has an open order too
// When she follows This supplier's purchase orders
// Then only that supplier's are listed, under its name, and Show all purchase orders brings the other back
test("PUR-9.c One supplier's orders are shown", async ({ openAs }) => {
  const [supplier, other] = [await supplierWith('4.50'), await supplierWith('4.50')];
  const theirs = [await draft(supplier, one('1', '4.50')), await draft(supplier, one('2', '4.50'))];
  const elses = await draft(other, one('3', '4.50'));
  for (const order of [...theirs, elses]) await approveAlone(order);
  const bea = await openAs('bea', `/suppliers/${supplier.id}`);
  await main(bea).getByRole('link', { name: "This supplier's purchase orders", exact: true }).click();
  await expect(heading(bea)).toHaveText(`Purchase orders for ${supplier.code} — ${supplier.name}`);
  await expect(numbers(bea)).toHaveText(theirs.map(({ number }) => number));
  await main(bea).getByRole('link', { name: 'Show all purchase orders', exact: true }).click();
  await expect(heading(bea)).toHaveText('Purchase orders');
  await main(bea).getByRole('searchbox', { name: 'Search by order number' }).fill(elses.number);
  await expect(numbers(bea)).toHaveText([elses.number]);
});

// Given Wes has taken in 40 of one item into A-01 and 20 of another into A-02
// When Bea opens the receipt from Goods receipts
// Then she sees the order, when, who, what and where, no costs, and that it can't be changed
test('PUR-9.d A receipt shows what came, where it went and who took it in', async ({ openAs }) => {
  const supplier = await supplierWith('4.50', '7.25');
  const order = await draft(supplier, [{ quantity: '40', cost: '4.50' }, { quantity: '20', cost: '7.25' }]);
  await approve(order);
  const { receipt_number: receipt } = await deliver(order, 'wes', { quantity: '40', into: 'A-01' }, { quantity: '20', into: 'A-02' });
  const bea = await openAs('bea', '/goods-receipts');
  await main(bea).getByRole('searchbox', { name: 'Search by receipt number' }).fill(receipt);
  await main(bea).getByRole('link', { name: receipt, exact: true }).click();

  await expect(heading(bea)).toHaveText(receipt);
  const about = main(bea).locator('dl');
  await expect(about).toContainText(order.number);
  await expect(about).toContainText(written(dayFromToday(0)));
  await expect(about).toContainText(A_TIME);
  await expect(about).toContainText('Wes Warehouse');
  const lines = main(bea).getByRole('table');
  await expect(lines.getByRole('columnheader')).toHaveText(['Order line', 'Item', 'Quantity', 'Unit', 'Location']);
  for (const [i, [quantity, place]] of ([['40', 'A-01'], ['20', 'A-02']] as const).entries()) {
    const { sku } = supplier.items[i as 0 | 1];
    await expect(lines.getByRole('row').nth(i + 1).getByRole('cell')).toHaveText([String(i + 1), `${sku} — End-to-end ${sku}`, quantity, 'EA', place]);
  }
  await expect(main(bea).getByText("A receipt can't be changed or deleted.", { exact: true })).toBeVisible();
  await expect(main(bea)).not.toContainText('EUR');
  await expect(main(bea).getByRole('button')).toHaveCount(0);
});

// Given an order that Paul approved and Wes received, and one that Paul cancelled with a reason
// When Bea reads History on each page
// Then each names Paul and a time, both say what isn't listed, and the second has the reason
test('PUR-9.e History says who approved and who cancelled', async ({ openAs }) => {
  const supplier = await supplierWith('4.50');
  const received = await draft(supplier, one('40', '4.50'));
  const cancelled = await draft(supplier, one('10', '4.50'));
  for (const order of [received, cancelled]) await approve(order);
  await deliver(received, 'wes', { quantity: '40', into: 'A-01' });
  await request('paul', 'POST', `${cancelled.path}/cancellation`, { reason: 'Customer changed their mind' });
  const bea = await openAs('bea', '/purchase-orders');
  for (const [order, state, sentence] of [[received, 'Received', 'Approved a purchase order'], [cancelled, 'Cancelled', 'Cancelled a purchase order']] as const) {
    await bea.goto(order.path);
    await expect(status(bea)).toHaveText(state);
    await expect(history(bea, sentence)).toContainText('Paul Purchasing');
    await expect(history(bea, sentence)).toContainText(A_TIME);
    await expect(main(bea).getByText(LIMITS)).toBeVisible();
  }
  await expect(history(bea, 'Cancelled a purchase order')).toContainText('Customer changed their mind');
});

// Given a list of three open orders and an empty search box
// When Bea exports it
// Then a file is saved, the page names it, and it has a heading row and those three
// One supplier's list, as in PUR-9.a.
test('PUR-9.f The list is exported', async ({ openAs }) => {
  const supplier = await supplierWith('12.00');
  const open = await threeOpen(supplier);
  const bea = await openAs('bea', `/purchase-orders?supplier_id=${supplier.id}&status=open`);
  await expect(numbers(bea)).toHaveCount(3);
  const saving = bea.waitForEvent('download');
  await main(bea).getByRole('button', { name: 'Export CSV', exact: true }).click();
  const file = await saving;
  // This status is shown on the page as well as spoken.
  const saved = spoken(bea, `Saved ${file.suggestedFilename()}.`);
  await expect(saved).toBeVisible();
  await expect(saved).not.toHaveClass(/visually-hidden/);
  const [headings, ...rows] = readFileSync(await file.path(), 'utf8').trim().split(/\r?\n/);
  expect(headings).toContain('order_number');
  expect(headings).not.toContain('PO-');
  expect(rows).toHaveLength(3);
  for (const [i, { order }] of open.entries()) expect(rows[i]).toContain(order.number);
});

// Given Vic may look at much of the workspace, but not at purchase orders
// When he goes to their address
// Then he is told so, and which permission it takes, and the menu doesn't offer them
test("PUR-9.g People without access don't see purchase orders", async ({ openAs }) => {
  const vic = await openAs('vic', '/purchase-orders');
  await expect(heading(vic)).toHaveText(NO_ACCESS);
  await expect(heading(vic)).toBeFocused();
  await expect(main(vic).getByText('View purchase orders', { exact: true })).toBeVisible();
  const menu = vic.getByRole('navigation', { name: 'Main', exact: true });
  await expect(menu.getByRole('link', { name: 'Items', exact: true })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Purchase orders', exact: true })).toHaveCount(0);
});

// Given Sara has the Sales rep role
// When she goes to the address of an order
// Then she is told that she has no access, and nothing about the order reaches her, not even unseen in the page
test("PUR-9.h A sales rep doesn't see purchase orders either", async ({ openAs }) => {
  // An amount that is in none of the menu's icons: a drawing is numbers too.
  const supplier = await supplierWith('173.29');
  const order = await draft(supplier, one('40', '173.29'));
  const sara = await openAs('sara', '/overview');
  const answer = await sara.goto(order.path);
  await expect(heading(sara)).toHaveText(NO_ACCESS);
  for (const page of [(await answer?.text()) ?? '', await sara.content()]) {
    // Never the page itself in a message: it holds the session's id.
    expect(page.includes('purchase orders'), 'the page was read').toBe(true);
    for (const secret of [supplier.name, supplier.items[0].sku, order.number, '173.29', '6931.60']) expect(page.includes(secret), `${secret} is in the page`).toBe(false);
  }
});
