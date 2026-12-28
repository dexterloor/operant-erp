// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { STOCK_MOVE_REFUSAL, type CreateStockTransferInput, type StockMovement } from '@/lib/api/stock';
import type { ApiCaller, ApiResult, CallOptions } from '@/lib/bff/apiCall';
import { heldKey } from '@/lib/bff/heldKey';
import type { TabStore } from '@/lib/bff/tabStore';
import { parseLastCount, parseLastMove, parsePendingMove, pendingMoves, STORED_SHAPES } from '@/lib/stock/pendingMoves';
import type { LastCount, LastMove, MoveEntry, StockMoveResult } from '@/lib/stock/results';
import { stockCounts, stockMoves } from '@/lib/stock/wired';

// Stock ST-3c-1 (stock-st3c-design.md Revision 1 §2, §6, §7 step 1, as fixed by stock-st3c-final-red.md H-A and M-B): Move's
// logic, with no screen. The key and every body sent under it are in the tab store, written before the request; the fake
// caller records exactly what is sent, and the fake store records exactly what is kept.

const VIEWER = 'e1b2c3d4-0000-4000-8000-0000000000a1';
const OTHER_VIEWER = 'e1b2c3d4-0000-4000-8000-0000000000a2';
const ITEM = 'a1b2c3d4-0000-4000-8000-000000000001';
const SOURCE = '91b2c3d4-0000-4000-8000-0000000000d1';
const OTHER_SOURCE = '91b2c3d4-0000-4000-8000-0000000000d2';
const WAREHOUSE = '81b2c3d4-0000-4000-8000-0000000000c1';
const DEST = { id: '91b2c3d4-0000-4000-8000-0000000000e1', code: 'B-02', warehouseId: WAREHOUSE, warehouseName: 'Main', kind: 'bin' };
const OTHER_DEST = { id: '91b2c3d4-0000-4000-8000-0000000000e2', code: 'Q-01', warehouseId: '81b2c3d4-0000-4000-8000-0000000000c2', warehouseName: 'North', kind: 'quarantine' };
const ROWS_READ = 'r0000000-0000-4000-8000-000000000001';
const ENTRY: MoveEntry = {
  destination: DEST,
  quantity: '5',
  note: 'Shelf reorganised',
  shown: { sku: 'WIDGET-1', sourceCode: 'A-01', sourceWarehouse: 'Main', unit: 'box', figureAtOpen: '12.000000' },
  rowsReadId: ROWS_READ,
};
const OUT_LEG: StockMovement = {
  id: '61b2c3d4-0000-4000-8000-0000000000f1',
  quantity: '-5.000000',
  occurred_at: '2026-12-14T02:00:00+00:00',
  reason: 'transfer_out',
  source_type: null,
  source_id: null,
  inventory_item: { id: ITEM, sku: 'WIDGET-1', name: 'Widget' },
  storage_location: { id: SOURCE, code: 'A-01' },
  // The served code for the item this test shows as 'box' (final RED L-6); `ENTRY.shown.unit` is left alone in commit 1.
  unit_of_measure_code: 'BOX',
};

type Answer = ApiResult | 'throw';
const created = (body: unknown = OUT_LEG): ApiResult => ({ kind: 'ok', status: 201, body });
const refusal = (rule: string, message = 'The server’s sentence. Nothing was moved.'): ApiResult => ({ kind: 'refused', rule, message });
const fields = (...violations: [string, string][]): ApiResult => ({
  kind: 'refused',
  rule: violations[0]?.[1] ?? '',
  message: 'm',
  violations: violations.map(([pointer, code]) => ({ pointer, code, message: 'm' })),
});
const CONFLICT: ApiResult = { kind: 'refused', rule: '', message: '', problem: 'idempotency-key-conflict' };
const SHORT = refusal(STOCK_MOVE_REFUSAL.shortage, 'A-01 held 3 when this was checked. Nothing was moved.');
const NO_ANSWER: ApiResult = { kind: 'unreachable' };

function scripted(...answers: Answer[]) {
  const sent: { operation: string; params: unknown; body: unknown; key: string | undefined }[] = [];
  const queue = [...answers];
  let duringCall: (() => void) | null = null;
  const caller: ApiCaller = {
    async call(operation: string, params?: Readonly<Record<string, string>>, body?: unknown, options?: CallOptions) {
      sent.push({ operation, params, body, key: options?.idempotencyKey });
      duringCall?.();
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
  return { caller, sent, during: (f: () => void) => void (duringCall = f) };
}

/** A tab store held in a map: what a reload of the same tab would find. */
function fakeTab(persistent = true): TabStore & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    get: (k) => values.get(k) ?? null,
    set: (k, v) => void values.set(k, v),
    remove: (k) => void values.delete(k),
    keys: (prefix) => [...values.keys()].filter((k) => k.startsWith(prefix)),
    persistent: () => persistent,
  };
}

let minted = 0;
const counting = () => `00000000-0000-4000-8000-${String(++minted).padStart(12, '0')}`;

function setup(...answers: Answer[]) {
  const tab = fakeTab();
  const store = pendingMoves(VIEWER, tab);
  const s = scripted(...answers);
  return { tab, store, ...s, moves: stockMoves(s.caller, store, counting) };
}

async function press(answer: Answer, entry: MoveEntry = ENTRY): Promise<StockMoveResult> {
  const { moves } = setup(answer);
  return moves(ITEM, SOURCE).send(entry);
}

describe('stock ST-3c-1: what is sent (M-T1)', () => {
  it('exactly the five members, the quantity as typed (outer spaces trimmed), under a held key, with no path parameter', async () => {
    const { moves, sent } = setup(created());
    await moves(ITEM, SOURCE).send({ ...ENTRY, quantity: ' 5 ' });
    const body: CreateStockTransferInput = { inventory_item_id: ITEM, source_storage_location_id: SOURCE, destination_storage_location_id: DEST.id, quantity: '5', note: 'Shelf reorganised' };
    expect(sent).toEqual([{ operation: 'CreateStockTransfer', params: {}, body, key: expect.stringMatching(/^[0-9a-f-]{36}$/) }]);
  });

  it.each([
    ['every digit of a 13 + 6 digit quantity', '1234567890123.123456'],
    ['leading zeros, as typed', '007'],
    ['text that is not a number, for the server to refuse', '1,5'],
  ])('Quantity goes as a string: %s', async (_name, quantity) => {
    const { moves, sent } = setup(created({ ...OUT_LEG, quantity: '-1.000000' }));
    await moves(ITEM, SOURCE).send({ ...ENTRY, quantity });
    expect((sent[0]!.body as CreateStockTransferInput).quantity).toBe(quantity);
  });

  it('a blank note goes as null, present in the body', async () => {
    const { moves, sent } = setup(created());
    await moves(ITEM, SOURCE).send({ ...ENTRY, note: '  ' });
    expect(sent[0]!.body).toHaveProperty('note', null);
  });
});

describe('stock ST-3c-1: the key and the pending move (M-T2, M-T3, M-T5, M-T6)', () => {
  const twoPresses = async (first: Answer, entry2: MoveEntry = ENTRY) => {
    const s = setup(first, created());
    const action = s.moves(ITEM, SOURCE);
    const r = await action.send(ENTRY);
    const between = action.pending();
    await action.send(entry2);
    return { r, between, keys: s.sent.map((x) => x.key), store: s.store };
  };

  it.each([
    ['no connection', 'throw'],
    ['unreachable', NO_ANSWER],
    ['a 5xx', { kind: 'server-error' }],
    ['a 404', { kind: 'not-found' }],
    ['a 429', { kind: 'rate-limited' }],
    ['a 201 that is not this move', created({ ...OUT_LEG, quantity: '-4.000000' })],
  ] as [string, Answer][])('no answer (%s): the key is kept, the move is unanswered', async (_name, first) => {
    const { r, between, keys } = await twoPresses(first);
    expect(['unreachable', 'server-error']).toContain(r.kind);
    expect(between?.state).toBe('unanswered');
    expect(between?.unansweredEver).toBe(true);
    expect(keys[0]).toBe(keys[1]);
  });

  it.each([
    ['403', { kind: 'forbidden' }],
    ['a 422 on Quantity', fields(['/quantity', 'not_positive'])],
    ['a 422 same_as_source', fields(['/destination_storage_location_id', 'same_as_source'])],
    ['a 422 on an id', fields(['/inventory_item_id', 'not_a_uuid'])],
  ] as [string, Answer][])('answered before the key lookup (%s): the key is kept, nothing is pending', async (_name, first) => {
    const { between, keys } = await twoPresses(first);
    expect(between).toMatchObject({ state: 'idle', sends: [], unansweredEver: false, key: keys[0] });
    expect(keys[0]).toBe(keys[1]);
  });

  it.each([
    ['the shortage', SHORT],
    ['the overflow', refusal(STOCK_MOVE_REFUSAL.overflow)],
    ['the owner-only release', refusal(STOCK_MOVE_REFUSAL.releaseNeedsOwner)],
    ['a busy record', refusal('transaction.contention', 'Try again.')],
    ['the archived item', refusal(STOCK_MOVE_REFUSAL.itemArchived)],
    ['an archived place', refusal(STOCK_MOVE_REFUSAL.locationArchived)],
    ['a rule without a sentence', refusal('x.y', '')],
    ['an unknown destination', fields(['/destination_storage_location_id', 'unknown_reference'])],
    ['an unknown item', fields(['/inventory_item_id', 'unknown_reference'])],
  ] as [string, Answer][])('refused after the key lookup (%s): answered, the key kept', async (_name, first) => {
    const { between, keys } = await twoPresses(first);
    expect(between?.state).toBe('answered');
    expect(between?.sends).toHaveLength(1);
    expect(keys[0]).toBe(keys[1]);
  });

  it('a well-formed 201 uses the key up and clears the move; so does a key conflict', async () => {
    for (const first of [created(), CONFLICT]) {
      const { between, keys } = await twoPresses(first);
      expect(between).toBeNull();
      expect(keys[0]).not.toBe(keys[1]);
    }
  });

  it('write-ahead (M-T3): while the request is out, the store already holds the key and the send; a throwing call leaves both', async () => {
    const s = setup('throw');
    let seen: unknown = null;
    s.during(() => (seen = s.store.read(ITEM, SOURCE)));
    await s.moves(ITEM, SOURCE).send(ENTRY);
    expect(seen).toMatchObject({ key: s.sent[0]!.key, state: 'unanswered', sends: [{ destination: DEST, quantity: '5', noteSent: true }] });
    expect(s.store.read(ITEM, SOURCE)).toMatchObject({ key: s.sent[0]!.key, state: 'unanswered' });
  });

  it('M-T5: the same item and source to another destination after a lost answer goes under the same key; both sends are listed (M-T8)', async () => {
    const { keys } = await twoPresses(NO_ANSWER, { ...ENTRY, destination: OTHER_DEST, quantity: '4' });
    expect(keys[0]).toBe(keys[1]);
    const s = setup(NO_ANSWER, NO_ANSWER, NO_ANSWER);
    const action = s.moves(ITEM, SOURCE);
    await action.send(ENTRY);
    await action.send({ ...ENTRY, destination: OTHER_DEST, quantity: '4' });
    await action.send({ ...ENTRY, destination: OTHER_DEST, quantity: '4' });
    expect(action.pending()?.sends.map((x) => `${x.destination.code} ${x.quantity}`)).toEqual(['B-02 5', 'Q-01 4']);
  });

  it('M-T6: another source is another key', async () => {
    const s = setup(NO_ANSWER, NO_ANSWER);
    await s.moves(ITEM, SOURCE).send(ENTRY);
    await s.moves(ITEM, OTHER_SOURCE).send(ENTRY);
    expect(s.sent[0]!.key).not.toBe(s.sent[1]!.key);
  });
});

describe('stock ST-3c-1: the key outlives the action (M-T4, M-T4b, M-T27)', () => {
  it('M-T4: after a reload (a new store and a new action over the same tab) the stored key is sent', async () => {
    const tab = fakeTab();
    const one = scripted(NO_ANSWER);
    await stockMoves(one.caller, pendingMoves(VIEWER, tab), counting)(ITEM, SOURCE).send(ENTRY);
    const two = scripted(created());
    const r = await stockMoves(two.caller, pendingMoves(VIEWER, tab), counting)(ITEM, SOURCE).send(ENTRY);
    expect(two.sent[0]!.key).toBe(one.sent[0]!.key);
    expect(r).toEqual({ kind: 'moved', afterUnanswered: true });
  });

  it('M-T4b: two actions over one store agree: one uses the key up, the other’s next press sends a new key, and the flag agrees', async () => {
    const tab = fakeTab();
    const store = pendingMoves(VIEWER, tab);
    const s = scripted(NO_ANSWER, created(), created());
    const a = stockMoves(s.caller, store, counting)(ITEM, SOURCE);
    const b = stockMoves(s.caller, store, counting)(ITEM, SOURCE);
    await a.send(ENTRY);
    expect(b.pending()?.unansweredEver).toBe(true);
    expect(await b.send(ENTRY)).toEqual({ kind: 'moved', afterUnanswered: true });
    expect(await a.send(ENTRY)).toEqual({ kind: 'moved', afterUnanswered: false });
    expect(s.sent[1]!.key).toBe(s.sent[0]!.key);
    expect(s.sent[2]!.key).not.toBe(s.sent[0]!.key);
  });

  it('M-T27: a count and a move on the same item and location hold different keys', async () => {
    const s = setup(NO_ANSWER, { kind: 'unreachable' });
    await s.moves(ITEM, SOURCE).send(ENTRY);
    await stockCounts(s.caller, counting)(ITEM, SOURCE)({ counted: '8', note: 'x', onRecord: { figure: '5', version: 1 } });
    expect(s.sent[0]!.key).not.toBe(s.sent[1]!.key);
  });

  it('M-T31: heldKey without a slot keeps its own key as before; with a slot it keeps none of its own', () => {
    const plain = heldKey(counting);
    const k = plain.key();
    expect(plain.key()).toBe(k);
    plain.consumed();
    expect(plain.key()).not.toBe(k);
    let kept: string | null = null;
    const slot = { read: () => kept, write: (x: string) => void (kept = x), clear: () => void (kept = null) };
    const one = heldKey(counting, slot);
    const two = heldKey(counting, slot);
    const first = one.key();
    expect(two.key()).toBe(first);
    two.consumed();
    expect(one.key()).not.toBe(first);
  });
});

describe('stock ST-3c-1: the answers (M-T11, M-T15b, M-T16, M-T17)', () => {
  it('M-T11: a 201 is this move when the out leg names the item, the source, transfer_out and the sent quantity however written', async () => {
    expect(await press(created())).toEqual({ kind: 'moved', afterUnanswered: false });
    expect(await press(created({ ...OUT_LEG, quantity: '-5' }))).toEqual({ kind: 'moved', afterUnanswered: false });
    for (const body of [
      { ...OUT_LEG, quantity: '-4.000000' },
      { ...OUT_LEG, quantity: '5.000000' },
      { ...OUT_LEG, storage_location: { id: DEST.id, code: 'B-02' } },
      { ...OUT_LEG, inventory_item: { ...OUT_LEG.inventory_item, id: OTHER_SOURCE } },
      { ...OUT_LEG, reason: 'transfer_in' },
      { ...OUT_LEG, id: 'not-an-id' },
      { ...OUT_LEG, storage_location_id: SOURCE, storage_location: undefined },
      null,
    ]) {
      expect(await press(created(body)), JSON.stringify(body)).toEqual({ kind: 'server-error' });
    }
  });

  it('a 201 writes the last-move record before the pending move goes (Revision 1 §7 step 1)', async () => {
    const s = setup(created());
    await s.moves(ITEM, SOURCE).send(ENTRY);
    expect(s.store.readLast()).toEqual({
      v: 1, kind: 'move', itemId: ITEM, sku: 'WIDGET-1', sourceId: SOURCE, sourceCode: 'A-01', destinationId: DEST.id, destinationCode: 'B-02',
      quantity: '5', unit: 'box', afterUnanswered: false, rowsReadIdAtRecord: ROWS_READ, phase: 'updating', spokeRecorded: false, spokeFigures: false,
    });
    expect(s.store.read(ITEM, SOURCE)).toBeNull();
  });

  it('M-T15b (M-B): unanswered, refused, refused again: both refusals say an earlier send may be recorded; the replay 201 says so too', async () => {
    const s = setup(NO_ANSWER, SHORT, SHORT, created());
    const action = s.moves(ITEM, SOURCE);
    expect(await action.send(ENTRY)).toEqual({ kind: 'unreachable' });
    expect(await action.send(ENTRY)).toMatchObject({ kind: 'served', afterUnanswered: true });
    expect(action.pending()?.state).toBe('answered');
    expect(await action.send(ENTRY)).toMatchObject({ kind: 'served', afterUnanswered: true });
    expect(await action.send(ENTRY)).toEqual({ kind: 'moved', afterUnanswered: true });
  });

  it('before-lookup refusals after a lost answer say so too (M-T15)', async () => {
    for (const second of [{ kind: 'forbidden' } as ApiResult, fields(['/quantity', 'required']), fields(['/note', 'not_a_string'])]) {
      const s = setup(NO_ANSWER, second);
      const action = s.moves(ITEM, SOURCE);
      await action.send(ENTRY);
      expect(await action.send(ENTRY)).toMatchObject({ afterUnanswered: true });
      expect(action.pending()).toMatchObject({ state: 'unanswered', unansweredEver: true });
    }
  });

  it('ST3-R5: an earlier press was recorded: the last move said of this item is forgotten; another item’s, and a count, stay', async () => {
    const last = (itemId: string): LastMove => ({
      v: 1, kind: 'move', itemId, sku: 'WIDGET-1', sourceId: SOURCE, sourceCode: 'A-01', destinationId: DEST.id, destinationCode: 'B-02',
      quantity: '2', unit: 'box', afterUnanswered: false, rowsReadIdAtRecord: ROWS_READ, phase: 'refreshed', spokeRecorded: true, spokeFigures: true,
    });
    const count: LastCount = {
      v: 1, kind: 'count', outcome: 'recorded', sku: 'WIDGET-1', locationCode: 'A-01', counted: '15', was: '12.000000', change: '3.000000',
      unit: 'box', unreachable: false, rowsReadIdAtRecord: ROWS_READ, resaid: true,
    };
    for (const [before, after] of [[last(ITEM), null], [last(OTHER_SOURCE), last(OTHER_SOURCE)], [count, count]] as const) {
      const s = setup(CONFLICT);
      s.store.writeLast(before);
      expect(await s.moves(ITEM, SOURCE).send(ENTRY)).toEqual({ kind: 'earlier-recorded' });
      expect(s.store.readLast()).toEqual(after);
      expect(s.store.read(ITEM, SOURCE)).toBeNull();
    }
    // Any other refusal leaves the line alone.
    const s = setup(SHORT);
    s.store.writeLast(last(ITEM));
    await s.moves(ITEM, SOURCE).send(ENTRY);
    expect(s.store.readLast()).toEqual(last(ITEM));
  });

  it('M-T16, M-T17: the refusals by rule, never by the served text', async () => {
    expect(await press(SHORT)).toEqual({ kind: 'served', rule: STOCK_MOVE_REFUSAL.shortage, message: 'A-01 held 3 when this was checked. Nothing was moved.', afterUnanswered: false });
    expect(await press(refusal(STOCK_MOVE_REFUSAL.itemArchived))).toMatchObject({ kind: 'item-archived' });
    for (const rule of [STOCK_MOVE_REFUSAL.warehouseArchived, STOCK_MOVE_REFUSAL.locationArchived]) expect(await press(refusal(rule, 'The location you’re moving stock to is archived'))).toMatchObject({ kind: 'place-archived' });
    // A sentence that reads like an archived place under another rule is that rule's.
    expect(await press(refusal('transaction.contention', 'The location you’re moving stock from is archived'))).toMatchObject({ kind: 'served', rule: 'transaction.contention' });
    expect(await press(refusal(STOCK_MOVE_REFUSAL.itemArchived, ''))).toEqual({ kind: 'refused', afterUnanswered: false, beforeLookup: false });
    expect(await press(CONFLICT)).toEqual({ kind: 'earlier-recorded' });
    expect(await press({ kind: 'session-ended' })).toEqual({ kind: 'session-ended' });
    expect(await press({ kind: 'forbidden' })).toEqual({ kind: 'forbidden', afterUnanswered: false });
  });

  it.each([
    ['/quantity', 'required', { quantity: 'empty' }],
    ['/quantity', 'not_a_decimal', { quantity: 'not-a-number' }],
    ['/quantity', 'out_of_range', { quantity: 'too-large' }],
    ['/quantity', 'not_positive', { quantity: 'not-positive' }],
    ['/note', 'too_long', { note: 'too-long' }],
    ['/note', 'invalid_character', { note: 'characters' }],
    ['/note', 'invalid_format', { note: 'characters' }],
    ['/destination_storage_location_id', 'same_as_source', { destination: 'same-as-source' }],
  ])('field errors by pointer and code: %s %s', async (pointer, code, set) => {
    expect(await press(fields([pointer, code]))).toEqual({ kind: 'invalid', quantity: null, note: null, destination: null, ...set, afterUnanswered: false });
  });

  it('unknown records: the item or the source is one answer, the destination another; any other 422 is the general refusal', async () => {
    for (const p of ['/inventory_item_id', '/source_storage_location_id']) expect(await press(fields([p, 'unknown_reference']))).toEqual({ kind: 'unknown-record', afterUnanswered: false });
    expect(await press(fields(['/destination_storage_location_id', 'unknown_reference']))).toEqual({ kind: 'destination-unknown', afterUnanswered: false });
    expect(await press(fields(['/source_storage_location_id', 'unknown_reference'], ['/destination_storage_location_id', 'unknown_reference']))).toEqual({ kind: 'unknown-record', afterUnanswered: false });
    for (const [p, c] of [['/note', 'not_a_string'], ['/inventory_item_id', 'required'], ['/elsewhere', 'x']] as const) expect(await press(fields([p, c])), `${p} ${c}`).toEqual({ kind: 'refused', afterUnanswered: false, beforeLookup: true });
    expect(await press({ kind: 'refused', rule: '', message: 'm', violations: [] })).toEqual({ kind: 'refused', afterUnanswered: false, beforeLookup: true });
  });
});

describe('stock ST-3c-1: Don’t make this move keeps the key (M-T28, final RED H-A)', () => {
  it('offered only on an answered move; it empties the sends, keeps the key, and the next press sends that key with the new body', async () => {
    const s = setup(NO_ANSWER, SHORT, created({ ...OUT_LEG, quantity: '-2.000000' }));
    const action = s.moves(ITEM, SOURCE);
    await action.send(ENTRY);
    action.drop();
    expect(action.pending()?.state).toBe('unanswered');
    await action.send(ENTRY);
    const key = action.pending()!.key;
    action.drop();
    expect(action.pending()).toMatchObject({ state: 'dropped', sends: [], key, unansweredEver: true });
    expect(s.store.list()).toHaveLength(1);
    expect(await action.send({ ...ENTRY, quantity: '2' })).toEqual({ kind: 'moved', afterUnanswered: true });
    expect(s.sent[2]).toMatchObject({ key, body: { quantity: '2' } });
  });
});

describe('stock ST-3c-1: the store (M-T12, M-T12b, M-T13)', () => {
  it('M-T12: scoped by viewer: another viewer’s entry is not read, not sent and not deleted', async () => {
    const tab = fakeTab();
    const mine = scripted(NO_ANSWER);
    await stockMoves(mine.caller, pendingMoves(VIEWER, tab), counting)(ITEM, SOURCE).send(ENTRY);
    const theirs = pendingMoves(OTHER_VIEWER, tab);
    expect(theirs.read(ITEM, SOURCE)).toBeNull();
    expect(theirs.list()).toEqual([]);
    const other = scripted(created());
    await stockMoves(other.caller, theirs, counting)(ITEM, SOURCE).send(ENTRY);
    expect(other.sent[0]!.key).not.toBe(mine.sent[0]!.key);
    expect(pendingMoves(VIEWER, tab).read(ITEM, SOURCE)?.key).toBe(mine.sent[0]!.key);
  });

  it('a viewer id that is not a record id writes nothing to the tab, holds the key in memory, and is not kept (L-10)', async () => {
    const tab = fakeTab();
    const store = pendingMoves('', tab);
    expect(store.kept).toBe(false);
    const s = scripted(NO_ANSWER, created());
    const action = stockMoves(s.caller, store, counting)(ITEM, SOURCE);
    await action.send(ENTRY);
    await action.send(ENTRY);
    expect(tab.values.size).toBe(0);
    expect(s.sent[0]!.key).toBe(s.sent[1]!.key);
  });

  it('M-T12b: the note’s text never reaches the tab; only that one was sent', async () => {
    const s = setup(NO_ANSWER);
    await s.moves(ITEM, SOURCE).send({ ...ENTRY, note: 'A secret reason 9f3k' });
    const stored = [...s.tab.values.values()].join('\n');
    expect(stored).not.toContain('9f3k');
    expect(s.store.read(ITEM, SOURCE)?.sends[0]?.noteSent).toBe(true);
  });

  it('a stored value of any other shape is dropped, never sent', async () => {
    const s = setup(NO_ANSWER);
    await s.moves(ITEM, SOURCE).send(ENTRY);
    const [k, v] = [...s.tab.values.entries()][0]!;
    for (const tamper of [
      (o: Record<string, unknown>) => ({ ...o, extra: 1 }),
      (o: Record<string, unknown>) => ({ ...o, key: 'not-a-key' }),
      (o: Record<string, unknown>) => ({ ...o, figureAtOpen: 12 }),
      (o: Record<string, unknown>) => ({ ...o, state: 'lost' }),
      (o: Record<string, unknown>) => ({ ...o, item: { id: OTHER_SOURCE, sku: 'X' } }),
    ]) {
      s.tab.values.set(k, JSON.stringify(tamper(JSON.parse(v) as Record<string, unknown>)));
      expect(s.store.read(ITEM, SOURCE)).toBeNull();
    }
    s.tab.values.set(k, '{not json');
    expect(s.store.read(ITEM, SOURCE)).toBeNull();
    expect(s.store.list()).toEqual([]);
  });

  // M-T13 (a browser that refuses storage) moved to test/stock/tab-store.test.ts in ST-3c-1b: it needs a browser, because on the
  // server the real tab store now holds nothing at all (roles review item 4).
  it('on the server (no window) the real tab store holds nothing, so a press is refused before any request (commit RED L-1, L-6)', async () => {
    const store = pendingMoves(VIEWER);
    expect(store.kept).toBe(false);
    const s = scripted(NO_ANSWER);
    const action = stockMoves(s.caller, store, counting)(ITEM, SOURCE);
    await expect(action.send(ENTRY)).rejects.toThrow();
    expect(s.sent).toEqual([]);
    expect(action.pending()).toBeNull();
  });
});

describe('stock ST-3c-1: the codes are the server’s (M-T24)', () => {
  const file = path.resolve(__dirname, '../../../backend/src/Modules/Inventory/Application/StockTransferrer.php');
  const source = () => {
    expect(existsSync(file), `${file} is not where this reads Move's rules, so the two could drift apart unseen.`).toBe(true);
    return readFileSync(file, 'utf8');
  };

  it('STOCK_MOVE_REFUSAL holds exactly the rules a move is refused with', () => {
    const served = [...source().matchAll(/businessRuleViolated\('([^']+)'/g)].map((m) => m[1]!);
    expect(served.length).toBeGreaterThan(0);
    expect([...new Set(served)].sort()).toEqual(Object.values(STOCK_MOVE_REFUSAL).sort());
  });

  it('every code the server puts on Quantity, Note or the destination is known here, the ones a string can’t cause apart', async () => {
    const served = [...source().matchAll(/self::error\('(quantity|note|destination_storage_location_id)', '([^']+)'/g)].map((m) => [`/${m[1]!}`, m[2]!] as const);
    expect(served.length).toBeGreaterThan(0);
    const unexplained: string[] = [];
    for (const [pointer, code] of served) if ((await press(fields([pointer, code]))).kind !== 'invalid') unexplained.push(`${pointer} ${code}`);
    expect(unexplained).toEqual(['/note not_a_string']);
  });
});

describe('stock ST-3c-1b: one figure per run of sends (roles final RED M-1 F-1)', () => {
  it('a send after a lost answer keeps the figure the run started with; after Don’t make this move, the next run takes the new one', async () => {
    const s = setup(NO_ANSWER, NO_ANSWER, SHORT, NO_ANSWER);
    const action = s.moves(ITEM, SOURCE);
    const shown = (figureAtOpen: string): MoveEntry => ({ ...ENTRY, shown: { ...ENTRY.shown, figureAtOpen } });
    await action.send(shown('10.000000'));
    expect(action.pending()?.figureAtOpen).toBe('10.000000');
    await action.send(shown('7.000000'));
    expect(action.pending()?.figureAtOpen).toBe('10.000000');
    await action.send(shown('7.000000'));
    expect(action.pending()?.state).toBe('answered');
    action.drop();
    await action.send(shown('5.000000'));
    expect(action.pending()?.figureAtOpen).toBe('5.000000');
  });
});

describe('stock ST-3c-1b: the stored shapes, by version (roles review item 5, M-4; final RED L-2)', () => {
  it('the key lists accepted at v: 1 are pinned here literally; a change to any of them needs a new v and a reader for this one', () => {
    expect(Object.keys(STORED_SHAPES)).toEqual(['1']);
    expect(STORED_SHAPES[1]).toEqual({
      entry: ['v', 'key', 'item', 'source', 'unit', 'figureAtOpen', 'sends', 'state', 'unansweredEver', 'announced'],
      item: ['id', 'sku'],
      source: ['id', 'code', 'warehouseName'],
      send: ['destination', 'quantity', 'noteSent', 'at'],
      destination: ['id', 'code', 'warehouseId', 'warehouseName', 'kind'],
      lastMove: ['v', 'kind', 'itemId', 'sku', 'sourceId', 'sourceCode', 'destinationId', 'destinationCode', 'quantity', 'unit', 'afterUnanswered', 'rowsReadIdAtRecord', 'phase', 'spokeRecorded', 'spokeFigures'],
      lastCount: ['v', 'kind', 'outcome', 'sku', 'locationCode', 'counted', 'was', 'change', 'unit', 'unreachable', 'rowsReadIdAtRecord', 'resaid'],
    });
  });

  // Written by hand, as the v: 1 code writes them: never built from the current types or writer, so a key added to both the
  // writer and the parser at v: 1 turns these red.
  const V1_ENTRY =
    '{"v":1,"key":"00000000-0000-4000-8000-000000000001","item":{"id":"a1b2c3d4-0000-4000-8000-000000000001","sku":"WIDGET-1"},"source":{"id":"91b2c3d4-0000-4000-8000-0000000000d1","code":"A-01","warehouseName":"Main"},"unit":"box","figureAtOpen":"12.000000","sends":[{"destination":{"id":"91b2c3d4-0000-4000-8000-0000000000e1","code":"B-02","warehouseId":"81b2c3d4-0000-4000-8000-0000000000c1","warehouseName":"Main","kind":"bin"},"quantity":"5","noteSent":true,"at":"2026-12-14T02:00:00.000Z"}],"state":"unanswered","unansweredEver":true,"announced":false}';
  const V1_LAST_MOVE =
    '{"v":1,"kind":"move","itemId":"a1b2c3d4-0000-4000-8000-000000000001","sku":"WIDGET-1","sourceId":"91b2c3d4-0000-4000-8000-0000000000d1","sourceCode":"A-01","destinationId":"91b2c3d4-0000-4000-8000-0000000000e1","destinationCode":"B-02","quantity":"5","unit":"box","afterUnanswered":false,"rowsReadIdAtRecord":"r1","phase":"updating","spokeRecorded":false,"spokeFigures":false}';
  const V1_LAST_COUNT =
    '{"v":1,"kind":"count","outcome":"recorded","sku":"WIDGET-1","locationCode":"A-01","counted":"15","was":"12.000000","change":"3.000000","unit":"box","unreachable":false,"rowsReadIdAtRecord":"r1","resaid":false}';

  it('a literal v: 1 entry, last move and last count each parse', () => {
    expect(parsePendingMove(JSON.parse(V1_ENTRY))).toMatchObject({ v: 1, key: '00000000-0000-4000-8000-000000000001', sends: [{ destination: { warehouseId: WAREHOUSE } }] });
    expect(parseLastMove(JSON.parse(V1_LAST_MOVE))).toMatchObject({ kind: 'move', quantity: '5' });
    expect(parseLastCount(JSON.parse(V1_LAST_COUNT))).toMatchObject({ kind: 'count', outcome: 'recorded', change: '3.000000' });
  });

  it('a value with another v, or none, is not read by any reader', () => {
    for (const [fixture, parse] of [[V1_ENTRY, parsePendingMove], [V1_LAST_MOVE, parseLastMove], [V1_LAST_COUNT, parseLastCount]] as const) {
      const o = JSON.parse(fixture) as Record<string, unknown>;
      expect(parse({ ...o, v: 2 })).toBeNull();
      const noV = { ...o };
      delete noV.v;
      expect(parse(noV)).toBeNull();
    }
  });
});

describe('stock ST-3c-1b: the last count is kept as figures, never as a sentence (roles review item 6; final RED L-1)', () => {
  const COUNT: LastCount = {
    v: 1, kind: 'count', outcome: 'recorded', sku: 'WIDGET-1', locationCode: 'A-01', counted: '15', was: '12.000000', change: '3.000000',
    unit: 'box', unreachable: false, rowsReadIdAtRecord: ROWS_READ, resaid: false,
  };

  it('every outcome kind is kept and read back as written, through the store', () => {
    for (const outcome of ['unsure', 'matches', 'matchesAfterUnanswered', 'recorded', 'recordedAfterUnanswered'] as const) {
      const s = setup();
      const record: LastCount = outcome === 'unsure' ? { ...COUNT, outcome, was: null, change: null } : outcome.startsWith('matches') ? { ...COUNT, outcome, change: null } : { ...COUNT, outcome };
      s.store.writeLast(record);
      expect(s.store.readLast(), outcome).toEqual(record);
    }
  });

  it('a decrease is kept signed; the typed and served figures are plain decimals', () => {
    expect(parseLastCount({ ...COUNT, change: '-2.500000' })).toMatchObject({ change: '-2.500000' });
    for (const bad of [{ change: '−2' }, { change: '+2' }, { counted: '-1' }, { was: '-1' }, { counted: '1,5' }, { counted: 15 }]) {
      expect(parseLastCount({ ...COUNT, ...bad }), JSON.stringify(bad)).toBeNull();
    }
  });

  it('a record with a sentence in it, an unknown outcome, or any extra key is not read', () => {
    for (const bad of [{ before: 'A-01 now holds ' }, { after: '.' }, { figure: '15' }, { note: 'x' }]) {
      expect(parseLastCount({ ...COUNT, ...bad }), JSON.stringify(bad)).toBeNull();
    }
    expect(parseLastCount({ ...COUNT, outcome: 'recorded but differently' })).toBeNull();
  });
});

describe('stock ST-3c-1c: the commit RED’s fixes (L-1, L-2, L-3)', () => {
  it('L-1: a move the store can’t hold is a thrown error before any request, never a lost answer', async () => {
    const s = setup(created());
    await expect(s.moves(ITEM, SOURCE).send({ ...ENTRY, shown: { ...ENTRY.shown, figureAtOpen: '1,200' } })).rejects.toThrow();
    expect(s.sent).toEqual([]);
  });

  it('1c L-B: a minted key the slot can’t keep (not a record id) is never sent: the press is refused before any request', async () => {
    const tab = fakeTab();
    const s = scripted(created());
    await expect(stockMoves(s.caller, pendingMoves(VIEWER, tab), () => 'not-a-uuid')(ITEM, SOURCE).send(ENTRY)).rejects.toThrow();
    expect(s.sent).toEqual([]);
  });

  it('L-2: Don’t make this move after a plain refusal leaves “no answer lost” as it was: the next 201 is this press', async () => {
    const s = setup(SHORT, created());
    const action = s.moves(ITEM, SOURCE);
    expect(await action.send(ENTRY)).toMatchObject({ kind: 'served', afterUnanswered: false });
    action.drop();
    expect(action.pending()).toMatchObject({ state: 'dropped', unansweredEver: false });
    expect(await action.send(ENTRY)).toEqual({ kind: 'moved', afterUnanswered: false });
  });

  it('L-3: a second send for the same item and source while one is out is refused at once, and sends nothing', async () => {
    const s = setup(created());
    const action = s.moves(ITEM, SOURCE);
    const first = action.send(ENTRY);
    await expect(action.send(ENTRY)).rejects.toThrow();
    expect(await first).toEqual({ kind: 'moved', afterUnanswered: false });
    expect(s.sent).toHaveLength(1);
  });
});
