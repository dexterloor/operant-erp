import { CreditNoteNotFound } from '../CreditNoteStates';

// ST-5 for `/credit-notes/[id]`: RULED texts, `Back to the list` → `/credit-notes`.
export default function NotFoundPage() {
  return <CreditNoteNotFound />;
}
