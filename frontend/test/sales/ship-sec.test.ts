// @vitest-environment node
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { mayHold, parsed as parse, readSourceTree, SRC } from '../sourceTree';

// Sales S-1b, SEC s1b-sec.md F-1 (a), (b), (d), (e), F-2 (b) (with sales-s1b-dev10-sec.md C-1…C-4), F-3 (d) and C-1a as source checks over the Ship files (the behaviour is pinned by
// test/sales/fulfil-wired.test.ts and fulfil-ship.test.tsx, which record every request). The Ship files read the pick list
// only through `loadPickList` and write only `CreateFulfilment` (in lib/sales/wired.ts: the Ship action and every helper it
// can call; the create and the header Save beside it are cut out and pinned to their own writes, S-3 D-13 and S-4a D-A):
// no other operation id appears in them, no order read by loader name (any import shape, specifier or dynamic import of
// `lib/sales/orders`; wired.ts re-exports nothing), no order action named in another Ship file, no server action, and no
// server re-render (`router.refresh()`), which would re-run the server read and drop the in-page state M-1/M-2 need.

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
/** Every file under src/, read once while this file loads (FE-R41); a file that isn't there is an error, never empty. */
const SOURCES: ReadonlyMap<string, string> = new Map(readSourceTree().map((f) => [f.file, f.source]));
const read = (file: string): string => {
  const source = SOURCES.get(file);
  if (source === undefined) throw new Error(`no such file under src/: ${file}`);
  return source;
};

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
/**
 * The order actions cut out of wired.ts's scan (S-3 D-13, S-4a D-A). Each cut is pinned in `CUT_PINS` to exactly the
 * operation and input names it may spell (S-4b0, T-27f): a new cut adds its pin in the same commit, and moves wired.ts's
 * exact import list (`SHIP_IMPORTS`) deliberately. The scan reads comments as well as code, so no operation-id-shaped word
 * may sit in a comment of wired.ts outside the cuts.
 */
const ORDER_ACTION_CUTS = ['salesOrderCreate', 'salesOrderSave', 'salesOrderLineCreate', 'salesOrderLineSave', 'salesOrderLineDelete', 'salesOrderLineRestore', 'salesOrderCancel', 'salesOrderConfirm', 'salesOrderRestore', 'salesOrderDelete', 'invoiceIssue', 'invoicePay', 'invoiceReverse', 'invoiceVoid', 'salesReturnCreate', 'creditNoteIssue', 'adjustmentDecisionSend', 'adjustmentCreditIssue'] as const;
/** Each order action, to exactly the operation and input names it spells (the F-1 (a)/(b) pins below, gathered; S-4b0). */
const CUT_PINS: Readonly<Record<string, readonly string[]>> = {
  salesOrderCreate: ['CreateSalesOrder', 'CreateSalesOrderInput'],
  salesOrderSave: ['UpdateSalesOrder', 'UpdateSalesOrderInput'],
  // S-4b1 (G-12): Add line and Save line, each to its own write and input.
  salesOrderLineCreate: ['CreateSalesOrderLine', 'CreateSalesOrderLineInput'],
  salesOrderLineSave: ['UpdateSalesOrderLine', 'UpdateSalesOrderLineInput'],
  // S-4b2 (G-12): no body, so each is pinned to its operation alone.
  salesOrderLineDelete: ['DeleteSalesOrderLine'],
  salesOrderLineRestore: ['RestoreSalesOrderLine'],
  // S-5b (G-12): Cancel order, to its write and its body type.
  salesOrderCancel: ['CancelSalesOrder', 'CancelSalesOrderInput'],
  // S-5a (G-12): Confirm order; BK-66 re-pinned it on purpose: its body (the version that was read) is a named type.
  salesOrderConfirm: ['ConfirmSalesOrder', 'ConfirmSalesOrderInput'],
  // S-6a (R1-3, T-A21): Restore order, no body, so pinned to its operation alone.
  salesOrderRestore: ['RestoreSalesOrder'],
  // S-6b (R1-3, T-B22): Delete order, no body, so pinned to its operation alone.
  salesOrderDelete: ['DeleteSalesOrder'],
  // Invoices F-2b (f2-fe-lead-design.md D-6; R16-4): Issue invoice, no body, so pinned to its operation alone. Its re-read
  // (ListInvoices) is named only inside lib/sales/invoices.ts `loadShipmentInvoices`, which only this cut calls.
  invoiceIssue: ['IssueInvoice'],
  // Invoices F-2c (f2-fe-lead-design.md D-8 as replaced by R-3; R16-5): Record payment and Reverse payment, each pinned to its
  // operation alone (the bodies are typed inline, so no input name is spelled). Their re-read (GetInvoice) is named only
  // inside lib/sales/invoices.ts `loadInvoice`, which only these two cuts call in this file.
  // Credit family F-3e re-pinned Record payment (R17-6): its body is now the named `PayInvoiceInput` (`{}` or exactly
  // `{acknowledged_return_ids}`, D-14), so the cut spells its input name too. Reverse stays typed inline.
  invoicePay: ['PayInvoice', 'PayInvoiceInput'],
  invoiceReverse: ['ReverseInvoicePayment'],
  // Invoices F-2d (D-8 as replaced by Revision 1 R-3; R16-5): Void invoice, to its write and its body type. Its re-read
  // (GetInvoice) is named only inside lib/sales/invoices.ts `loadInvoice`.
  invoiceVoid: ['VoidInvoice', 'VoidInvoiceInput'],
  // Credit family F-3b (D-8 as replaced by R-5; R17-5): Record return, to its write and its body type. Its re-read after an
  // earlier press was recorded is named only inside lib/sales/returns.ts `loadShipmentReturns`, which only this cut calls.
  salesReturnCreate: ['CreateSalesReturn', 'CreateSalesReturnInput'],
  // Credit family F-3d (R-6; R17-4, R17-5, R17-6): Issue credit note, to its write and its body type (named, so both pins).
  // Its re-read after a lost answer or an earlier press is named only inside lib/sales/returns.ts `loadReturnCreditNotes`.
  creditNoteIssue: ['IssueCreditNote', 'IssueCreditNoteInput'],
  // Return decisions: Record and Undo decision share one action, pinned to its write and its body type. It reads nothing again.
  adjustmentDecisionSend: ['CreateAdjustmentDecision', 'CreateAdjustmentDecisionInput'],
  // Credit without a return: its write and its body type. It reads nothing: the page does every reading, before the press and after it.
  adjustmentCreditIssue: ['IssueAdjustmentCreditNote', 'IssueAdjustmentCreditNoteInput'],
};
/**
 * S-5a carry (s5b-commit-red.md "Check of 276194d" L-6): every order action cut named in `source` outside the cuts. No code of
 * wired.ts outside the cuts may name ANY cut (the Ship action, a helper it can call, the wiring interface): a cut is reachable
 * only from its own page. Generic over ORDER_ACTION_CUTS, so a cut added later is barred by name with no new line here.
 */
const cutsNamedOutside = (source: string): string[] => ORDER_ACTION_CUTS.filter((name) => new RegExp(`\\b${name}\\b`).test(outsideCreate(source)));
/**
 * wired.ts without `salesOrderCreate`'s declaration and, from S-4a, without `salesOrderSave`'s, and from S-4b1 without
 * `salesOrderLineCreate`'s and `salesOrderLineSave`'s (each with its leading comment), and with its import lines cut to
 * everything but the four cuts' input types (`CreateSalesOrderInput`, `UpdateSalesOrderInput`, `CreateSalesOrderLineInput`,
 * `UpdateSalesOrderLineInput`) (D-13; S-4a
 * F-6: the header Save lives beside the Ship action in the family's one problems importer, and the Ship action still names
 * only its two operations). The S-4a wiring interface and helpers outside the function are scanned like the Ship action's.
 */
// Invoices F-2d: `VoidInvoiceInput` (the `invoiceVoid` cut's body type) joins the type names an import line may spell.
// Credit family F-3b: `CreateSalesReturnInput` (the `salesReturnCreate` cut's body type) joins them.
// Credit family F-3d: `IssueCreditNoteInput` (the `creditNoteIssue` cut's body type) joins them.
// Credit family F-3e: `PayInvoiceInput` (the re-pinned `invoicePay` cut's body type) joins them.
// BK-66: `ConfirmSalesOrderInput` (the re-pinned `salesOrderConfirm` cut's body type) joins them.
// Return decisions: `CreateAdjustmentDecisionInput` (the `adjustmentDecisionSend` cut's body type) joins them.
// Credit without a return: `IssueAdjustmentCreditNoteInput` (the `adjustmentCreditIssue` cut's body type) joins them.
function outsideCreate(source: string): string {
  const cuts = ORDER_ACTION_CUTS.map((name) => functionOf(source, name)).sort((a, b) => b.getFullStart() - a.getFullStart());
  let rest = source;
  for (const fn of cuts) rest = rest.slice(0, fn.getFullStart()) + rest.slice(fn.getEnd());
  return rest.replace(/^import [^\n]*$/gm, (line) => line.replace(/\btype (?:CreateSalesOrderInput|UpdateSalesOrderInput|CreateSalesOrderLineInput|UpdateSalesOrderLineInput|CancelSalesOrderInput|ConfirmSalesOrderInput|VoidInvoiceInput|CreateSalesReturnInput|IssueCreditNoteInput|PayInvoiceInput|CreateAdjustmentDecisionInput|IssueAdjustmentCreditNoteInput)\b/g, ''));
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
  return resolvedModule(spec, fromDir) === ORDERS_MODULE;
}
/** The src/ path `spec` names when imported from `fromDir` (relative to src/), without extension or /index; null for a package. The one home of the path logic (S-4b0 review L-6). */
function resolvedModule(spec: string, fromDir: string): string | null {
  const p = spec.startsWith('@/') ? path.join(SRC, spec.slice(2)) : spec.startsWith('.') ? path.resolve(SRC, fromDir, spec) : null;
  return p === null ? null : p.replace(/\.(?:[cm]?[jt]sx?)$/, '').replace(/[\\/]index$/, '');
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
    // Sales S-4a (F-6): the header Save names only its own write and input; nothing outside the two order actions names it.
    expect(foreignOperations(functionText(read('lib/sales/wired.ts'), 'salesOrderSave')).sort()).toEqual(['UpdateSalesOrder', 'UpdateSalesOrderInput']);
    // S-5a carry (L-6): nothing outside the cuts names any cut, not only the create and the header Save (before S-5a only
    // those two were barred by name; Cancel order and the four line cuts were not).
    expect(cutsNamedOutside(read('lib/sales/wired.ts'))).toEqual([]);
    // S-4a: the order reads the Save imports are used only inside the two order actions, never by the Ship action or a helper it can call.
    const wired = read('lib/sales/wired.ts');
    const orderReads = ordersValueImports(wired);
    expect(orderReads).toEqual(expect.arrayContaining(['loadSalesOrder', 'loadSalesOrderLines']));
    expect(orderReadsOutside(wired)).toEqual([]);
    // Invoices F-2b: Issue invoice's re-read is named only inside its cut (the import line aside), so the Ship action and the
    // helpers it can call cannot reach ListInvoices through it.
    expect(outsideCreate(withoutImports(wired))).not.toMatch(/\bloadShipmentInvoices\b/);
    // Invoices F-2c: the payment transitions' re-read is named only inside their two cuts.
    expect(outsideCreate(withoutImports(wired))).not.toMatch(/\bloadInvoice\b/);
    expect(outsideCreate(withoutImports(`${wired}\nconst y = () => loadInvoice(read, 'x');`))).toMatch(/\bloadInvoice\b/);
    expect(outsideCreate(withoutImports(`${wired}\nconst z = () => loadShipmentInvoices(read, 'x', { q: '', cursor: null });`))).toMatch(/\bloadShipmentInvoices\b/);
    // S-4a SEC C-1 (c): the create and the header Save are reachable only from their own pages, never from another Ship file.
    for (const file of SHIP_FILES.filter((f) => f !== 'lib/sales/wired.ts')) expect(siblingShipDefects(file, read(file)), file).toEqual([]);
    // The cut list, with each cut's operation and input pins, is pinned in T-27f below (S-4b0 rewrote the tripwire that sat here).
    // Not vacuous: the action names both operations it uses.
    expect(read('lib/sales/wired.ts')).toMatch(/caller\.call\('CreateFulfilment'/);
    expect(read('lib/sales/wired.ts')).toMatch(/loadPickList\(readOf\(caller\)/);
  });

  // Invoices F-2c raised this test's bound when every plant re-parsed wired.ts once per cut. Each text is now parsed once (FE-R41);
  // the bound stays, because every plant is still a new text of the whole file.
  it('F-1 planted controls: a GetSalesOrder or a browser GetItem in the action is caught', () => {
    const wired = read('lib/sales/wired.ts');
    expect(foreignOperations(outsideCreate(`${wired}\nconst x = () => read('GetSalesOrder', {});`))).toEqual(['GetSalesOrder']);
    expect(foreignOperations(outsideCreate(`${wired}\nconst y = () => caller.call('GetItem', { id: '1' });`))).toEqual(['GetItem']);
    // S-3 (D-13, commit RED M-1): a top-level helper the Ship action could call is caught, and so is a reference to the create.
    const helper = `${wired}\nconst again = (c: ApiCaller) => c.call('CreateSalesOrder', {}, {}, {});`;
    expect(foreignOperations(outsideCreate(helper))).toEqual(['CreateSalesOrder']);
    const byName = plantInto(wired, 'fulfilmentCreate', 'void salesOrderCreate(caller);');
    expect(cutsNamedOutside(byName)).toEqual(['salesOrderCreate']);
    // S-4a: a reference to the header Save from the Ship action is caught, and so is its write in a Ship file.
    expect(cutsNamedOutside(plantInto(wired, 'fulfilmentCreate', 'void salesOrderSave;'))).toEqual(['salesOrderSave']);
    // S-5a carry (L-6): Cancel order named from the Ship action, Confirm order and a line cut from a top-level helper, are each caught.
    expect(cutsNamedOutside(plantInto(wired, 'fulfilmentCreate', 'void salesOrderCancel;'))).toEqual(['salesOrderCancel']);
    expect(cutsNamedOutside(`${wired}\nconst again = (w: never) => [salesOrderConfirm(w), salesOrderLineDelete(w)];`)).toEqual(['salesOrderLineDelete', 'salesOrderConfirm']);
    expect(foreignOperations(outsideCreate(`${wired}\nconst z = (c: ApiCaller) => c.call('UpdateSalesOrder', { id: '1' }, {});`))).toEqual(['UpdateSalesOrder']);
    // S-4a (deviations RED D-A-1): an order read by loader name, from the Ship action or a helper, is caught.
    const readsOrder = plantInto(wired, 'fulfilmentCreate', "void loadSalesOrder(readOf(caller), '1');");
    expect(orderReadsOutside(readsOrder)).toEqual(['loadSalesOrder']);
    const helperReads = `${wired}\nconst lines = (c: ApiCaller) => loadSalesOrderLines(readOf(c), '1');`;
    expect(orderReadsOutside(helperReads)).toEqual(['loadSalesOrderLines']);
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
  }, 30_000);

  it('F-1 (c), (e): no server action and no server re-render in a Ship file', () => {
    for (const file of SHIP_FILES) {
      const source = read(file);
      expect(source, file).not.toMatch(/['"]use server['"]/);
      expect(source, file).not.toMatch(/\brouter\s*\.\s*refresh\b|\buseRouter\b/);
    }
  });
});

/*
 * Sales S-4b0 (s4b-fe-lead-confirms.md Revision 1 — FINAL F-1; FE-R19's closing work, IN PART). Added beside F-1 (a)/(b) and
 * C-1 above; nothing there is removed. Two pins:
 * - `readerNamesOutside`: every value name wired.ts imports from a reader module (lib/sales/load, lib/sales/orders,
 *   lib/bff/reads) is used only inside the order action cuts, except the Ship action's own two (`loadPickList`, `readOf`).
 *   It sees a reader imported for an order action and then called by the Ship action, which no import list moves for.
 * - `SHIP_IMPORTS`: each Ship file's exact module edges, from the AST, in four forms (import declarations with type-only
 *   ones included, `export … from`, `import(…)`, `require(…)` and `import x = require(…)`). Any new edge from a Ship file,
 *   to a reader or not, goes red and is reviewed. A sales slice that adds an order action moves wired.ts's list on purpose.
 * Still not seen here (FE-R19's residue): transitive edges through a non-reader module, constructed operation ids, and a helper
 * outside the cuts that runs a reader handed to it as a value (`deletedFor`; the name scan sees only the name inside the cut);
 * the behaviour tests see those.
 */
const READER_MODULES = ['lib/sales/load', 'lib/sales/orders', 'lib/bff/reads'].map((m) => path.join(SRC, m));
/**
 * The readers the Ship action itself uses (`loadPickList(readOf(caller), …)`, wired.ts), each by its module AND the name it is
 * imported under there (S-4b0 review L-3): another reader imported under one of these local names (`loadPickQueue as
 * loadPickList`) is not exempt.
 */
const SHIP_READERS = [
  { module: 'lib/sales/load', name: 'loadPickList' },
  { module: 'lib/bff/reads', name: 'readOf' },
] as const;
const isShipReader = (b: { module: string; imported: string }) => SHIP_READERS.some((r) => path.join(SRC, r.module) === b.module && r.name === b.imported);
/** The value bindings `file` imports from a reader module: local name, the name it has in its module (`*`/`default` for a namespace or default import), the module; type-only excluded. */
function readerBindings(source: string, file = 'lib/sales/wired.ts'): { local: string; imported: string; module: string }[] {
  return parse(file, source).statements.flatMap((s) => {
    if (!ts.isImportDeclaration(s) || !ts.isStringLiteral(s.moduleSpecifier)) return [];
    const target = resolvedModule(s.moduleSpecifier.text, path.dirname(file));
    if (target === null || !READER_MODULES.includes(target)) return [];
    const c = s.importClause;
    if (c === undefined || c.isTypeOnly) return [];
    const nb = c.namedBindings;
    const named = nb !== undefined && ts.isNamedImports(nb) ? nb.elements.filter((e) => !e.isTypeOnly).map((e) => ({ local: e.name.text, imported: (e.propertyName ?? e.name).text, module: target })) : [];
    return [...(c.name ? [{ local: c.name.text, imported: 'default', module: target }] : []), ...(nb !== undefined && ts.isNamespaceImport(nb) ? [{ local: nb.name.text, imported: '*', module: target }] : []), ...named];
  });
}
/** The local value names `file` imports from a reader module: named (aliases included), default and namespace; type-only excluded. */
const readerValueImports = (source: string, file = 'lib/sales/wired.ts'): string[] => readerBindings(source, file).map((b) => b.local);
/** The reader value names wired.ts uses outside the order action cuts, beyond the Ship action's own two (T-27a). */
function readerNamesOutside(source: string): string[] {
  const rest = outsideCreate(withoutImports(source));
  return [...new Set(readerBindings(source).filter((b) => !isShipReader(b)).map((b) => b.local))].filter((name) => new RegExp(`\\b${name}\\b`).test(rest));
}

type ModuleEdges = { imports: string[]; exports: string[]; dynamicImports: string[]; requires: string[] };
/** Code-unit order with any `type ` mark ignored (S-4b0 review L-4: not the host's locale). */
const bindingOrder = (a: string, b: string) => {
  const x = a.replace(/^type /, '');
  const y = b.replace(/^type /, '');
  return x < y ? -1 : x > y ? 1 : 0;
};
/** Every module edge of a source, each form sorted: written as TypeScript would spell it, aliases and type-only marks kept. */
function moduleEdges(file: string, source: string): ModuleEdges {
  const out: ModuleEdges = { imports: [], exports: [], dynamicImports: [], requires: [] };
  const specOf = (e: ts.Expression) => (ts.isStringLiteralLike(e) ? `'${e.text}'` : e.getText());
  const named = (els: readonly (ts.ImportSpecifier | ts.ExportSpecifier)[]) =>
    `{ ${els.map((e) => `${e.isTypeOnly ? 'type ' : ''}${e.propertyName ? `${e.propertyName.text} as ` : ''}${e.name.text}`).sort(bindingOrder).join(', ')} }`;
  const tree = parse(file, source);
  for (const s of tree.statements) {
    if (ts.isImportDeclaration(s)) {
      const c = s.importClause;
      const spec = specOf(s.moduleSpecifier);
      if (c === undefined) {
        out.imports.push(`import ${spec}`);
        continue;
      }
      const nb = c.namedBindings;
      const parts = [...(c.name ? [c.name.text] : []), ...(nb !== undefined && ts.isNamespaceImport(nb) ? [`* as ${nb.name.text}`] : []), ...(nb !== undefined && ts.isNamedImports(nb) ? [named(nb.elements)] : [])];
      out.imports.push(`import ${c.isTypeOnly ? 'type ' : ''}${parts.join(', ')} from ${spec}`);
    } else if (ts.isExportDeclaration(s) && s.moduleSpecifier !== undefined) {
      const clause = s.exportClause === undefined ? '*' : ts.isNamespaceExport(s.exportClause) ? `* as ${s.exportClause.name.text}` : named(s.exportClause.elements);
      out.exports.push(`export ${s.isTypeOnly ? 'type ' : ''}${clause} from ${specOf(s.moduleSpecifier)}`);
    } else if (ts.isImportEqualsDeclaration(s) && ts.isExternalModuleReference(s.moduleReference)) {
      out.requires.push(`import ${s.name.text} = require(${specOf(s.moduleReference.expression)})`);
    }
  }
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const arg = node.arguments[0];
      const spec = arg === undefined ? '' : specOf(arg);
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword) out.dynamicImports.push(`import(${spec})`);
      else if (ts.isIdentifier(node.expression) && node.expression.text === 'require') out.requires.push(`require(${spec})`);
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  for (const list of Object.values(out)) list.sort();
  return out;
}

/** Each Ship file's exact import declarations (T-27b). The other three forms are empty in every Ship file (T-27c–e). */
const SHIP_IMPORTS: Readonly<Record<(typeof SHIP_FILES)[number], readonly string[]>> = {
  // S-4b1 (G-13) moved this list deliberately: the line actions' result types and input types, the refusal constant, the held
  // key's type, the units type and the line guard. FE-R19's residue re-checked by hand (s4b1-progress.md).
  // Sales S-4b2 moved it again deliberately (G-13): the four Delete/Restore result types and `loadDeletedSalesOrderLines`, used
  // only inside the two new cuts (passed into `deletedFor` as a loader, so no reader name sits outside a cut). FE-R19's residue
  // re-checked by hand (s4b2-progress.md).
  // Sales S-5b moved it again deliberately (G-13): Cancel order's action/result types, its body type, the status guard's rule
  // constant and `isZeroQuantity` (the after-sentence's shipped test, a string test: no reader). No new reader name; the
  // order and lines readers it calls sit inside the `salesOrderCancel` cut. FE-R19's residue re-checked by hand
  // (s5b-progress.md).
  // Sales S-5a moved it again deliberately (G-13): Confirm order's action/result types and `isConfirmTarget` (a pure status
  // test: no reader). No new reader name; the order and lines readers it calls sit inside the `salesOrderConfirm` cut.
  // FE-R19's four residue items re-checked by hand and named clear (s5a-progress.md).
  // Sales S-6a moved it again deliberately (T-A21): Restore order's action/outcome types and its rule constant. No new reader
  // name; the order, lines and deleted-lines readers it calls sit inside the `salesOrderRestore` cut (the deleted-lines reader
  // passed into `deletedFor` as a loader, the S-4b2 shape). FE-R19's four residue items re-checked by hand and named clear
  // (s6a-progress.md).
  // Sales S-6b moved it again deliberately (T-B22): Delete order's action/outcome types. No new reader name and no new rule
  // constant (it reuses `SALES_ORDER_REFUSAL`); the order, lines and deleted-lines readers it calls sit inside the
  // `salesOrderDelete` cut (the deleted-lines reader passed into `deletedFor` as a loader). FE-R19's four residue items
  // re-checked by hand and named clear (s6b-progress.md).
  // Invoices F-2b moved it again deliberately: Issue invoice's refusal constant, `isRecordId` (the well-formed 201 check), the
  // action/result types and `loadShipmentInvoices` (its one re-read, ListInvoices, cut to money-free rows), used only inside
  // the new `invoiceIssue` cut (the F-1 test pins that no code outside the cuts names the loader). FE-R19's four residue
  // items re-checked by hand and named clear (f2b-progress.md).
  // Invoices F-2c moved it again deliberately: the payment refusal constant, the `Invoice` type, the two action types and the
  // result type, `isInvoice` (the 200 body check) and `loadInvoice` (the one re-read, GetInvoice), used only inside the new
  // `invoicePay` and `invoiceReverse` cuts (the F-1 test pins that no code outside the cuts names the loader). FE-R19's four
  // residue items re-checked by hand and named clear (f2c-progress.md).
  // Invoices F-2d moved it again deliberately: Void invoice's refusal constant, its body type and the Void action/result types,
  // used only inside the new `invoiceVoid` cut (its 200 check and re-read reuse F-2c's `isInvoice` and `loadInvoice`, and its
  // wiring F-2c's `InvoiceTransitionWiring`). FE-R19's four residue items re-checked by hand and named clear (f2d-progress.md).
  // Credit family F-3b moved it again deliberately: Record return's refusal constant, its body type and, from lib/sales/returns.ts,
  // the Record return action/result types and `loadShipmentReturns` (the one re-read, after an earlier press was recorded),
  // used only inside the new `salesReturnCreate` cut. FE-R19's four residue items re-checked by hand and named clear.
  // Credit family F-3d moved it again deliberately (R17-6): Issue credit note's refusal constant, its body type and, from
  // lib/sales/returns.ts, the Issue action/result types, the notes load type and `loadReturnCreditNotes` (the one re-read, money-
  // free rows), used only inside the new `creditNoteIssue` cut and its two module-level code lists. FE-R19's four residue items
  // re-checked by hand and named clear (f3d-progress.md).
  // Credit family F-3e moved it again deliberately (R17-6): `PayInvoiceInput`, the re-pinned `invoicePay` cut's body type, used
  // only inside that cut. No new reader name (the pay-past list is read by the invoice page through lib/sales/returns.ts, never
  // here). FE-R19's four residue items re-checked by hand and named clear (f3e-progress.md).
  // Tue 22 Dec 2026, moved on purpose: a sales order's lines carry their own unit, so the units type left and the order
  // actions re-read their lines through `loadSalesOrderLines`. No new reader. FE-R19's four residue items re-checked by
  // hand and named clear.
  // BK-66 (Wed 23 Dec 2026), moved on purpose: Confirm order's body type, used only inside its cut, and the deleted lines' own
  // result type (the live lines' now carries the order's version). No new reader.
  // Return decisions, moved on purpose: the refusal constant (used by one module-level table of codes), the body type and, from
  // lib/sales/returns.ts, the action/result types and `isSalesReturn` (the 200 body check), used only inside the new
  // `adjustmentDecisionSend` cut. No new reader.
  // Credit without a return, moved on purpose: the refusal constant (used by one module-level table of codes and one list), the body
  // type and, from lib/sales/invoices.ts, the action/result types, used only inside the new `adjustmentCreditIssue` cut and by that
  // table's type. No new reader.
  // A reason that is refused, moved on purpose: the pure helper that finds its sentence, used only inside the `salesOrderCancel` cut.
  // No new reader.
  'lib/sales/wired.ts': [
    "import type { ApiCaller } from '../bff/apiCall'",
    "import type { Refused, Violation } from '../results'",
    "import { ACTION_DEADLINES_MS, startDeadline } from '../bff/deadline'",
    "import { ADJUSTMENT_CREDIT_REFUSAL, ADJUSTMENT_DECISION_REFUSAL, CREDIT_NOTE_ISSUE_REFUSAL, type CancelSalesOrderInput, type ConfirmSalesOrderInput, type CreateAdjustmentDecisionInput, type CreateFulfilmentInput, type CreateSalesOrderInput, type CreateSalesOrderLineInput, type CreateSalesReturnInput, FULFILMENT_REFUSAL, INVOICE_ISSUE_REFUSAL, INVOICE_PAYMENT_REFUSAL, INVOICE_VOID_REFUSAL, type Invoice, type IssueAdjustmentCreditNoteInput, type IssueCreditNoteInput, type PayInvoiceInput, SALES_ORDER_CREATE_REFUSAL, SALES_ORDER_LINE_REFUSAL, SALES_ORDER_REFUSAL, SALES_ORDER_RESTORE_REFUSAL, SALES_ORDER_TRANSITION_REFUSAL, SALES_RETURN_REFUSAL, type SalesOrder, type UpdateSalesOrderInput, type UpdateSalesOrderLineInput, type VoidInvoiceInput } from '../api/sales'",
    "import { PLATFORM_REFUSAL } from '../api/problems'",
    "import { fieldErrorsFrom } from '../forms/fieldErrors'",
    "import { isRecordId } from '../bff/paths'",
    "import { loadPickList } from './load'",
    "import { type AddSalesLineAction, type AddSalesLineResult, type FulfilAction, type FulfilResult, NEW_ORDER_FIELDS, type NewOrderField, type NewSalesOrderAction, type NewSalesOrderResult, ORDER_HEADER_FIELDS, type OrderHeaderField, type PickListReread, type RefusedHeaderField, type RefusedLineBox, type SalesLineDeleteAction, type SalesLineDeleteResult, type SalesLineRestoreAction, type SalesLineRestoreResult, type SalesOrderCancelAction, type SalesOrderCancelResult, type SalesOrderConfirmAction, type SalesOrderConfirmResult, type SalesOrderDeleteAction, type SalesOrderDeleteOutcome, type SalesOrderRestoreAction, type SalesOrderRestoreOutcome, type SalesOrderSaveAction, type SalesOrderSaveResult, type SaveSalesLineAction, type SaveSalesLineResult, isConfirmTarget, isZeroQuantity } from './results'",
    "import { type AdjustmentCreditAction, type AdjustmentCreditResult, type InvoiceIssueAction, type InvoiceIssueResult, type InvoicePayAction, type InvoiceReverseAction, type InvoiceTransitionResult, type InvoiceVoidAction, type InvoiceVoidResult, type ShipmentInvoicesLoad, isInvoice, loadInvoice, loadShipmentInvoices } from './invoices'",
    "import { type AdjustmentDecisionAction, type AdjustmentDecisionResult, type CreditNoteIssueAction, type CreditNoteIssueResult, type RecordReturnAction, type RecordReturnResult, type ReturnCreditNotesLoad, isSalesReturn, loadReturnCreditNotes, loadShipmentReturns } from './returns'",
    "import { type DeletedOrderLinesLoad, type OrderLinesLoad, isSalesOrder, isSalesOrderLine, loadDeletedSalesOrderLines, loadSalesOrder, loadSalesOrderLines } from './orders'",
    "import { type HeldKey, heldKey } from '../bff/heldKey'",
    "import { type ReadFailure, readOf } from '../bff/reads'",
  ],
  'components/sales/FulfilForm.tsx': [
    "import styles from './Sales.module.css'",
    "import type { FormEvent, ReactNode, RefObject } from 'react'",
    "import type { PickListLine } from '@/lib/api/sales'",
    "import { Button } from '@/components/ui/Button'",
    "import { Dialog } from '@/components/ui/Dialog'",
    "import { FULFIL } from '@/copy/sales'",
    "import { SelectField } from '@/components/ui/SelectField'",
    // Tue 22 Dec 2026, moved on purpose (Revision 24): the box the table scrolls in. It reads nothing.
    "import { TableScroll } from '@/components/ui/TableScroll'",
    "import { TextField } from '@/components/ui/TextField'",
    "import { unitSuffixSpoken } from '@/copy/units'",
  ],
  'app/(app)/sales-orders/[id]/fulfil/ShipPage.tsx': [
    // Tue 22 Dec 2026, moved on purpose: the unit comes with each line, so the units type and `unitIn` left. FE-R19's four
    // residue items re-checked by hand and named clear.
    "import listStyles from '../../../Lists.module.css'",
    "import type { PickList, PickListLine } from '@/lib/api/sales'",
    "import { Banner } from '@/components/ui/Banner'",
    "import { COULD_NOT_REACH, NOT_SHIPPED, REFUSED_WITHOUT_MESSAGE, WENT_WRONG } from '@/copy/headings'",
    "import { FULFIL, SALES_FORBIDDEN, SALES_STATUS } from '@/copy/sales'",
    "import { FulfilForm, type ShipEntry, type ShipRowErrors, shipFieldId } from '@/components/sales/FulfilForm'",
    "import { LineCells, OnHandNote, PickListHeader, ReadOnlyLines, StatusLine, binOption, nothingHere } from './PickListParts'",
    "import { LiveRegion, useLiveRegion } from '@/components/ui/LiveRegion'",
    "import { PAGE_STATES } from '@/copy/shell'",
    "import { PERMISSION_LABELS } from '@/copy/permissionLabels'",
    // Wed 23 Dec 2026, moved on purpose: after a shipment the window's close is committed before focus and the message. It
    // reads nothing.
    "import { flushSync } from 'react-dom'",
    "import { formatList } from '@/lib/format/lists'",
    "import { fulfilmentCreate } from '@/lib/sales/wired'",
    "import { gateCode } from '@/lib/bff/surface'",
    "import { type FulfilAction, type FulfilLineValues, type FulfilResult, MAXIMUM_FULFILMENT_LINES, type PickListReread, SHIP_QUANTITY, isNotShipped, isShippable, isZeroQuantity } from '@/lib/sales/results'",
    "import { type ReactNode, useLayoutEffect, useRef, useState } from 'react'",
    "import { useApiCaller } from '../../../BffProvider'",
  ],
  'app/(app)/sales-orders/[id]/fulfil/PickListParts.tsx': [
    // Tue 22 Dec 2026, moved on purpose: the unit comes with each line, so the units type left. FE-R19's four residue items
    // re-checked by hand and named clear.
    "import listStyles from '../../../Lists.module.css'",
    "import type { PickList, PickListLine } from '@/lib/api/sales'",
    "import type { Ref } from 'react'",
    "import { FULFIL, salesCustomerRef, salesStatusLabel } from '@/copy/sales'",
    // F-0 (R15-4, moved on purpose): the spoken unit comes from the shared component, so `unitSpoken` is no longer imported
    // here; `renderQuantity` stays for the bin text.
    "import { SpokenQuantity } from '@/components/ui/SpokenQuantity'",
    // Tue 22 Dec 2026, moved on purpose (Revision 24): the box the table scrolls in. It reads nothing.
    "import { TableScroll } from '@/components/ui/TableScroll'",
    "import { isZeroQuantity, pickListState } from '@/lib/sales/results'",
    "import { renderQuantity } from '@/lib/format/quantity'",
  ],
  'app/(app)/sales-orders/[id]/fulfil/FulfilPage.tsx': [
    // Tue 22 Dec 2026, moved on purpose: the unit comes with each line, so the units type left. FE-R19's four residue items
    // re-checked by hand and named clear.
    "import Link from 'next/link'",
    "import listStyles from '../../../Lists.module.css'",
    "import type { PickList } from '@/lib/api/sales'",
    "import { FULFIL } from '@/copy/sales'",
    "import { OnHandNote, PickListHeader, ReadOnlyLines, StatusLine } from './PickListParts'",
    "import { PERMISSION_LABELS } from '@/copy/permissionLabels'",
    "import { ShipPage } from './ShipPage'",
    "import { gateCode } from '@/lib/bff/surface'",
    "import { isRecordId } from '@/lib/bff/paths'",
    "import { isShippable } from '@/lib/sales/results'",
    "import { type ArrivalTarget, peekArrivalTarget, takeArrivalTarget } from '../../../arrivalTarget'",
    "import { type ReactNode, useEffect, useRef, useState } from 'react'",
  ],
};
/** A source with `text` added as its last line (a plant for the import pins). */
const plantedLast = (source: string, text: string) => `${source}\n${text}\n`;
const FULFIL_FORM = 'components/sales/FulfilForm.tsx';

describe('S-4b0 — FE-R19 in part: the Ship files reach readers only by the names and edges pinned here', () => {
  it('T-27a: wired.ts uses no reader name outside the order actions but the Ship action’s own two', () => {
    const wired = read('lib/sales/wired.ts');
    expect(SHIP_READERS).toEqual([
      { module: 'lib/sales/load', name: 'loadPickList' },
      { module: 'lib/bff/reads', name: 'readOf' },
    ]);
    // Not vacuous: the reader names wired.ts imports today, from all three modules.
    expect(readerValueImports(wired)).toEqual(expect.arrayContaining(['loadPickList', 'readOf', 'loadSalesOrder', 'loadSalesOrderLines']));
    expect(readerNamesOutside(wired)).toEqual([]);
    // M-15: a reader imported and called by the Ship action is named.
    const imported = `import { loadPickQueue } from './load';\n${wired}`;
    expect(readerNamesOutside(plantInto(imported, 'fulfilmentCreate', 'void loadPickQueue;'))).toEqual(['loadPickQueue']);
    // Control (not over-broad): the same name used only inside an order action is not.
    expect(readerNamesOutside(plantInto(imported, 'salesOrderSave', 'void loadPickQueue;'))).toEqual([]);
    // S-4b0 review L-3: another reader imported under the Ship action's own local name is not exempt.
    const aliased = wired.replace("import { loadPickList } from './load';", "import { loadPickQueue as loadPickList } from './load';");
    expect(aliased).not.toBe(wired);
    expect(readerNamesOutside(aliased)).toEqual(['loadPickList']);
  });

  it('T-27b: each Ship file’s import declarations are exactly the pinned list, type-only imports included', () => {
    for (const file of SHIP_FILES) expect(moduleEdges(file, read(file)).imports, file).toEqual(SHIP_IMPORTS[file]);
    // M-16: a non-sales value import into a sibling Ship file is named.
    const planted = moduleEdges(FULFIL_FORM, plantedLast(read(FULFIL_FORM), "import { formatList } from '@/lib/format/lists';")).imports;
    expect(planted.filter((e) => !SHIP_IMPORTS[FULFIL_FORM].includes(e))).toEqual(["import { formatList } from '@/lib/format/lists'"]);
    // The pin's own reading: a namespace, a default, an alias and a type-only element are each written out.
    expect(moduleEdges('x.ts', "import D, * as N from './a';\nimport { b as c, type T } from './b';\nimport './c';").imports).toEqual(["import './c'", "import D, * as N from './a'", "import { type T, b as c } from './b'"]);
  });

  it('T-27c: no Ship file re-exports from any module', () => {
    for (const file of SHIP_FILES) expect(moduleEdges(file, read(file)).exports, file).toEqual([]);
    // M-16b: a re-export in a sibling Ship file, which only this pin sees there.
    const plant = plantedLast(read(FULFIL_FORM), "export { x } from '@/lib/sales/orders';");
    expect(moduleEdges(FULFIL_FORM, plant).exports).toEqual(["export { x } from '@/lib/sales/orders'"]);
    expect(siblingShipDefects(FULFIL_FORM, plant)).toEqual([]);
    expect(moduleEdges('x.ts', "export * from './a';\nexport * as n from './b';\nexport type { T } from './c';").exports).toEqual(["export * as n from './b'", "export * from './a'", "export type { T } from './c'"]);
  });

  it('T-27d: no Ship file imports a module at run time (`import(…)`)', () => {
    for (const file of SHIP_FILES) expect(moduleEdges(file, read(file)).dynamicImports, file).toEqual([]);
    // M-16c: a dynamic import in a sibling Ship file.
    const plant = plantedLast(read(FULFIL_FORM), "const late = async () => { await import('@/lib/sales/orders'); };");
    expect(moduleEdges(FULFIL_FORM, plant).dynamicImports).toEqual(["import('@/lib/sales/orders')"]);
    expect(siblingShipDefects(FULFIL_FORM, plant)).toEqual([]);
  });

  it('T-27e: no Ship file calls `require(…)` or writes `import x = require(…)`', () => {
    for (const file of SHIP_FILES) expect(moduleEdges(file, read(file)).requires, file).toEqual([]);
    // M-16d: a require in a sibling Ship file, in both spellings.
    const plant = plantedLast(read(FULFIL_FORM), "const o = require('@/lib/sales/orders');\nimport p = require('@/lib/sales/load');");
    expect(moduleEdges(FULFIL_FORM, plant).requires).toEqual(["import p = require('@/lib/sales/load')", "require('@/lib/sales/orders')"]);
  });

  it('T-27f: every order action cut is pinned to exactly its own operation and input names', () => {
    const wired = read('lib/sales/wired.ts');
    const message = 'an order action cut out of wired.ts\'s scan has no pin in CUT_PINS, or names more than its pin: add the pin with the cut, and move SHIP_IMPORTS deliberately';
    expect(cutPinDefects(ORDER_ACTION_CUTS, CUT_PINS, wired), message).toEqual([]);
    // S-4b1 moved this list (G-12): Add line and Save line joined, each with its pin.
    // S-5b moved it again (G-12): Cancel order joined, with its pin.
    // S-5a moved it again (G-12): Confirm order joined, with its pin.
    // S-6a moved it again (T-A21): Restore order joined, with its pin.
    // S-6b moved it again (T-B22): Delete order joined, with its pin.
    // Invoices F-2b moved it again: Issue invoice (`invoiceIssue`, on the shipment page) joined, with its pin.
    // Invoices F-2c moved it again: Record payment (`invoicePay`) and Reverse payment (`invoiceReverse`), on the invoice page, with their pins.
    // Invoices F-2d moved it again: Void invoice (`invoiceVoid`, on the invoice page) joined, with its pin.
    // Credit family F-3b moved it again: Record return (`salesReturnCreate`, on the record page) joined, with its pin.
    // Credit family F-3d moved it again (R17-6, 15 → 16): Issue credit note (`creditNoteIssue`, on the return page) joined, with its pin.
    // Return decisions moved it again (16 → 17): `adjustmentDecisionSend`, on the return page, joined, with its pin.
    // Credit without a return moved it again (17 → 18): `adjustmentCreditIssue`, on the credit page, joined, with its pin.
    expect([...ORDER_ACTION_CUTS], message).toEqual(['salesOrderCreate', 'salesOrderSave', 'salesOrderLineCreate', 'salesOrderLineSave', 'salesOrderLineDelete', 'salesOrderLineRestore', 'salesOrderCancel', 'salesOrderConfirm', 'salesOrderRestore', 'salesOrderDelete', 'invoiceIssue', 'invoicePay', 'invoiceReverse', 'invoiceVoid', 'salesReturnCreate', 'creditNoteIssue', 'adjustmentDecisionSend', 'adjustmentCreditIssue']);
    // S-6a T-A21 / S-6b T-B22 (R1-3, RED L-2): the Restore and Delete cuts speak only in their family's outcome types, never the
    // shared result types.
    for (const cut of ['salesOrderRestore', 'salesOrderDelete']) {
      expect(functionText(wired, cut), cut).not.toMatch(/\b(?:RestoreResult|DeleteResult)\b/);
      for (const t of ['RestoreResult<never>', 'DeleteResult']) {
        expect(functionText(plantInto(wired, cut, `const planted: ${t} | null = null; void planted;`), cut), `${cut}: ${t}`).toMatch(/\b(?:RestoreResult|DeleteResult)\b/);
      }
    }
    // M-17: a further cut without its pin is named, and so is a cut naming another operation.
    const further = `${wired}\nexport function salesOrderLineArchive(caller: ApiCaller) { return caller.call('DeleteSalesOrderLine', {}, {}, {}); }`;
    expect(cutPinDefects([...ORDER_ACTION_CUTS, 'salesOrderLineArchive'], CUT_PINS, further)).toEqual(['salesOrderLineArchive: no pin']);
    expect(cutPinDefects(ORDER_ACTION_CUTS, CUT_PINS, plantInto(wired, 'salesOrderSave', "void read('GetSalesOrder', {});"))).toEqual(['salesOrderSave: names GetSalesOrder, UpdateSalesOrder, UpdateSalesOrderInput; pinned UpdateSalesOrder, UpdateSalesOrderInput']);
    expect(cutPinDefects(['salesOrderCreate', 'salesOrderLineCreate', 'salesOrderLineSave', 'salesOrderLineDelete', 'salesOrderLineRestore', 'salesOrderCancel', 'salesOrderConfirm', 'salesOrderRestore', 'salesOrderDelete', 'invoiceIssue', 'invoicePay', 'invoiceReverse', 'invoiceVoid', 'salesReturnCreate', 'creditNoteIssue', 'adjustmentDecisionSend', 'adjustmentCreditIssue'], CUT_PINS, wired)).toEqual(['salesOrderSave: pinned but not cut']);
  });
});

/** T-27f: each cut has a pin, each pin a cut, and each cut spells exactly its pin's operation-id-shaped words. */
function cutPinDefects(cuts: readonly string[], pins: Readonly<Record<string, readonly string[]>>, source: string): string[] {
  const out: string[] = [];
  for (const cut of cuts) {
    const pin = pins[cut];
    if (pin === undefined) {
      out.push(`${cut}: no pin`);
      continue;
    }
    const names = foreignOperations(functionText(source, cut)).sort();
    if (names.join() !== [...pin].sort().join()) out.push(`${cut}: names ${names.join(', ')}; pinned ${[...pin].sort().join(', ')}`);
  }
  for (const cut of Object.keys(pins)) if (!cuts.includes(cut)) out.push(`${cut}: pinned but not cut`);
  return out;
}

/** Every .ts/.tsx file under src/, outside src/generated/, as a path relative to src/ with forward slashes. */
const sourceFiles = (): string[] => [...SOURCES.keys()].filter((f) => /\.tsx?$/.test(f) && !f.startsWith('generated/'));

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
  if (!mayHold(source, 'fulfilment.create')) return [];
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

  it('planted control: the code spelled with an escape is caught too, so a file is skipped only when it can’t hold it (FE-R41)', () => {
    const escaped = "export const ok = (codes: string[]) => codes.includes('fulfilment\\u002ecreate');";
    expect(escaped).not.toContain('fulfilment.create');
    expect(handTypedHolders(['lib/x.ts'], () => escaped)).toEqual(['lib/x.ts']);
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
