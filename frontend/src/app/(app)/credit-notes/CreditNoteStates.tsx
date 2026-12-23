import { NotFound, PermissionDenied } from '@/components/states/PageStates';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { CREDIT_NOTES_LIST, CUSTOMER_CREDIT_NOTES, UNKNOWN_CUSTOMER_FILTER } from '@/copy/sales';
import { gateCode } from '@/lib/bff/surface';
import type { CREDIT_NOTE_GATES, CREDIT_NOTES_LIST_GATE } from '@/lib/sales/creditNotes';
import { UnknownFilter } from '../FilteredView';

// The credit-note pages' ST-4b and ST-5 (UX `CREDIT_NOTES_LIST.resourcePlural`: "credit notes"). ST-4b names the permission of
// the gate the viewer fails: the register's `ListCreditNotes`, or the credit-note page's `GetCreditNote` (both "View invoices
// and credit notes" today). ST-5: RULED texts, Back to the list → `/credit-notes`.

export function CreditNotesDenied({ operation = 'ListCreditNotes' }: { operation?: typeof CREDIT_NOTES_LIST_GATE | (typeof CREDIT_NOTE_GATES)[number] }) {
  const code = gateCode(operation);
  return <PermissionDenied resourcePlural={CREDIT_NOTES_LIST.resourcePlural} permissionName={(code !== null ? PERMISSION_LABELS[code]?.label : undefined) ?? ''} />;
}

/** `?customer_id=` isn't one record id: nothing was read. */
export function CreditNotesUnknownFilter() {
  return <UnknownFilter heading={CREDIT_NOTES_LIST.heading} message={UNKNOWN_CUSTOMER_FILTER} showAll={CUSTOMER_CREDIT_NOTES.showAll} href="/credit-notes" />;
}

export function CreditNoteNotFound() {
  return <NotFound listHref="/credit-notes" />;
}
