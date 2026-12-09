import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { cache } from 'react';
import { INVOICE_PAGE, INVOICES_LIST } from '@/copy/sales';
import { isRecordId } from '@/lib/bff/paths';
import { serverRead } from '@/lib/bff/server/reads';
import { viewerMay } from '@/lib/bff/surface';
import { INVOICE_GATES, loadInvoice, loadInvoiceLinesWithUnits } from '@/lib/sales/invoices';
import { SHIPMENT_GATES } from '@/lib/sales/results';
import { currentViewer, sessionEndedPath } from '../../currentViewer';
import { InvoicesDenied } from '../InvoiceStates';
import { InvoicePage } from './InvoicePage';

// `/invoices/[id]`: one invoice, read-only (Invoices F-2a, f2-fe-lead-design.md D-4, D-5 as revised; UX keys 77, 80). The
// gates, in order, before `isRecordId` and before any read: INVOICE_GATES — GetInvoice, then ListInvoiceLines (ST-4b naming
// each one's permission). GetItem is NOT a gate (D-5): a viewer without it opens the page and sees no quantity. Then
// GetInvoice over the server transport, once per request (shared with the title): 401 → the session-ended notice; 403 →
// ST-4b; 404 or a non-record id → ST-5; any other failure throws to the error page. Then the lines, and — only for a GetItem
// holder — each DISTINCT item's unit: 401 → the session-ended notice; any other failure does NOT throw (the facts carry
// money and stay usable): the lines section shows its own failure with Retry. Only the invoice, the lines reading and four
// booleans reach the client: `canOpenCustomer` (GetCustomer), `canOpenShipment` (SHIPMENT_GATES), `canReadUnits` (GetItem)
// and nothing that names a role. Invoices F-2c adds two more booleans, `canPay` (PayInvoice) and `canReverse`
// (ReverseInvoicePayment): Record payment and Reverse payment show only for their holders, by the served state (D-8). No
// viewer id crosses (R16-5): who recorded a payment is the server's to compare. Invoices F-2d adds `canVoid` (VoidInvoice):
// Void invoice and `notePaidNoVoid` show only for its holders; the owner rule (B′) is said after the click, never computed here.
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };
const returnPath = (id: string) => sessionEndedPath(`/invoices/${encodeURIComponent(id)}`);

const invoiceFor = cache(async (id: string) => {
  const { session } = await currentViewer(returnPath(id));
  return loadInvoice(serverRead(session), id);
});

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { id } = await params;
  const { viewer } = await currentViewer(returnPath(id));
  const codes = viewer.permissionCodes;
  if (!isRecordId(id) || !INVOICE_GATES.every((operation) => viewerMay(operation, codes))) return { title: INVOICES_LIST.heading };
  const i = await invoiceFor(id);
  return { title: i.kind === 'ok' ? INVOICE_PAGE.title(i.invoice.invoice_number) : INVOICES_LIST.heading };
}

export default async function Page({ params }: Params) {
  const { id } = await params;
  const { session, viewer } = await currentViewer(sessionEndedPath(`/invoices/${encodeURIComponent(id)}`));
  const back = returnPath(id);
  const codes = viewer.permissionCodes;
  const missing = INVOICE_GATES.find((operation) => !viewerMay(operation, codes));
  if (missing !== undefined) return <InvoicesDenied operation={missing} />;
  if (!isRecordId(id)) notFound();
  const first = await invoiceFor(id);
  if (first.kind === 'session-ended') redirect(back);
  if (first.kind === 'forbidden') return <InvoicesDenied operation="GetInvoice" />;
  if (first.kind === 'not-found') notFound();
  if (first.kind !== 'ok') throw new Error('The invoice could not be read.');
  const canReadUnits = viewerMay('GetItem', codes);
  const lines = await loadInvoiceLinesWithUnits(serverRead(session), first.invoice.id, canReadUnits);
  if (lines.kind === 'session-ended') redirect(back);
  return (
    <InvoicePage
      invoice={first.invoice}
      lines={lines}
      canReadUnits={canReadUnits}
      canOpenCustomer={viewerMay('GetCustomer', codes)}
      canOpenShipment={SHIPMENT_GATES.every((operation) => viewerMay(operation, codes))}
      canPay={viewerMay('PayInvoice', codes)}
      canReverse={viewerMay('ReverseInvoicePayment', codes)}
      canVoid={viewerMay('VoidInvoice', codes)}
    />
  );
}
