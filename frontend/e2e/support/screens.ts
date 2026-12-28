import { expect, type Locator, type Page } from '@playwright/test';
import { WEB } from './stack.ts';

export const main = (page: Page): Locator => page.getByRole('main');
export const heading = (page: Page): Locator => page.getByRole('heading', { level: 1 });
export const button = (page: Page, name: string): Locator => main(page).getByRole('button', { name, exact: true });
/** Words shown on the page, in full. */
export const says = (page: Page, words: string): Locator => main(page).getByText(words, { exact: true });
/** The window that is open over the page, and words shown in it. */
export const box = (page: Page): Locator => page.getByRole('dialog');
export const inBox = (page: Page, words: string): Locator => box(page).getByText(words, { exact: true });
/** What a screen reader is told, from the page's live regions. Most of it isn't shown, so it never stands in for what is. */
export const spoken = (page: Page, words: string): Locator => page.getByRole('status').filter({ hasText: words }).first();

/** Presses an action, then the button of the window that asks to confirm it, once it isn't busy: a busy one ignores presses. */
export async function confirmed(page: Page, action: string): Promise<void> {
  await main(page).getByRole('button', { name: action, exact: true }).click();
  const yes = page.getByRole('dialog').getByRole('button', { name: action, exact: true });
  await expect(yes).not.toHaveAttribute('aria-busy', 'true');
  await yes.click();
}

/** Opens a choice window, searches and chooses one row. */
export async function chooseFrom(page: Page, open: string, search: string, code: string): Promise<void> {
  await main(page).getByRole('button', { name: open, exact: true }).click();
  const window = page.getByRole('dialog');
  await window.getByLabel(search).fill(code);
  await window.getByRole('button', { name: `Choose ${code}`, exact: true }).click();
}

/** Chooses the option whose words contain `text`. */
export async function pick(select: Locator, text: string): Promise<void> {
  const label = await select.getByRole('option').filter({ hasText: text }).first().textContent();
  await select.selectOption({ label: label ?? text });
}

/** The record id at the end of the page's address. */
export const idIn = (page: Page): string => {
  const id = /\/([0-9a-f-]{36})$/.exec(new URL(page.url()).pathname)?.[1];
  if (!id) throw new Error(`No record id in the address ${new URL(page.url()).pathname}`);
  return id;
};

/**
 * Loses the answer to the next request of this kind whose path ends in `ending`: the server carries it out and the page never
 * hears. `status` is what the server answered, and `later` what it answers to each one after that, which the page does hear.
 */
export async function loseAnswer(page: Page, ending: string, method: 'POST' | 'DELETE' = 'POST'): Promise<{ readonly status: Promise<number>; readonly later: number[] }> {
  let settle: { resolve: (status: number) => void; reject: (e: Error) => void };
  const status = new Promise<number>((resolve, reject) => {
    settle = { resolve, reject };
  });
  status.catch(() => undefined);
  const later: number[] = [];
  const isOne = (url: string, asked: string) => new URL(url).origin === WEB && new URL(url).pathname.endsWith(ending) && asked === method;
  page.on('response', (r) => {
    if (isOne(r.url(), r.request().method())) later.push(r.status());
  });
  let lost = false;
  await page.route(
    (url) => url.origin === WEB && url.pathname.endsWith(ending),
    async (route) => {
      const r = route.request();
      if (lost || !isOne(r.url(), r.method())) return route.fallback();
      lost = true;
      try {
        settle.resolve((await route.fetch({ headers: { ...(await r.allHeaders()), origin: WEB } })).status());
      } catch {
        // Never the original error: its text lists every header, the session's among them.
        settle.reject(new Error('The server did not answer the press whose answer was to be lost.'));
      }
      await route.abort('connectionreset');
    },
  );
  return { status, later };
}
