import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { cache } from 'react';
import { SHIPMENT_PAGE, SHIPMENTS_LIST } from '@/copy/sales';
import { isRecordId } from '@/lib/bff/paths';
import { serverRead } from '@/lib/bff/server/reads';
import { viewerMay } from '@/lib/bff/surface';
import { loadItemUnits } from '@/lib/sales/load';
import { FULFIL_GATES, ORDER_GATES, SHIPMENT_GATES } from '@/lib/sales/results';
import { loadShipment } from '@/lib/sales/shipments';
import { currentViewer, sessionEndedPath } from '../../currentViewer';
import { ShipmentsDenied } from '../ShipmentStates';
import { ShipmentPage } from './ShipmentPage';

// `/fulfilments/[id]`: one shipment, read-only (Shipments F-1a, f1-fe-lead-design.md D-3, D-4, D-5′; UX keys 69–70). The
// gates, in order, before `isRecordId` and before any read: SHIPMENT_GATES — GetFulfilment, then GetItem (ST-4b naming
// each one's permission; every quantity shows its unit, and the item read is the unit's only source). Then GetFulfilment
// over the server transport, once per request (shared with the title): 401 → the session-ended notice; 403 → ST-4b; 404
// or a non-record id → ST-5; any other failure throws to the error page. Then GetItem once per DISTINCT line item (the
// unit join): 401 → the session-ended notice; any other failure throws (no quantity renders without its unit). Only the
// shipment, the unit map and two booleans reach the client: `canOpenOrder` (ORDER_GATES) and `showPickListLink`, the Pick
// list link for a viewer who cannot open the order but can open its pick list (D-5′, R15-5).
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };
const returnPath = (id: string) => sessionEndedPath(`/fulfilments/${encodeURIComponent(id)}`);

const shipmentFor = cache(async (id: string) => {
  const { session } = await currentViewer(returnPath(id));
  return loadShipment(serverRead(session), id);
});

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { id } = await params;
  const { viewer } = await currentViewer(returnPath(id));
  const codes = viewer.permissionCodes;
  if (!isRecordId(id) || !SHIPMENT_GATES.every((operation) => viewerMay(operation, codes))) return { title: SHIPMENTS_LIST.heading };
  const s = await shipmentFor(id);
  return { title: s.kind === 'ok' ? SHIPMENT_PAGE.title(s.fulfilment.fulfilment_number) : SHIPMENTS_LIST.heading };
}

export default async function Page({ params }: Params) {
  const { id } = await params;
  const { session, viewer } = await currentViewer(sessionEndedPath(`/fulfilments/${encodeURIComponent(id)}`));
  const back = returnPath(id);
  const codes = viewer.permissionCodes;
  const missing = SHIPMENT_GATES.find((operation) => !viewerMay(operation, codes));
  if (missing !== undefined) return <ShipmentsDenied operation={missing} />;
  if (!isRecordId(id)) notFound();
  const first = await shipmentFor(id);
  if (first.kind === 'session-ended') redirect(back);
  if (first.kind === 'forbidden') return <ShipmentsDenied operation="GetFulfilment" />;
  if (first.kind === 'not-found') notFound();
  if (first.kind !== 'ok') throw new Error('The shipment could not be read.');
  const units = await loadItemUnits(serverRead(session), first.fulfilment.lines.map((l) => l.inventory_item.id));
  if (units.kind === 'session-ended') redirect(back);
  if (units.kind !== 'ok') throw new Error("The shipment's units could not be read.");
  const canOpenOrder = ORDER_GATES.every((operation) => viewerMay(operation, codes));
  const showPickListLink = !canOpenOrder && FULFIL_GATES.every((operation) => viewerMay(operation, codes));
  return <ShipmentPage fulfilment={first.fulfilment} units={units.units} canOpenOrder={canOpenOrder} showPickListLink={showPickListLink} />;
}
