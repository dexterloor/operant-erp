import { InvoiceNotFound } from '../InvoiceStates';

// ST-5 for `/invoices/[id]`: RULED texts, `Back to the list` → `/invoices`.
export default function NotFoundPage() {
  return <InvoiceNotFound />;
}
