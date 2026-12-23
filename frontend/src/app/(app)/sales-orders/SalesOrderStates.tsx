import { NotFound, PermissionDenied } from '@/components/states/PageStates';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { CUSTOMER_SALES_ORDERS, NEW_SALES_ORDER, SALES_ORDERS_LIST, UNKNOWN_CUSTOMER_FILTER } from '@/copy/sales';
import { gateCode } from '@/lib/bff/surface';
import type { CREATE_ORDER_GATES, ORDER_GATES } from '@/lib/sales/results';
import { UnknownFilter } from '../FilteredView';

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

/** `?customer_id=` isn't one record id: nothing was read. */
export function SalesOrdersUnknownFilter() {
  return <UnknownFilter heading={SALES_ORDERS_LIST.heading(false)} message={UNKNOWN_CUSTOMER_FILTER} showAll={CUSTOMER_SALES_ORDERS.showAll} href="/sales-orders" />;
}

export function SalesOrderDenied({ operation }: { operation: (typeof ORDER_GATES)[number] }) {
  return <PermissionDenied resourcePlural={SALES_ORDERS_LIST.resourcePlural} permissionName={labelOf(operation)} />;
}

/** `/sales-orders/new` without one of `CREATE_ORDER_GATES` (S-3 key 46 `deniedResource`, UX §2.1): ST-4b naming that operation's permission. */
export function NewSalesOrderDenied({ operation }: { operation: (typeof CREATE_ORDER_GATES)[number] }) {
  return <PermissionDenied resourcePlural={NEW_SALES_ORDER.deniedResource} permissionName={labelOf(operation)} />;
}

export function SalesOrderNotFound() {
  return <NotFound listHref="/sales-orders" />;
}
