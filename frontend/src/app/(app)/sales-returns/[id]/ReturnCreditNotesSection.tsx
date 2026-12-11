'use client';

import { useId } from 'react';
import Link from 'next/link';
import { DateTime } from '@/components/ui/DateTime';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { CREDIT_NOTES_LIST, CREDIT_NOTES_PAGING, creditReasonLabel, RETURN_CREDIT_NOTES, SALES_FORBIDDEN } from '@/copy/sales';
import type { PageRequest, Read } from '@/lib/bff/reads';
import { gateCode } from '@/lib/bff/surface';
import { loadReturnCreditNotes, type ReturnCreditNoteRow, type ReturnCreditNotesLoad } from '@/lib/sales/returns';
import { ArchivableList, type Column, type EmptyState, type PagedLoad, type Paging } from '../../ArchivableList';
import { useViewerTimeZone } from '../../BffProvider';
import listStyles from '../../Lists.module.css';

export interface ReturnCreditNotesSectionProps {
  /** The return's id: the list's one fixed filter, `sales_return_id`. */
  salesReturnId: string;
  /** ListCreditNotes' first page for this return (read on the server), cut to `{id, number, reason, issuedAt}` in `loadReturnCreditNotes`. */
  initial: ReturnCreditNotesLoad;
  /** Passes CREDIT_NOTE_GATES (decided on the server): each credit note number is a link to its page only then. */
  canOpenCreditNote: boolean;
}

const asPaged = (r: ReturnCreditNotesLoad): PagedLoad<ReturnCreditNoteRow> => r;

/** The section's paging: served newest first, so Newer · Older; the page sentence names the newest and oldest. */
const RETURN_CREDIT_NOTES_PAGING: Paging<ReturnCreditNoteRow> = {
  pager: () => RETURN_CREDIT_NOTES.pager,
  noMore: () => ({ heading: RETURN_CREDIT_NOTES.noMore.heading, body: CREDIT_NOTES_PAGING.noMoreBody, action: CREDIT_NOTES_PAGING.noMoreAction }),
  pageShown: (rows) => RETURN_CREDIT_NOTES.liveRange(rows.length, rows[0]!.number, rows[rows.length - 1]!.number),
};

/** A return's credit notes are never searched here; whatever reaches the empty state, it is the return's own (none). */
const empty: EmptyState = () => ({ heading: RETURN_CREDIT_NOTES.empty });

/**
 * The return page's Credit notes section (Credit family F-3c: f3-fe-lead-design.md D-5 as replaced by R-7; UX key 93 R1
 * `creditNotes*`, RECONCILE R-22). One return's credit notes, newest first as served: Credit note (the number, a link only for a
 * viewer passing CREDIT_NOTE_GATES) · Reason · Issued (a date, the viewer's zone). **No total, no currency** (N-F3-2, R17-3):
 * the rows are `ReturnCreditNoteRow`s, cut in `lib/sales/returns.ts` before they reach this folder. One fixed filter on every
 * request; no search. The page renders the section only for a ListCreditNotes holder whose first page it read; a 403 is
 * `denied` (the heading, then SALES_FORBIDDEN around that permission's label).
 */
export function ReturnCreditNotesSection({ salesReturnId, initial, canOpenCreditNote }: ReturnCreditNotesSectionProps) {
  const timeZone = useViewerTimeZone();
  const headingId = useId();
  const load = async (read: Read, _archived: boolean, page: PageRequest, signal: AbortSignal) => asPaged(await loadReturnCreditNotes(read, salesReturnId, page, signal));
  const viewCode = gateCode('ListCreditNotes');
  const columns = (): Column<ReturnCreditNoteRow>[] => [
    { header: CREDIT_NOTES_LIST.creditNote, cell: (r) => (canOpenCreditNote ? <Link href={`/credit-notes/${r.id}`}>{r.number}</Link> : r.number) },
    { header: CREDIT_NOTES_LIST.reason, cell: (r) => creditReasonLabel(r.reason) },
    { header: CREDIT_NOTES_LIST.issued, cell: (r) => <DateTime value={r.issuedAt} form="date" timeZone={timeZone} /> },
  ];
  const heading = (
    <h2 id={headingId} tabIndex={-1}>
      {RETURN_CREDIT_NOTES.heading}
    </h2>
  );
  return (
    <ArchivableList<ReturnCreditNoteRow>
      paging={RETURN_CREDIT_NOTES_PAGING}
      initial={asPaged(initial)}
      load={load}
      search={false}
      columns={columns}
      copy={{ heading: null, archived: '', loadFailed: RETURN_CREDIT_NOTES.loadFailed, shown: (n) => RETURN_CREDIT_NOTES.shown(n) }}
      headingId={headingId}
      header={() => heading}
      notice={() => <p className={listStyles.muted}>{RETURN_CREDIT_NOTES.caption}</p>}
      empty={empty}
      denied={
        <>
          {heading}
          <p>
            {SALES_FORBIDDEN.before}
            <em>{(viewCode !== null ? PERMISSION_LABELS[viewCode]?.label : undefined) ?? ''}</em>
            {SALES_FORBIDDEN.after}
          </p>
        </>
      }
    />
  );
}
