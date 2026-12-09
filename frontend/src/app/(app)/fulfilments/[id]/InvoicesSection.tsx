'use client';

import { useId, useRef } from 'react';
import Link from 'next/link';
import { DateTime } from '@/components/ui/DateTime';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { INVOICES_FOR_SHIPMENT, INVOICES_LIST, INVOICES_PAGING, invoiceStatusLabel, SALES_FORBIDDEN } from '@/copy/sales';
import type { PageRequest, Read } from '@/lib/bff/reads';
import { gateCode } from '@/lib/bff/surface';
import { invoiceStatusKey, isLiveInvoice, loadShipmentInvoices, type ShipmentInvoiceRow, type ShipmentInvoicesLoad } from '@/lib/sales/invoices';
import { ArchivableList, type Column, type EmptyState, type PagedLoad, type Paging } from '../../ArchivableList';
import { useViewerTimeZone } from '../../BffProvider';
import listStyles from '../../Lists.module.css';

export interface InvoicesSectionProps {
  /** The shipment's id: the list's one fixed filter, `fulfilment_id` (Revision 10 R10-4). */
  fulfilmentId: string;
  /** The shipment's number, for the section heading (`heading`). */
  fulfilmentNumber: string;
  /** ListInvoices' first page for this shipment (read on the server, or by Issue invoice's re-read), cut to money-free rows. */
  initial: ShipmentInvoicesLoad;
  /** Passes INVOICE_GATES (decided on the server): each invoice number is a link to its page only then. */
  canOpenInvoice: boolean;
}

const asPaged = (r: ShipmentInvoicesLoad): PagedLoad<ShipmentInvoiceRow> => r;

/**
 * The section's paging (UX key 81, R1-1): served newest first, so Newer · Older, and Older sends `next_cursor`. The page
 * sentence names the newest and oldest invoice shown, positionally. No search, so it never names one. The section's only.
 */
const SHIPMENT_INVOICES_PAGING: Paging<ShipmentInvoiceRow> = {
  pager: () => INVOICES_FOR_SHIPMENT.pager,
  noMore: () => ({ heading: INVOICES_FOR_SHIPMENT.noMore.heading, body: INVOICES_PAGING.noMoreBody, action: INVOICES_PAGING.noMoreAction }),
  pageShown: (rows) => INVOICES_FOR_SHIPMENT.liveRange(rows.length, rows[0]!.invoice_number, rows[rows.length - 1]!.invoice_number),
};

/** A shipment's invoices are never searched here; whatever reaches the empty state, it is the shipment's own (none). */
const empty: EmptyState = () => ({ heading: INVOICES_FOR_SHIPMENT.empty });

/**
 * The shipment page's Invoices section (Invoices F-2b: f2-fe-lead-design.md D-7 as revised; UX key 81 with R1-1;
 * b4-architecture.md Revision 16 R16-4; the order page's `ShipmentsSection` twin). One shipment's invoices — void ones too —
 * newest first as served, through its OWN columns: Invoice (the number, a link only for a viewer passing INVOICE_GATES) ·
 * Status (the shared label, keyed by `invoiceStatusKey`) · Issued (a date, the viewer's zone). **No money:** the rows are
 * `ShipmentInvoiceRow`s (cut in `lib/sales/invoices.ts` before they reach this folder), there is no Total column, and nothing
 * here imports the register's columns or a money formatter (R15-3, which lists this file). **One fixed filter** (R10-4):
 * every request — the first (on the server), a page press, a Retry — carries `fulfilment_id`; never `status`, never the
 * address. No Archived view, no search. Under the table, as information only, `liveOne(number)` when a shown row is not void
 * (the served index's predicate, `isLiveInvoice`), or `allVoid` when the served FIRST page (`previous_cursor` null) shows only void ones (a live invoice is
 * always the newest, so it is on the first page; a later page says neither). Neither sentence enables, disables or hides
 * Issue invoice (ST-4f). The page renders the section only for a ListInvoices holder whose first page it read; a 403 is
 * `denied` (the heading, then SALES_FORBIDDEN around the ListInvoices permission's label).
 */
export function InvoicesSection({ fulfilmentId, fulfilmentNumber, initial, canOpenInvoice }: InvoicesSectionProps) {
  const timeZone = useViewerTimeZone();
  const headingId = useId();
  // Whether the rows on screen are the served first page (`previous_cursor` null): taken from each answer, never from the
  // request (Newer goes back with a cursor even to the first page). Read only to choose `allVoid`, never to decide what is
  // shown.
  const firstPage = useRef(initial.kind === 'ok' ? initial.previousCursor === null : true);
  const load = async (read: Read, _archived: boolean, page: PageRequest, signal: AbortSignal) => {
    const r = await loadShipmentInvoices(read, fulfilmentId, page, signal);
    if (r.kind === 'ok') firstPage.current = r.previousCursor === null;
    return asPaged(r);
  };
  const viewCode = gateCode('ListInvoices');
  const columns = (): Column<ShipmentInvoiceRow>[] => [
    { header: INVOICES_LIST.invoice, cell: (i) => (canOpenInvoice ? <Link href={`/invoices/${i.id}`}>{i.invoice_number}</Link> : i.invoice_number) },
    { header: INVOICES_LIST.status, cell: (i) => invoiceStatusLabel(invoiceStatusKey(i), i.status) },
    { header: INVOICES_LIST.issued, cell: (i) => <DateTime value={i.issued_at} form="date" timeZone={timeZone} /> },
  ];
  const footer = (rows: readonly ShipmentInvoiceRow[]) => {
    const live = rows.find((i) => isLiveInvoice(i.status));
    if (live !== undefined) return <p>{INVOICES_FOR_SHIPMENT.liveOne(live.invoice_number)}</p>;
    if (rows.length > 0 && firstPage.current) return <p>{INVOICES_FOR_SHIPMENT.allVoid}</p>;
    return null;
  };
  const heading = (
    <h2 id={headingId} tabIndex={-1}>
      {INVOICES_FOR_SHIPMENT.heading(fulfilmentNumber)}
    </h2>
  );
  return (
    <ArchivableList<ShipmentInvoiceRow>
      paging={SHIPMENT_INVOICES_PAGING}
      initial={asPaged(initial)}
      load={load}
      search={false}
      columns={columns}
      copy={{ heading: null, archived: '', loadFailed: INVOICES_FOR_SHIPMENT.loadFailed, shown: (n) => INVOICES_FOR_SHIPMENT.shown(n) }}
      headingId={headingId}
      header={() => heading}
      notice={() => <p className={listStyles.muted}>{INVOICES_FOR_SHIPMENT.caption}</p>}
      empty={empty}
      footer={footer}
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
