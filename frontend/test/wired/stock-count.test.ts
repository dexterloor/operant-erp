// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { STOCK_COUNT_REFUSAL, type CreateStockAdjustmentInput, type StockMovement } from '@/lib/api/stock';
import type { ApiCaller, ApiResult, CallOptions } from '@/lib/bff/apiCall';
import type { CountEntry, StockCountResult } from '@/lib/stock/results';
import { MATCHING_NOTE, stockCounts } from '@/lib/stock/wired';

// Stock ST-3a-1: Record count's logic, with no screen. `stockCounts(caller)` gives one action per (item, location), each
// holding its own Idempotency-Key across presses; every answer of `CreateStockAdjustment` becomes one member of the closed
// `StockCountResult`. The fake caller records exactly what is sent, so nothing here depends on the transport.

const ITEM = 'a1b2c3d4-0000-4000-8000-000000000001';
const OTHER_ITEM = 'a1b2c3d4-0000-4000-8000-000000000002';
const PLACE = '91b2c3d4-0000-4000-8000-0000000000d1';
const OTHER_PLACE = '91b2c3d4-0000-4000-8000-0000000000d2';
const MOVEMENT: StockMovement = {
  id: '61b2c3d4-0000-4000-8000-0000000000f1',
  quantity: '3.000000',
  occurred_at: '2026-12-13T02:00:00+00:00',
  reason: 'adjustment',
  source_type: null,
  source_id: null,
  inventory_item: { id: ITEM, sku: 'WIDGET-1', name: 'Widget' },
  storage_location: { id: PLACE, code: 'A-01' },
  unit_of_measure_code: 'EA',
};
const ENTRY: CountEntry = { counted: '8', note: 'Found three behind the rack', onRecord: { figure: '5.000000', version: 4 } };

type Answer = ApiResult | 'throw';
const created = (body: unknown = MOVEMENT): ApiResult => ({ kind: 'ok', status: 201, body });
const refusal = (rule: string, message = 'The server’s sentence.'): ApiResult => ({ kind: 'refused', rule, message });
const fields = (...violations: [string, string][]): ApiResult => ({
  kind: 'refused',
  rule: violations[0]?.[1] ?? '',
  message: 'm',
  violations: violations.map(([pointer, code]) => ({ pointer, code, message: 'm' })),
});
const CONFLICT: ApiResult = { kind: 'refused', rule: '', message: '', problem: 'idempotency-key-conflict' };
const stale = (current?: unknown): ApiResult => ({ kind: 'refused', rule: '', message: '', problem: 'stale-record', ...(current === undefined ? {} : { current }) });
const NOW = { qty_on_hand: '6.000000', version: 5 };

function scripted(...answers: Answer[]) {
  const sent: { operation: string; params: unknown; body: unknown; key: string | undefined }[] = [];
  const queue = [...answers];
  const caller: ApiCaller = {
    async call(operation: string, params?: Readonly<Record<string, string>>, body?: unknown, options?: CallOptions) {
      sent.push({ operation, params, body, key: options?.idempotencyKey });
      const next = queue.shift();
      if (next === undefined) throw new Error('unscripted call');
      if (next === 'throw') throw new TypeError('Failed to fetch');
      return next;
    },
    operation() {
      throw new Error('not used');
    },
    file() {
      throw new Error('not used');
    },
  };
  return { caller, sent };
}

let minted = 0;
const counting = () => `00000000-0000-4000-8000-${String(++minted).padStart(12, '0')}`;

/** One press against one scripted answer. */
async function press(answer: Answer, entry: CountEntry = ENTRY): Promise<StockCountResult> {
  const { caller } = scripted(answer);
  return stockCounts(caller, counting)(ITEM, PLACE)(entry);
}

describe('stock ST-3a-1: what is sent', () => {
  it('exactly the five members, with the version and figure the form opened with, and no path parameter', async () => {
    const { caller, sent } = scripted(created());
    await stockCounts(caller, counting)(ITEM, PLACE)(ENTRY);
    const body: CreateStockAdjustmentInput = { inventory_item_id: ITEM, storage_location_id: PLACE, counted_quantity: '8', version: 4, note: 'Found three behind the rack' };
    expect(sent).toEqual([{ operation: 'CreateStockAdjustment', params: {}, body, key: expect.stringMatching(/^[0-9a-f-]{36}$/) }]);
  });

  it.each([
    ['every digit of a 13 + 6 digit count', '1234567890123.123456', '1234567890123.123456'],
    ['leading zeros, as typed (they are stripped for display only)', '007', '007'],
    ['a signed zero, as typed', '-0', '-0'],
    ['text that is not a number, for the server to refuse', '1,5', '1,5'],
    ['outer spaces trimmed', '  8.50 ', '8.50'],
  ])('Counted goes as a string: %s', async (_name, counted, body) => {
    const { caller, sent } = scripted(created());
    await stockCounts(caller, counting)(ITEM, PLACE)({ ...ENTRY, counted });
    expect((sent[0]!.body as CreateStockAdjustmentInput).counted_quantity).toBe(body);
  });

  it('where nothing is on record, the version goes as null, present in the body', async () => {
    const { caller, sent } = scripted(created());
    await stockCounts(caller, counting)(ITEM, PLACE)({ ...ENTRY, onRecord: { figure: '0', version: null } });
    expect(sent[0]!.body).toHaveProperty('version', null);
  });
});

describe('stock ST-3a-1: a count that matches needs no reason', () => {
  const noteSent = async (entry: Partial<CountEntry>) => {
    const { caller, sent } = scripted(created());
    await stockCounts(caller, counting)(ITEM, PLACE)({ ...ENTRY, ...entry });
    return (sent[0]!.body as CreateStockAdjustmentInput).note;
  };

  it('a blank note goes as the fixed note when Counted equals the figure on record, however either is written', async () => {
    expect(MATCHING_NOTE).toBe('Count matches the record.');
    for (const counted of ['5', '5.0', '005', ' 5 ']) expect(await noteSent({ counted, note: '' }), counted).toBe(MATCHING_NOTE);
    expect(await noteSent({ counted: '5', note: ' \n ' })).toBe(MATCHING_NOTE);
    for (const counted of ['0', '-0', '0.000']) expect(await noteSent({ counted, note: '', onRecord: { figure: '0.000000', version: 2 } }), counted).toBe(MATCHING_NOTE);
  });

  it('a blank note stays blank when the count differs or is not a number, so the server asks for the reason', async () => {
    for (const counted of ['8', '5.000001', '', 'abc', '-5']) expect(await noteSent({ counted, note: '' }), counted).toBe('');
  });

  it('a figure with no row behind it never counts as a match: the note goes as typed', async () => {
    expect(await noteSent({ counted: '5', note: '', onRecord: { figure: '5', version: null } })).toBe('');
    expect(await noteSent({ counted: '0', note: '', onRecord: { figure: '0', version: null } })).toBe(MATCHING_NOTE);
  });

  it('a written note is always sent as written, also on a matching count', async () => {
    expect(await noteSent({ counted: '5', note: ' Checked twice ' })).toBe(' Checked twice ');
  });

  it('the server still decides: a record that moved answers stale, not matches', async () => {
    expect(await press(stale(NOW), { ...ENTRY, counted: '5', note: '' })).toEqual({ kind: 'stale', now: { figure: '6.000000', version: 5 } });
  });
});

describe('stock ST-3a-1: the key is held until a recorded count or a key conflict', () => {
  const KEPT: [string, Answer][] = [
    ['no answer', { kind: 'unreachable' }],
    ['a throwing caller', 'throw'],
    ['5xx', { kind: 'server-error' }],
    ['a 201 that is not a movement', created({ id: 'x' })],
    ['a 429', { kind: 'rate-limited' }],
    ['an expired key', { kind: 'key-expired' }],
    ['a 404', { kind: 'not-found' }],
    ['a 403', { kind: 'forbidden' }],
    ['a 401', { kind: 'session-ended' }],
    ['a 422', fields(['/note', 'blank'])],
    ['a stale record', stale(NOW)],
    ['a stale record with no figure', stale()],
    ['contention', refusal('transaction.contention')],
    ...Object.entries(STOCK_COUNT_REFUSAL).map(([name, rule]): [string, Answer] => [`409 ${name}`, refusal(rule)]),
  ];

  it.each(KEPT)('%s keeps it, whatever is sent next', async (_name, answer) => {
    const { caller, sent } = scripted(answer, created());
    const record = stockCounts(caller, counting)(ITEM, PLACE);
    await record(ENTRY);
    await record({ ...ENTRY, counted: '9', note: 'Counted again' });
    expect(sent).toHaveLength(2);
    expect(sent[1]!.key).toBe(sent[0]!.key);
  });

  it.each([
    ['a recorded count', created()],
    ['a key conflict', CONFLICT],
  ] as [string, Answer][])('%s uses it up: the next press carries a new one', async (_name, answer) => {
    const { caller, sent } = scripted(answer, created());
    const record = stockCounts(caller, counting)(ITEM, PLACE);
    await record(ENTRY);
    await record(ENTRY);
    expect(sent[1]!.key).not.toBe(sent[0]!.key);
  });
});

describe('stock ST-3a-1: one held key per item and location', () => {
  it('an unanswered count of one row never lends its key or its doubt to another row', async () => {
    for (const [item, place] of [[OTHER_ITEM, PLACE], [ITEM, OTHER_PLACE]] as const) {
      const { caller, sent } = scripted({ kind: 'unreachable' }, created());
      const counts = stockCounts(caller, counting);
      await counts(ITEM, PLACE)(ENTRY);
      expect(await counts(item, place)(ENTRY)).toMatchObject({ kind: 'recorded', afterUnanswered: false });
      expect(sent[1]!.key).not.toBe(sent[0]!.key);
      expect(sent[1]!.body).toMatchObject({ inventory_item_id: item, storage_location_id: place });
    }
  });

  it('asking for the same row again, as reopening the form does, gives the same key and remembers the lost answer', async () => {
    const { caller, sent } = scripted({ kind: 'unreachable' }, created());
    const counts = stockCounts(caller, counting);
    await counts(ITEM, PLACE)(ENTRY);
    expect(await counts(ITEM, PLACE)(ENTRY)).toMatchObject({ kind: 'recorded', afterUnanswered: true });
    expect(sent[1]!.key).toBe(sent[0]!.key);
  });

  it('two views never share a key', async () => {
    const { caller, sent } = scripted({ kind: 'unreachable' }, { kind: 'unreachable' });
    await stockCounts(caller, counting)(ITEM, PLACE)(ENTRY);
    await stockCounts(caller, counting)(ITEM, PLACE)(ENTRY);
    expect(sent[1]!.key).not.toBe(sent[0]!.key);
  });
});

describe('stock ST-3a-1: a recorded count', () => {
  it('is cut down to the change the server recorded', async () => {
    expect(await press(created())).toEqual({ kind: 'recorded', change: '3.000000', afterUnanswered: false });
    expect(await press(created({ ...MOVEMENT, quantity: '-0.000001' }))).toEqual({ kind: 'recorded', change: '-0.000001', afterUnanswered: false });
  });

  it.each([
    ['null', null],
    ['no id', { ...MOVEMENT, id: undefined }],
    ['an id that is not a record id', { ...MOVEMENT, id: 'x' }],
    ['a number for a quantity', { ...MOVEMENT, quantity: 3 }],
    ['a quantity that is not a decimal', { ...MOVEMENT, quantity: '+3' }],
    ['a change of zero', { ...MOVEMENT, quantity: '0.000000' }],
    ['a change of minus zero', { ...MOVEMENT, quantity: '-0.000000' }],
  ])('a 201 with %s is no answer, never a recorded count', async (_name, body) => {
    expect(await press(created(body))).toEqual({ kind: 'server-error' });
  });
});

describe('stock ST-3a-1: an earlier press with no answer', () => {
  const UNANSWERED: [string, Answer, StockCountResult][] = [
    ['no answer', { kind: 'unreachable' }, { kind: 'unreachable' }],
    ['a throwing caller', 'throw', { kind: 'unreachable' }],
    ['5xx', { kind: 'server-error' }, { kind: 'server-error' }],
    ['a malformed 201', created({}), { kind: 'server-error' }],
    ['a 429', { kind: 'rate-limited' }, { kind: 'server-error' }],
    ['an expired key', { kind: 'key-expired' }, { kind: 'server-error' }],
    ['a 404', { kind: 'not-found' }, { kind: 'server-error' }],
  ];

  it.each(UNANSWERED)('%s counts as no answer, and the next recorded or matching count says so', async (_name, answer, shown) => {
    for (const [next, kind] of [[created(), 'recorded'], [refusal(STOCK_COUNT_REFUSAL.matches), 'matches']] as const) {
      const { caller } = scripted(answer, next);
      const record = stockCounts(caller, counting)(ITEM, PLACE);
      expect(await record(ENTRY)).toEqual(shown);
      expect(await record(ENTRY)).toMatchObject({ kind, afterUnanswered: true });
    }
  });

  // The server checks the permission and the body's shape before it looks for an earlier press under the same key, so these
  // three can come back although the first press was recorded. They keep the doubt, and the key.
  it.each([
    ['a lost permission', { kind: 'forbidden' }, 'forbidden'],
    ['a general refusal', fields(['/version', 'required']), 'refused'],
    ['a refusal with no sentence', refusal('', ''), 'refused'],
    ['a field to correct', fields(['/note', 'blank']), 'invalid'],
  ] as [string, Answer, string][])('%s after it can’t say the earlier press was not recorded', async (_name, answer, kind) => {
    const { caller, sent } = scripted({ kind: 'unreachable' }, answer, created());
    const record = stockCounts(caller, counting)(ITEM, PLACE);
    await record(ENTRY);
    expect(await record(ENTRY)).toMatchObject({ kind, afterUnanswered: true });
    expect(await record(ENTRY)).toMatchObject({ kind: 'recorded', afterUnanswered: true });
    expect(new Set(sent.map((s) => s.key)).size).toBe(1);
  });

  it('a refusal is an answer: it neither raises the doubt nor settles an earlier one', async () => {
    const answered = scripted(stale(NOW), created());
    const a = stockCounts(answered.caller, counting)(ITEM, PLACE);
    await a(ENTRY);
    expect(await a(ENTRY)).toMatchObject({ kind: 'recorded', afterUnanswered: false });

    const doubtful = scripted({ kind: 'unreachable' }, fields(['/note', 'blank']), refusal(STOCK_COUNT_REFUSAL.matches), created());
    const b = stockCounts(doubtful.caller, counting)(ITEM, PLACE);
    await b(ENTRY);
    await b(ENTRY);
    expect(await b(ENTRY)).toEqual({ kind: 'matches', afterUnanswered: true });
    expect(await b(ENTRY)).toMatchObject({ kind: 'recorded', afterUnanswered: true });
  });

  it.each([
    ['a recorded count', created()],
    ['a key conflict', CONFLICT],
  ] as [string, Answer][])('%s settles it: the count after that is an ordinary one', async (_name, settles) => {
    const { caller } = scripted({ kind: 'unreachable' }, settles, created());
    const record = stockCounts(caller, counting)(ITEM, PLACE);
    await record(ENTRY);
    await record(ENTRY);
    expect(await record(ENTRY)).toMatchObject({ kind: 'recorded', afterUnanswered: false });
  });
});

describe('stock ST-3a-1: the record moved', () => {
  it('carries the figure and version now on record, and a row that is gone as null with zero', async () => {
    expect(await press(stale(NOW))).toEqual({ kind: 'stale', now: { figure: '6.000000', version: 5 } });
    expect(await press(stale({ qty_on_hand: '0.000000', version: null }))).toEqual({ kind: 'stale', now: { figure: '0.000000', version: null } });
    expect(await press(stale({ qty_on_hand: '0.000000', version: 7 }))).toEqual({ kind: 'stale', now: { figure: '0.000000', version: 7 } });
  });

  it.each([
    ['nothing', undefined],
    ['null', null],
    ['an empty object', {}],
    ['a figure with no version', { qty_on_hand: '6.000000' }],
    ['a version with no figure', { version: 5 }],
    ['a number for a figure', { qty_on_hand: 6, version: 5 }],
    ['a figure that is not a decimal', { qty_on_hand: '6,0', version: 5 }],
    ['a negative figure', { qty_on_hand: '-6.000000', version: 5 }],
    ['a version of zero', { qty_on_hand: '6.000000', version: 0 }],
    ['a fractional version', { qty_on_hand: '6.000000', version: 5.5 }],
    ['a version as text', { qty_on_hand: '6.000000', version: '5' }],
    ['stock on record with no row', { qty_on_hand: '6.000000', version: null }],
  ])('with %s in `current`, the figure is unknown: null, never a guess', async (_name, current) => {
    expect(await press(stale(current))).toEqual({ kind: 'stale', now: null });
  });
});

describe('stock ST-3a-1: the refusals', () => {
  it('a key conflict says only that the earlier count was recorded', async () => {
    expect(await press(CONFLICT)).toEqual({ kind: 'earlier-recorded' });
  });

  it('a matching count is an outcome of its own, without the served sentence', async () => {
    expect(await press(refusal(STOCK_COUNT_REFUSAL.matches))).toEqual({ kind: 'matches', afterUnanswered: false });
  });

  it.each([
    ['countDownNeedsOwner', STOCK_COUNT_REFUSAL.countDownNeedsOwner],
    ['heldItemNeedsOwner', STOCK_COUNT_REFUSAL.heldItemNeedsOwner],
    ['contention', 'transaction.contention'],
    ['a rule this app does not know', 'stock_level.some_new_rule'],
  ])('%s keeps the form open with the sentence as served', async (_name, rule) => {
    expect(await press(refusal(rule))).toEqual({ kind: 'served', message: 'The server’s sentence.' });
  });

  it.each(['itemArchived', 'warehouseArchived', 'locationArchived'] as const)('%s ends the form with the sentence as served', async (name) => {
    expect(await press(refusal(STOCK_COUNT_REFUSAL[name]))).toEqual({ kind: 'archived', message: 'The server’s sentence.' });
  });

  it('a refusal served with no sentence is the general one', async () => {
    for (const rule of [STOCK_COUNT_REFUSAL.itemArchived, STOCK_COUNT_REFUSAL.heldItemNeedsOwner, '']) expect(await press(refusal(rule, '')), rule).toEqual({ kind: 'refused', afterUnanswered: false });
  });

  it('403 and 401 come back as answered', async () => {
    expect(await press({ kind: 'forbidden' })).toEqual({ kind: 'forbidden', afterUnanswered: false });
    expect(await press({ kind: 'session-ended' })).toEqual({ kind: 'session-ended' });
  });
});

describe('stock ST-3a-1: field errors by pointer and code, never by the served text', () => {
  it.each([
    ['/counted_quantity', 'required', { counted: 'empty', note: null }],
    ['/counted_quantity', 'not_a_decimal', { counted: 'not-a-number', note: null }],
    ['/counted_quantity', 'out_of_range', { counted: 'not-a-number', note: null }],
    ['/counted_quantity', 'negative', { counted: 'negative', note: null }],
    ['/note', 'required', { counted: null, note: 'blank' }],
    ['/note', 'blank', { counted: null, note: 'blank' }],
    ['/note', 'too_long', { counted: null, note: 'too-long' }],
    ['/note', 'invalid_character', { counted: null, note: 'characters' }],
    ['/note', 'invalid_format', { counted: null, note: 'characters' }],
  ])('%s %s', async (pointer, code, errors) => {
    expect(await press(fields([pointer, code]))).toEqual({ kind: 'invalid', ...errors, afterUnanswered: false });
  });

  it('Counted and Note together, in either order, beside an entry that is not a field’s', async () => {
    const both = { kind: 'invalid', counted: 'negative', note: 'blank', afterUnanswered: false };
    expect(await press(fields(['/counted_quantity', 'negative'], ['/note', 'blank']))).toEqual(both);
    expect(await press(fields(['/version', 'not_an_integer'], ['/note', 'blank'], ['/counted_quantity', 'negative']))).toEqual(both);
  });

  it('an unknown item or location is its own answer; anything else is the general refusal', async () => {
    for (const pointer of ['/inventory_item_id', '/storage_location_id']) expect(await press(fields([pointer, 'unknown_reference'])), pointer).toEqual({ kind: 'unknown-record' });
    for (const [pointer, code] of [['/version', 'required'], ['/inventory_item_id', 'not_a_uuid'], ['/note', 'not_a_string'], ['/counted_quantity', 'a_new_code'], ['/elsewhere', 'blank'], ['/note', 'unknown_reference']] as const) {
      expect(await press(fields([pointer, code])), `${pointer} ${code}`).toEqual({ kind: 'refused', afterUnanswered: false });
    }
    // The served sentence says "blank", the pointer and the code don't.
    expect(await press({ kind: 'refused', rule: 'x', message: 'Say why the stock is being corrected.', violations: [{ pointer: '/version', code: 'x', message: 'Say why the stock is being corrected.' }] })).toEqual({ kind: 'refused', afterUnanswered: false });
  });

  it('a 422 with no readable entry is the general refusal, never its first served sentence', async () => {
    expect(await press({ kind: 'refused', rule: '', message: 'First, malformed.', violations: [] })).toEqual({ kind: 'refused', afterUnanswered: false });
  });
});

describe('stock ST-3a-1: the codes are the server’s', () => {
  const file = path.resolve(__dirname, '../../../backend/src/Modules/Inventory/Application/StockAdjuster.php');
  const source = () => {
    expect(existsSync(file), `${file} is not where this reads the count's rules, so the two could drift apart unseen.`).toBe(true);
    return readFileSync(file, 'utf8');
  };

  it('STOCK_COUNT_REFUSAL holds exactly the rules the count refuses with', () => {
    const served = [...source().matchAll(/businessRuleViolated\('([^']+)'/g)].map((m) => m[1]!);
    expect(served.length).toBeGreaterThan(0);
    expect([...new Set(served)].sort()).toEqual(Object.values(STOCK_COUNT_REFUSAL).sort());
  });

  it('every code the server puts on Counted or Note is known here, the one a string can’t cause apart', async () => {
    const served = [...source().matchAll(/self::error\('(counted_quantity|note)', '([^']+)'/g)].map((m) => [`/${m[1]!}`, m[2]!] as const);
    expect(served.length).toBeGreaterThan(0);
    const unexplained: string[] = [];
    for (const [pointer, code] of served) if ((await press(fields([pointer, code]))).kind !== 'invalid') unexplained.push(`${pointer} ${code}`);
    expect(unexplained).toEqual(['/note not_a_string']);
  });
});
