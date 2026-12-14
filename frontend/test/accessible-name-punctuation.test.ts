// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// ST3-R2 (frontend-residuals.md; st3-live-check-findings-red.md F-4): no space before punctuation in an accessible name after a
// quantity's spoken unit or a location's badge. Measured in Chromium's accessibility tree (2026-12-14, headless shell 1248):
// "A-01 holds 36 each ." when the spoken unit is an out-of-flow `.visually-hidden` span, and "Items in Q-01 Quarantine , by SKU"
// when the badge is `inline-block`; "36 each." and "Quarantine, by SKU" when both are in flow and inline. jsdom computes names
// without layout, so this source test is the guard: the hidden word and the badge must stay in flow and inline.

const read = (file: string) => readFileSync(path.resolve(__dirname, '..', file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
type Decls = Record<string, string>;
const declarations = (body: string): Decls =>
  Object.fromEntries(
    body
      .split(';')
      .map((d) => d.trim())
      .filter((d) => d !== '')
      .map((d) => [d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim()]),
  );
/**
 * Every rule, in or out of `@media`, one of whose selectors ends in `selector` (pseudo-classes allowed after it), in source
 * order, from comment-stripped CSS (owed-commit RED L-2: a later override must be seen, not only the first rule).
 */
function rules(css: string, selector: string): Decls[] {
  // Guard commit RED L-2a: a compound (`span.badge`, `.a.badge`) counts too, so only the class's own name must end the selector.
  const end = new RegExp(`(^|[\\s>+~\\w\\]\\)-])${selector.replaceAll('.', '\\.')}(:[\\w-]+(\\([^)]*\\))?)*$`);
  const found: Decls[] = [];
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (m[1]!.split(',').some((s) => end.test(s.trim()))) found.push(declarations(m[2]!));
  }
  expect(found.length, `${selector} is not in the stylesheet`).toBeGreaterThan(0);
  return found;
}
/** In flow and inline: display inline, and no position other than static (an override of `.visually-hidden`'s absolute). */
const inFlowInline = (decls: Decls) =>
  decls.display === 'inline' && (!('position' in decls) || /^static( !important)?$/.test(decls.position!)) && !('float' in decls);
/** The first rule makes it in flow and inline, and no later rule (an override, a descendant, an `@media`) undoes either. */
const staysInFlowInline = (all: Decls[]) =>
  inFlowInline(all[0]!) &&
  all.every(
    (d) => (!('display' in d) || /^inline( !important)?$/.test(d.display!)) && (!('position' in d) || /^static( !important)?$/.test(d.position!)) && !('float' in d),
  );
/** Every rule that sets the property sets it to `value`, and at least one does (owed-commit RED M-2: the word stays unseen). */
const alwaysSets = (all: Decls[], property: string, value: string) =>
  all.some((d) => property in d) && all.every((d) => !(property in d) || d[property]!.replace(/ !important$/, '') === value);

describe('ST3-R2 — no space before punctuation in the accessible name', () => {
  it('the spoken unit of a quantity is read from an in-flow inline span, never the out-of-flow .visually-hidden', () => {
    const component = readFileSync(path.resolve(__dirname, '../src/components/ui/SpokenQuantity.tsx'), 'utf8');
    expect(component).toMatch(/<span className="visually-hidden visually-hidden-inline">\{unitSpoken\(unit\)\}<\/span>/);
    expect(component).not.toMatch(/className="visually-hidden">/);
    const css = read('src/styles/globals.css');
    // L-2a: every rule whose selector ends in the modifier, whatever comes before it in the compound (either class order, a tag).
    const modifier = rules(css, '.visually-hidden-inline');
    expect(staysInFlowInline(modifier)).toBe(true);
    // M-2: in flow, the word must still never be seen: no size and no colour, in every rule that sets either.
    expect(alwaysSets(modifier, 'font-size', '0')).toBe(true);
    expect(alwaysSets(modifier, 'color', 'transparent')).toBe(true);
    // L-2a: a rule on `.visually-hidden` (alone, or the compound written the other way round) must not give the word a size or a
    // colour. Not seen (a disclosed limit of a source scan): a rule ending in `.visually-hidden` that sets display or position (the
    // base rule's own `position: absolute` is what the modifier overrides), and an ancestor's or a universal `!important`.
    expect(rules(css, '.visually-hidden').every((d) => !('font-size' in d) && !('color' in d))).toBe(true);
  });

  it('a location badge is inline, not inline-block', () => {
    expect(staysInFlowInline(rules(read('src/app/(app)/stock/Stock.module.css'), '.badge'))).toBe(true);
  });

  it('the checks can fail: an out-of-flow or inline-block rule, a later override, or a visible word is refused', () => {
    expect(staysInFlowInline(rules('.x { display: inline-block; }', '.x'))).toBe(false);
    expect(staysInFlowInline(rules('.x { display: inline; position: absolute !important; }', '.x'))).toBe(false);
    expect(staysInFlowInline(rules('.x { display: inline; position: static !important; }', '.x'))).toBe(true);
    expect(staysInFlowInline(rules('.x { display: inline; }', '.x'))).toBe(true);
    // L-2: a second rule further down, a descendant rule, and one inside @media are all seen.
    expect(staysInFlowInline(rules('.x { display: inline; } .x { display: inline-block; }', '.x'))).toBe(false);
    expect(staysInFlowInline(rules('.x { display: inline; } .stacked .x { position: absolute; }', '.x'))).toBe(false);
    expect(staysInFlowInline(rules('.x { display: inline; } @media (min-width: 1px) { .x:hover { display: block; } }', '.x'))).toBe(false);
    expect(staysInFlowInline(rules('.x { display: inline; } .x-other { display: block; } .x::before { display: block; }', '.x'))).toBe(true);
    expect(rules('.a, .y .x { color: red; }', '.x')).toEqual([{ color: 'red' }]);
    // L-2a: a compound with a tag or another class before it is seen.
    expect(staysInFlowInline(rules('.x { display: inline; } span.x { display: block; }', '.x'))).toBe(false);
    expect(staysInFlowInline(rules('.x { display: inline; } .y.x { position: absolute; }', '.x'))).toBe(false);
    // M-2: a missing or changed hiding declaration is refused.
    expect(alwaysSets(rules('.x { font-size: 0; }', '.x'), 'font-size', '0')).toBe(true);
    expect(alwaysSets(rules('.x { display: inline; }', '.x'), 'font-size', '0')).toBe(false);
    expect(alwaysSets(rules('.x { font-size: 0; } @media print { .x { font-size: 1rem; } }', '.x'), 'font-size', '0')).toBe(false);
    expect(alwaysSets(rules('.x { color: transparent !important; }', '.x'), 'color', 'transparent')).toBe(true);
  });
});
