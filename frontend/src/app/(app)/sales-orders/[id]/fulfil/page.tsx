import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { cache } from 'react';
import { FULFIL, PICK_QUEUE } from '@/copy/sales';
import { isRecordId } from '@/lib/bff/paths';
import { serverRead } from '@/lib/bff/server/reads';
import { viewerMay } from '@/lib/bff/surface';
import { BUILT_PAGE_HREFS } from '@/lib/routes';
import { BUILT_TARGET_PAGES } from '@/lib/sales/arrival';
import { loadItemUnits, loadPickList } from '@/lib/sales/load';
import { FULFIL_GATES, ORDER_GATES } from '@/lib/sales/results';
import { currentViewer, sessionEndedPath } from '../../../currentViewer';
import { FulfilPage } from './FulfilPage';
import { FulfilDenied } from './FulfilStates';

// `/sales-orders/[id]/fulfil`: the pick list, with Ship for a viewer the server lets ship (S-1b; read-only in S-1a) (sales-plan.md Revision 1c §1c-5 item 5; b4-architecture.md
// Revision 14 R14-1, R14-3, R14-4; SEC S-1a C-1a…C-2d). The gates, in order, before `isRecordId` and before any read:
// FULFIL_GATES — GetPickList, then GetItem (ST-4b naming each one's permission). Then GetPickList over the server
// transport, once per request (shared with the title): 401 → the session-ended notice; 403 → ST-4b; 404 or a non-record id
// → ST-5; any other failure throws to the error page. Then GetItem once per DISTINCT line item, bounded (the unit join):
// 401 → the session-ended notice; any other failure throws to the page error (SEC C-2b: no other operation or credential
// is tried, and no quantity renders without its unit). This render reads nothing else (SEC C-1a), besides the viewer read
// every (app) page makes. Only the pick list, the unit map, the back-link booleans and `canShip` reach the client (SEC
// C-2a). Sales S-1b (SEC C-1c, s1b-sec.md F-2): `canShip` is computed HERE from the served gates — FULFIL_GATES and the
// shipping write's own — and only that boolean crosses; the codes never reach a client component.
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };
const returnPath = (id: string) => sessionEndedPath(`/sales-orders/${encodeURIComponent(id)}/fulfil`);

const pickListFor = cache(async (id: string) => {
  const { session } = await currentViewer(returnPath(id));
  return loadPickList(serverRead(session), id);
});

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { id } = await params;
  const { viewer } = await currentViewer(sessionEndedPath(`/sales-orders/${encodeURIComponent(id)}/fulfil`));
  const codes = viewer.permissionCodes;
  if (!isRecordId(id) || !FULFIL_GATES.every((operation) => viewerMay(operation, codes))) return { title: PICK_QUEUE.heading };
  const p = await pickListFor(id);
  return { title: p.kind === 'ok' ? FULFIL.title(p.list.order_number, p.list.customer.code, p.list.customer.name) : PICK_QUEUE.heading };
}

export default async function Page({ params }: Params) {
  const { id } = await params;
  const { session, viewer } = await currentViewer(sessionEndedPath(`/sales-orders/${encodeURIComponent(id)}/fulfil`));
  const back = returnPath(id);
  const codes = viewer.permissionCodes;
  const missing = FULFIL_GATES.find((operation) => !viewerMay(operation, codes));
  if (missing !== undefined) return <FulfilDenied operation={missing} />;
  if (!isRecordId(id)) notFound();
  const first = await pickListFor(id);
  if (first.kind === 'session-ended') redirect(back);
  if (first.kind === 'forbidden') return <FulfilDenied operation="GetPickList" />;
  if (first.kind === 'not-found') notFound();
  if (first.kind !== 'ok') throw new Error('The pick list could not be read.');
  const units = await loadItemUnits(serverRead(session), first.list.lines.map((l) => l.inventory_item.id));
  if (units.kind === 'session-ended') redirect(back);
  if (units.kind !== 'ok') throw new Error("The pick list's units could not be read.");
  // R14-3: each back-link target is allowed only when its page is built AND the viewer passes its gate set, on the server.
  const canOrder = BUILT_TARGET_PAGES.order && ORDER_GATES.every((operation) => viewerMay(operation, codes));
  const canQueue = BUILT_PAGE_HREFS.includes('/pick-queue') && viewerMay('ListPickQueueEntries', codes);
  const canFulfilments = BUILT_PAGE_HREFS.includes('/fulfilments') && viewerMay('ListFulfilments', codes);
  const canShipment = BUILT_TARGET_PAGES.shipment && viewerMay('GetFulfilment', codes);
  const canShip = FULFIL_GATES.every((operation) => viewerMay(operation, codes)) && viewerMay('CreateFulfilment', codes);
  return <FulfilPage list={first.list} units={units.units} canShip={canShip} canOrder={canOrder} canQueue={canQueue} canFulfilments={canFulfilments} canShipment={canShipment} />;
}
