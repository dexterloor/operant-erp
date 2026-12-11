import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { cache } from 'react';
import { RECORD_RETURN, SHIPMENTS_LIST } from '@/copy/sales';
import { isRecordId } from '@/lib/bff/paths';
import { serverRead } from '@/lib/bff/server/reads';
import { viewerMay } from '@/lib/bff/surface';
import { loadItemUnits } from '@/lib/sales/load';
import { loadReturnBins, RECORD_RETURN_GATES, RETURN_GATES, type ReturnBinsLoad } from '@/lib/sales/returns';
import { loadShipment } from '@/lib/sales/shipments';
import { currentViewer, sessionEndedPath } from '../../../currentViewer';
import { ShipmentsDenied } from '../../ShipmentStates';
import { RecordReturnPage, type ReturnLocations } from './RecordReturnPage';

// `/fulfilments/[id]/return`: record goods that came back from one shipment (Credit family F-3b; f3-fe-lead-design.md D-8 as
// replaced by R-4, R-5, FP-8, AC-8, AC-9, AC-13; b4-architecture.md Revision 17 R17-3 (d), R17-5; UX key 96). The gates, in
// order, before `isRecordId` and before any read: RECORD_RETURN_GATES — the write, then GetFulfilment, then GetItem (ST-4b
// naming the first one the viewer fails). Then GetFulfilment over the server transport, once per request (shared with the
// title): 401 → the session-ended notice back to this page; 403 → ST-4b; 404 or a non-record id → ST-5; any other failure
// throws. Then GetItem once per DISTINCT line item (every quantity shows its unit): 401 → the session-ended notice; any other
// failure throws. Then, only for a viewer who may use BOTH ListWarehouses and ListStorageLocations, the bin walk
// (`loadReturnBins`): a 401 → the session-ended notice; no match → the fallback said with `locationsNoWarehouse`; any other
// failure → the fallback said with `locationsLoadFailed`; without either permission no read is made and the fallback is said
// with `locationsNotPermitted` (UX D-2). No stock read, no money. Only the shipment, the unit map, the
// locations and two booleans cross: `canOpenReturn` (RETURN_GATES: the 201 goes to the return's page) and `canListReturns`
// (the re-read after an earlier press was recorded).
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };
const returnPath = (id: string) => sessionEndedPath(`/fulfilments/${encodeURIComponent(id)}/return`);

const shipmentFor = cache(async (id: string) => {
  const { session } = await currentViewer(returnPath(id));
  return loadShipment(serverRead(session), id);
});

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { id } = await params;
  const { viewer } = await currentViewer(returnPath(id));
  const codes = viewer.permissionCodes;
  if (!isRecordId(id) || !RECORD_RETURN_GATES.every((operation) => viewerMay(operation, codes))) return { title: SHIPMENTS_LIST.heading };
  const s = await shipmentFor(id);
  return { title: s.kind === 'ok' ? RECORD_RETURN.title(s.fulfilment.fulfilment_number) : SHIPMENTS_LIST.heading };
}

export default async function Page({ params }: Params) {
  const { id } = await params;
  const { session, viewer } = await currentViewer(sessionEndedPath(`/fulfilments/${encodeURIComponent(id)}/return`));
  const back = returnPath(id);
  const codes = viewer.permissionCodes;
  const missing = RECORD_RETURN_GATES.find((operation) => !viewerMay(operation, codes));
  if (missing !== undefined) return <ShipmentsDenied operation={missing} />;
  if (!isRecordId(id)) notFound();
  const first = await shipmentFor(id);
  if (first.kind === 'session-ended') redirect(back);
  if (first.kind === 'forbidden') return <ShipmentsDenied operation="GetFulfilment" />;
  if (first.kind === 'not-found') notFound();
  if (first.kind !== 'ok') throw new Error('The shipment could not be read.');
  const lines = first.fulfilment.lines;
  const units = await loadItemUnits(serverRead(session), lines.map((l) => l.inventory_item.id));
  if (units.kind === 'session-ended') redirect(back);
  if (units.kind !== 'ok') throw new Error("The shipment's units could not be read.");
  let bins: ReturnBinsLoad | null = null;
  if (viewerMay('ListWarehouses', codes) && viewerMay('ListStorageLocations', codes)) {
    bins = await loadReturnBins(serverRead(session), lines.map((l) => l.storage_location.id));
    if (bins.kind === 'session-ended') redirect(back);
  }
  const locations: ReturnLocations =
    bins === null ? { kind: 'fallback', why: 'not-permitted' } : bins.kind === 'ok' ? { kind: 'select', bins: bins.bins } : { kind: 'fallback', why: bins.kind === 'no-match' ? 'no-warehouse' : 'load-failed' };
  return <RecordReturnPage fulfilment={first.fulfilment} units={units.units} locations={locations} canOpenReturn={RETURN_GATES.every((operation) => viewerMay(operation, codes))} canListReturns={viewerMay('ListSalesReturns', codes)} />;
}
