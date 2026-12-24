import { isSalesOrderSegment, SALES_ORDER_SEGMENTS, type SalesActorReference, type SalesCustomerAddress, type SalesCustomerChoice, type SalesCustomerReference, type SalesItemChoice, type SalesNamedReference, type SalesOrder, type SalesOrderLine, type SalesOrderSegment, type SalesWarehouseChoice } from '../api/sales';
import { pageQuery, type PageRequest, type Read, type ReadFailure } from '../bff/reads';

// Sales S-2: the order loaders, kept apart from `load.ts` (fe-next-build recommendation Revision 1 — FINAL, L-1): the order
// pages' reads, which carry money, stay out of the file R14-4's money check covers as a whole, so the pick surfaces' check
// is unchanged. Pure, run over the server transport on first render and the browser one for every re-read (R14-1).
// `ListSalesOrders` is PAGED (Revision 8 R8-1) with named live segments (Revision 10 R10-1): its query is built only by
// `pageQuery(archived, page, segment)` — `status=<segment>` on a live read, `archived=true` and no `status` on an Archived
// one, never `limit`, at most one cursor, `q` only when not empty (sent as R14-2's `salesSearchSent` by the list) — and it
// never sends `sort` (each view's served default is the order; plan D-5). `customer_id` is sent only by the register opened for
// one customer, as `pageQuery`'s one fixed filter (`customerFilter`), and then with every read of it. Nothing here writes, keeps
// state between calls, or imports a server module: the page passes its transport in.

export type SalesOrdersLoad =
  | { readonly kind: 'ok'; readonly items: SalesOrder[]; readonly nextCursor: string | null; readonly previousCursor: string | null; readonly tenantHasRows: boolean }
  | { readonly kind: ReadFailure };
export type SalesOrderLoad = { readonly kind: 'ok'; readonly order: SalesOrder } | { readonly kind: ReadFailure };
/**
 * The order's lines (live, or deleted), whole, each with its own unit; or the read's failure. The read is bounded (both
 * cursors served null), so a non-null cursor is a server error. It lives here, not in `SalesOrderPage.tsx` (S-4a F-1 D-2
 * 1, L-9): the page imports `renderMoney`, and a lib type imported from it would put the money helper on the fulfil
 * folder's path.
 */
export type DeletedOrderLinesLoad = { readonly kind: 'ok'; readonly lines: SalesOrderLine[] } | { readonly kind: ReadFailure };
/** The live lines, with `orderVersion`: the version of the order they were read after (BK-66), set by `loadSalesOrderLines` alone. */
export type OrderLinesLoad = { readonly kind: 'ok'; readonly lines: SalesOrderLine[]; readonly orderVersion: number } | { readonly kind: ReadFailure };

/** One customer's documents only: the filter a customer's sales orders, invoices and credit notes are read with. */
export interface CustomerFilter {
  readonly name: 'customer_id';
  readonly value: string;
}
export const customerFilter = (id: string): CustomerFilter => ({ name: 'customer_id', value: id });

/** The customer a filtered register is for, by what its heading shows; or why it couldn't be read. */
export interface SalesCustomerName {
  readonly code: string;
  readonly name: string;
  readonly archived: boolean;
}
/** The one customer a register is for (`?customer_id=`); `customer` is null when the name can't be shown. */
export interface CustomerParty {
  readonly id: string;
  readonly customer: SalesCustomerName | null;
}
export type SalesCustomerNameLoad = { readonly kind: 'ok'; readonly customer: SalesCustomerName } | { readonly kind: ReadFailure };

const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object';
const isCursor = (x: unknown): x is string | null => x === null || typeof x === 'string';
const isNullableString = (x: unknown): x is string | null => x === null || typeof x === 'string';
const isNamed = (x: unknown): x is SalesNamedReference => isObject(x) && typeof x.id === 'string' && typeof x.name === 'string';
/** The customer reference must carry its served `code` (S-2c F-4): without it a row would read "undefined — {name}". */
const isCustomer = (x: unknown): x is SalesCustomerReference => isObject(x) && typeof x.id === 'string' && typeof x.code === 'string' && typeof x.name === 'string';
const isActor = (x: unknown): x is SalesActorReference => isObject(x) && typeof x.id === 'string' && typeof x.display_name === 'string';

export const isSalesOrder = (x: unknown): x is SalesOrder =>
  isObject(x) &&
  typeof x.id === 'string' &&
  typeof x.order_number === 'string' &&
  typeof x.status === 'string' &&
  isCustomer(x.customer) &&
  isNamed(x.warehouse) &&
  typeof x.currency_code === 'string' &&
  // A decimal string, as served; a number here is a malformed body (QR-1: never a double).
  typeof x.total_amount === 'string' &&
  isNullableString(x.ordered_at) &&
  (x.created_by === null || isActor(x.created_by)) &&
  typeof x.ship_to_line === 'string' &&
  typeof x.ship_to_city === 'string' &&
  typeof x.ship_to_postal_code === 'string' &&
  typeof x.ship_to_country_code === 'string' &&
  isNullableString(x.archived_at);

export const isSalesOrderLine = (x: unknown): x is SalesOrderLine =>
  isObject(x) &&
  typeof x.id === 'string' &&
  typeof x.line_number === 'number' &&
  Number.isInteger(x.line_number) &&
  isObject(x.inventory_item) &&
  typeof x.inventory_item.id === 'string' &&
  typeof x.inventory_item.sku === 'string' &&
  typeof x.inventory_item.name === 'string' &&
  // Decimal strings, as served (QR-1).
  typeof x.quantity === 'string' &&
  typeof x.quantity_fulfilled === 'string' &&
  typeof x.quantity_outstanding === 'string' &&
  typeof x.unit_price === 'string' &&
  // The line's own unit, required on the wire: a line without one fails the read, so no bare quantity can show.
  typeof x.unit_of_measure_code === 'string' &&
  isNullableString(x.archived_at);

/** What `ListSalesOrders` sends: the one place its query is built, for a page of rows and for the view's file (csv-export-design.md §3). */
export const salesOrdersQuery = (archived: boolean, page: PageRequest, segment?: SalesOrderSegment, fixed?: CustomerFilter) => pageQuery(archived, page, segment, fixed);

/**
 * `ListSalesOrders`: one page of a live segment (`status=<segment>`), or of the Archived view (`archived=true`), for a
 * search and a cursor. Every live read is given its segment by the list core (and the first one by the page), so the
 * unlisted "every live status" view is never read; the loader adds no default of its own. `tenant_has_rows` is required. `fixed` is
 * one customer's filter: a register opened for one customer passes it to every read, or it would show everyone's orders.
 */
export async function loadSalesOrders(read: Read, archived: boolean, page: PageRequest, signal?: AbortSignal, segment?: SalesOrderSegment, fixed?: CustomerFilter): Promise<SalesOrdersLoad> {
  const a = await read('ListSalesOrders', { query: salesOrdersQuery(archived, page, segment, fixed), signal });
  if (a.kind !== 'ok') return a;
  const body = a.body as { items?: unknown; next_cursor?: unknown; previous_cursor?: unknown; tenant_has_rows?: unknown } | null;
  const items = body?.items;
  if (!Array.isArray(items) || !items.every(isSalesOrder) || !isCursor(body?.next_cursor) || !isCursor(body?.previous_cursor) || typeof body?.tenant_has_rows !== 'boolean') {
    return { kind: 'server-error' };
  }
  return { kind: 'ok', items, nextCursor: body.next_cursor, previousCursor: body.previous_cursor, tenantHasRows: body.tenant_has_rows };
}

/**
 * `GetCustomer` for a filtered register's heading: the code, the name and whether they are archived, and nothing else of the customer. The rows can't supply them
 * (an empty list has none, and an older API's credit note names no customer).
 */
export async function loadSalesCustomerName(read: Read, id: string, signal?: AbortSignal): Promise<SalesCustomerNameLoad> {
  const a = await read('GetCustomer', { params: { id }, signal });
  if (a.kind !== 'ok') return a;
  const c = a.body;
  return isCustomer(c) && c.id === id && 'archived_at' in c && isNullableString(c.archived_at) ? { kind: 'ok', customer: { code: c.code, name: c.name, archived: c.archived_at !== null } } : { kind: 'server-error' };
}

/** `GetSalesOrder`: the order page's first read. */
export async function loadSalesOrder(read: Read, id: string, signal?: AbortSignal): Promise<SalesOrderLoad> {
  const a = await read('GetSalesOrder', { params: { id }, signal });
  if (a.kind !== 'ok') return a;
  return isSalesOrder(a.body) ? { kind: 'ok', order: a.body } : { kind: 'server-error' };
}

/**
 * `ListSalesOrderLines`: the order's LIVE lines, the whole set in one answer, in served order (line number). It sends the
 * order id and nothing else — no `archived`, no `limit`, no cursor. The read is bounded and whole (both cursors served
 * null, so there is no partial sentence, UX §3): a non-null cursor is a server error, never a silent cut. Each line carries
 * its own unit. The server's first read, every write's re-read, key 45's Retry and the lines section's Retry all read here.
 *
 * It takes the ORDER, not its id (BK-66): the answer carries that order's version, and a caller cannot hold an order whose
 * read has not finished, so the version is always from before these lines were read — never newer than what they show.
 */
export async function loadSalesOrderLines(read: Read, order: SalesOrder, signal?: AbortSignal): Promise<OrderLinesLoad> {
  const a = await read('ListSalesOrderLines', { params: { id: order.id }, signal });
  if (a.kind !== 'ok') return a;
  const body = a.body as { items?: unknown; next_cursor?: unknown } | null;
  const items = body?.items;
  if (!Array.isArray(items) || !items.every(isSalesOrderLine) || (body?.next_cursor !== undefined && body.next_cursor !== null)) return { kind: 'server-error' };
  return { kind: 'ok', lines: items, orderVersion: order.version };
}

/**
 * S-4b2: a live draft's DELETED lines (`ListSalesOrderLines?archived=true`), unpaged like the live read (a non-null cursor is a
 * server error), each with its own unit. Read only while the page shows Deleted lines (`canRestoreLine`, a live draft, the
 * live lines readable). A failure is the Deleted lines section's own failed state; it never throws the page.
 */
export async function loadDeletedSalesOrderLines(read: Read, orderId: string, signal?: AbortSignal): Promise<DeletedOrderLinesLoad> {
  const a = await read('ListSalesOrderLines', { params: { id: orderId }, query: new URLSearchParams({ archived: 'true' }), signal });
  if (a.kind !== 'ok') return a;
  const body = a.body as { items?: unknown; next_cursor?: unknown } | null;
  const items = body?.items;
  if (!Array.isArray(items) || !items.every(isSalesOrderLine) || (body?.next_cursor !== undefined && body.next_cursor !== null)) return { kind: 'server-error' };
  return { kind: 'ok', lines: items };
}

/**
 * The address names the view (IA TB-9): exactly `?archived=true` is the Archived view (and wins over a `status`, which the
 * address writer never writes beside it); otherwise `?status=` naming a served segment opens that segment, and anything
 * else opens the default one (Open).
 */
export function addressedSalesView(query: Readonly<Record<string, string | string[] | undefined>>): { archived: boolean; segment: SalesOrderSegment } {
  const archived = query.archived === 'true';
  const segment = !archived && isSalesOrderSegment(query.status) ? query.status : SALES_ORDER_SEGMENTS[0];
  return { archived, segment };
}

// ---- Sales S-3: the new sales order page's choice reads (sales-plan.md §1.3 R15/R16; s3-s2c-ux-copy.md Revision 1 — FINAL).
// Kept in this file, not a new one, so the sales lib keeps its five files. Each reads another family's operation through a
// narrow sales loader over the sales mirror (b4-architecture.md Revision 14 R14-1: a sales file never imports another family's
// lib/api type), and validates only the members the page reads.

/** A `PagedLoad<SalesCustomerChoice>` for the paged list core (structurally; `lib` imports nothing from `app`). */
export type SalesCustomerChoicesLoad =
  | { readonly kind: 'ok'; readonly items: SalesCustomerChoice[]; readonly nextCursor: string | null; readonly previousCursor: string | null; readonly tenantHasRows: boolean }
  | { readonly kind: ReadFailure };
/** The chosen customer's addresses, whole, shipping ones only, in served order. */
export type SalesShippingAddressesLoad = { readonly kind: 'ok'; readonly addresses: SalesCustomerAddress[] } | { readonly kind: ReadFailure };
/** The live warehouses, whole, in served order. */
export type SalesWarehouseChoicesLoad = { readonly kind: 'ok'; readonly warehouses: SalesWarehouseChoice[] } | { readonly kind: ReadFailure };

const isCustomerChoice = (x: unknown): x is SalesCustomerChoice =>
  isObject(x) && typeof x.id === 'string' && typeof x.code === 'string' && typeof x.name === 'string' && typeof x.currency_code === 'string' && isNullableString(x.archived_at);
const isCustomerAddress = (x: unknown): x is SalesCustomerAddress =>
  isObject(x) && typeof x.id === 'string' && typeof x.kind === 'string' && typeof x.line === 'string' && typeof x.city === 'string' && typeof x.postal_code === 'string' && typeof x.country_code === 'string';
const isWarehouseChoice = (x: unknown): x is SalesWarehouseChoice => isObject(x) && typeof x.id === 'string' && typeof x.code === 'string' && typeof x.name === 'string';

/** The one address kind the Ship to select offers (s3-s2c-ux-copy.md F-4: only shipping addresses). */
export const SHIPPING_KIND = 'shipping';

/**
 * `ListCustomers` for the create page's customer choice (the purchasing `loadSupplierChoices` shape): the LIVE view only,
 * one page for a search and a cursor, its query built only by `pageQuery(false, …)` — never `archived`, `limit`, `sort`,
 * at most one cursor, `q` as typed only when not empty. Each row must carry the five chosen members (the currency is the
 * one the order is sent with, PO D-6: never re-read), the answer both cursors and `tenant_has_rows`. Browser transport only
 * (the dialog opens on a press).
 */
export async function loadSalesCustomerChoices(read: Read, page: PageRequest, signal?: AbortSignal): Promise<SalesCustomerChoicesLoad> {
  const a = await read('ListCustomers', { query: pageQuery(false, page), signal });
  if (a.kind !== 'ok') return a;
  const body = a.body as { items?: unknown; next_cursor?: unknown; previous_cursor?: unknown; tenant_has_rows?: unknown } | null;
  const items = body?.items;
  if (!Array.isArray(items) || !items.every(isCustomerChoice) || !isCursor(body?.next_cursor) || !isCursor(body?.previous_cursor) || typeof body?.tenant_has_rows !== 'boolean') {
    return { kind: 'server-error' };
  }
  return { kind: 'ok', items: items.map(({ id, code, name, currency_code, archived_at }) => ({ id, code, name, currency_code, archived_at })), nextCursor: body.next_cursor, previousCursor: body.previous_cursor, tenantHasRows: body.tenant_has_rows };
}

/**
 * `ListCustomerAddresses` for the Ship to select: the chosen customer's whole set in one answer (it takes the id and nothing
 * else; both cursors are served null, so a non-null cursor is a server error, never a silent cut), filtered to shipping
 * addresses in served order. Browser transport (run after a choice, and once again after a 422 at `/ship_to_address_id`).
 */
export async function loadSalesShippingAddresses(read: Read, customerId: string, signal?: AbortSignal): Promise<SalesShippingAddressesLoad> {
  const a = await read('ListCustomerAddresses', { params: { id: customerId }, signal });
  if (a.kind !== 'ok') return a;
  const body = a.body as { items?: unknown; next_cursor?: unknown; previous_cursor?: unknown } | null;
  const items = body?.items;
  if (!Array.isArray(items) || !items.every(isCustomerAddress)) return { kind: 'server-error' };
  if ((body?.next_cursor !== undefined && body.next_cursor !== null) || (body?.previous_cursor !== undefined && body.previous_cursor !== null)) return { kind: 'server-error' };
  return { kind: 'ok', addresses: items.filter((x) => x.kind === SHIPPING_KIND).map(({ id, kind, line, city, postal_code, country_code }) => ({ id, kind, line, city, postal_code, country_code })) };
}

/**
 * `ListWarehouses` for the warehouse select: the LIVE view, whole (no query at all; the purchasing `loadWarehouseChoices`
 * shape). Run over the server transport on first render, the browser one for Retry and the re-read after a 422 at
 * `/warehouse_id`.
 */
export async function loadSalesWarehouseChoices(read: Read, signal?: AbortSignal): Promise<SalesWarehouseChoicesLoad> {
  const a = await read('ListWarehouses', { query: new URLSearchParams(), signal });
  if (a.kind !== 'ok') return a;
  const body = a.body as { items?: unknown } | null;
  const items = body?.items;
  if (!Array.isArray(items) || !items.every(isWarehouseChoice)) return { kind: 'server-error' };
  return { kind: 'ok', warehouses: items.map(({ id, code, name }) => ({ id, code, name })) };
}

// ---- Sales S-4b1: the new line's item choice (s4b-fe-lead-confirms.md Revision 1 — FINAL F-2 item 13) ----

/** A `PagedLoad<SalesItemChoice>` for the paged list core (structurally; `lib` imports nothing from `app`). */
export type SalesItemChoicesLoad =
  | { readonly kind: 'ok'; readonly items: SalesItemChoice[]; readonly nextCursor: string | null; readonly previousCursor: string | null; readonly tenantHasRows: boolean }
  | { readonly kind: ReadFailure };

const isItemChoice = (x: unknown): x is SalesItemChoice =>
  isObject(x) && typeof x.id === 'string' && typeof x.sku === 'string' && typeof x.name === 'string' && typeof x.unit_of_measure_code === 'string';

/**
 * `ListItems` for Add line's item choice (the `loadSalesCustomerChoices` shape): the LIVE view only, one page for a search and
 * a cursor, its query built only by `pageQuery(false, …)` — never `archived`, `limit`, `sort`, at most one cursor, `q` AS TYPED
 * (SKUs are matched as typed; never folded) only when not empty. Each row must carry the four members the dialog shows and the
 * line sends, the answer both cursors and `tenant_has_rows`; nothing else of an item is kept. Browser transport only (the
 * dialog opens on a press).
 */
export async function loadSalesItemChoices(read: Read, page: PageRequest, signal?: AbortSignal): Promise<SalesItemChoicesLoad> {
  const a = await read('ListItems', { query: pageQuery(false, page), signal });
  if (a.kind !== 'ok') return a;
  const body = a.body as { items?: unknown; next_cursor?: unknown; previous_cursor?: unknown; tenant_has_rows?: unknown } | null;
  const items = body?.items;
  if (!Array.isArray(items) || !items.every(isItemChoice) || !isCursor(body?.next_cursor) || !isCursor(body?.previous_cursor) || typeof body?.tenant_has_rows !== 'boolean') {
    return { kind: 'server-error' };
  }
  return { kind: 'ok', items: items.map(({ id, sku, name, unit_of_measure_code }) => ({ id, sku, name, unit_of_measure_code })), nextCursor: body.next_cursor, previousCursor: body.previous_cursor, tenantHasRows: body.tenant_has_rows };
}
