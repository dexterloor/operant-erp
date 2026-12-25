// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error — plain ESM script without type declarations
import { parseCss } from '../scripts/stack-css-lib.mjs';

// FE-R78 (d): the chosen view looks chosen. A saved file holds the chosen view only (s1225c-ship-red.md M-1), so it has to be
// visible which one that is. jsdom has no layout: this reads the source, and how it looks is a browser check.

interface Rule {
  media: string[];
  selectors: string[];
  declarations: { property: string; value: string }[];
}
const css = readFileSync(path.resolve(__dirname, '../src/components/ui/Button.module.css'), 'utf8');
const rules = (parseCss as (css: string) => Rule[])(css);
const PRESSED = ".secondary:where([aria-pressed='true'])";
const ruleFor = (selector: string, forced: boolean) => rules.filter((r) => r.selectors.includes(selector) && r.media.some((m) => m.includes('forced-colors')) === forced);
const valuesOf = (r: Rule) => Object.fromEntries(r.declarations.map((d) => [d.property, d.value]));

describe('a pressed button', () => {
  it.each(['', ':hover', ':active'])('looks pressed%s: a fill, and a thicker border that does not rest on colour alone', (state) => {
    const found = ruleFor(PRESSED + state, false);
    expect(found).toHaveLength(1);
    expect(valuesOf(found[0]!)).toEqual({ background: 'var(--accent-subtle-bg)', 'border-color': 'var(--accent-solid)', 'box-shadow': 'inset 0 0 0 1px var(--accent-solid)', color: 'var(--accent-subtle-fg)' });
  });

  it.each(['', ':hover', ':active'])('still looks pressed in forced colours%s, in the highlight colours', (state) => {
    const found = ruleFor(PRESSED + state, true);
    expect(found).toHaveLength(1);
    expect(valuesOf(found[0]!)).toMatchObject({ 'forced-color-adjust': 'none', background: 'Highlight', 'border-color': 'Highlight', 'box-shadow': 'none', color: 'HighlightText' });
  });

  it('keeps a focus ring that can be seen in forced colours', () => {
    const found = ruleFor(`${PRESSED}:focus-visible`, true);
    expect(found).toHaveLength(1);
    expect(valuesOf(found[0]!)).toEqual({ 'outline-color': 'CanvasText' });
  });

  it('comes after the plain states and before the unavailable one, which has no thicker border', () => {
    const at = (selector: string) => rules.findIndex((r) => r.selectors.includes(selector));
    expect(at(`${PRESSED}:hover`)).toBeGreaterThan(at('.secondary:hover'));
    expect(at(`${PRESSED}:active`)).toBeGreaterThan(at('.secondary:active'));
    expect(at('.unavailable')).toBeGreaterThan(at(PRESSED));
    expect(valuesOf(ruleFor('.unavailable', false)[0]!)).toMatchObject({ 'box-shadow': 'none' });
  });
});
