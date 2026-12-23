'use client';

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { AUDIT_LOG, AUDIT_LOG_PAGING, auditEventSentence, auditPageShown, HISTORY, HISTORY_COVERS } from '@/copy/audit';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { loadRecordHistory, type AuditRow, type RecordHistory } from '@/lib/audit/load';
import type { PageRequest, Read } from '@/lib/bff/reads';
import { gateCode } from '@/lib/bff/surface';
import { formatDateTime } from '@/lib/format/dates';
import { ArchivableList, type Column, type Paging } from './ArchivableList';
import { useViewerTimeZone } from './BffProvider';
import styles from './History.module.css';
import listStyles from './Lists.module.css';

/** A History of a kind of record that has its sentence in `HISTORY_COVERS`. */
export type PageHistory = RecordHistory<keyof typeof HISTORY_COVERS>;

export interface HistorySectionProps {
  /** What the server read for this page (`recordHistory`). A viewer without the permission has none, and the page shows no section. */
  history: PageHistory;
  /** The operation that reads the record itself: a History also needs its permission. */
  recordRead: string;
  /** The signed-in person's id: their own rows read "(you)". */
  viewerId: string;
}

const labelOf = (operation: string): string => {
  const code = gateCode(operation);
  return (code !== null ? PERMISSION_LABELS[code]?.label : undefined) ?? '';
};

/**
 * What the list is started afresh for: a new newest event, or any failure. An answer with the same newest event leaves the list, and
 * the reader's place in it, alone. A failure is told by its read, not its kind: a second one like the first must still be shown.
 */
const keyOf = ({ load, readId }: PageHistory): string => (load.kind === 'ok' ? (load.items[0]?.id ?? 'empty') : readId);

function Happened({ row }: { row: AuditRow }) {
  const { sentence, unknownCode } = auditEventSentence(row.event_type);
  return (
    <>
      {sentence}
      {unknownCode !== null ? (
        <>
          {' '}
          <code className={styles.breakable}>{unknownCode}</code>
        </>
      ) : null}
    </>
  );
}

/** When · What happened · Who, as on the Audit log. Nothing here is a link: the page is the record. */
function historyColumns(timeZone: string, viewerId: string): Column<AuditRow>[] {
  return [
    { header: AUDIT_LOG.when, cell: (row) => <time dateTime={row.occurred_at}>{formatDateTime(row.occurred_at, timeZone)}</time> },
    { header: AUDIT_LOG.whatHappened, cell: (row) => <Happened row={row} /> },
    {
      header: AUDIT_LOG.who,
      cell: (row) => (
        <>
          <span className={styles.person}>{row.actor?.id === viewerId ? HISTORY.you(row.who) : row.who}</span>
          {row.recordedAs !== null ? <p className={styles.second}>{AUDIT_LOG.recordedAs(row.recordedAs)}</p> : null}
        </>
      ),
    },
  ];
}

/**
 * A record page's History: its recorded events, newest first as served, paged inside the page, with no search and no Archived view.
 * What it lists and leaves out stands above the rows, or above the empty sentence. When the first read failed there is only the
 * heading, the error and Retry. When it starts afresh it takes focus only if the reader was inside it: the button they were on may be
 * gone, so its heading has it. It also starts afresh when it was showing that the permission was lost and the server has read it since.
 */
export function HistorySection(props: HistorySectionProps) {
  const { readId } = props.history;
  const [refused, setRefused] = useState(false);
  const [run, setRun] = useState({ readId, n: 0 });
  if (run.readId !== readId) {
    setRun({ readId, n: refused ? run.n + 1 : run.n });
    setRefused(false);
  }
  const key = `${keyOf(props.history)} ${run.n}`;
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
      <HistoryList key={key} {...props} onRefused={onRefused} onLeaving={onLeaving} />
    </div>
  );
}

/** The refused state, which says when it is shown: a page press can bring it as well as the first read. */
function Refused({ onShown, children }: { onShown: () => void; children: ReactNode }) {
  useEffect(() => onShown(), [onShown]);
  return <>{children}</>;
}

/** `onLeaving` is called as this list is taken away, while its elements are still on the page. */
function HistoryList({ history: { subject, load: initial }, recordRead, viewerId, onRefused, onLeaving }: HistorySectionProps & { onRefused: () => void; onLeaving: () => void }) {
  useLayoutEffect(() => onLeaving, [onLeaving]);
  const timeZone = useViewerTimeZone();
  const headingId = useId();
  const load = (read: Read, _archived: boolean, page: PageRequest, signal: AbortSignal) => loadRecordHistory(read, subject, page, signal);
  const paging: Paging<AuditRow> = {
    pager: () => AUDIT_LOG_PAGING.pager,
    noMore: () => AUDIT_LOG_PAGING.noMore,
    pageShown: (rows) => auditPageShown(rows.length, formatDateTime(rows[0]!.occurred_at, timeZone), formatDateTime(rows[rows.length - 1]!.occurred_at, timeZone), auditEventSentence(rows[0]!.event_type).sentence),
  };
  const heading = (
    <h2 id={headingId} tabIndex={-1}>
      {HISTORY.heading}
    </h2>
  );
  return (
    <ArchivableList<AuditRow>
      paging={paging}
      initial={initial}
      load={load}
      search={false}
      columns={() => historyColumns(timeZone, viewerId)}
      copy={{ heading: null, archived: '', loadFailed: HISTORY.loadFailed, shown: AUDIT_LOG.shown }}
      headingId={headingId}
      header={() => heading}
      notice={() =>
        [AUDIT_LOG.newestFirst(timeZone), HISTORY_COVERS[subject.type]].map((sentence) => (
          <p key={sentence} className={listStyles.muted}>
            {sentence}
          </p>
        ))
      }
      empty={() => ({ heading: HISTORY.empty })}
      denied={
        <Refused onShown={onRefused}>
          {heading}
          <p>{HISTORY.denied(labelOf('ListAuditRecords'), labelOf(recordRead))}</p>
        </Refused>
      }
    />
  );
}
