'use client';

import { useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/Button';
import { DateTime } from '@/components/ui/DateTime';
import { PICK_QUEUE, salesCustomerRef, salesStatusLabel } from '@/copy/sales';
import type { PickQueueEntry } from '@/lib/api/sales';
import type { PageRequest, Read } from '@/lib/bff/reads';
import { loadPickQueue, type PickQueueLoad } from '@/lib/sales/load';
import { salesSearchSent, SEARCH_MAX } from '@/lib/sales/results';
import { leaveArrivalTarget, isPlainPrimaryClick } from '../arrivalTarget';
import { useViewerTimeZone } from '../BffProvider';
import { ArchivableList, type Column, type EmptyState, type PagedLoad, type Paging } from '../ArchivableList';
import listStyles from '../Lists.module.css';
import { PickQueueDenied } from './PickQueueStates';
import styles from './PickQueue.module.css';

// `/pick-queue`'s list (sales-plan.md Revision 1c §1c-5 item 4; UX `PICK_QUEUE`; b4-architecture.md Revision 14 R14-2,
// R14-3). Paged and searched by the server (R8-1), with no Archived view (R10-3) and no sort control: the served order,
// named by its caption. The search is sent trimmed, upper-cased and cut to 20 characters (R14-2 `searchSent`). One fixed
// filter, the address's warehouse (R10-4), rides on every read; the page keys this list by it. The browser re-reads
// through the generic proxy only (SEC C-3b); rows are kept only in the list's own state. A row's order number links to
// the fulfil page only when the server said the viewer may open it (`rowLinks`, FULFIL_GATES); a plain primary click then
// leaves the queue as the back link's target, with the warehouse filter and never the search (R14-3, N-16).

const asPaged = (r: PickQueueLoad): PagedLoad<PickQueueEntry> => r;
const SEARCH = { label: PICK_QUEUE.searchFor, placeholder: PICK_QUEUE.searchPlaceholder, maxLength: SEARCH_MAX };
const COPY_BASE = { heading: PICK_QUEUE.heading, loadFailed: PICK_QUEUE.loadFailed, archived: '' };
const queueHref = (warehouseId: string | null) => (warehouseId !== null ? `/pick-queue?warehouse_id=${warehouseId}` : '/pick-queue');

/** UX key 4: the warehouse links, All first, the current one marked `aria-current` (never a select that navigates). */
export function WarehouseLinks({ links, current }: { links: readonly { id: string; name: string }[]; current: string | null }) {
  return (
    <nav aria-label={PICK_QUEUE.warehouses}>
      <ul className={styles.links}>
        <li>
          <Link href="/pick-queue" aria-current={current === null ? 'page' : undefined}>
            {PICK_QUEUE.allWarehouses}
          </Link>
        </li>
        {links.map((w) => (
          <li key={w.id}>
            <Link href={queueHref(w.id)} aria-current={current === w.id ? 'page' : undefined}>
              {w.name}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** The page shown when the address names a warehouse filter that may never be sent (malformed, empty, repeated): no read. */
export function PickQueueUnknownWarehouse() {
  return (
    <section className={listStyles.page}>
      <header className={listStyles.header}>
        <h1 tabIndex={-1}>{PICK_QUEUE.heading}</h1>
      </header>
      <div className={listStyles.empty}>
        <p className={listStyles.emptyHeading}>{PICK_QUEUE.noneWaitingAt(PICK_QUEUE.chosenWarehouse)}</p>
        <Link href="/pick-queue">{PICK_QUEUE.showAllWarehouses}</Link>
      </div>
    </section>
  );
}

/**
 * ST-2c's four rows, chosen by the active filters only, never by a second read (SEC C-3c). `q` is the SENT search (R14-2).
 * No filter and no rows: `noneWaiting`, and from Shipments F-1a View shipments when the server said the viewer may open the
 * shipments register (`canViewShipments`: `/fulfilments` built and `ListFulfilments`; R-4). Warehouse: `noneWaitingAt` + Show all warehouses. Search:
 * `noMatch` + Clear search. Both: `noMatchAt` + Clear filters (back to the unfiltered queue, which opens with an empty box).
 */
export const emptyFor =
  (warehouseName: string | null, canViewShipments = false): EmptyState =>
  ({ q, clearSearch }) => {
    const body = q !== '' ? PICK_QUEUE.searchBody(q) : null;
    const withBody = (heading: string, actions: ReactNode) => ({ heading, actions: body !== null ? <><p className={listStyles.emptyBody}>{body}</p>{actions}</> : actions });
    if (warehouseName === null && q === '') {
      const body = <p className={listStyles.emptyBody}>{PICK_QUEUE.noneWaitingBody}</p>;
      return { heading: PICK_QUEUE.noneWaiting, actions: canViewShipments ? <>{body}<Link href="/fulfilments">{PICK_QUEUE.viewShipments}</Link></> : body };
    }
    if (warehouseName === null)
      return withBody(
        PICK_QUEUE.noMatch(q),
        <Button size="sm" onClick={clearSearch}>
          {PICK_QUEUE.clearSearch}
        </Button>,
      );
    if (q === '') return { heading: PICK_QUEUE.noneWaitingAt(warehouseName), actions: <Link href="/pick-queue">{PICK_QUEUE.showAllWarehouses}</Link> };
    return withBody(PICK_QUEUE.noMatchAt(warehouseName, q), <Link href="/pick-queue">{PICK_QUEUE.clearFilters}</Link>);
  };

export function PickQueueList({ initial, warehouseId, links, rowLinks, canViewShipments = false }: { initial: PickQueueLoad; warehouseId: string | null; links: readonly { id: string; name: string }[] | null; rowLinks: boolean; canViewShipments?: boolean }) {
  const timeZone = useViewerTimeZone();
  // `{warehouse}` (UX key 5, L-2): the filter's name from the links when the viewer may read them, else the shown rows'.
  const [fromRows, setFromRows] = useState<string | null>(initial.kind === 'ok' ? (initial.items[0]?.warehouse.name ?? null) : null);
  const linkName = warehouseId !== null ? (links?.find((w) => w.id === warehouseId)?.name ?? null) : null;
  const filterName = warehouseId === null ? null : (linkName ?? fromRows ?? PICK_QUEUE.chosenWarehouse);
  const load = useMemo(
    () => async (read: Read, _archived: boolean, page: PageRequest, signal: AbortSignal) => {
      const r = await loadPickQueue(read, page, signal, warehouseId ?? undefined);
      if (r.kind === 'ok' && r.items[0] !== undefined) setFromRows(r.items[0].warehouse.name);
      return asPaged(r);
    },
    [warehouseId],
  );
  const paging: Paging<PickQueueEntry> = {
    pager: () => PICK_QUEUE.pager,
    noMore: () => PICK_QUEUE.noMore,
    pageShown: (rows, q) => PICK_QUEUE.pageShown(rows.length, rows[0]!.order_number, q, warehouseId === null ? null : (linkName ?? rows[0]!.warehouse.name)),
    searchSent: salesSearchSent,
  };
  const copy = { ...COPY_BASE, shown: (n: number, q: string) => PICK_QUEUE.shown(n, q, filterName) };
  const empty = emptyFor(filterName, canViewShipments);
  const order: Column<PickQueueEntry> = {
    header: PICK_QUEUE.order,
    cell: (o) => {
      if (!rowLinks) return o.order_number;
      const href = `/sales-orders/${o.id}/fulfil`;
      return (
        <Link
          href={href}
          aria-label={PICK_QUEUE.rowLinkName(o.order_number, o.customer.code, o.customer.name)}
          onClick={(e) => {
            if (isPlainPrimaryClick(e)) leaveArrivalTarget(href, warehouseId !== null ? { kind: 'queue', warehouseId } : { kind: 'queue' });
          }}
        >
          {o.order_number}
        </Link>
      );
    },
  };
  const columns: Column<PickQueueEntry>[] = [
    order,
    { header: PICK_QUEUE.status, cell: (o) => salesStatusLabel(o.status) },
    { header: PICK_QUEUE.orderedOn, cell: (o) => <DateTime value={o.ordered_at} form="date" timeZone={timeZone} /> },
    { header: PICK_QUEUE.customer, cell: (o) => salesCustomerRef(o.customer.code, o.customer.name) },
    { header: PICK_QUEUE.warehouse, cell: (o) => o.warehouse.name },
  ];
  return (
    <ArchivableList
      paging={paging}
      initial={asPaged(initial)}
      load={load}
      search={SEARCH}
      columns={() => columns}
      copy={copy}
      header={() => (links !== null ? <WarehouseLinks links={links} current={warehouseId} /> : null)}
      empty={empty}
      notice={() => <p className={listStyles.muted}>{PICK_QUEUE.caption}</p>}
      denied={<PickQueueDenied />}
    />
  );
}
