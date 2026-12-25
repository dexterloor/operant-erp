import { InvoiceNotFound } from '../../InvoiceStates';

// ST-5 for `/invoices/[id]/credit`: the invoice pages' own, `Back to the list` → `/invoices`.
export default function NotFoundPage() {
  return <InvoiceNotFound />;
}
