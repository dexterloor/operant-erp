import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PURCHASE_ORDER_REFUSAL } from '@/lib/api/purchasing';
import type { ApiCaller, ApiResult } from '@/lib/bff/apiCall';
import { MAX_CREATE_LINES, type CreateOrderValues } from '@/lib/purchasing/results';
import { orderCreate } from '@/lib/purchasing/wired';

// `orderCreate` with lines (an order started from the reorder suggestions): the body it sends, and where each refusal of a line goes.
// One refusal names its line only in the sentence, so that sentence is read here from the backend source, filled in as the server
// fills it. If it were re-worded, the page would quietly stop naming the item.

const ROOT = path.resolve(__dirname, '../../..');
const WRITER = readFileSync(path.join(ROOT, 'backend/src/Modules/Purchasing/Application/PurchaseOrderWriter.php'), 'utf8');

/** The server's sentence about line `n` (counted from one). */
function notListed(n: number): string {
  const format = /const SUPPLIER_DOES_NOT_LIST_THE_ITEM\s*=\s*'((?:[^'\\]|\\.)*)';/.exec(WRITER)?.[1];
  // The one place that fills it with a line's number, from the line's index.
  if (format === undefined || WRITER.split("'the item on line '.($index + 1)").length !== 2) throw new Error('The backend no longer words this refusal as the client reads it.');
  return format.replace(/\\(['\\])/g, '$1').replace('%s', `the item on line ${n}`);
}

const A = 'aaaaaaaa-0000-4000-8000-000000000001';
const B = 'aaaaaaaa-0000-4000-8000-000000000002';
const LINES = [
  { inventory_item_id: B, quantity: '20.000000', unit_cost: '4.5000' },
  { inventory_item_id: A, quantity: '0.500000', unit_cost: '10.0000' },
];
const HEAD: CreateOrderValues = { supplier_id: 's', warehouse_id: 'w', currency_code: 'EUR' };

function caller(answer: ApiResult): { caller: ApiCaller; bodies: unknown[] } {
  const bodies: unknown[] = [];
  return {
    bodies,
    caller: {
      async call(_operation: string, _params: unknown, body?: unknown): Promise<ApiResult> {
        bodies.push(body);
        return answer;
      },
      operation: () => {
        throw new Error('not used');
      },
      file: () => {
        throw new Error('not used');
      },
    } as unknown as ApiCaller,
  };
}
const send = async (answer: ApiResult, values: CreateOrderValues = { ...HEAD, lines: LINES }) => {
  const c = caller(answer);
  return { result: await orderCreate(c.caller)(values), bodies: c.bodies };
};
const violations = (...list: [string, string][]): ApiResult => ({ kind: 'refused', rule: '', message: '', violations: list.map(([pointer, message]) => ({ pointer, code: 'x', message })) }) as unknown as ApiResult;
const refusal = (rule: string, message: string): ApiResult => ({ kind: 'refused', rule, message });

describe('an order created with lines', () => {
  it('the most lines the page sends is the most the server takes', () => {
    const spec = JSON.parse(readFileSync(path.join(ROOT, 'contracts/openapi.json'), 'utf8')) as { components: { schemas: Record<string, { properties: { lines: { maxItems: number } } }> } };
    expect(MAX_CREATE_LINES).toBe(spec.components.schemas['PurchaseOrder.CreatePurchaseOrderInput']!.properties.lines.maxItems);
  });

  it('sends the lines in order, three members each, every figure as given; without lines it sends none', async () => {
    const extra = LINES.map((l) => ({ ...l, sku: 'x' }));
    expect((await send({ kind: 'unreachable' }, { ...HEAD, lines: extra })).bodies).toEqual([{ ...HEAD, lines: LINES }]);
    expect((await send({ kind: 'unreachable' }, HEAD)).bodies).toEqual([HEAD]);
  });

  it('422s: a line’s sentences go to its item, counted from zero, the first one winning; a line not sent, /lines and the supplier are the form’s', async () => {
    const { result } = await send(violations(['/lines/1/quantity', 'Too many.'], ['/lines/1/unit_cost', 'Too dear.'], ['/lines/0', ''], ['/lines/0/inventory_item_id', 'Archived.'], ['/lines/2/quantity', 'Third.'], ['/lines', 'All of them.'], ['/warehouse_id', 'Gone.']));
    expect(result).toEqual({ kind: 'invalid', fieldErrors: { warehouse_id: 'Gone.' }, formErrors: ['Third.', 'All of them.'], itemErrors: new Map([[A, 'Too many.'], [B, 'Archived.']]), supplierRefused: false });
  });

  it('a sentence about the supplier is the form’s, and says so; without lines it stays beside its field', async () => {
    expect((await send(violations(['/supplier_id', 'Archived.']))).result).toEqual({ kind: 'invalid', fieldErrors: {}, formErrors: ['Archived.'], itemErrors: new Map(), supplierRefused: true });
    expect((await send(violations(['/supplier_id', 'Archived.'], ['/lines/0/quantity', 'x']), HEAD)).result).toEqual({ kind: 'invalid', fieldErrors: { supplier_id: 'Archived.' }, formErrors: ['x'] });
  });

  it.each([
    [1, B],
    [2, A],
  ])('the server’s own sentence about line %i names the item that was on it', async (n, itemId) => {
    const r = refusal(PURCHASE_ORDER_REFUSAL.notListed, notListed(n));
    expect((await send(r)).result).toEqual({ ...r, line: { number: String(n), itemId } });
  });

  it.each<[string, ApiResult]>([
    ['line 0', refusal(PURCHASE_ORDER_REFUSAL.notListed, notListed(0))],
    ['a line past the last one sent', refusal(PURCHASE_ORDER_REFUSAL.notListed, notListed(3))],
    ['two lines', refusal(PURCHASE_ORDER_REFUSAL.notListed, `${notListed(1)} ${notListed(2)}`)],
    ['no line', refusal(PURCHASE_ORDER_REFUSAL.notListed, 'Not listed.')],
    ['another rule', refusal('purchase_order.other', notListed(1))],
  ])('%s: the sentence alone', async (_name, r) => {
    expect((await send(r)).result).toEqual(r);
  });

  it('without lines the sentence alone', async () => {
    const r = refusal(PURCHASE_ORDER_REFUSAL.notListed, notListed(1));
    expect((await send(r, HEAD)).result).toEqual(r);
  });
});
