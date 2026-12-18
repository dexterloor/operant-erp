'use client';

import { useRouter } from 'next/navigation';
import { useId, useLayoutEffect, useRef, useState, useTransition } from 'react';
import { flushSync } from 'react-dom';
import { RegionError } from '@/components/states/PageStates';
import { LiveRegion, useLiveRegion } from '@/components/ui/LiveRegion';
import { COULD_NOT_REACH, WENT_WRONG } from '@/copy/headings';
import { OVERVIEW } from '@/copy/overview';
import { ACTION_DEADLINES_MS, startDeadline } from '@/lib/bff/deadline';
import { readOf } from '@/lib/bff/reads';
import { loadReorderSummary, type SummaryLoad } from '@/lib/overview/load';
import { focusWasLost } from '../ArchivableList';
import { useApiCaller } from '../BffProvider';
import listStyles from '../Lists.module.css';
import styles from './Overview.module.css';

// Overview's one number (overview-design.md Revision 1 §3.3, as amended by overview-o1-final-red.md). The server page reads it;
// Retry is the view's only read. First paint moves no focus and says nothing. Retry success: commit, then focus the headline
// only if focus was lost with the Retry button, then one announcement (FE-D1's order). Retry failure: the new region error's
// heading takes focus, and the status region says nothing.

/** A Retry's answer, tied to the props it was asked under: new props always win. `gen` counts the answers shown. */
interface Retried {
  readonly from: SummaryLoad;
  readonly value: SummaryLoad;
  readonly gen: number;
}

export function OverviewView({ initial }: { initial: SummaryLoad }) {
  const router = useRouter();
  const caller = useApiCaller();
  const region = useLiveRegion();
  const id = useId();
  const headline = useRef<HTMLHeadingElement>(null);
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

  const answered = retried !== null && retried.from === initial ? retried : null;
  const shown = answered !== null ? answered.value : initial;

  const retry = async () => {
    if (running.current) return;
    running.current = true;
    const from = initial;
    region.clear();
    setReading(true);
    const deadline = startDeadline(ACTION_DEADLINES_MS.reread);
    let next: SummaryLoad;
    try {
      next = await loadReorderSummary(readOf(caller), deadline.signal);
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
      startRefresh(() => router.refresh());
      return;
    }
    const value = next;
    const show = () => setRetried((r) => ({ from, value, gen: (r?.gen ?? 0) + 1 }));
    if (value.kind !== 'ok') {
      show();
      return;
    }
    flushSync(show);
    if (focusWasLost()) headline.current?.focus();
    region.announce(value.count === 0 ? OVERVIEW.nothing : OVERVIEW.needsReordering(value.count));
  };

  return (
    <section className={listStyles.page}>
      <LiveRegion message={region.message} visuallyHidden />
      <header className={listStyles.header}>
        <h1 tabIndex={-1}>{OVERVIEW.heading}</h1>
      </header>
      {shown.kind === 'ok' ? (
        <section className={listStyles.page} aria-labelledby={id}>
          <h2 id={id} ref={headline} tabIndex={-1}>
            {shown.count === 0 ? (
              OVERVIEW.nothing
            ) : (
              <>
                <span className={styles.figure}>{shown.count}</span>
                {OVERVIEW.needsReorderingRest(shown.count)}
              </>
            )}
          </h2>
          <p>{shown.count === 0 ? OVERVIEW.nothingBody : OVERVIEW.needsBody}</p>
          <p>{OVERVIEW.countNote}</p>
        </section>
      ) : (
        // Keyed by the answer: each failed Retry mounts a new region error, whose heading takes focus. On first paint, and when
        // the page itself was read again, the error is ordinary content and focus stays where it is.
        <RegionError
          key={retried?.gen ?? 0}
          autoFocus={answered !== null}
          heading={shown.kind === 'unreachable' ? COULD_NOT_REACH : WENT_WRONG}
          body={OVERVIEW.summaryFailed}
          onRetry={() => void retry()}
          retrying={reading || refreshing}
        />
      )}
    </section>
  );
}
