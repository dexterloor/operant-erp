import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { render } from '@testing-library/react';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { TableScroll } from '@/components/ui/TableScroll';

// Numbers in a table stand at the right of their column, under a heading at the right: quantities, money and counts. Not numbers
// that name something (a line, an order, a postcode, a phone) and not dates. The mark is `data-number` on `<th>` and `<td>`, and
// `number: true` on a column of the shared list; components/ui/TableScroll.module.css moves what is marked. Two checks hold it:
//  - here: every cell that shows a number has the mark, and no other cell has;
//  - components/ui/TableScroll.tsx, outside production: a heading and the cells under it agree, in every table a test draws.

const ROOT = path.resolve(__dirname, '..');
interface File { file: string; source: string }
const walk = (dir: string): File[] =>
  readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    const p = `${dir}/${e.name}`;
    return e.isDirectory() ? walk(p) : p.endsWith('.tsx') ? [{ file: p, source: readFileSync(path.join(ROOT, p), 'utf8') }] : [];
  });

/** What writes a number, by name; and a served field that holds one. */
const WRITERS = new Set(['renderMoney', 'renderQuantity', 'renderSignedQuantity', 'SpokenQuantity', 'String']);
const FIELD = /(?:^|_)(?:quantity|qty|amount|count|days|cost|price)(?:_|$)|(?:Quantity|Qty|Amount|Count|Days|Cost|Price)$/;

/** Cells with a figure in them that stay at the left, each with its reason. */
const LEFT: Readonly<Record<string, string>> = {
  'src/app/(app)/sales-orders/[id]/fulfil/PickListParts.tsx: <PickFrom line={l} unit={l.unit_of_measure_code} closed={closed} />': 'A list of places, each with what it holds: read as text.',
  'src/app/(app)/sales-returns/[id]/ReturnPage.tsx: <DecisionWords row={row} timeZone={timeZone} />': 'A sentence.',
  'src/components/sales/FulfilForm.tsx: {restOf(l)}': 'The same column: the places, or why there is none.',
};

/** The shared list's one cell: its column says whether it is a number. */
const LIST_CELL = '<td key={c.header} data-number={c.number}>{c.cell(item)}</td>';

/** Every cell that breaks the rule: `file: what the cell holds`. */
function misses(files: readonly File[]): string[] {
  const out: string[] = [];
  for (const { file, source } of files) {
    const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const named = new Map<string, ts.Node>();
    const collect = (n: ts.Node) => {
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer !== undefined && ts.isArrowFunction(n.initializer)) named.set(n.name.text, n.initializer.body);
      if (ts.isFunctionDeclaration(n) && n.name !== undefined && n.body !== undefined) named.set(n.name.text, n.body);
      ts.forEachChild(n, collect);
    };
    collect(tree);
    /** Shows a number: by a writer, a field, a field to type one in, or a function of this file that does. */
    const shows = (n: ts.Node, seen: ReadonlySet<string> = new Set()): boolean => {
      if (ts.isJsxAttribute(n)) {
        const name = n.name.getText(tree);
        if (name === 'inputMode') return true;
        // Handlers, keys, ids and names aren't what the cell shows.
        return name === 'served' || name === 'value' ? ts.forEachChild(n, (c) => shows(c, seen) || undefined) === true : false;
      }
      if (ts.isIdentifier(n) && !ts.isPropertyAccessExpression(n.parent)) {
        if (WRITERS.has(n.text)) return true;
        const body = named.get(n.text);
        if (body !== undefined && !seen.has(n.text) && shows(body, new Set([...seen, n.text]))) return true;
      }
      // What decides isn't what is shown.
      if (ts.isConditionalExpression(n)) return shows(n.whenTrue, seen) || shows(n.whenFalse, seen);
      if (ts.isIfStatement(n)) return shows(n.thenStatement, seen) || (n.elseStatement !== undefined && shows(n.elseStatement, seen));
      if (ts.isPropertyAccessExpression(n) && FIELD.test(n.name.text) && !/^[A-Z_]+$/.test(n.expression.getText(tree))) return !ts.isCallExpression(n.parent) || n.parent.expression !== n;
      return ts.forEachChild(n, (c) => shows(c, seen) || undefined) === true;
    };
    const judge = (parts: readonly ts.Node[], marked: boolean) => {
      const label = `${file}: ${parts.map((p) => p.getText(tree)).join('').replace(/\s+/g, ' ').trim()}`;
      if (Object.hasOwn(LEFT, label) ? marked : parts.some((p) => shows(p)) !== marked) out.push(label);
    };
    const visit = (n: ts.Node) => {
      if (ts.isJsxElement(n) && n.openingElement.tagName.getText(tree) === 'td' && n.getText(tree) !== LIST_CELL) {
        const has = (name: string) => n.openingElement.attributes.properties.some((a) => ts.isJsxAttribute(a) && a.name.getText(tree) === name);
        // One cell across the row is a form or a message, not a column.
        if (!has('colSpan')) judge(n.children, has('data-number'));
      }
      if (ts.isObjectLiteralExpression(n)) {
        const of = (name: string) => n.properties.find((p): p is ts.PropertyAssignment => ts.isPropertyAssignment(p) && p.name.getText(tree) === name);
        const cell = of('cell');
        if (of('header') !== undefined && cell !== undefined) judge([cell.initializer], of('number') !== undefined);
      }
      ts.forEachChild(n, visit);
    };
    visit(tree);
  }
  return out;
}

describe('numbers stand at the right of their column', () => {
  it('every cell that shows a number is marked, and no other', () => {
    const files = walk('src');
    expect(files.length).toBeGreaterThan(100);
    expect(misses(files)).toEqual([]);
    // A stale exception would hide the next cell with the same words.
    for (const label of Object.keys(LEFT)) {
      const [file, cell] = label.split(': ') as [string, string];
      expect(files.find((f) => f.file === file)?.source.replace(/\s+/g, ' ')).toContain(cell);
    }
  });

  it('planted: a new number without the mark, and a mark on what only names something, are found', () => {
    const at = (source: string) => misses([{ file: 'x.tsx', source }]).length;
    for (const cell of ['{renderMoney(r.total, r.currency)}', '{renderQuantity(r.held)}', '<SpokenQuantity served={r.held} unit={r.unit} />', '{r.line_count}', '{COPY.days(r.lead_time_days)}', '{String(r.lines.length)}', '<TextField label="Quantity" inputMode="decimal" />', '{r.none ? none : r.unitPrice}']) {
      expect(at(`const a = <tr><td>${cell}</td></tr>;`), cell).toBe(1);
      expect(at(`const a = <tr><td data-number>${cell}</td></tr>;`), cell).toBe(0);
    }
    for (const cell of ['{r.line_number}', '{r.order_number}', '{r.postal_code}', '{r.phone}', '<DateTime value={r.issued_at} />', '<Button onClick={() => save(r.quantity)}>{SAVE}</Button>']) {
      expect(at(`const a = <tr><td>${cell}</td></tr>;`), cell).toBe(0);
      expect(at(`const a = <tr><td data-number>${cell}</td></tr>;`), cell).toBe(1);
    }
    // Behind a function of the same file, and in a column of the shared list.
    expect(at('const held = (r) => renderQuantity(r.x); const cell = (r) => held(r); const a = <tr><td>{cell(r)}</td></tr>;')).toBe(1);
    expect(at("const c = { header: 'Total', cell: (o) => renderMoney(o.total, o.currency) };")).toBe(1);
    expect(at("const c = { header: 'Total', number: true, cell: (o) => renderMoney(o.total, o.currency) };")).toBe(0);
    expect(at("const c = { header: 'Order', number: true, cell: (o) => o.order_number };")).toBe(1);
  });
});

describe('TableScroll: a heading stands where its column does', () => {
  const table = (head: boolean, cell: boolean) => (
    <TableScroll label="x">
      <table>
        <thead>
          <tr>
            <th scope="col">Item</th>
            <th scope="col" data-number={head || undefined}>
              On hand
            </th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>A</td>
            <td data-number={cell || undefined}>4</td>
          </tr>
          <tr>
            <td colSpan={2}>A message</td>
          </tr>
        </tbody>
      </table>
    </TableScroll>
  );

  it.each([
    [true, false],
    [false, true],
  ])('heading marked %s, cell marked %s: it says so', (head, cell) => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(table(head, cell))).toThrow('"On hand"');
    quiet.mockRestore();
  });

  it('both or neither: nothing is said', () => {
    render(table(true, true));
    render(table(false, false));
  });
});
