import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { cache } from 'react';
import { CREDIT_WITHOUT_RETURN, INVOICES_LIST } from '@/copy/sales';
import { isRecordId } from '@/lib/bff/paths';
import { serverRead } from '@/lib/bff/server/reads';
import { viewerMay } from '@/lib/bff/surface';
import { CREDIT_NOTE_GATES, loadInvoiceCreditNotes } from '@/lib/sales/creditNotes';
import { CREDIT_WITHOUT_RETURN_GATES, linesInParts, loadInvoice, loadInvoiceLines, showsAmountDue } from '@/lib/sales/invoices';
import { loadPendingReturns, RETURN_GATES } from '@/lib/sales/returns';
import { SHIPMENT_GATES } from '@/lib/sales/results';
import { loadShippedFrom } from '@/lib/sales/shipments';
import { currentViewer, sessionEndedPath } from '../../../currentViewer';
import { InvoicesDenied } from '../../InvoiceStates';
import { CreditWithoutReturnPage } from './CreditWithoutReturnPage';

// `/invoices/[id]/credit`: credit billed goods that aren't coming back. The gates, in order, before `isRecordId` and before any read:
// CREDIT_WITHOUT_RETURN_GATES — the write, then GetInvoice, then ListInvoiceLines (ST-4b naming the first one the viewer fails). Then
// GetInvoice, once per request (shared with the title): 401 → the session-ended notice back to this page; 403 → ST-4b; 404 or a
// non-record id → ST-5; any other failure throws. An invoice that is paid, void or credited in full gets no form, so nothing more is
// read for it. For the rest: its lines (a failure throws, since there is no form without them), its credit notes, and the shipment's
// returns for a ListSalesReturns holder. A failure of the last two is said on the page. When an order line was shipped in several parts,
// and only for who may open the shipment's page, the shipment too, cut to a location code per part; without it the parts are numbered. Who
// is an owner is never known here (R16-5).
export const dynamic = 'force-dynamic';

/** The first gate the viewer fails, in the gates' order. */
const firstMissing = (codes: readonly string[]) => CREDIT_WITHOUT_RETURN_GATES.find((operation) => !viewerMay(operation, codes));

type Params = { params: Promise<{ id: string }> };
const returnPath = (id: string) => sessionEndedPath(`/invoices/${encodeURIComponent(id)}/credit`);

const invoiceFor = cache(async (id: string) => {
  const { session } = await currentViewer(returnPath(id));
  return loadInvoice(serverRead(session), id);
});

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { id } = await params;
  const { viewer } = await currentViewer(returnPath(id));
  const codes = viewer.permissionCodes;
  const missing = firstMissing(codes);
  if (missing === 'IssueAdjustmentCreditNote') return { title: CREDIT_WITHOUT_RETURN.deniedTitle };
  if (missing !== undefined || !isRecordId(id)) return { title: INVOICES_LIST.heading };
  const i = await invoiceFor(id);
  return { title: i.kind === 'ok' ? CREDIT_WITHOUT_RETURN.title(i.invoice.invoice_number) : INVOICES_LIST.heading };
}

export default async function Page({ params }: Params) {
  const { id } = await params;
  const { session, viewer } = await currentViewer(sessionEndedPath(`/invoices/${encodeURIComponent(id)}/credit`));
  const back = returnPath(id);
  const codes = viewer.permissionCodes;
  const missing = firstMissing(codes);
  if (missing === 'IssueAdjustmentCreditNote') return <InvoicesDenied operation={missing} resource={CREDIT_WITHOUT_RETURN.deniedResource} />;
  if (missing !== undefined) return <InvoicesDenied operation={missing} />;
  if (!isRecordId(id)) notFound();
  const first = await invoiceFor(id);
  if (first.kind === 'session-ended') redirect(back);
  if (first.kind === 'forbidden') return <InvoicesDenied operation="GetInvoice" />;
  if (first.kind === 'not-found') notFound();
  if (first.kind !== 'ok') throw new Error('The invoice could not be read.');
  const { invoice } = first;
  const may = {
    canOpenCreditNote: CREDIT_NOTE_GATES.every((operation) => viewerMay(operation, codes)),
    canOpenShipment: SHIPMENT_GATES.every((operation) => viewerMay(operation, codes)),
    canOpenReturn: RETURN_GATES.every((operation) => viewerMay(operation, codes)),
    canListReturns: viewerMay('ListSalesReturns', codes),
  };
  if (!showsAmountDue(invoice)) return <CreditWithoutReturnPage invoice={invoice} form={null} {...may} />;
  const read = serverRead(session);
  const linesRead = loadInvoiceLines(read, invoice.id);
  const [lines, shippedFrom, creditNotes, returns] = await Promise.all([
    linesRead,
    linesRead.then((l) => {
      const parts = l.kind === 'ok' ? linesInParts(l.lines) : [];
      return may.canOpenShipment && parts.length > 0 ? loadShippedFrom(read, invoice.fulfilment.id, new Set(parts.map((x) => x.fulfilment_line.id))) : null;
    }),
    loadInvoiceCreditNotes(read, invoice.id, { q: '', cursor: null }),
    may.canListReturns ? loadPendingReturns(read, invoice.fulfilment.id) : Promise.resolve(null),
  ]);
  if (lines.kind === 'session-ended' || creditNotes.kind === 'session-ended' || returns?.kind === 'session-ended') redirect(back);
  if (lines.kind !== 'ok') throw new Error("The invoice's lines could not be read.");
  return <CreditWithoutReturnPage invoice={invoice} form={{ lines: lines.lines, shippedFrom, creditNotes, returns }} {...may} />;
}
