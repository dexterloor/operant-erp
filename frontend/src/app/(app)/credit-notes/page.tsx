import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { CREDIT_NOTES_LIST } from '@/copy/sales';
import { serverRead } from '@/lib/bff/server/reads';
import { viewerMay } from '@/lib/bff/surface';
import { BUILT_PAGE_HREFS } from '@/lib/routes';
import { CREDIT_NOTE_GATES, CREDIT_NOTES_LIST_GATE, loadCreditNotes } from '@/lib/sales/creditNotes';
import { INVOICE_GATES } from '@/lib/sales/invoices';
import { RETURN_GATES } from '@/lib/sales/returns';
import { currentViewer, sessionEndedPath } from '../currentViewer';
import { CreditNotesDenied } from './CreditNoteStates';
import { CreditNotesList } from './CreditNotesList';

// `/credit-notes`: the credit-note register (Credit family F-3c, f3-fe-lead-design.md D-11; UX key 97). The gate is the
// contract's (`ListCreditNotes`, `invoice.view`), checked here before any read; the first read is page 1 (one view, no filter),
// run by the pure loader over the server transport. 401 → the session-ended notice; 403 → ST-4b; any other failure renders the
// list's region error with Retry. The links are computed here; no role name reaches the client. A money surface (R17-2):
// every total renders through `renderMoney` in the list.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: CREDIT_NOTES_LIST.heading };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const { session, viewer } = await currentViewer(sessionEndedPath('/credit-notes', query));
  const codes = viewer.permissionCodes;
  if (!viewerMay(CREDIT_NOTES_LIST_GATE, codes)) return <CreditNotesDenied />;
  const first = await loadCreditNotes(serverRead(session), { q: '', cursor: null }, undefined);
  if (first.kind === 'session-ended') redirect(sessionEndedPath('/credit-notes', query));
  if (first.kind === 'forbidden') return <CreditNotesDenied />;
  return (
    <CreditNotesList
      initial={first}
      canOpenCreditNote={CREDIT_NOTE_GATES.every((operation) => viewerMay(operation, codes))}
      canOpenInvoice={INVOICE_GATES.every((operation) => viewerMay(operation, codes))}
      canOpenReturn={RETURN_GATES.every((operation) => viewerMay(operation, codes))}
      canListReturns={BUILT_PAGE_HREFS.includes('/sales-returns') && viewerMay('ListSalesReturns', codes)}
    />
  );
}
