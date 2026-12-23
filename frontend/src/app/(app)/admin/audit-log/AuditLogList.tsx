'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useId, useState, useTransition, type FormEvent } from 'react';
import { Button } from '@/components/ui/Button';
import { SelectField } from '@/components/ui/SelectField';
import { AUDIT_EVENT_CODES, AUDIT_LOG, AUDIT_LOG_FILTER, AUDIT_LOG_PAGING, auditEventOption, auditEventSentence, auditRecordWord } from '@/copy/audit';
import { sentFilter, type ListFilter } from '@/lib/audit/filter';
import { loadAuditLog, type AuditLogLoad, type AuditRow } from '@/lib/audit/load';
import { auditPersonHref, auditRecordOf, type Openable } from '@/lib/audit/subject';
import type { PageRequest, Read } from '@/lib/bff/reads';
import { formatDateTime } from '@/lib/format/dates';
import { ArchivableList, type Column, type EmptyState, type PagedLoad, type Paging } from '../../ArchivableList';
import { useViewerTimeZone } from '../../BffProvider';
import listStyles from '../../Lists.module.css';
import styles from './AuditLog.module.css';
import { AuditLogDenied } from './AuditLogStates';

export interface AuditLogListProps {
  /** `ListAuditLogEntries`' first page, read on the server. */
  initial: AuditLogLoad;
  /** Which record pages the viewer may open, worked out on the server. */
  openable: Openable;
  /** What the address asks for. The page starts a new list for each (`FilteredView`), so it never changes while one is shown. */
  filter: ListFilter;
}

const asPaged = (r: AuditLogLoad): PagedLoad<AuditRow> => r;

/**
 * The kind of event to show. Choosing alone does nothing; **Show** goes to its address, or to the plain one for every kind. When that
 * is what the list already shows, the address would not change and nothing would happen, so `showAgain` reads the first page again,
 * and the button is busy for as long as such a press would be ignored.
 */
function KindFilter({ filter, showAgain, busy }: { filter: ListFilter; showAgain: () => void; busy: boolean }) {
  const router = useRouter();
  const id = useId();
  const [code, setCode] = useState(filter.kind === 'event' ? filter.code : '');
  const [leaving, startLeaving] = useTransition();
  // One person's list also has no kind chosen, but it is not every kind.
  const alreadyShown = filter.kind === 'event' ? code === filter.code : filter.kind === 'all' && code === '';
  // While a new address is on its way the shown filter must be asked for by address too, or the first one would still arrive.
  const readsAgain = alreadyShown && !leaving;
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (readsAgain) showAgain();
    else startLeaving(() => router.push(code === '' ? '/admin/audit-log' : `/admin/audit-log?event_type=${encodeURIComponent(code)}`));
  };
  return (
    <form method="post" noValidate className={styles.filter} onSubmit={onSubmit}>
      <div className={styles.kind}>
        <SelectField id={id} name="event_type" label={AUDIT_LOG_FILTER.label} prompt={AUDIT_LOG_FILTER.everyKind} options={AUDIT_EVENT_CODES} labelOf={auditEventOption} value={code} onChange={setCode} hints={[]} />
      </div>
      <Button type="submit" loading={busy && readsAgain}>
        {AUDIT_LOG_FILTER.apply}
      </Button>
    </form>
  );
}

/** Today's name of the person a page of rows is about (every row is theirs when the list is one person's), or null with no row. */
const nameIn = (r: AuditLogLoad): string | null => (r.kind === 'ok' ? (r.items[0]?.who ?? null) : null);

/** What a filtered list says it shows. */
function filterLine(filter: ListFilter, name: string | null): string | null {
  if (filter.kind === 'event') return AUDIT_LOG_FILTER.onlyEvent(auditEventSentence(filter.code).sentence);
  if (filter.kind === 'all') return null;
  return name === null ? AUDIT_LOG_FILTER.onlyUnnamedPerson : AUDIT_LOG_FILTER.onlyPerson(name);
}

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
 * deleted) and no search. One kind of event or one person when the address asks: every read carries it, and the list never writes the
 * address. What it is filtered to stands under the filter, in the header slot, which shows even when the first read failed. Limit,
 * stated: two pages inside one rendered minute that start with the same event are spoken alike.
 */
export function AuditLogList({ initial, openable, filter }: AuditLogListProps) {
  const timeZone = useViewerTimeZone();
  /** From the last page read that had a row, so a Retry names the person and an empty page doesn't lose the name. */
  const [name, setName] = useState(() => nameIn(initial));
  const load = async (read: Read, _archived: boolean, page: PageRequest, signal: AbortSignal) => {
    const r = await loadAuditLog(read, page, signal, sentFilter(filter));
    setName((known) => nameIn(r) ?? known);
    return asPaged(r);
  };
  const line = filterLine(filter, name);
  const empty: EmptyState = ({ tenantHasRows }) => {
    if (filter.kind === 'all' || tenantHasRows === false) return { heading: AUDIT_LOG.noneYet };
    return { heading: filter.kind === 'event' ? AUDIT_LOG_FILTER.noneOfEvent : AUDIT_LOG_FILTER.noneForPerson };
  };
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
      header={({ switchTo, busy }) => (
        <>
          {/* The list's own switch to the view it is on: the first page, with its busy state and its settled sentence. */}
          <KindFilter filter={filter} showAgain={() => switchTo(false)} busy={busy} />
          {line !== null ? (
            <p className={styles.line}>
              {line} <Link href="/admin/audit-log">{AUDIT_LOG_FILTER.clear}</Link>
            </p>
          ) : null}
        </>
      )}
      empty={empty}
      notice={() => AUDIT_LOG.notice(timeZone).map((sentence) => (
        <p key={sentence} className={listStyles.muted}>
          {sentence}
        </p>
      ))}
      footer={(rows) => (rows.length > 0 ? <p className={listStyles.footer}>{AUDIT_LOG.footer(rows.length)}</p> : null)}
      denied={<AuditLogDenied />}
    />
  );
}
