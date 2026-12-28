import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { cache } from 'react';
import { INVOICE_PAGE, INVOICES_LIST } from '@/copy/sales';
import { isRecordId } from '@/lib/bff/paths';
import { serverRead } from '@/lib/bff/server/reads';
import { viewerMay } from '@/lib/bff/surface';
import { CREDIT_NOTE_GATES, loadInvoiceCreditNotes, type InvoiceCreditNotesLoad } from '@/lib/sales/creditNotes';
import { INVOICE_GATES, loadInvoice, loadInvoiceLines } from '@/lib/sales/invoices';
import { RETURN_GATES } from '@/lib/sales/returns';
import { SHIPMENT_GATES } from '@/lib/sales/results';
import { currentViewer, sessionEndedPath } from '../../currentViewer';
import { recordHistory } from '../../recordHistory';
import { InvoicesDenied } from '../InvoiceStates';
import { InvoicePage } from './InvoicePage';

// `/invoices/[id]`: one invoice, read-only (Invoices F-2a, f2-fe-lead-design.md D-4, D-5 as revised; UX keys 77, 80). The
// gates, in order, before `isRecordId` and before any read: INVOICE_GATES — GetInvoice, then ListInvoiceLines (ST-4b naming
// each one's permission). GetItem is NOT a gate (D-5): a viewer without it opens the page and sees the item as text. Then
// GetInvoice over the server transport, once per request (shared with the title): 401 → the session-ended notice; 403 →
// ST-4b; 404 or a non-record id → ST-5; any other failure throws to the error page. Then the lines, each with its own unit
// (R26-1; no item is read here for any viewer): 401 → the session-ended notice; any other failure does NOT throw (the facts
// carry money and stay usable): the lines section shows its own failure with Retry. Only the invoice, the lines reading and four
// booleans reach the client: `canOpenCustomer` (GetCustomer), `canOpenShipment` (SHIPMENT_GATES), `canOpenItem` (GetItem: the
// item is a link) and nothing that names a role. Invoices F-2c adds two more booleans, `canPay` (PayInvoice) and `canReverse`
// (ReverseInvoicePayment): Record payment and Reverse payment show only for their holders, by the served state (D-8). Who
// may reverse a payment is the server's to decide (R16-5). Invoices F-2d adds `canVoid` (VoidInvoice):
// Void invoice and `notePaidNoVoid` show only for its holders; the owner rule (B′) is said after the click, never computed here.
// Credit family F-3c (D-13): the Credit notes section's first page — ListCreditNotes with this invoice's id as its one fixed
// filter, read in parallel with the lines (both `invoice.view`, so every viewer of this page holds it) — plus
// `canOpenCreditNote` (CREDIT_NOTE_GATES) and `canOpenReturn` (RETURN_GATES). 401 → the session-ended notice; any other failure
// crosses as the section's own state, and the facts and actions above stay usable.
// Credit family F-3e (D-14 as replaced by R-10): two more booleans, `canListReturns` (ListSalesReturns) and `canIssueCredit`
// (IssueCreditNote). No read here: the Record payment dialog reads the shipment's creditable returns when it opens, for a
// viewer holding both `canPay` and `canListReturns`, on a pay source status.
// `canCreditWithoutReturn` (IssueAdjustmentCreditNote): the link to `/invoices/[id]/credit` shows only for its holders.
// Last, the invoice's History (`recordHistory`), or null for a viewer who may not read it. 401 → the session-ended notice; any other
// failure is the section's own. Its value holds the viewer's id for the section's "(you)"; no invoice file reads it.
// FE-R46: `viewerId` crosses for one use, the words about a lost payment press (R16-5 as amended), never to show or hide an action.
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
  const [lines, creditNotes] = await Promise.all([
    loadInvoiceLines(serverRead(session), first.invoice.id),
    viewerMay('ListCreditNotes', codes) ? loadInvoiceCreditNotes(serverRead(session), first.invoice.id, { q: '', cursor: null }) : Promise.resolve<InvoiceCreditNotesLoad | undefined>(undefined),
  ]);
  if (lines.kind === 'session-ended') redirect(back);
  if (creditNotes?.kind === 'session-ended') redirect(back);
  const history = await recordHistory(session, viewer, { invoice: first.invoice.id });
  if (history?.load.kind === 'session-ended') redirect(back);
  return (
    <InvoicePage
      invoice={first.invoice}
      lines={lines}
      canOpenItem={viewerMay('GetItem', codes)}
      canOpenCustomer={viewerMay('GetCustomer', codes)}
      canOpenShipment={SHIPMENT_GATES.every((operation) => viewerMay(operation, codes))}
      canPay={viewerMay('PayInvoice', codes)}
      canReverse={viewerMay('ReverseInvoicePayment', codes)}
      canVoid={viewerMay('VoidInvoice', codes)}
      creditNotes={creditNotes}
      canOpenCreditNote={CREDIT_NOTE_GATES.every((operation) => viewerMay(operation, codes))}
      canOpenReturn={RETURN_GATES.every((operation) => viewerMay(operation, codes))}
      canListReturns={viewerMay('ListSalesReturns', codes)}
      canIssueCredit={viewerMay('IssueCreditNote', codes)}
      canCreditWithoutReturn={viewerMay('IssueAdjustmentCreditNote', codes)}
      history={history}
      viewerId={viewer.id}
    />
  );
}
