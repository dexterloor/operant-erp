import type { AuditLogActor } from '../api/audit';
import { isRecordId } from '../bff/paths';
import type { AuditRow } from './load';

// What an audit row is about, rendered from ONE closed table (audit-log-design.md Revision 1; R22-3). A record is a link only where
// the web app has a page for its type, the viewer holds every operation that page asks for (booleans worked out on the server and
// passed down: no client file asks the contract), and the served id is a record id. Otherwise it is a plain word. The id is never
// text. The words are in copy/audit.ts (lib imports no copy, A-6).

/**
 * The linked types: each page's path, and the operations a viewer must hold to open it. A test ties each to its `[id]/page.tsx`
 * on disk and to that page's own gates.
 */
export const AUDIT_RECORDS = {
  app_user: { segment: 'admin/users', operations: ['GetUser'] },
  role: { segment: 'admin/roles', operations: ['GetRole', 'ListPermissions'] },
  purchase_order: { segment: 'purchase-orders', operations: ['GetPurchaseOrder'] },
  goods_receipt: { segment: 'goods-receipts', operations: ['GetGoodsReceipt'] },
  sales_order: { segment: 'sales-orders', operations: ['GetSalesOrder', 'GetItem'] },
  fulfilment: { segment: 'fulfilments', operations: ['GetFulfilment', 'GetItem'] },
  invoice: { segment: 'invoices', operations: ['GetInvoice', 'ListInvoiceLines'] },
  sales_return: { segment: 'sales-returns', operations: ['GetSalesReturn'] },
  credit_note: { segment: 'credit-notes', operations: ['GetCreditNote'] },
  customer: { segment: 'customers', operations: ['GetCustomer'] },
  supplier: { segment: 'suppliers', operations: ['GetSupplier'] },
  inventory_item: { segment: 'items', operations: ['GetItem'] },
  warehouse: { segment: 'warehouses', operations: ['GetWarehouse'] },
  stock_movement: { segment: 'stock-movements', operations: ['GetStockMovement'] },
} as const satisfies Readonly<Record<string, { readonly segment: string; readonly operations: readonly string[] }>>;

export type AuditRecordType = keyof typeof AUDIT_RECORDS;
/** Which record pages this viewer may open. */
export type Openable = Readonly<Record<AuditRecordType, boolean>>;

/** Which record pages a viewer may open, given the rule for one operation. Called on the server. */
export function openableBy(may: (operation: string) => boolean): Openable {
  return Object.fromEntries(Object.entries<{ readonly operations: readonly string[] }>(AUDIT_RECORDS).map(([type, record]) => [type, record.operations.every((operation) => may(operation))])) as Record<AuditRecordType, boolean>;
}

const isLinked = (type: string): type is AuditRecordType => Object.hasOwn(AUDIT_RECORDS, type);

/** The page of one record, or null when it has none, the viewer can't open it or the id isn't a record id. */
function hrefOf(type: string, id: string | null, openable: Openable): string | null {
  return isLinked(type) && openable[type] && id !== null && isRecordId(id) ? `/${AUDIT_RECORDS[type].segment}/${id}` : null;
}

/** A refused action records the id as it was asked for, never checked to exist, so it is never a link. */
const REFUSED_ACTION = 'authz.permission.denied';

export type AuditRecord = { readonly kind: 'link'; readonly href: string; readonly type: string } | { readonly kind: 'text'; readonly type: string } | { readonly kind: 'none' };

/** The record a row is about. */
export function auditRecordOf(row: Pick<AuditRow, 'event_type' | 'subject_type' | 'subject_id'>, openable: Openable): AuditRecord {
  if (row.subject_type === null) return { kind: 'none' };
  const href = row.event_type === REFUSED_ACTION ? null : hrefOf(row.subject_type, row.subject_id, openable);
  return href !== null ? { kind: 'link', href, type: row.subject_type } : { kind: 'text', type: row.subject_type };
}

/** The page of the person who did it, or null. */
export function auditPersonHref(actor: AuditLogActor | null, openable: Openable): string | null {
  return actor === null ? null : hrefOf('app_user', actor.id, openable);
}
