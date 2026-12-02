import { isSalesOrderSegment, SALES_ORDER_SEGMENTS, type SalesActorReference, type SalesNamedReference, type SalesOrder, type SalesOrderLine, type SalesOrderSegment } from '../api/sales';
import { pageQuery, type PageRequest, type Read, type ReadFailure } from '../bff/reads';

// Sales S-2: the order loaders, kept apart from `load.ts` (fe-next-build recommendation Revision 1 — FINAL, L-1): the order
// pages' reads, which carry money, stay out of the file R14-4's money check covers as a whole, so the pick surfaces' check
// is unchanged. Pure, run over the server transport on first render and the browser one for every re-read (R14-1).
// `ListSalesOrders` is PAGED (Revision 8 R8-1) with named live segments (Revision 10 R10-1): its query is built only by
// `pageQuery(archived, page, segment)` — `status=<segment>` on a live read, `archived=true` and no `status` on an Archived
// one, never `limit`, at most one cursor, `q` only when not empty (sent as R14-2's `salesSearchSent` by the list) — and it
// never sends `sort` (each view's served default is the order; plan D-5) or `customer_id` (no S-2 screen sends it). Nothing
// here writes, keeps state between calls, or imports a server module: the page passes its transport in.

export type SalesOrdersLoad =
  | { readonly kind: 'ok'; readonly items: SalesOrder[]; readonly nextCursor: string | null; readonly previousCursor: string | null; readonly tenantHasRows: boolean }
  | { readonly kind: ReadFailure };
export type SalesOrderLoad = { readonly kind: 'ok'; readonly order: SalesOrder } | { readonly kind: ReadFailure };
/** The order's live lines, whole. The read is bounded (both cursors served null), so a non-null cursor is a server error. */
export type SalesOrderLinesLoad = { readonly kind: 'ok'; readonly lines: SalesOrderLine[] } | { readonly kind: ReadFailure };

const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object';
const isCursor = (x: unknown): x is string | null => x === null || typeof x === 'string';
const isNullableString = (x: unknown): x is string | null => x === null || typeof x === 'string';
const isNamed = (x: unknown): x is SalesNamedReference => isObject(x) && typeof x.id === 'string' && typeof x.name === 'string';
const isActor = (x: unknown): x is SalesActorReference => isObject(x) && typeof x.id === 'string' && typeof x.display_name === 'string';

export const isSalesOrder = (x: unknown): x is SalesOrder =>
  isObject(x) &&
  typeof x.id === 'string' &&
  typeof x.order_number === 'string' &&
  typeof x.status === 'string' &&
  isNamed(x.customer) &&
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
  isNullableString(x.archived_at);

/**
 * `ListSalesOrders`: one page of a live segment (`status=<segment>`), or of the Archived view (`archived=true`), for a
 * search and a cursor. Every live read is given its segment by the list core (and the first one by the page), so the
 * unlisted "every live status" view is never read; the loader adds no default of its own. `tenant_has_rows` is required.
 */
export async function loadSalesOrders(read: Read, archived: boolean, page: PageRequest, signal?: AbortSignal, segment?: SalesOrderSegment): Promise<SalesOrdersLoad> {
  const a = await read('ListSalesOrders', { query: pageQuery(archived, page, segment), signal });
  if (a.kind !== 'ok') return a;
  const body = a.body as { items?: unknown; next_cursor?: unknown; previous_cursor?: unknown; tenant_has_rows?: unknown } | null;
  const items = body?.items;
  if (!Array.isArray(items) || !items.every(isSalesOrder) || !isCursor(body?.next_cursor) || !isCursor(body?.previous_cursor) || typeof body?.tenant_has_rows !== 'boolean') {
    return { kind: 'server-error' };
  }
  return { kind: 'ok', items, nextCursor: body.next_cursor, previousCursor: body.previous_cursor, tenantHasRows: body.tenant_has_rows };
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
 * null, so there is no partial sentence, UX §3): a non-null cursor is a server error, never a silent cut.
 */
export async function loadSalesOrderLines(read: Read, orderId: string, signal?: AbortSignal): Promise<SalesOrderLinesLoad> {
  const a = await read('ListSalesOrderLines', { params: { id: orderId }, signal });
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
