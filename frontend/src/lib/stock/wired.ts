import { STOCK_COUNT_REFUSAL } from '../api/stock';
import type { ApiCaller } from '../bff/apiCall';
import { ACTION_DEADLINES_MS, startDeadline } from '../bff/deadline';
import { heldKey } from '../bff/heldKey';
import { isRecordId } from '../bff/paths';
import { quantityChange } from '../format/quantity';
import type { Violation } from '../results';
import type { CountedError, NoteError, OnRecord, StockCountAction, StockCountResult, StockCounts } from './results';

// Stock ST-3a-1: Record count, the stock family's first write (`CreateStockAdjustment`). It sends what was counted and the
// version the form opened with; the server works out the change. A wrong version is refused before anything is written, so
// a count can never be applied twice or onto a figure the form did not show.

/**
 * The note sent when the count equals the figure the form opened with and no reason was written: there is no difference to
 * explain. It is never stored. An unchanged version means an unchanged figure, which the server answers as a match, and a
 * changed version is refused as stale.
 */
export const MATCHING_NOTE = 'Count matches the record.';

const COUNTED_ERRORS: Readonly<Record<string, CountedError>> = { required: 'empty', not_a_decimal: 'not-a-number', out_of_range: 'not-a-number', negative: 'negative' };
const NOTE_ERRORS: Readonly<Record<string, NoteError>> = { required: 'blank', blank: 'blank', too_long: 'too-long' };
const RECORD_POINTERS: readonly string[] = ['/inventory_item_id', '/storage_location_id'];

const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object';
const DECIMAL = /^-?\d{1,13}(?:\.\d{1,6})?$/;
const isZero = (decimal: string) => !/[1-9]/.test(decimal);

/** The recorded movement's change, or null when the body is not a recorded count: a record id and a change that isn't zero. */
function changeOf(body: unknown): string | null {
  if (!isObject(body) || typeof body.id !== 'string' || !isRecordId(body.id)) return null;
  return typeof body.quantity === 'string' && DECIMAL.test(body.quantity) && !isZero(body.quantity) ? body.quantity : null;
}

/** The stock now on record, from a stale answer's `current`; null unless every part of it is what the server sends. */
function onRecordNow(current: unknown): OnRecord | null {
  if (!isObject(current)) return null;
  const { qty_on_hand: figure, version } = current;
  if (typeof figure !== 'string' || !DECIMAL.test(figure) || figure.startsWith('-')) return null;
  if (version === null) return isZero(figure) ? { figure, version } : null;
  return typeof version === 'number' && Number.isInteger(version) && version >= 1 ? { figure, version } : null;
}

/** A 422, by pointer and code only. A field the person can correct wins over anything else the answer names. */
function invalid(violations: readonly Violation[], afterUnanswered: boolean): StockCountResult {
  let counted: CountedError | null = null;
  let note: NoteError | null = null;
  let unknownRecord = false;
  for (const v of violations) {
    if (v.pointer === '/counted_quantity') counted ??= COUNTED_ERRORS[v.code] ?? null;
    else if (v.pointer === '/note') note ??= NOTE_ERRORS[v.code] ?? null;
    else if (RECORD_POINTERS.includes(v.pointer) && v.code === 'unknown_reference') unknownRecord = true;
  }
  if (counted !== null || note !== null) return { kind: 'invalid', counted, note, afterUnanswered };
  return unknownRecord ? { kind: 'unknown-record' } : { kind: 'refused', afterUnanswered };
}

/**
 * One item in one location, under ONE held Idempotency-Key: taken before the send, used up only by a well-formed 201 or a
 * 409 `idempotency-key-conflict`, and kept by every other answer, so a press after a lost answer replays, conflicts or runs
 * once. The lost answers are no connection, a 5xx, a 201 that is not a recorded count, and the answers this operation never
 * gives (404, 429, an expired key); they are remembered until the key is used up.
 */
function countAction(caller: ApiCaller, itemId: string, locationId: string, newKey: () => string): StockCountAction {
  const held = heldKey(newKey);
  let unanswered = false;
  const lost = (kind: 'unreachable' | 'server-error'): StockCountResult => {
    unanswered = true;
    return { kind };
  };
  /** The key is used up; says whether a press before this one had no answer. */
  const settle = (): boolean => {
    const before = unanswered;
    held.consumed();
    unanswered = false;
    return before;
  };
  return async ({ counted: typed, note, onRecord }): Promise<StockCountResult> => {
    const deadline = startDeadline(ACTION_DEADLINES_MS.stockCount);
    try {
      const counted = typed.trim();
      // With no row the server holds zero, so any other figure would be a correction, not a match.
      const matchesRecord = (onRecord.version !== null || isZero(onRecord.figure)) && quantityChange(onRecord.figure, counted) === '0';
      let r;
      try {
        r = await caller.call(
          'CreateStockAdjustment',
          {},
          {
            inventory_item_id: itemId,
            storage_location_id: locationId,
            counted_quantity: counted,
            version: onRecord.version,
            note: matchesRecord && note.trim() === '' ? MATCHING_NOTE : note,
          },
          { signal: deadline.signal, idempotencyKey: held.key() },
        );
      } catch {
        return lost('unreachable');
      }
      switch (r.kind) {
        case 'ok': {
          const change = changeOf(r.body);
          return change === null ? lost('server-error') : { kind: 'recorded', change, afterUnanswered: settle() };
        }
        case 'refused':
          if (r.problem === 'idempotency-key-conflict') {
            settle();
            return { kind: 'earlier-recorded' };
          }
          if (r.problem === 'stale-record') return { kind: 'stale', now: onRecordNow(r.current) };
          if (r.violations !== undefined) return invalid(r.violations, unanswered);
          if (r.rule === STOCK_COUNT_REFUSAL.matches) return { kind: 'matches', afterUnanswered: unanswered };
          if (r.message === '') return { kind: 'refused', afterUnanswered: unanswered };
          switch (r.rule) {
            case STOCK_COUNT_REFUSAL.itemArchived:
            case STOCK_COUNT_REFUSAL.warehouseArchived:
            case STOCK_COUNT_REFUSAL.locationArchived:
              return { kind: 'archived', message: r.message };
            default:
              // The two owner-only rules, a busy record, and any rule added later: another figure or another try may pass.
              return { kind: 'served', message: r.message };
          }
        case 'forbidden':
          return { kind: 'forbidden', afterUnanswered: unanswered };
        case 'session-ended':
          return { kind: 'session-ended' };
        case 'unreachable':
          return lost('unreachable');
        default:
          return lost('server-error');
      }
    } finally {
      deadline.cancel();
    }
  };
}

/**
 * Record count for a whole view: one action per item and location, made on first use and kept, so closing and reopening a
 * row's form keeps its key, and an unanswered count of one row never touches another. The view creates this once.
 */
export function stockCounts(caller: ApiCaller, newKey: () => string = () => crypto.randomUUID()): StockCounts {
  const actions = new Map<string, StockCountAction>();
  return (itemId, locationId) => {
    const pair = `${itemId} ${locationId}`;
    const known = actions.get(pair);
    if (known !== undefined) return known;
    const action = countAction(caller, itemId, locationId, newKey);
    actions.set(pair, action);
    return action;
  };
}
