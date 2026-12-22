import type { ItemUnitRead, PickList, PickListBin, PickListLine, PickQueueEntry, SalesCustomerReference, SalesNamedReference } from '../api/sales';
import { isRecordId } from '../bff/paths';
import { pageQuery, type PageRequest, type Read, type ReadFailure } from '../bff/reads';

// The sales family's loaders (b4-architecture.md Revision 14 R14-1), pure and run over the server transport on first
// render and the browser one for every re-read. `ListPickQueueEntries` is PAGED (Revision 8 R8-1), served longest ago
// first, with no Archived view (Revision 10 R10-3), a search (sent as R14-2's `salesSearchSent`) and one optional fixed
// filter, the warehouse the address names (R10-4, R11-2). Two narrow reads of other families' operations live here:
// the warehouse links (`ListWarehouses`: id and name only) and, for the pages whose unit does not come from the line
// (invoice, sales return, credit note, and the order page), each line item's unit (`GetItem`: the unit only, SEC C-2a).
// The pick list, shipment and Record a return pages show the unit served on the line.
// Nothing here writes, keeps state between calls, or imports a server module: the page passes its transport in.

const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object';
const isCursor = (x: unknown): x is string | null => x === null || typeof x === 'string';
const isNamed = (x: unknown): x is SalesNamedReference => isObject(x) && typeof x.id === 'string' && typeof x.name === 'string';
/** The customer reference must carry its served `code` (S-2c F-4): without it a row would read "undefined — {name}". */
const isCustomer = (x: unknown): x is SalesCustomerReference => isObject(x) && typeof x.id === 'string' && typeof x.code === 'string' && typeof x.name === 'string';

export const isPickQueueEntry = (x: unknown): x is PickQueueEntry =>
  isObject(x) && typeof x.id === 'string' && typeof x.order_number === 'string' && typeof x.status === 'string' && typeof x.ordered_at === 'string' && isCustomer(x.customer) && isNamed(x.warehouse);

const isBin = (x: unknown): x is PickListBin =>
  isObject(x) && isObject(x.storage_location) && typeof x.storage_location.id === 'string' && typeof x.storage_location.code === 'string' && typeof x.qty_on_hand === 'string';
const isLine = (x: unknown): x is PickListLine =>
  isObject(x) &&
  isObject(x.sales_order_line) &&
  typeof x.sales_order_line.id === 'string' &&
  typeof x.sales_order_line.line_number === 'number' &&
  isObject(x.inventory_item) &&
  typeof x.inventory_item.id === 'string' &&
  typeof x.inventory_item.sku === 'string' &&
  typeof x.inventory_item.name === 'string' &&
  typeof x.quantity === 'string' &&
  typeof x.quantity_fulfilled === 'string' &&
  typeof x.quantity_outstanding === 'string' &&
  // The line's own unit: a line without it fails the read, so no quantity renders without its unit (R14-1, SEC C-2b).
  typeof x.unit_of_measure_code === 'string' &&
  Array.isArray(x.candidate_bins) &&
  x.candidate_bins.every(isBin);
export const isPickList = (x: unknown): x is PickList =>
  isObject(x) &&
  typeof x.id === 'string' &&
  typeof x.order_number === 'string' &&
  typeof x.status === 'string' &&
  isCustomer(x.customer) &&
  isNamed(x.warehouse) &&
  typeof x.ship_to_line === 'string' &&
  typeof x.ship_to_city === 'string' &&
  typeof x.ship_to_postal_code === 'string' &&
  typeof x.ship_to_country_code === 'string' &&
  Array.isArray(x.lines) &&
  x.lines.every(isLine);

/** One page of the queue, structurally a `PagedLoad<PickQueueEntry>` (lib imports nothing from app). */
export type PickQueueLoad =
  | { readonly kind: 'ok'; readonly items: PickQueueEntry[]; readonly nextCursor: string | null; readonly previousCursor: string | null; readonly tenantHasRows: boolean }
  | { readonly kind: ReadFailure };

/**
 * `ListPickQueueEntries`: one page for a cursor, its query built only by `pageQuery(false, page, undefined, filter)` — never
 * `archived`, `status`, `sort` or `limit`, at most one cursor, `q` only when not empty. The warehouse filter, when given,
 * rides on every request. `tenant_has_rows` is required: the ST-2c empty state comes from it, never from a second read
 * (SEC C-3c).
 */
export async function loadPickQueue(read: Read, page: PageRequest, signal?: AbortSignal, warehouseId?: string): Promise<PickQueueLoad> {
  const fixed = warehouseId !== undefined ? { name: 'warehouse_id', value: warehouseId } : undefined;
  const a = await read('ListPickQueueEntries', { query: pageQuery(false, page, undefined, fixed), signal });
  if (a.kind !== 'ok') return a;
  const body = a.body as { items?: unknown; next_cursor?: unknown; previous_cursor?: unknown; tenant_has_rows?: unknown } | null;
  const items = body?.items;
  if (!Array.isArray(items) || !items.every(isPickQueueEntry) || !isCursor(body?.next_cursor) || !isCursor(body?.previous_cursor) || typeof body?.tenant_has_rows !== 'boolean') {
    return { kind: 'server-error' };
  }
  return { kind: 'ok', items, nextCursor: body.next_cursor, previousCursor: body.previous_cursor, tenantHasRows: body.tenant_has_rows };
}

export type WarehouseLinksLoad = { readonly kind: 'ok'; readonly warehouses: SalesNamedReference[] } | { readonly kind: ReadFailure };

/**
 * `ListWarehouses`, the live view, the whole set in one answer (bounded, not paged): each warehouse's id and name only,
 * for the queue's warehouse links. Read only for a viewer who may (`warehouse.view`); an answer that says there is more is
 * not the whole set, so it is a server error.
 */
export async function loadWarehouseLinks(read: Read, signal?: AbortSignal): Promise<WarehouseLinksLoad> {
  const a = await read('ListWarehouses', { query: new URLSearchParams(), signal });
  if (a.kind !== 'ok') return a;
  const body = a.body as { items?: unknown; next_cursor?: unknown } | null;
  const items = body?.items;
  if (!Array.isArray(items) || !items.every(isNamed) || (body?.next_cursor !== undefined && body.next_cursor !== null)) return { kind: 'server-error' };
  return { kind: 'ok', warehouses: items.map(({ id, name }) => ({ id, name })) };
}

export type PickListLoad = { readonly kind: 'ok'; readonly list: PickList } | { readonly kind: ReadFailure };

/** `GetPickList`: the fulfil page's one main read, with the viewer's own session (SEC C-1b). */
export async function loadPickList(read: Read, id: string, signal?: AbortSignal): Promise<PickListLoad> {
  const a = await read('GetPickList', { params: { id }, signal });
  if (a.kind !== 'ok') return a;
  return isPickList(a.body) ? { kind: 'ok', list: a.body } : { kind: 'server-error' };
}

/** R14-1 "The unit join": at most this many `GetItem` reads in flight at once (ARCH TO CONFIRM the value). */
export const UNIT_READS_IN_FLIGHT = 8;

/** SEC C-2a: item id → unit code, and nothing else of the item. */
export type ItemUnits = Readonly<Record<string, string>>;
export type ItemUnitsLoad = { readonly kind: 'ok'; readonly units: ItemUnits } | { readonly kind: ReadFailure };

const isItemUnit = (x: unknown, id: string): x is ItemUnitRead => isObject(x) && x.id === id && typeof x.unit_of_measure_code === 'string';

/**
 * R14-1 "The unit join": `GetItem` once per DISTINCT item id, never once per line, at most `UNIT_READS_IN_FLIGHT` at once,
 * on the transport the page passes in (the viewer's own session). Every other `Item` field is dropped here (SEC C-2a). The
 * first failure is the answer (SEC C-2b: the page handles it like any page read; no other operation or credential is
 * tried, and no quantity is ever rendered without its unit). An answer naming another item is a server error.
 * Sales S-4b1 (FE-R20 (b)): an id already in `known` (the units the page holds from an earlier reading) is copied, not read
 * again, so a line write's re-read reads `GetItem` only for a new item. Only a `GetItem` answer ever fills `known`; a
 * dialog's unit never does (an item's unit cannot change once a sales line names it, BK-24).
 */
export async function loadItemUnits(read: Read, itemIds: readonly string[], signal?: AbortSignal, known: ItemUnits = {}): Promise<ItemUnitsLoad> {
  const wanted = [...new Set(itemIds)];
  if (!wanted.every(isRecordId)) return { kind: 'server-error' };
  const units: Record<string, string> = {};
  for (const id of wanted) if (Object.hasOwn(known, id)) units[id] = known[id]!;
  const ids = wanted.filter((id) => !Object.hasOwn(units, id));
  let failure: ReadFailure | null = null;
  let next = 0;
  const worker = async () => {
    while (failure === null && next < ids.length) {
      const id = ids[next++]!;
      const a = await read('GetItem', { params: { id }, signal });
      if (a.kind !== 'ok') failure ??= a.kind;
      else if (!isItemUnit(a.body, id)) failure ??= 'server-error';
      else units[id] = a.body.unit_of_measure_code;
    }
  };
  await Promise.all(Array.from({ length: ids.length < UNIT_READS_IN_FLIGHT ? ids.length : UNIT_READS_IN_FLIGHT }, worker));
  return failure !== null ? { kind: failure } : { kind: 'ok', units };
}

/** What the address names (R14-3; R11-2): all warehouses, one warehouse, or a value that may never be sent. */
export type AddressedWarehouse = { readonly kind: 'all' } | { readonly kind: 'one'; readonly id: string } | { readonly kind: 'invalid' };

/**
 * The queue's warehouse filter (`?warehouse_id=<uuid>`, the served name; R10-4 in R11-2's address shape, TB-9). Absent →
 * all warehouses. Exactly one value `isRecordId` accepts → that warehouse. Anything else — malformed, empty, repeated — is
 * `invalid`: no list read is sent, and the page shows the unknown-warehouse state.
 */
export function addressedWarehouse(query: Readonly<Record<string, string | string[] | undefined>>): AddressedWarehouse {
  const value = query.warehouse_id;
  if (value === undefined) return { kind: 'all' };
  if (typeof value === 'string' && isRecordId(value)) return { kind: 'one', id: value };
  return { kind: 'invalid' };
}
