import { NotFound, PermissionDenied } from '@/components/states/PageStates';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { INVOICES_LIST } from '@/copy/sales';
import { gateCode } from '@/lib/bff/surface';
import type { INVOICE_GATES } from '@/lib/sales/invoices';

// The invoice pages' ST-4b and ST-5 (UX `INVOICES_LIST.resourcePlural`: "invoices"). ST-4b names the permission of the gate
// the viewer fails: the register's `ListInvoices`, or on the invoice page the first of INVOICE_GATES' order (GetInvoice, then
// ListInvoiceLines; both "View invoices and credit notes" today). ST-5: RULED texts, Back to the list → `/invoices`.

export function InvoicesDenied({ operation = 'ListInvoices' }: { operation?: 'ListInvoices' | (typeof INVOICE_GATES)[number] }) {
  const code = gateCode(operation);
  return <PermissionDenied resourcePlural={INVOICES_LIST.resourcePlural} permissionName={(code !== null ? PERMISSION_LABELS[code]?.label : undefined) ?? ''} />;
}

export function InvoiceNotFound() {
  return <NotFound listHref="/invoices" />;
}
