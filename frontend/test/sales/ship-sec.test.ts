// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// Sales S-1b, SEC s1b-sec.md F-1 (a), (b), (d), (e), F-2 (b) (with sales-s1b-dev10-sec.md C-1…C-4), F-3 (d) and C-1a as source checks over the Ship files (the behaviour is pinned by
// test/sales/fulfil-wired.test.ts and fulfil-ship.test.tsx, which record every request). The Ship files read the pick list
// only through `loadPickList` and write only `CreateFulfilment` (in lib/sales/wired.ts: the Ship action and every helper it
// can call; the create and the header Save beside it are cut out and pinned to their own writes, S-3 D-13 and S-4a D-A):
// no other operation id appears in them, no order read by loader name (any import shape, specifier or dynamic import of
// `lib/sales/orders`; wired.ts re-exports nothing), no order action named in another Ship file, no server action, and no
// server re-render (`router.refresh()`), which would re-run the server read and drop the in-page state M-1/M-2 need.

const SRC = path.resolve(__dirname, '../../src');
const SHIP_FILES = [
  'lib/sales/wired.ts',
  'components/sales/FulfilForm.tsx',
  'app/(app)/sales-orders/[id]/fulfil/ShipPage.tsx',
  'app/(app)/sales-orders/[id]/fulfil/PickListParts.tsx',
  'app/(app)/sales-orders/[id]/fulfil/FulfilPage.tsx',
] as const;
/** The operations a Ship file may name: the write, and the one re-read (C-1a; F-1 (a), (b)). */
const ALLOWED = new Set(['CreateFulfilment', 'GetPickList']);
/** An operation id shape: a verb then a resource, as §12.3 spells them. */
const OPERATION_ID = /\b(?:Get|List|Create|Update|Delete|Restore|Cancel|Confirm|Approve|Issue|Pay|Reverse|Void|Assign|Revoke)[A-Z][A-Za-z]+\b/g;
const read = (file: string) => readFileSync(path.join(SRC, file), 'utf8');

/**
 * Sales S-3 (D-13): `salesOrderCreate` lives in lib/sales/wired.ts beside the Ship action (sales-plan §1.3; R8-4's
 * `PROBLEMS_IMPORTERS` pins the platform-refusal import to this one file). `salesOrderCreate` may name its write and input
 * type; the rest of `lib/sales/wired.ts` (helpers the Ship action can call included) names neither and never references
 * `salesOrderCreate`.
 */
/** A top-level function declaration of `source`, by name (its whole text, signature included). */
function functionOf(source: string, name: string): ts.FunctionDeclaration & { body: ts.Block } {
  const sf = parse('wired.ts', source);
  const fn = sf.statements.find((s): s is ts.FunctionDeclaration => ts.isFunctionDeclaration(s) && s.name?.text === name);
  if (fn?.body === undefined) throw new Error(`no function ${name}`);
  return fn as ts.FunctionDeclaration & { body: ts.Block };
}
const functionText = (source: string, name: string) => functionOf(source, name).getText();
/** The order actions cut out of wired.ts's scan (S-3 D-13, S-4a D-A). Adding one fires FE-R19 (docs/design/frontend-residuals.md): build the per-file AST import pin in the same commit. */
const ORDER_ACTION_CUTS = ['salesOrderCreate', 'salesOrderSave'] as const;
/**
 * wired.ts without `salesOrderCreate`'s declaration and, from S-4a, without `salesOrderSave`'s (each with its leading
 * comment), and with its import lines cut to everything but `CreateSalesOrderInput` and `UpdateSalesOrderInput` (D-13; S-4a
 * F-6: the header Save lives beside the Ship action in the family's one problems importer, and the Ship action still names
 * only its two operations). The S-4a wiring interface and helpers outside the function are scanned like the Ship action's.
 */
function outsideCreate(source: string): string {
  const cuts = ORDER_ACTION_CUTS.map((name) => functionOf(source, name)).sort((a, b) => b.getFullStart() - a.getFullStart());
  let rest = source;
  for (const fn of cuts) rest = rest.slice(0, fn.getFullStart()) + rest.slice(fn.getEnd());
  return rest.replace(/^import [^\n]*$/gm, (line) => line.replace(/\btype (?:CreateSalesOrderInput|UpdateSalesOrderInput)\b/g, ''));
}
/** `source` with every import declaration removed by its syntax span (code sharing a line with an import stays scanned; S-4a SEC C-1). */
function withoutImports(source: string): string {
  const decls = parse('wired.ts', source).statements.filter(ts.isImportDeclaration).sort((a, b) => b.getStart() - a.getStart());
  let rest = source;
  for (const d of decls) rest = rest.slice(0, d.getStart()) + rest.slice(d.getEnd());
  return rest;
}
const ORDERS_MODULE = path.join(SRC, 'lib/sales/orders');
/** True when `spec`, imported from `fromDir` (relative to src/), names src/lib/sales/orders (any TS/JS extension or /index). */
function resolvesToOrders(spec: string, fromDir: string): boolean {
  const p = spec.startsWith('@/') ? path.join(SRC, spec.slice(2)) : spec.startsWith('.') ? path.resolve(SRC, fromDir, spec) : null;
  return p !== null && p.replace(/\.(?:[cm]?[jt]sx?)$/, '').replace(/[\\/]index$/, '') === ORDERS_MODULE;
}
/** The local value names `file` (a path under src/) imports from the orders module: named (aliases included), default and namespace; type-only excluded. */
function ordersValueImports(source: string, file = 'lib/sales/wired.ts'): string[] {
  return parse(file, source).statements.flatMap((s) => {
    if (!ts.isImportDeclaration(s) || !ts.isStringLiteral(s.moduleSpecifier) || !resolvesToOrders(s.moduleSpecifier.text, path.dirname(file))) return [];
    const c = s.importClause;
    if (c === undefined || c.isTypeOnly) return [];
    const nb = c.namedBindings;
    const named = nb !== undefined && ts.isNamedImports(nb) ? nb.elements.filter((e) => !e.isTypeOnly).map((e) => e.name.text) : [];
    return [...(c.name ? [c.name.text] : []), ...(nb !== undefined && ts.isNamespaceImport(nb) ? [nb.name.text] : []), ...named];
  });
}
/** What the Ship side of wired.ts can reach beyond its two operations: imported order names used outside the order actions, any dynamic import there, and any re-export (wired.ts re-exports nothing, from any module; RED M-1). */
function orderReadsOutside(source: string): string[] {
  const rest = outsideCreate(withoutImports(source));
  const used = ordersValueImports(source).filter((name) => new RegExp(`\\b${name}\\b`).test(rest));
  const dynamic = /\bimport\s*\(/.test(rest);
  const reexports = parse('wired.ts', source).statements.flatMap((s) => (ts.isExportDeclaration(s) && s.moduleSpecifier !== undefined ? [`export from ${s.moduleSpecifier.getText()}`] : []));
  return [...used, ...(dynamic ? ['import()'] : []), ...reexports];
}
/** A Ship file other than wired.ts: it names no order action and imports no value from the orders module (S-4a SEC C-1 (c)). */
const siblingShipDefects = (file: string, source: string): string[] => [
  ...(new RegExp(`\\b(?:${ORDER_ACTION_CUTS.join('|')})\\b`).test(source) ? ['names an order action'] : []),
  ...ordersValueImports(source, file),
];
/** `source` with `text` planted as the first statement of the named function's body. */
function plantInto(source: string, name: string, text: string): string {
  const at = functionOf(source, name).body.getStart() + 1;
  return `${source.slice(0, at)}\n  ${text}${source.slice(at)}`;
}

/** Every operation-id-shaped word a source names (comments included), minus the allowed two and the type names below. */
function foreignOperations(source: string): string[] {
  const types = new Set(['CreateFulfilmentInput', 'CreateFulfilmentLineInput']);
  return [...new Set(source.match(OPERATION_ID) ?? [])].filter((w) => !ALLOWED.has(w) && !types.has(w));
}

describe('S-1b SEC F-1 — the Ship files name the write and the pick list re-read, and nothing else', () => {
  it('F-1 (a), (b): no GetSalesOrder, ListFulfilments, GetFulfilment, ListStockLevels, GetItem or any other operation in a Ship file, or, in lib/sales/wired.ts, in the Ship action or a helper it can call', () => {
    for (const file of SHIP_FILES) expect(foreignOperations(file === 'lib/sales/wired.ts' ? outsideCreate(read(file)) : read(file)), file).toEqual([]);
    // Sales S-3 (D-13): the Ship action names only its two operations; the create names only its own write.
    expect(foreignOperations(functionText(read('lib/sales/wired.ts'), 'fulfilmentCreate'))).toEqual([]);
    expect(foreignOperations(functionText(read('lib/sales/wired.ts'), 'salesOrderCreate')).sort()).toEqual(['CreateSalesOrder', 'CreateSalesOrderInput']);
    expect(outsideCreate(read('lib/sales/wired.ts'))).not.toMatch(/\bsalesOrderCreate\b/);
    // Sales S-4a (F-6): the header Save names only its own write and input; nothing outside the two order actions names it.
    expect(foreignOperations(functionText(read('lib/sales/wired.ts'), 'salesOrderSave')).sort()).toEqual(['UpdateSalesOrder', 'UpdateSalesOrderInput']);
    expect(outsideCreate(read('lib/sales/wired.ts'))).not.toMatch(/\bsalesOrderSave\b/);
    // S-4a: the order reads the Save imports are used only inside the two order actions, never by the Ship action or a helper it can call.
    const wired = read('lib/sales/wired.ts');
    const orderReads = ordersValueImports(wired);
    expect(orderReads).toEqual(expect.arrayContaining(['loadSalesOrder', 'loadSalesOrderLinesWithUnits']));
    expect(orderReadsOutside(wired)).toEqual([]);
    // S-4a SEC C-1 (c): the create and the header Save are reachable only from their own pages, never from another Ship file.
    for (const file of SHIP_FILES.filter((f) => f !== 'lib/sales/wired.ts')) expect(siblingShipDefects(file, read(file)), file).toEqual([]);
    // FE-R19's tripwire (RED M-2): a new order action in wired.ts owes the per-file AST import pin in the same commit.
    expect(ORDER_ACTION_CUTS, 'FE-R19 fires: a new order action in wired.ts owes the per-file AST import pin in this commit (docs/design/frontend-residuals.md FE-R19)').toEqual(['salesOrderCreate', 'salesOrderSave']);
    // Not vacuous: the action names both operations it uses.
    expect(read('lib/sales/wired.ts')).toMatch(/caller\.call\('CreateFulfilment'/);
    expect(read('lib/sales/wired.ts')).toMatch(/loadPickList\(readOf\(caller\)/);
  });

  it('F-1 planted controls: a GetSalesOrder or a browser GetItem in the action is caught', () => {
    const wired = read('lib/sales/wired.ts');
    expect(foreignOperations(outsideCreate(`${wired}\nconst x = () => read('GetSalesOrder', {});`))).toEqual(['GetSalesOrder']);
    expect(foreignOperations(outsideCreate(`${wired}\nconst y = () => caller.call('GetItem', { id: '1' });`))).toEqual(['GetItem']);
    // S-3 (D-13, commit RED M-1): a top-level helper the Ship action could call is caught, and so is a reference to the create.
    const helper = `${wired}\nconst again = (c: ApiCaller) => c.call('CreateSalesOrder', {}, {}, {});`;
    expect(foreignOperations(outsideCreate(helper))).toEqual(['CreateSalesOrder']);
    const byName = plantInto(wired, 'fulfilmentCreate', 'void salesOrderCreate(caller);');
    expect(outsideCreate(byName)).toMatch(/\bsalesOrderCreate\b/);
    // S-4a: a reference to the header Save from the Ship action is caught, and so is its write in a Ship file.
    expect(outsideCreate(plantInto(wired, 'fulfilmentCreate', 'void salesOrderSave;'))).toMatch(/\bsalesOrderSave\b/);
    expect(foreignOperations(outsideCreate(`${wired}\nconst z = (c: ApiCaller) => c.call('UpdateSalesOrder', { id: '1' }, {});`))).toEqual(['UpdateSalesOrder']);
    // S-4a (deviations RED D-A-1): an order read by loader name, from the Ship action or a helper, is caught.
    const readsOrder = plantInto(wired, 'fulfilmentCreate', "void loadSalesOrder(readOf(caller), '1');");
    expect(orderReadsOutside(readsOrder)).toEqual(['loadSalesOrder']);
    const helperReads = `${wired}\nconst lines = (c: ApiCaller) => loadSalesOrderLinesWithUnits(readOf(c), '1');`;
    expect(orderReadsOutside(helperReads)).toEqual(['loadSalesOrderLinesWithUnits']);
    // S-4a SEC C-1: each shape the loader rule must refuse.
    // 1. a call sharing an import's line
    expect(orderReadsOutside(`${wired}\nimport { loadPickList as lp } from './load'; const peek = (c: ApiCaller) => loadSalesOrder(readOf(c), '1');`)).toEqual(['loadSalesOrder']);
    // 2. a namespace import
    expect(orderReadsOutside(`${wired}\nimport * as o from './orders';\nconst all = (c: ApiCaller) => o.loadSalesOrders(readOf(c), false, null);`)).toEqual(['o']);
    // 3. another specifier for the same module
    expect(orderReadsOutside(`${wired}\nimport { loadSalesOrders } from '@/lib/sales/orders';\nconst all = (c: ApiCaller) => loadSalesOrders(readOf(c), false, null);`)).toEqual(['loadSalesOrders']);
    // 4. a dynamic import
    expect(orderReadsOutside(plantInto(wired, 'fulfilmentCreate', "void import('./orders');"))).toEqual(['import()']);
    // 5. a sibling Ship file naming an order action (through the real predicate; RED L-1)
    const ship = 'app/(app)/sales-orders/[id]/fulfil/ShipPage.tsx';
    const withSave = read(ship).replace('{ fulfilmentCreate }', '{ fulfilmentCreate, salesOrderSave }');
    expect(withSave).not.toBe(read(ship));
    expect(siblingShipDefects(ship, withSave)).toEqual(['names an order action']);
    // 6. a sibling Ship file importing an order read
    expect(siblingShipDefects(ship, `${read(ship)}\nimport { loadSalesOrder } from '@/lib/sales/orders';`)).toEqual(['loadSalesOrder']);
    // 7. a re-export through wired.ts (RED M-1)
    expect(orderReadsOutside(`${wired}\nexport { loadSalesOrders } from './orders';`)).toEqual(["export from './orders'"]);
    // 8. the resolver neither over-collects (RED L-2) nor misses a .js specifier (RED L-3)
    expect(ordersValueImports("import { loadPickList } from './load';\nimport { x } from './orders.test';\nimport { y } from './ordersView';\nimport type { SalesOrdersLoad } from './orders';")).toEqual([]);
    expect(ordersValueImports("import { z } from './orders.js';")).toEqual(['z']);
    // S-3 (D-13): the create's write is caught in any other Ship file, and inside the Ship action itself.
    const form = 'components/sales/FulfilForm.tsx';
    expect(foreignOperations(`${read(form)}\nvoid caller.call('CreateSalesOrder', {}, {});`)).toEqual(['CreateSalesOrder']);
    expect(foreignOperations(functionText(plantInto(wired, 'fulfilmentCreate', "void caller.call('CreateSalesOrder', {}, {});"), 'fulfilmentCreate'))).toEqual(['CreateSalesOrder']);
    expect(foreignOperations(functionText(plantInto(wired, 'salesOrderCreate', "void read('GetSalesOrder', {});"), 'salesOrderCreate')).sort()).toEqual(['CreateSalesOrder', 'CreateSalesOrderInput', 'GetSalesOrder']);
  });

  it('F-1 (c), (e): no server action and no server re-render in a Ship file', () => {
    for (const file of SHIP_FILES) {
      const source = read(file);
      expect(source, file).not.toMatch(/['"]use server['"]/);
      expect(source, file).not.toMatch(/\brouter\s*\.\s*refresh\b|\buseRouter\b/);
    }
  });
});

/** Every .ts/.tsx file under src/, outside src/generated/, as a path relative to src/ with forward slashes. */
function sourceFiles(dir = SRC): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) return p === path.join(SRC, 'generated') ? [] : sourceFiles(p);
    return /\.tsx?$/.test(name) ? [path.relative(SRC, p).split(path.sep).join('/')] : [];
  });
}

const parse = (file: string, source: string) => ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
const nameText = (n: ts.PropertyName) => (ts.isIdentifier(n) || ts.isStringLiteral(n) ? n.text : n.getText());

/** Where a literal sits, in words the exemption table uses (dev10 SEC C-1). */
function placeOf(node: ts.Node): string {
  const p = node.parent;
  if (ts.isPropertyAssignment(p) && p.name === node) {
    const decl = p.parent.parent;
    return ts.isObjectLiteralExpression(p.parent) && ts.isVariableDeclaration(decl) && decl.name.getText() === 'PERMISSION_LABELS' ? 'a key of PERMISSION_LABELS' : 'a property key';
  }
  if (ts.isPropertyAssignment(p) && p.initializer === node) {
    const name = nameText(p.name);
    if (name === 'permission' && ts.isObjectLiteralExpression(p.parent)) {
      const href = p.parent.properties.find((x): x is ts.PropertyAssignment => ts.isPropertyAssignment(x) && nameText(x.name) === 'href');
      return href !== undefined && ts.isStringLiteral(href.initializer) && href.initializer.text === '/pick-queue' ? 'the permission of the /pick-queue nav item' : 'the permission of another nav item';
    }
    return `the value of a property named ${name}`;
  }
  if (ts.isArrayLiteralExpression(p) && ts.isPropertyAssignment(p.parent) && nameText(p.parent.name) === 'permission_codes') return 'an element of permission_codes';
  return `a ${ts.SyntaxKind[p.kind]}`;
}

/** Every string literal (a code, never a comment) `fulfilment.create` in the source, with its line and place. */
function shipCodeOccurrences(file: string, source: string): { line: number; place: string }[] {
  const tree = parse(file, source);
  const out: { line: number; place: string }[] = [];
  const visit = (node: ts.Node) => {
    if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && node.text === 'fulfilment.create') out.push({ line: tree.getLineAndCharacterOfPosition(node.getStart()).line + 1, place: placeOf(node) });
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return out;
}
const namesShipCode = (file: string, source: string) => shipCodeOccurrences(file, source).length > 0;

/**
 * Commit RED M-3, as SEC accepted it with changes (`sales-s1b-dev10-sec.md` C-1, C-3): the files allowed to hold the code
 * as a literal, each pinned to its exact number of occurrences and the one place they sit. Any other occurrence in an
 * exempt file (a const, a call argument, a return value, a second key) is red. None of them gates the Ship form, which is
 * gated only through `viewerMay('CreateFulfilment', …)` on the served surface (C-2 pins that in page.tsx).
 */
const SHIP_CODE_EXEMPT: Readonly<Record<string, { reason: string; occurrences: number; place: string }>> = {
  'copy/permissionLabels.ts': { reason: 'a label map keyed by code and read through gateCode(), not a gate (SEC confirmed, sales-s1b-dev10-sec.md)', occurrences: 1, place: 'a key of PERMISSION_LABELS' },
  'lib/navigation.ts': {
    reason: "the sidebar's visibility gate for Orders to pick (its own screen's code, pinned to the served ListPickQueueEntries gate by test/contract/navGates.test.ts), not the Ship gate (SEC confirmed, sales-s1b-dev10-sec.md)",
    occurrences: 1,
    place: 'the permission of the /pick-queue nav item',
  },
  'components/preview/fixtures/permissions.ts': { reason: 'dev-only preview fixture; never imported by product code (architecture.test.ts) nor bundled (postbuild check), not a gate (SEC confirmed, sales-s1b-dev10-sec.md)', occurrences: 1, place: 'the value of a property named code' },
  'components/preview/fixtures/roles.ts': { reason: 'dev-only preview fixture; never imported by product code (architecture.test.ts) nor bundled (postbuild check), not a gate (SEC confirmed, sales-s1b-dev10-sec.md)', occurrences: 2, place: 'an element of permission_codes' },
};

/** C-4: the files outside the exemptions that hold the literal, with the source of each file read through `readFn`. */
const handTypedHolders = (files: readonly string[], readFn: (file: string) => string) => files.filter((f) => !Object.hasOwn(SHIP_CODE_EXEMPT, f) && namesShipCode(f, readFn(f)));

/** C-1: each exempt file holds exactly its pinned occurrences, each in its pinned place; anything else is named. */
function exemptionDefects(readFn: (file: string) => string): string[] {
  const out: string[] = [];
  for (const [file, pin] of Object.entries(SHIP_CODE_EXEMPT)) {
    const found = shipCodeOccurrences(file, readFn(file));
    if (found.length !== pin.occurrences) out.push(`${file}: ${found.length} occurrences, pinned ${pin.occurrences}`);
    for (const o of found) if (o.place !== pin.place) out.push(`${file}:${o.line}: the code as ${o.place}, pinned only as ${pin.place}`);
  }
  return out;
}

const FULFIL_PAGE = 'app/(app)/sales-orders/[id]/fulfil/page.tsx';

describe('S-1b SEC F-2 (b) — the Ship gate is never typed by hand (commit RED M-3; dev10 SEC C-1, C-3, C-4)', () => {
  it('F-2 (b): no file under src/ outside src/generated/ and the exempt files names the code fulfilment.create', () => {
    const files = sourceFiles();
    // Not vacuous: the walk reads the page that computes the gate.
    expect(files).toContain(FULFIL_PAGE);
    expect(handTypedHolders(files, read)).toEqual([]);
    expect(Object.hasOwn(SHIP_CODE_EXEMPT, FULFIL_PAGE)).toBe(false);
  });

  it('C-1: each exempt file holds exactly its pinned occurrences in its pinned place (a stale or widened exemption is red)', () => {
    expect(exemptionDefects(read)).toEqual([]);
    for (const [file, pin] of Object.entries(SHIP_CODE_EXEMPT)) expect(pin.reason.length, file).toBeGreaterThan(20);
  });

  it('C-1 planted controls: a gate constant in the nav map and a helper in the label map are each named', () => {
    const plantedIn = (target: string, extra: string) => (f: string) => (f === target ? `${read(f)}\n${extra}\n` : read(f));
    expect(exemptionDefects(plantedIn('lib/navigation.ts', "export const SHIP_CODE = 'fulfilment.create';"))).toEqual(
      expect.arrayContaining(['lib/navigation.ts: 2 occurrences, pinned 1', expect.stringMatching(/^lib\/navigation\.ts:\d+: the code as a VariableDeclaration, pinned only as the permission of the \/pick-queue nav item$/)]),
    );
    expect(exemptionDefects(plantedIn('copy/permissionLabels.ts', "const ok = (c: string[]) => c.includes('fulfilment.create');"))).toEqual(
      expect.arrayContaining(['copy/permissionLabels.ts: 2 occurrences, pinned 1', expect.stringMatching(/^copy\/permissionLabels\.ts:\d+: the code as a CallExpression, pinned only as a key of PERMISSION_LABELS$/)]),
    );
  });

  it('C-4 planted control: the gate typed by hand in page.tsx is caught by the real filter', () => {
    const page = read(FULFIL_PAGE);
    const handTyped = page.replace("viewerMay('CreateFulfilment', codes)", "codes.includes('fulfilment.create')");
    expect(handTyped).not.toBe(page);
    expect(handTypedHolders(sourceFiles(), (f) => (f === FULFIL_PAGE ? handTyped : read(f)))).toEqual([FULFIL_PAGE]);
  });
});

/**
 * dev10 SEC C-2: a structural pin on the one file that decides `canShip`. Every reference to a binding initialised from
 * `viewer.permissionCodes` is the second argument of a `viewerMay(…)` call — no `.includes`, `.has`, `.some`, spread or prop —
 * and the `canShip` initializer holds the exact conjunct `viewerMay('CreateFulfilment', codes)`. This pin covers page.tsx
 * only: elsewhere on the route the codes never leave the server (F-2 (c)), and the repo-wide literal scan above is a
 * backstop that cannot see constructed strings (concatenation, templates, imported constants).
 */
function codesUseDefects(source: string): { defects: string[]; viewerMayCalls: number } {
  const tree = parse(FULFIL_PAGE, source);
  const bindings = new Set<string>();
  const declNames = new Set<ts.Node>();
  const findBindings = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer !== undefined && ts.isPropertyAccessExpression(node.initializer) && node.initializer.name.text === 'permissionCodes') {
      bindings.add(node.name.text);
      declNames.add(node.name);
    }
    ts.forEachChild(node, findBindings);
  };
  findBindings(tree);
  const defects: string[] = [];
  let viewerMayCalls = 0;
  let conjunct = false;
  const isShipConjunct = (n: ts.Node): boolean => {
    if (!ts.isCallExpression(n) || !ts.isIdentifier(n.expression) || n.expression.text !== 'viewerMay' || n.arguments.length !== 2) return false;
    const [op, codes] = n.arguments;
    return op !== undefined && ts.isStringLiteral(op) && op.text === 'CreateFulfilment' && codes !== undefined && ts.isIdentifier(codes) && bindings.has(codes.text);
  };
  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node) && bindings.has(node.text) && !declNames.has(node) && !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node) && !(ts.isPropertyAssignment(node.parent) && node.parent.name === node)) {
      const call = node.parent;
      const ok = ts.isCallExpression(call) && ts.isIdentifier(call.expression) && call.expression.text === 'viewerMay' && call.arguments[1] === node;
      if (ok) viewerMayCalls += 1;
      else defects.push(`line ${tree.getLineAndCharacterOfPosition(node.getStart()).line + 1}: ${node.text} used outside viewerMay's second argument (${ts.SyntaxKind[call.kind]})`);
    }
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === 'canShip' && node.initializer !== undefined) {
      const scan = (n: ts.Node) => {
        if (isShipConjunct(n)) conjunct = true;
        ts.forEachChild(n, scan);
      };
      scan(node.initializer);
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  if (!conjunct) defects.push("canShip does not hold viewerMay('CreateFulfilment', codes)");
  return { defects, viewerMayCalls };
}

describe('S-1b SEC F-2 (b) — page.tsx reads the codes only through viewerMay (dev10 SEC C-2)', () => {
  it('C-2: every use of the codes is viewerMay’s second argument; canShip holds the CreateFulfilment conjunct', () => {
    const r = codesUseDefects(read(FULFIL_PAGE));
    expect(r.defects).toEqual([]);
    // Not vacuous: the real file makes at least six viewerMay(…, codes) calls.
    expect(r.viewerMayCalls).toBeGreaterThanOrEqual(6);
  });

  it('C-2 planted controls: concatenation, a template, an imported constant and codes.length are each red', () => {
    const page = read(FULFIL_PAGE);
    const gate = "viewerMay('CreateFulfilment', codes)";
    const plants = [
      page.replace(gate, "codes.includes('fulfilment.' + 'create')"),
      page.replace(gate, 'codes.includes(`fulfilment.${\'create\'}`)'),
      `import { SHIP_CODE } from '@/lib/navigation';\n${page.replace(gate, 'codes.includes(SHIP_CODE)')}`,
      page.replace('canShip={canShip}', 'canShip={codes.length > 0}'),
    ];
    plants.forEach((plant, i) => {
      expect(plant, `plant ${i + 1} did not apply`).not.toBe(page);
      expect(codesUseDefects(plant).defects.length, `plant ${i + 1}`).toBeGreaterThan(0);
    });
    // The fourth plant breaks only the use rule: the canShip conjunct is still there.
    expect(codesUseDefects(plants[3]!).defects).toEqual([expect.stringMatching(/codes used outside viewerMay's second argument \(PropertyAccessExpression\)$/)]);
  });
});

/** SEC F-1 (d), F-3 (d): no storage, no title or address write, and no module-level `let`/`var` in a Ship file. */
const PERSISTENCE = /\b(?:localStorage|sessionStorage|document\.title|history\.(?:push|replace)State)\b/;
const moduleLet = (source: string) => /^(?:export\s+)?(?:let|var)\s/m.test(source);

describe('S-1b SEC F-1 (d), F-3 (d) — nothing of a shipment is kept beyond the page’s state (commit RED L-5)', () => {
  it('no Ship file touches storage, the title or the address, or holds a module-level let/var', () => {
    for (const file of SHIP_FILES) {
      const source = read(file);
      expect(source, file).not.toMatch(PERSISTENCE);
      expect(moduleLet(source), file).toBe(false);
    }
  });

  it('planted controls: a stored number, a title write, a pushState and a module-level let are each caught', () => {
    const wired = read('lib/sales/wired.ts');
    for (const plant of ["sessionStorage.setItem('n', 'FUL-1');", "document.title = 'FUL-1';", "history.pushState(null, '', '/x');", 'localStorage.clear();']) expect(`${wired}\n${plant}`, plant).toMatch(PERSISTENCE);
    expect(moduleLet(`${wired}\nlet lastNumber = '';`)).toBe(true);
    expect(moduleLet(`${wired}\nexport var held = null;`)).toBe(true);
  });
});
