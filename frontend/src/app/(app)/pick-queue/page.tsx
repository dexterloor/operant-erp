import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { PICK_QUEUE } from '@/copy/sales';
import { serverRead } from '@/lib/bff/server/reads';
import { viewerMay } from '@/lib/bff/surface';
import { BUILT_PAGE_HREFS } from '@/lib/routes';
import { addressedWarehouse, loadPickQueue, loadWarehouseLinks } from '@/lib/sales/load';
import { FULFIL_GATES } from '@/lib/sales/results';
import { currentViewer, sessionEndedPath } from '../currentViewer';
import { PickQueueList, PickQueueUnknownWarehouse } from './PickQueueList';
import { PickQueueDenied } from './PickQueueStates';

// `/pick-queue`: Orders to pick (sales-plan.md Revision 1c §1c-5 item 4; b4-architecture.md Revision 14 R14-1, R14-2,
// R14-3; SEC S-1a C-3a…C-3c). The gate is checked HERE, in this page file, before any read: `ListPickQueueEntries`
// (`fulfilment.create` alone, the fifth PC-9 exception) → else ST-4b. The address may name one warehouse
// (`?warehouse_id=`, R10-4 in R11-2's shape): malformed, empty or repeated → no read is sent and the unknown-warehouse
// state shows. The server reads the first page (no search, no cursor), plus the warehouse links only for a viewer who
// may (`ListWarehouses`), and nothing else: the ST-2c empty state comes from the served `tenant_has_rows`. A row links to
// the fulfil page only for a viewer passing `FULFIL_GATES`, computed here. Shipments F-1a: the unfiltered empty state offers
// View shipments only when `/fulfilments` is built and the viewer may use `ListFulfilments` (a boolean; no read). 401 → the session-ended notice; 403 → ST-4b.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: PICK_QUEUE.heading };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const { session, viewer } = await currentViewer(sessionEndedPath('/pick-queue', query));
  const back = sessionEndedPath('/pick-queue', query);
  const codes = viewer.permissionCodes;
  if (!viewerMay('ListPickQueueEntries', codes)) return <PickQueueDenied />;
  const addressed = addressedWarehouse(query);
  if (addressed.kind === 'invalid') return <PickQueueUnknownWarehouse />;
  const warehouseId = addressed.kind === 'one' ? addressed.id : undefined;
  const first = await loadPickQueue(serverRead(session), { q: '', cursor: null }, undefined, warehouseId);
  if (first.kind === 'session-ended') redirect(back);
  if (first.kind === 'forbidden') return <PickQueueDenied />;
  let links: { id: string; name: string }[] | null = null;
  if (viewerMay('ListWarehouses', codes)) {
    const w = await loadWarehouseLinks(serverRead(session));
    if (w.kind === 'session-ended') redirect(back);
    // The links are a convenience: a failed read leaves the list without them, never without its rows.
    if (w.kind === 'ok') links = w.warehouses;
  }
  const rowLinks = FULFIL_GATES.every((operation) => viewerMay(operation, codes));
  const canViewShipments = BUILT_PAGE_HREFS.includes('/fulfilments') && viewerMay('ListFulfilments', codes);
  return <PickQueueList key={warehouseId ?? 'all'} initial={first} warehouseId={warehouseId ?? null} links={links} rowLinks={rowLinks} canViewShipments={canViewShipments} />;
}
