import { NotFound, PermissionDenied } from '@/components/states/PageStates';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { CUSTOMER_INVOICES, INVOICES_LIST, UNKNOWN_CUSTOMER_FILTER } from '@/copy/sales';
import { gateCode } from '@/lib/bff/surface';
import type { CREDIT_WITHOUT_RETURN_GATES, INVOICE_GATES } from '@/lib/sales/invoices';
import { UnknownFilter } from '../FilteredView';

// The invoice pages' ST-4b and ST-5 (UX `INVOICES_LIST.resourcePlural`: "invoices"). ST-4b names the permission of the gate
// the viewer fails: the register's `ListInvoices`, or on the invoice page the first of INVOICE_GATES' order (GetInvoice, then
// ListInvoiceLines; both "View invoices and credit notes" today). The credit page adds its write, before those two, and
// names its own action when that's what is missing. ST-5: RULED texts, Back to the list → `/invoices`.

export interface InvoicesDeniedProps {
  operation?: 'ListInvoices' | (typeof INVOICE_GATES)[number] | (typeof CREDIT_WITHOUT_RETURN_GATES)[number];
  /** What the viewer has no access to, when it isn't the invoices themselves. */
  resource?: string;
}

export function InvoicesDenied({ operation = 'ListInvoices', resource = INVOICES_LIST.resourcePlural }: InvoicesDeniedProps) {
  const code = gateCode(operation);
  return <PermissionDenied resourcePlural={resource} permissionName={(code !== null ? PERMISSION_LABELS[code]?.label : undefined) ?? ''} />;
}

/** `?customer_id=` isn't one record id: nothing was read. */
export function InvoicesUnknownFilter() {
  return <UnknownFilter heading={INVOICES_LIST.heading} message={UNKNOWN_CUSTOMER_FILTER} showAll={CUSTOMER_INVOICES.showAll} href="/invoices" />;
}

export function InvoiceNotFound() {
  return <NotFound listHref="/invoices" />;
}
