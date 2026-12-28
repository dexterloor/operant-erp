import { STOCK_COUNT_REFUSAL, STOCK_MOVE_REFUSAL } from '../api/stock';
import type { ApiCaller } from '../bff/apiCall';
import { ACTION_DEADLINES_MS, startDeadline } from '../bff/deadline';
import { heldKey } from '../bff/heldKey';
import { isRecordId } from '../bff/paths';
import { quantityChange } from '../format/quantity';
import type { Refused, Violation } from '../results';
import type { PendingMoves } from './pendingMoves';
import type { CountedError, MoveEntry, MoveNoteError, MoveQuantityError, MoveSend, NoteError, OnRecord, PendingMove, StockCountAction, StockCountResult, StockCounts, StockMoveAction, StockMoveResult, StockMoves } from './results';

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
// A null character is refused before the operation reads the note, under a code of its own (`invalid_format`). It is one of the
// characters the note's sentence is about.
const NOTE_ERRORS: Readonly<Record<string, NoteError>> = { required: 'blank', blank: 'blank', too_long: 'too-long', invalid_character: 'characters', invalid_format: 'characters' };
const MOVE_NOTE_ERRORS: Readonly<Record<string, MoveNoteError>> = { too_long: 'too-long', invalid_character: 'characters', invalid_format: 'characters' };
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

// ---------------------------------------------------------------------------------------------------------------------
// Stock ST-3c-1: Move (`CreateStockTransfer`), stock-st3c-design.md Revision 1 as fixed by stock-st3c-final-red.md. A move has
// no version, so a new key with the same body moves the stock again: the only thing that stops a double move is the key,
// held until a definitive answer. The key and every body sent under it live in the tab store (`pendingMoves`), written
// before the request goes out, so a closed dialog, a changed view, a failed refresh or a reload keeps them.
// ---------------------------------------------------------------------------------------------------------------------

const MOVE_QUANTITY_ERRORS: Readonly<Record<string, MoveQuantityError>> = { required: 'empty', not_a_decimal: 'not-a-number', out_of_range: 'too-large', not_positive: 'not-positive' };
/** The 422s answered after the key lookup (the record ids); every other 422 comes before it. */
const ITEM_OR_SOURCE = ['/inventory_item_id', '/source_storage_location_id'];
const DESTINATION = '/destination_storage_location_id';

/**
 * The served out leg, when it is the move that was sent: a record id, reason `transfer_out`, the item and the source sent,
 * and a negative quantity equal to the one sent however each is written (the column comes back as `-5.000000`).
 */
function isRecordedMove(body: unknown, itemId: string, sourceId: string, sent: string): boolean {
  if (!isObject(body) || typeof body.id !== 'string' || !isRecordId(body.id) || body.reason !== 'transfer_out') return false;
  const { inventory_item: item, storage_location: place, quantity } = body;
  if (!isObject(item) || item.id !== itemId || !isObject(place) || place.id !== sourceId) return false;
  if (typeof quantity !== 'string' || !DECIMAL.test(quantity) || !quantity.startsWith('-')) return false;
  return quantityChange(sent, quantity.slice(1)) === '0';
}

const sameSend = (a: MoveSend, b: MoveSend) => a.destination.id === b.destination.id && a.quantity === b.quantity && a.noteSent === b.noteSent;

/**
 * Move for one item from one source location. The key is held through `heldKey` backed by the pending move's slot, so it is
 * read from the store on every press: two actions over one store always agree, and a fresh action after a reload sends the
 * stored key. Used up only by a well-formed 201 or a 409 `idempotency-key-conflict`.
 */
function moveAction(caller: ApiCaller, store: PendingMoves, itemId: string, sourceId: string, newKey: () => string): StockMoveAction {
  const held = heldKey(newKey, store.slot(itemId, sourceId));
  let inFlight = false;
  return {
    pending: () => store.read(itemId, sourceId),
    drop() {
      const now = store.read(itemId, sourceId);
      if (now === null || now.state !== 'answered') return;
      // Final RED H-A: the key is kept, so an earlier request still running at the server can land at most once.
      // Commit RED L-2: whether an earlier send got no answer is kept as it was (a plain refusal leaves it false).
      store.write({ ...now, sends: [], state: 'dropped', unansweredEver: now.unansweredEver, announced: false });
    },
    send: async (entry: MoveEntry): Promise<StockMoveResult> => {
      // Commit RED L-3: one send at a time per item and source; a second while one is out is a programming error (the screen
      // waits on the first).
      if (inFlight) throw new Error('A move for this item and source is already being sent.');
      inFlight = true;
      try {
        return await sendOnce(entry);
      } finally {
        inFlight = false;
      }
    },
  };

  async function sendOnce(entry: MoveEntry): Promise<StockMoveResult> {
    {
      const quantity = entry.quantity.trim();
      const noteText = entry.note.trim() === '' ? null : entry.note;
      const sendNow: MoveSend = { destination: entry.destination, quantity, noteSent: noteText !== null, at: new Date().toISOString() };
      const before = store.read(itemId, sourceId);
      const last = before?.sends[before.sends.length - 1];
      // Write-ahead: the send is listed and the move marked unanswered before the request exists.
      const out: PendingMove = {
        v: 1,
        key: before?.key ?? null,
        item: { id: itemId, sku: entry.shown.sku },
        source: { id: sourceId, code: entry.shown.sourceCode, warehouseName: entry.shown.sourceWarehouse },
        unit: entry.shown.unit,
        // One figure per run of sends (roles final RED M-1 F-1): the figure when the move was started. A run starts when no
        // send is listed (a new entry, or after Don't make this move or a refusal before the lookup emptied the list).
        figureAtOpen: before !== null && before.sends.length > 0 ? before.figureAtOpen : entry.shown.figureAtOpen,
        sends: last !== undefined && sameSend(last, sendNow) ? before!.sends : [...(before?.sends ?? []), sendNow],
        state: 'unanswered',
        unansweredEver: true,
        announced: before?.announced ?? false,
      };
      store.write(out);
      // Commit RED L-1: the key is taken (minted and stored) before the network try, so a store that can't hold it is a thrown
      // error, never a lost answer about a request that was never sent. The call below reads the same key back from the slot.
      held.key();
      const earlierUnanswered = before?.unansweredEver ?? false;
      /** Answered after the key lookup: the key held no record then. */
      const answered = () => {
        const now = store.read(itemId, sourceId);
        if (now !== null) store.write({ ...now, state: 'answered', unansweredEver: earlierUnanswered });
      };
      /** Answered before the key lookup, or not at all by the server: the pending move goes back to what it was. */
      const unchanged = () => {
        const now = store.read(itemId, sourceId);
        if (now === null) return;
        if (before === null) store.write({ ...now, sends: [], state: 'idle', unansweredEver: false });
        else store.write({ ...before, key: now.key });
      };
      /**
       * An earlier press was recorded, and the answer doesn't say which. The last move said of this item is an older one, so
       * the page would name it beside figures that already count the new one (ST3-R5): it is forgotten. Another item's stays.
       */
      const earlierRecorded = () => {
        const said = store.readLast();
        if (said !== null && said.kind === 'move' && said.itemId === itemId) store.writeLast(null);
        held.consumed();
      };
      const lost = (kind: 'unreachable' | 'server-error'): StockMoveResult => ({ kind });
      const deadline = startDeadline(ACTION_DEADLINES_MS.stockMove);
      try {
        let r;
        try {
          r = await caller.call(
            'CreateStockTransfer',
            {},
            {
              inventory_item_id: itemId,
              source_storage_location_id: sourceId,
              destination_storage_location_id: entry.destination.id,
              quantity,
              note: noteText,
            },
            { signal: deadline.signal, idempotencyKey: held.key() },
          );
        } catch {
          return lost('unreachable');
        }
        switch (r.kind) {
          case 'ok': {
            if (!isRecordedMove(r.body, itemId, sourceId, quantity)) return lost('server-error');
            // Revision 1 §7 step 1: the outcome is kept before the pending move goes, so the move is never left unsaid.
            store.writeLast({
              v: 1,
              kind: 'move',
              itemId,
              sku: entry.shown.sku,
              sourceId,
              sourceCode: entry.shown.sourceCode,
              destinationId: entry.destination.id,
              destinationCode: entry.destination.code,
              quantity,
              unit: entry.shown.unit,
              afterUnanswered: earlierUnanswered,
              rowsReadIdAtRecord: entry.rowsReadId,
              phase: 'updating',
              spokeRecorded: false,
              spokeFigures: false,
            });
            held.consumed();
            return { kind: 'moved', afterUnanswered: earlierUnanswered };
          }
          case 'refused':
            return moveRefusal(r, { answered, unchanged, earlierRecorded }, earlierUnanswered);
          case 'forbidden':
            unchanged();
            return { kind: 'forbidden', afterUnanswered: earlierUnanswered };
          case 'session-ended':
            unchanged();
            return { kind: 'session-ended' };
          case 'unreachable':
            return lost('unreachable');
          default:
            return lost('server-error');
        }
      } finally {
        deadline.cancel();
      }
    }
  }
}

/** A refused move, by problem, pointer, code and rule; never by the served text. */
function moveRefusal(r: Refused, then: { answered(): void; unchanged(): void; earlierRecorded(): void }, afterUnanswered: boolean): StockMoveResult {
  if (r.problem === 'idempotency-key-conflict') {
    then.earlierRecorded();
    return { kind: 'earlier-recorded' };
  }
  if (r.violations !== undefined) {
    const v = r.violations;
    if (v.length > 0 && v.every((x) => x.code === 'unknown_reference' && (ITEM_OR_SOURCE.includes(x.pointer) || x.pointer === DESTINATION))) {
      then.answered();
      return v.some((x) => ITEM_OR_SOURCE.includes(x.pointer)) ? { kind: 'unknown-record', afterUnanswered } : { kind: 'destination-unknown', afterUnanswered };
    }
    then.unchanged();
    let quantity: MoveQuantityError | null = null;
    let note: MoveNoteError | null = null;
    let destination: 'same-as-source' | null = null;
    for (const x of v) {
      if (x.pointer === '/quantity') quantity ??= MOVE_QUANTITY_ERRORS[x.code] ?? null;
      else if (x.pointer === '/note') note ??= MOVE_NOTE_ERRORS[x.code] ?? null;
      else if (x.pointer === DESTINATION && x.code === 'same_as_source') destination = 'same-as-source';
    }
    if (quantity !== null || note !== null || destination !== null) return { kind: 'invalid', quantity, note, destination, afterUnanswered };
    return { kind: 'refused', afterUnanswered, beforeLookup: true };
  }
  // Every 409 rule comes after the key lookup.
  then.answered();
  if (r.message === '') return { kind: 'refused', afterUnanswered, beforeLookup: false };
  switch (r.rule) {
    case STOCK_MOVE_REFUSAL.itemArchived:
      return { kind: 'item-archived', message: r.message, afterUnanswered };
    case STOCK_MOVE_REFUSAL.warehouseArchived:
    case STOCK_MOVE_REFUSAL.locationArchived:
      return { kind: 'place-archived', message: r.message, afterUnanswered };
    default:
      // The shortage, the overflow, the owner-only release, a busy record, and any rule added later.
      return { kind: 'served', rule: r.rule, message: r.message, afterUnanswered };
  }
}

/**
 * Move for the whole /stock page: one action per item and source, made on first use and kept. The pending moves themselves
 * are in `store`, so a second instance over the same store (another view, a remount) agrees with this one.
 */
export function stockMoves(caller: ApiCaller, store: PendingMoves, newKey: () => string = () => crypto.randomUUID()): StockMoves {
  const actions = new Map<string, StockMoveAction>();
  return (itemId, sourceId) => {
    const pair = `${itemId} ${sourceId}`;
    const known = actions.get(pair);
    if (known !== undefined) return known;
    const action = moveAction(caller, store, itemId, sourceId, newKey);
    actions.set(pair, action);
    return action;
  };
}
