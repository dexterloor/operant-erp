import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { NEW_PURCHASE_ORDER } from '@/copy/purchasing';
import { addressedParty, partyKey } from '@/lib/bff/paths';
import { serverRead } from '@/lib/bff/server/reads';
import { missingCode, viewerMay } from '@/lib/bff/surface';
import { loadReorderSuggestions } from '@/lib/overview/load';
import { suggestionsFrom } from '@/lib/overview/orderable';
import { NEW_ORDER_GATES, REORDER_ORDER_GATES } from '@/lib/purchasing/gates';
import { loadOrderSupplier, loadWarehouseChoices } from '@/lib/purchasing/load';
import { currentViewer, sessionEndedPath } from '../../currentViewer';
import { FilteredView } from '../../FilteredView';
import { NewPurchaseOrderDenied, NewPurchaseOrderUnknownSupplier, PurchaseOrdersDenied } from '../PurchaseOrderStates';
import { NewPurchaseOrderPage } from './NewPurchaseOrderPage';
import { ReorderOrderDenied, ReorderOrderPage, type ReorderStart } from './ReorderOrderPage';

// `/purchase-orders/new` (purchase-orders-plan.md §2.4, Revision 0 §4 PO-3; UX B-2 `NEW_PURCHASE_ORDER`). The gates, from
// the contract, in order: `GetPurchaseOrder` first (the suppliers S-2 / warehouse 4.3 RED M-1 precedent: a creator who
// cannot open the order would land on ST-4b right after the create), then `CreatePurchaseOrder`, then the two reads the
// choices need — `ListSuppliers` and `ListWarehouses` — each refused with ST-4b naming its permission, never an empty
// choice. The one first read is the LIVE warehouses, over the server transport: 401 → the session-ended notice; 403 →
// ST-4b for ListWarehouses; any other failure reaches the page, whose Deliver to field shows its own Retry.
//
// `?reorder_from={supplier id}` starts the order from that supplier's reorder suggestions (Overview's links). It needs
// `REORDER_ORDER_GATES` too, and reads the supplier and the suggestions beside the warehouses; only this supplier's rows are in
// the page it sends; the browser's own check then reads the whole list, which this viewer may see. A value that isn't one record id reads nothing. A 403 on either read is a failed read, not ST-4b: the gate
// passed on the codes this same request read, so there is no missing permission to name, and Retry reads them again. The
// address, with its query, is kept wherever the session can end.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: NEW_PURCHASE_ORDER.heading };

/** What the two reads allow. A supplier who can't be ordered from is said even when the suggestions failed. */
function startFrom(supplier: Awaited<ReturnType<typeof loadOrderSupplier>>, suggestions: Awaited<ReturnType<typeof loadReorderSuggestions>>): ReorderStart {
  if (supplier.kind === 'not-found') return { kind: 'not-found' };
  if (supplier.kind !== 'ok') return { kind: 'failed', unreachable: supplier.kind === 'unreachable' };
  if (supplier.supplier.archived_at !== null) return { kind: 'archived', name: supplier.supplier.name };
  if (suggestions.kind !== 'ok') return { kind: 'failed', unreachable: suggestions.kind === 'unreachable' };
  return { kind: 'ok', supplier: supplier.supplier, rows: suggestionsFrom(suggestions.rows, supplier.supplier.id) };
}

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const { session, viewer } = await currentViewer(sessionEndedPath('/purchase-orders/new', query));
  const may = (operation: string) => viewerMay(operation, viewer.permissionCodes);
  const from = addressedParty(query, 'reorder_from');
  // Every answer is in the one wrapper: going from a supplier's order to an empty one changes only the query.
  const view = (content: ReactNode) => <FilteredView filterKey={partyKey(from)}>{content}</FilteredView>;
  if (!may('GetPurchaseOrder')) return view(<PurchaseOrdersDenied />);
  const missing = NEW_ORDER_GATES.find((operation) => !may(operation));
  if (missing !== undefined) return view(<NewPurchaseOrderDenied operation={missing} />);
  if (from.kind === 'invalid') return view(<NewPurchaseOrderUnknownSupplier />);
  const read = serverRead(session);
  if (from.kind === 'none') {
    const warehouses = await loadWarehouseChoices(read);
    if (warehouses.kind === 'session-ended') redirect(sessionEndedPath('/purchase-orders/new', query));
    if (warehouses.kind === 'forbidden') return view(<NewPurchaseOrderDenied operation="ListWarehouses" />);
    return view(<NewPurchaseOrderPage warehouses={warehouses} />);
  }
  const lacking = REORDER_ORDER_GATES.find((operation) => !may(operation));
  if (lacking !== undefined) return view(<ReorderOrderDenied operation={lacking} code={missingCode(lacking, viewer.permissionCodes)} />);
  const [warehouses, supplier, suggestions] = await Promise.all([loadWarehouseChoices(read), loadOrderSupplier(read, from.id), loadReorderSuggestions(read)]);
  if (warehouses.kind === 'session-ended' || supplier.kind === 'session-ended' || suggestions.kind === 'session-ended') redirect(sessionEndedPath('/purchase-orders/new', query));
  if (warehouses.kind === 'forbidden') return view(<NewPurchaseOrderDenied operation="ListWarehouses" />);
  return view(<ReorderOrderPage start={startFrom(supplier, suggestions)} warehouses={warehouses} canOpenItem={may('GetItem')} canEditLines={may('UpdatePurchaseOrderLine')} />);
}
