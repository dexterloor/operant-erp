'use client';

import { useId } from 'react';
import Link from 'next/link';
import { DateTime } from '@/components/ui/DateTime';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { RETURNS_FOR_SHIPMENT, returnCreditLabel, returnReasonLabel, SALES_FORBIDDEN, SALES_RETURNS_LIST, SALES_RETURNS_PAGING } from '@/copy/sales';
import type { PageRequest, Read } from '@/lib/bff/reads';
import { gateCode } from '@/lib/bff/surface';
import { loadShipmentReturns, type ShipmentReturnRow, type ShipmentReturnsLoad } from '@/lib/sales/returns';
import { ArchivableList, type Column, type EmptyState, type PagedLoad, type Paging } from '../../ArchivableList';
import { useViewerTimeZone } from '../../BffProvider';
import listStyles from '../../Lists.module.css';

export interface ReturnsSectionProps {
  /** The shipment's id: the list's one fixed filter, `fulfilment_id` (Revision 10 R10-4). */
  fulfilmentId: string;
  /** The shipment's number, for the section heading. */
  fulfilmentNumber: string;
  /** ListSalesReturns' first page for this shipment (read on the server), cut to money-free rows in `loadShipmentReturns`. */
  initial: ShipmentReturnsLoad;
  /** Passes RETURN_GATES (decided on the server): each return number is a link to its page only then. */
  canOpenReturn: boolean;
}

const asPaged = (r: ShipmentReturnsLoad): PagedLoad<ShipmentReturnRow> => r;

/** The section's paging (UX key 94): served newest first, so Newer · Older; the page sentence names the newest and oldest. */
const SHIPMENT_RETURNS_PAGING: Paging<ShipmentReturnRow> = {
  pager: () => RETURNS_FOR_SHIPMENT.pager,
  noMore: () => ({ heading: RETURNS_FOR_SHIPMENT.noMore.heading, body: SALES_RETURNS_PAGING.noMoreBody, action: SALES_RETURNS_PAGING.noMoreAction }),
  pageShown: (rows) => RETURNS_FOR_SHIPMENT.liveRange(rows.length, rows[0]!.number, rows[rows.length - 1]!.number),
};

/** A shipment's returns are never searched here; whatever reaches the empty state, it is the shipment's own (none). */
const empty: EmptyState = () => ({ heading: RETURNS_FOR_SHIPMENT.empty });

/**
 * The shipment page's Returns section (Credit family F-3a: f3-fe-lead-design.md D-9; UX key 94 with RECONCILE R-19's Credit
 * column; the InvoicesSection twin). One shipment's returns, newest first as served: Return (the number, a link only for a
 * viewer passing RETURN_GATES) · Reason · Came back (a date, the viewer's zone) · Credit (the shared credit label). **No
 * money, no invoice, no bin, no quantity:** the rows are `ShipmentReturnRow`s, cut in `lib/sales/returns.ts` before they reach
 * this folder (R15-3, which lists this file). One fixed filter on every request; no search, no view. The page renders the
 * section only for a ListSalesReturns holder whose first page it read; a 403 is `denied` (the heading, then SALES_FORBIDDEN
 * around that permission's label).
 */
export function ReturnsSection({ fulfilmentId, fulfilmentNumber, initial, canOpenReturn }: ReturnsSectionProps) {
  const timeZone = useViewerTimeZone();
  const headingId = useId();
  const load = async (read: Read, _archived: boolean, page: PageRequest, signal: AbortSignal) => asPaged(await loadShipmentReturns(read, fulfilmentId, page, signal));
  const viewCode = gateCode('ListSalesReturns');
  const columns = (): Column<ShipmentReturnRow>[] => [
    { header: SALES_RETURNS_LIST.returnCol, cell: (r) => (canOpenReturn ? <Link href={`/sales-returns/${r.id}`}>{r.number}</Link> : r.number) },
    { header: SALES_RETURNS_LIST.reason, cell: (r) => returnReasonLabel(r.reason) },
    { header: SALES_RETURNS_LIST.cameBack, cell: (r) => <DateTime value={r.returnedAt} form="date" timeZone={timeZone} /> },
    { header: SALES_RETURNS_LIST.credit, cell: (r) => returnCreditLabel(r.creditKey) },
  ];
  const heading = (
    <h2 id={headingId} tabIndex={-1}>
      {RETURNS_FOR_SHIPMENT.heading(fulfilmentNumber)}
    </h2>
  );
  return (
    <ArchivableList<ShipmentReturnRow>
      paging={SHIPMENT_RETURNS_PAGING}
      initial={asPaged(initial)}
      load={load}
      search={false}
      columns={columns}
      copy={{ heading: null, archived: '', loadFailed: RETURNS_FOR_SHIPMENT.loadFailed, shown: (n) => RETURNS_FOR_SHIPMENT.shown(n) }}
      headingId={headingId}
      header={() => heading}
      notice={() => <p className={listStyles.muted}>{RETURNS_FOR_SHIPMENT.caption}</p>}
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
