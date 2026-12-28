// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
// @ts-expect-error — plain ESM script without type declarations
import { longhands, parseCss, parseSelector, stackReport as report } from '../scripts/stack-css-lib.mjs';

// T-2 and T-6 (wide-lists-design.md Revision 1; b4-architecture.md Revision 24): the stylesheet half of TableScroll. jsdom
// has no layout, so this reads the source stylesheets; `scripts/check-stack-css.mjs` reads the built ones after `next build`,
// and that a page fits a phone is a browser check.

const ROOT = path.resolve(__dirname, '..');
const TABLE_SCROLL = 'src/components/ui/TableScroll.module.css';
const LISTS = 'src/app/(app)/Lists.module.css';
const SUPPLIERS = 'src/components/suppliers/Suppliers.module.css';

interface Declaration {
  property: string;
  value: string;
  important: boolean;
}
interface Rule {
  media: string[];
  selectors: string[];
  declarations: Declaration[];
  inside?: string[];
}
interface StackedRule {
  stack: 'phone' | 'tablet';
  selector: string;
  part: string | null;
  declarations: Declaration[];
}
const stackReport = report as (css: string) => { problems: string[]; compared: number; stacked: StackedRule[] };
const rulesOf = parseCss as (css: string) => Rule[];

const cssFiles = (dir: string): string[] =>
  readdirSync(path.join(ROOT, dir)).flatMap((name) => {
    const rel = `${dir}/${name}`;
    return statSync(path.join(ROOT, rel)).isDirectory() ? cssFiles(rel) : name.endsWith('.css') ? [rel] : [];
  });
const tsxFiles = (dir: string): string[] =>
  readdirSync(path.join(ROOT, dir)).flatMap((name) => {
    const rel = `${dir}/${name}`;
    return statSync(path.join(ROOT, rel)).isDirectory() ? tsxFiles(rel) : name.endsWith('.tsx') ? [rel] : [];
  });
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8');
const SOURCE = cssFiles('src').map(read).join('\n');

/** The value `selector` ends up with for `property`, over its rules in the given media (the last one wins). */
const valueOf = (css: string, selector: string, property: string, media: string | null) =>
  rulesOf(css)
    .filter((r) => (media === null ? r.media.length === 0 : r.media.join(' ') === media) && r.selectors.includes(selector))
    .flatMap((r) => r.declarations)
    .filter((d) => d.property === property)
    .at(-1)?.value;

describe('T-2 — the scroll box and the stacked rows, as written', () => {
  const css = read(TABLE_SCROLL);

  it('the box scrolls on its own, holds its hidden words, and does neither on paper', () => {
    expect(valueOf(css, '.scroll', 'overflow-x', null)).toBe('auto');
    expect(valueOf(css, '.scroll', 'position', null)).toBe('relative');
    expect(valueOf(css, '.scroll', 'max-inline-size', null)).toBe('100%');
    expect(valueOf(css, '.scroll', 'overflow', '@media print')).toBe('visible');
  });

  it('a stacked box does not clip, so focus rings show whole', () => {
    expect(valueOf(css, '.phone', 'overflow', '@media (max-width: 640px)')).toBe('visible');
    expect(valueOf(css, '.tablet', 'overflow', '@media (max-width: 1023px)')).toBe('visible');
    // `.phone` and `.scroll` weigh the same, so the stacked one must be written later.
    const order = rulesOf(css).map((r) => r.selectors.join());
    expect(order.lastIndexOf('.scroll')).toBeLessThan(Math.min(order.indexOf('.phone'), order.indexOf('.tablet')));
  });

  it('every other selector in the two stacked blocks starts at the box’s own table', () => {
    for (const [name, media] of [['phone', '@media (max-width: 640px)'], ['tablet', '@media (max-width: 1023px)']] as const) {
      const selectors = rulesOf(css).filter((r) => r.media.join() === media).flatMap((r) => r.selectors);
      expect(selectors.length).toBeGreaterThan(6);
      expect(selectors.filter((s) => s !== `.${name}` && !s.startsWith(`.${name} > table`))).toEqual([]);
    }
  });

  it('the units after the fields keep one width where numbers stand at the right, and none where they stand at the left', () => {
    const sides = rulesOf(css).filter((r) => r.declarations.some((d) => d.property === '--number-side'));
    const of = (r: Rule, property: string) => r.declarations.find((d) => d.property === property)?.value;
    expect(sides.map((r) => `${of(r, '--number-side')} ${of(r, '--unit-room')}`).sort()).toEqual(['end 1', 'start 0', 'start 0', 'start 0']);
    expect(sides.map((r) => `${of(r, '--field-width')} ${of(r, '--field-start')}`).sort()).toEqual(['auto 0', 'auto 0', 'auto 0', 'min-content auto']);
    const field = read('src/components/ui/TextField.module.css');
    expect(valueOf(field, '.suffix', 'min-inline-size', null)).toBe('calc(var(--unit-room, 0) * 4ch)');
    expect(valueOf(field, '.suffixLong', 'min-inline-size', null)).toBe('calc(var(--unit-room, 0) * 7ch)');
    const order = rulesOf(field).flatMap((r) => r.selectors);
    expect(order.indexOf('.suffix')).toBeLessThan(order.indexOf('.suffixLong'));
    expect(valueOf(field, '.field:has(> .withSuffix)', 'inline-size', null)).toBe('var(--field-width, auto)');
    expect(valueOf(field, '.field:has(> .withSuffix)', 'margin-inline-start', null)).toBe('var(--field-start, 0)');
  });

  it('both blocks hold the same declarations', () => {
    const block = (media: string, name: string) => rulesOf(css).filter((r) => r.media.join() === media).map((r) => ({ selectors: r.selectors.map((s) => s.replace(`.${name}`, '.box')), declarations: r.declarations }));
    expect(block('@media (max-width: 640px)', 'phone')).toEqual(block('@media (max-width: 1023px)', 'tablet'));
  });

  it('in both blocks the table, caption, body, rows and cells are blocks', () => {
    const { stacked } = stackReport(css);
    for (const stack of ['phone', 'tablet'])
      for (const part of ['table', 'caption', 'tbody', 'tr', 'td'])
        expect(stacked.filter((r) => r.stack === stack && r.part === part).flatMap((r) => r.declarations).filter((d) => d.property === 'display').map((d) => d.value), `${stack} ${part}`).toEqual(['block']);
  });

  it('a label is followed by a space and is not struck through with its row', () => {
    const label = '.phone > table > tbody > tr > td[data-label]::before';
    expect(valueOf(css, label, 'content', '@media (max-width: 640px)')).toBe("attr(data-label) ' '");
    expect(valueOf(css, label, 'display', '@media (max-width: 640px)')).toBe('inline-block');
  });

  it('a button in a stacked cell keeps a 44 px target', () => {
    expect(valueOf(css, '.phone > table > tbody > tr > td button', 'min-height', '@media (max-width: 640px)')).toBe('44px');
    expect(valueOf(css, '.tablet > table > tbody > tr > td button', 'min-height', '@media (max-width: 1023px)')).toBe('44px');
  });

  it('a number and its heading stand at the right, a field in the cell with them, and beside its label in a stacked row', () => {
    const sides = (selector: string, media: string | null) => [valueOf(css, selector, 'text-align', media), valueOf(css, selector, '--number-side', media)];
    expect(sides('.scroll > table th[data-number]', null)).toEqual(['end', 'end']);
    expect(sides('.scroll > table td[data-number]', null)).toEqual(['end', 'end']);
    expect(sides('.phone > table > tbody > tr > td[data-number]', '@media (max-width: 640px)')).toEqual(['start', 'start']);
    expect(sides('.tablet > table > tbody > tr > td[data-number]', '@media (max-width: 1023px)')).toEqual(['start', 'start']);
    // On a phone a table with fields in it slides, and a field's label and number at the right would start past the edge.
    expect(sides('.scroll > table:has(td[data-number] input) [data-number]', '@media screen and (max-width: 640px)')).toEqual(['start', 'start']);
    const field = read('src/components/ui/TextField.module.css');
    for (const input of ['.field > input', '.withSuffix > input']) expect(valueOf(field, input, 'text-align', null), input).toBe('var(--number-side, start)');
    expect(valueOf(field, '.withSuffix', 'justify-content', null)).toBe('var(--number-side, start)');
    // Sentences under the field start at the left.
    for (const words of ['.field > .hint', '.field > .error']) expect(valueOf(field, words, 'text-align', null), words).toBe('start');
    // `.table th` sets a side too, and weighs less than one class more.
    const others = rulesOf(SOURCE).filter((r) => r.declarations.some((d) => d.property === 'text-align')).flatMap((r) => r.selectors).filter((x) => /\b(th|td)$/.test(x));
    expect(others.length).toBeGreaterThan(0);
    const weigh = (x: string) => (parseSelector as (s: string) => { weight: number[] })(x).weight;
    for (const x of others) expect([weigh(x)[0], weigh(x)[1]! < 2], x).toEqual([0, true]);
  });

  it('no other stylesheet keeps a stacked layout of its own', () => {
    expect(cssFiles('src').filter((f) => f !== TABLE_SCROLL && /data-label/.test(read(f)))).toEqual([]);
  });
});

// jsdom has no layout: these hold the rules, and that nothing slides is a browser check.
describe('FE-R35, FE-R39 — a long SKU or warehouse name doesn’t widen a page or a window', () => {
  it('FE-R35: a page’s words break when too long, its heading may shrink, and its tables’ columns keep whole words', () => {
    const css = read(LISTS);
    expect(valueOf(css, '.page', 'overflow-wrap', null)).toBe('break-word');
    expect(valueOf(css, '.header > h1', 'min-width', null)).toBe('0');
    for (const cell of ['.table', '.table td', '.table th']) expect(valueOf(css, cell, 'overflow-wrap', null)).toBeUndefined();
  });

  it('FE-R69: a list’s empty, no-match and error sentences are never wider than the list, so a long name in them breaks', () => {
    const css = read(LISTS);
    expect(valueOf(css, '.empty', 'align-items', null)).toBe('flex-start');
    expect(valueOf(css, '.empty > *', 'max-inline-size', null)).toBe('100%');
    expect(valueOf(read('src/components/states/PageStates.module.css'), '.regionText', 'max-inline-size', null)).toBe('100%');
    // Wider than a phone the button stays beside the text, so there the text must be able to shrink.
    expect(valueOf(read('src/components/states/PageStates.module.css'), '.regionText', 'min-width', '@media (min-width: 481px)')).toBe('0');
    expect(valueOf(read('src/components/states/PageStates.module.css'), '.regionText', 'min-width', null)).toBeUndefined();
    // The banner over rows that couldn't be read again.
    expect(valueOf(read('src/components/ui/Banner.module.css'), '.text', 'min-width', null)).toBe('0');
    // All three take the page's `break-word`: nothing on the way sets another value.
    for (const [file, selectors] of [[LISTS, ['.empty', '.empty > *', '.emptyHeading', '.emptyBody']], ['src/components/states/PageStates.module.css', ['.region', '.regionText', '.muted', '.refetchable']], ['src/components/ui/Banner.module.css', ['.banner', '.text', '.body', '.text p']]] as const)
      for (const selector of selectors) for (const property of ['overflow-wrap', 'white-space']) expect(valueOf(read(file), selector, property, null), `${selector} ${property}`).toBeUndefined();
    // The four registers for one customer or supplier draw these sentences through the shared list, whose empty block is `.empty`.
    for (const list of ['sales-orders/SalesOrdersList', 'invoices/InvoicesList', 'credit-notes/CreditNotesList', 'purchase-orders/PurchaseOrdersList']) expect(read(`src/app/(app)/${list}.tsx`), list).toMatch(/<ArchivableList[<\s]/);
    const shared = read('src/app/(app)/ArchivableList.tsx');
    expect(shared).toMatch(/<div className=\{styles\.empty\}>\s*<p className=\{styles\.emptyHeading\}>\{e\.heading\}<\/p>/);
    expect(shared).toContain("import styles from './Lists.module.css';");
  });

  it('FE-R35: the lines above the stock page, and a movement’s facts, break too', () => {
    expect(valueOf(read('src/app/(app)/stock/Stock.module.css'), '.notice', 'overflow-wrap', null)).toBe('break-word');
    expect(valueOf(read('src/app/(app)/stock-movements/StockMovements.module.css'), '.fields', 'grid-template-columns', null)).toBe('max-content minmax(0, 1fr)');
  });

  it('FE-R67, FE-R72: a permission box that takes the focus scrolls clear of the Save bar, when the bar has three rows too; so do Name and Description on New role, and Name, Description and Save details on a role’s page', () => {
    const css = read('src/components/permissions/PermissionChecklist.module.css');
    expect(valueOf(css, '.dirtyBar', 'position', null)).toBe('sticky');
    expect(valueOf(css, '.dirtyBar', 'bottom', null)).toBe('var(--space-5)');
    for (const selector of ['.groups input', '.createFields input', '.details input', '.details button']) expect(valueOf(css, selector, 'scroll-margin-block-end', null), selector).toBe(
      'calc(3 * var(--size-control-md) + 4 * var(--space-4) + 2px + var(--space-5) + var(--size-focus-ring) + var(--size-focus-offset))',
    );
    // Shift+Tab brings a box in from the top, where the header sticks.
    for (const selector of ['.groups input', '.createFields input', '.details input', '.details button']) expect(valueOf(css, selector, 'scroll-margin-block-start', null), selector).toBe('calc(var(--size-topbar) + var(--space-4))');
  });

  it('FE-R72: only while a role’s own field has the focus does the page keep clear of the header; for good, every press in the top bar would move it', () => {
    const files = readdirSync(path.join(ROOT, 'src'), { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.css'));
    expect(files.length).toBeGreaterThan(20);
    const found = files.flatMap((f) => [...read(`src/${f}`).replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{[^{}]*(scroll-padding[a-z-]*:[^;]+);/g)].map((m) => `${f} ${m[1]!.trim()} ${m[2]}`));
    expect(found).toEqual([
      // The Ask panel scrolls inside itself, over the page: its padding can't move the page.
      'components/ask/Ask.module.css .panel scroll-padding-block-start: calc(var(--size-topbar) + var(--space-5))',
      'components/permissions/PermissionChecklist.module.css html:has(.details input:focus) scroll-padding-block-start: calc(var(--size-topbar) + 2 * var(--space-4))',
    ]);
  });

  it('FE-R39: the choice in the Move and count windows is clipped across, not down, with room for the focus ring', () => {
    const css = read('src/app/(app)/stock/Stock.module.css');
    expect(valueOf(css, '.choiceArea', 'overflow-x', null)).toBe('clip');
    // What is clipped can't be slid into view, so a name with no spaces breaks; the rest of a window's words do too.
    expect(valueOf(css, '.choiceArea', 'overflow-wrap', null)).toBe('break-word');
    // The whole window has the rule (it's drawn outside the page); its title and body inherit it.
    const dialog = read('src/components/ui/Dialog.module.css');
    expect(valueOf(dialog, '.content', 'overflow-wrap', null)).toBe('break-word');
    for (const inside of ['.title', '.body', '.refusal']) expect(valueOf(dialog, inside, 'overflow-wrap', null)).toBeUndefined();
    for (const property of ['overflow', 'overflow-y']) expect(valueOf(css, '.choiceArea', property, null)).toBeUndefined();
    expect(valueOf(css, '.choiceArea', 'padding-inline', null)).toBe('calc(var(--size-focus-ring) + var(--size-focus-offset))');
    expect(valueOf(css, '.choiceArea', 'margin-inline', null)).toBe('calc(-1 * (var(--size-focus-ring) + var(--size-focus-offset)))');
  });
});

describe('T-2 — nothing in the source outranks a stacked rule', () => {
  it('the real stylesheets: no problem, and real rules were compared', () => {
    const { problems, compared } = stackReport(SOURCE);
    expect(problems).toEqual([]);
    expect(compared).toBeGreaterThanOrEqual(3);
  });

  it('planted: a rule of equal weight, a heavier one, an !important and one that can’t be weighed are each named', () => {
    const planted = (extra: string) => stackReport(`${SOURCE}\n${extra}`).problems;
    expect(planted('.a tbody tr td b { padding: 0; }')).toEqual([]);
    expect(planted('.a table tbody tr td { padding-inline: 0; }')).toEqual([expect.stringContaining('must weigh more'), expect.stringContaining('must weigh more')]);
    expect(planted('.a .b td { border-bottom: 0; }')).toHaveLength(2);
    expect(planted('td { display: table-cell !important; }')).toEqual([expect.stringContaining('!important'), expect.stringContaining('!important')]);
    expect(planted('.a :is(td, th) { padding: 0; }')).toEqual([expect.stringContaining('Can\'t weigh')]);
    expect(planted('.a:where(.b) td { padding: 0; }')).toEqual([expect.stringContaining('Can\'t weigh')]);
    // A heavier rule for a property the stacked rules don't set is no competitor.
    expect(planted('.a .b td { text-decoration: line-through; }')).toEqual([]);
  });
});

/** A small built-style text: minified, hashed, `:before` with one colon, sides reordered, both ways of writing a width. */
const stackedBuilt = (name: string, media: string) =>
  `@media ${media}{.Ab1_xQ_${name}{overflow:visible}.Ab1_xQ_${name}>table,.Ab1_xQ_${name}>table>caption,.Ab1_xQ_${name}>table>tbody{display:block}` +
  `.Ab1_xQ_${name}>table>thead{clip-path:inset(50%);white-space:nowrap;width:1px;height:1px;position:absolute;overflow:hidden}` +
  `.Ab1_xQ_${name}>table>tbody>tr{padding-block:var(--space-4);border-block-end:1px solid var(--border-default);display:block}` +
  `.Ab1_xQ_${name}>table>tbody>tr>td{padding:var(--space-1) 0;overflow-wrap:anywhere;border:0;display:block}` +
  `.Ab1_xQ_${name}>table>tbody>tr>td button{min-height:44px}` +
  `.Ab1_xQ_${name}>table>tbody>tr>td[data-label]:before{content:attr(data-label) " ";color:var(--fg-muted);margin-inline-end:.5ch;display:inline-block}}`;
const BUILT = `.Ab1_xQ_scroll{max-inline-size:100%;position:relative;overflow-x:auto}${stackedBuilt('phone', '(max-width:640px)')}${stackedBuilt('tablet', '(width<=1023px)')}`;
const LISTS_BUILT = '.Cd2-yR_table{border-collapse:collapse;width:100%}.Cd2-yR_table td{border-block-end:1px solid var(--border-default);vertical-align:top;padding:8px 12px}';

describe('T-2 — the same reading of built text', () => {
  it('minified and hashed, with `:before`: passes', () => {
    expect(stackReport(LISTS_BUILT + BUILT)).toMatchObject({ problems: [], compared: 1 });
    expect(stackReport(BUILT + LISTS_BUILT).problems).toEqual([]);
  });

  it('a competing rule of equal weight is reported, wherever it stands; so is one on the label', () => {
    // (0,1,4), written before and after.
    const equal = '.Ef3_zS_x table tbody tr td{padding:0}';
    for (const css of [equal + LISTS_BUILT + BUILT, LISTS_BUILT + BUILT + equal]) expect(stackReport(css).problems).toEqual([expect.stringContaining('(0,1,4) must weigh more'), expect.stringContaining('(0,1,4) must weigh more')]);
    // (0,2,5) against (0,2,5): `:before` is an element's weight, not a class's.
    expect(stackReport(`${LISTS_BUILT}${BUILT}.Ef3_zS_x table tbody tr td[data-label]:before{content:""}`).problems).toHaveLength(2);
    expect(stackReport(`${LISTS_BUILT}${BUILT}.Ef3_zS_x tbody tr td[data-label]:before{content:""}`).problems).toEqual([]);
  });

  it('with every competing rule removed: fails on the floor', () => {
    expect(stackReport(BUILT).problems).toEqual([expect.stringContaining('no other rule sets padding on td'), expect.stringContaining('no other rule sets a bottom border on td')]);
  });

  it('a missing width, a missing rule and a second class of the same name are each reported', () => {
    expect(stackReport(LISTS_BUILT).problems).toEqual([expect.stringContaining('no "phone" rule'), expect.stringContaining('no "tablet" rule')]);
    expect(stackReport(LISTS_BUILT + stackedBuilt('phone', '(max-width:640px)')).problems).toEqual([expect.stringContaining('no "tablet" rule')]);
    expect(stackReport(LISTS_BUILT + BUILT.replace('(max-width:640px)', '(max-width:641px)')).problems).toEqual(expect.arrayContaining([expect.stringContaining('no "phone" rule')]));
    expect(stackReport(LISTS_BUILT + BUILT.replace('.Ab1_xQ_phone>table>tbody>tr>td{', '.Ab1_xQ_phone td{')).problems).toEqual(expect.arrayContaining([expect.stringContaining('Stacked rule missing: "phone"')]));
    expect(stackReport(`${LISTS_BUILT}${BUILT}@media (max-width:640px){.Gh4_phone>table{display:block}}`).problems).toEqual([expect.stringContaining('More than one class is named "phone"')]);
  });

  it('strings, comments, escapes, keyframes, nested groups and an unquoted data address are read', () => {
    expect(rulesOf('/* .x { } */ .a\\:b::after { content: "}/*;" } @keyframes k { from { color: red } } @supports (display: grid) { @media print { .c, .d:nth-child(2n) { color: red !important } } }')).toEqual([
      { media: [], selectors: ['.a\\:b::after'], declarations: [{ property: 'content', value: '"}/*;"', important: false }] },
      { media: ['@supports (display: grid)', '@media print'], selectors: ['.c', '.d:nth-child(2n)'], declarations: [{ property: 'color', value: 'red', important: true }] },
    ]);
    expect(rulesOf('.a{background:url(data:image/png;base64,iVBORw0KGgo=);color:red}.b{top:0}')).toEqual([
      { media: [], selectors: ['.a'], declarations: [{ property: 'background', value: 'url(data:image/png;base64,iVBORw0KGgo=)', important: false }, { property: 'color', value: 'red', important: false }] },
      { media: [], selectors: ['.b'], declarations: [{ property: 'top', value: '0', important: false }] },
    ]);
    expect(parseSelector('#i .a.b > td[x="> .c"]:hover:before')).toMatchObject({ weight: [1, 4, 2], unweighed: null });
    expect((longhands as (p: string) => string[])('border-block-end')).toEqual((longhands as (p: string) => string[])('border-bottom'));
  });
});

describe('T-2 — a rule inside a rule', () => {
  const problems = (extra: string) => stackReport(LISTS_BUILT + BUILT + extra).problems;

  it('is read with the selectors around it, and the outer rule keeps its own declarations on both sides', () => {
    expect(rulesOf('.a { top: 0; &:hover { left: 0 } @media print { right: 0 } bottom: 0 }')).toEqual([
      { media: [], selectors: ['.a'], declarations: ['top', 'bottom'].map((property) => ({ property, value: '0', important: false })) },
      { media: [], selectors: ['&:hover'], inside: ['.a'], declarations: [{ property: 'left', value: '0', important: false }] },
      { media: ['@media print'], selectors: ['.a'], inside: ['.a'], declarations: [{ property: 'right', value: '0', important: false }] },
    ]);
  });

  it('is no problem in an unrelated stylesheet', () => {
    expect(problems('.card{color:red;&:hover{color:blue}.table{top:0}@media print{color:black}}')).toEqual([]);
  });

  it('is reported when it, or the rule around it, names a part of a table', () => {
    for (const css of ['.a{td{padding:0}}', '.a{& > td{padding:0}}', '.a td{&:hover{padding:0}}', '.a td{@media print{padding:0}}']) expect(problems(css), css).toEqual([expect.stringContaining("Can't weigh a rule inside a rule")]);
  });
});

describe('the build check, run as `postbuild` runs it', () => {
  // Every run starts a process of its own, which can take longer than the usual 5 seconds on a busy machine. Nothing here is about speed.
  const PROCESS_LIMIT = 30_000;
  const run = (files: Record<string, string> | null) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'stack-css-'));
    try {
      const target = path.join(dir, 'static');
      if (files !== null) {
        mkdirSync(path.join(target, 'chunks'), { recursive: true });
        for (const [name, css] of Object.entries(files)) writeFileSync(path.join(target, 'chunks', name), css);
      }
      const done = spawnSync(process.execPath, [path.join(ROOT, 'scripts/check-stack-css.mjs'), target], { encoding: 'utf8' });
      return { status: done.status, out: done.stdout, err: done.stderr };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  it('passes over several files and says how many rules it compared', () => {
    expect(run({ 'a.css': BUILT, 'b.css': LISTS_BUILT })).toMatchObject({ status: 0, out: expect.stringContaining('2 stylesheets, 1 competing rules compared') });
  }, PROCESS_LIMIT);

  // One run each, so a slow start delays one case and not all four.
  it.each<[string, Record<string, string> | null, string]>([
    ['no build', null, 'run next build first'],
    ['no stylesheet', { 'a.js': '' }, 'no stylesheets'],
    ['no stacked rules (M16)', { 'a.css': LISTS_BUILT }, 'Stacked rules missing'],
    ['nothing to compare', { 'a.css': BUILT }, 'Nothing to compare'],
  ])('exits 1 with %s', (_name, files, why) => {
    expect(run(files)).toMatchObject({ status: 1, err: expect.stringContaining(why) });
  }, PROCESS_LIMIT);

  it('`postbuild` runs it, after the fixture check', () => {
    expect((JSON.parse(read('package.json')) as { scripts: Record<string, string> }).scripts.postbuild).toBe('node scripts/check-fixtures-absent.mjs && node scripts/check-stack-css.mjs');
  });
});

describe('T-6 — a link in a list’s toolbar lines up with the button beside it', () => {
  it('has the control’s height, its text centred', () => {
    const css = read(LISTS);
    expect(valueOf(css, '.toolbar > a', 'display', null)).toBe('inline-flex');
    expect(valueOf(css, '.toolbar > a', 'align-items', null)).toBe('center');
    expect(valueOf(css, '.toolbar > a', 'min-height', null)).toBe('var(--size-control-md)');
  });
});

describe('T-6 — the item list in Add an item takes the dialog’s width', () => {
  it('stretches across its column, so its table slides in its own box', () => {
    const css = read(SUPPLIERS);
    expect(valueOf(css, '.choice > section', 'align-self', null)).toBe('stretch');
    expect(valueOf(css, '.choice > section', 'min-width', null)).toBe('0');
  });
});

describe('T-6 — a block inside a dialog takes the full row', () => {
  // `Dialog` puts its children in a row that ends at the right. A block left at its own width grows to the widest thing in it
  // (a table, or a select's longest option), and what doesn't fit runs off the LEFT edge, where nothing can scroll to it.
  // Every `<div>` directly inside a `<Dialog>` is read from the source, so a new window is checked without being listed here.

  /** The class of each `<div>` directly inside a `<Dialog>`, through conditions and fragments; null when it isn't `styles.x`. */
  const blocksIn = (source: string): (string | null)[] => {
    const tree = ts.createSourceFile('x.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const found: (string | null)[] = [];
    const direct = (node: ts.Node): void => {
      if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
        const tag = ts.isJsxElement(node) ? node.openingElement : node;
        if (tag.tagName.getText() === 'div') found.push(/\sclassName=\{styles\.(\w+)\}/.exec(tag.getText())?.[1] ?? null);
        return;
      }
      ts.forEachChild(node, direct);
    };
    const visit = (node: ts.Node): void => {
      if (ts.isJsxElement(node) && node.openingElement.tagName.getText() === 'Dialog') node.children.forEach(direct);
      ts.forEachChild(node, visit);
    };
    visit(tree);
    return found;
  };
  /** Holds buttons only, which wrap: it needs no full row. */
  const BUTTONS_ONLY = ['src/app/(app)/stock/MoveDialog.tsx .countActions'];

  const blocks = tsxFiles('src').flatMap((file) => {
    const source = read(file);
    const css = /import styles from '(\.[^']+\.css)'/.exec(source)?.[1];
    return blocksIn(source).map((name) => ({ at: `${file} .${name}`, name, css: css === undefined ? null : path.join(path.dirname(file), css) }));
  });

  it('every one has a class that gives it the full row and lets it shrink', () => {
    const wrong = blocks
      .filter((b) => !BUTTONS_ONLY.includes(b.at))
      .filter((b) => b.name === null || b.css === null || valueOf(read(b.css), `.${b.name}`, 'flex', null) !== '1 1 100%' || valueOf(read(b.css), `.${b.name}`, 'min-width', null) !== '0')
      .map((b) => b.at);
    expect(wrong).toEqual([]);
  });

  it('reads them all: seven choice windows, four boxes for a field and one row of buttons', () => {
    expect(blocks.length).toBeGreaterThanOrEqual(12);
    expect(blocks.map((b) => b.at)).toEqual(expect.arrayContaining(BUTTONS_ONLY));
  });

  it('planted: a bare block is found, also behind a condition or a fragment; one in a prop or deeper down is not', () => {
    expect(blocksIn('<Dialog title="t"><div ref={r}><div>deep</div></div><Button>No</Button></Dialog>')).toEqual([null]);
    expect(blocksIn('<Dialog>{a ? <div className={styles.x} /> : <><div /></>}</Dialog>')).toEqual(['x', null]);
    expect(blocksIn('<Dialog description={<div />}><form><div /></form></Dialog>')).toEqual([]);
  });
});
