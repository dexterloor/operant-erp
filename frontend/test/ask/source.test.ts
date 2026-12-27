// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error — plain ESM script without type declarations
import { parseCss } from '../../scripts/stack-css-lib.mjs';

// What jsdom has no layout for, read from the source. How it looks is a browser check.

interface Rule {
  media: string[];
  selectors: string[];
  declarations: { property: string; value: string }[];
}
const source = (file: string) => readFileSync(path.resolve(__dirname, '../../src', file), 'utf8');
const rulesOf = (file: string) => (parseCss as (css: string) => Rule[])(source(file));
const having = (rules: Rule[], selector: string, property: string) => rules.filter((r) => r.selectors.includes(selector)).flatMap((r) => r.declarations.filter((d) => d.property === property).map((d) => ({ media: r.media.join(' '), value: d.value })));

describe('the Ask panel’s styles', () => {
  const panel = rulesOf('components/ask/Ask.module.css');

  // Fault: a title bar that stays put on a screen too low for it, covering the answer.
  it('the title stays in view only on a screen at least 480 px high', () => {
    const sticky = having(panel, '.bar', 'position');
    expect(sticky).toEqual([{ media: expect.stringContaining('min-height: 480px'), value: 'sticky' }]);
  });

  it('long names break, the panel never outgrows the screen, and a phone gets all of it', () => {
    expect(having(panel, '.body', 'overflow-wrap')).toEqual([{ media: '', value: 'anywhere' }]);
    expect(having(panel, '.panel', 'max-width')).toEqual([{ media: '', value: '100vw' }]);
    expect(having(panel, '.panel', 'width').map((w) => w.value)).toEqual(['var(--size-slideover)', '100vw']);
  });

  it('with reduced motion it fades and doesn’t slide; nothing animates as it closes', () => {
    expect(having(panel, '.panel', 'animation').find((a) => a.media.includes('prefers-reduced-motion'))?.value).toMatch(/^fade /);
    expect(source('components/ask/Ask.module.css')).not.toContain('data-state');
  });
});

describe('around the panel', () => {
  // Fault: the empty slot adding a second gap to every page's top bar.
  it('the top bar’s slot takes no room while it is empty', () => {
    expect(having(rulesOf('components/shell/AppFrame.module.css'), '.slot:empty', 'display')).toEqual([{ media: '', value: 'none' }]);
  });
});
