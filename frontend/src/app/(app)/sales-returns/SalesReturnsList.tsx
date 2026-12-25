'use client';

import Link from 'next/link';
import { ExportButton } from '@/components/exports/ExportButton';
import { Button } from '@/components/ui/Button';
import { DateTime } from '@/components/ui/DateTime';
import { returnCreditLabel, returnReasonLabel, SALES_RETURNS_LIST, SALES_RETURNS_PAGING, salesCustomerRef } from '@/copy/sales';
import type { SalesReturn } from '@/lib/api/sales';
import type { PageRequest, Read } from '@/lib/bff/reads';
import { salesSearchSent, SEARCH_MAX } from '@/lib/sales/results';
import { isReturnView, loadReturns, returnCreditKey, returnsQuery, returnViewsFor, type ReturnsLoad, type ReturnView } from '@/lib/sales/returns';
import { useApiCaller, useViewerTimeZone } from '../BffProvider';
import { ArchivableList, type Column, type EmptyState, type PagedLoad, type Paging } from '../ArchivableList';
import listStyles from '../Lists.module.css';
import { useSegmentAddress } from '../useSegmentAddress';
import { ReturnsDenied } from './ReturnStates';

// `/sales-returns`'s list (Credit family F-3a, f3-fe-lead-design.md D-4; UX key 92). Paged and searched by the server (R8-1),
// in views (R10-1, a segment control over non-exclusive served filters: All, the default, then Credit owed, Set against the
// bill, and for an `invoice.view` holder only Invoice already paid, Decision needed and Recorded as already credited), with no Archived view and no sort control: the server's
// one order, newest first, named by the caption. The view lives in the address (`useSegmentAddress`). The search is sent
// trimmed, upper-cased and cut to 20 characters (R14-2 `searchSent`, extended to this list by R17-1). The customer
// is written as `{code} — {name}`, so namesakes differ (BK-68). No quantity, no money (R17-3).

const DEFAULT_VIEW: ReturnView = 'all';
const viewOf = (s: string | undefined): ReturnView => (isReturnView(s) ? s : DEFAULT_VIEW);
const asPaged = (r: ReturnsLoad): PagedLoad<SalesReturn> => r;
const load = async (read: Read, _archived: boolean, page: PageRequest, signal: AbortSignal, segment?: string) => asPaged(await loadReturns(read, page, signal, viewOf(segment)));
const SEARCH = { label: SALES_RETURNS_LIST.searchFor, placeholder: SALES_RETURNS_LIST.searchPlaceholder, maxLength: SEARCH_MAX };
const viewLabel = (key: string) => SALES_RETURNS_LIST.viewLabels[key] ?? key;

/** The register's paging: newest first, so Newer · Older; the page sentence names its newest and oldest return numbers. */
export const SALES_RETURNS_LIST_PAGING: Paging<SalesReturn> = {
  pager: () => ({ previous: SALES_RETURNS_PAGING.previous, next: SALES_RETURNS_PAGING.next }),
  noMore: () => ({ heading: SALES_RETURNS_PAGING.noMoreHeading, body: SALES_RETURNS_PAGING.noMoreBody, action: SALES_RETURNS_PAGING.noMoreAction }),
  pageShown: (rows, q) => `${SALES_RETURNS_PAGING.liveRange(rows.length, rows[0]!.sales_return_number, rows[rows.length - 1]!.sales_return_number)}${SALES_RETURNS_LIST.searched(q)}`,
  searchSent: salesSearchSent,
};

/**
 * The register's empty states (UX key 92; ST-2b, ST-2a). A search with no match: `noMatch`, naming the view unless it is All returns, the body only when the search
 * does not start with RET-, and Clear search. An empty workspace: `noneYet`, then Go to shipments for a viewer the server lets
 * open the shipments register, else the passive sentence. Otherwise the view's own sentence (All has none of its own beyond
 * the empty workspace, so it reuses `noneYetPassive`).
 */
export const returnsEmpty =
  (canListShipments: boolean): EmptyState =>
  ({ q, tenantHasRows, clearSearch }, segment) => {
    const v = viewOf(segment);
    if (q !== '') {
      const clear = (
        <Button size="sm" onClick={clearSearch}>
          {SALES_RETURNS_LIST.clearSearch}
        </Button>
      );
      return {
        heading: SALES_RETURNS_LIST.noMatch(q, v === 'all' ? null : viewLabel(v)),
        actions: q.startsWith('RET-') ? (
          clear
        ) : (
          <>
            <p className={listStyles.emptyBody}>{SALES_RETURNS_LIST.searchBody}</p>
            {clear}
          </>
        ),
      };
    }
    if (tenantHasRows === false || v === 'all') {
      return {
        heading: SALES_RETURNS_LIST.noneYet,
        actions: canListShipments ? <Link href="/fulfilments">{SALES_RETURNS_LIST.noneYetShipments}</Link> : <p className={listStyles.emptyBody}>{SALES_RETURNS_LIST.noneYetPassive}</p>,
      };
    }
    return { heading: v === 'creditable' ? SALES_RETURNS_LIST.emptyCreditable : v === 'deducts' ? SALES_RETURNS_LIST.emptyDeducts : v === 'decision' ? SALES_RETURNS_LIST.emptyDecision : v === 'matched' ? SALES_RETURNS_LIST.emptyMatched : SALES_RETURNS_LIST.emptyBlocked };
  };

export interface SalesReturnsListProps {
  initial: ReturnsLoad;
  initialView?: ReturnView;
  /** Passes `ListInvoices` (the `invoice.view` proxy, computed on the server): the *Invoice already paid*, *Decision needed* and *Recorded as already credited* views are offered only then. */
  canSeePaymentBlock: boolean;
  /** Passes RETURN_GATES: the return number is a link only then. */
  canOpenReturn: boolean;
  /** May use GetCustomer (computed on the server): the customer is a link only then. */
  canOpenCustomer: boolean;
  /** Passes SHIPMENT_GATES: the shipment number is a link only then (plain for finance). */
  canOpenShipment: boolean;
  /** May open the shipments register: the empty workspace offers Go to shipments only then. */
  canListShipments: boolean;
}

/** `/sales-returns` (UX key 92): Return · Customer · Shipment · Reason · Came back · Credit, each from served fields; dates DT-1. */
export function SalesReturnsList({ initial, initialView = DEFAULT_VIEW, canSeePaymentBlock, canOpenReturn, canOpenCustomer, canOpenShipment, canListShipments }: SalesReturnsListProps) {
  const timeZone = useViewerTimeZone();
  const caller = useApiCaller();
  const onViewLoaded = useSegmentAddress(DEFAULT_VIEW);
  const views = returnViewsFor(canSeePaymentBlock).map((v) => v.key);
  const columns: Column<SalesReturn>[] = [
    {
      header: SALES_RETURNS_LIST.returnCol,
      cell: (r) =>
        canOpenReturn ? (
          <Link href={`/sales-returns/${r.id}`} aria-label={SALES_RETURNS_LIST.rowLinkName(r.sales_return_number, r.fulfilment.fulfilment_number)}>
            {r.sales_return_number}
          </Link>
        ) : (
          r.sales_return_number
        ),
    },
    {
      header: SALES_RETURNS_LIST.customer,
      cell: (r) => {
        if (r.customer === undefined) return null;
        const text = salesCustomerRef(r.customer.code, r.customer.name);
        return canOpenCustomer ? <Link href={`/customers/${r.customer.id}`}>{text}</Link> : text;
      },
    },
    { header: SALES_RETURNS_LIST.shipment, cell: (r) => (canOpenShipment ? <Link href={`/fulfilments/${r.fulfilment.id}`}>{r.fulfilment.fulfilment_number}</Link> : r.fulfilment.fulfilment_number) },
    { header: SALES_RETURNS_LIST.reason, cell: (r) => returnReasonLabel(r.reason) },
    { header: SALES_RETURNS_LIST.cameBack, cell: (r) => <DateTime value={r.returned_at} form="date" timeZone={timeZone} /> },
    { header: SALES_RETURNS_LIST.credit, cell: (r) => returnCreditLabel(returnCreditKey(r)) },
  ];
  return (
    <ArchivableList<SalesReturn>
      paging={SALES_RETURNS_LIST_PAGING}
      segments={{ keys: views, initial: initialView, label: viewLabel, name: SALES_RETURNS_LIST.viewsName }}
      initial={asPaged(initial)}
      onViewLoaded={onViewLoaded}
      load={load}
      search={SEARCH}
      columns={() => columns}
      copy={{ heading: SALES_RETURNS_LIST.heading, archived: '', loadFailed: SALES_RETURNS_LIST.loadFailed, shown: (n, q, _archived, segment) => SALES_RETURNS_LIST.shown(n, q, viewLabel(viewOf(segment))) }}
      tools={({ ready, q, segment }) => <ExportButton caller={caller} list="ListSalesReturns" query={returnsQuery({ q, cursor: null }, viewOf(segment))} ready={ready} />}
      empty={returnsEmpty(canListShipments)}
      notice={(_archived, _bannerUp, segment, rowCount) => (
        <>
          {viewOf(segment) === 'matched' && rowCount !== 0 ? <p>{SALES_RETURNS_LIST.matchedNote}</p> : null}
          <p className={listStyles.muted}>{SALES_RETURNS_LIST.caption}</p>
        </>
      )}
      denied={<ReturnsDenied />}
    />
  );
}
