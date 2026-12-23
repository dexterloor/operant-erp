import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { SALES_ORDERS_LIST } from '@/copy/sales';
import { addressedParty, partyKey } from '@/lib/bff/paths';
import { serverRead } from '@/lib/bff/server/reads';
import { viewerMay } from '@/lib/bff/surface';
import { addressedSalesView, customerFilter, loadSalesCustomerName, loadSalesOrders } from '@/lib/sales/orders';
import { CREATE_ORDER_GATES, ORDER_GATES } from '@/lib/sales/results';
import { currentViewer, sessionEndedPath } from '../currentViewer';
import { FilteredView } from '../FilteredView';
import { SalesOrdersDenied, SalesOrdersUnknownFilter } from './SalesOrderStates';
import { SalesOrdersList } from './SalesOrdersList';

// `/sales-orders` (sales S-2; sales-plan.md §2.3; s2-ux-copy.md Revision 1 — FINAL §2; b4-architecture.md Revision 8 R8-1,
// Revision 10 R10-1, Revision 14 R14-2). The gate is the contract's (`ListSalesOrders`), checked here before any read →
// else ST-4b. The first read is the first page of the view and segment the address names (no search, no cursor: cursors
// and `q` are never in the address), run by the pure loader over the server transport. 401 → the session-ended notice;
// 403 → ST-4b; any other failure renders the list's region error (first load) with Retry. A row's order number links to
// the order page only for a viewer passing ORDER_GATES (GetSalesOrder and GetItem), computed here (§1c-1 M-2, N-12), so a
// link never leads to ST-4b. No sort control (D-5). Sales S-3: the create action (header link, `noneYet` / `emptyDraft`
// action) shows only for a viewer passing CREATE_ORDER_GATES — the create page's own gate set, GetSalesOrder first — computed
// here and passed as `canCreate` (§1c-1 M-2: a link never leads to ST-4b). `?customer_id=` opens the register for one customer:
// the first read and every later one carry the filter, the heading names the customer (read beside the list, only for a viewer who
// may open customers; without the name it still says "one customer"), and a value that isn't one record id reads nothing.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: SALES_ORDERS_LIST.heading(false) };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const { session, viewer } = await currentViewer(sessionEndedPath('/sales-orders', query));
  const codes = viewer.permissionCodes;
  if (!viewerMay('ListSalesOrders', codes)) return <SalesOrdersDenied />;
  const party = addressedParty(query, 'customer_id');
  if (party.kind === 'invalid') {
    return (
      <FilteredView filterKey={partyKey(party)}>
        <SalesOrdersUnknownFilter />
      </FilteredView>
    );
  }
  const { archived, segment } = addressedSalesView(query);
  const read = serverRead(session);
  const [first, name] = await Promise.all([
    loadSalesOrders(read, archived, { q: '', cursor: null }, undefined, archived ? undefined : segment, party.kind === 'party' ? customerFilter(party.id) : undefined),
    party.kind === 'party' && viewerMay('GetCustomer', codes) ? loadSalesCustomerName(read, party.id) : null,
  ]);
  if (first.kind === 'session-ended' || name?.kind === 'session-ended') redirect(sessionEndedPath('/sales-orders', query));
  if (first.kind === 'forbidden') return <SalesOrdersDenied />;
  const rowLinks = ORDER_GATES.every((operation) => viewerMay(operation, codes));
  const canCreate = CREATE_ORDER_GATES.every((operation) => viewerMay(operation, codes));
  return (
    <FilteredView filterKey={partyKey(party)}>
      <SalesOrdersList initial={first} initialArchived={archived} initialSegment={segment} rowLinks={rowLinks} canCreate={canCreate} party={party.kind === 'party' ? { id: party.id, customer: name?.kind === 'ok' ? name.customer : null } : undefined} />
    </FilteredView>
  );
}
