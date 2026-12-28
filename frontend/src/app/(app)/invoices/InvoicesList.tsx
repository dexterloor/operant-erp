'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import { ExportButton } from '@/components/exports/ExportButton';
import { Button } from '@/components/ui/Button';
import { DateTime } from '@/components/ui/DateTime';
import { CUSTOMER_INVOICES, INVOICES_LIST, INVOICES_PAGING, invoiceStatusLabel, salesCustomerRef } from '@/copy/sales';
import type { Invoice } from '@/lib/api/sales';
import type { PageRequest, Read } from '@/lib/bff/reads';
import { renderMoney } from '@/lib/format/money';
import { INVOICE_SEGMENTS, invoicesQuery, invoiceStatusKey, isInvoiceSegment, loadInvoices, showsAmountDue, type InvoiceSegment, type InvoicesLoad } from '@/lib/sales/invoices';
import { customerFilter, type CustomerFilter, type CustomerParty } from '@/lib/sales/orders';
import { salesSearchSent, SEARCH_MAX } from '@/lib/sales/results';
import { useApiCaller, useViewerTimeZone } from '../BffProvider';
import { ArchivableList, type Column, type EmptyState, type PagedLoad, type Paging } from '../ArchivableList';
import listStyles from '../Lists.module.css';
import { useFilteredAddress } from '../useSegmentAddress';
import { InvoicesDenied } from './InvoiceStates';

// `/invoices`'s list (Invoices F-2a, f2-fe-lead-design.md D-3 as revised; UX keys 77–79). Paged and searched by the server
// (R8-1), in four live segments (R10-1: Unpaid, the default, then Paid, Credited, Void; sent as `status`, held equal to the
// served enum by test), with no Archived view (R10-3) and no sort control: the server's order per segment, named by the
// caption. The segment lives in the address (`useFilteredAddress`), never a cursor or the search. The search is sent trimmed,
// upper-cased and cut to 20 characters (R14-2 `searchSent`, extended to this list by R16-2). Every amount goes through
// `renderMoney` with the invoice's own currency (R16-3); nothing is computed from an amount.
// `party`: the register for one customer (`?customer_id=`; the sales orders list's rules). Every read carries the filter, the heading
// and every sentence name the customer, and **Show all invoices** leaves it. The server then sorts every status by issue date, so
// Unpaid and Paid gain the Issued column: the order line names a date the table must show.

const DEFAULT_SEGMENT: InvoiceSegment = INVOICE_SEGMENTS[0];
/** The core hands a segment back as a string; it is always one of ours, else the default. */
const segmentOf = (s: string | undefined): InvoiceSegment => (isInvoiceSegment(s) ? s : DEFAULT_SEGMENT);
const asPaged = (r: InvoicesLoad): PagedLoad<Invoice> => r;
/** R10-1: the core passes the live segment after `signal` (there is no Archived view, so it is always live). */
const loadWith = (fixed: CustomerFilter | undefined) => async (read: Read, _archived: boolean, page: PageRequest, signal: AbortSignal, segment?: string) => asPaged(await loadInvoices(read, page, signal, segmentOf(segment), fixed));
const SEARCH = { label: INVOICES_LIST.searchFor, placeholder: INVOICES_LIST.searchPlaceholder, maxLength: SEARCH_MAX };
const SEGMENTS = { keys: INVOICE_SEGMENTS, initial: DEFAULT_SEGMENT, label: (key: string) => INVOICES_LIST.segmentLabels[key] ?? key, name: INVOICES_LIST.segmentsName };
/** The caption naming the served order (D-3 L-1): Unpaid by due date ascending; the others by invoice number ascending. */
const captionOf = (segment: InvoiceSegment) => (segment === 'unpaid' ? INVOICES_LIST.captionDue : INVOICES_LIST.captionNumber);

/**
 * The register's paging: ordered by a key, so Previous · Next; the page sentence names its first and last invoice numbers,
 * and the sent search after them.
 */
export const invoicesPaging = (party?: CustomerParty): Paging<Invoice> => ({
  pager: () => ({ previous: INVOICES_PAGING.previous, next: INVOICES_PAGING.next }),
  noMore: () => ({ heading: INVOICES_PAGING.noMoreHeading, body: INVOICES_PAGING.noMoreBody, action: INVOICES_PAGING.noMoreAction }),
  pageShown: (rows, q) => {
    const first = rows[0]!.invoice_number;
    const last = rows[rows.length - 1]!.invoice_number;
    return `${party !== undefined ? CUSTOMER_INVOICES.range(rows.length, first, last, party.customer) : INVOICES_PAGING.liveRange(rows.length, first, last)}${INVOICES_LIST.searched(q)}`;
  },
  searchSent: salesSearchSent,
});

/**
 * The register's empty states (UX key 78; ST-2b, ST-2a). A search with no match (`q` is the SENT search, R14-2): `noMatch(q, segment)`,
 * the body only when the search does not start with INV-, and Clear search. An empty workspace (`tenant_has_rows` false):
 * `noneYet`, then Go to shipments for a viewer the server lets open the shipments register, else the passive sentence (no
 * link the reader cannot follow). Otherwise the segment's own sentence. For one customer, every sentence names the customer.
 */
export const invoicesEmpty =
  (canListShipments: boolean, party?: CustomerParty): EmptyState =>
  ({ q, tenantHasRows, clearSearch }, segment) => {
    if (q !== '') {
      const clear = (
        <Button size="sm" onClick={clearSearch}>
          {INVOICES_LIST.clearSearch}
        </Button>
      );
      return {
        heading: party !== undefined ? CUSTOMER_INVOICES.noMatch(q, segmentOf(segment), party.customer) : INVOICES_LIST.noMatch(q, segmentOf(segment)),
        actions: q.startsWith('INV-') ? (
          clear
        ) : (
          <>
            <p className={listStyles.emptyBody}>{INVOICES_LIST.searchBody}</p>
            {clear}
          </>
        ),
      };
    }
    if (party !== undefined) return { heading: CUSTOMER_INVOICES.empty(segmentOf(segment), party.customer) };
    if (tenantHasRows === false) {
      return {
        heading: INVOICES_LIST.noneYet,
        actions: canListShipments ? <Link href="/fulfilments">{INVOICES_LIST.noneYetShipments}</Link> : <p className={listStyles.emptyBody}>{INVOICES_LIST.noneYetPassive}</p>,
      };
    }
    const s = segmentOf(segment);
    return { heading: s === 'unpaid' ? INVOICES_LIST.emptyUnpaid : s === 'paid' ? INVOICES_LIST.emptyPaid : s === 'credited' ? INVOICES_LIST.emptyCredited : INVOICES_LIST.emptyVoid };
  };

export interface InvoicesListProps {
  initial: InvoicesLoad;
  initialSegment?: InvoiceSegment;
  /** Passes INVOICE_GATES (computed on the server): the invoice number is a link only then, so no link leads to ST-4b. */
  canOpenInvoice: boolean;
  /** May use GetCustomer (computed on the server): the customer is a link only then. */
  canOpenCustomer: boolean;
  /** May open the shipments register (computed on the server): the empty workspace offers Go to shipments only then. */
  canListShipments: boolean;
  /** The one customer the register is for; the page starts a new list for each (`FilteredView`). */
  party?: CustomerParty;
}

/**
 * `/invoices` (UX key 78). Columns per segment (each a served field, nothing computed): Unpaid — Invoice · Customer · Status ·
 * Due · Amount due; Paid — Invoice · Customer · Paid · Total; Credited — Invoice · Customer · Issued · Total · Credited; Void —
 * Invoice · Customer · Issued · Total. For one customer, Issued follows Customer in all four. An Amount due cell shows only on a row whose derived status is Not due yet or Overdue
 * (FA-3), whatever `amount_due` says. Dates are DT-1, the viewer's zone.
 */
export function InvoicesList({ initial, initialSegment = DEFAULT_SEGMENT, canOpenInvoice, canOpenCustomer, canListShipments, party }: InvoicesListProps) {
  const timeZone = useViewerTimeZone();
  const caller = useApiCaller();
  const customerId = party?.id;
  const fixed = useMemo(() => (customerId !== undefined ? customerFilter(customerId) : undefined), [customerId]);
  const load = useMemo(() => loadWith(fixed), [fixed]);
  const { onViewLoaded, onLeave } = useFilteredAddress(DEFAULT_SEGMENT, fixed);
  const showAll = () => (
    <Link href="/invoices" onNavigate={onLeave}>
      {CUSTOMER_INVOICES.showAll}
    </Link>
  );
  const date = (value: string | null) => (value !== null ? <DateTime value={value} form="date" timeZone={timeZone} /> : null);
  const invoice: Column<Invoice> = {
    header: INVOICES_LIST.invoice,
    cell: (i) =>
      canOpenInvoice ? (
        <Link href={`/invoices/${i.id}`} aria-label={INVOICES_LIST.rowLinkName(i.invoice_number, i.customer.code, i.customer.name)}>
          {i.invoice_number}
        </Link>
      ) : (
        i.invoice_number
      ),
  };
  const customer: Column<Invoice> = {
    header: INVOICES_LIST.customer,
    cell: (i) => {
      const text = salesCustomerRef(i.customer.code, i.customer.name);
      return canOpenCustomer ? <Link href={`/customers/${i.customer.id}`}>{text}</Link> : text;
    },
  };
  const status: Column<Invoice> = { header: INVOICES_LIST.status, cell: (i) => invoiceStatusLabel(invoiceStatusKey(i), i.status) };
  const issued: Column<Invoice> = { header: INVOICES_LIST.issued, cell: (i) => date(i.issued_at) };
  const due: Column<Invoice> = { header: INVOICES_LIST.due, cell: (i) => date(i.due_at) };
  const paid: Column<Invoice> = { header: INVOICES_LIST.paid, cell: (i) => date(i.paid_at) };
  const total: Column<Invoice> = { header: INVOICES_LIST.total, number: true, cell: (i) => renderMoney(i.total_amount, i.currency_code) };
  const credited: Column<Invoice> = { header: INVOICES_LIST.credited, number: true, cell: (i) => renderMoney(i.amount_credited, i.currency_code) };
  const amountDue: Column<Invoice> = { header: INVOICES_LIST.amountDue, number: true, cell: (i) => (showsAmountDue(i) ? renderMoney(i.amount_due, i.currency_code) : null) };
  const columns = (_archived: boolean, segment?: string): Column<Invoice>[] => {
    const s = segmentOf(segment);
    const sortedBy = party !== undefined ? [issued] : [];
    if (s === 'unpaid') return [invoice, customer, ...sortedBy, status, due, amountDue];
    if (s === 'paid') return [invoice, customer, ...sortedBy, paid, total];
    if (s === 'credited') return [invoice, customer, issued, total, credited];
    return [invoice, customer, issued, total];
  };
  return (
    <ArchivableList<Invoice>
      paging={invoicesPaging(party)}
      segments={{ ...SEGMENTS, initial: initialSegment }}
      initial={asPaged(initial)}
      onViewLoaded={onViewLoaded}
      load={load}
      search={SEARCH}
      columns={columns}
      copy={{
        heading: party !== undefined ? CUSTOMER_INVOICES.heading(party.customer) : INVOICES_LIST.heading,
        archived: '',
        loadFailed: INVOICES_LIST.loadFailed,
        shown: (n, q, _archived, segment) => (party !== undefined ? CUSTOMER_INVOICES.shown(n, q, segmentOf(segment), party.customer) : INVOICES_LIST.shown(n, q, segmentOf(segment))),
      }}
      header={party !== undefined ? showAll : undefined}
      tools={({ ready, q, segment }) => <ExportButton caller={caller} list="ListInvoices" query={invoicesQuery({ q, cursor: null }, segmentOf(segment), fixed)} ready={ready} />}
      empty={invoicesEmpty(canListShipments, party)}
      // R10-1: a live segment's caption (its served order) is rendered through `notice`.
      notice={(_archived, _bannerUp, segment) => <p className={listStyles.muted}>{party !== undefined ? CUSTOMER_INVOICES.caption : captionOf(segmentOf(segment))}</p>}
      denied={<InvoicesDenied />}
    />
  );
}
