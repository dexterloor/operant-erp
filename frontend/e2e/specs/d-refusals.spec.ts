import { randomUUID } from 'node:crypto';
import { signIn } from '../support/people.ts';
import { customersWithCode, newItem, newSalesOrder, runId } from '../support/records.ts';
import { heading, main } from '../support/screens.ts';
import { expect, test } from '../support/test.ts';

// Given a person who may only look
// Then pages offer them nothing to create, and a pasted address they may not open names the permission it needs
// And a request to create something, sent from their own page, is refused by the API and makes nothing
test('D1. Someone who may only look is stopped by the page and by the API', async ({ openAs }) => {
  const create = 'New sales order';
  const sara = await openAs('sara', '/sales-orders');
  await expect(main(sara).getByRole('link', { name: create }).first()).toBeVisible();
  const vic = await openAs('vic', '/sales-orders');
  await expect(heading(vic)).toHaveText('Sales orders');
  await expect(main(vic).getByRole('link', { name: create })).toHaveCount(0);

  // This page is refused whichever side says no; the missing link above is what the web app decides alone.
  await vic.goto('/purchase-orders');
  await expect(heading(vic)).toHaveText("You don't have access to purchase orders.");
  await expect(heading(vic)).toBeFocused();
  await expect(main(vic).getByText('View purchase orders', { exact: true })).toBeVisible();

  // The body would be accepted from someone allowed to create customers.
  const code = `E2E-${runId()}`;
  const refused = await vic.evaluate(
    async ({ sid, key, body }) => {
      const r = await fetch('/bff/api/customers', { method: 'POST', headers: { 'content-type': 'application/json', 'x-erp-session': sid, 'idempotency-key': key }, body: JSON.stringify(body) });
      const problem = (await r.json()) as Record<string, unknown>;
      return { status: r.status, type: problem.type, needs: problem.required_permission };
    },
    { sid: (await signIn('vic')).sid, key: randomUUID(), body: { code, name: `End-to-end ${code}`, country_code: 'DE', currency_code: 'EUR' } },
  );
  // The web app's server has a 403 of its own, so the type matters as much as the status.
  expect(refused).toEqual({ status: 403, type: 'urn:erp:problem:permission-denied', needs: 'customer.create' });
  expect(await customersWithCode(code)).toBe(0);
});

// Given a sales order in one workspace
// When the owner of another workspace opens its address
// Then they are told it couldn't be found, exactly as for an order that doesn't exist
test("D2. Another workspace's order can't be opened", async ({ openAs }) => {
  const order = await newSalesOrder(await newItem(`E2E-${runId()}-D`));
  const sara = await openAs('sara', `/sales-orders/${order.id}`);
  await expect(heading(sara)).toContainText(order.order_number);

  const other = await openAs('other', `/sales-orders/${order.id}`);
  await expect(heading(other)).toHaveText("We couldn't find that.");
  const theirs = await main(other).innerText();
  await other.goto(`/sales-orders/${randomUUID()}`);
  await expect(heading(other)).toHaveText("We couldn't find that.");
  expect(theirs).toBe(await main(other).innerText());
});
