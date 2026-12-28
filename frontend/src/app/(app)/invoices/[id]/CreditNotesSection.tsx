'use client';

import { useId } from 'react';
import Link from 'next/link';
import { DateTime } from '@/components/ui/DateTime';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { CREDIT_NOTES_FOR_INVOICE, CREDIT_NOTES_LIST, CREDIT_NOTES_PAGING, creditReasonLabel, SALES_FORBIDDEN } from '@/copy/sales';
import type { PageRequest, Read } from '@/lib/bff/reads';
import { gateCode } from '@/lib/bff/surface';
import { renderMoney } from '@/lib/format/money';
import { loadInvoiceCreditNotes, type InvoiceCreditNoteRow, type InvoiceCreditNotesLoad } from '@/lib/sales/creditNotes';
import { ArchivableList, type Column, type EmptyState, type PagedLoad, type Paging } from '../../ArchivableList';
import { useViewerTimeZone } from '../../BffProvider';
import listStyles from '../../Lists.module.css';

export interface CreditNotesSectionProps {
  /** The invoice's id: the list's one fixed filter, `invoice_id`. */
  invoiceId: string;
  /** The invoice's number, for the section heading. */
  invoiceNumber: string;
  /** ListCreditNotes' first page for this invoice (read on the server), each row without its lines (`loadInvoiceCreditNotes`). */
  initial: InvoiceCreditNotesLoad;
  /** Passes CREDIT_NOTE_GATES (decided on the server): each credit note number is a link to its page only then. */
  canOpenCreditNote: boolean;
  /** Passes RETURN_GATES (decided on the server): each return number is a link to its page only then. */
  canOpenReturn: boolean;
}

const asPaged = (r: InvoiceCreditNotesLoad): PagedLoad<InvoiceCreditNoteRow> => r;

/** The section's paging (UX key 99): served newest first, so Newer · Older; the page sentence names the newest and oldest. */
const INVOICE_CREDIT_NOTES_PAGING: Paging<InvoiceCreditNoteRow> = {
  pager: () => CREDIT_NOTES_FOR_INVOICE.pager,
  noMore: () => ({ heading: CREDIT_NOTES_FOR_INVOICE.noMore.heading, body: CREDIT_NOTES_PAGING.noMoreBody, action: CREDIT_NOTES_PAGING.noMoreAction }),
  pageShown: (rows) => CREDIT_NOTES_FOR_INVOICE.liveRange(rows.length, rows[0]!.credit_note_number, rows[rows.length - 1]!.credit_note_number),
};

/** An invoice's credit notes are never searched here; an empty list is the invoice's own (nothing credited), R1-1: always shown. */
const empty: EmptyState = () => ({ heading: CREDIT_NOTES_FOR_INVOICE.empty });

/**
 * The invoice page's Credit notes section (Credit family F-3c: f3-fe-lead-design.md D-13; UX key 99 R1; closes F2-R2's list
 * half). Shown to every viewer of the invoice page (both are `invoice.view`), always, an empty list saying nothing has been
 * credited. Newest first as served: Credit note (a link for CREDIT_NOTE_GATES) · Reason · Return (the number, a link for
 * RETURN_GATES, or `noneNo` for a credit made without a return) · Issued (a date) · Total (`renderMoney` in the note's
 * currency, R17-2; the invoice page is a money surface, R16-3). One fixed filter; no search. A failure is the section's own
 * region error with Retry: the invoice's facts and actions above stay usable. The invoice page gains no credit action here.
 */
export function CreditNotesSection({ invoiceId, invoiceNumber, initial, canOpenCreditNote, canOpenReturn }: CreditNotesSectionProps) {
  const timeZone = useViewerTimeZone();
  const headingId = useId();
  const load = async (read: Read, _archived: boolean, page: PageRequest, signal: AbortSignal) => asPaged(await loadInvoiceCreditNotes(read, invoiceId, page, signal));
  const viewCode = gateCode('ListCreditNotes');
  const columns = (): Column<InvoiceCreditNoteRow>[] => [
    { header: CREDIT_NOTES_LIST.creditNote, cell: (c) => (canOpenCreditNote ? <Link href={`/credit-notes/${c.id}`}>{c.credit_note_number}</Link> : c.credit_note_number) },
    { header: CREDIT_NOTES_LIST.reason, cell: (c) => creditReasonLabel(c.reason) },
    {
      header: CREDIT_NOTES_LIST.returnCol,
      cell: (c) => (c.sales_return === null ? CREDIT_NOTES_FOR_INVOICE.noneNo : canOpenReturn ? <Link href={`/sales-returns/${c.sales_return.id}`}>{c.sales_return.sales_return_number}</Link> : c.sales_return.sales_return_number),
    },
    { header: CREDIT_NOTES_LIST.issued, cell: (c) => <DateTime value={c.issued_at} form="date" timeZone={timeZone} /> },
    { header: CREDIT_NOTES_LIST.total, number: true, cell: (c) => renderMoney(c.total_amount, c.currency_code) },
  ];
  const heading = (
    <h2 id={headingId} tabIndex={-1}>
      {CREDIT_NOTES_FOR_INVOICE.heading(invoiceNumber)}
    </h2>
  );
  return (
    <ArchivableList<InvoiceCreditNoteRow>
      paging={INVOICE_CREDIT_NOTES_PAGING}
      initial={asPaged(initial)}
      load={load}
      search={false}
      columns={columns}
      copy={{ heading: null, archived: '', loadFailed: CREDIT_NOTES_FOR_INVOICE.loadFailed, shown: (n) => CREDIT_NOTES_FOR_INVOICE.shown(n) }}
      headingId={headingId}
      header={() => heading}
      notice={() => <p className={listStyles.muted}>{CREDIT_NOTES_FOR_INVOICE.caption}</p>}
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
