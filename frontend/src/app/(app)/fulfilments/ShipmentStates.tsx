import { NotFound, PermissionDenied } from '@/components/states/PageStates';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { SHIPMENTS_LIST } from '@/copy/sales';
import { gateCode } from '@/lib/bff/surface';
import type { SHIPMENT_GATES } from '@/lib/sales/results';

// The shipment pages' ST-4b and ST-5 (UX `SHIPMENTS_LIST.resourcePlural`: "shipments"; f1-ux-copy.md R1-2). ST-4b names the
// permission of the gate the viewer fails: the register's `ListFulfilments`, or on the shipment page the first of
// SHIPMENT_GATES' order, "View shipments and pick lists" (GetFulfilment) then "View items" (GetItem). ST-5: RULED texts,
// Back to the list → `/fulfilments`.

export function ShipmentsDenied({ operation = 'ListFulfilments' }: { operation?: 'ListFulfilments' | (typeof SHIPMENT_GATES)[number] }) {
  const code = gateCode(operation);
  return <PermissionDenied resourcePlural={SHIPMENTS_LIST.resourcePlural} permissionName={(code !== null ? PERMISSION_LABELS[code]?.label : undefined) ?? ''} />;
}

export function ShipmentNotFound() {
  return <NotFound listHref="/fulfilments" />;
}
