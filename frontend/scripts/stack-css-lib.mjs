// The stacked-table rules of components/ui/TableScroll.module.css must beat every table's own stylesheet, whatever order
// the bundler writes the files in. So for each property a stacked rule sets, its selector must have strictly higher
// specificity than any other rule that can set the same property on the same part of a table. Equal is a failure: order
// would then decide.
//
// `stackReport(css)` reads source stylesheets (test/table-scroll-css.test.ts) and built ones (check-stack-css.mjs). Built
// text is minified and hashed: a class is `<hash>_phone`, `::before` is written `:before`, declarations are reordered.
// A table selector it can't weigh is a problem, and so is finding no other rule to compare with.
//
// What it doesn't see: a rule whose last part names no table part (`.wide`, `td button`, `*`), and a rule for a property the
// stacked rules don't set. So `td button { min-height: 20px }`, or a `min-width` on `table` or `td`, can still spoil a stacked
// table. The browser check at 375 px finds those.

/** The two stacked layouts: the class's local name and the widest screen it applies to. */
export const STACKS = [
  { name: 'phone', maxWidth: 640 },
  { name: 'tablet', maxWidth: 1023 },
];

/** The parts of a table that are compared. `th` isn't: the stacked rules hide the whole `thead`. */
const PARTS = new Set(['table', 'caption', 'thead', 'tbody', 'tr', 'td']);

/** What each layout must hold to count as present: a part, and properties some stacked rule sets on it. */
const REQUIRED = [
  ['table', ['display']],
  ['caption', ['display']],
  ['thead', ['position', 'clip-path']],
  ['tbody', ['display']],
  ['tr', ['display', 'padding-top', 'border-bottom-width']],
  ['td', ['display', 'padding-top', 'padding-left', 'border-bottom-width', 'overflow-wrap']],
  ['td::before', ['content', 'display']],
];

// ---------------------------------------------------------------------------------------------------------------------
// Reading CSS
// ---------------------------------------------------------------------------------------------------------------------

/** The index just past a quoted string that starts at `i`. */
function endOfString(text, i) {
  const quote = text[i];
  for (let j = i + 1; j < text.length; j += 1) {
    if (text[j] === '\\') j += 1;
    else if (text[j] === quote) return j + 1;
  }
  throw new Error('Unclosed string in the stylesheet.');
}

/** Comments out, strings kept (a string may hold what looks like a comment). */
function withoutComments(css) {
  let out = '';
  for (let i = 0; i < css.length; ) {
    if (css[i] === '"' || css[i] === "'") {
      const end = endOfString(css, i);
      out += css.slice(i, end);
      i = end;
    } else if (css.startsWith('/*', i)) {
      const end = css.indexOf('*/', i + 2);
      if (end === -1) throw new Error('Unclosed comment in the stylesheet.');
      out += ' ';
      i = end + 2;
    } else {
      out += css[i];
      i += 1;
    }
  }
  return out;
}

/** Splits on `separator` outside strings, brackets and parentheses. */
function splitTop(text, separator) {
  const out = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === '\\') i += 1;
    else if (c === '"' || c === "'") i = endOfString(text, i) - 1;
    else if (c === '(' || c === '[') depth += 1;
    else if (c === ')' || c === ']') depth -= 1;
    else if (c === separator && depth === 0) {
      out.push(text.slice(from, i));
      from = i + 1;
    }
  }
  out.push(text.slice(from));
  return out.map((s) => s.trim()).filter((s) => s !== '');
}

/** At-rules whose blocks hold ordinary rules. Any other block (`@keyframes`, `@font-face`) can't style a table. */
const GROUPS = /^@(media|supports|layer|container|scope|starting-style)\b/i;

/**
 * Every style rule: its media (outermost first), its selectors and its declarations, in order. A rule written inside another
 * also has `inside`, the selectors around it: `stackReport` refuses one that touches a table, because it can't weigh it.
 */
export function parseCss(css) {
  const text = withoutComments(css);
  const rules = [];
  /** Reads from `start` to the closing brace of the block (or the end), filling `rule` when in one; returns the index past it. */
  const block = (start, media, rule) => {
    let i = start;
    let from = start;
    const declare = (end) => {
      const one = text.slice(from, end).trim();
      if (one === '' || one.startsWith('@')) return;
      const colon = one.indexOf(':');
      if (colon === -1) throw new Error(`Not a declaration: "${one.slice(0, 80)}"`);
      const property = one.slice(0, colon).trim();
      const value = one.slice(colon + 1).trim();
      rule.declarations.push({
        property: property.startsWith('--') ? property : property.toLowerCase(),
        value: value.replace(/\s*!\s*important$/i, ''),
        important: /!\s*important$/i.test(value),
      });
    };
    for (; i < text.length; i += 1) {
      const c = text[i];
      if (c === '\\') i += 1;
      else if (c === '"' || c === "'") i = endOfString(text, i) - 1;
      // Past brackets whole: an unquoted `url(data:…;base64,…)` holds a `;`.
      else if (c === '(') i = closing(text, i) - 1;
      else if (c === ';') {
        if (rule !== null) declare(i);
        from = i + 1;
      } else if (c === '{') {
        const prelude = text.slice(from, i).trim();
        const group = GROUPS.test(prelude);
        if (prelude.startsWith('@') && !group) i = skip(i) - 1;
        else if (group && rule === null) i = block(i + 1, [...media, prelude], null) - 1;
        else {
          const inner = { media: group ? [...media, prelude] : media, selectors: group ? rule.selectors : splitTop(prelude, ','), declarations: [] };
          if (rule !== null) inner.inside = [...(rule.inside ?? []), ...rule.selectors];
          rules.push(inner);
          i = block(i + 1, inner.media, inner) - 1;
        }
        from = i + 1;
      } else if (c === '}') {
        if (rule !== null) declare(i);
        return i + 1;
      }
    }
    if (rule !== null) throw new Error('Unclosed rule in the stylesheet.');
    return i;
  };
  /** Past the block that opens at `i`, unread. */
  const skip = (open) => {
    let depth = 0;
    for (let i = open; i < text.length; i += 1) {
      const c = text[i];
      if (c === '"' || c === "'") i = endOfString(text, i) - 1;
      else if (c === '{') depth += 1;
      else if (c === '}' && (depth -= 1) === 0) return i + 1;
    }
    throw new Error('Unclosed block in the stylesheet.');
  };
  for (let i = 0; i < text.length; ) i = block(i, [], null);
  return rules;
}

// ---------------------------------------------------------------------------------------------------------------------
// Selectors
// ---------------------------------------------------------------------------------------------------------------------

const NAME = /^(?:\\.|[\w-]|[^\x00-\x7f])+/;
/** The four pseudo-elements that may be written with one colon. */
const ONE_COLON_ELEMENTS = new Set(['before', 'after', 'first-line', 'first-letter']);

/**
 * A selector as its compounds, left to right: the combinator before each, its element, classes and pseudo-element, plus the
 * whole selector's weight. `unweighed` names what couldn't be weighed (`:is()`, `:where()`, `:not()`, `:has()`, `&`, …).
 */
export function parseSelector(selector) {
  const compounds = [];
  const weight = [0, 0, 0];
  let unweighed = null;
  let compound = null;
  let combinator = '';
  const current = () => {
    if (compound === null) {
      compound = { combinator, element: null, classes: [], pseudo: null };
      compounds.push(compound);
      combinator = '';
    }
    return compound;
  };
  let rest = selector.trim();
  const take = (n) => {
    const taken = rest.slice(0, n);
    rest = rest.slice(n);
    return taken;
  };
  while (rest !== '') {
    const c = rest[0];
    const gap = /^\s*([>+~])\s*|^\s+/.exec(rest);
    if (gap !== null) {
      take(gap[0].length);
      compound = null;
      combinator = gap[1] ?? ' ';
    } else if (c === '.' || c === '#') {
      take(1);
      const name = NAME.exec(rest);
      if (name === null) return { compounds, weight, unweighed: selector };
      take(name[0].length);
      if (c === '.') current().classes.push(name[0]);
      else current();
      weight[c === '.' ? 1 : 0] += 1;
    } else if (c === '[') {
      const end = closing(rest, 0);
      take(end);
      current();
      weight[1] += 1;
    } else if (c === ':') {
      const colons = rest.startsWith('::') ? 2 : 1;
      take(colons);
      const name = NAME.exec(rest)?.[0].toLowerCase();
      if (name === undefined) return { compounds, weight, unweighed: selector };
      take(name.length);
      const args = rest[0] === '(' ? take(closing(rest, 0)) : '';
      if (colons === 2 || ONE_COLON_ELEMENTS.has(name)) {
        current().pseudo = name;
        weight[2] += 1;
        if (args !== '') unweighed = `::${name}${args}`;
      } else {
        current();
        weight[1] += 1;
        if (args !== '' && (!/^nth-/.test(name) || /\sof\s/.test(args))) unweighed = `:${name}${args}`;
      }
    } else if (c === '*') {
      take(1);
      current();
    } else {
      const name = NAME.exec(rest);
      if (name === null) return { compounds, weight, unweighed: selector };
      take(name[0].length);
      current().element = name[0].toLowerCase();
      weight[2] += 1;
    }
  }
  return { compounds, weight, unweighed };
}

/** The index just past the bracket that closes the one opening at `i`. */
function closing(text, i) {
  let depth = 0;
  for (let j = i; j < text.length; j += 1) {
    const c = text[j];
    if (c === '\\') j += 1;
    else if (c === '"' || c === "'") j = endOfString(text, j) - 1;
    else if (c === '(' || c === '[') depth += 1;
    else if ((c === ')' || c === ']') && (depth -= 1) === 0) return j + 1;
  }
  throw new Error(`Unclosed bracket: "${text.slice(i, i + 80)}"`);
}

/** The part of a table a selector styles, `td` or `td::before`; null when its last compound names none. */
function partOf({ compounds }) {
  const last = compounds.at(-1);
  if (last === undefined || last.element === null || !PARTS.has(last.element)) return null;
  return last.pseudo === null ? last.element : `${last.element}::${last.pseudo}`;
}

/** True when a selector's text names a part of a table anywhere: `td`, `& > td`, `:is(td, th)`, never `.table` or `[x=td]`. */
const mentionsAPart = (selector) => new RegExp(`(^|[^\\w.#-])(${[...PARTS].join('|')})(?![\\w-])`, 'i').test(selector.replace(/\[[^\]]*\]/g, ''));

/** True when the last compound names a table part only inside something that can't be weighed, such as `:is(td, th)`. */
function hidesAPart(selector) {
  const { unweighed, compounds } = parseSelector(selector);
  if (unweighed === null) return false;
  if (partOf({ compounds }) !== null) return true;
  return compounds.at(-1)?.element === null && selector.trim().endsWith(unweighed) && mentionsAPart(unweighed);
}

const compare = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
const written = (w) => `(${w.join(',')})`;

// ---------------------------------------------------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------------------------------------------------

const SIDES = { 'block-start': ['top'], 'block-end': ['bottom'], 'inline-start': ['left'], 'inline-end': ['right'], block: ['top', 'bottom'], inline: ['left', 'right'], top: ['top'], bottom: ['bottom'], left: ['left'], right: ['right'] };
const ALL_SIDES = ['top', 'bottom', 'left', 'right'];
const LINE = ['width', 'style', 'color'];

/** The single properties a declaration sets: shorthands opened, writing-direction sides read as this app's left to right. */
export function longhands(property) {
  const spacing = /^(padding|margin)(?:-(.+))?$/.exec(property);
  if (spacing !== null) return (spacing[2] === undefined ? ALL_SIDES : (SIDES[spacing[2]] ?? [])).map((s) => `${spacing[1]}-${s}`);
  const border = /^border(?:-(block-start|block-end|inline-start|inline-end|block|inline|top|bottom|left|right))?(?:-(width|style|color))?$/.exec(property);
  if (border !== null) {
    const sides = border[1] === undefined ? ALL_SIDES : SIDES[border[1]];
    return sides.flatMap((s) => (border[2] === undefined ? LINE : [border[2]]).map((l) => `border-${s}-${l}`));
  }
  if (property === 'overflow') return ['overflow-x', 'overflow-y'];
  if (property === 'word-wrap') return ['overflow-wrap'];
  if (property === 'white-space') return ['white-space-collapse', 'text-wrap-mode'];
  if (property === 'inline-size' || property === 'block-size') return [property === 'inline-size' ? 'width' : 'height'];
  return [property];
}

const sets = (rule, longhand) => rule.declarations.filter((d) => d.property === 'all' || longhands(d.property).includes(longhand));

// ---------------------------------------------------------------------------------------------------------------------
// The report
// ---------------------------------------------------------------------------------------------------------------------

const isLocal = (className, name) => className === name || className.endsWith(`_${name}`);
const isWidth = (media, maxWidth) => {
  const query = media.replace(/\s+/g, '').toLowerCase();
  return query === `@media(max-width:${maxWidth}px)` || query === `@media(width<=${maxWidth}px)`;
};

/** The stacked layout a selector belongs to: its class at the front, inside the matching width, continuing `> table`. */
function stackOf(media, { compounds }) {
  if (media.length !== 1 || compounds.length < 2) return null;
  const [box, table] = compounds;
  if (table.combinator !== '>' || table.element !== 'table' || box.classes.length !== 1) return null;
  const stack = STACKS.find((s) => isWidth(media[0], s.maxWidth) && isLocal(box.classes[0], s.name));
  return stack === undefined ? null : { name: stack.name, className: box.classes[0] };
}

/**
 * Compares the stacked rules with every other rule in `css`. `problems` is empty when all is well; `compared` counts the
 * other rules that set one of the same properties on the same part; `stacked` holds each layout's selectors and declarations as written.
 */
export function stackReport(css) {
  const problems = [];
  const stacked = [];
  const others = [];
  for (const rule of parseCss(css)) {
    if (rule.inside !== undefined) {
      if ([...rule.inside, ...rule.selectors].some(mentionsAPart)) problems.push(`Can't weigh a rule inside a rule: "${rule.inside.join(', ')}" holds "${rule.selectors.join(', ')}". Write it on its own.`);
      continue;
    }
    for (const selector of rule.selectors) {
      const parsed = parseSelector(selector);
      const stack = stackOf(rule.media, parsed);
      const entry = { selector, media: rule.media, declarations: rule.declarations, weight: parsed.weight, part: partOf(parsed) };
      if (stack !== null) {
        if (parsed.unweighed !== null) problems.push(`Can't weigh the stacked selector "${selector}".`);
        stacked.push({ ...entry, stack: stack.name, className: stack.className });
      } else if (hidesAPart(selector)) problems.push(`Can't weigh "${selector}", which may style a table: write it without ${parsed.unweighed}.`);
      else if (entry.part !== null) others.push(entry);
    }
  }

  for (const { name } of STACKS) {
    const mine = stacked.filter((r) => r.stack === name);
    if (mine.length === 0) {
      problems.push(`Stacked rules missing: no "${name}" rule was found.`);
      continue;
    }
    const classes = [...new Set(mine.map((r) => r.className))];
    if (classes.length !== 1) problems.push(`More than one class is named "${name}": ${classes.join(', ')}.`);
    for (const [part, needed] of REQUIRED) {
      const lacking = needed.filter((p) => !mine.some((r) => r.part === part && sets(r, p).length > 0));
      if (lacking.length > 0) problems.push(`Stacked rule missing: "${name}" sets no ${lacking.join(', ')} on ${part}.`);
    }
  }

  const competing = new Set();
  for (const rule of stacked) {
    if (rule.part === null) continue;
    for (const other of others) {
      if (other.part !== rule.part) continue;
      const clash = [...new Set(rule.declarations.flatMap((d) => longhands(d.property)))].filter((l) => sets(other, l).length > 0);
      if (clash.length === 0) continue;
      competing.add(other);
      const what = `"${other.selector}" ${written(other.weight)} sets ${clash.join(', ')} on ${other.part}`;
      if (clash.some((l) => sets(other, l).some((d) => d.important))) problems.push(`${what} with !important, which beats "${rule.selector}".`);
      else if (compare(rule.weight, other.weight) <= 0) problems.push(`${what}; "${rule.selector}" ${written(rule.weight)} must weigh more.`);
    }
  }

  // The floor: Lists.module.css always supplies both, so finding neither means the search is broken, not that all is well.
  for (const [what, longhand] of [['padding', 'padding-top'], ['a bottom border', 'border-bottom-width']]) {
    if (!others.some((o) => o.part === 'td' && sets(o, longhand).length > 0)) problems.push(`Nothing to compare: no other rule sets ${what} on td, so this check read too little.`);
  }
  return { problems, compared: competing.size, stacked };
}
