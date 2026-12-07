import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { cache } from 'react';
import { SALES_ORDER_PAGE, SALES_ORDERS_LIST } from '@/copy/sales';
import { isRecordId } from '@/lib/bff/paths';
import { serverRead } from '@/lib/bff/server/reads';
import { viewerMay } from '@/lib/bff/surface';
import { loadItemUnits } from '@/lib/sales/load';
import { loadDeletedSalesOrderLines, loadSalesOrder, loadSalesOrderLines, loadSalesShippingAddresses, loadSalesWarehouseChoices, type OrderLinesLoad } from '@/lib/sales/orders';
import { CANCEL_GATES, CONFIRM_GATES, FULFIL_GATES, LINE_ADD_GATES, LINE_DELETE_GATES, LINE_EDIT_GATES, LINE_RESTORE_GATES, DELETE_GATES, ORDER_EDIT_GATES, ORDER_GATES, RESTORE_GATES, SHIPMENT_GATES } from '@/lib/sales/results';
import { loadShipments, type ShipmentsLoad } from '@/lib/sales/shipments';
import { currentViewer, sessionEndedPath } from '../../currentViewer';
import { SalesOrderDenied } from '../SalesOrderStates';
import { SalesOrderPage, type SalesOrderEdit } from './SalesOrderPage';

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
// (keys 42 / 42b): HERE the server decides from permissions only, and only its kind crosses (`fulfilAccess`): none for a
// viewer failing FULFIL_GATES, else Ship when the viewer may also record a shipment (CreateFulfilment), else Pick list
// (§1c-1 M-2, M-6). The page adds the condition that the committed order is live and confirmed or partly shipped (S-5b D-4:
// a cancel must hide the link without a server render). The customer and warehouse links follow GetCustomer and GetWarehouse.
// Sales S-5b (s5-fe-lead-design.md Revision 1 — FINAL F-1): `canCancel` is CANCEL_GATES.every(viewerMay) alone; the page
// offers Cancel order only while the committed order is live and confirmed or partly shipped.
// Sales S-5a (the same F-1): `canConfirm` is CONFIRM_GATES.every(viewerMay) alone; the page offers Confirm order only while the
// committed order is a live draft.
// Sales S-4a (s4a-fe-lead-confirms.md Revision 1 — FINAL D-1, D-10; s4a-ux-copy.md F-A), as changed by S-6a (s6-fe-lead-design.md
// Revision 1 — FINAL R1-3, D-2): `canEdit` is ORDER_EDIT_GATES.every(viewerMay) alone (UpdateSalesOrder, then the three reads
// the fields need), so a deleted draft restored on its page can show the editor. The editor's two reads run here only when
// the first reading is a live draft and `canEdit` holds, AFTER the lines and units, over the server transport, in this
// order: the live warehouses, then the order's customer's shipping addresses. A 401 on either → the session-ended notice;
// any other failure, 403 included, crosses as that field's own load (F-C). Otherwise `edit` is null and the browser reads
// both after a restore. Key 48's tail (`canAddAddress`, permission-only, its own prop) needs CreateCustomerAddress and
// GetCustomer. A viewer failing the set gets the read-only page with no editor read and no ST-4b.
// Sales S-6a (R1-3): `canRestore` is RESTORE_GATES.every(viewerMay) alone; the page offers Restore order only in a deleted
// draft's banner. Sales S-6b (R1-3): `canDelete` is DELETE_GATES.every(viewerMay) alone; the page offers Delete order only on a
// live draft it has not deleted itself.
// Shipments F-1b (f1-fe-lead-design.md D-7, §5.2; UX key 71): the Shipments section's first page, read LAST and only when the
// first reading is live and not a draft and the viewer may use ListFulfilments (A-20: absent, not fetched, otherwise): page 1
// of ListFulfilments with this order's id as its one fixed filter (`sales_order_id`, R10-4), over the server transport. A 401
// → the session-ended notice; any other failure crosses as the section's own load, never a page throw: a 403 shows the
// lost-permission sentence under the section heading, anything else its region error with Retry. `canOpenShipment` is SHIPMENT_GATES.every(viewerMay), so a shipment number links only where its page would open.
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
  const fulfilAccess = !FULFIL_GATES.every((operation) => viewerMay(operation, codes)) ? null : viewerMay('CreateFulfilment', codes) ? 'ship' : 'pick-list';
  const canCancel = CANCEL_GATES.every((operation) => viewerMay(operation, codes));
  const canConfirm = CONFIRM_GATES.every((operation) => viewerMay(operation, codes));
  const canEdit = ORDER_EDIT_GATES.every((operation) => viewerMay(operation, codes));
  const canRestore = RESTORE_GATES.every((operation) => viewerMay(operation, codes));
  const canDelete = DELETE_GATES.every((operation) => viewerMay(operation, codes));
  // S-4b1 (F-2 item 1): each line flag is its gate set alone, never the lines read; the browser adds a live draft and ok lines.
  const canAddLine = LINE_ADD_GATES.every((operation) => viewerMay(operation, codes));
  const canEditLine = LINE_EDIT_GATES.every((operation) => viewerMay(operation, codes));
  // S-4b2 (F-3 items 1, 3): the same rule for Delete and Restore; Deleted lines is read only for a Restore holder on a live
  // draft whose live lines were read ok, after their units (as `known`); any failure is that section's own (never a throw).
  const canDeleteLine = LINE_DELETE_GATES.every((operation) => viewerMay(operation, codes));
  const canRestoreLine = LINE_RESTORE_GATES.every((operation) => viewerMay(operation, codes));
  let deletedLines: OrderLinesLoad | null = null;
  if (canRestoreLine && order.archived_at === null && order.status === 'draft' && lines !== null && lines.kind === 'ok') {
    deletedLines = await loadDeletedSalesOrderLines(serverRead(session), id, undefined, lines.units);
    if (deletedLines.kind === 'session-ended') redirect(back);
  }
  let edit: SalesOrderEdit | null = null;
  if (canEdit && order.archived_at === null && order.status === 'draft') {
    const warehouses = await loadSalesWarehouseChoices(serverRead(session));
    if (warehouses.kind === 'session-ended') redirect(back);
    const addresses = await loadSalesShippingAddresses(serverRead(session), order.customer.id);
    if (addresses.kind === 'session-ended') redirect(back);
    edit = { warehouses, addresses };
  }
  let shipments: ShipmentsLoad | null = null;
  if (order.archived_at === null && order.status !== 'draft' && viewerMay('ListFulfilments', codes)) {
    shipments = await loadShipments(serverRead(session), { q: '', cursor: null }, undefined, { name: 'sales_order_id', value: id });
    if (shipments.kind === 'session-ended') redirect(back);
  }
  return (
    <SalesOrderPage
      order={order}
      lines={lines}
      fulfilAccess={fulfilAccess}
      viewerId={viewer.id}
      canOpenCustomer={viewerMay('GetCustomer', codes)}
      canOpenWarehouse={viewerMay('GetWarehouse', codes)}
      canReadLines={viewerMay('ListSalesOrderLines', codes)}
      canEdit={canEdit}
      canAddLine={canAddLine}
      canEditLine={canEditLine}
      edit={edit}
      canAddAddress={viewerMay('CreateCustomerAddress', codes) && viewerMay('GetCustomer', codes)}
      canDeleteLine={canDeleteLine}
      canRestoreLine={canRestoreLine}
      deletedLines={deletedLines}
      canCancel={canCancel}
      canConfirm={canConfirm}
      canRestore={canRestore}
      canDelete={canDelete}
      shipments={shipments}
      canOpenShipment={SHIPMENT_GATES.every((operation) => viewerMay(operation, codes))}
    />
  );
}
