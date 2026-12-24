'use client';

import Link from 'next/link';
import { ExportButton } from '@/components/exports/ExportButton';
import { Button } from '@/components/ui/Button';
import { SHIPMENTS_LIST, SHIPMENTS_PAGING } from '@/copy/sales';
import type { PageRequest, Read } from '@/lib/bff/reads';
import { salesSearchSent, SEARCH_MAX } from '@/lib/sales/results';
import { loadShipments, shipmentsQuery, type ShipmentRow, type ShipmentsLoad } from '@/lib/sales/shipments';
import { useApiCaller, useViewerTimeZone } from '../BffProvider';
import { ArchivableList, type EmptyState, type PagedLoad, type Paging } from '../ArchivableList';
import listStyles from '../Lists.module.css';
import { shipmentColumns } from './shipmentColumns';
import { ShipmentsDenied } from './ShipmentStates';

// `/fulfilments`'s list (Shipments F-1a, f1-fe-lead-design.md D-2; UX keys 68–69; the goods-receipt register transposed). Paged
// and searched by the server (R8-1), with no Archived view (R10-3), no fixed filter (R10-4) and no sort control: the served
// order, shipment number highest first, named by the caption. The search is sent trimmed, upper-cased and cut to 20
// characters (R14-2 `searchSent`, extended to this list by R15-2), because the prefix match is case-sensitive. Rows are
// `ShipmentRow`s (mapped in `lib/sales/shipments.ts`, browser reads included), never whole shipments.

const asPaged = (r: ShipmentsLoad): PagedLoad<ShipmentRow> => r;
/** The register's read: no fixed filter (R10-4: only the order page's section carries one). */
const load = async (read: Read, _archived: boolean, page: PageRequest, signal: AbortSignal) => asPaged(await loadShipments(read, page, signal));
const SEARCH = { label: SHIPMENTS_LIST.searchFor, placeholder: SHIPMENTS_LIST.searchPlaceholder, maxLength: SEARCH_MAX };

/**
 * The register's paging: ordered by shipment number, so Previous · Next (A-4); the page sentence names its first and last
 * shipment numbers, and the sent search after them.
 */
export const SHIPMENTS_LIST_PAGING: Paging<ShipmentRow> = {
  pager: () => SHIPMENTS_PAGING.pager,
  noMore: () => SHIPMENTS_PAGING.noMore,
  pageShown: (rows, q) => {
    const sentence = SHIPMENTS_PAGING.liveRange(rows.length, rows[0]!.fulfilment_number, rows[rows.length - 1]!.fulfilment_number);
    return q !== '' ? `${sentence} ${SHIPMENTS_LIST.searched(q)}` : sentence;
  },
  searchSent: salesSearchSent,
};

/**
 * The register's empty states (UX key 68, §4.1; ST-2b). A search with no match (`q` is the SENT search, R14-2): `noMatch(q)`,
 * the body only when the search does not start with FUL-, and Clear search. An empty workspace (`tenant_has_rows` false):
 * `noneYet` and the upstream flow — Go to orders to pick for a viewer the server lets open the queue, else Go to sales orders
 * for one it lets open the orders list, else no link. The register is the whole set, so an empty first page in a workspace
 * that has shipments cannot occur: null.
 */
export const registerEmpty =
  (canPickQueue: boolean, canListOrders: boolean): EmptyState =>
  ({ q, tenantHasRows, clearSearch }) => {
    if (q !== '') {
      const body = SHIPMENTS_LIST.searchBody(q);
      return {
        heading: SHIPMENTS_LIST.noMatch(q),
        actions: (
          <>
            {body !== null ? <p className={listStyles.emptyBody}>{body}</p> : null}
            <Button size="sm" onClick={clearSearch}>
              {SHIPMENTS_LIST.clearSearch}
            </Button>
          </>
        ),
      };
    }
    if (tenantHasRows !== false) return null;
    if (canPickQueue) return { heading: SHIPMENTS_LIST.noneYet, actions: <Link href="/pick-queue">{SHIPMENTS_LIST.noneYetQueue}</Link> };
    if (canListOrders) return { heading: SHIPMENTS_LIST.noneYet, actions: <Link href="/sales-orders">{SHIPMENTS_LIST.noneYetOrders}</Link> };
    return { heading: SHIPMENTS_LIST.noneYet };
  };

/**
 * `/fulfilments` (UX key 68). **No Archived view**: a shipment is never deleted, so no view control renders and no read
 * sends `archived`. Nothing is written to the address: a reload opens page 1.
 */
export function ShipmentsList({ initial, canOpenShipment, canOpenOrder, canOpenCustomer, canOpenWarehouse, canPickQueue, canListOrders }: { initial: ShipmentsLoad; canOpenShipment: boolean; canOpenOrder: boolean; canOpenCustomer: boolean; canOpenWarehouse: boolean; canPickQueue: boolean; canListOrders: boolean }) {
  const timeZone = useViewerTimeZone();
  const caller = useApiCaller();
  const columns = () => shipmentColumns({ timeZone, canOpenShipment, canOpenOrder, canOpenCustomer, canOpenWarehouse, withOrder: true });
  return (
    <ArchivableList<ShipmentRow>
      paging={SHIPMENTS_LIST_PAGING}
      initial={asPaged(initial)}
      load={load}
      search={SEARCH}
      columns={columns}
      copy={{ heading: SHIPMENTS_LIST.heading, archived: '', loadFailed: SHIPMENTS_LIST.loadFailed, shown: (n, q) => SHIPMENTS_LIST.shown(n, q) }}
      tools={({ ready, q }) => <ExportButton caller={caller} list="ListFulfilments" query={shipmentsQuery({ q, cursor: null })} ready={ready} />}
      empty={registerEmpty(canPickQueue, canListOrders)}
      // R10-1: a caption naming the served order goes through `notice`.
      notice={() => <p className={listStyles.muted}>{SHIPMENTS_LIST.caption}</p>}
      denied={<ShipmentsDenied />}
    />
  );
}
