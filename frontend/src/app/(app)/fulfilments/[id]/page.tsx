import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { cache } from 'react';
import { SHIPMENT_PAGE, SHIPMENTS_LIST } from '@/copy/sales';
import { isRecordId } from '@/lib/bff/paths';
import { serverRead } from '@/lib/bff/server/reads';
import { viewerMay } from '@/lib/bff/surface';
import { INVOICE_GATES, loadShipmentInvoices, type ShipmentInvoicesLoad } from '@/lib/sales/invoices';
import { loadShipmentReturns, RECORD_RETURN_GATES, RETURN_GATES, type ShipmentReturnsLoad } from '@/lib/sales/returns';
import { loadItemUnits } from '@/lib/sales/load';
import { FULFIL_GATES, ORDER_GATES, SHIPMENT_GATES } from '@/lib/sales/results';
import { loadShipment } from '@/lib/sales/shipments';
import { currentViewer, sessionEndedPath } from '../../currentViewer';
import { ShipmentsDenied } from '../ShipmentStates';
import { ShipmentPage } from './ShipmentPage';

// `/fulfilments/[id]`: one shipment, read-only (Shipments F-1a, f1-fe-lead-design.md D-3, D-4, D-5′; UX key 70). The
// gates, in order, before `isRecordId` and before any read: SHIPMENT_GATES — GetFulfilment, then GetItem (ST-4b naming
// each one's permission; every quantity shows its unit, and the item read is the unit's only source). Then GetFulfilment
// over the server transport, once per request (shared with the title): 401 → the session-ended notice; 403 → ST-4b; 404
// or a non-record id → ST-5; any other failure throws to the error page. Then GetItem once per DISTINCT line item (the
// unit join): 401 → the session-ended notice; any other failure throws (no quantity renders without its unit). Only the
// shipment, the unit map and two booleans reach the client: `canOpenOrder` (ORDER_GATES) and `showPickListLink`, the Pick
// list link for a viewer who cannot open the order but can open its pick list (D-5′, R15-5).
// Credit family F-3a (f3-fe-lead-design.md D-9, §5.2): for a viewer who may use ListSalesReturns, the Returns section's first
// page — ListSalesReturns with this shipment's id as its one fixed filter, cut to money-free rows in `loadShipmentReturns` —
// and `canOpenReturn` (RETURN_GATES). Not read, and not shown, for anyone else. Credit family F-3b (D-8, D-9): one more boolean,
// `canRecordReturn` (RECORD_RETURN_GATES), the Record return link to `/fulfilments/[id]/return`, whether or not the section shows.
// Invoices F-2b (f2-fe-lead-design.md D-6, D-7 as revised, §5.2; UX keys 81, 82): for a viewer who may use ListInvoices,
// the Invoices section's first page — ListInvoices with this shipment's id as its one fixed filter (`fulfilment_id`,
// R10-4) — read IN PARALLEL with the unit join (L-9) and cut to money-free rows before it crosses (R16-4); absent and not
// fetched otherwise. A 401 → the session-ended notice; any other failure crosses as the section's own state (a 403 is its
// `denied`, anything else its region error with Retry), never a page throw. Two more booleans cross: `canIssue`
// (IssueInvoice: the button, enabled whatever the section lists, ST-4f), `canOpenInvoice` (INVOICE_GATES: the invoice
// number is a link, and Issue's 201 goes to the invoice page) — nothing else of the viewer.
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
  const canListInvoices = viewerMay('ListInvoices', codes);
  const canListReturns = viewerMay('ListSalesReturns', codes);
  const [units, invoices, returns] = await Promise.all([
    loadItemUnits(serverRead(session), first.fulfilment.lines.map((l) => l.inventory_item.id)),
    canListInvoices ? loadShipmentInvoices(serverRead(session), id, { q: '', cursor: null }) : Promise.resolve<ShipmentInvoicesLoad | null>(null),
    canListReturns ? loadShipmentReturns(serverRead(session), id, { q: '', cursor: null }) : Promise.resolve<ShipmentReturnsLoad | null>(null),
  ]);
  if (units.kind === 'session-ended') redirect(back);
  if (invoices?.kind === 'session-ended') redirect(back);
  if (returns?.kind === 'session-ended') redirect(back);
  if (units.kind !== 'ok') throw new Error("The shipment's units could not be read.");
  const canOpenOrder = ORDER_GATES.every((operation) => viewerMay(operation, codes));
  const showPickListLink = !canOpenOrder && FULFIL_GATES.every((operation) => viewerMay(operation, codes));
  const canIssue = viewerMay('IssueInvoice', codes);
  const canOpenInvoice = INVOICE_GATES.every((operation) => viewerMay(operation, codes));
  return <ShipmentPage fulfilment={first.fulfilment} units={units.units} canOpenOrder={canOpenOrder} showPickListLink={showPickListLink} invoices={invoices} canIssue={canIssue} canOpenInvoice={canOpenInvoice} returns={returns} canOpenReturn={RETURN_GATES.every((operation) => viewerMay(operation, codes))} canRecordReturn={RECORD_RETURN_GATES.every((operation) => viewerMay(operation, codes))} />;
}
