import { ShipmentNotFound } from '../ShipmentStates';

// ST-5 for `/fulfilments/[id]`: RULED texts, `Back to the list` → `/fulfilments`.
export default function NotFoundPage() {
  return <ShipmentNotFound />;
}
