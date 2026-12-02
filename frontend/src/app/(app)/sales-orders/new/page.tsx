import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { NEW_SALES_ORDER } from '@/copy/sales';
import { serverRead } from '@/lib/bff/server/reads';
import { viewerMay } from '@/lib/bff/surface';
import { loadSalesWarehouseChoices } from '@/lib/sales/orders';
import { NEW_ORDER_GATES } from '@/lib/sales/results';
import { currentViewer, sessionEndedPath } from '../../currentViewer';
import { NewSalesOrderDenied } from '../SalesOrderStates';
import { NewSalesOrderPage } from './NewSalesOrderPage';

// `/sales-orders/new` (sales-plan.md §1.3 R15/R16; s3-s2c-ux-copy.md Revision 1 — FINAL §2.1). The gates, from the
// contract, in order: `GetSalesOrder` first (a creator who cannot open the order would land on ST-4b right after the 201;
// the purchasing PO-3 precedent; UX §2.1: its ST-4b too says "new sales orders"), then `NEW_ORDER_GATES` — the create, then the three reads the choices need — each refused
// with ST-4b naming its permission, never an empty choice. The one first read is the LIVE warehouses, over the server
// transport: 401 → the session-ended notice; 403 → ST-4b for ListWarehouses; any other failure reaches the page, whose
// Warehouse field shows its own Retry. Key 48's link is decided here (F-1: `CreateCustomerAddress`'s codes, and the
// customer page's own gate, so the link never leads to ST-4b) and crosses as a boolean.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: NEW_SALES_ORDER.heading };

export default async function Page() {
  const { session, viewer } = await currentViewer(sessionEndedPath('/sales-orders/new'));
  const codes = viewer.permissionCodes;
  if (!viewerMay('GetSalesOrder', codes)) return <NewSalesOrderDenied operation="GetSalesOrder" />;
  const missing = NEW_ORDER_GATES.find((operation) => !viewerMay(operation, codes));
  if (missing !== undefined) return <NewSalesOrderDenied operation={missing} />;
  const warehouses = await loadSalesWarehouseChoices(serverRead(session));
  if (warehouses.kind === 'session-ended') redirect(sessionEndedPath('/sales-orders/new'));
  if (warehouses.kind === 'forbidden') return <NewSalesOrderDenied operation="ListWarehouses" />;
  return <NewSalesOrderPage warehouses={warehouses} canAddAddress={viewerMay('CreateCustomerAddress', codes) && viewerMay('GetCustomer', codes)} />;
}
