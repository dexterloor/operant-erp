import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { cache } from 'react';
import { CREDIT_NOTE_PAGE, CREDIT_NOTES_LIST } from '@/copy/sales';
import { isRecordId } from '@/lib/bff/paths';
import { serverRead } from '@/lib/bff/server/reads';
import { viewerMay } from '@/lib/bff/surface';
import { CREDIT_NOTE_GATES, loadCreditNote, loadCreditNoteUnits } from '@/lib/sales/creditNotes';
import { INVOICE_GATES } from '@/lib/sales/invoices';
import { RETURN_GATES } from '@/lib/sales/returns';
import { currentViewer, sessionEndedPath } from '../../currentViewer';
import { CreditNotesDenied } from '../CreditNoteStates';
import { CreditNotePage } from './CreditNotePage';

// `/credit-notes/[id]`: one credit note, read-only (Credit family F-3c, f3-fe-lead-design.md D-12; UX keys 90, 98). The gate,
// before `isRecordId` and before any read: CREDIT_NOTE_GATES (GetCreditNote). GetItem is NOT a gate: a viewer without it opens
// the page and sees no quantity (finance), with UX's note. Then GetCreditNote over the server transport, once per request
// (shared with the title): 401 → the session-ended notice; 403 → ST-4b; 404 or a non-record id → ST-5; any other failure throws
// to the error page. Then — only for a GetItem holder — each DISTINCT item's unit: 401 → the session-ended notice; any other
// failure stays inside the lines part. Only the credit note, the units reading and booleans reach the client (`canOpenInvoice`,
// `canOpenReturn`, `canReadUnits`); no role name. A money surface (R17-2): amounts render through `renderMoney`.
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };
const returnPath = (id: string) => sessionEndedPath(`/credit-notes/${encodeURIComponent(id)}`);

const creditNoteFor = cache(async (id: string) => {
  const { session } = await currentViewer(returnPath(id));
  return loadCreditNote(serverRead(session), id);
});

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { id } = await params;
  const { viewer } = await currentViewer(returnPath(id));
  const codes = viewer.permissionCodes;
  if (!isRecordId(id) || !CREDIT_NOTE_GATES.every((operation) => viewerMay(operation, codes))) return { title: CREDIT_NOTES_LIST.heading };
  const c = await creditNoteFor(id);
  return { title: c.kind === 'ok' ? CREDIT_NOTE_PAGE.title(c.creditNote.credit_note_number) : CREDIT_NOTES_LIST.heading };
}

export default async function Page({ params }: Params) {
  const { id } = await params;
  const { session, viewer } = await currentViewer(sessionEndedPath(`/credit-notes/${encodeURIComponent(id)}`));
  const back = returnPath(id);
  const codes = viewer.permissionCodes;
  const missing = CREDIT_NOTE_GATES.find((operation) => !viewerMay(operation, codes));
  if (missing !== undefined) return <CreditNotesDenied operation={missing} />;
  if (!isRecordId(id)) notFound();
  const first = await creditNoteFor(id);
  if (first.kind === 'session-ended') redirect(back);
  if (first.kind === 'forbidden') return <CreditNotesDenied operation="GetCreditNote" />;
  if (first.kind === 'not-found') notFound();
  if (first.kind !== 'ok') throw new Error('The credit note could not be read.');
  const canReadUnits = viewerMay('GetItem', codes);
  const units = await loadCreditNoteUnits(serverRead(session), first.creditNote, canReadUnits);
  if (units.kind === 'session-ended') redirect(back);
  return (
    <CreditNotePage
      creditNote={first.creditNote}
      units={units}
      canReadUnits={canReadUnits}
      canOpenInvoice={INVOICE_GATES.every((operation) => viewerMay(operation, codes))}
      canOpenReturn={RETURN_GATES.every((operation) => viewerMay(operation, codes))}
    />
  );
}
