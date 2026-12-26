'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useId, useLayoutEffect, useRef, useState, useTransition } from 'react';
import { flushSync } from 'react-dom';
import { RegionError } from '@/components/states/PageStates';
import { LiveRegion, useLiveRegion } from '@/components/ui/LiveRegion';
import { COULD_NOT_REACH, WENT_WRONG } from '@/copy/headings';
import { OVERVIEW } from '@/copy/overview';
import { ACTION_DEADLINES_MS, startDeadline } from '@/lib/bff/deadline';
import { readOf } from '@/lib/bff/reads';
import { loadOverview, loadReorderSuggestions, type OverviewLoad } from '@/lib/overview/load';
import { focusWasLost } from '../ArchivableList';
import { useApiCaller } from '../BffProvider';
import listStyles from '../Lists.module.css';
import { OrderLinks } from './OrderLinks';
import styles from './Overview.module.css';
import { SuggestionsTable, type SuggestionRights } from './SuggestionsTable';

// Overview (overview-design.md Revision 1 §3.3; overview-o2-build-brief.md §6, §7): the number and, for a viewer who may have
// it, the list behind it. The server page reads them; Retry is the view's only read. First paint moves no focus and says
// nothing.
//
// There are two Retries, and never both on screen. With no number on screen, Retry asks for everything again. With a number
// and a failed list, it asks for the list alone: the number stays, and changes only when the rows arrive to count (R20-2).
// Success: commit, then move focus only if it was lost with the Retry button, then one announcement (FE-D1's order). A repeat
// failure: the new error's heading takes focus, and the status region says nothing.

/** A Retry's answer, tied to the props it was asked under: new props always win. `gen` counts the answers shown. */
interface Retried {
  readonly from: OverviewLoad;
  readonly value: OverviewLoad;
  readonly gen: number;
  /** The list failed again under the same number: its new error takes focus. Not when the number itself has just arrived. */
  readonly focusListError: boolean;
}

/** The number on screen, or null while there is none. */
const countOf = (v: OverviewLoad): number | null => (v.kind === 'list' ? v.rows.length : v.kind === 'count' ? v.count : null);
const headlineOf = (count: number) => (count === 0 ? OVERVIEW.nothing : OVERVIEW.needsReordering(count));

export interface OverviewViewProps extends SuggestionRights {
  initial: OverviewLoad;
  /** This viewer may have the list: Retry asks for it. */
  wantsList: boolean;
  canOpenItems: boolean;
  /** This viewer may start a purchase order from the list: the links to it. */
  canOrder: boolean;
  /** Role proposals wait for this owner's decision. One yes or no: no name, count or row comes here. */
  proposalsWaiting: boolean;
}

export function OverviewView({ initial, wantsList, canOpenItem, canOpenSupplier, canOpenItems, canEditItem, canOrder, proposalsWaiting }: OverviewViewProps) {
  const router = useRouter();
  const caller = useApiCaller();
  const region = useLiveRegion();
  const headlineId = useId();
  const listHeadingId = useId();
  const headline = useRef<HTMLHeadingElement>(null);
  const listHeading = useRef<HTMLHeadingElement>(null);
  const [retried, setRetried] = useState<Retried | null>(null);
  const [reading, setReading] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  // A second press in the same tick reaches the handler before `reading` has rendered.
  const running = useRef(false);
  // The props on screen now (not the press-time ones), for the stale-answer check.
  const initialRef = useRef(initial);
  useLayoutEffect(() => {
    initialRef.current = initial;
  });
  // Set before a 403 asks the server page again: its new page may drop the Retry button that holds focus.
  const refreshed = useRef(false);
  useLayoutEffect(() => {
    if (!refreshed.current) return;
    refreshed.current = false;
    if (focusWasLost()) headline.current?.focus();
  }, [initial]);

  const answered = retried !== null && retried.from === initial ? retried : null;
  const shown = answered !== null ? answered.value : initial;
  const count = countOf(shown);
  const listFailure = shown.kind === 'count' && shown.list !== 'none' ? shown.list : null;
  const rows = shown.kind === 'list' && shown.rows.length > 0 ? shown.rows : null;
  const noItems = shown.kind === 'list' && shown.rows.length === 0 && !shown.tenantHasRows;

  /** One Retry: one deadline, one read at a time. `settle` gets an answer the view shows; a 401, a 403 and a stale one never reach it. */
  const attempt = async <T extends { readonly kind: string }>(ask: (signal: AbortSignal) => Promise<T>, settle: (next: T, show: (value: OverviewLoad, focusListError: boolean) => void) => void) => {
    if (running.current) return;
    running.current = true;
    const from = initial;
    region.clear();
    setReading(true);
    const deadline = startDeadline(ACTION_DEADLINES_MS.reread);
    let next: T;
    try {
      next = await ask(deadline.signal);
    } finally {
      deadline.cancel();
      running.current = false;
      setReading(false);
    }
    // The page was read again while this was pending: its answer is the newer one.
    if (initialRef.current !== from) return;
    // A 401: the caller's session hooks show the session-ended notice.
    if (next.kind === 'session-ended') return;
    if (next.kind === 'forbidden') {
      // Ask the server page again; Retry stays busy until it answers.
      refreshed.current = true;
      startRefresh(() => router.refresh());
      return;
    }
    settle(next, (value, focusListError) => setRetried((r) => ({ from, value, gen: (r?.gen ?? 0) + 1, focusListError })));
  };

  /** No number on screen: ask for everything. There is no first page to keep quick, so a slow list still gets its number. */
  const retryAll = () =>
    attempt(
      (signal) => loadOverview(readOf(caller), { list: wantsList, giveUpAfterMs: Number.POSITIVE_INFINITY }, signal),
      (next, show) => {
        const n = countOf(next);
        if (n === null) {
          show(next, false);
          return;
        }
        flushSync(() => show(next, false));
        if (focusWasLost()) headline.current?.focus();
        const sentence = headlineOf(n);
        region.announce(next.kind === 'count' && next.list !== 'none' ? OVERVIEW.withListFailed(sentence) : sentence);
      },
    );

  /** `onScreen` stands under a failed list: ask for the list alone. */
  const retryList = (onScreen: number) =>
    attempt(
      (signal) => loadReorderSuggestions(readOf(caller), signal),
      (next, show) => {
        if (next.kind !== 'ok') {
          show({ kind: 'count', count: onScreen, list: next.kind === 'unreachable' ? 'unreachable' : 'failed' }, true);
          return;
        }
        flushSync(() => show({ kind: 'list', rows: next.rows, tenantHasRows: next.tenantHasRows }, false));
        if (focusWasLost()) (next.rows.length === 0 ? headline : listHeading).current?.focus();
        region.announce(headlineOf(next.rows.length));
      },
    );

  return (
    <section className={listStyles.page}>
      <LiveRegion message={region.message} visuallyHidden />
      <header className={listStyles.header}>
        <h1 tabIndex={-1}>{OVERVIEW.heading}</h1>
      </header>
      {proposalsWaiting ? (
        <>
          <p>{OVERVIEW.proposalsWaiting}</p>
          <p>
            {/* Not read in advance: that page's rows hold names, and none may reach Overview. */}
            <Link href="/admin/users/role-proposals" prefetch={false}>
              {OVERVIEW.viewProposals}
            </Link>
          </p>
        </>
      ) : null}
      {count !== null ? (
        <section className={listStyles.page} aria-labelledby={headlineId}>
          <h2 id={headlineId} ref={headline} tabIndex={-1}>
            {count === 0 ? (
              OVERVIEW.nothing
            ) : (
              <>
                <span className={styles.figure}>{count}</span>
                {OVERVIEW.needsReorderingRest(count)}
              </>
            )}
          </h2>
          {noItems ? (
            <>
              <p>{OVERVIEW.noItems}</p>
              {canOpenItems ? (
                <p>
                  <Link href="/items">{OVERVIEW.viewItems}</Link>
                </p>
              ) : null}
            </>
          ) : (
            <>
              <p>{count === 0 ? OVERVIEW.nothingBody : OVERVIEW.needsBody}</p>
              <p>{OVERVIEW.countNote}</p>
            </>
          )}
        </section>
      ) : (
        // Keyed by the answer: each failed Retry mounts a new region error, whose heading takes focus. On first paint, and when
        // the page itself was read again, the error is ordinary content and focus stays where it is.
        <RegionError
          key={retried?.gen ?? 0}
          autoFocus={answered !== null}
          heading={shown.kind === 'unreachable' ? COULD_NOT_REACH : WENT_WRONG}
          body={OVERVIEW.summaryFailed}
          onRetry={() => void retryAll()}
          retrying={reading || refreshing}
        />
      )}
      {count !== null && (rows !== null || listFailure !== null) ? (
        <section className={listStyles.page} aria-labelledby={listHeadingId}>
          <h2 id={listHeadingId} ref={listHeading} tabIndex={-1}>
            {OVERVIEW.listHeading}
          </h2>
          {rows !== null ? (
            <>
              {canOrder ? <OrderLinks rows={rows} /> : null}
              <SuggestionsTable rows={rows} listHeadingId={listHeadingId} canOpenItem={canOpenItem} canOpenSupplier={canOpenSupplier} canEditItem={canEditItem} />
            </>
          ) : (
            // `answered`, not `retried`: an answer to an older page may not take focus from a newer one.
            <RegionError
              key={retried?.gen ?? 0}
              autoFocus={answered !== null && answered.focusListError}
              heading={listFailure === 'unreachable' ? COULD_NOT_REACH : WENT_WRONG}
              body={OVERVIEW.listFailed}
              onRetry={() => void retryList(count)}
              retrying={reading || refreshing}
            />
          )}
        </section>
      ) : null}
    </section>
  );
}
