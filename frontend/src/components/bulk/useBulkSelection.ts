'use client';

import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { initialSelection, keyIn, reduceSelection, selectedIn, type SelectionAction, type SelectionState } from '@/lib/bulk/selection';
import type { BulkMode, BulkRunAction } from '@/lib/bulk/results';
import type { BulkNouns } from '@/copy/bulk';
import { useLiveRegion, type LiveRegionHandle } from '@/components/ui/LiveRegion';

/** What every list with ticks gives. */
interface BulkRows<T> {
  /** The viewer holds the permission the bar's action needs (delete's is also the restore's). False: no column, no bar, no space kept. */
  offered: boolean;
  /** What names a row's checkbox ("Select …"): its first column, or more where that isn't unique. */
  firstColumn: (item: T) => string;
}

/**
 * What a list gives to offer bulk delete and restore on its rows. The words come from the list's own copy; the gate, the
 * cap and the run from the generated surface.
 */
export interface BulkArchiveOption<T> extends BulkRows<T> {
  bar?: undefined;
  nouns: BulkNouns;
  /** The most rows one run may carry, as served. */
  maxMembers: number;
  run: (mode: BulkMode) => BulkRunAction;
  /** One sentence in the Delete dialog: what stops working until they're restored. */
  deleteEffect?: string;
  /** One sentence after a restore that left some out: what can still be done about them. */
  restoreNote?: string;
}

/** What a list's own bar is handed. */
export interface BulkBarView<T> {
  bulk: BulkSelection;
  /** Every row the list has loaded, also those a search box hides. */
  items: readonly T[];
  /** The list is reading: its action waits. */
  listBusy: boolean;
  /** Reads the list again, after a run or a lost answer. Every tick goes with it. */
  onReread: () => void;
  /** The list's `<h1>`: where focus goes when the bar goes. */
  fallbackFocusRef: RefObject<HTMLElement | null>;
}

/** A list whose ticks do something else, with a bar of its own. The live view only: the Archived view has no column. */
export interface BulkBarOption<T> extends BulkRows<T> {
  /** Rendered in the bar's place while `offered`, whatever is ticked, so a dialog it opened outlives the ticks. */
  bar: (v: BulkBarView<T>) => ReactNode;
}

export type BulkOption<T> = BulkArchiveOption<T> | BulkBarOption<T>;

/** A banner in the list's banner zone (bulk Restore's refusals and interruptions; R1-8's Already sent). */
export interface BulkNotice {
  /** A new id is a new banner: when `focus` is set, focus moves to its heading once per id. */
  id: number;
  heading: string;
  body: ReactNode;
  /**
   * R1-1: a banner whose heading takes focus carries no live role. R1-8's Already sent does not take focus (the bar
   * goes, so focus goes to the list's `<h1>`, R1-9), so it keeps ST-3's alert role.
   */
  focus: boolean;
  /** Danger for a refusal or interruption; info for R1-8's Already sent (nothing went wrong this time). */
  tone: 'danger' | 'info';
  /**
   * The scope the banner is about: it isn't shown in another one, so "Press Restore to try again" never stands over a view
   * without Restore. `null`: about no rows on screen, so it's shown in any scope until the next tick, run or move.
   */
  scopeKey: string | null;
}

export interface UseBulkSelectionOptions {
  /**
   * This page and this view, as one string (round-6 §2c; ux-copy Rev 3 item 4): the cursor (Newer/Older), the segment,
   * the filters, the search and the Archived view. A different key reads as an empty selection in the same render
   * (derived reset, RED M-8) — never cleared in an effect.
   */
  scopeKey: string;
  /**
   * Decided by the caller, never here: the viewer holds the list's delete permission (round-6 §2c: otherwise there is
   * no checkbox column at all, ST-4c) AND this view admits bulk (on orders only the Draft segment and the Archived view).
   * While false, the column and the bar render nothing.
   */
  offered: boolean;
  /** Mints an idempotency key. Default `crypto.randomUUID()`; tests pass a counter. */
  mintKey?: () => string;
}

export interface BulkSelection {
  offered: boolean;
  scopeKey: string;
  /** The selected ids in this scope (empty when the scope has just changed). */
  selected: readonly string[];
  count: number;
  isSelected: (id: string) => boolean;
  toggle: (id: string, next: boolean) => void;
  /** The header checkbox: exactly the rows on this page. */
  setPage: (pageIds: readonly string[], next: boolean) => void;
  clear: () => void;
  /** Clears only the selection a run was sent for (this scope, this key), never ticks made since. */
  clearIf: (scopeKey: string, key: string) => void;
  /**
   * Whether the selection on screen NOW is still the one submitted with this key. Read when an answer lands: the object a
   * run started from still says what it said at the press.
   */
  isCurrent: (scopeKey: string, key: string) => boolean;
  /** Whether the person has moved to another scope since `scopeKey` and ticked rows there. Read when an answer lands. */
  hasTicksElsewhere: (scopeKey: string) => boolean;
  /**
   * Revision 1 C-1 / RED H-3: the key to submit the current selection with — minted the first time it is submitted,
   * the same key on every re-run while the selection is unchanged, a new one after any change. Call it from the event
   * handler that submits, never in render.
   */
  submitKey: () => string;
  /** The always-mounted after-message region's state (RED M-6): the PARENT renders `<BulkResultMessage bulk={…}>`. */
  live: LiveRegionHandle;
  notice: BulkNotice | null;
  showNotice: (notice: Omit<BulkNotice, 'id'>) => void;
  clearNotice: () => void;
}

const defaultMint = () => crypto.randomUUID();
const NONE: readonly string[] = Object.freeze([]);

/**
 * The state of one list's bulk surface. Call it in the list component (the surface's parent), and render the column
 * (`BulkHeaderCheckbox`, `BulkRowCheckbox`), `BulkBar`, `BulkNotices` and `BulkResultMessage` from it. The after-message
 * region lives in `BulkResultMessage`, rendered by the parent outside the bar, so it is mounted empty from first render
 * and survives the bar going away when a run clears the selection (R4-4 L-2, RED M-6).
 */
export function useBulkSelection({ scopeKey, offered, mintKey = defaultMint }: UseBulkSelectionOptions): BulkSelection {
  const [state, setState] = useState<SelectionState>(() => initialSelection(scopeKey));
  const [notice, setNotice] = useState<BulkNotice | null>(null);
  const live = useLiveRegion();

  const dispatch = useCallback((action: SelectionAction) => setState((s) => reduceSelection(s, action)), []);
  const selected = selectedIn(state, scopeKey);
  const currentKey = keyIn(state, scopeKey);

  const toggle = useCallback(
    (id: string, next: boolean) => {
      setNotice(null);
      dispatch({ type: 'toggle', scopeKey, id, next });
    },
    [dispatch, scopeKey],
  );
  const setPage = useCallback(
    (pageIds: readonly string[], next: boolean) => {
      setNotice(null);
      dispatch({ type: 'page', scopeKey, pageIds, next });
    },
    [dispatch, scopeKey],
  );
  const clear = useCallback(() => dispatch({ type: 'clear' }), [dispatch]);
  const clearIf = useCallback((scope: string, key: string) => dispatch({ type: 'clearIf', scopeKey: scope, key }), [dispatch]);

  /** The selection as last committed, for an answer that lands long after the render that sent the run. */
  const latest = useRef({ scopeKey, key: currentKey, count: selected.length });
  useLayoutEffect(() => {
    latest.current = { scopeKey, key: currentKey, count: selected.length };
  });
  const isCurrent = useCallback((scope: string, key: string) => latest.current.scopeKey === scope && latest.current.key === key, []);
  const hasTicksElsewhere = useCallback((scope: string) => latest.current.scopeKey !== scope && latest.current.count > 0, []);
  const submitKey = useCallback(() => {
    if (currentKey !== null) return currentKey;
    const key = mintKey();
    dispatch({ type: 'keyed', scopeKey, key });
    latest.current.key = key;
    return key;
  }, [currentKey, dispatch, mintKey, scopeKey]);
  const showNotice = useCallback((n: Omit<BulkNotice, 'id'>) => setNotice((prev) => ({ ...n, id: (prev?.id ?? 0) + 1 })), []);
  const clearNotice = useCallback(() => setNotice(null), []);
  const shownNotice = notice !== null && (notice.scopeKey === null || notice.scopeKey === scopeKey) ? notice : null;

  return useMemo(
    () => ({
      offered,
      scopeKey,
      selected: offered ? selected : NONE,
      count: offered ? selected.length : 0,
      isSelected: (id: string) => offered && selected.includes(id),
      toggle,
      setPage,
      clear,
      clearIf,
      isCurrent,
      hasTicksElsewhere,
      submitKey,
      live,
      notice: shownNotice,
      showNotice,
      clearNotice,
    }),
    [offered, scopeKey, selected, toggle, setPage, clear, clearIf, isCurrent, hasTicksElsewhere, submitKey, live, shownNotice, showNotice, clearNotice],
  );
}
