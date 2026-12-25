import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { SALES_RETURNS_LIST } from '@/copy/sales';
import { serverRead } from '@/lib/bff/server/reads';
import { viewerMay } from '@/lib/bff/surface';
import { BUILT_PAGE_HREFS } from '@/lib/routes';
import { SHIPMENT_GATES } from '@/lib/sales/results';
import { addressedReturnView, loadReturns, RETURN_GATES, RETURNS_LIST_GATE } from '@/lib/sales/returns';
import { currentViewer, sessionEndedPath } from '../currentViewer';
import { ReturnsDenied } from './ReturnStates';
import { SalesReturnsList } from './SalesReturnsList';

// `/sales-returns`: the returns register (Credit family F-3a, f3-fe-lead-design.md D-4; UX key 92). The gate is the
// contract's (`ListSalesReturns`, `sales_return.view`), checked here before any read; the first read is page 1 of the
// addressed view (`?status=`, else All), run by the pure loader over the server transport. The *Invoice already paid*,
// *Decision needed* and *Recorded as already credited* views are offered only when `ListInvoices` passes (the `invoice.view` proxy); an address naming one for
// anyone else reads All, never a 422. 401 → the session-ended notice; 403 → ST-4b; any other failure renders the list's region error with Retry. The links
// are computed here; no role name reaches the client. Money-free (R17-3).
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: SALES_RETURNS_LIST.heading };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const { session, viewer } = await currentViewer(sessionEndedPath('/sales-returns', query));
  const codes = viewer.permissionCodes;
  if (!viewerMay(RETURNS_LIST_GATE, codes)) return <ReturnsDenied />;
  const canSeePaymentBlock = viewerMay('ListInvoices', codes);
  const view = addressedReturnView(query, canSeePaymentBlock);
  const first = await loadReturns(serverRead(session), { q: '', cursor: null }, undefined, view);
  if (first.kind === 'session-ended') redirect(sessionEndedPath('/sales-returns', query));
  if (first.kind === 'forbidden') return <ReturnsDenied />;
  return (
    <SalesReturnsList
      initial={first}
      initialView={view}
      canSeePaymentBlock={canSeePaymentBlock}
      canOpenReturn={RETURN_GATES.every((operation) => viewerMay(operation, codes))}
      canOpenCustomer={viewerMay('GetCustomer', codes)}
      canOpenShipment={SHIPMENT_GATES.every((operation) => viewerMay(operation, codes))}
      canListShipments={BUILT_PAGE_HREFS.includes('/fulfilments') && viewerMay('ListFulfilments', codes)}
    />
  );
}
