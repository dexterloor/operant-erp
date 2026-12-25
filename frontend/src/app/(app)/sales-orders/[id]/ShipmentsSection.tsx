'use client';

import { useId } from 'react';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { SALES_FORBIDDEN, SHIPMENTS_FOR_ORDER, SHIPMENTS_LIST } from '@/copy/sales';
import type { PageRequest, Read } from '@/lib/bff/reads';
import { gateCode } from '@/lib/bff/surface';
import { loadShipments, type ShipmentRow, type ShipmentsLoad } from '@/lib/sales/shipments';
import { ArchivableList, type EmptyState, type PagedLoad, type Paging } from '../../ArchivableList';
import { useViewerTimeZone } from '../../BffProvider';
import { shipmentColumns } from '../../fulfilments/shipmentColumns';
import listStyles from '../../Lists.module.css';

export interface ShipmentsSectionProps {
  /** The order's id: the list's one fixed filter, `sales_order_id` (Revision 10 R10-4). */
  orderId: string;
  /** The order's number, for the section heading (`heading`). */
  orderNumber: string;
  /** ListFulfilments' first page for this order, read on the server (a failed read is the section's own state: a 403 is `denied`, anything else its region error with Retry). */
  initial: ShipmentsLoad;
  /** Passes SHIPMENT_GATES (decided on the server): each shipment number is a link to its page only then. */
  canOpenShipment: boolean;
  /** The page's CURRENT status is `cancelled` (UX key 71): the empty sentence follows it, so a cancel on the page switches it. */
  cancelled: boolean;
}

const asPaged = (r: ShipmentsLoad): PagedLoad<ShipmentRow> => r;

/**
 * The section's paging (UX key 71): served newest shipped first, so Newer · Older, and Older sends `next_cursor` (A-4). The
 * page sentence names the newest and oldest shipment shown, positionally, because the section is not ordered by number. The
 * section's only, so it lives here (A-3). No search, so the page sentence never names one.
 */
const ORDER_SHIPMENTS_PAGING: Paging<ShipmentRow> = {
  pager: () => SHIPMENTS_FOR_ORDER.pager,
  noMore: () => SHIPMENTS_FOR_ORDER.noMore,
  pageShown: (rows) => SHIPMENTS_FOR_ORDER.liveRange(rows.length, rows[0]!.fulfilment_number, rows[rows.length - 1]!.fulfilment_number),
};

/**
 * The order page's Shipments section (Shipments F-1b: f1-fe-lead-design.md D-6, D-7, Revision 1 — FINAL R-6; UX key 71;
 * b4-architecture.md Revision 15 R15-1, R15-3; the purchasing `ReceiptsSection` twin). The same shipment rows as the
 * register, for this order only, through the register's shared `shipmentColumns` with `withOrder: false` — Shipment ·
 * Shipped · Shipped by · Lines (a line count, never a quantity; no money) — paged inside the page, newest shipped first as
 * served and as the caption says. **One fixed filter** (R10-4): every request of this list — the first (on the server), a
 * page press, a Retry — carries `sales_order_id` = this order's id; it is never written to the address and never changes.
 * **No Archived view** (R10-3: a shipment is never deleted) and no search. **One region:** the heading goes through the
 * core's `header` and is repeated in `denied`, which replaces the whole list on a 403, so the lost-permission sentence
 * (SALES_FORBIDDEN around the shipments permission's label) stays under it. Rows are `ShipmentRow`s, never with their
 * lines. The page renders the section only while the committed order is live, not a draft and not deleted here, for a
 * ListFulfilments holder whose first page the server read (A-20: absent and not fetched otherwise), so a draft confirmed on
 * the page shows none until the page is next loaded (F1-R3). Its empty sentence follows the page's current status.
 */
export function ShipmentsSection({ orderId, orderNumber, initial, canOpenShipment, cancelled }: ShipmentsSectionProps) {
  const timeZone = useViewerTimeZone();
  const headingId = useId();
  const fixed = { name: 'sales_order_id', value: orderId } as const;
  const load = async (read: Read, _archived: boolean, page: PageRequest, signal: AbortSignal) => asPaged(await loadShipments(read, page, signal, fixed));
  const viewCode = gateCode('ListFulfilments');
  /** One order's shipments are never searched here; whatever reaches the empty state, it is the order's own (none). */
  const empty: EmptyState = () => ({ heading: cancelled ? SHIPMENTS_FOR_ORDER.emptyCancelled : SHIPMENTS_FOR_ORDER.empty });
  const heading = (
    <h2 id={headingId} tabIndex={-1}>
      {SHIPMENTS_FOR_ORDER.heading(orderNumber)}
    </h2>
  );
  return (
    <ArchivableList<ShipmentRow>
      paging={ORDER_SHIPMENTS_PAGING}
      initial={asPaged(initial)}
      load={load}
      search={false}
      columns={() => shipmentColumns({ timeZone, canOpenShipment, canOpenOrder: false, withOrder: false })}
      copy={{ heading: null, archived: '', loadFailed: SHIPMENTS_FOR_ORDER.loadFailed, shown: (n) => SHIPMENTS_LIST.shown(n, '') }}
      headingId={headingId}
      header={() => heading}
      // R10-1 / A-6: the section's caption goes through the one `notice` slot, as the register's does.
      notice={() => <p className={listStyles.muted}>{SHIPMENTS_FOR_ORDER.caption}</p>}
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
