'use client';

import { useEffect, useEffectEvent, useId, useImperativeHandle, useMemo, useRef, useState, type ReactNode, type Ref, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { BulkBar } from '@/components/bulk/BulkBar';
import { BulkHeaderCheckbox } from '@/components/bulk/BulkHeaderCheckbox';
import { BulkNotices, BulkResultMessage } from '@/components/bulk/BulkResultMessage';
import { BulkRowCheckbox } from '@/components/bulk/BulkRowCheckbox';
import { useBulkSelection, type BulkOption } from '@/components/bulk/useBulkSelection';
import { Button } from '@/components/ui/Button';
import { focusWasLost } from '@/components/ui/focusWasLost';
import { LiveRegion } from '@/components/ui/LiveRegion';
import { TableScroll } from '@/components/ui/TableScroll';
import { Refetchable, RefetchFailedBanner, RegionError } from '@/components/states/PageStates';
import { COULD_NOT_REACH, WENT_WRONG } from '@/copy/headings';
import { LIST_STATES } from '@/copy/shell';
import { ACTION_DEADLINES_MS, startDeadline } from '@/lib/bff/deadline';
import { readOf, type PageCursor, type PageRequest, type Read, type ReadFailure } from '@/lib/bff/reads';
import { useApiCaller } from './BffProvider';
import styles from './Lists.module.css';

export { focusWasLost } from '@/components/ui/focusWasLost';

/** How long the search box must be still before the filter is announced (ST-1a: on the settled filter, never per key). */
export const SEARCH_SETTLE_MS = 400;

type Cause = 'unreachable' | 'server-error';
/**
 * Which control started a fetch: a view switch (the toggle, a header control, an empty-state action), the banner's Retry, or the first-load Retry.
 * A paged list adds a page press (`page`), a settled search (`settle`) and **Back to the first page** (`top`).
 */
type Origin = 'switch' | 'banner' | 'first' | 'page' | 'settle' | 'top';
/** The first page with no search: the only request a whole-view list makes. */
const FIRST_PAGE: PageRequest = { q: '', cursor: null };
const causeOf = (kind: string): Cause => (kind === 'unreachable' ? 'unreachable' : 'server-error');
const headingOf = (c: Cause) => (c === 'unreachable' ? COULD_NOT_REACH : WENT_WRONG);
/** R1-1's heading for a failed read, by cause (the one copy of the rule; the Locations section's own re-read banner uses it). */
export const refetchHeading = (kind: ReadFailure) => headingOf(causeOf(kind));
const newestDeletedFirst = (a: { archived_at?: string | null }, b: { archived_at?: string | null }) => Date.parse(b.archived_at ?? '') - Date.parse(a.archived_at ?? '');
const sameCursor = (a: PageCursor, b: PageCursor) => a?.after === b?.after && a?.before === b?.before;
const connected = <E extends HTMLElement>(el: E | null) => (el !== null && el.isConnected ? el : null);

/** A load's answer. `tenantHasRows` (A-17 item 5) says whether the workspace has any row in either view; a list that does not serve it leaves it out. */
export type ListLoad<T> = { readonly kind: 'ok'; readonly items: T[]; readonly tenantHasRows?: boolean } | { readonly kind: ReadFailure };
/**
 * A paged list's answer (b4-architecture.md Revision 8 R8-1): one page of rows and the cursors to its neighbours (`null`:
 * there is no page that way). `tenantHasRows` is read only from an empty answer (the loader takes it from the wire).
 */
export type PagedLoad<T> =
  | { readonly kind: 'ok'; readonly items: T[]; readonly nextCursor: string | null; readonly previousCursor: string | null; readonly tenantHasRows?: boolean }
  | { readonly kind: ReadFailure };

export interface ListCopy {
  /**
   * The page's `h1`, per view if a function; `null` is section use (the `header` renders the section's heading, named by
   * `headingId`). A list with `segments` is also given the live segment on screen (Revision 10 R10-1; none in Archived).
   */
  heading: string | ((archived: boolean, segment?: string) => string) | null;
  /** The default Archived toggle's label (used when there is no `header`). */
  archived: string;
  /** The default search box (used when `search` is not given). */
  searchLabel?: string;
  searchPlaceholder?: string;
  loadFailed: string;
  /**
   * ST-1a's settled announcement. Never called with 0: the empty heading is spoken instead (ST-2a). A list with `segments`
   * is also given the live segment, and must name it: two segments with equal counts may not read alike (R10-1).
   */
  shown: (n: number, q: string, archived: boolean, segment?: string) => string;
}

export interface Column<T> {
  header: string;
  /** Quantities, money and counts: the column stands at the right. */
  number?: true;
  cell: (item: T) => ReactNode;
}

/** The search box's words; the label may depend on the view (UX B-2). */
export interface SearchCopy {
  label: string | ((archived: boolean) => string);
  placeholder: string;
  /** Visible text under the box, tied to it with `aria-describedby` (items B-1: what the search matches). Optional. */
  hint?: string;
  /** The box's `maxLength` attribute (UX R1-3: the sales lists set 20). Absent: no attribute. */
  maxLength?: number;
}

/** What `header` and `empty` may read and do. */
export interface ViewControls {
  /** The view on screen; before any view has loaded, the view `initialArchived` names. */
  archived: boolean;
  busy: boolean;
  /** Switch views. Today's `fetchView` rule: a switch while busy is ignored. Never moves focus unless the control the person used is removed by the new view. */
  switchTo(archived: boolean): void;
  /**
   * Revision 10 R10-1, present only with `segments`: the live segment on screen (undefined in the Archived view; before
   * any view has loaded, the segment `segments.initial` names), and a switch to another live segment — a view switch for
   * every R8-1 rule (no cursor, the box's text settled, announced; focus per item 6).
   */
  segment?: string;
  switchToSegment?(segment: string): void;
}

export interface HeaderView extends ViewControls {
  /** False until a view has loaded (a failed first load): the header then offers no **Back to …** (R3-1). */
  loaded: boolean;
  /** Attach to the control in this view's header that switches views (live: Archived; archived: Back to …). Focus goes there after a banner Retry (FE-R3 H-1). */
  viewControlRef: RefObject<HTMLButtonElement | null>;
}

export interface EmptyView extends ViewControls {
  q: string;
  tenantHasRows: boolean | undefined;
  /** Empties the search box and returns focus to it. */
  clearSearch(): void;
}

/**
 * The empty state for a view and query; `null` when that state cannot occur. Its heading is also what the settled
 * announcement speaks (ST-2a). A list with `segments` is also given the live segment (R10-1; none in Archived).
 */
export type EmptyState = (v: EmptyView, segment?: string) => { heading: string; actions?: ReactNode } | null;

/**
 * A whole-view list's Archived view order (A-17 item 7). `as-served` keeps the server's order and renders no caption
 * (ST-9b): its `caption?: undefined` makes a caption a type mismatch even from a non-literal object (Revision 8
 * amendments, C-1). The caption is typed in for the paged variant only (`PagedListProps.archivedView`, R8-1 item 7: a
 * paged list's one order, named — a client re-sort of one page would lie).
 */
export type ArchivedView = { order: 'newest-deleted-first'; caption: string; rows: 'plain' | 'struck' } | { order: 'as-served'; caption?: undefined; rows: 'plain' | 'struck' };

/**
 * The paged list's own words (R8-1; UX per family). `pager` labels the two page buttons: the words follow the served order
 * (R8-1 item 3 as amended, Revision 10 A-4): Newer / Older only on a view served newest first by a date or time, Previous /
 * Next otherwise. Whatever the words, `previous` labels the button that sends `previous_cursor` and `next` the one that sends
 * `next_cursor`. `pageShown` is the sentence after a page loads by its cursor, with a
 * position cue (R8-1 item 6); never called with no rows. `noMore` is the state an empty page reached by a cursor shows
 * (R8-1 item 5), never an empty state of ST-2.
 */
export interface Paging<T> {
  pager: (archived: boolean) => { previous: string; next: string };
  /** A list with `segments` is also given the live segment (R10-1; none in Archived), for `pageShown` and `noMore`. */
  pageShown: (rows: readonly T[], q: string, archived: boolean, segment?: string) => string;
  noMore: (archived: boolean, segment?: string) => { heading: string; body: string; action: string };
  /**
   * The search a read sends for the box's text (b4-architecture.md R14-2). Absent: the identity — the text as typed. The
   * core applies it wherever it turns the box's text into a query (a settle, a view or segment switch, Clear search), so
   * the settled search, every `PageRequest.q`, the pager's guard, `copy.shown`, `pageShown`, every empty heading and the
   * live region hold the SENT value; two typed texts with one sent value are one search (the second reads nothing). The
   * box keeps the typed text. An empty sent value sends no `q`.
   */
  searchSent?: (typed: string) => string;
}

/**
 * Named live segments of a paged list (b4-architecture.md Revision 10 R10-1; first use: purchase orders' Open · Draft ·
 * Received · Cancelled). The live view reads one segment at a time, and `pageQuery` sends it as `status`; the Archived
 * view reads none. `initial` is the segment the server loaded for `initial` (from the address, as `initialArchived`; when
 * the page opened on Archived, the segment a switch back to the live view opens). `label` names each key on the
 * segment control, which the list renders in the live view, before the `header`. Every slot that depends on the view —
 * `load` (after `signal`), `columns`, `empty`, `notice`, `copy.shown`, `copy.heading`, `paging.pageShown`,
 * `paging.noMore` — is given the live segment as a trailing argument, and `onViewLoaded` too, as its second argument,
 * whenever the loaded (view, segment) pair differs from the last one loaded. Returning from Archived opens the segment
 * shown before the switch to Archived. A list without `segments` is unchanged: none of those calls gets the argument.
 */
export interface Segments {
  keys: readonly string[];
  initial: string;
  label: (key: string) => string;
  /** The segment control's group name (`role="group"`), so a screen reader hears what the buttons choose between (po-1-red.md L-3). */
  name: string;
}

export type RereadResult = { kind: 'ok' } | { kind: ReadFailure };
export interface ArchivableListHandle {
  /**
   * Re-read the view on screen, keeping the search text (A-5). Waits for a load in flight, then reads, and resolves with
   * its own result after the rows have committed (L-8). Never changes the settled announcement (M-2). A whole-view list's
   * reread never moves focus. A paged list's reread repeats the request that read the rows on screen (their view, search
   * and cursor) and moves focus only if focus was lost when its rows commit — on `<body>` or on a removed element,
   * whatever removed it (most often a page button the page no longer offers): to the list heading, or to the empty
   * page's own heading (Revision 8 amendments 4 and 5). A failure raises no banner and leaves the rows as they are. A 403 replaces the list with `denied`, as a switch
   * does; focus then falls to `<body>` if it was inside the list — the caller decides from the resolved `forbidden`
   * whether to move it. A reread before any view has loaded does nothing and resolves `server-error`: the region error's
   * Retry is the way back.
   */
  reread(): Promise<RereadResult>;
}

/**
 * What `tools` may read: the view whose rows are on screen, never the one still being read. `q` is the search those rows
 * answer (a paged list's sent search; a whole-view list's box, which filters them as it is typed in). `ready` is false
 * until a view has loaded and while it has no rows; an empty page past the end of a view that has rows is still ready.
 */
export interface ToolsView {
  readonly archived: boolean;
  /** The live segment on screen; none in Archived, none without `segments`. */
  readonly segment: string | undefined;
  readonly q: string;
  readonly ready: boolean;
  readonly busy: boolean;
}

interface BaseProps<T> {
  /** A whole-view list: one answer is the whole view. */
  paging?: undefined;
  initial: ListLoad<T>;
  /** The view the server loaded for `initial` (from the address, through the caller). Default: the live view. */
  initialArchived?: boolean;
  /**
   * Called after a load succeeded, only when its view differs from the last one loaded. The address writer is
   * `useArchivedAddress()`; for a list with `segments`, `useSegmentAddress()`, called with the segment too (R10-1).
   */
  onViewLoaded?: (archived: boolean, segment?: string) => void;
  load: (read: Read, archived: boolean, signal: AbortSignal) => Promise<ListLoad<T>>;
  columns: (archived: boolean, segment?: string) => Column<T>[];
  copy: ListCopy;
  /** In place of the default Archived toggle, in every state but `denied` (R3-1). */
  header?: (v: HeaderView) => ReactNode;
  /** The id of the heading `header` renders (section use): labels the list and is the focus target with no `h1` (FE-R3 H-2). */
  headingId?: string;
  empty: EmptyState;
  /** Controls that act on the view on screen, after the header's own and the search box. */
  tools?: (view: ToolsView) => ReactNode;
  archivedView: ArchivedView;
  /**
   * One line above the rows, per view (ST-9b). `listBannerUp`: the list's own refetch banner is up (a failed switch or
   * banner Retry). A notice that renders its own refetch banner hides it while this is true (locations-stale-banner H-1).
   * `rowCount`: the rows on screen, given on a list with segments.
   */
  notice?: (archived: boolean, listBannerUp: boolean, segment?: string, rowCount?: number) => ReactNode;
  /** Under the table, given the rows on screen. */
  footer?: (rows: readonly T[]) => ReactNode;
  controller?: Ref<ArchivableListHandle>;
  /**
   * Bulk delete (live) and restore (Archived) on the rows ticked, or the list's own bar (live only). Absent or not offered: the
   * list renders exactly as without it.
   */
  bulk?: BulkOption<T>;
  /** ST-4b for this list: shown for a 403 on first load (A-20) or a later fetch (the permission was lost). */
  denied: ReactNode;
}

type SearchOption<T> =
  | {
      /** The search box; default from `copy.searchLabel`/`searchPlaceholder`. */
      search?: SearchCopy;
      /**
       * The client filter. It need not mirror the server's `q`, and a whole-view list never sends `q`; a paged list sends
       * its search as `q` whenever that search is not empty (A-17 item 11 as amended by Revision 8 amendment 1).
       */
      matches: (item: T, lowerQ: string) => boolean;
    }
  | { search: false; matches?: undefined };

export type ArchivableListProps<T> = BaseProps<T> & SearchOption<T>;

/**
 * A paged list (R8-1): the server pages and searches, so the list never filters (`matches` is typed out). Each read sends
 * its search as `q` whenever that search is not empty, as typed unless the list declares `searchSent` (then as that
 * function sends it; R14-2), never `q=`; which search a read sends is Revision 8 amendment 1's list. Its Archived view keeps the server's order under a caption.
 */
export type PagedListProps<T> = Omit<BaseProps<T>, 'paging' | 'initial' | 'load' | 'archivedView'> & {
  paging: Paging<T>;
  initial: PagedLoad<T>;
  load: (read: Read, archived: boolean, page: PageRequest, signal: AbortSignal, segment?: string) => Promise<PagedLoad<T>>;
  /** Named live segments (Revision 10 R10-1). Absent: one live view, and no read sends `status`. */
  segments?: Segments;
  /**
   * The Archived view's one order and caption. Absent (Revision 10 R10-3): the list has NO Archived view — a register of a
   * class-`none` record (goods receipts; later fulfilments and invoices). Then no view control renders (no default toggle),
   * `initialArchived` is ignored, `switchTo(true)` does nothing, and no read sends `archived`.
   */
  archivedView?: { order: 'as-served'; caption: string; rows: 'plain' | 'struck' };
  /** The search box; `false`: none (a section inside a page whose rows need no search, e.g. one order's receipts). */
  search?: SearchCopy | false;
  matches?: undefined;
};

/** The default Archived toggle (exported so a `header` reuses its `aria-pressed` and `loading` behaviour). */
export function ArchivedToggle({ archived, busy, onClick, label, ref }: { archived: boolean; busy: boolean; onClick: () => void; label: string; ref?: Ref<HTMLButtonElement> }) {
  return (
    <Button ref={ref} aria-pressed={archived} loading={busy} onClick={onClick}>
      {label}
    </Button>
  );
}

/**
 * Wraps today's four empty-state strings (users, roles) as an `empty` function, with **Clear search** on the search rows.
 * `noneLive: null` is a live view that cannot be empty (C5-1).
 */
export function searchEmptyStates(c: { noneLive: string | null; noneArchived: string; noMatch: (q: string) => string; noArchivedMatch: (q: string) => string; clearSearch: string }): EmptyState {
  return ({ archived, q, clearSearch }) => {
    const heading = q !== '' ? (archived ? c.noArchivedMatch(q) : c.noMatch(q)) : archived ? c.noneArchived : c.noneLive;
    if (heading === null) return null;
    return {
      heading,
      actions:
        q !== '' ? (
          <Button size="sm" onClick={clearSearch}>
            {c.clearSearch}
          </Button>
        ) : undefined,
    };
  };
}

/** Renders a caller's slot as a component, so the callbacks and refs it is handed are never read during the list's own render. */
function Slot<V>({ render, v }: { render: (v: V) => ReactNode; v: V }) {
  return <>{render(v)}</>;
}

function EmptyBlock({ empty, v, segmented }: { empty: EmptyState; v: EmptyView; segmented: boolean }) {
  const e = segmented ? empty(v, v.segment) : empty(v);
  if (e === null) return null;
  return (
    <div className={styles.empty}>
      <p className={styles.emptyHeading}>{e.heading}</p>
      {e.actions}
    </div>
  );
}

/** The search box, and under it its hint when one is given (a whole-view list's box renders exactly as before). */
function SearchGroup({ hint, hintId, children }: { hint: string | undefined; hintId: string; children: ReactNode }) {
  if (hint === undefined) return <>{children}</>;
  return (
    <div className={styles.searchGroup}>
      {children}
      <span id={hintId} className={styles.searchHint}>
        {hint}
      </span>
    </div>
  );
}

const NOOP = () => {};

/** The empty page a cursor reached (R8-1 item 5): its own heading (the focus target), why, and the way back to the first page. */
function EndOfList({ copy, headingRef, onFirstPage }: { copy: { heading: string; body: string; action: string }; headingRef: Ref<HTMLParagraphElement>; onFirstPage: () => void }) {
  return (
    <div className={styles.empty}>
      <p ref={headingRef} tabIndex={-1} className={styles.emptyHeading}>
        {copy.heading}
      </p>
      <p className={styles.emptyBody}>{copy.body}</p>
      <Button size="sm" onClick={onFirstPage}>
        {copy.action}
      </Button>
    </div>
  );
}

/** The request a failed refetch made, which the banner's Retry repeats, and why it failed. */
interface FailedRefetch {
  cause: Cause;
  archived: boolean;
  page: PageRequest;
  segment: string | undefined;
}

interface Loaded<T> {
  archived: boolean;
  /** The live segment these rows answer (R10-1); undefined in the Archived view and for a list without segments. */
  segment: string | undefined;
  items: T[];
  tenantHasRows: boolean | undefined;
  /** The cursors this answer offers (always null for a whole-view list). */
  next: string | null;
  previous: string | null;
  /** The request that read these rows: its `q` is the search the rows answer, its cursor the page. */
  page: PageRequest;
  /** An empty answer to a request that carried a cursor (R8-1 item 5). */
  endOfList: boolean;
  /** Which load these rows are: 0 for the first paint's, then one more for every load that lands, a re-read included. */
  seq: number;
}

/**
 * A bounded list with a live and an Archived view (IA §5.6; ux-copy-b3b.md C5-1, C7-1), the core of every archivable list
 * (Revision 7 A-17). It never touches the address: the caller passes `initialArchived` and, to keep the view in the
 * address, `onViewLoaded={useArchivedAddress()}` (A-17 item 1). Search filters on the client; the only refetches are a
 * view switch, a Retry and `controller.reread()`. The view control is derived from the rows on screen, so a failed
 * switch leaves it on the view actually shown (RED round 2 R2-L2) under `LIST_STATES.refetchFailed`. The status region
 * is mounted empty from first render at the section root, so a successful Retry after a failed first load is a change it
 * announces (principle 6; RED M-3).
 *
 * Paged (`paging`, b4-architecture.md Revision 8 R8-1). The server pages and searches; the list never filters. A request
 * carries a cursor only when it is a page press, or the banner's Retry repeating a failed one exactly; a view switch (with
 * the search in the box), a settled search, Clear search, **Back to the first page** and the first load carry none. A
 * settle reads the first page for its query and the region is blank until that read succeeds — it never speaks from the
 * rows on screen; a settle during any fetch waits, the last one winning, and the fetch it waited for then speaks nothing.
 * A page press during any fetch (a reread included) is ignored, and page presses use the settled search, never unsettled
 * text. `reread()` repeats the request that read the rows on screen (their view, search and cursor), never the settled
 * search with the rows' cursor. While the rows answer another search (a settle or a switch failed) the pager is withdrawn.
 * A page read by its cursor speaks `paging.pageShown` (a position cue); an empty one is the core's own state (`noMore`),
 * never an ST-2 empty state: focus goes to its heading if focus was lost — on `<body>` or on a removed element, whatever
 * removed it — after a reread too, which still announces nothing. After a page press focus stays on the pressed button if it is still
 * rendered, else goes to the list's heading. Cursors and `q` are never written to the address: a reload opens page 1.
 *
 * The region (FE-R4, fe-r4-ux.md Revision 1). Its text is one string written explicitly, never derived on render, and
 * only at four moments: a switch or Retry starts (blank), succeeds (the settled sentence), or fails (the banner's
 * heading), and a search settles. A keystroke never writes it, so while a search is unsettled the region keeps what it
 * holds. A settle writes only when its query differs from the last settled one, or when it clears a failure heading the
 * user searched past (FE-R3); so the mount settle and a type-and-erase say nothing, and announcements start at the first
 * changed settle or the first successful fetch, whichever comes first (first paint is not announced, ST-2a). A success
 * settles a pending search at once: its sentence is for the query in the box. The sentence never says "0 shown": an
 * empty result speaks its empty heading — `empty` is called with the settled query for the region and with the live
 * query for the empty state on screen (the two may differ while a search is unsettled). Every settled sentence and
 * non-null empty heading for a non-empty query must name the query (rule 6), or two queries with one count read alike.
 *
 * Focus (FE-R3, fe-r3-ux.md Revision 1 incl. H-1/H-2). The list's heading is the `h1` when `copy.heading` is given, else
 * the element named by `headingId` (which must carry `tabIndex={-1}`); with neither, or with a `headingId` that names no
 * such element, the list refuses to render in development (the check is compiled out of production). A first-load Retry unmounts with its error,
 * so on success focus moves to the list's heading. A banner Retry unmounts with the banner, so on success focus moves to
 * the control that switches views in the new view (the default toggle, or what the `header` attaches to
 * `viewControlRef`), else the list's heading. A view switch never moves focus (ST-1a), except when the control the person
 * used is itself removed by the new view (an empty-state action, a **Back to …**): then focus goes where a banner Retry's
 * does. Every move happens only if focus was lost (inside the removed node, or on `<body>`) — never away from where the
 * user went while waiting (M-3) — and every success holds the sentence until after any focus move. A failed switch or
 * Retry writes the banner's heading into this list's one status region (the banner has no live role of its own,
 * principle 6) and never leaves the settled sentence there (defect A, M-2); the region is blanked while a switch or
 * Retry is in flight (the explicit blank at fetch start, and `inFlight` holding a settle back), so a repeat failure with the same cause is still a text change (defect B, M-4). A reread
 * does neither: its count is never announced (M-2), and a failed reread raises no banner.
 *
 * Bulk (`bulk`). The ticks belong to the load on screen: any load that lands (a page, a view, a search, the banner's
 * Retry, a re-read, whoever asked for it) starts with none, and so does typing in a box that filters the rows, so ticks
 * never come back with a view left and entered again. A failed load changes no rows and keeps them. After a run the list
 * reads the page on screen again (`rereadAfterBulk`), and unlike `controller.reread()` a failure there raises the banner,
 * because the rows on screen are then known to be out of date. None of the lists with `bulk` has a `controller`. A list may
 * give a bar of its own (`bulk.bar`) in place of Delete and Restore; its Archived view then has no ticks, but the messages stay.
 */
export function ArchivableList<T extends { id: string; archived_at?: string | null }>(props: ArchivableListProps<T> | PagedListProps<T>) {
  const { initial, onViewLoaded, columns, copy, header, headingId, empty, tools, archivedView, notice, footer, controller, denied, bulk: bulkOption } = props;
  /** Revision 10 R10-3: a paged list without `archivedView` has no Archived view at all — it always opens, and stays, live. */
  const hasArchivedView = archivedView !== undefined;
  const initialArchived = hasArchivedView ? (props.initialArchived ?? false) : false;
  const paging = props.paging ?? null;
  /** R14-2: the search a read sends for the box's text — the list's `searchSent`, else the text as typed. */
  const sent = (typed: string) => (paging?.searchSent !== undefined ? paging.searchSent(typed) : typed);
  /** Named live segments (Revision 10 R10-1), on a paged list only. */
  const segments = props.paging !== undefined ? (props.segments ?? null) : null;
  /** The live segment a view gets: none in the Archived view, none without segments. */
  const segmentOf = (archived: boolean, live: string | undefined) => (segments === null || archived ? undefined : live);
  if (process.env.NODE_ENV !== 'production' && copy.heading === null && headingId === undefined) {
    throw new Error('ArchivableList needs a heading: give copy.heading (the page h1) or headingId (the section heading), the focus target after a Retry (FE-R3 H-2).');
  }
  const matches = props.paging !== undefined || props.search === false ? null : props.matches;
  const searchCopy: SearchCopy | null = props.search === false ? null : (props.search ?? { label: copy.searchLabel ?? '', placeholder: copy.searchPlaceholder ?? '' });

  const caller = useApiCaller();
  /** An answer as the rows on screen: the cursors it offers, and whether it is the empty page a cursor reached. */
  const loadedOf = (archived: boolean, r: Extract<ListLoad<T> | PagedLoad<T>, { kind: 'ok' }>, page: PageRequest, segment: string | undefined): Loaded<T> => ({
    archived,
    segment,
    items: r.items,
    tenantHasRows: r.tenantHasRows,
    next: 'nextCursor' in r ? r.nextCursor : null,
    previous: 'previousCursor' in r ? r.previousCursor : null,
    page,
    endOfList: paging !== null && page.cursor !== null && r.items.length === 0,
    seq: 0,
  });
  const firstSegment = segmentOf(initialArchived, segments?.initial);
  const firstShown: Loaded<T> | null = initial.kind === 'ok' ? loadedOf(initialArchived, initial, FIRST_PAGE, firstSegment) : null;
  /** The view (and, with segments, the segment) last loaded; `onViewLoaded` fires when a load lands on another. */
  const lastLoaded = useRef<{ archived: boolean; segment: string | undefined }>({ archived: initialArchived, segment: firstSegment });
  /**
   * R10-1: the live segment last shown, which a switch back from Archived opens (before any live view has loaded,
   * `segments.initial`). State for the segment control's render; the ref for handlers that outlive a render.
   */
  const [liveSegment, setLiveSegmentState] = useState<string | undefined>(segments?.initial);
  const liveSegmentRef = useRef<string | undefined>(segments?.initial);
  const [shown, setShownState] = useState<Loaded<T> | null>(firstShown);
  const shownRef = useRef<Loaded<T> | null>(firstShown);
  const seqRef = useRef(0);
  const [firstError, setFirstError] = useState<{ gen: number; cause: Cause } | null>(initial.kind === 'ok' || initial.kind === 'forbidden' ? null : { gen: 0, cause: causeOf(initial.kind) });
  const [refetchError, setRefetchErrorState] = useState<FailedRefetch | null>(null);
  /** The banner's request, for a re-read that started renders ago. */
  const refetchErrorRef = useRef<FailedRefetch | null>(null);
  const [isDenied, setDenied] = useState(initial.kind === 'forbidden');
  const [busy, setBusy] = useState(false);
  const [q, setQState] = useState('');
  /** The search box's text for handlers that outlive a render (a success settles the query in the box, rule 2). */
  const qRef = useRef('');
  /** The list's one status region (FE-R4): written only by a fetch's start, success or failure, and a search's settle. */
  const [said, setSaid] = useState('');
  /** The query the region last spoke for (or would have, under a failure heading or a fetch in flight). */
  const settledQ = useRef('');
  /** The heading of the last failed refetch, held in the region until a fetch succeeds or a search the user typed settles. */
  const failureNote = useRef<string | null>(null);
  /** The user changed the search since the last failure: the note clears when that search settles, never on the keystroke. */
  const searchedSinceFailure = useRef(false);
  /** A switch or Retry is in flight: the region stays blank until it ends (FE-R3 defect B). */
  const inFlight = useRef(false);
  /** `busy` for handlers that outlive a render (a paged list's settle and the fetch that ends before it). */
  const busyRef = useRef(false);
  /** A paged list's search that settled while a fetch was in flight: the last one wins, and it runs when that fetch ends (R8-1 item 4). */
  const pendingSettle = useRef<string | null>(null);
  /** The heading of the empty page a cursor reached (R8-1 item 5). */
  const endHeading = useRef<HTMLParagraphElement>(null);
  /** A `reread()` is reading: a page press then is ignored, as during any fetch (R8-1 item 4; it would carry a cursor the reread is replacing). */
  const rereading = useRef(false);
  const viewControlRef = useRef<HTMLButtonElement | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const h1 = useRef<HTMLHeadingElement>(null);
  const searchHintId = useId();
  /** Loads run one after another: a reread waits for a load in flight (L-8), and a switch for a reread. */
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const setQ = (next: string) => {
    qRef.current = next;
    setQState(next);
  };
  /** The settled sentence for a view and query (ST-1a); a count of 0 speaks the empty heading instead (ST-2a). Inert actions: only the heading is read. */
  const sentenceFor = (view: Loaded<T>, query: string) => {
    const n = matches ? view.items.filter((i) => matches(i, query.toLowerCase())).length : view.items.length;
    if (n > 0) return segments !== null ? copy.shown(n, query, view.archived, view.segment) : copy.shown(n, query, view.archived);
    const inert: EmptyView = { archived: view.archived, q: query, tenantHasRows: view.tenantHasRows, busy: false, switchTo: NOOP, clearSearch: NOOP };
    return (segments !== null ? empty({ ...inert, segment: view.segment, switchToSegment: NOOP }, view.segment) : empty(inert))?.heading ?? '';
  };
  const setRefetchError = (next: FailedRefetch | null) => {
    refetchErrorRef.current = next;
    setRefetchErrorState(next);
  };
  const setShown = (next: Loaded<T>) => {
    seqRef.current += 1;
    shownRef.current = { ...next, seq: seqRef.current };
    setShownState(shownRef.current);
  };
  const listHeading = (): HTMLElement | null => (copy.heading !== null ? h1.current : headingId !== undefined ? document.getElementById(headingId) : null);
  const viewLoaded = (archived: boolean, segment: string | undefined) => {
    if (!archived && segment !== undefined) {
      liveSegmentRef.current = segment;
      setLiveSegmentState(segment);
    }
    if (archived === lastLoaded.current.archived && segment === lastLoaded.current.segment) return;
    lastLoaded.current = { archived, segment };
    // A list without segments is told the view only, exactly as before R10-1.
    if (segments !== null) onViewLoaded?.(archived, segment);
    else onViewLoaded?.(archived);
  };
  const run = <R,>(task: () => Promise<R>): Promise<R> => {
    const p = queue.current.then(task, task);
    queue.current = p.catch(() => undefined);
    return p;
  };
  const readView = async (archived: boolean, page: PageRequest, segment: string | undefined): Promise<ListLoad<T> | PagedLoad<T>> => {
    const deadline = startDeadline(ACTION_DEADLINES_MS.reread);
    const r =
      props.paging !== undefined
        ? segments !== null
          ? await props.load(readOf(caller), archived, page, deadline.signal, segment)
          : await props.load(readOf(caller), archived, page, deadline.signal)
        : await props.load(readOf(caller), archived, deadline.signal);
    deadline.cancel();
    return r;
  };

  // FE-R3 H-2 / RED L-4: a `focus()` on a heading without tabindex is a silent no-op, leaving focus on <body>.
  useEffect(() => {
    if (process.env.NODE_ENV === 'production' || isDenied || copy.heading !== null || headingId === undefined) return;
    if (document.getElementById(headingId)?.getAttribute('tabindex') !== '-1') {
      throw new Error("ArchivableList's headingId must name a heading with tabIndex={-1}, the focus target after a Retry (FE-R3 H-2).");
    }
  }, [isDenied, copy.heading, headingId]);

  /**
   * A paged list's settled search (R8-1 item 4): it reads the first page for the query — never speaking from the rows on
   * screen — and while a fetch is in flight it waits, the last settled query winning. A query equal to the settled one
   * reads nothing (the mount settle, a type-and-erase). `query` is the SENT search (`sent()` of the box's text, R14-2), so
   * two typed texts with one sent value are one search.
   */
  const settlePaged = (query: string) => {
    const changed = query !== settledQ.current;
    settledQ.current = query;
    if (failureNote.current !== null && searchedSinceFailure.current) {
      searchedSinceFailure.current = false;
      failureNote.current = null;
    }
    const view = shownRef.current;
    if (!changed || view === null) return;
    if (busyRef.current) {
      pendingSettle.current = query;
      return;
    }
    void fetchView(view.archived, 'settle', { q: query, cursor: null }, view.segment);
  };

  /** `segment`: the live segment to read (R10-1); by default the one last shown live (none in the Archived view). */
  const fetchView = async (archived: boolean, from: Origin, page: PageRequest = FIRST_PAGE, segment: string | undefined = segmentOf(archived, liveSegmentRef.current)) => {
    if (from === 'settle' ? busyRef.current : busy) return;
    /** The control the person used, if it had focus (a click made by assistive technology or a script doesn't focus it): removed by the new view → focus is moved. */
    const started = document.activeElement;
    setBusy(true);
    busyRef.current = true;
    inFlight.current = true;
    // A paged switch reads the search in the box, so that search is settled now (its settle then finds nothing changed).
    if (paging !== null && from === 'switch') settledQ.current = page.q;
    // Blank while in flight, so a repeat failure (same heading) or a success is a text change (FE-R3 defect B, M-4).
    setSaid('');
    const r = await run(() => readView(archived, page, segment));
    setBusy(false);
    busyRef.current = false;
    inFlight.current = false;
    // A search that settled meanwhile (paged): it runs next, and this answer speaks nothing (R8-1 item 4).
    const queued = pendingSettle.current;
    pendingSettle.current = null;
    const rerun = queued !== null && queued !== page.q ? queued : null;
    if (r.kind === 'ok') {
      // X-2 / FE-R3: commit the rows first (the region still blank), then, only if focus was lost, focus the list's heading
      // (first load) or the new view's switch control (banner; a switch whose own control is gone), then write the
      // sentence — focus first, then announce (FE-D1's flushSync order).
      const next = loadedOf(archived, r, page, segment);
      flushSync(() => {
        setShown(next);
        setFirstError(null);
        setRefetchError(null);
      });
      // Defensive, unobservable (RED L-2): the reset of `searchedSinceFailure` plus any later changed query already
      // clears a stale note before it is read; kept so the note's meaning, "cleared by a successful fetch", is literal.
      failureNote.current = null;
      searchedSinceFailure.current = false;
      const controlGone = started instanceof HTMLElement && started !== document.body && !started.isConnected;
      if (focusWasLost()) {
        // R8-1: the empty page a cursor reached takes focus to its heading; a page press whose button is gone, to the list's heading.
        if (next.endOfList) endHeading.current?.focus();
        else if (from === 'first' || from === 'page') listHeading()?.focus();
        else if (from === 'banner' || controlGone) (connected(viewControlRef.current) ?? listHeading())?.focus();
      }
      if (paging === null) {
        // FE-R4 rule 2: a success settles a pending search at once — the sentence is for the query in the box, and the
        // pending settle then finds nothing changed.
        settledQ.current = qRef.current;
        setSaid(sentenceFor(next, qRef.current));
      } else if (rerun === null) {
        // R8-1 items 5–6: a page read by its cursor speaks its position; the empty one, its heading; any other, ST-1a's sentence.
        const noMore = segments !== null ? paging.noMore(archived, segment) : paging.noMore(archived);
        const pageShown = () => (segments !== null ? paging.pageShown(next.items, page.q, archived, segment) : paging.pageShown(next.items, page.q, archived));
        setSaid(next.endOfList ? noMore.heading : page.cursor !== null ? pageShown() : sentenceFor(next, page.q));
      }
      viewLoaded(archived, segment);
      if (rerun !== null) void fetchView(archived, 'settle', { q: rerun, cursor: null }, segment);
      return;
    }
    if (r.kind === 'session-ended') return;
    if (r.kind === 'forbidden') {
      setDenied(true);
      return;
    }
    if (shownRef.current === null) setFirstError((cur) => ({ gen: (cur?.gen ?? 0) + 1, cause: causeOf(r.kind) }));
    else {
      // The failed request is kept whole: the banner's Retry repeats it exactly (R8-1 item 2).
      setRefetchError({ cause: causeOf(r.kind), archived, page, segment });
      searchedSinceFailure.current = false;
      failureNote.current = headingOf(causeOf(r.kind));
      setSaid(failureNote.current);
      if (rerun !== null) void fetchView(shownRef.current.archived, 'settle', { q: rerun, cursor: null }, shownRef.current.segment);
    }
  };

  // FE-R4 rules 3–5: a settle writes only for a changed query, or to clear a failure heading the user searched past. The
  // mount settle (`q = ''`) and a type-and-erase change nothing. A failure heading the user did not search past keeps the
  // region, and a fetch in flight keeps it blank; either way the query counts as settled.
  const onSettle = useEffectEvent((query: string) => {
    if (paging !== null) {
      settlePaged(sent(query));
      return;
    }
    const changed = query !== settledQ.current;
    const clearsFailure = failureNote.current !== null && searchedSinceFailure.current;
    settledQ.current = query;
    if (clearsFailure) {
      searchedSinceFailure.current = false;
      failureNote.current = null;
    }
    if (!changed && !clearsFailure) return;
    const view = shownRef.current;
    if (failureNote.current !== null || inFlight.current || view === null) return;
    setSaid(sentenceFor(view, query));
  });
  useEffect(() => {
    const t = setTimeout(() => onSettle(q), SEARCH_SETTLE_MS);
    return () => clearTimeout(t);
  }, [q]);

  useImperativeHandle(controller, () => ({
    reread: () =>
      run(async (): Promise<RereadResult> => {
        // RED L-1 option (a): before any view has loaded there is nothing on screen to refresh.
        if (shownRef.current === null) return { kind: 'server-error' };
        const view = shownRef.current.archived;
        // The page on screen, read again: same view (and segment), same search, same cursor (R8-1; L-8).
        const page = shownRef.current.page;
        const segment = shownRef.current.segment;
        rereading.current = true;
        const r = await readView(view, page, segment).finally(() => {
          rereading.current = false;
        });
        if (r.kind === 'ok') {
          const next = loadedOf(view, r, page, segment);
          flushSync(() => setShown(next));
          // R8-1 item 5: the empty page lands here too. A reread may remove the page button that held focus (the page is
          // empty, or no longer offers that way): only then does focus move — to the state's heading, else the list's, as a
          // page press does — taken from nowhere the person went, and nothing is announced (a reread never speaks, M-2).
          // A whole-view list keeps its reread rule (focus never moves).
          if (focusWasLost()) (next.endOfList ? endHeading.current : paging !== null ? listHeading() : null)?.focus();
          viewLoaded(view, segment);
          return { kind: 'ok' };
        }
        if (r.kind === 'forbidden') setDenied(true);
        return { kind: r.kind };
      }),
  }));

  /**
   * After a bulk run: the page on screen, read again. The run may have emptied it, and then the first page of the same view
   * and search is read before anything is shown, so the end of the list never flashes; if that read fails, the empty page
   * and its own way back are shown. It is called by a run that started renders ago, so it reads refs only.
   */
  const rereadAfterBulk = () =>
    run(async () => {
      const at = shownRef.current;
      if (at === null) return;
      // A failure already in the region is emptied first, so the same heading again is a change and is spoken.
      if (failureNote.current !== null) setSaid('');
      let page = at.page;
      rereading.current = true;
      let r: ListLoad<T> | PagedLoad<T>;
      try {
        r = await readView(at.archived, page, at.segment);
        if (r.kind === 'ok' && r.items.length === 0 && page.cursor !== null) {
          const top: PageRequest = { q: page.q, cursor: null };
          const first = await readView(at.archived, top, at.segment);
          if (first.kind === 'ok') page = top;
          if (first.kind === 'ok' || first.kind === 'forbidden' || first.kind === 'session-ended') r = first;
        }
      } finally {
        rereading.current = false;
      }
      if (r.kind === 'session-ended') return;
      if (r.kind === 'forbidden') {
        setDenied(true);
        return;
      }
      if (r.kind !== 'ok') {
        const cause = causeOf(r.kind);
        // A search that failed keeps its own request: the box still holds its text, and the page buttons stay away until it's read.
        const standing = refetchErrorRef.current;
        setRefetchError(standing !== null && standing.page.q !== page.q ? { ...standing, cause } : { cause, archived: at.archived, page, segment: at.segment });
        searchedSinceFailure.current = false;
        failureNote.current = headingOf(cause);
        setSaid(failureNote.current);
        return;
      }
      const next = loadedOf(at.archived, r, page, at.segment);
      // A banner about a page just read (this one, or the one the run emptied) is answered. One about another still stands.
      const e = refetchErrorRef.current;
      const answered = e !== null && e.archived === at.archived && e.segment === at.segment && e.page.q === page.q && (sameCursor(e.page.cursor, page.cursor) || sameCursor(e.page.cursor, at.page.cursor));
      flushSync(() => {
        setShown(next);
        if (answered) setRefetchError(null);
      });
      if (answered) {
        failureNote.current = null;
        searchedSinceFailure.current = false;
      }
      // Ticks made during the run go with this load, and the bar with them; a row that held focus may be gone too.
      if (focusWasLost()) (next.endOfList ? endHeading.current : listHeading())?.focus();
      viewLoaded(at.archived, at.segment);
    });

  const archived = shown?.archived ?? initialArchived;
  // A load that lands is a new scope whatever it answered; the box's text counts only where it filters the rows.
  const bulk = useBulkSelection({
    scopeKey: `${archived}|${shown?.segment ?? ''}|${shown?.seq ?? 'none'}|${matches ? q : ''}`,
    offered: bulkOption !== undefined && bulkOption.offered && !(bulkOption.bar !== undefined && archived),
  });
  const rows = useMemo(() => {
    const f = shown ? (matches ? shown.items.filter((i) => matches(i, q.toLowerCase())) : shown.items) : [];
    return archived && archivedView?.order === 'newest-deleted-first' ? [...f].sort(newestDeletedFirst) : f;
  }, [shown, q, archived, matches, archivedView?.order]);

  if (isDenied) return <>{denied}</>;

  // A paged switch reads the search in the box and no cursor; a whole-view one reads the whole view. A switch to the live
  // view opens the segment last shown live (R10-1); a switch to Archived reads none.
  const switchTo = (to: boolean) => {
    // R10-3: a list with no Archived view never reads it, whichever slot asks.
    if (to && !hasArchivedView) return;
    bulk.clearNotice();
    void fetchView(to, 'switch', paging !== null ? { q: sent(qRef.current), cursor: null } : FIRST_PAGE, segmentOf(to, liveSegmentRef.current));
  };
  /** R10-1: a switch to another live segment, a view switch for every R8-1 rule. The segment on screen is not read again. */
  const switchToSegment = (to: string) => {
    if (shown !== null && !shown.archived && shown.segment === to) return;
    bulk.clearNotice();
    void fetchView(false, 'switch', { q: sent(qRef.current), cursor: null }, to);
  };
  /** The person changes the search. Where the box filters the rows, the ticks go now, so erasing the text doesn't bring them back. */
  const searchChanged = () => {
    bulk.clearNotice();
    if (matches) bulk.clear();
  };
  const clearSearch = () => {
    searchedSinceFailure.current = true;
    searchChanged();
    setQ('');
    searchRef.current?.focus();
    // A paged list reads the unsearched first page at once (no cursor); a whole-view one only stops filtering.
    if (paging !== null) settlePaged(sent(''));
  };
  /**
   * The rows on screen answer a search other than the settled one: a settle or a switch (which settles the box) failed, so
   * the rows are the older read's (RED H-1). Their cursors belong to that older search, and sending the settled one with
   * them would be served silently as a position in the wrong list: the pager is withdrawn until a read answers the settled
   * search (the banner's Retry, a new search, a switch).
   */
  // Its predicate (`refetchError.page.q`) and `goTo`'s (`settledQ`) are two expressions of one fact, equal while a search
  // can settle only by a read or a switch, and while every read sends the search amendment 1 names for it: a settle,
  // Clear search and Back to the first page the settled search; a switch the text in the box, which it settles as it
  // starts; a page press the rows' search (the guard below requires it to be the settled one); `reread()` and the
  // banner's Retry repeat a request. A change that lets a search settle without a fetch, or a read send another search,
  // must revisit both together.
  const rowsAnswerAnotherSearch = paging !== null && shown !== null && refetchError !== null && refetchError.page.q !== shown.page.q;
  /**
   * A page press (R8-1 item 2): its cursor, and the search the rows on screen answer, which the guard requires to be the
   * settled one (never the unsettled text). Ignored during any read, a reread included.
   */
  const goTo = (cursor: PageCursor) => {
    if (busy || rereading.current || shown === null || settledQ.current !== shown.page.q) return;
    bulk.clearNotice();
    void fetchView(shown.archived, 'page', { q: shown.page.q, cursor }, shown.segment);
  };
  /** The live segment on screen: the rows' (none in Archived); before any view has loaded, the one the list opens on. */
  const segment = segments === null ? undefined : shown !== null ? shown.segment : segmentOf(archived, liveSegment);
  const segmentControls = segments !== null ? { segment, switchToSegment } : {};
  const cols = segments !== null ? columns(archived, segment) : columns(archived);
  const headingText = typeof copy.heading === 'function' ? (segments !== null ? copy.heading(archived, segment) : copy.heading(archived)) : copy.heading;
  const searchLabel = searchCopy ? (typeof searchCopy.label === 'function' ? searchCopy.label(archived) : searchCopy.label) : '';
  const struck = archived && archivedView?.rows === 'struck' ? styles.struck : undefined;
  // The search the rows on screen answer. A paged list's rows answer the search they were read with (the SENT search, R14-2:
  // `shown.page.q` is what the read sent, never the box's typed text); a whole-view list's are filtered by the live box.
  const shownQ = paging !== null ? (shown?.page.q ?? '') : q;
  const ready = shown !== null && (shown.endOfList || rows.length > 0);

  return (
    <section className={styles.page} aria-labelledby={headingId}>
      {headingText !== null ? (
        <header className={styles.header}>
          <h1 ref={h1} tabIndex={-1}>
            {headingText}
          </h1>
        </header>
      ) : null}
      {/* Mounted from first render, above every branch below, so it never arrives already speaking (principle 6). */}
      <LiveRegion message={said} visuallyHidden />
      {header || shown ? (
        <div className={styles.toolbar}>
          {segments !== null && !archived ? (
            // R10-1: the segment control, live view only (a switch back from Archived opens the segment shown before it).
            <div role="group" aria-label={segments.name} className={styles.segments}>
              {segments.keys.map((key) => (
                <Button key={key} aria-pressed={key === segment} onClick={() => switchToSegment(key)}>
                  {segments.label(key)}
                </Button>
              ))}
            </div>
          ) : null}
          {header ? (
            <Slot render={header} v={{ archived, busy, loaded: shown !== null, switchTo, viewControlRef, ...segmentControls }} />
          ) : hasArchivedView ? (
            <ArchivedToggle ref={viewControlRef} archived={archived} busy={busy} onClick={() => switchTo(!archived)} label={copy.archived} />
          ) : null}
          {shown && searchCopy ? (
            // The hint sits outside the <label>, so it describes the box and is not part of its name.
            <SearchGroup hint={searchCopy.hint} hintId={searchHintId}>
              <label className={styles.search}>
                <span>{searchLabel}</span>
                <input
                  ref={searchRef}
                  type="search"
                  className={styles.searchInput}
                  placeholder={searchCopy.placeholder}
                  aria-describedby={searchCopy.hint !== undefined ? searchHintId : undefined}
                  maxLength={searchCopy.maxLength}
                  value={q}
                  onChange={(e) => {
                    // FE-R4 rule 1: a keystroke never writes the region; its settle does.
                    setQ(e.target.value);
                    searchedSinceFailure.current = true;
                    searchChanged();
                  }}
                />
              </label>
            </SearchGroup>
          ) : null}
          {tools ? <Slot render={tools} v={{ archived, segment, q: shownQ, ready, busy }} /> : null}
        </div>
      ) : null}
      {firstError ? (
        <RegionError key={firstError.gen} heading={headingOf(firstError.cause)} body={copy.loadFailed} retrying={busy} autoFocus={firstError.gen > 0} onRetry={() => void fetchView(initialArchived, 'first')} />
      ) : null}
      {shown ? (
        <>
          {refetchError ? <RefetchFailedBanner heading={headingOf(refetchError.cause)} body={LIST_STATES.refetchFailed} retrying={busy} onRetry={() => void fetchView(refetchError.archived, 'banner', refetchError.page, refetchError.segment)} /> : null}
          {notice ? (segments !== null ? notice(archived, refetchError !== null, segment, rows.length) : notice(archived, refetchError !== null)) : null}
          {bulkOption !== undefined && bulkOption.offered ? (
            // The bar's space is kept while there are rows to tick, so the first tick moves nothing under the pointer. The
            // messages come after it: the bar stays still when a run clears the last one.
            <>
              <div className={bulk.offered && rows.length > 0 ? styles.bulkSpace : styles.bulkNoSpace}>
                {bulkOption.bar !== undefined ? (
                  <Slot render={bulkOption.bar} v={{ bulk, items: shown.items, listBusy: busy, onReread: () => void rereadAfterBulk(), fallbackFocusRef: h1 }} />
                ) : (
                  <BulkBar
                    bulk={bulk}
                    mode={archived ? 'restore' : 'delete'}
                    nouns={bulkOption.nouns}
                    deleteEffect={bulkOption.deleteEffect}
                    restoreNote={bulkOption.restoreNote}
                    listBusy={busy}
                    maxMembers={bulkOption.maxMembers}
                    run={bulkOption.run(archived ? 'restore' : 'delete')}
                    onReread={() => void rereadAfterBulk()}
                    fallbackFocusRef={h1}
                  />
                )}
              </div>
              <BulkNotices bulk={bulk} />
              <BulkResultMessage bulk={bulk} fallbackFocusRef={h1} />
            </>
          ) : null}
          <Refetchable busy={busy}>
            {paging !== null && shown.endOfList ? (
              <EndOfList copy={segments !== null ? paging.noMore(shown.archived, shown.segment) : paging.noMore(shown.archived)} headingRef={endHeading} onFirstPage={() => void fetchView(shown.archived, 'top', { q: settledQ.current, cursor: null }, shown.segment)} />
            ) : rows.length === 0 ? (
              // The empty state on screen follows the live query; the announcement, the settled one (FE-R4 keeps this split).
              // A paged list's follows the search its rows were read with (`shownQ`).
              <EmptyBlock empty={empty} segmented={segments !== null} v={{ archived: shown.archived, q: shownQ, tenantHasRows: shown.tenantHasRows, busy, switchTo, clearSearch, ...segmentControls }} />
            ) : (
              <TableScroll {...(headingText !== null ? { label: headingText } : { labelledBy: headingId! })}>
                <table className={styles.table} aria-label={headingText ?? undefined} aria-labelledby={headingText === null ? headingId : undefined}>
                  {archived && archivedView?.caption !== undefined ? <caption>{archivedView.caption}</caption> : null}
                  <thead>
                    <tr>
                      <BulkHeaderCheckbox bulk={bulk} pageIds={rows.map((item) => item.id)} />
                      {cols.map((c) => (
                        <th key={c.header} scope="col" data-number={c.number}>
                          {c.header}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((item) => (
                      <tr key={item.id} className={struck}>
                        {bulkOption !== undefined ? <BulkRowCheckbox bulk={bulk} id={item.id} firstColumn={bulkOption.firstColumn(item)} /> : null}
                        {cols.map((c) => (
                          <td key={c.header} data-number={c.number}>{c.cell(item)}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableScroll>
            )}
          </Refetchable>
          {footer ? footer(rows) : null}
          {paging !== null && !shown.endOfList && !rowsAnswerAnotherSearch && (shown.previous !== null || shown.next !== null) ? (
            <div className={styles.pager}>
              {/* Both slots always render (null or a button), so a button's node survives a page change and keeps focus. */}
              {shown.previous !== null ? (
                <Button size="sm" onClick={() => goTo({ before: shown.previous! })}>
                  {paging.pager(archived).previous}
                </Button>
              ) : null}
              {shown.next !== null ? (
                <Button size="sm" onClick={() => goTo({ after: shown.next! })}>
                  {paging.pager(archived).next}
                </Button>
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
