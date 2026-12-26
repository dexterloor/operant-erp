import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { PURCHASE_ORDERS_LIST } from '@/copy/purchasing';
import { addressedParty, partyKey } from '@/lib/bff/paths';
import { serverRead } from '@/lib/bff/server/reads';
import { viewerMay } from '@/lib/bff/surface';
import { NEW_ORDER_GATES } from '@/lib/purchasing/gates';
import { addressedView, loadPurchaseOrders, loadPurchasingSupplierName, supplierFilter } from '@/lib/purchasing/load';
import { currentViewer, sessionEndedPath } from '../currentViewer';
import { FilteredView } from '../FilteredView';
import { PurchaseOrdersDenied, PurchaseOrdersUnknownFilter } from './PurchaseOrderStates';
import { PurchaseOrdersList } from './PurchaseOrdersList';

// `/purchase-orders` (purchase-orders-ux-copy.md R1-B / R1a-1 row 1; purchase-orders-plan.md §2.1, §4 PO-1; Revision 8
// R8-1, R8-2; Revision 10 R10-1). The gate is the contract's; the first read is the first page of the view and segment
// the address names (no search, no cursor: cursors and `q` are never in the address, R8-1 item 6), run by the pure
// loader over the server transport. 401 → the session-ended notice; 403 → ST-4b; any other failure renders the list's
// region error (first load) with Retry. From PO-3 the list offers New purchase order / Create purchase order to a viewer
// who would reach `/purchase-orders/new` (GetPurchaseOrder and `NEW_ORDER_GATES`), so a link never leads to ST-4b.
// `?supplier_id=` opens the register for one supplier: every read carries the filter, the heading names the supplier (read beside the
// list, only for a viewer who may open suppliers; without the name it still says "one supplier"), and a value that isn't one record id
// reads nothing.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: PURCHASE_ORDERS_LIST.heading(false) };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const { session, viewer } = await currentViewer(sessionEndedPath('/purchase-orders', query));
  if (!viewerMay('ListPurchaseOrders', viewer.permissionCodes)) return <PurchaseOrdersDenied />;
  const party = addressedParty(query, 'supplier_id');
  if (party.kind === 'invalid') {
    return (
      <FilteredView filterKey={partyKey(party)}>
        <PurchaseOrdersUnknownFilter />
      </FilteredView>
    );
  }
  const { archived, segment } = addressedView(query);
  const read = serverRead(session);
  const [first, name] = await Promise.all([
    loadPurchaseOrders(read, archived, { q: '', cursor: null }, undefined, archived ? undefined : segment, party.kind === 'party' ? supplierFilter(party.id) : undefined),
    party.kind === 'party' && viewerMay('GetSupplier', viewer.permissionCodes) ? loadPurchasingSupplierName(read, party.id) : null,
  ]);
  if (first.kind === 'session-ended' || name?.kind === 'session-ended') redirect(sessionEndedPath('/purchase-orders', query));
  if (first.kind === 'forbidden') return <PurchaseOrdersDenied />;
  const canCreate = viewerMay('GetPurchaseOrder', viewer.permissionCodes) && NEW_ORDER_GATES.every((operation) => viewerMay(operation, viewer.permissionCodes));
  return (
    <FilteredView filterKey={partyKey(party)}>
      <PurchaseOrdersList initial={first} initialArchived={archived} initialSegment={segment} canCreate={canCreate} party={party.kind === 'party' ? { id: party.id, supplier: name?.kind === 'ok' ? name.supplier : null } : undefined} />
    </FilteredView>
  );
}
