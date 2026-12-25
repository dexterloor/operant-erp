import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { cache } from 'react';
import { SALES_RETURN_PAGE, SALES_RETURNS_LIST } from '@/copy/sales';
import { isRecordId } from '@/lib/bff/paths';
import { serverRead } from '@/lib/bff/server/reads';
import { viewerMay } from '@/lib/bff/surface';
import { INVOICE_GATES } from '@/lib/sales/invoices';
import { SHIPMENT_GATES } from '@/lib/sales/results';
import { CREDIT_NOTE_GATES } from '@/lib/sales/creditNotes';
import { loadReturnCreditNotes, loadSalesReturn, RETURN_GATES } from '@/lib/sales/returns';
import { currentViewer, sessionEndedPath } from '../../currentViewer';
import { ReturnsDenied } from '../ReturnStates';
import { ReturnPage } from './ReturnPage';

// `/sales-returns/[id]`: one return, read-only (Credit family F-3a, f3-fe-lead-design.md D-5 as revised; UX keys 89, 91, 93).
// The gate, before `isRecordId` and before any read: RETURN_GATES (GetSalesReturn). GetItem is NOT a gate: it
// decides only whether an item is a link, and each line's unit is served on the line (R27-1). Then GetSalesReturn over the
// server transport, once per request (shared with the title): 401 → the session-ended notice; 403 → ST-4b; 404 or a non-record id → ST-5; any other
// failure throws to the error page. Only the return and booleans reach the client (`canOpenItem`, `canOpenShipment`,
// `canOpenInvoice`); no role name. Money-free (R17-3).
// Credit family F-3c (R-7, §5.2): for a viewer who may use ListCreditNotes, the Credit notes section's first page — ListCreditNotes
// with this return's id as its one fixed filter, read after the return and cut to `{id, number, reason, issuedAt}` in
// `loadReturnCreditNotes` — and `canOpenCreditNote` (CREDIT_NOTE_GATES). 401 → the session-ended notice; any other failure
// crosses as the section's own state. Not read, and not shown, for anyone else.
// Credit family F-3d (FP-12): `canIssueCredit` = IssueCreditNote AND ListInvoices (the invoice.view proxy: Issue's body needs the
// served `quantity_creditable`). Rendering only; the server decides the refusal. `canDecide` is the same shape for
// CreateAdjustmentDecision: what is owed a decision is served to `invoice.view` holders only.
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };
const returnPath = (id: string) => sessionEndedPath(`/sales-returns/${encodeURIComponent(id)}`);

const returnFor = cache(async (id: string) => {
  const { session } = await currentViewer(returnPath(id));
  return loadSalesReturn(serverRead(session), id);
});

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { id } = await params;
  const { viewer } = await currentViewer(returnPath(id));
  const codes = viewer.permissionCodes;
  if (!isRecordId(id) || !RETURN_GATES.every((operation) => viewerMay(operation, codes))) return { title: SALES_RETURNS_LIST.heading };
  const r = await returnFor(id);
  return { title: r.kind === 'ok' ? SALES_RETURN_PAGE.title(r.salesReturn.sales_return_number) : SALES_RETURNS_LIST.heading };
}

export default async function Page({ params }: Params) {
  const { id } = await params;
  const { session, viewer } = await currentViewer(sessionEndedPath(`/sales-returns/${encodeURIComponent(id)}`));
  const back = returnPath(id);
  const codes = viewer.permissionCodes;
  const missing = RETURN_GATES.find((operation) => !viewerMay(operation, codes));
  if (missing !== undefined) return <ReturnsDenied operation={missing} />;
  if (!isRecordId(id)) notFound();
  const first = await returnFor(id);
  if (first.kind === 'session-ended') redirect(back);
  if (first.kind === 'forbidden') return <ReturnsDenied operation="GetSalesReturn" />;
  if (first.kind === 'not-found') notFound();
  if (first.kind !== 'ok') throw new Error('The return could not be read.');
  const creditNotes = viewerMay('ListCreditNotes', codes) ? await loadReturnCreditNotes(serverRead(session), first.salesReturn.id, { q: '', cursor: null }) : null;
  if (creditNotes?.kind === 'session-ended') redirect(back);
  return (
    <ReturnPage
      salesReturn={first.salesReturn}
      canOpenItem={viewerMay('GetItem', codes)}
      canOpenCustomer={viewerMay('GetCustomer', codes)}
      canOpenShipment={SHIPMENT_GATES.every((operation) => viewerMay(operation, codes))}
      canOpenInvoice={INVOICE_GATES.every((operation) => viewerMay(operation, codes))}
      creditNotes={creditNotes}
      canOpenCreditNote={CREDIT_NOTE_GATES.every((operation) => viewerMay(operation, codes))}
      canIssueCredit={viewerMay('IssueCreditNote', codes) && viewerMay('ListInvoices', codes)}
      canDecide={viewerMay('CreateAdjustmentDecision', codes) && viewerMay('ListInvoices', codes)}
    />
  );
}
