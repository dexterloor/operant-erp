'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import { ExportButton } from '@/components/exports/ExportButton';
import { Button } from '@/components/ui/Button';
import { ExpectedDay } from '@/components/purchasing/ExpectedDate';
import { DateTime } from '@/components/ui/DateTime';
import { PURCHASE_ORDERS_LIST, PURCHASE_ORDERS_PAGING, statusLabel, SUPPLIER_PURCHASE_ORDERS } from '@/copy/purchasing';
import { isPurchaseOrderSegment, PURCHASE_ORDER_SEGMENTS, type PurchaseOrder, type PurchaseOrderSegment } from '@/lib/api/purchasing';
import type { PageRequest, Read } from '@/lib/bff/reads';
import { formatDate } from '@/lib/format/dates';
import { renderMoney } from '@/lib/format/money';
import { loadPurchaseOrders, purchaseOrdersQuery, supplierFilter, type PurchaseOrdersLoad, type SupplierFilter, type SupplierParty } from '@/lib/purchasing/load';
import { useApiCaller, useViewerTimeZone } from '../BffProvider';
import { ArchivableList, ArchivedToggle, type Column, type EmptyState, type HeaderView, type PagedLoad, type Paging } from '../ArchivableList';
import { useFilteredAddress } from '../useSegmentAddress';
import listStyles from '../Lists.module.css';
import { PurchaseOrdersDenied } from './PurchaseOrderStates';

const DEFAULT_SEGMENT: PurchaseOrderSegment = PURCHASE_ORDER_SEGMENTS[0];
/** The core hands a segment back as a string; it is always one of ours (the keys below), else the default. */
const segmentOf = (s: string | undefined): PurchaseOrderSegment => (isPurchaseOrderSegment(s) ? s : DEFAULT_SEGMENT);
const asPaged = (r: PurchaseOrdersLoad): PagedLoad<PurchaseOrder> => r;
/** Revision 10 R10-1: the core passes the live segment after `signal` (none in the Archived view). */
const loadWith = (fixed: SupplierFilter | undefined) => async (read: Read, archived: boolean, page: PageRequest, signal: AbortSignal, segment?: string) =>
  asPaged(await loadPurchaseOrders(read, archived, page, signal, archived || segment === undefined ? undefined : segmentOf(segment), fixed));
/** The server's one Archived order, newest deleted first, named by the caption; archived rows struck through (ST-9a). */
const ARCHIVED_VIEW = { order: 'as-served', caption: PURCHASE_ORDERS_LIST.archivedCaption, rows: 'struck' } as const;
const SEARCH = { label: PURCHASE_ORDERS_LIST.searchFor, placeholder: PURCHASE_ORDERS_LIST.searchPlaceholder, hint: PURCHASE_ORDERS_LIST.searchHint };
const SEGMENTS = { keys: PURCHASE_ORDER_SEGMENTS, initial: DEFAULT_SEGMENT, label: (key: string) => PURCHASE_ORDERS_LIST.segment(segmentOf(key)), name: PURCHASE_ORDERS_LIST.segmentsName };

/** UX B-1 `createOrder`: the empty-state link to `/purchase-orders/new`, only for a viewer who reaches it (PO-3). */
const createAction = (canCreate: boolean) => (canCreate ? <Link href="/purchase-orders/new">{PURCHASE_ORDERS_LIST.createOrder}</Link> : null);

/**
 * ST-9a's rows per segment (UX B-1, R1-B, R1a-1 rows 1–3). A search with no match: `noMatch` / `noArchivedMatch` with Clear
 * search. The Archived view: `noneArchived` (PO-2 form). A live segment of a workspace with no order at all
 * (`tenant_has_rows` false): `noneYet` (final form, PO-3). Otherwise the segment's own sentence. From PO-3, **Create
 * purchase order** joins `noneYet` and the Draft segment's `emptyDraft` (where a new order appears), for a viewer who
 * reaches the create page only (the items R1-16 / suppliers S-2 precedent: never on a search with no match, never in the
 * Archived view; Open, Received and Cancelled hold no new order). For one supplier, every sentence names the supplier and the
 * status, and none offers creating.
 */
export const emptyFor =
  (canCreate: boolean, party?: SupplierParty): EmptyState =>
  ({ archived, q, tenantHasRows, clearSearch }, segment) => {
    if (q !== '') {
      return {
        heading: party !== undefined ? SUPPLIER_PURCHASE_ORDERS.noMatch(q, segmentOf(segment), party.supplier) : archived ? PURCHASE_ORDERS_LIST.noArchivedMatch(q) : PURCHASE_ORDERS_LIST.noMatch(q, segmentOf(segment)),
        actions: (
          <Button size="sm" onClick={clearSearch}>
            {PURCHASE_ORDERS_LIST.clearSearch}
          </Button>
        ),
      };
    }
    if (party !== undefined) return { heading: SUPPLIER_PURCHASE_ORDERS.empty(segmentOf(segment), party.supplier) };
    if (archived) return { heading: PURCHASE_ORDERS_LIST.noneArchived };
    const create = createAction(canCreate);
    const withCreate = (heading: string) => (create !== null ? { heading, actions: create } : { heading });
    if (tenantHasRows === false) return withCreate(PURCHASE_ORDERS_LIST.noneYet);
    const s = segmentOf(segment);
    if (s === 'draft') return withCreate(PURCHASE_ORDERS_LIST.emptyDraft);
    return { heading: s === 'open' ? PURCHASE_ORDERS_LIST.emptyOpen : s === 'received' ? PURCHASE_ORDERS_LIST.emptyReceived : PURCHASE_ORDERS_LIST.emptyCancelled };
  };

/**
 * **New purchase order** (for a viewer who reaches the create page, from PO-3) then **Archived** in the live view (the
 * core renders the segment control before them, R10-1); **Back to purchase orders** replaces both in the Archived view,
 * and only once a view has loaded (R3-1).
 */
export const headerFor = (canCreate: boolean) =>
  function header({ archived, busy, loaded, switchTo, viewControlRef }: HeaderView) {
    if (!archived) {
      const toggle = <ArchivedToggle ref={viewControlRef} archived={false} busy={busy} onClick={() => switchTo(true)} label={PURCHASE_ORDERS_LIST.archived} />;
      return canCreate ? (
        <>
          <Link href="/purchase-orders/new">{PURCHASE_ORDERS_LIST.newOrder}</Link>
          {toggle}
        </>
      ) : (
        toggle
      );
    }
    if (!loaded) return null;
    return (
      <Button ref={viewControlRef} loading={busy} onClick={() => switchTo(false)}>
        {PURCHASE_ORDERS_LIST.backToList}
      </Button>
    );
  };

/**
 * The paged list's words (R8-1; UX B-1 `PURCHASE_ORDERS_PAGING`). The position cue: a live segment (key-ordered) names
 * its first and last order numbers; the Archived view (date-ordered) names its deletion dates, DT-1 in the viewer's zone,
 * and its first order number as an identifier.
 */
export function pagingFor(timeZone: string, party?: SupplierParty): Paging<PurchaseOrder> {
  return {
    pager: PURCHASE_ORDERS_PAGING.pager,
    noMore: (archived) => PURCHASE_ORDERS_PAGING.noMore(archived),
    pageShown: (rows, q, archived) => {
      const first = rows[0]!;
      const last = rows[rows.length - 1]!;
      let sentence: string;
      if (party !== undefined) sentence = SUPPLIER_PURCHASE_ORDERS.range(rows.length, first.order_number, last.order_number, party.supplier);
      else if (!archived) sentence = PURCHASE_ORDERS_PAGING.liveRange(rows.length, first.order_number, last.order_number);
      else {
        const newest = formatDate(first.archived_at ?? '', timeZone);
        const oldest = formatDate(last.archived_at ?? '', timeZone);
        sentence = rows.length === 1 ? PURCHASE_ORDERS_PAGING.archivedOne(first.order_number, newest) : newest === oldest ? PURCHASE_ORDERS_PAGING.archivedOneDate(rows.length, newest, first.order_number) : PURCHASE_ORDERS_PAGING.archivedRange(rows.length, newest, oldest, first.order_number);
      }
      return q !== '' ? `${sentence} ${PURCHASE_ORDERS_PAGING.searched(q)}` : sentence;
    },
  };
}

/**
 * `/purchase-orders` (UX B-1 / R1-B; purchase-orders-plan.md §2.1; Revision 10 R10-1). Paged and searched by the server
 * (R8-1), one live segment at a time — Open (the default) · Draft · Received · Cancelled, sent as `status` — or the
 * Archived view (`archived=true`, no `status`). The order number is the row's link. The segment and the view live in the
 * address (`useFilteredAddress`: `?status=` for a segment other than Open, `?archived=true`), never a cursor or `q`. No
 * sort control (§0): each segment's served default order, named by its caption. From PO-3 the live
 * header and two empty states link to `/purchase-orders/new` for a viewer who reaches it (`canCreate`).
 *
 * `party`: the register for one supplier (`?supplier_id=`), opened from the supplier's page; the list itself offers no way to choose
 * one. Every read carries the filter, the heading and every sentence name the supplier, **Show all purchase orders** leaves it, and
 * there is no Archived view (the server refuses the pair) and no create link (the create page would forget the supplier). The page
 * starts a new list for each supplier (`FilteredView`), so it never changes while one is shown.
 */
export function PurchaseOrdersList({ initial, initialArchived = false, initialSegment = DEFAULT_SEGMENT, canCreate = false, party }: { initial: PurchaseOrdersLoad; initialArchived?: boolean; initialSegment?: PurchaseOrderSegment; canCreate?: boolean; party?: SupplierParty }) {
  const timeZone = useViewerTimeZone();
  const caller = useApiCaller();
  const supplierId = party?.id;
  const fixed = useMemo(() => (supplierId !== undefined ? supplierFilter(supplierId) : undefined), [supplierId]);
  const load = useMemo(() => loadWith(fixed), [fixed]);
  const { onViewLoaded, onLeave } = useFilteredAddress(DEFAULT_SEGMENT, fixed);
  const showAll = () => (
    <Link href="/purchase-orders" onNavigate={onLeave}>
      {SUPPLIER_PURCHASE_ORDERS.showAll}
    </Link>
  );
  const wholeHeader = useMemo(() => headerFor(canCreate), [canCreate]);
  const empty = emptyFor(canCreate, party);
  const date = (value: string | null, none: string) => (value !== null ? <DateTime value={value} form="date" timeZone={timeZone} /> : none);
  const order: Column<PurchaseOrder> = { header: PURCHASE_ORDERS_LIST.order, cell: (o) => <Link href={`/purchase-orders/${o.id}`}>{o.order_number}</Link> };
  const supplier: Column<PurchaseOrder> = { header: PURCHASE_ORDERS_LIST.supplier, cell: (o) => o.supplier.name };
  const warehouse: Column<PurchaseOrder> = { header: PURCHASE_ORDERS_LIST.warehouse, cell: (o) => o.warehouse.name };
  const status: Column<PurchaseOrder> = { header: PURCHASE_ORDERS_LIST.status, cell: (o) => statusLabel(o.status) };
  const orderedOn: Column<PurchaseOrder> = { header: PURCHASE_ORDERS_LIST.orderedOn, cell: (o) => date(o.ordered_at, PURCHASE_ORDERS_LIST.notOrdered) };
  const expected: Column<PurchaseOrder> = { header: PURCHASE_ORDERS_LIST.expected, cell: (o) => <ExpectedDay value={o.expected_at} /> };
  const total: Column<PurchaseOrder> = { header: PURCHASE_ORDERS_LIST.total, number: true, cell: (o) => renderMoney(o.total_amount, o.currency_code) };
  const deletedOn: Column<PurchaseOrder> = { header: PURCHASE_ORDERS_LIST.deletedOn, cell: (o) => date(o.archived_at, '') };
  const columns = (archived: boolean, segment?: string): Column<PurchaseOrder>[] => {
    if (archived) return [order, supplier, deletedOn];
    const s = segmentOf(segment);
    if (s === 'open') return [order, supplier, warehouse, status, orderedOn, expected, total];
    if (s === 'draft') return [order, supplier, warehouse, expected, total];
    return [order, supplier, warehouse, orderedOn, total];
  };
  const copy =
    party !== undefined
      ? { ...PURCHASE_ORDERS_LIST, heading: SUPPLIER_PURCHASE_ORDERS.heading(party.supplier), shown: (n: number, q: string, _archived: boolean, segment?: string) => SUPPLIER_PURCHASE_ORDERS.shown(n, q, segmentOf(segment), party.supplier) }
      : PURCHASE_ORDERS_LIST;
  const captionOf = (segment: PurchaseOrderSegment) => (party !== undefined ? SUPPLIER_PURCHASE_ORDERS.caption(segment) : PURCHASE_ORDERS_LIST.caption(segment));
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
      tools={({ ready, archived, q, segment }) => <ExportButton caller={caller} list="ListPurchaseOrders" query={purchaseOrdersQuery(archived, { q, cursor: null }, archived ? undefined : segmentOf(segment), fixed)} ready={ready} />}
      empty={empty}
      archivedView={party !== undefined ? undefined : ARCHIVED_VIEW}
      // R10-1: a live segment's caption (its served order) is rendered through `notice`; Archived has the table's caption.
      notice={(archived, _bannerUp, segment) => (archived ? null : <p className={listStyles.muted}>{captionOf(segmentOf(segment))}</p>)}
      footer={(rows) => (rows.length > 0 ? <p className={listStyles.footer}>{PURCHASE_ORDERS_LIST.footer(rows.length)}</p> : null)}
      denied={<PurchaseOrdersDenied />}
    />
  );
}
