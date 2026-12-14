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
/** The declarations of one rule, `selector { … }`, from comment-stripped CSS. */
function rule(css: string, selector: string): Record<string, string> {
  const at = css.search(new RegExp(`(^|[\\s}])${selector.replaceAll('.', '\\.')}\\s*\\{`));
  expect(at, `${selector} is not in the stylesheet`).toBeGreaterThanOrEqual(0);
  const body = css.slice(css.indexOf('{', at) + 1, css.indexOf('}', at));
  return Object.fromEntries(
    body
      .split(';')
      .map((d) => d.trim())
      .filter((d) => d !== '')
      .map((d) => [d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim()]),
  );
}
/** In flow and inline: display inline, and no position other than static (an override of `.visually-hidden`'s absolute). */
const inFlowInline = (decls: Record<string, string>) =>
  decls.display === 'inline' && (!('position' in decls) || /^static( !important)?$/.test(decls.position!)) && !('float' in decls);

describe('ST3-R2 — no space before punctuation in the accessible name', () => {
  it('the spoken unit of a quantity is read from an in-flow inline span, never the out-of-flow .visually-hidden', () => {
    const component = readFileSync(path.resolve(__dirname, '../src/components/ui/SpokenQuantity.tsx'), 'utf8');
    expect(component).toMatch(/<span className="visually-hidden visually-hidden-inline">\{unitSpoken\(unit\)\}<\/span>/);
    expect(component).not.toMatch(/className="visually-hidden">/);
    expect(inFlowInline(rule(read('src/styles/globals.css'), '.visually-hidden.visually-hidden-inline'))).toBe(true);
  });

  it('a location badge is inline, not inline-block', () => {
    expect(inFlowInline(rule(read('src/app/(app)/stock/Stock.module.css'), '.badge'))).toBe(true);
  });

  it('the checks can fail: an out-of-flow or inline-block rule is refused', () => {
    expect(inFlowInline(rule('.x { display: inline-block; }', '.x'))).toBe(false);
    expect(inFlowInline(rule('.x { display: inline; position: absolute !important; }', '.x'))).toBe(false);
    expect(inFlowInline(rule('.x { display: inline; position: static !important; }', '.x'))).toBe(true);
    expect(inFlowInline(rule('.x { display: inline; }', '.x'))).toBe(true);
  });
});
