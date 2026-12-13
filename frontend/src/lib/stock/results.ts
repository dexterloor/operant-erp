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
export type NoteError = 'blank' | 'too-long';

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
