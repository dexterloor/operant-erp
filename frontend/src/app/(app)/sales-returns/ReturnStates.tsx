import { NotFound, PermissionDenied } from '@/components/states/PageStates';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { SALES_RETURNS_LIST } from '@/copy/sales';
import { gateCode } from '@/lib/bff/surface';
import type { RETURN_GATES, RETURNS_LIST_GATE } from '@/lib/sales/returns';

// The return pages' ST-4b and ST-5 (UX `SALES_RETURNS_LIST.resourcePlural`: "returns"). ST-4b names the permission of the gate
// the viewer fails: the register's `ListSalesReturns`, or the return page's `GetSalesReturn` (both "View sales returns"
// today). ST-5: RULED texts, Back to the list → `/sales-returns`.

export function ReturnsDenied({ operation = 'ListSalesReturns' }: { operation?: typeof RETURNS_LIST_GATE | (typeof RETURN_GATES)[number] }) {
  const code = gateCode(operation);
  return <PermissionDenied resourcePlural={SALES_RETURNS_LIST.resourcePlural} permissionName={(code !== null ? PERMISSION_LABELS[code]?.label : undefined) ?? ''} />;
}

export function ReturnNotFound() {
  return <NotFound listHref="/sales-returns" />;
}
