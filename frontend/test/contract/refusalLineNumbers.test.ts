import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ApiCaller, ApiResult } from '@/lib/bff/apiCall';
import { receiptCreate } from '@/lib/purchasing/wired';
import { fulfilmentCreate } from '@/lib/sales/wired';

// Four refusals name the order lines they are about only in their sentence (a 409 carries no pointer), and the client reads
// the numbers out of it: `ORDER_LINE_NAMED` in `lib/purchasing/wired.ts`, `OVER_SHIPPED_LINE` and `SHORT_LINES` in
// `lib/sales/wired.ts`. If the backend re-worded a sentence so that its opening no longer matched, nothing would fail: the
// screens would quietly fall back to the sentences that name no line. So each sentence is read here from the backend source,
// filled in as the server fills it, and given to the real receive or ship action, which must find the line numbers.

const BACKEND = path.resolve(__dirname, '../../../backend/src/Modules');
const RECEIPTS = readFileSync(path.join(BACKEND, 'Purchasing/Application/GoodsReceiptWriter.php'), 'utf8');
const SHIPMENTS = readFileSync(path.join(BACKEND, 'Sales/Application/FulfilmentWriter.php'), 'utf8');

/** The text between `from` (which must appear exactly once) and the first `to` after it. */
function between(source: string, from: string, to: string): string {
  const parts = source.split(from);
  if (parts.length !== 2) throw new Error(`Expected the backend source to hold ${JSON.stringify(from)} once, found ${parts.length - 1}.`);
  const end = parts[1]!.indexOf(to);
  if (end < 0) throw new Error(`Nothing closes ${JSON.stringify(from)} in the backend source.`);
  return parts[1]!.slice(0, end);
}

const unquoted = (literal: string) => literal.replace(/\\(['\\])/g, '$1');

/** The refusal raised for `from`: its `sprintf` format (a literal, or a `self::` constant followed to its value) and first argument. */
function refusalSentence(source: string, from: string): { format: string; firstArgument: string } {
  const m = /\\sprintf\(\s*(?:self::(\w+)|'((?:[^'\\]|\\.)*)'),\s*([^\n]*)/.exec(between(source, from, '\n        }\n'));
  if (m === null) throw new Error(`No sprintf sentence follows ${JSON.stringify(from)} in the backend source.`);
  const literal = m[2] ?? between(source, `public const ${m[1]} = '`, "';\n");
  return { format: unquoted(literal), firstArgument: m[3]! };
}

/** PHP's `sprintf` for the two placeholders these sentences use; anything else, or a wrong count, throws. */
function filled(format: string, args: readonly string[]): string {
  const left = [...args];
  const text = format.replace(/%(.)/g, (_, kind: string) => {
    const next = left.shift();
    if (!'ds'.includes(kind) || next === undefined) throw new Error(`Cannot fill in ${JSON.stringify(format)}.`);
    return next;
  });
  if (left.length > 0) throw new Error(`${JSON.stringify(format)} takes fewer values than the server passes.`);
  return text;
}

/** A caller whose write is refused with `message` and whose every other read fails, so only the sentence can name a line. */
const refusing = (write: string, rule: string, message: string): ApiCaller => ({
  async call(operationId: string): Promise<ApiResult> {
    return operationId === write ? { kind: 'refused', rule, message } : { kind: 'server-error' };
  },
  operation() {
    throw new Error('not used');
  },
  file() {
    throw new Error('not used');
  },
});

const ID = 'd1b2c3d4-0000-4000-8000-0000000000a1';
const receive = (rule: string, message: string) => receiptCreate(refusing('CreateGoodsReceipt', rule, message), ID)([{ purchase_order_line_id: ID, quantity: '1', storage_location_id: ID }]);
const ship = (rule: string, message: string) => fulfilmentCreate(refusing('CreateFulfilment', rule, message), ID)([{ sales_order_line_id: ID, quantity: '1', storage_location_id: ID }]);

describe('the order line numbers the client reads out of served refusal sentences', () => {
  it('receiving more than was ordered: the served sentence gives the receive page its line number', async () => {
    const { format, firstArgument } = refusalSentence(RECEIPTS, "'purchase_order_line.is_not_over_received',");
    expect(firstArgument).toContain("['line_number']");
    expect(await receive('purchase_order_line.is_not_over_received', filled(format, ['12', '6', '5']))).toMatchObject({ kind: 'over-received', lineNumber: '12' });
  });

  it('stock past the largest quantity: the served sentence gives the receive page its line number', async () => {
    const { format, firstArgument } = refusalSentence(RECEIPTS, "'stock_level.on_hand_fits' === $e->rule()");
    expect(firstArgument).toContain("['line_number']");
    expect(await receive('stock_level.on_hand_fits', filled(format, ['12']))).toEqual({ kind: 'on-hand-too-large', lineNumber: '12' });
  });

  it('shipping more than was ordered: the served sentence gives the ship page its line number', async () => {
    const { format, firstArgument } = refusalSentence(SHIPMENTS, "'sales_order_line.is_not_over_fulfilled',");
    expect(firstArgument).toContain("['line_number']");
    expect(await ship('sales_order_line.is_not_over_fulfilled', filled(format, ['12', '6', '5']))).toMatchObject({ kind: 'over-shipped', lineNumbers: ['12'] });
  });

  it('too little on hand: the served sentence gives the ship page every line number, for one line and for several', async () => {
    const from = "'stock_level.on_hand_covers_the_depletion' === $e->rule()";
    const { format } = refusalSentence(SHIPMENTS, from);
    const block = between(SHIPMENTS, from, '\n        }\n');
    // The words that change with the number of lines, and how the numbers are joined, are the server's too.
    const [noun, verb] = [...block.matchAll(/1 === \\count\(\$lineNumbers\) \? '([^']*)' : '([^']*)'/g)].map((m) => ({ one: m[1]!, several: m[2]! }));
    const joined = /implode\('([^']*)', \$lineNumbers\)/.exec(block)?.[1];
    if (noun === undefined || verb === undefined || joined === undefined) throw new Error('The short-stock sentence is no longer built the way this test reads it.');
    const rest = ['4', 'SKU-1', 'A-01', '3'];
    expect(await ship('stock_level.on_hand_covers_the_depletion', filled(format, [noun.one, '12', verb.one, ...rest]))).toMatchObject({ kind: 'short-on-hand', lineNumbers: ['12'] });
    expect(await ship('stock_level.on_hand_covers_the_depletion', filled(format, [noun.several, ['2', '15'].join(joined), verb.several, ...rest]))).toMatchObject({ kind: 'short-on-hand', lineNumbers: ['2', '15'] });
  });
});
