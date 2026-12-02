import { NotFound, PermissionDenied } from '@/components/states/PageStates';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { FULFIL } from '@/copy/sales';
import { gateCode } from '@/lib/bff/surface';
import type { FULFIL_GATES } from '@/lib/sales/results';

// The fulfil page's ST-4b and ST-5 (UX `FULFIL.resourcePlural`; R1-1). ST-4b names the permission of the first gate the
// viewer fails, in FULFIL_GATES' order: "View fulfilments and pick lists" (GetPickList) or "View items" (GetItem). ST-5's
// link follows D-5's list order (UX M-2; from S-2, s2-ux-copy.md Revision 1 — FINAL F-4 B-1): **Back to the list** →
// `/sales-orders` for a viewer who may use the sales orders list, else → `/pick-queue` for a viewer who may use the queue,
// else **Go to your start page** → `/`.

export function FulfilDenied({ operation }: { operation: (typeof FULFIL_GATES)[number] }) {
  const code = gateCode(operation);
  return <PermissionDenied resourcePlural={FULFIL.resourcePlural} permissionName={(code !== null ? PERMISSION_LABELS[code]?.label : undefined) ?? ''} />;
}

export function FulfilNotFound({ canSalesOrders, canQueue }: { canSalesOrders: boolean; canQueue: boolean }) {
  if (canSalesOrders) return <NotFound listHref="/sales-orders" />;
  return canQueue ? <NotFound listHref="/pick-queue" /> : <NotFound listHref="/" label={FULFIL.startPage} />;
}
