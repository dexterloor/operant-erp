import { SalesOrderNotFound } from '../SalesOrderStates';

// ST-5 for `/sales-orders/[id]`: RULED texts, `Back to the list` → `/sales-orders`.
export default function NotFoundPage() {
  return <SalesOrderNotFound />;
}
