'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import { ExportButton } from '@/components/exports/ExportButton';
import { Button } from '@/components/ui/Button';
import { DateTime } from '@/components/ui/DateTime';
import { CUSTOMER_SALES_ORDERS, SALES_ORDERS_LIST, SALES_ORDERS_PAGING, salesCustomerRef, salesStatusLabel } from '@/copy/sales';
import { isSalesOrderSegment, SALES_ORDER_SEGMENTS, type SalesOrder, type SalesOrderSegment } from '@/lib/api/sales';
import type { PageRequest, Read } from '@/lib/bff/reads';
import { formatDate } from '@/lib/format/dates';
import { renderMoney } from '@/lib/format/money';
import { customerFilter, loadSalesOrders, salesOrdersQuery, type CustomerFilter, type CustomerParty, type SalesOrdersLoad } from '@/lib/sales/orders';
import { salesSearchSent, SEARCH_MAX } from '@/lib/sales/results';
import { useApiCaller, useViewerTimeZone } from '../BffProvider';
import { ArchivableList, ArchivedToggle, type Column, type EmptyState, type HeaderView, type PagedLoad, type Paging } from '../ArchivableList';
import { useFilteredAddress } from '../useSegmentAddress';
import listStyles from '../Lists.module.css';
import { SalesOrdersDenied } from './SalesOrderStates';

// `/sales-orders`'s list (sales S-2; sales-plan.md §2.3; s2-ux-copy.md Revision 1 — FINAL §2; b4-architecture.md Revision 8
// R8-1, Revision 10 R10-1, Revision 14 R14-2, R14-5). Paged and searched by the server, one live segment at a time — Open
// (the default) · Draft · Fully shipped · Cancelled, sent as `status` — or the Archived view (`archived=true`, no
// `status`; no row action: a row opens the order page, whose banner offers Restore order, S-6a). The segment and the view live in the address (`useFilteredAddress`), never a cursor
// or `q`. The search is sent trimmed, upper-cased and cut to 20 characters (R14-2 `searchSent`). No sort control (D-5): each
// view's served order, named by its caption. The total goes through `renderMoney` only (R14-5). A row's order number is a
// link only when the server said the viewer may open the order page (`rowLinks`, ORDER_GATES); otherwise it is plain text.
// Sales S-3: the live header's **New sales order** and the `noneYet` / `emptyDraft` action **Create sales order** link to
// `/sales-orders/new`, only when the server said the viewer passes the whole create gate set (`canCreate`, §1c-1 M-2),
// never in the Archived view or under a search with no match.
// `party`: the register for one customer (`?customer_id=`). Every read carries the filter, the heading and every sentence name the
// customer, **Show all sales orders** leaves it, and there is no Archived view (the server refuses the pair) and no create link (the
// create page would forget the customer). The page starts a new list for each customer (`FilteredView`), so it never changes while
// one is shown.

const DEFAULT_SEGMENT: SalesOrderSegment = SALES_ORDER_SEGMENTS[0];
/** The core hands a segment back as a string; it is always one of ours, else the default. */
const segmentOf = (s: string | undefined): SalesOrderSegment => (isSalesOrderSegment(s) ? s : DEFAULT_SEGMENT);
const asPaged = (r: SalesOrdersLoad): PagedLoad<SalesOrder> => r;
/** Revision 10 R10-1: the core passes the live segment after `signal` (none in the Archived view). */
const loadWith = (fixed: CustomerFilter | undefined) => async (read: Read, archived: boolean, page: PageRequest, signal: AbortSignal, segment?: string) =>
  asPaged(await loadSalesOrders(read, archived, page, signal, archived || segment === undefined ? undefined : segmentOf(segment), fixed));
/** The server's one Archived order, most recently deleted first, named by the caption; archived rows struck through. */
const ARCHIVED_VIEW = { order: 'as-served', caption: SALES_ORDERS_LIST.archivedCaption, rows: 'struck' } as const;
/** Key 36: no hint (R14-2 sends the search in capitals, so "use capitals" would be false); the placeholder carries the example. */
const SEARCH = { label: SALES_ORDERS_LIST.searchFor, placeholder: SALES_ORDERS_LIST.searchPlaceholder, maxLength: SEARCH_MAX };
const SEGMENTS = { keys: SALES_ORDER_SEGMENTS, initial: DEFAULT_SEGMENT, label: (key: string) => SALES_ORDERS_LIST.segment(segmentOf(key)), name: SALES_ORDERS_LIST.segmentsName };

/** S-3 key 38 `createOrder`: the empty-state link to `/sales-orders/new`, only for a viewer who reaches it. */
const createAction = (canCreate: boolean) => (canCreate ? <Link href="/sales-orders/new">{SALES_ORDERS_LIST.createOrder}</Link> : null);

/**
 * Key 38's rows. A search with no match: `noMatch` / `noArchivedMatch`, the body (only when the search does not start with
 * `SO-`) and Clear search. The Archived view: `noneArchived`. A live segment of a workspace with no order at all
 * (`tenant_has_rows` false): `noneYet`. Otherwise the segment's own sentence. From S-3, `noneYet` and `emptyDraft` carry
 * **Create sales order** for a viewer who reaches the create page (`canCreate`); no other row names an action. For one customer,
 * every sentence names the customer and the status, and none offers creating.
 */
export const emptyFor =
  (canCreate: boolean, party?: CustomerParty): EmptyState =>
  ({ archived, q, tenantHasRows, clearSearch }, segment) => {
    if (q !== '') {
      const body = SALES_ORDERS_LIST.searchBody(q);
      const clear = (
        <Button size="sm" onClick={clearSearch}>
          {SALES_ORDERS_LIST.clearSearch}
        </Button>
      );
      return {
        heading: party !== undefined ? CUSTOMER_SALES_ORDERS.noMatch(q, segmentOf(segment), party.customer) : archived ? SALES_ORDERS_LIST.noArchivedMatch(q) : SALES_ORDERS_LIST.noMatch(q, segmentOf(segment)),
        actions: body !== null ? (
          <>
            <p className={listStyles.emptyBody}>{body}</p>
            {clear}
          </>
        ) : (
          clear
        ),
      };
    }
    if (party !== undefined) return { heading: CUSTOMER_SALES_ORDERS.empty(segmentOf(segment), party.customer) };
    if (archived) return { heading: SALES_ORDERS_LIST.noneArchived };
    const create = createAction(canCreate);
    const withCreate = (heading: string) => (create !== null ? { heading, actions: create } : { heading });
    if (tenantHasRows === false) return withCreate(SALES_ORDERS_LIST.noneYet);
    const s = segmentOf(segment);
    if (s === 'draft') return withCreate(SALES_ORDERS_LIST.emptyDraft);
    return { heading: s === 'open' ? SALES_ORDERS_LIST.emptyOpen : s === 'fulfilled' ? SALES_ORDERS_LIST.emptyFulfilled : SALES_ORDERS_LIST.emptyCancelled };
  };

/**
 * **New sales order** (S-3, for a viewer who reaches the create page) then **Archived** in the live view (after the segment
 * control); **Back to sales orders** replaces both in the Archived view, once a view has loaded (R3-1).
 */
export const headerFor = (canCreate: boolean) =>
  function header({ archived, busy, loaded, switchTo, viewControlRef }: HeaderView) {
    if (!archived) {
      const toggle = <ArchivedToggle ref={viewControlRef} archived={false} busy={busy} onClick={() => switchTo(true)} label={SALES_ORDERS_LIST.archived} />;
      return canCreate ? (
        <>
          <Link href="/sales-orders/new">{SALES_ORDERS_LIST.newOrder}</Link>
          {toggle}
        </>
      ) : (
        toggle
      );
    }
    if (!loaded) return null;
    return (
      <Button ref={viewControlRef} loading={busy} onClick={() => switchTo(false)}>
        {SALES_ORDERS_LIST.backToList}
      </Button>
    );
  };

/**
 * Key 37: the position cue. A live view names its first and last order numbers; the Archived view (date-ordered) names its
 * deletion dates, DT-1 in the viewer's zone, and its first order number. The search is sent as R14-2's `salesSearchSent`.
 */
export function pagingFor(timeZone: string, party?: CustomerParty): Paging<SalesOrder> {
  return {
    pager: SALES_ORDERS_PAGING.pager,
    noMore: (archived) => SALES_ORDERS_PAGING.noMore(archived),
    pageShown: (rows, q, archived) => {
      const first = rows[0]!;
      const last = rows[rows.length - 1]!;
      let sentence: string;
      if (party !== undefined) sentence = CUSTOMER_SALES_ORDERS.range(rows.length, first.order_number, last.order_number, party.customer);
      else if (!archived) sentence = SALES_ORDERS_PAGING.liveRange(rows.length, first.order_number, last.order_number);
      else {
        const newest = formatDate(first.archived_at ?? '', timeZone);
        const oldest = formatDate(last.archived_at ?? '', timeZone);
        sentence = rows.length === 1 ? SALES_ORDERS_PAGING.archivedOne(first.order_number, newest) : newest === oldest ? SALES_ORDERS_PAGING.archivedOneDate(rows.length, newest, first.order_number) : SALES_ORDERS_PAGING.archivedRange(rows.length, newest, oldest, first.order_number);
      }
      return q !== '' ? `${sentence} ${SALES_ORDERS_PAGING.searched(q)}` : sentence;
    },
    searchSent: salesSearchSent,
  };
}

export function SalesOrdersList({ initial, initialArchived = false, initialSegment = DEFAULT_SEGMENT, rowLinks, canCreate = false, party }: { initial: SalesOrdersLoad; initialArchived?: boolean; initialSegment?: SalesOrderSegment; rowLinks: boolean; canCreate?: boolean; party?: CustomerParty }) {
  const customerId = party?.id;
  const fixed = useMemo(() => (customerId !== undefined ? customerFilter(customerId) : undefined), [customerId]);
  const load = useMemo(() => loadWith(fixed), [fixed]);
  const { onViewLoaded, onLeave } = useFilteredAddress(DEFAULT_SEGMENT, fixed);
  const showAll = () => (
    <Link href="/sales-orders" onNavigate={onLeave}>
      {CUSTOMER_SALES_ORDERS.showAll}
    </Link>
  );
  const wholeHeader = useMemo(() => headerFor(canCreate), [canCreate]);
  const empty = emptyFor(canCreate, party);
  const timeZone = useViewerTimeZone();
  const caller = useApiCaller();
  const date = (value: string | null, none: string) => (value !== null ? <DateTime value={value} form="date" timeZone={timeZone} /> : none);
  const order: Column<SalesOrder> = {
    header: SALES_ORDERS_LIST.order,
    cell: (o) =>
      rowLinks ? (
        <Link href={`/sales-orders/${o.id}`} aria-label={SALES_ORDERS_LIST.rowLinkName(o.order_number, o.customer.code, o.customer.name)}>
          {o.order_number}
        </Link>
      ) : (
        o.order_number
      ),
  };
  const customer: Column<SalesOrder> = { header: SALES_ORDERS_LIST.customer, cell: (o) => salesCustomerRef(o.customer.code, o.customer.name) };
  const warehouse: Column<SalesOrder> = { header: SALES_ORDERS_LIST.warehouse, cell: (o) => o.warehouse.name };
  const status: Column<SalesOrder> = { header: SALES_ORDERS_LIST.status, cell: (o) => salesStatusLabel(o.status) };
  const orderedOn: Column<SalesOrder> = { header: SALES_ORDERS_LIST.orderedOn, cell: (o) => date(o.ordered_at, SALES_ORDERS_LIST.notConfirmed) };
  const total: Column<SalesOrder> = { header: SALES_ORDERS_LIST.total, number: true, cell: (o) => renderMoney(o.total_amount, o.currency_code) };
  const deletedOn: Column<SalesOrder> = { header: SALES_ORDERS_LIST.deletedOn, cell: (o) => date(o.archived_at, '') };
  const columns = (archived: boolean, segment?: string): Column<SalesOrder>[] => {
    if (archived) return [order, customer, deletedOn];
    const s = segmentOf(segment);
    if (s === 'open') return [order, customer, warehouse, status, orderedOn, total];
    if (s === 'draft') return [order, customer, warehouse, total];
    return [order, customer, warehouse, orderedOn, total];
  };
  const copy =
    party !== undefined
      ? { ...SALES_ORDERS_LIST, heading: CUSTOMER_SALES_ORDERS.heading(party.customer), shown: (n: number, q: string, _archived: boolean, segment?: string) => CUSTOMER_SALES_ORDERS.shown(n, q, segmentOf(segment), party.customer) }
      : SALES_ORDERS_LIST;
  const captionOf = (segment: SalesOrderSegment) => (party !== undefined ? CUSTOMER_SALES_ORDERS.caption(segment) : SALES_ORDERS_LIST.caption(segment));
  return (
    <ArchivableList
      paging={pagingFor(timeZone, party)}
      segments={{ ...SEGMENTS, initial: initialSegment }}
      initial={asPaged(initial)}
      initialArchived={initialArchived}
      onViewLoaded={onViewLoaded}
      load={load}
      search={SEARCH}
      columns={columns}
      copy={copy}
      header={party !== undefined ? showAll : wholeHeader}
      tools={({ ready, archived, q, segment }) => <ExportButton caller={caller} list="ListSalesOrders" query={salesOrdersQuery(archived, { q, cursor: null }, archived ? undefined : segmentOf(segment), fixed)} ready={ready} />}
      empty={empty}
      archivedView={party !== undefined ? undefined : ARCHIVED_VIEW}
      // R10-1: a live segment's caption (its served order) is rendered through `notice`; Archived has the table's caption.
      notice={(archived, _bannerUp, segment) => (archived ? null : <p className={listStyles.muted}>{captionOf(segmentOf(segment))}</p>)}
      footer={(rows) => (rows.length > 0 ? <p className={listStyles.footer}>{SALES_ORDERS_LIST.footer(rows.length)}</p> : null)}
      denied={<SalesOrdersDenied />}
    />
  );
}
