'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, useTransition, type ReactNode, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { Button } from '@/components/ui/Button';
import { LiveRegion, useLiveRegion, useWaitStatus } from '@/components/ui/LiveRegion';
import { SpokenQuantity } from '@/components/ui/SpokenQuantity';
import { PAGE_STATES } from '@/copy/shell';
import { STOCK_COUNT, STOCK_MOVE, type AroundFigure } from '@/copy/stock';
import { quantitySpoken } from '@/copy/units';
import { readOf } from '@/lib/bff/reads';
import { renderEnteredQuantity, renderQuantity, renderSignedQuantity } from '@/lib/format/quantity';
import { loadStockItem } from '@/lib/stock/load';
import { pendingMoves, type PendingMoves } from '@/lib/stock/pendingMoves';
import { figureKey, type LastCount, type LastMove, type LastOutcome, type PendingMove, type StockFigures } from '@/lib/stock/results';
import { stockMoves } from '@/lib/stock/wired';
import { useApiCaller } from '../BffProvider';
import type { LocationChoicePermissions } from './CountLocationChoices';
import { badgeWords, MoveDialog, type MoveClosed, type MoveSource } from './MoveDialog';
import styles from './Stock.module.css';

// Stock ST-3c-2 (stock-st3c-design.md Revision 1 §2.2, §7, §8, as fixed by stock-st3c-final-red.md H-A, M-A, L-2, L-3, L-4,
// L-5, L-9, L-11, item 13): the one owner of Move on `/stock`. The page puts it at the root of every branch that can show rows
// or say they failed, so it outlives a refresh whose child changes (the rows, or the stock read's failure) and a switch between
// the one-location and one-item views. It holds:
// - the one `stockMoves` instance (so a press keeps its key across closes), the one Move dialog, and the notes typed in this
//   document (never stored);
// - the notice of moves that need checking, above whatever the page shows, read from this tab's pending moves;
// - the last outcome line (a move's, or a count's said again), from the same tab record, written before any refresh;
// - the page's one refresh (`router.refresh()`), and `refreshing`, which Count, Move and Check wait on (L-4);
// - one polite status region for Move (the count keeps its own, UX D-1).
// It computes no gate: the page decides `canMove` and passes the permission code (R12-4).
//
// The figures are said refreshed only when a render with another non-null `rowsReadId` arrives (the page mints one per render
// that read rows); a render that read none (`null`) says they couldn't be updated. Nothing waits for a refresh to end (M-A:
// in this Next version an unreachable API replaces the page, and an offline browser reloads it; the record in the tab carries
// the line across both).

export interface StockMoveHostProps {
  /** GetCurrentUser's id: pending moves are kept per person. */
  readonly viewerId: string;
  /** Holds the codes Move stock needs (decided on the server). */
  readonly canMove: boolean;
  /** The permission code Move needs, for the lost-permission sentence; null when the contract names none. */
  readonly movePermission: string | null;
  readonly canListMovements: boolean;
  /** UX §14.2: the destination choice's two reads' permission codes. Absent = none named. */
  readonly locationChoicePermissions: LocationChoicePermissions;
  /** Minted per render that read rows; null when this render read none. */
  readonly rowsReadId: string | null;
  /** The figures this render read, with their markers (final RED L-2). */
  readonly figures: StockFigures;
  readonly children: ReactNode;
}

/** A row's request to open Move. `canReadItem`: the form reads the item's unit through GetItem; the row's own unit isn't used here yet. */
export interface MoveRequest extends MoveSource {
  readonly canReadItem: boolean;
  /** False where the page's figures say nothing about other locations (the one-location view). */
  readonly figuresKnown: boolean;
}

/** What a count's outcome is made of (item 13; roles review item 6): words from a closed set and raw figures, never a sentence. */
export type CountFacts = Pick<LastCount, 'outcome' | 'sku' | 'locationCode' | 'counted' | 'was' | 'change' | 'unit'>;

/** A count's outcome as the view hands it to the host: its facts, and whether the last press couldn't reach the server. */
export interface CountSaid extends CountFacts {
  readonly unreachable: boolean;
}

/** The count's sentence: around the counted figure, or (no figure) a plain one in `before`. */
export interface CountSentence extends AroundFigure {
  readonly figure: string | null;
  readonly unit: string | null;
}

/**
 * The one renderer of a count's outcome (roles final RED L-1): the view says it from these facts when the form closes, and the
 * host says it again from the same facts read back from the tab, so the two are word for word the same by construction.
 */
export function countSentence(c: CountFacts): CountSentence {
  const { sku, locationCode: code } = c;
  if (c.outcome === 'unsure' || c.counted === null) return { before: `${STOCK_COUNT.unsure(sku, code)} ${STOCK_COUNT.unsureNext}`, after: '', figure: null, unit: null };
  const figure = renderEnteredQuantity(c.counted);
  if (c.outcome === 'matches' || c.outcome === 'matchesAfterUnanswered') {
    return { ...(c.outcome === 'matchesAfterUnanswered' ? STOCK_COUNT.matchesUnsure : STOCK_COUNT.matches)(code, sku), figure, unit: c.unit };
  }
  const words = c.outcome === 'recordedAfterUnanswered' ? STOCK_COUNT.recordedEarlier : STOCK_COUNT.recorded;
  return { ...words(code, sku, renderQuantity(c.was ?? '0'), renderSignedQuantity(c.change ?? '0')), figure, unit: c.unit };
}

export interface StockMoveContext {
  readonly canMove: boolean;
  /** True while the page's one refresh is running: Count, Move and Check wait. */
  readonly refreshing: boolean;
  refresh(): void;
  open(request: MoveRequest, opener: HTMLElement | null): void;
  /** Writes the count's outcome to the tab record before any refresh (item 13). `view` names the view that said it. */
  recordCount(said: CountSaid, view: string): void;
  /** The view on the page now (its id), or null when it goes: a count it said is said again by the host once it is gone. */
  attach(view: string | null): void;
}

const MoveContext = createContext<StockMoveContext | null>(null);

/** The host around the view, or null where the page put none. */
export function useStockMove(): StockMoveContext | null {
  return useContext(MoveContext);
}

/** The quantity of a recorded move, wherever it is shown. */
function MovedQuantity({ last }: { last: LastMove }) {
  const quantity = renderEnteredQuantity(last.quantity);
  return last.unit === null ? quantity : <SpokenQuantity served={quantity} unit={last.unit} />;
}

const recordedNotShown = (last: LastMove): ReactNode => {
  const { before, after } = STOCK_MOVE.recordedNotShown(last.sourceCode, last.destinationCode);
  return (
    <>
      {before}
      <MovedQuantity last={last} />
      {after}
    </>
  );
};

const movedWords = (last: LastMove) => (last.afterUnanswered ? STOCK_MOVE.recordedAfterUnanswered : STOCK_MOVE.moved)(last.sku, last.sourceCode, last.destinationCode);

/** The text of a move outcome line, as spoken: the figures in their unit words. */
function moveLineSpoken(last: LastMove, figures: StockFigures): string {
  const said = movedWords(last);
  const first = `${said.before}${quantitySpoken(renderEnteredQuantity(last.quantity), last.unit)}${said.after}`;
  if (last.phase === 'updating') return `${first} ${STOCK_MOVE.updatingFigures}`;
  if (last.phase === 'stale') return `${first} ${STOCK_MOVE.notRefreshed}`;
  const parts = [
    [last.sourceCode, figures[figureKey(last.itemId, last.sourceId)]],
    [last.destinationCode, figures[figureKey(last.itemId, last.destinationId)]],
  ] as const;
  const holds = parts.filter(([, f]) => f !== undefined).map(([code, f]) => `${STOCK_MOVE.nowHolds(code).before}${quantitySpoken(renderEnteredQuantity(f!.qty), last.unit)}${badgeWords(f!.marker)}`);
  return holds.length === 0 ? first : `${first} ${holds.join(STOCK_MOVE.and)}${STOCK_MOVE.end}`;
}

/**
 * A move's record as this render finds it (Revision 1 §7 steps 4–5 as fixed by M-A, L-9): another non-null render id means the
 * figures were read again; a render that read none (null) while they were being read means they couldn't be. Pure: the same
 * record and id give the same answer, so the effect below only stores what the render already shows.
 */
function advance(last: LastOutcome | null, rowsReadId: string | null): LastOutcome | null {
  if (last === null || last.kind !== 'move' || last.phase === 'refreshed') return last;
  if (rowsReadId !== null && rowsReadId !== last.rowsReadIdAtRecord) return { ...last, phase: 'refreshed', spokeFigures: false };
  if (rowsReadId === null && last.phase === 'updating') return { ...last, phase: 'stale' };
  return last;
}

const countSpoken = (c: LastCount) => {
  const s = countSentence(c);
  return `${s.before}${s.figure === null ? '' : quantitySpoken(s.figure, s.unit)}${s.after}`;
};

/** The h1 of whatever the page shows: focus goes there when the opener is gone. */
const pageHeading: RefObject<HTMLElement | null> = {
  get current() {
    return typeof document === 'undefined' ? null : document.querySelector<HTMLElement>('h1');
  },
};

interface Open {
  readonly gen: number;
  readonly request: MoveRequest;
  readonly openedRowsReadId: string | null;
}

const subscribeToNothing = () => () => undefined;

/**
 * Whether this render runs in the browser after hydration. The tab store exists only there, so nothing read from it may reach
 * the server's render or the hydrating one (they would disagree with the browser's): what shows it mounts only after.
 */
function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribeToNothing,
    () => true,
    () => false,
  );
}

export function StockMoveHost({ viewerId, canMove, movePermission, canListMovements, locationChoicePermissions, rowsReadId, figures, children }: StockMoveHostProps) {
  const router = useRouter();
  const caller = useApiCaller();
  const region = useLiveRegion();
  const hydrated = useHydrated();
  const [store] = useState(() => pendingMoves(viewerId));
  const [moves] = useState(() => stockMoves(caller, store));
  const [refreshing, startRefresh] = useTransition();
  // Re-renders after this instance writes the tab, so what is read from it is read again.
  const [tick, setTick] = useState(0);
  const [open, setOpen] = useState<Open | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const moveLineRef = useRef<HTMLParagraphElement>(null);
  const gen = useRef(0);
  // Notes typed in this document and the last served refusal, by item and source: never stored (Revision 1 §2.2, M-1).
  const [notes] = useState(() => new Map<string, string>());
  const [refusals] = useState(() => new Map<string, string>());
  const [sending, setSending] = useState(false);
  const waiting = useWaitStatus(sending, PAGE_STATES.saving);
  // Outcomes written by this instance (each shows here even once said in full). `ownCount`: the view that said the count in
  // this instance, and the render it said it on; `attached`: the view on the page now.
  const [written, setWritten] = useState(0);
  const [ownCount, setOwnCount] = useState<{ readonly view: string; readonly at: string | null } | null>(null);
  const [attached, setAttached] = useState<string | null>(null);
  // M-A: Move closed after a press that couldn't reach the server, so the page was not read again.
  const [outOfDate, setOutOfDate] = useState<{ readonly at: string | null } | null>(null);

  // The render the hidden region last spoke on. Once the page is read again the figures are no longer out of date: the region is
  // emptied, not shortened, so nothing is spoken again (ST3-R7).
  const [saidAt, setSaidAt] = useState<string | null>(null);
  const say = (message: string) => {
    region.announce(message);
    setSaidAt(rowsReadId);
  };
  const spoken = saidAt !== rowsReadId && region.message.includes(STOCK_MOVE.mayBeOutOfDate) ? '' : region.message;

  const refresh = () => startRefresh(() => router.refresh());

  const openMove = (request: MoveRequest, opener: HTMLElement | null) => {
    if (refreshing || open !== null) return;
    openerRef.current = opener;
    region.clear();
    // ST-3c-2 commit RED L-1: "may be out of date" stays until a read retires it (`outOfDate.at === rowsReadId`), not on opening.
    const g = (gen.current += 1);
    setOpen({ gen: g, request, openedRowsReadId: rowsReadId });
    if (request.unit !== null || !request.canReadItem) return;
    // The form takes its unit from GetItem (the one-location view; the row's own unit isn't used here yet): it is usable without it, and a late answer is dropped.
    void loadStockItem(readOf(caller), request.item.id).then(
      (r) => {
        if (r.kind === 'ok') setOpen((o) => (o !== null && o.gen === g ? { ...o, request: { ...o.request, unit: r.item.unit_of_measure_code } } : o));
      },
      () => undefined,
    );
  };

  /** Check this move: the pending entry's own facts (the pair may not be on this page). */
  const check = (e: PendingMove, opener: HTMLElement) => {
    const here = figures[figureKey(e.item.id, e.source.id)];
    openMove(
      {
        item: { id: e.item.id, sku: e.item.sku, name: null },
        source: { id: e.source.id, code: e.source.code, warehouseId: null, warehouseCode: null, warehouseName: e.source.warehouseName },
        marker: here?.marker ?? { quarantine: false, locationArchived: false, warehouseArchived: false, unknown: true },
        figureAtOpen: e.figureAtOpen,
        unit: e.unit,
        canReadItem: false,
        figuresKnown: false,
      },
      opener,
    );
  };

  const close = (closed: MoveClosed) => {
    const was = open;
    if (was === null) return;
    const { item, source } = was.request;
    // After no connection: said here, unless the notice is about to say a new entry, which says it first (one message).
    const noticeWillSpeak = store.list().some((e) => !e.announced && e.sends.length > 0 && (e.state === 'unanswered' || e.state === 'answered'));
    flushSync(() => {
      setOpen(null);
      setTick((t) => t + 1);
      if (closed.kind === 'moved') {
        setWritten((w) => w + 1);
        setOwnCount(null);
      }
      if (closed.kind === 'closed' && closed.unreachable) setOutOfDate({ at: rowsReadId });
    });
    const opener = openerRef.current;
    const lostAccess = closed.kind === 'closed' && closed.lostAccess;
    (opener !== null && opener.isConnected && !lostAccess ? opener : pageHeading.current)?.focus();
    if (closed.kind === 'dropped') say(STOCK_MOVE.dropped(item.sku, source.code));
    if (closed.kind === 'closed' && closed.unreachable && !noticeWillSpeak) say(STOCK_MOVE.mayBeOutOfDate);
    // The line is above the page's heading and focus is on a row, so on a phone it can be off screen. Focus stays where it is.
    if (closed.kind === 'moved') moveLineRef.current?.scrollIntoView({ block: 'nearest' });
    if (closed.kind === 'moved' || (closed.kind === 'closed' && closed.refresh)) refresh();
  };

  const recordCount = (said: CountSaid, view: string) => {
    const { outcome, sku, locationCode, counted, was, change, unit, unreachable } = said;
    store.writeLast({ v: 1, kind: 'count', outcome, sku, locationCode, counted, was, change, unit, unreachable, rowsReadIdAtRecord: rowsReadId, resaid: false });
    setOwnCount({ view, at: rowsReadId });
    setWritten((w) => w + 1);
    setTick((t) => t + 1);
  };

  const context: StockMoveContext = { canMove, refreshing, refresh, open: openMove, recordCount, attach: setAttached };

  // Read only when the dialog is open, which is after hydration.
  const target = open?.request ?? null;
  const pair = target === null ? '' : `${target.item.id}:${target.source.id}`;
  const stored = target === null ? null : advance(store.readLast(), rowsReadId);
  const pendingLast = stored !== null && stored.kind === 'move' && target !== null && stored.itemId === target.item.id && stored.phase !== 'refreshed' ? stored : null;
  return (
    <>
      <LiveRegion message={spoken} visuallyHidden />
      {canMove ? <LiveRegion message={waiting} visuallyHidden /> : null}
      {hydrated ? (
        <MoveNotes
          store={store}
          tick={tick}
          written={written}
          rowsReadId={rowsReadId}
          figures={figures}
          canMove={canMove}
          refreshing={refreshing}
          refresh={refresh}
          dialogOpen={open !== null}
          outOfDate={outOfDate !== null && outOfDate.at === rowsReadId}
          ownCount={ownCount}
          countHere={ownCount === null || attached !== ownCount.view}
          announce={say}
          onCheck={check}
          moveLineRef={moveLineRef}
        />
      ) : null}
      {outOfDate !== null && outOfDate.at === rowsReadId ? (
        <p className={styles.notice}>
          {STOCK_MOVE.mayBeOutOfDate}{' '}
          <Button size="sm" loading={refreshing} onClick={refresh}>
            {STOCK_MOVE.refreshFigures}
          </Button>
        </p>
      ) : null}
      <MoveContext.Provider value={context}>{children}</MoveContext.Provider>
      {open !== null && target !== null && canMove ? (
        <MoveDialog
          key={open.gen}
          target={target}
          move={moves(target.item.id, target.source.id)}
          figures={figures}
          figuresKnown={target.figuresKnown}
          openedRowsReadId={open.openedRowsReadId}
          rowsReadId={rowsReadId}
          kept={store.kept}
          rememberedNote={notes.get(pair) ?? null}
          rememberNote={(n) => {
            if (n.trim() === '') notes.delete(pair);
            else notes.set(pair, n);
          }}
          lastRefusal={refusals.get(pair) ?? null}
          rememberRefusal={(m) => {
            if (m === null) refusals.delete(pair);
            else refusals.set(pair, m);
          }}
          recordedNotShown={pendingLast === null ? null : recordedNotShown(pendingLast)}
          permission={movePermission}
          choicePermissions={locationChoicePermissions}
          changesHref={canListMovements ? `/stock-movements?${new URLSearchParams({ inventory_item_id: target.item.id }).toString()}` : null}
          onSending={setSending}
          onClose={close}
          fallbackFocusRef={pageHeading}
        />
      ) : null}
    </>
  );
}

interface MoveNotesProps {
  readonly store: PendingMoves;
  readonly tick: number;
  readonly written: number;
  readonly rowsReadId: string | null;
  readonly figures: StockFigures;
  readonly canMove: boolean;
  readonly refreshing: boolean;
  readonly refresh: () => void;
  readonly dialogOpen: boolean;
  /** The page wasn't read again after no connection: said before a new entry of the notice. */
  readonly outOfDate: boolean;
  readonly ownCount: { readonly view: string; readonly at: string | null } | null;
  readonly countHere: boolean;
  readonly announce: (message: string) => void;
  readonly onCheck: (entry: PendingMove, opener: HTMLElement) => void;
  /** The move's outcome line, for the host to bring into view when a move is recorded. */
  readonly moveLineRef: RefObject<HTMLParagraphElement | null>;
}

/**
 * What the host reads from the tab: the notice and the last outcome line. Mounted only after hydration (it reads the store
 * while rendering). `firstSeen`: whether the record found when it mounted was still owed (an earlier instance left it unsaid in
 * full); a record this instance wrote (`written` > 0) always shows.
 */
function MoveNotes({ store, tick, written, rowsReadId, figures, canMove, refreshing, refresh, dialogOpen, outOfDate, ownCount, countHere, announce, onCheck, moveLineRef }: MoveNotesProps) {
  const [firstSeen] = useState<boolean>(() => {
    const l = store.readLast();
    return l !== null && (l.kind === 'move' ? !(l.phase === 'refreshed' && l.spokeFigures) : !l.resaid);
  });
  const lineShown = firstSeen || written > 0;
  const last = advance(store.readLast(), rowsReadId);

  // A render arrived: store how it moved the last outcome on, and say what is owed, once each (L-5). Only the tab is written
  // here; the render already shows the same record (`advance` is pure).
  useEffect(() => {
    const now = advance(store.readLast(), rowsReadId);
    if (now === null || !lineShown) return;
    if (now.kind === 'move') {
      let next: LastMove = now;
      if (!next.spokeRecorded) {
        announce(moveLineSpoken(next, figures));
        next = { ...next, spokeRecorded: true, spokeFigures: next.phase !== 'updating' };
      } else if (!next.spokeFigures && next.phase !== 'updating') {
        announce(moveLineSpoken(next, figures));
        next = { ...next, spokeFigures: true };
      }
      store.writeLast(next);
      return;
    }
    if (!countHere) {
      // The view said it; a later render with rows (the refresh) settles it.
      if (ownCount !== null && rowsReadId !== null && rowsReadId !== ownCount.at && !now.resaid) store.writeLast({ ...now, resaid: true });
      return;
    }
    if (!now.resaid) {
      // Commit RED (ST-3c-2) M-1: "may be out of date" only while no newer read happened since the count was recorded.
      announce([countSpoken(now), now.unreachable && rowsReadId === now.rowsReadIdAtRecord ? STOCK_COUNT.mayBeOutOfDate : null, rowsReadId === null ? STOCK_COUNT.listStale : null].filter((x) => x !== null).join(' '));
      store.writeLast({ ...now, resaid: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rowsReadId, tick, lineShown, countHere]);

  // The notice: every pending move of this person in this tab, newest first; each said once per tab (UX D-5).
  const entries: PendingMove[] = useMemo(
    () =>
      store
        .list()
        .filter((e) => e.sends.length > 0 && (e.state === 'unanswered' || e.state === 'answered'))
        .sort((a, b) => (a.sends[a.sends.length - 1]!.at < b.sends[b.sends.length - 1]!.at ? 1 : -1)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [store, tick, dialogOpen],
  );
  useEffect(() => {
    if (dialogOpen) return;
    const fresh = entries.filter((e) => !e.announced);
    if (fresh.length === 0) return;
    for (const e of fresh) store.write({ ...e, announced: true });
    announce([outOfDate ? STOCK_MOVE.mayBeOutOfDate : null, STOCK_MOVE.noticeAnnounce(entries.length)].filter((x) => x !== null).join(' '));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries, dialogOpen]);

  // The outcome line (UX §7): a move's always; a count's only when the view that said it is gone.
  let line: ReactNode = null;
  if (lineShown && last !== null && last.kind === 'move') {
    const said = movedWords(last);
    const source = figures[figureKey(last.itemId, last.sourceId)];
    const destination = figures[figureKey(last.itemId, last.destinationId)];
    const shown = [source !== undefined ? ([last.sourceCode, source] as const) : null, destination !== undefined ? ([last.destinationCode, destination] as const) : null].filter((x) => x !== null);
    line = (
      <p ref={moveLineRef} className={`${styles.notice} ${styles.outcome}`} data-move-outcome="">
        {said.before}
        <MovedQuantity last={last} />
        {said.after}{' '}
        {last.phase === 'updating' ? STOCK_MOVE.updatingFigures : null}
        {last.phase === 'stale' ? (
          <>
            {STOCK_MOVE.notRefreshed}{' '}
            <Button size="sm" loading={refreshing} onClick={refresh}>
              {STOCK_MOVE.refreshFigures}
            </Button>
          </>
        ) : null}
        {last.phase === 'refreshed'
          ? shown.map(([code, f], n) => (
              <span key={code}>
                {n > 0 ? STOCK_MOVE.and : null}
                {STOCK_MOVE.nowHolds(code).before}
                {last.unit === null ? renderEnteredQuantity(f.qty) : <SpokenQuantity served={f.qty} unit={last.unit} />}
                {badgeWords(f.marker)}
              </span>
            ))
          : null}
        {last.phase === 'refreshed' && shown.length > 0 ? STOCK_MOVE.end : null}
        {last.phase === 'refreshed' && destination === undefined ? (
          <>
            {' '}
            <Link href={`/stock?${new URLSearchParams({ inventory_item_id: last.itemId }).toString()}`}>{STOCK_MOVE.seeItemView(last.sku)}</Link>
          </>
        ) : null}
      </p>
    );
  } else if (lineShown && last !== null && last.kind === 'count' && countHere) {
    const stale = rowsReadId === null;
    const said = countSentence(last);
    // M-1: the page hasn't been read since the press that couldn't reach the server.
    const outOfDate = last.unreachable && rowsReadId === last.rowsReadIdAtRecord;
    line = (
      <p className={styles.notice} data-count-outcome="">
        {said.before}
        {said.figure === null ? null : said.unit === null ? said.figure : <SpokenQuantity served={said.figure} unit={said.unit} />}
        {said.after}
        {outOfDate ? ` ${STOCK_COUNT.mayBeOutOfDate}` : null}
        {stale ? ` ${STOCK_COUNT.listStale}` : null}
        {stale || outOfDate ? (
          <>
            {' '}
            <Button size="sm" loading={refreshing} onClick={refresh}>
              {STOCK_COUNT.refreshFigures}
            </Button>
          </>
        ) : null}
      </p>
    );
  }

  return (
    <>
      {entries.length > 0 ? (
        <section className={styles.notice} aria-labelledby="stock-move-notice" data-move-notice="">
          <h2 id="stock-move-notice">{STOCK_MOVE.noticeHeading(entries.length)}</h2>
          <ul>
            {entries.map((e) => {
              const s = e.sends[e.sends.length - 1]!;
              const words = e.state === 'unanswered' ? STOCK_MOVE.pendingNotice : e.unansweredEver ? STOCK_MOVE.refusedAfterLostNotice : STOCK_MOVE.refusedNotice;
              return (
                <li key={`${e.item.id}:${e.source.id}`}>
                  {words(s.quantity, e.unit, e.item.sku, e.source.code, s.destination.code)}{' '}
                  {canMove ? (
                    <Button size="sm" aria-label={STOCK_MOVE.checkMoveName(e.item.sku, e.source.code)} loading={refreshing} onClick={(ev) => onCheck(e, ev.currentTarget)}>
                      {STOCK_MOVE.checkMove}
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
      {line}
    </>
  );
}
