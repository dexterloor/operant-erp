import { NotFound, PermissionDenied } from '@/components/states/PageStates';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { FULFIL } from '@/copy/sales';
import { gateCode } from '@/lib/bff/surface';
import type { FULFIL_GATES } from '@/lib/sales/results';

// The fulfil page's ST-4b and ST-5 (UX `FULFIL.resourcePlural`; R1-1). ST-4b names the permission of the first gate the
// viewer fails, in FULFIL_GATES' order: "View fulfilments and pick lists" (GetPickList) or "View items" (GetItem). ST-5's
// link (UX M-2): **Back to the list** → `/pick-queue` for a viewer who may use the queue, else **Go to your start page** → `/`.

export function FulfilDenied({ operation }: { operation: (typeof FULFIL_GATES)[number] }) {
  const code = gateCode(operation);
  return <PermissionDenied resourcePlural={FULFIL.resourcePlural} permissionName={(code !== null ? PERMISSION_LABELS[code]?.label : undefined) ?? ''} />;
}

export function FulfilNotFound({ canQueue }: { canQueue: boolean }) {
  return canQueue ? <NotFound listHref="/pick-queue" /> : <NotFound listHref="/" label={FULFIL.startPage} />;
}
