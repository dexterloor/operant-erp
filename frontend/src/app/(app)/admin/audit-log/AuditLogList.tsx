'use client';

import Link from 'next/link';
import { AUDIT_LOG, AUDIT_LOG_PAGING, auditEventSentence, auditRecordWord } from '@/copy/audit';
import { loadAuditLog, type AuditLogLoad, type AuditRow } from '@/lib/audit/load';
import { auditPersonHref, auditRecordOf, type Openable } from '@/lib/audit/subject';
import type { PageRequest, Read } from '@/lib/bff/reads';
import { formatDateTime } from '@/lib/format/dates';
import { ArchivableList, type Column, type PagedLoad, type Paging } from '../../ArchivableList';
import { useViewerTimeZone } from '../../BffProvider';
import listStyles from '../../Lists.module.css';
import styles from './AuditLog.module.css';
import { AuditLogDenied } from './AuditLogStates';

export interface AuditLogListProps {
  /** `ListAuditLogEntries`' first page, read on the server. */
  initial: AuditLogLoad;
  /** Which record pages the viewer may open, worked out on the server. */
  openable: Openable;
}

const asPaged = (r: AuditLogLoad): PagedLoad<AuditRow> => r;
const load = async (read: Read, _archived: boolean, page: PageRequest, signal: AbortSignal) => asPaged(await loadAuditLog(read, page, signal));

/** The sentence, then the kind of record under it: a link where the viewer can open it, a word otherwise, nothing when there is none. */
function Happened({ row, when, openable }: { row: AuditRow; when: string; openable: Openable }) {
  const { sentence, unknownCode } = auditEventSentence(row.event_type);
  const record = auditRecordOf(row, openable);
  const word = record.kind === 'none' ? '' : auditRecordWord(record.type);
  return (
    <>
      {sentence}
      {unknownCode !== null ? (
        <>
          {' '}
          <code className={styles.breakable}>{unknownCode}</code>
        </>
      ) : null}
      {record.kind === 'link' ? (
        <p className={styles.record}>
          <Link href={record.href} aria-label={AUDIT_LOG.recordLinkName(word, sentence, when)}>
            {word}
          </Link>
        </p>
      ) : null}
      {record.kind === 'text' ? <p className={styles.second}>{word}</p> : null}
    </>
  );
}

/** The account's email, with a preferred line break before its last "@" (F-E5). Its text is unchanged. */
function EmailText({ email }: { email: string }) {
  const at = email.lastIndexOf('@');
  if (at <= 0) return <>{email}</>;
  return (
    <>
      {email.slice(0, at)}
      <wbr />
      {email.slice(at)}
    </>
  );
}

/** Today's name, and one line under it: the account's email as plain text, or the name recorded at the time when it differs. */
function Who({ row, openable }: { row: AuditRow; openable: Openable }) {
  const href = auditPersonHref(row.actor, openable);
  return (
    <>
      {href !== null ? (
        <span className={styles.person}>
          <Link href={href}>{row.who}</Link>
        </span>
      ) : (
        <span className={styles.person}>{row.who}</span>
      )}
      {row.account !== null ? (
        <p className={styles.second}>
          <EmailText email={row.account} />
        </p>
      ) : null}
      {row.recordedAs !== null ? <p className={styles.second}>{AUDIT_LOG.recordedAs(row.recordedAs)}</p> : null}
    </>
  );
}

/** When · What happened · Who. When is plain text that takes no focus: the notice names the zone, so no row needs a tooltip. */
function auditLogColumns(timeZone: string, openable: Openable): Column<AuditRow>[] {
  return [
    { header: AUDIT_LOG.when, cell: (row) => <time dateTime={row.occurred_at}>{formatDateTime(row.occurred_at, timeZone)}</time> },
    { header: AUDIT_LOG.whatHappened, cell: (row) => <Happened row={row} when={formatDateTime(row.occurred_at, timeZone)} openable={openable} /> },
    { header: AUDIT_LOG.who, cell: (row) => <Who row={row} openable={openable} /> },
  ];
}

/**
 * `/admin/audit-log`. Paged by the server (R8-1), newest first as served, never re-sorted. No Archived view (an event is never
 * deleted) and no search. Limit, stated: two pages inside one rendered minute that start with the same event are spoken alike.
 */
export function AuditLogList({ initial, openable }: AuditLogListProps) {
  const timeZone = useViewerTimeZone();
  const paging: Paging<AuditRow> = {
    pager: () => AUDIT_LOG_PAGING.pager,
    noMore: () => AUDIT_LOG_PAGING.noMore,
    pageShown: (rows) => {
      const newest = formatDateTime(rows[0]!.occurred_at, timeZone);
      const oldest = formatDateTime(rows[rows.length - 1]!.occurred_at, timeZone);
      const { sentence } = auditEventSentence(rows[0]!.event_type);
      if (rows.length === 1) return AUDIT_LOG_PAGING.liveOne(newest, sentence);
      // The rendered times have no seconds, so the strings are compared.
      return newest === oldest ? AUDIT_LOG_PAGING.liveRangeSameTime(rows.length, newest, sentence) : AUDIT_LOG_PAGING.liveRange(rows.length, newest, oldest, sentence);
    },
  };
  return (
    <ArchivableList<AuditRow>
      paging={paging}
      initial={asPaged(initial)}
      load={load}
      search={false}
      columns={() => auditLogColumns(timeZone, openable)}
      copy={{ heading: AUDIT_LOG.heading, archived: '', loadFailed: AUDIT_LOG.loadFailed, shown: AUDIT_LOG.shown }}
      empty={() => ({ heading: AUDIT_LOG.noneYet })}
      notice={() => AUDIT_LOG.notice(timeZone).map((line) => (
        <p key={line} className={listStyles.muted}>
          {line}
        </p>
      ))}
      footer={(rows) => (rows.length > 0 ? <p className={listStyles.footer}>{AUDIT_LOG.footer(rows.length)}</p> : null)}
      denied={<AuditLogDenied />}
    />
  );
}
