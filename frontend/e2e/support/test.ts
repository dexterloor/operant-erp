import fs from 'node:fs';
import { test as base, expect, type Page } from '@playwright/test';
import { COOKIE, signIn, type Person } from './people.ts';
import { clean } from './stack.ts';

/** A page opened as `person`, in a browser context of its own. */
type OpenAs = (person: Person, path: string) => Promise<Page>;

export const test = base.extend<{ openAs: OpenAs }>({
  // Playwright calls this second argument `use`, which the linter reads as a React hook.
  openAs: async ({ browser }, provide, info) => {
    const pages: { person: Person; page: Page; console: string[] }[] = [];
    await provide(async (person, path) => {
      const { cookie } = await signIn(person);
      const context = await browser.newContext(info.project.use);
      await context.addCookies([{ name: COOKIE, value: cookie, domain: 'localhost', path: '/', secure: true, httpOnly: true, sameSite: 'Lax' }]);
      const page = await context.newPage();
      const lines: string[] = [];
      page.on('console', (m) => lines.push(`${m.type()}: ${m.text()}`));
      page.on('pageerror', (e) => lines.push(`error: ${e.message}`));
      pages.push({ person, page, console: lines });
      await page.goto(path);
      return page;
    });
    for (const [i, p] of pages.entries()) {
      // One person can have two pages.
      const name = `${i + 1}-${p.person}`;
      if (info.status !== info.expectedStatus) {
        await p.page.screenshot({ fullPage: true, path: info.outputPath(`${name}.png`) }).catch(() => null);
        fs.writeFileSync(info.outputPath(`${name}-console.txt`), clean(p.console.join('\n')));
      }
      await p.page.context().close();
    }
  },
});

export { expect };
