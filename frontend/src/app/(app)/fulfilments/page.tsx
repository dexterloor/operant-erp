import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { SHIPMENTS_LIST } from '@/copy/sales';
import { serverRead } from '@/lib/bff/server/reads';
import { viewerMay } from '@/lib/bff/surface';
import { BUILT_PAGE_HREFS } from '@/lib/routes';
import { ORDER_GATES, SHIPMENT_GATES } from '@/lib/sales/results';
import { loadShipments } from '@/lib/sales/shipments';
import { currentViewer, sessionEndedPath } from '../currentViewer';
import { ShipmentsDenied } from './ShipmentStates';
import { ShipmentsList } from './ShipmentsList';

// `/fulfilments`: the shipments register (Shipments F-1a, f1-fe-lead-design.md D-2; UX key 68; b4-architecture.md Revision 14
// R14-1, as extended by R15-2, R15-3). The gate is the contract's (`ListFulfilments`), checked here before any read; the
// first read is page 1 — no search, no cursor, no view (a shipment has no Archived view, R10-3) and no fixed filter (R10-4:
// only the order page's section carries one) — run by the pure loader over the server transport, its rows mapped to
// `ShipmentRow` before they cross. Nothing here is in the address. 401 → the session-ended notice; 403 → ST-4b; any other
// failure renders the list's region error with Retry. The links are computed here: the shipment number for a viewer
// passing SHIPMENT_GATES, the order number for one passing ORDER_GATES (a warehouse operator sees it as text), the
// customer and the warehouse for one who may open that page (GetCustomer, GetWarehouse), and the
// empty workspace's way on (Orders to pick, else Sales orders) by each page's own gate.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: SHIPMENTS_LIST.heading };

export default async function Page() {
  const { session, viewer } = await currentViewer(sessionEndedPath('/fulfilments'));
  const codes = viewer.permissionCodes;
  if (!viewerMay('ListFulfilments', codes)) return <ShipmentsDenied />;
  const first = await loadShipments(serverRead(session), { q: '', cursor: null });
  if (first.kind === 'session-ended') redirect(sessionEndedPath('/fulfilments'));
  if (first.kind === 'forbidden') return <ShipmentsDenied />;
  return (
    <ShipmentsList
      initial={first}
      canOpenShipment={SHIPMENT_GATES.every((operation) => viewerMay(operation, codes))}
      canOpenOrder={ORDER_GATES.every((operation) => viewerMay(operation, codes))}
      canOpenCustomer={viewerMay('GetCustomer', codes)}
      canOpenWarehouse={viewerMay('GetWarehouse', codes)}
      canPickQueue={BUILT_PAGE_HREFS.includes('/pick-queue') && viewerMay('ListPickQueueEntries', codes)}
      canListOrders={BUILT_PAGE_HREFS.includes('/sales-orders') && viewerMay('ListSalesOrders', codes)}
    />
  );
}
