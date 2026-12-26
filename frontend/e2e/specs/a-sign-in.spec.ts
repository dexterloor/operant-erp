import { randomBytes } from 'node:crypto';
import { PEOPLE } from '../support/people.ts';
import { heading } from '../support/screens.ts';
import { countSignIn, demoPassword } from '../support/stack.ts';
import { expect, test } from '../support/test.ts';

// Given a person with an account
// When they give a wrong password
// Then one message says the details don't match, and doesn't say which
// When they give the right one
// Then Overview opens as them, and a menu link moves focus to the next page's heading
// When they sign out and go back to a page they had open
// Then they are asked to sign in
test('A. Signing in and out', async ({ page }) => {
  const { workspace, email, name } = PEOPLE.olivia;
  const box = page.getByLabel('Password', { exact: true });
  const press = async () => {
    countSignIn();
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  };
  await page.goto('/login');

  await page.getByLabel('Workspace').fill(workspace);
  await page.getByLabel('Email').fill(email);
  await box.fill(randomBytes(12).toString('hex'));
  await press();
  await expect(page.getByText("Those details don't match an account.")).toBeVisible();
  await expect(page.getByText('Check your workspace name, email and password.')).toBeVisible();

  // Typed this way because a failed fill() prints what it was typing. If signing in fails, the box is emptied first.
  await box.evaluate((e: HTMLInputElement, value) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(e, value);
    e.dispatchEvent(new Event('input', { bubbles: true }));
  }, demoPassword());
  await press();
  const moved = await page.waitForURL('/overview').then(() => true, () => false);
  if (!moved) {
    await box.evaluate((e: HTMLInputElement) => {
      e.value = '';
    }).catch(() => undefined);
  }
  expect(moved, 'signing in opens Overview').toBe(true);
  await expect(heading(page)).toHaveText('Overview');

  // The menu opens only once the page is live; before that a link would load a whole new page.
  const account = page.getByRole('button', { name: `${name} · Account` });
  const signOut = page.getByRole('menuitem', { name: 'Sign out', exact: true });
  await expect(async () => {
    await account.click();
    await expect(signOut).toBeVisible({ timeout: 1_000 });
  }).toPass();
  await page.keyboard.press('Escape');
  await expect(signOut).toHaveCount(0);

  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Items', exact: true }).click();
  await expect(page).toHaveURL('/items');
  await expect(heading(page)).toHaveText('Items');
  await expect(heading(page)).toBeFocused();

  await account.click();
  await signOut.click();
  await expect(page).toHaveURL(/\/login/);
  await page.goto('/items');
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
});
