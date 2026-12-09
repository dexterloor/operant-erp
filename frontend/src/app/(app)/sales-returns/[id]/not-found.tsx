import { ReturnNotFound } from '../ReturnStates';

// ST-5 for `/sales-returns/[id]`: RULED texts, `Back to the list` → `/sales-returns`.
export default function NotFoundPage() {
  return <ReturnNotFound />;
}
