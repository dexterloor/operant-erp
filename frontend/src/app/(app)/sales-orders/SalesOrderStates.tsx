import { NotFound, PermissionDenied } from '@/components/states/PageStates';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { SALES_ORDERS_LIST } from '@/copy/sales';
import { gateCode } from '@/lib/bff/surface';
import type { ORDER_GATES } from '@/lib/sales/results';

// The sales-order pages' ST-4b and ST-5 (s2-ux-copy.md §2 key 33, §3; the purchase-order states' shape). ST-4b's resource
// is `SALES_ORDERS_LIST.resourcePlural` on both pages; the permission named is read from the contract: the list's gate
// (View sales orders), or on the order page the first of ORDER_GATES the viewer fails, in order (View sales orders, then
// View items). ST-5: **Back to the list** → `/sales-orders` (every viewer who reaches it passed GetSalesOrder, whose code
// is the list's).

const labelOf = (operation: string) => {
  const code = gateCode(operation);
  return (code !== null ? PERMISSION_LABELS[code]?.label : undefined) ?? '';
};

export function SalesOrdersDenied() {
  return <PermissionDenied resourcePlural={SALES_ORDERS_LIST.resourcePlural} permissionName={labelOf('ListSalesOrders')} />;
}

export function SalesOrderDenied({ operation }: { operation: (typeof ORDER_GATES)[number] }) {
  return <PermissionDenied resourcePlural={SALES_ORDERS_LIST.resourcePlural} permissionName={labelOf(operation)} />;
}

export function SalesOrderNotFound() {
  return <NotFound listHref="/sales-orders" />;
}
