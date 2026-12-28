'use client';

import { useCallback, useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { AUDIT_LOG, AUDIT_LOG_PAGING, auditEventSentence, auditPageShown, expectedDateSentence, HISTORY, HISTORY_COVERS, HISTORY_COVERS_ALONE, writtenTextLabel } from '@/copy/audit';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { asksForParts, loadRecordHistory, partsOperationOf, type HistoryRow, type RecordHistory, type RecordHistoryLoad } from '@/lib/audit/load';
import { ACTION_DEADLINES_MS, startDeadline } from '@/lib/bff/deadline';
import { readOf, type PageRequest, type Read } from '@/lib/bff/reads';
import { gateCode } from '@/lib/bff/surface';
import { dayOf, formatDateTime, formatDay } from '@/lib/format/dates';
import { ArchivableList, type Column, type Paging } from './ArchivableList';
import { useApiCaller, useViewerTimeZone } from './BffProvider';
import styles from './History.module.css';
import listStyles from './Lists.module.css';

/** A History of a kind of record that has its sentence in `HISTORY_COVERS`. */
export type PageHistory = RecordHistory<keyof typeof HISTORY_COVERS>;

export interface HistorySectionProps {
  /** What the server read for this page (`recordHistory`). A viewer without the permission has none, and the page shows no section. */
  history: PageHistory;
  /** The operation that reads the record itself: a History also needs its permission. */
  recordRead: string;
  /**
   * What this record's events change, as the page shows it now (an invoice: its version). Each time it changes, the section reads its
   * own first page again. For a page that learns of a change in the browser without refreshing. A page that also refreshes takes
   * it from `useHistoryAsOf`. Absent: the section reads nothing by itself.
   */
  asOf?: string;
}

/**
 * `asOf` for a page that also refreshes from the server, and whose record has parts that are written without a refresh. The page calls
 * `onMayHaveChanged` whenever a part may have changed. Changes are counted, not compared: two writes are two readings. A History from
 * a refresh may have been read before the last such write, and the section always takes it, so it is then read again.
 */
export function useHistoryAsOf(history: PageHistory | null): { readonly asOf: string; readonly onMayHaveChanged: () => void } {
  const [written, setWritten] = useState(0);
  const onMayHaveChanged = useCallback(() => setWritten((n) => n + 1), []);
  return { asOf: history === null || written === 0 ? '0' : `${written} ${history.readId}`, onMayHaveChanged };
}

const labelOf = (operation: string): string => {
  const code = gateCode(operation);
  return (code !== null ? PERMISSION_LABELS[code]?.label : undefined) ?? '';
};

/** The permission of its own that this kind's parts need, as it is shown to people, or null. */
const partsLabelOf = (type: string): string | null => {
  const operation = partsOperationOf(type);
  return operation === null ? null : labelOf(operation);
};

/** What this History lists and leaves out. Without its parts it says so: a short list must not look whole. */
const coversOf = (subject: PageHistory['subject']): string => {
  const alone = HISTORY_COVERS_ALONE[subject.type];
  return alone === undefined || asksForParts(subject) ? HISTORY_COVERS[subject.type] : alone(partsLabelOf(subject.type) ?? '');
};

/**
 * What the list is started afresh for: a new newest event, or any failure. An answer with the same newest event leaves the list, and
 * the reader's place in it, alone, unless parts are now asked for and weren't, or the reverse (the section's `key`). A failure is told by its read, not its kind: a second one like the first must still be shown.
 */
const keyOf = ({ load, readId }: PageHistory): string => (load.kind === 'ok' ? (load.items[0]?.id ?? 'empty') : readId);

/**
 * A row's sentence, for the row and for what is spoken after a page press. Where the API serves what changed, that is what it says; it
 * is chosen by that being there, not by the event's code. The days are UTC days, as they were chosen, never the viewer's.
 */
function historySentence({ event_type, expected_date_change: change }: HistoryRow): ReturnType<typeof auditEventSentence> {
  if (change === null || (change.old_expected_at === null && change.new_expected_at === null)) return auditEventSentence(event_type);
  const day = (at: string | null) => (at === null ? null : formatDay(dayOf(at)));
  return { sentence: expectedDateSentence(day(change.old_expected_at), day(change.new_expected_at)), unknownCode: null };
}

/**
 * The sentence and, under it, what the person wrote, as they typed it: plain text, its lines kept. It has an element of its own that
 * is isolated, so a character in it that turns the writing direction round can't reorder the name or the time beside it.
 */
function Happened({ row }: { row: HistoryRow }) {
  const { sentence, unknownCode } = historySentence(row);
  return (
    <>
      {sentence}
      {unknownCode !== null ? (
        <>
          {' '}
          <code className={styles.breakable}>{unknownCode}</code>
        </>
      ) : null}
      {row.note !== null ? (
        <p className={styles.written}>
          {writtenTextLabel(row.subject_type)}{' '}
          <span dir="auto" className={styles.writtenText}>
            {row.note}
          </span>
        </p>
      ) : null}
    </>
  );
}

/** When · What happened · Who, as on the Audit log, but never a former name (SEC, PC-11). Nothing here is a link: the page is the record. */
function historyColumns(timeZone: string, viewerId: string): Column<HistoryRow>[] {
  return [
    { header: AUDIT_LOG.when, cell: (row) => <time dateTime={row.occurred_at}>{formatDateTime(row.occurred_at, timeZone)}</time> },
    { header: AUDIT_LOG.whatHappened, cell: (row) => <Happened row={row} /> },
    {
      header: AUDIT_LOG.who,
      cell: (row) => <span className={styles.person}>{row.actor?.id === viewerId ? HISTORY.you(row.who) : row.who}</span>,
    },
  ];
}

/**
 * The History to show: the server's, or a newer one read here because `asOf` changed. Changes are counted, not compared with the last
 * value read: a record can come back to a value it had, with new events. Only the newest read counts, and a new value from the server
 * comes before any of them. A failure is shown like any other read's. Signed out, nothing changes: the transport has left the page.
 * Once refused it asks no more: each refusal is written to the trail against the person. A refused value from the server counts at
 * once, before the list has said so.
 */
function useShownHistory(given: PageHistory, asOf: string | undefined, refused: boolean): PageHistory {
  const caller = useApiCaller();
  const [own, setOwn] = useState<{ readonly given: string; readonly history: PageHistory } | null>(null);
  const [change, setChange] = useState({ asOf, n: 0 });
  if (change.asOf !== asOf) setChange({ asOf, n: change.n + 1 });
  const readAgain = useEffectEvent((n: number) => {
    if (refused || given.load.kind === 'forbidden') return undefined;
    let dropped = false;
    const d = startDeadline(ACTION_DEADLINES_MS.reread);
    void loadRecordHistory(readOf(caller), given.subject, { q: '', cursor: null }, d.signal)
      .catch((): RecordHistoryLoad => ({ kind: 'server-error' }))
      .then((load) => {
        d.cancel();
        if (dropped || load.kind === 'session-ended') return;
        setOwn({ given: given.readId, history: { ...given, load, readId: `${given.readId} ${n}` } });
      });
    return () => {
      dropped = true;
      d.cancel();
    };
  });
  useEffect(() => (change.n === 0 ? undefined : readAgain(change.n)), [change.n]);
  return own !== null && own.given === given.readId ? own.history : given;
}

/**
 * A record page's History: its recorded events, newest first as served, paged inside the page, with no search and no Archived view.
 * What it lists and leaves out stands above the rows, or above the empty sentence. When the first read failed there is only the
 * heading, the error and Retry. When it starts afresh it takes focus only if the reader was inside it: the button they were on may be
 * gone, so its heading has it. It also starts afresh when it was showing that the permission was lost and it has been read since.
 */
export function HistorySection({ history: given, recordRead, asOf }: HistorySectionProps) {
  const [refused, setRefused] = useState(false);
  const history = useShownHistory(given, asOf, refused);
  const { readId } = history;
  const [run, setRun] = useState({ readId, n: 0 });
  if (run.readId !== readId) {
    setRun({ readId, n: refused ? run.n + 1 : run.n });
    setRefused(false);
  }
  // Parts gained or lost start it afresh too, even with the same newest event: the rows must follow what is said above them.
  const key = `${keyOf(history)} ${asksForParts(history.subject)} ${run.n}`;
  const box = useRef<HTMLDivElement>(null);
  const readerInside = useRef(false);
  const onRefused = useCallback(() => setRefused(true), []);
  const onLeaving = useCallback(() => {
    readerInside.current = box.current?.contains(document.activeElement) ?? false;
  }, []);
  useLayoutEffect(() => {
    if (!readerInside.current) return;
    readerInside.current = false;
    box.current?.querySelector('h2')?.focus();
  }, [key]);
  return (
    <div ref={box}>
      <HistoryList key={key} history={history} recordRead={recordRead} onRefused={onRefused} onLeaving={onLeaving} />
    </div>
  );
}

/** The refused state, which says when it is shown: a page press can bring it as well as the first read. */
function Refused({ onShown, children }: { onShown: () => void; children: ReactNode }) {
  useEffect(() => onShown(), [onShown]);
  return <>{children}</>;
}

/** `onLeaving` is called as this list is taken away, while its elements are still on the page. */
function HistoryList({ history: { subject, load: initial, viewerId }, recordRead, onRefused, onLeaving }: Omit<HistorySectionProps, 'asOf'> & { onRefused: () => void; onLeaving: () => void }) {
  useLayoutEffect(() => onLeaving, [onLeaving]);
  const timeZone = useViewerTimeZone();
  const headingId = useId();
  const load = (read: Read, _archived: boolean, page: PageRequest, signal: AbortSignal) => loadRecordHistory(read, subject, page, signal);
  const paging: Paging<HistoryRow> = {
    pager: () => AUDIT_LOG_PAGING.pager,
    noMore: () => AUDIT_LOG_PAGING.noMore,
    pageShown: (rows) => auditPageShown(rows.length, formatDateTime(rows[0]!.occurred_at, timeZone), formatDateTime(rows[rows.length - 1]!.occurred_at, timeZone), historySentence(rows[0]!).sentence),
  };
  const heading = (
    <h2 id={headingId} tabIndex={-1}>
      {HISTORY.heading}
    </h2>
  );
  return (
    <ArchivableList<HistoryRow>
      paging={paging}
      initial={initial}
      load={load}
      search={false}
      columns={() => historyColumns(timeZone, viewerId)}
      copy={{ heading: null, archived: '', loadFailed: HISTORY.loadFailed, shown: AUDIT_LOG.shown }}
      headingId={headingId}
      header={() => heading}
      notice={() =>
        [AUDIT_LOG.newestFirst(timeZone), coversOf(subject), HISTORY.namesNow].map((sentence) => (
          <p key={sentence} className={listStyles.muted}>
            {sentence}
          </p>
        ))
      }
      empty={() => ({ heading: HISTORY.empty })}
      denied={
        <Refused onShown={onRefused}>
          {heading}
          <p>{HISTORY.denied(labelOf('ListAuditRecords'), labelOf(recordRead), asksForParts(subject) ? partsLabelOf(subject.type) : null)}</p>
        </Refused>
      }
    />
  );
}
