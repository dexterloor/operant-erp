import { tabStore, type TabStore } from '../bff/tabStore';
import type { KeySlot } from '../bff/heldKey';
import { isRecordId } from '../bff/paths';
import type { CountOutcomeKind, LastCount, LastMove, LastOutcome, MoveDestination, MoveSend, PendingMove } from './results';

// Stock ST-3c (stock-st3c-design.md Revision 1 §2.2 and §7, as fixed by stock-st3c-final-red.md H-A, M-A, M-B, L-5, L-6,
// L-10): a person's pending stock moves, and the last stock outcome said on /stock, kept per browser tab. This is the only
// stock file that reaches a stored value, and only through `lib/bff/tabStore.ts`. It keeps the pending moves (each with the
// figure the move was started with and the quantities sent) and the last outcome's figures (a move's quantity; a count's
// counted, on-record and change figures), never a row (commit RED L-5).
//
// Why it outlives the dialog, the view and a reload: a move has no version, so the only thing that stops a move landing
// twice is its Idempotency-Key, held until a definitive answer (M-1). The key lives here, write-ahead, beside every body sent
// under it.
//
// Scope: one viewer (GetCurrentUser's id; no workspace id exists in the client). Another viewer's entries are never read,
// shown or sent. An explicit sign-out in this tab removes every entry, theirs too; a sign-out in another tab, or a session
// that ends, removes nothing here. With no usable viewer id, or a browser that refuses storage, entries live in memory for
// this document only (`kept` is false, and the screen says not to reload).

/** The pending moves and the last outcome of one viewer, in one tab. */
export interface PendingMoves {
  /** True when entries survive a reload of this tab. */
  readonly kept: boolean;
  read(itemId: string, sourceId: string): PendingMove | null;
  write(move: PendingMove): void;
  clear(itemId: string, sourceId: string): void;
  /** This viewer's entries, oldest key first by item then source id, for the notice. */
  list(): PendingMove[];
  /** The held key's slot for one item and source: reads and writes the entry's `key`, so every holder agrees. */
  slot(itemId: string, sourceId: string): KeySlot;
  readLast(): LastOutcome | null;
  writeLast(last: LastOutcome | null): void;
}

const MOVE = 'erp.tab.stock.move.';
const LAST = 'erp.tab.stock.last.';
const DECIMAL = /^\d{1,13}(?:\.\d{1,6})?$/;
const SIGNED_DECIMAL = /^-?\d{1,13}(?:\.\d{1,6})?$/;
const STATES: readonly string[] = ['unanswered', 'answered', 'dropped', 'idle'];
const PHASES: readonly string[] = ['updating', 'refreshed', 'stale'];

/**
 * Every stored shape, by version (roles review item 5, M-4): the key lists the parsers accept. Any change to a stored shape
 * bumps `v` and keeps a reader for every earlier `v`; a test pins these lists and parses a fixture of each earlier `v`.
 * Today there is `v: 1` only. (The destination's `warehouseId` joined it at `v: 1` before this ran outside tests.)
 */
export const STORED_SHAPES = {
  1: {
    entry: ['v', 'key', 'item', 'source', 'unit', 'figureAtOpen', 'sends', 'state', 'unansweredEver', 'announced'],
    item: ['id', 'sku'],
    source: ['id', 'code', 'warehouseName'],
    send: ['destination', 'quantity', 'noteSent', 'at'],
    destination: ['id', 'code', 'warehouseId', 'warehouseName', 'kind'],
    lastMove: ['v', 'kind', 'itemId', 'sku', 'sourceId', 'sourceCode', 'destinationId', 'destinationCode', 'quantity', 'unit', 'afterUnanswered', 'rowsReadIdAtRecord', 'phase', 'spokeRecorded', 'spokeFigures'],
    lastCount: ['v', 'kind', 'outcome', 'sku', 'locationCode', 'counted', 'was', 'change', 'unit', 'unreachable', 'rowsReadIdAtRecord', 'resaid'],
  },
} as const;
const V1 = STORED_SHAPES[1];
const COUNT_OUTCOMES: readonly string[] = ['unsure', 'matches', 'matchesAfterUnanswered', 'recorded', 'recordedAfterUnanswered'];

const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const isText = (x: unknown): x is string => typeof x === 'string';
const isId = (x: unknown): x is string => isText(x) && isRecordId(x);
const isFlag = (x: unknown): x is boolean => typeof x === 'boolean';
const hasExactly = (o: Record<string, unknown>, names: readonly string[]) => Object.keys(o).length === names.length && names.every((n) => Object.hasOwn(o, n));

function destinationOf(x: unknown): MoveDestination | null {
  if (!isObject(x) || !hasExactly(x, V1.destination)) return null;
  const { id, code, warehouseId, warehouseName, kind } = x;
  return isId(id) && isText(code) && isId(warehouseId) && isText(warehouseName) && isText(kind) ? { id, code, warehouseId, warehouseName, kind } : null;
}

function sendOf(x: unknown): MoveSend | null {
  if (!isObject(x) || !hasExactly(x, V1.send)) return null;
  const destination = destinationOf(x.destination);
  const { quantity, noteSent, at } = x;
  return destination !== null && isText(quantity) && isFlag(noteSent) && isText(at) ? { destination, quantity, noteSent, at } : null;
}

/**
 * A stored entry, exactly as written, or null: a value of any other shape is dropped (only tampering can make one). Dispatched
 * on `v`: a reader per version ever written outside tests (`STORED_SHAPES`).
 */
export function parsePendingMove(x: unknown): PendingMove | null {
  return isObject(x) && x.v === 1 ? pendingMoveV1(x) : null;
}

function pendingMoveV1(x: Record<string, unknown>): PendingMove | null {
  if (!hasExactly(x, V1.entry)) return null;
  const { v, key, item, source, unit, figureAtOpen, sends, state, unansweredEver, announced } = x;
  if (v !== 1 || !(key === null || isId(key)) || !isObject(item) || !isObject(source) || !Array.isArray(sends)) return null;
  if (!hasExactly(item, V1.item) || !isId(item.id) || !isText(item.sku)) return null;
  if (!hasExactly(source, V1.source) || !isId(source.id) || !isText(source.code) || !isText(source.warehouseName)) return null;
  if (!(unit === null || isText(unit)) || !isText(figureAtOpen) || !DECIMAL.test(figureAtOpen)) return null;
  if (!isText(state) || !STATES.includes(state) || !isFlag(unansweredEver) || !isFlag(announced)) return null;
  const parsed: MoveSend[] = [];
  for (const s of sends) {
    const one = sendOf(s);
    if (one === null) return null;
    parsed.push(one);
  }
  return {
    v: 1,
    key,
    item: { id: item.id, sku: item.sku },
    source: { id: source.id, code: source.code, warehouseName: source.warehouseName },
    unit,
    figureAtOpen,
    sends: parsed,
    state: state as PendingMove['state'],
    unansweredEver,
    announced,
  };
}

/** A stored last-move record, exactly as written, or null (dispatched on `v`). */
export function parseLastMove(x: unknown): LastMove | null {
  return isObject(x) && x.v === 1 ? lastMoveV1(x) : null;
}

function lastMoveV1(r: Record<string, unknown>): LastMove | null {
  if (!hasExactly(r, V1.lastMove)) return null;
  if (r.v !== 1 || r.kind !== 'move') return null;
  if (!isId(r.itemId) || !isText(r.sku) || !isId(r.sourceId) || !isText(r.sourceCode) || !isId(r.destinationId) || !isText(r.destinationCode)) return null;
  if (!isText(r.quantity) || !SIGNED_DECIMAL.test(r.quantity) || !(r.unit === null || isText(r.unit)) || !isFlag(r.afterUnanswered)) return null;
  if (!(r.rowsReadIdAtRecord === null || isText(r.rowsReadIdAtRecord)) || !isText(r.phase) || !PHASES.includes(r.phase) || !isFlag(r.spokeRecorded) || !isFlag(r.spokeFigures)) return null;
  return {
    v: 1,
    kind: 'move',
    itemId: r.itemId,
    sku: r.sku,
    sourceId: r.sourceId,
    sourceCode: r.sourceCode,
    destinationId: r.destinationId,
    destinationCode: r.destinationCode,
    quantity: r.quantity,
    unit: r.unit,
    afterUnanswered: r.afterUnanswered,
    rowsReadIdAtRecord: r.rowsReadIdAtRecord,
    phase: r.phase as LastMove['phase'],
    spokeRecorded: r.spokeRecorded,
    spokeFigures: r.spokeFigures,
  };
}

const decimalOrNull = (x: unknown): x is string | null => x === null || (isText(x) && DECIMAL.test(x));
const signedOrNull = (x: unknown): x is string | null => x === null || (isText(x) && SIGNED_DECIMAL.test(x));

/** A stored last-count record, exactly as written, or null (dispatched on `v`). No field holds a sentence (roles review item 6). */
export function parseLastCount(x: unknown): LastCount | null {
  return isObject(x) && x.v === 1 ? lastCountV1(x) : null;
}

function lastCountV1(r: Record<string, unknown>): LastCount | null {
  if (!hasExactly(r, V1.lastCount) || r.kind !== 'count' || !isText(r.outcome) || !COUNT_OUTCOMES.includes(r.outcome)) return null;
  if (!isText(r.sku) || !isText(r.locationCode) || !decimalOrNull(r.counted) || !decimalOrNull(r.was) || !signedOrNull(r.change) || !(r.unit === null || isText(r.unit))) return null;
  if (!isFlag(r.unreachable) || !(r.rowsReadIdAtRecord === null || isText(r.rowsReadIdAtRecord)) || !isFlag(r.resaid)) return null;
  return {
    v: 1,
    kind: 'count',
    outcome: r.outcome as CountOutcomeKind,
    sku: r.sku,
    locationCode: r.locationCode,
    counted: r.counted,
    was: r.was,
    change: r.change,
    unit: r.unit,
    unreachable: r.unreachable,
    rowsReadIdAtRecord: r.rowsReadIdAtRecord,
    resaid: r.resaid,
  };
}

function readJson(text: string | null): unknown {
  if (text === null) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/** A store held in this object only (no usable viewer id): this document, this instance. */
function documentOnly(): TabStore {
  const values = new Map<string, string>();
  return {
    get: (k) => values.get(k) ?? null,
    set: (k, v) => void values.set(k, v),
    remove: (k) => void values.delete(k),
    keys: (prefix) => [...values.keys()].filter((k) => k.startsWith(prefix)),
    persistent: () => false,
  };
}

/**
 * The pending moves of one viewer. `viewerId` must be a record id: with any other value (the served id was missing) the
 * entries are kept in this object only and `kept` is false (final RED L-10). `store` is injected in tests.
 */
export function pendingMoves(viewerId: string, store: TabStore = tabStore()): PendingMoves {
  const usable = isRecordId(viewerId);
  const backing = usable ? store : documentOnly();
  const scope = usable ? viewerId : 'none';
  const entryKey = (itemId: string, sourceId: string) => {
    if (!isRecordId(itemId) || !isRecordId(sourceId)) throw new Error('A pending move is kept only for record ids.');
    return `${MOVE}${scope}.${itemId}.${sourceId}`;
  };
  const lastKey = `${LAST}${scope}`;
  const read = (itemId: string, sourceId: string): PendingMove | null => {
    const found = parsePendingMove(readJson(backing.get(entryKey(itemId, sourceId))));
    // An entry is kept under its own item and source only; one that names another pair is not trusted.
    return found !== null && found.item.id === itemId && found.source.id === sourceId ? found : null;
  };
  const write = (move: PendingMove) => backing.set(entryKey(move.item.id, move.source.id), JSON.stringify(move));
  const clear = (itemId: string, sourceId: string) => backing.remove(entryKey(itemId, sourceId));
  return {
    // Read only when asked (after mount): working it out writes a probe to the tab (roles review item 3).
    get kept() {
      return usable && backing.persistent();
    },
    read,
    write,
    clear,
    list() {
      const out: PendingMove[] = [];
      for (const k of backing.keys(`${MOVE}${scope}.`).sort()) {
        const [itemId = '', sourceId = ''] = k.slice(`${MOVE}${scope}.`.length).split('.');
        if (!isRecordId(itemId) || !isRecordId(sourceId)) continue;
        const one = read(itemId, sourceId);
        if (one !== null) out.push(one);
      }
      return out;
    },
    slot(itemId, sourceId) {
      return {
        read: () => read(itemId, sourceId)?.key ?? null,
        write(key) {
          const now = read(itemId, sourceId);
          // The send writes its entry before it asks for the key (write-ahead), so the entry is there to hold it.
          if (now === null) throw new Error('A key is held only with its pending move.');
          write({ ...now, key });
        },
        clear: () => clear(itemId, sourceId),
      };
    },
    readLast() {
      const stored = readJson(backing.get(lastKey));
      return parseLastMove(stored) ?? parseLastCount(stored);
    },
    writeLast(last) {
      if (last === null) backing.remove(lastKey);
      else backing.set(lastKey, JSON.stringify(last));
    },
  };
}
