import type { Marker } from './marker';
import type { ServerError, SessionEnded, Unreachable } from '../results';

// Stock ST-3a-1: what Record count takes and what it answers. The union is closed, so the form that shows it needs no
// network logic and no served code. Nothing here renders: sentences are the copy file's, except the server's own sentence
// in `served` and `archived`, which is shown as sent.

/**
 * The stock a count is made against: a decimal string as served, and the version it was read at. `version` is null where
 * the location has no row for the item, and the figure is then zero.
 */
export interface OnRecord {
  readonly figure: string;
  readonly version: number | null;
}

/** One press of Record count. `counted` and `note` are as typed; `onRecord` is what the form opened with, never a later read. */
export interface CountEntry {
  readonly counted: string;
  readonly note: string;
  readonly onRecord: OnRecord;
}

/** What is wrong with Counted: nothing entered, not a number the server can hold, or below zero. */
export type CountedError = 'empty' | 'not-a-number' | 'negative';
/** What is wrong with Note. */
export type NoteError = 'blank' | MoveNoteError;
/** What a 422 says is wrong with a move's note, which may be left empty. */
export type MoveNoteError = 'too-long' | 'characters';

/**
 * Every answer of Record count.
 *
 * - `recorded`: the stock was corrected; `change` is the served signed difference. `afterUnanswered`: an earlier press got no
 *   answer, so this may be that press's movement and the location may hold another figure by now.
 * - `matches`: the count equals the record. `afterUnanswered`: the earlier press may still be recorded, so "nothing was
 *   recorded" can't be promised.
 * - `stale`: the record moved since the form opened. `now` is null when the answer didn't say what it is (never a guess).
 * - `earlier-recorded`: an earlier press was recorded, so this one wasn't.
 * - `served`: a refusal another entry or another try can pass. `archived`: nothing in the form can succeed.
 * - `invalid`: the fields to mark. At least one is set.
 * - `unknown-record`: the item or the location isn't in this workspace. `refused`: any other refusal, said in general words.
 * - `unreachable` and `server-error`: it can't be told whether the count was recorded.
 *
 * `afterUnanswered` on `invalid`, `refused` and `forbidden`: an earlier press got no answer, and the server checks the
 * permission and the body before it looks for that press, so it may be recorded all the same. Never call it not recorded.
 * The other refusals come after that look, so the earlier press was not recorded when they were answered.
 */
export type StockCountResult =
  | { readonly kind: 'recorded'; readonly change: string; readonly afterUnanswered: boolean }
  | { readonly kind: 'matches'; readonly afterUnanswered: boolean }
  | { readonly kind: 'stale'; readonly now: OnRecord | null }
  | { readonly kind: 'earlier-recorded' }
  | { readonly kind: 'served'; readonly message: string }
  | { readonly kind: 'archived'; readonly message: string }
  | { readonly kind: 'invalid'; readonly counted: CountedError | null; readonly note: NoteError | null; readonly afterUnanswered: boolean }
  | { readonly kind: 'unknown-record' }
  | { readonly kind: 'refused'; readonly afterUnanswered: boolean }
  | { readonly kind: 'forbidden'; readonly afterUnanswered: boolean }
  | SessionEnded
  | Unreachable
  | ServerError;

/** Record count for one item in one location. */
export type StockCountAction = (entry: CountEntry) => Promise<StockCountResult>;
/** The one action for an item and a location; asking again gives the same one. */
export type StockCounts = (itemId: string, locationId: string) => StockCountAction;

// Stock ST-3c-1 (stock-st3c-design.md Revision 1, as fixed by stock-st3c-final-red.md): what Move takes and answers.

/** A destination as the choice showed it: id, code, its warehouse (id, for Change the move, and name) and its served kind. */
export interface MoveDestination {
  readonly id: string;
  readonly code: string;
  readonly warehouseId: string;
  readonly warehouseName: string;
  readonly kind: string;
}

/** What the form showed when it opened: kept with the pending move, so a notice or a reload can say what was sent. */
export interface MoveShown {
  readonly sku: string;
  readonly sourceCode: string;
  readonly sourceWarehouse: string;
  readonly unit: string | null;
  /** The source's on-hand when the form opened, as served. Never computed, never compared for the person. */
  readonly figureAtOpen: string;
}

/** One press of Move stock. `quantity` and `note` are as typed (`note` '' = none). */
export interface MoveEntry {
  readonly destination: MoveDestination;
  readonly quantity: string;
  readonly note: string;
  readonly shown: MoveShown;
  /** The page render the rows were read in (Revision 1 §7); null when that render read none. */
  readonly rowsReadId: string | null;
}

/** One body sent under a pending move's key, in order. The note's text is never kept: only whether one was sent. */
export interface MoveSend {
  readonly destination: MoveDestination;
  readonly quantity: string;
  readonly noteSent: boolean;
  /** When it was sent, by the client's clock: for display only, never compared. */
  readonly at: string;
}

/**
 * A person's pending move for one item from one location (Revision 1 §2.2; final RED H-A, M-B). `key` is held across every
 * press until a well-formed 201 or a key conflict. `state`:
 * - `unanswered`: the last send got no answer (or is still out);
 * - `answered`: the last send was refused after the server looked for the key, which then held no record;
 * - `dropped`: the person chose Don't make this move. The key is kept, `sends` is empty and the move is off the notice;
 *   the next Move opens the empty form and sends under the kept key;
 * - `idle`: the key is held but nothing sent under it is pending (every send was refused before the server looked).
 * `unansweredEver`: some send under this key ended with no answer (or the move was dropped); it is never set back.
 */
export interface PendingMove {
  readonly v: 1;
  readonly key: string | null;
  readonly item: { readonly id: string; readonly sku: string };
  readonly source: { readonly id: string; readonly code: string; readonly warehouseName: string };
  readonly unit: string | null;
  readonly figureAtOpen: string;
  readonly sends: readonly MoveSend[];
  readonly state: 'unanswered' | 'answered' | 'dropped' | 'idle';
  readonly unansweredEver: boolean;
  readonly announced: boolean;
}

/**
 * The last stock outcome said on `/stock` (Revision 1 §7; final RED M-A, L-5): written before any refresh, kept in the tab
 * until the figures were refreshed and both lines were said. `phase`: the figures are being read again, were read again
 * (a render with another non-null `rowsReadId`), or the read failed (`rowsReadId` null).
 */
export interface LastMove {
  readonly v: 1;
  readonly kind: 'move';
  readonly itemId: string;
  readonly sku: string;
  readonly sourceId: string;
  readonly sourceCode: string;
  readonly destinationId: string;
  readonly destinationCode: string;
  readonly quantity: string;
  readonly unit: string | null;
  readonly afterUnanswered: boolean;
  readonly rowsReadIdAtRecord: string | null;
  readonly phase: 'updating' | 'refreshed' | 'stale';
  readonly spokeRecorded: boolean;
  readonly spokeFigures: boolean;
}

/** Which count sentence was said: recorded or matches (each plain, or after a lost answer), or can't tell. */
export type CountOutcomeKind = 'unsure' | 'matches' | 'matchesAfterUnanswered' | 'recorded' | 'recordedAfterUnanswered';

/**
 * Stock ST-3c-2 (stock-st3c-final-red.md item 13; ST3-R1; roles review item 6): the last count outcome said on `/stock`, kept in
 * the same record as a move's, written before any refresh so it is said again once if the view goes away. Structured, never a
 * sentence: the words are rendered from the copy when it is read back. The figures are raw, never rendered (roles final RED
 * L-1): `counted` as typed and `was` as served (each a plain decimal), `change` as served (signed); each null where the outcome
 * has none. `unreachable`: the form closed after a press got no answer for lack of a connection, so the page was not read
 * again. `resaid`: said again already.
 */
export interface LastCount {
  readonly v: 1;
  readonly kind: 'count';
  readonly outcome: CountOutcomeKind;
  readonly sku: string;
  readonly locationCode: string;
  readonly counted: string | null;
  readonly was: string | null;
  readonly change: string | null;
  readonly unit: string | null;
  readonly unreachable: boolean;
  readonly rowsReadIdAtRecord: string | null;
  readonly resaid: boolean;
}

/** The last stock outcome said on `/stock`: a move's or a count's. */
export type LastOutcome = LastMove | LastCount;

/** What is wrong with Quantity: nothing entered, not a number, more digits than a quantity holds, or not above zero. */
export type MoveQuantityError = 'empty' | 'not-a-number' | 'too-large' | 'not-positive';

/**
 * Every answer of Move stock. `afterUnanswered` (final RED M-B): some earlier send under this key ended with no answer, so
 * it may still be recorded; never say "not moved" when it is set.
 *
 * - `moved`: recorded once; the last-move record is written and the pending move cleared.
 * - `earlier-recorded`: an earlier send under this key was recorded, so this one wasn't; the pending move is cleared, and so is an older last move of the item.
 * - `served`: refused after the key lookup with a sentence that another entry or another try may pass. `rule` is the
 *   served rule (the shortage refreshes the page).
 * - `item-archived`: nothing in the form can pass. `place-archived`: another destination may.
 * - `destination-unknown`: the destination is not in this workspace any more. `unknown-record`: the item or the source.
 * - `invalid`: before the lookup; the fields to mark (at least one set).
 * - `refused`: any other refusal, in general words. `beforeLookup`: refused before the server looked for the key (a 422 whose
 *   fields none of the others name), so the pending move's state is unchanged and an earlier answer is not this one's.
 * - `unreachable`, `server-error`: no answer; it can't be told whether the move was recorded.
 */
export type StockMoveResult =
  | { readonly kind: 'moved'; readonly afterUnanswered: boolean }
  | { readonly kind: 'earlier-recorded' }
  | { readonly kind: 'served'; readonly rule: string; readonly message: string; readonly afterUnanswered: boolean }
  | { readonly kind: 'item-archived'; readonly message: string; readonly afterUnanswered: boolean }
  | { readonly kind: 'place-archived'; readonly message: string; readonly afterUnanswered: boolean }
  | { readonly kind: 'destination-unknown'; readonly afterUnanswered: boolean }
  | { readonly kind: 'unknown-record'; readonly afterUnanswered: boolean }
  | {
      readonly kind: 'invalid';
      readonly quantity: MoveQuantityError | null;
      readonly note: MoveNoteError | null;
      readonly destination: 'same-as-source' | null;
      readonly afterUnanswered: boolean;
    }
  | { readonly kind: 'refused'; readonly afterUnanswered: boolean; readonly beforeLookup: boolean }
  | { readonly kind: 'forbidden'; readonly afterUnanswered: boolean }
  | SessionEnded
  | Unreachable
  | ServerError;

/** Move for one item from one location: its pending move, if any, lives in the tab store, never in this object. */
export interface StockMoveAction {
  /** One press. Sends the entry under the held key; an entry equal to the last send is not listed twice. */
  send(entry: MoveEntry): Promise<StockMoveResult>;
  /** The pending move for this item and source, as stored now. */
  pending(): PendingMove | null;
  /** Don't make this move (final RED H-A): offered only when `pending().state` is `answered`. Keeps the key. */
  drop(): void;
}
/** The one action for an item and a source location. */
export type StockMoves = (itemId: string, sourceId: string) => StockMoveAction;

/**
 * Stock ST-3c-2 (final RED L-2): one figure a `/stock` render read, with its location's marker, for Move's preview and its
 * outcome line. Keyed by `figureKey(itemId, locationId)`.
 */
export interface StockFigure {
  readonly qty: string;
  readonly marker: Marker;
}
export type StockFigures = Readonly<Record<string, StockFigure>>;
export const figureKey = (itemId: string, locationId: string): string => `${itemId}:${locationId}`;
