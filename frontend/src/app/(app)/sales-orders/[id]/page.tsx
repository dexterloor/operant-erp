import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { cache } from 'react';
import { SALES_ORDER_PAGE, SALES_ORDERS_LIST } from '@/copy/sales';
import { isRecordId } from '@/lib/bff/paths';
import { serverRead } from '@/lib/bff/server/reads';
import { viewerMay } from '@/lib/bff/surface';
import { loadItemUnits } from '@/lib/sales/load';
import { loadSalesOrder, loadSalesOrderLines } from '@/lib/sales/orders';
import { FULFIL_GATES, isShippable, ORDER_GATES } from '@/lib/sales/results';
import { currentViewer, sessionEndedPath } from '../../currentViewer';
import { SalesOrderDenied } from '../SalesOrderStates';
import { SalesOrderPage, type OrderLinesLoad } from './SalesOrderPage';

// `/sales-orders/[id]`, read-only in S-2 (sales-plan.md §2.4, §1c-1 M-2; s2-ux-copy.md Revision 1 — FINAL §3; b4-architecture.md
// Revision 14 R14-1, R14-5). The gates, in order, before `isRecordId` and before any read: ORDER_GATES — GetSalesOrder,
// then GetItem (ST-4b naming each one's permission: every quantity shows its unit, N-12). Then GetSalesOrder over the
// server transport, once per request (shared with the title): 401 → the session-ended notice; 403 → ST-4b; 404 or a
// non-record id → ST-5 (`not-found.tsx`); any other failure throws to the error page. Then, unless the order is a deleted
// draft (its lines were deleted with it; the page shows the banner and the facts only), its live lines for a viewer who
// may read them (ListSalesOrderLines): 401 → the session-ended notice; any other failure is the section's own state, with
// a Retry in the browser. Then GetItem once per DISTINCT line item, bounded (R14-1's unit join, `loadItemUnits`): 401 →
// the session-ended notice; any other failure throws to the page error (no quantity renders without its unit). This
// render reads nothing else, besides the viewer read every (app) page makes. The header link to the order's fulfil page
// (keys 42 / 42b) is computed HERE and only its kind crosses: shown only while the order is live and confirmed or partly
// shipped, for a viewer passing FULFIL_GATES; it reads Ship when the viewer may also record a shipment (CreateFulfilment),
// else Pick list (§1c-1 M-2, M-6). The customer and warehouse links follow GetCustomer and GetWarehouse.
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };
const returnPath = (id: string) => sessionEndedPath(`/sales-orders/${encodeURIComponent(id)}`);

const orderFor = cache(async (id: string) => {
  const { session } = await currentViewer(returnPath(id));
  return loadSalesOrder(serverRead(session), id);
});

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { id } = await params;
  const { viewer } = await currentViewer(sessionEndedPath(`/sales-orders/${encodeURIComponent(id)}`));
  const codes = viewer.permissionCodes;
  if (!isRecordId(id) || !ORDER_GATES.every((operation) => viewerMay(operation, codes))) return { title: SALES_ORDERS_LIST.heading(false) };
  const o = await orderFor(id);
  return { title: o.kind === 'ok' ? SALES_ORDER_PAGE.title(o.order.order_number, o.order.customer.code, o.order.customer.name) : SALES_ORDERS_LIST.heading(false) };
}

export default async function Page({ params }: Params) {
  const { id } = await params;
  const { session, viewer } = await currentViewer(sessionEndedPath(`/sales-orders/${encodeURIComponent(id)}`));
  const back = returnPath(id);
  const codes = viewer.permissionCodes;
  const missing = ORDER_GATES.find((operation) => !viewerMay(operation, codes));
  if (missing !== undefined) return <SalesOrderDenied operation={missing} />;
  if (!isRecordId(id)) notFound();
  const first = await orderFor(id);
  if (first.kind === 'session-ended') redirect(back);
  if (first.kind === 'forbidden') return <SalesOrderDenied operation="GetSalesOrder" />;
  if (first.kind === 'not-found') notFound();
  if (first.kind !== 'ok') throw new Error('The sales order could not be read.');
  const order = first.order;
  let lines: OrderLinesLoad | null = null;
  if (order.archived_at === null && viewerMay('ListSalesOrderLines', codes)) {
    const l = await loadSalesOrderLines(serverRead(session), id);
    if (l.kind === 'session-ended') redirect(back);
    if (l.kind !== 'ok') lines = l;
    else {
      const units = await loadItemUnits(serverRead(session), l.lines.map((line) => line.inventory_item.id));
      if (units.kind === 'session-ended') redirect(back);
      if (units.kind !== 'ok') throw new Error("The sales order's units could not be read.");
      lines = { kind: 'ok', lines: l.lines, units: units.units };
    }
  }
  const mayPick = order.archived_at === null && isShippable(order.status) && FULFIL_GATES.every((operation) => viewerMay(operation, codes));
  const fulfilLink = !mayPick ? null : viewerMay('CreateFulfilment', codes) ? 'ship' : 'pick-list';
  return <SalesOrderPage order={order} lines={lines} fulfilLink={fulfilLink} viewerId={viewer.id} canOpenCustomer={viewerMay('GetCustomer', codes)} canOpenWarehouse={viewerMay('GetWarehouse', codes)} />;
}
