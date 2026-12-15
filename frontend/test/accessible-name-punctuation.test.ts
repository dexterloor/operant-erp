// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// ST3-R2 (frontend-residuals.md; st3-live-check-findings-red.md F-4): no space before punctuation in an accessible name after a
// quantity's spoken unit or a location's badge. Measured in Chromium's accessibility tree (2026-12-14, headless shell 1248):
// "A-01 holds 36 each ." when the spoken unit is an out-of-flow `.visually-hidden` span, and "Items in Q-01 Quarantine , by SKU"
// when the badge is `inline-block`; "36 each." and "Quarantine, by SKU" when both are in flow and inline. jsdom computes names
// without layout, so this source test is the guard.
//
// The badge half is fixed and held here: the badge is visible text, inline and in flow.
//
// The quantity half is RE-OPENED as accepted-cosmetic (st3r2-voiceover-recommendation.md Revision 1 FINAL, "C-narrow"). The
// in-flow hidden word was measured only in the browser engines' cross-platform trees, not in the macOS platform tree and text
// ranges that VoiceOver reads, where zero-size text may be skipped. So the spoken unit is read from plain `.visually-hidden`
// (out of flow, the clip recipe), as before ST3-R2: the cost is a stray space before punctuation ("36 each ."), which most
// readers do not voice at default verbosity; no word is lost. What would re-apply the in-flow word: the VoiceOver check
// (real-browser-a11y-checklist.md §8, "A quantity's unit word, read in line") or a platform-tree read of the in-flow variant
// showing "each" in the platform string and as its own text child. Owed before the first non-local deployment or the next public
// sync, whichever is first; and any commit that changes the unit word's span (pinned at the first assertion below) runs that
// platform-tree read first.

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

describe('ST3-R2 — no space before punctuation in the accessible name', () => {
  it('the spoken unit of a quantity is read from plain .visually-hidden until the VoiceOver check rules otherwise', () => {
    const owed =
      'ST3-R2 quantity half is accepted-cosmetic and owed to the VoiceOver / platform-tree check (real-browser-a11y-checklist.md ' +
      '§8, "A quantity\'s unit word, read in line"): re-apply an in-flow hidden word only after that check passes, and run the ' +
      'platform-tree read before any change to the unit word\'s span';
    const recipe =
      'the unit word is hidden by the base clip recipe, out of flow; changing it changes how every quantity on 13 screens is ' +
      'read, so re-measure in a screen reader before changing it';
    const component = readFileSync(path.resolve(__dirname, '../src/components/ui/SpokenQuantity.tsx'), 'utf8');
    expect(component, owed).toMatch(/<span className="visually-hidden">\{unitSpoken\(unit\)\}<\/span>/);
    expect(component, owed).not.toMatch(/visually-hidden-inline/);
    const css = read('src/styles/globals.css');
    expect(css, owed).not.toMatch(/\.visually-hidden-inline/);
    // The base rule keeps the clip recipe, out of flow. No rule on the class in globals.css sets display, size or colour, and every
    // rule that sets position or clip keeps the base values. Not seen (a limit of a source scan): a later rule that changes width,
    // height or overflow, a rule in another stylesheet, and an ancestor's or a universal !important.
    const hidden = rules(css, '.visually-hidden');
    expect(hidden.every((d) => !('display' in d) && !('font-size' in d) && !('color' in d)), owed).toBe(true);
    expect(hidden[0]!.position, recipe).toBe('absolute !important');
    expect(hidden[0]!.clip, recipe).toBe('rect(0 0 0 0)');
    expect(
      hidden.every(
        (d) => (!('position' in d) || d.position === 'absolute !important') && (!('clip' in d) || d.clip === 'rect(0 0 0 0)'),
      ),
      recipe,
    ).toBe(true);
  });

  it('a location badge is inline, not inline-block', () => {
    expect(staysInFlowInline(rules(read('src/app/(app)/stock/Stock.module.css'), '.badge'))).toBe(true);
  });

  it('the checks can fail: an out-of-flow or inline-block rule, or a later override, is refused', () => {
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
  });
});
