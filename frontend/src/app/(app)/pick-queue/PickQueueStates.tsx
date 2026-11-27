import { PermissionDenied } from '@/components/states/PageStates';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { PICK_QUEUE } from '@/copy/sales';
import { gateCode } from '@/lib/bff/surface';

// `/pick-queue`'s ST-4b (UX `PICK_QUEUE.resourcePlural`; R1-1): "You don't have access to orders to pick. This needs the
// Pick and ship orders permission. …" The permission named is the queue read's gate, read from the contract.

export function PickQueueDenied() {
  const code = gateCode('ListPickQueueEntries');
  return <PermissionDenied resourcePlural={PICK_QUEUE.resourcePlural} permissionName={(code !== null ? PERMISSION_LABELS[code]?.label : undefined) ?? ''} />;
}
