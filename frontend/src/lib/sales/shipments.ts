import type { Fulfilment, FulfilmentLine, SalesActorReference, SalesCustomerReference, SalesNamedReference } from '../api/sales';
import { pageQuery, type PageRequest, type Read, type ReadFailure } from '../bff/reads';

// Shipments F-1a (f1-fe-lead-design.md Revision 1 D-8): the shipments register's and the shipment page's reads, pure, over
// the transport they are given (b4-architecture.md Revision 14 R14-1: lib/sales imports nothing under lib/bff/server). A
// shipment surface (R15-3): it reaches no money (none is served) and names no pick operation. Rows cross to the client as
// `ShipmentRow`, never with their lines (RED L-8): the register shows a line count, and the shipment page reads its one
// shipment whole.

/** A register row as it crosses to the client: the shipment without its lines, plus their count. */
export type ShipmentRow = {
  readonly id: string;
  readonly fulfilment_number: string;
  readonly sales_order: { readonly id: string; readonly order_number: string };
  readonly shipped_at: string;
  readonly shipped_by: { readonly id: string; readonly display_name: string };
  /** `lines.length` of the served shipment: one row per order line and location (UX key 68 L-9), never a quantity. */
  readonly line_count: number;
  /** Null only when an older API served none (BK-53). */
  readonly customer: SalesCustomerReference | null;
  readonly warehouse: SalesNamedReference | null;
};

/** One page of shipments, structurally a `PagedLoad<ShipmentRow>` (lib imports nothing from app). */
export type ShipmentsLoad =
  | { readonly kind: 'ok'; readonly items: ShipmentRow[]; readonly nextCursor: string | null; readonly previousCursor: string | null; readonly tenantHasRows: boolean }
  | { readonly kind: ReadFailure };
export type ShipmentLoad = { readonly kind: 'ok'; readonly fulfilment: Fulfilment } | { readonly kind: ReadFailure };
/** Revision 10 R10-4: the one fixed filter a shipments list may carry (the order page's section: `sales_order_id`). */
export type ShipmentsFilter = { readonly name: 'sales_order_id'; readonly value: string };

const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object';
const isCursor = (x: unknown): x is string | null => x === null || typeof x === 'string';
const isActor = (x: unknown): x is SalesActorReference => isObject(x) && typeof x.id === 'string' && typeof x.display_name === 'string';

const isCustomer = (x: unknown): x is SalesCustomerReference => isObject(x) && typeof x.id === 'string' && typeof x.code === 'string' && typeof x.name === 'string';
const isNamed = (x: unknown): x is SalesNamedReference => isObject(x) && typeof x.id === 'string' && typeof x.name === 'string';

const isShipmentLine = (x: unknown): x is FulfilmentLine =>
  isObject(x) &&
  typeof x.id === 'string' &&
  isObject(x.sales_order_line) &&
  typeof x.sales_order_line.id === 'string' &&
  typeof x.sales_order_line.line_number === 'number' &&
  Number.isInteger(x.sales_order_line.line_number) &&
  isObject(x.inventory_item) &&
  typeof x.inventory_item.id === 'string' &&
  typeof x.inventory_item.sku === 'string' &&
  typeof x.inventory_item.name === 'string' &&
  // A decimal string, as served (QR-1).
  typeof x.quantity === 'string' &&
  isObject(x.storage_location) &&
  typeof x.storage_location.id === 'string' &&
  typeof x.storage_location.code === 'string' &&
  // The line's own unit: a line without it fails the read, so no quantity renders without its unit (R14-1, SEC C-2b).
  typeof x.unit_of_measure_code === 'string';

export const isFulfilment = (x: unknown): x is Fulfilment =>
  isObject(x) &&
  typeof x.id === 'string' &&
  typeof x.fulfilment_number === 'string' &&
  typeof x.shipped_at === 'string' &&
  isObject(x.sales_order) &&
  typeof x.sales_order.id === 'string' &&
  typeof x.sales_order.order_number === 'string' &&
  // Never null: a shipment always records who made it.
  isActor(x.shipped_by) &&
  Array.isArray(x.lines) &&
  x.lines.every(isShipmentLine) &&
  // An older API serves neither, and the shipment is still readable without them. Served, they must be whole.
  (x.customer === undefined || isCustomer(x.customer)) &&
  (x.warehouse === undefined || isNamed(x.warehouse));

/** The register's row: the served shipment's header, its customer and warehouse, and its line count. Nothing else crosses. */
export const toShipmentRow = (f: Fulfilment): ShipmentRow => ({
  id: f.id,
  fulfilment_number: f.fulfilment_number,
  sales_order: { id: f.sales_order.id, order_number: f.sales_order.order_number },
  shipped_at: f.shipped_at,
  shipped_by: { id: f.shipped_by.id, display_name: f.shipped_by.display_name },
  line_count: f.lines.length,
  customer: f.customer ? { id: f.customer.id, code: f.customer.code, name: f.customer.name } : null,
  warehouse: f.warehouse ? { id: f.warehouse.id, name: f.warehouse.name } : null,
});

/** What `ListFulfilments` sends: the one place its query is built, for a page of rows and for the view's file (csv-export-design.md §3). */
export const shipmentsQuery = (page: PageRequest, fixed?: ShipmentsFilter) => pageQuery(false, page, undefined, fixed);

/**
 * `ListFulfilments`: one page for a search and a cursor, its query built only by `pageQuery(false, page, undefined, fixed)`
 * (a shipment has no Archived view, so `archived` is never sent; R10-4: the order page's section passes `sales_order_id` as
 * its fixed filter, the register passes none). Never `limit`, never `sort`, at most one cursor, `q` only when not empty.
 * Served order: the register by shipment number, highest first; an order's shipments newest shipped first. Rows are mapped
 * to `ShipmentRow` here, before anything reaches a page.
 */
export async function loadShipments(read: Read, page: PageRequest, signal?: AbortSignal, fixed?: ShipmentsFilter): Promise<ShipmentsLoad> {
  const a = await read('ListFulfilments', { query: shipmentsQuery(page, fixed), signal });
  if (a.kind !== 'ok') return a;
  const body = a.body as { items?: unknown; next_cursor?: unknown; previous_cursor?: unknown; tenant_has_rows?: unknown } | null;
  const items = body?.items;
  if (!Array.isArray(items) || !items.every(isFulfilment) || !isCursor(body?.next_cursor) || !isCursor(body?.previous_cursor) || typeof body?.tenant_has_rows !== 'boolean') {
    return { kind: 'server-error' };
  }
  return { kind: 'ok', items: items.map(toShipmentRow), nextCursor: body.next_cursor, previousCursor: body.previous_cursor, tenantHasRows: body.tenant_has_rows };
}

/** `GetFulfilment`: the shipment page's one document read. */
export async function loadShipment(read: Read, id: string, signal?: AbortSignal): Promise<ShipmentLoad> {
  const a = await read('GetFulfilment', { params: { id }, signal });
  if (a.kind !== 'ok') return a;
  return isFulfilment(a.body) ? { kind: 'ok', fulfilment: a.body } : { kind: 'server-error' };
}

/**
 * The code of the location each of these shipped lines went out from, by the shipped line's id: nothing else of the shipment crosses to
 * the browser. Null when the shipment couldn't be read, whatever the reason. A line without a code is left out.
 */
export async function loadShippedFrom(read: Read, fulfilmentId: string, shippedLineIds: ReadonlySet<string>): Promise<Readonly<Record<string, string>> | null> {
  const a = await loadShipment(read, fulfilmentId).catch(() => null);
  if (a === null || a.kind !== 'ok') return null;
  return Object.fromEntries(a.fulfilment.lines.filter((l) => shippedLineIds.has(l.id) && l.storage_location.code !== '').map((l) => [l.id, l.storage_location.code]));
}
