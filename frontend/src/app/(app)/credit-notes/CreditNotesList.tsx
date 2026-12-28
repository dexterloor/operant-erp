'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import { ExportButton } from '@/components/exports/ExportButton';
import { Button } from '@/components/ui/Button';
import { DateTime } from '@/components/ui/DateTime';
import { CREDIT_NOTES_LIST, CREDIT_NOTES_PAGING, CUSTOMER_CREDIT_NOTES, creditReasonLabel, salesCustomerRef } from '@/copy/sales';
import type { CreditNote } from '@/lib/api/sales';
import type { PageRequest, Read } from '@/lib/bff/reads';
import { renderMoney } from '@/lib/format/money';
import { creditNotesQuery, loadCreditNotes, type CreditNotesLoad } from '@/lib/sales/creditNotes';
import { customerFilter, type CustomerFilter, type CustomerParty } from '@/lib/sales/orders';
import { salesSearchSent, SEARCH_MAX } from '@/lib/sales/results';
import { useApiCaller, useViewerTimeZone } from '../BffProvider';
import { ArchivableList, type Column, type EmptyState, type PagedLoad, type Paging } from '../ArchivableList';
import listStyles from '../Lists.module.css';
import { CreditNotesDenied } from './CreditNoteStates';

// `/credit-notes`'s list (Credit family F-3c, f3-fe-lead-design.md D-11; UX key 97 R1). Paged and searched by the server
// (R8-1), one view (no served status to segment on), no Archived view and no sort control: the server's one order, newest
// first, named by the caption. The search is sent trimmed, upper-cased and cut to 20 characters (R14-2 `searchSent`, extended
// to this list by R17-1). Every total goes through `renderMoney` in the note's own currency (R17-2); the
// customer is written as `{code} — {name}`, so namesakes differ (BK-68).
// `party`: the register for one customer (`?customer_id=`; the sales orders list's rules). Every read carries the filter, the heading
// and every sentence name the customer, and **Show all credit notes** leaves it. The list writes no address, so nothing else changes.

const asPaged = (r: CreditNotesLoad): PagedLoad<CreditNote> => r;
const loadWith = (fixed: CustomerFilter | undefined) => async (read: Read, _archived: boolean, page: PageRequest, signal: AbortSignal) => asPaged(await loadCreditNotes(read, page, signal, fixed));
const SEARCH = { label: CREDIT_NOTES_LIST.searchFor, placeholder: CREDIT_NOTES_LIST.searchPlaceholder, maxLength: SEARCH_MAX };

/** The register's paging: newest first, so Newer · Older; the page sentence names its newest and oldest credit note numbers. */
export const creditNotesPaging = (party?: CustomerParty): Paging<CreditNote> => ({
  pager: () => ({ previous: CREDIT_NOTES_PAGING.previous, next: CREDIT_NOTES_PAGING.next }),
  noMore: () => ({ heading: CREDIT_NOTES_PAGING.noMoreHeading, body: CREDIT_NOTES_PAGING.noMoreBody, action: CREDIT_NOTES_PAGING.noMoreAction }),
  pageShown: (rows, q) => {
    const newest = rows[0]!.credit_note_number;
    const oldest = rows[rows.length - 1]!.credit_note_number;
    return `${party !== undefined ? CUSTOMER_CREDIT_NOTES.range(rows.length, newest, oldest, party.customer) : CREDIT_NOTES_PAGING.liveRange(rows.length, newest, oldest)}${CREDIT_NOTES_LIST.searched(q)}`;
  },
  searchSent: salesSearchSent,
});

/**
 * The register's empty states (UX key 97 R1; ST-2b, ST-2a). A search with no match: `noMatch(q)`, the body only when the
 * search does not start with CN-, and Clear search. Otherwise (one view, so an empty page is an empty workspace): `noneYet`,
 * then *Go to returns* for a viewer the server lets open the returns register, else `noneYetPassive` (F-3d BN-6: Issue credit
 * note is wired, so the sentence names where credit notes come from). For one customer, both sentences name the customer.
 */
export const creditNotesEmpty =
  (canListReturns: boolean, party?: CustomerParty): EmptyState =>
  ({ q, clearSearch }) => {
  if (q !== '') {
    const clear = (
      <Button size="sm" onClick={clearSearch}>
        {CREDIT_NOTES_LIST.clearSearch}
      </Button>
    );
    return {
      heading: party !== undefined ? CUSTOMER_CREDIT_NOTES.noMatch(q, party.customer) : CREDIT_NOTES_LIST.noMatch(q),
      actions: q.startsWith('CN-') ? (
        clear
      ) : (
        <>
          <p className={listStyles.emptyBody}>{CREDIT_NOTES_LIST.searchBody}</p>
          {clear}
        </>
      ),
    };
  }
  if (party !== undefined) return { heading: CUSTOMER_CREDIT_NOTES.empty(party.customer) };
  return {
    heading: CREDIT_NOTES_LIST.noneYet,
    actions: canListReturns ? <Link href="/sales-returns">{CREDIT_NOTES_LIST.noneYetReturns}</Link> : <p className={listStyles.emptyBody}>{CREDIT_NOTES_LIST.noneYetPassive}</p>,
  };
};

export interface CreditNotesListProps {
  initial: CreditNotesLoad;
  /** Passes CREDIT_NOTE_GATES: the credit note number is a link only then. */
  canOpenCreditNote: boolean;
  /** May use GetCustomer (computed on the server): the customer is a link only then. */
  canOpenCustomer: boolean;
  /** Passes INVOICE_GATES: the invoice number is a link only then. */
  canOpenInvoice: boolean;
  /** Passes RETURN_GATES: the return number is a link only then. */
  canOpenReturn: boolean;
  /** The returns register is built and the server lets the viewer list returns: the first run's *Go to returns* only then (BN-6). */
  canListReturns: boolean;
  /** The one customer the register is for; the page starts a new list for each (`FilteredView`). */
  party?: CustomerParty;
}

/** `/credit-notes` (UX key 97 R1): Credit note · Customer · Invoice · Return · Reason · Issued · Total, each from served fields; dates DT-1. */
export function CreditNotesList({ initial, canOpenCreditNote, canOpenCustomer, canOpenInvoice, canOpenReturn, canListReturns, party }: CreditNotesListProps) {
  const customerId = party?.id;
  const fixed = useMemo(() => (customerId !== undefined ? customerFilter(customerId) : undefined), [customerId]);
  const load = useMemo(() => loadWith(fixed), [fixed]);
  const showAll = () => <Link href="/credit-notes">{CUSTOMER_CREDIT_NOTES.showAll}</Link>;
  const timeZone = useViewerTimeZone();
  const caller = useApiCaller();
  const columns: Column<CreditNote>[] = [
    {
      header: CREDIT_NOTES_LIST.creditNote,
      cell: (c) =>
        canOpenCreditNote ? (
          <Link href={`/credit-notes/${c.id}`} aria-label={CREDIT_NOTES_LIST.rowLinkName(c.credit_note_number, c.invoice.invoice_number)}>
            {c.credit_note_number}
          </Link>
        ) : (
          c.credit_note_number
        ),
    },
    {
      header: CREDIT_NOTES_LIST.customer,
      cell: (c) => {
        if (c.customer === undefined) return null;
        const text = salesCustomerRef(c.customer.code, c.customer.name);
        return canOpenCustomer ? <Link href={`/customers/${c.customer.id}`}>{text}</Link> : text;
      },
    },
    { header: CREDIT_NOTES_LIST.invoice, cell: (c) => (canOpenInvoice ? <Link href={`/invoices/${c.invoice.id}`}>{c.invoice.invoice_number}</Link> : c.invoice.invoice_number) },
    {
      header: CREDIT_NOTES_LIST.returnCol,
      cell: (c) =>
        c.sales_return === null ? CREDIT_NOTES_LIST.noReturn : canOpenReturn ? <Link href={`/sales-returns/${c.sales_return.id}`}>{c.sales_return.sales_return_number}</Link> : c.sales_return.sales_return_number,
    },
    { header: CREDIT_NOTES_LIST.reason, cell: (c) => creditReasonLabel(c.reason) },
    { header: CREDIT_NOTES_LIST.issued, cell: (c) => <DateTime value={c.issued_at} form="date" timeZone={timeZone} /> },
    { header: CREDIT_NOTES_LIST.total, number: true, cell: (c) => renderMoney(c.total_amount, c.currency_code) },
  ];
  return (
    <ArchivableList<CreditNote>
      paging={creditNotesPaging(party)}
      initial={asPaged(initial)}
      load={load}
      search={SEARCH}
      columns={() => columns}
      copy={{
        heading: party !== undefined ? CUSTOMER_CREDIT_NOTES.heading(party.customer) : CREDIT_NOTES_LIST.heading,
        archived: '',
        loadFailed: CREDIT_NOTES_LIST.loadFailed,
        shown: (n, q) => (party !== undefined ? CUSTOMER_CREDIT_NOTES.shown(n, q, party.customer) : CREDIT_NOTES_LIST.shown(n, q)),
      }}
      header={party !== undefined ? showAll : undefined}
      tools={({ ready, q }) => <ExportButton caller={caller} list="ListCreditNotes" query={creditNotesQuery({ q, cursor: null }, fixed)} ready={ready} />}
      empty={creditNotesEmpty(canListReturns, party)}
      notice={() => <p className={listStyles.muted}>{CREDIT_NOTES_LIST.caption}</p>}
      denied={<CreditNotesDenied />}
    />
  );
}
