import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { SALES_ORDERS_LIST } from '@/copy/sales';
import { serverRead } from '@/lib/bff/server/reads';
import { viewerMay } from '@/lib/bff/surface';
import { addressedSalesView, loadSalesOrders } from '@/lib/sales/orders';
import { ORDER_GATES } from '@/lib/sales/results';
import { currentViewer, sessionEndedPath } from '../currentViewer';
import { SalesOrdersDenied } from './SalesOrderStates';
import { SalesOrdersList } from './SalesOrdersList';

// `/sales-orders` (sales S-2; sales-plan.md §2.3; s2-ux-copy.md Revision 1 — FINAL §2; b4-architecture.md Revision 8 R8-1,
// Revision 10 R10-1, Revision 14 R14-2). The gate is the contract's (`ListSalesOrders`), checked here before any read →
// else ST-4b. The first read is the first page of the view and segment the address names (no search, no cursor: cursors
// and `q` are never in the address), run by the pure loader over the server transport. 401 → the session-ended notice;
// 403 → ST-4b; any other failure renders the list's region error (first load) with Retry. A row's order number links to
// the order page only for a viewer passing ORDER_GATES (GetSalesOrder and GetItem), computed here (§1c-1 M-2, N-12), so a
// link never leads to ST-4b. No create action (S-3) and no sort control (D-5).
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: SALES_ORDERS_LIST.heading(false) };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const { session, viewer } = await currentViewer(sessionEndedPath('/sales-orders', query));
  const codes = viewer.permissionCodes;
  if (!viewerMay('ListSalesOrders', codes)) return <SalesOrdersDenied />;
  const { archived, segment } = addressedSalesView(query);
  const first = await loadSalesOrders(serverRead(session), archived, { q: '', cursor: null }, undefined, archived ? undefined : segment);
  if (first.kind === 'session-ended') redirect(sessionEndedPath('/sales-orders', query));
  if (first.kind === 'forbidden') return <SalesOrdersDenied />;
  const rowLinks = ORDER_GATES.every((operation) => viewerMay(operation, codes));
  return <SalesOrdersList initial={first} initialArchived={archived} initialSegment={segment} rowLinks={rowLinks} />;
}
