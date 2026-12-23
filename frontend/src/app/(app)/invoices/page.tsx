import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { INVOICES_LIST } from '@/copy/sales';
import { addressedParty, partyKey } from '@/lib/bff/paths';
import { serverRead } from '@/lib/bff/server/reads';
import { viewerMay } from '@/lib/bff/surface';
import { BUILT_PAGE_HREFS } from '@/lib/routes';
import { addressedInvoiceSegment, INVOICE_GATES, INVOICES_LIST_GATE, loadInvoices } from '@/lib/sales/invoices';
import { customerFilter, loadSalesCustomerName } from '@/lib/sales/orders';
import { currentViewer, sessionEndedPath } from '../currentViewer';
import { FilteredView } from '../FilteredView';
import { InvoicesDenied, InvoicesUnknownFilter } from './InvoiceStates';
import { InvoicesList } from './InvoicesList';

// `/invoices`: the invoices register (Invoices F-2a, f2-fe-lead-design.md D-3 as revised; UX keys 77–79; b4-architecture.md
// Revision 14 R14-1 with Revision 16 R16-1…R16-3 as proposed). The gate is the contract's (`ListInvoices`, `invoice.view`),
// checked here before any read; the first read is page 1 of the addressed segment (`?status=`, else Unpaid) — no search, no
// cursor, no Archived view (R10-3) — run by the pure loader over the server transport. 401 → the session-ended notice; 403 →
// ST-4b; any other failure renders the list's region error with Retry. The links are computed here: the invoice number for a
// viewer passing INVOICE_GATES, the customer for one who may use GetCustomer, and the empty workspace's way on (Go to
// shipments) for one the server lets open the shipments register. No role name reaches the client.
// `?customer_id=` opens the register for one customer, as `/sales-orders` does: every read carries the filter, the heading names the
// customer (read beside the list, only for a viewer who may open customers), and a value that isn't one record id reads nothing.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: INVOICES_LIST.heading };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const { session, viewer } = await currentViewer(sessionEndedPath('/invoices', query));
  const codes = viewer.permissionCodes;
  if (!viewerMay(INVOICES_LIST_GATE, codes)) return <InvoicesDenied />;
  const party = addressedParty(query, 'customer_id');
  if (party.kind === 'invalid') {
    return (
      <FilteredView filterKey={partyKey(party)}>
        <InvoicesUnknownFilter />
      </FilteredView>
    );
  }
  const segment = addressedInvoiceSegment(query);
  const read = serverRead(session);
  const [first, name] = await Promise.all([
    loadInvoices(read, { q: '', cursor: null }, undefined, segment, party.kind === 'party' ? customerFilter(party.id) : undefined),
    party.kind === 'party' && viewerMay('GetCustomer', codes) ? loadSalesCustomerName(read, party.id) : null,
  ]);
  if (first.kind === 'session-ended' || name?.kind === 'session-ended') redirect(sessionEndedPath('/invoices', query));
  if (first.kind === 'forbidden') return <InvoicesDenied />;
  return (
    <FilteredView filterKey={partyKey(party)}>
      <InvoicesList
        initial={first}
        initialSegment={segment}
        canOpenInvoice={INVOICE_GATES.every((operation) => viewerMay(operation, codes))}
        canOpenCustomer={viewerMay('GetCustomer', codes)}
        canListShipments={BUILT_PAGE_HREFS.includes('/fulfilments') && viewerMay('ListFulfilments', codes)}
        party={party.kind === 'party' ? { id: party.id, customer: name?.kind === 'ok' ? name.customer : null } : undefined}
      />
    </FilteredView>
  );
}
