import { isPurchaseOrderSegment, PURCHASE_ORDER_SEGMENTS, type ActorReference, type GoodsReceipt, type GoodsReceiptLine, type NamedReference, type PurchaseOrder, type PurchaseOrderLine, type PurchaseOrderSegment } from '../api/purchasing';
import type { Supplier, SupplierProduct } from '../api/suppliers';
import type { StorageLocation, Warehouse } from '../api/warehouses';
import { pageQuery, type PageRequest, type Read, type ReadFailure } from '../bff/reads';

// The purchasing family's loaders (the lib/suppliers/load.ts shape; b4-architecture.md Revision 10 R10-2: one family
// for `/purchase-orders` and, from GR-1, `/goods-receipts`): pure, run over the server transport on first render and the
// browser one for every re-read. GR-1 adds `loadReceipts` (paged, no Archived view, one optional fixed filter — Revision
// 10 R10-3, R10-4) and `loadReceipt`. `ListPurchaseOrders` is PAGED (Revision 8 R8-1) with named live segments (Revision 10
// R10-1): its query is built only by `pageQuery(archived, page, segment)` — `status=<segment>` on a live read,
// `archived=true` and no `status` on an Archived one, never `limit`, at most one cursor, `q` as typed only when not
// empty — and it never sends `sort` (each segment's served default is the order; purchase-orders-plan.md §0).
// `supplier_id` is sent only by the register opened for one supplier, on every read it makes. Held by behaviour, not by type: `test/wired/purchase-orders-list.test.tsx` drives
// this loader and asserts each request it sends.

export type PurchaseOrdersLoad =
  | { readonly kind: 'ok'; readonly items: PurchaseOrder[]; readonly nextCursor: string | null; readonly previousCursor: string | null; readonly tenantHasRows: boolean }
  | { readonly kind: ReadFailure };
export type PurchaseOrderLoad = { readonly kind: 'ok'; readonly order: PurchaseOrder } | { readonly kind: ReadFailure };
/** `nextCursor` is served null always (a bounded list); a non-null one shows the section's partial notice, never a silent cut. */
export type DeletedLinesLoad = { readonly kind: 'ok'; readonly lines: PurchaseOrderLine[]; readonly nextCursor: string | null } | { readonly kind: ReadFailure };
/** The live lines, with `orderVersion`: the version of the order they were read after (BK-40), set by `loadLines` alone. */
export type LinesLoad = { readonly kind: 'ok'; readonly lines: PurchaseOrderLine[]; readonly nextCursor: string | null; readonly orderVersion: number } | { readonly kind: ReadFailure };

/** One supplier's purchase orders only: the filter a supplier's register is read with. */
export interface SupplierFilter {
  readonly name: 'supplier_id';
  readonly value: string;
}
export const supplierFilter = (id: string): SupplierFilter => ({ name: 'supplier_id', value: id });

/** The supplier a filtered register is for, by what its heading shows; or why it couldn't be read. */
export interface PurchasingSupplierName {
  readonly code: string;
  readonly name: string;
  readonly archived: boolean;
}
/** The one supplier a register is for (`?supplier_id=`); `supplier` is null when the name can't be shown. */
export interface SupplierParty {
  readonly id: string;
  readonly supplier: PurchasingSupplierName | null;
}
export type PurchasingSupplierNameLoad = { readonly kind: 'ok'; readonly supplier: PurchasingSupplierName } | { readonly kind: ReadFailure };

const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object';
const isCursor = (x: unknown): x is string | null => x === null || typeof x === 'string';
const isNullableString = (x: unknown): x is string | null => x === null || typeof x === 'string';
const isNamed = (x: unknown): x is NamedReference => isObject(x) && typeof x.id === 'string' && typeof x.name === 'string';
const isActor = (x: unknown): x is ActorReference => isObject(x) && typeof x.id === 'string' && typeof x.display_name === 'string';

export const isPurchaseOrder = (x: unknown): x is PurchaseOrder =>
  isObject(x) &&
  typeof x.id === 'string' &&
  typeof x.order_number === 'string' &&
  typeof x.status === 'string' &&
  isNamed(x.supplier) &&
  isNamed(x.warehouse) &&
  typeof x.currency_code === 'string' &&
  // A decimal string, as served; a number here is a malformed body (QR-1: never a double).
  typeof x.total_amount === 'string' &&
  isNullableString(x.ordered_at) &&
  isNullableString(x.expected_at) &&
  (x.created_by === null || isActor(x.created_by)) &&
  isNullableString(x.archived_at);

export const isPurchaseOrderLine = (x: unknown): x is PurchaseOrderLine =>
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
  typeof x.quantity_received === 'string' &&
  typeof x.quantity_outstanding === 'string' &&
  typeof x.unit_cost === 'string' &&
  isNullableString(x.archived_at);

/** What `ListPurchaseOrders` sends: the one place its query is built, for a page of rows and for the view's file (csv-export-design.md §3). */
export const purchaseOrdersQuery = (archived: boolean, page: PageRequest, segment?: PurchaseOrderSegment, fixed?: SupplierFilter) => pageQuery(archived, page, segment, fixed);

/**
 * `ListPurchaseOrders`: one page of a live segment (`status=<segment>`), or of the Archived view (`archived=true`), for a
 * search and a cursor. Every live read is given its segment by the list core (and the first one by the page), so the
 * unlisted "every live status" view (no `status`) is never read (IA TB-4 has none); the loader adds no default of its
 * own, so a caller that forgets the segment is seen on the wire. `tenant_has_rows` is required, as for suppliers. `fixed` is
 * the one supplier a filtered register is for; it is never sent with `archived=true`, which the server refuses.
 */
export async function loadPurchaseOrders(read: Read, archived: boolean, page: PageRequest, signal?: AbortSignal, segment?: PurchaseOrderSegment, fixed?: SupplierFilter): Promise<PurchaseOrdersLoad> {
  const a = await read('ListPurchaseOrders', { query: purchaseOrdersQuery(archived, page, segment, fixed), signal });
  if (a.kind !== 'ok') return a;
  const body = a.body as { items?: unknown; next_cursor?: unknown; previous_cursor?: unknown; tenant_has_rows?: unknown } | null;
  const items = body?.items;
  if (!Array.isArray(items) || !items.every(isPurchaseOrder) || !isCursor(body?.next_cursor) || !isCursor(body?.previous_cursor) || typeof body?.tenant_has_rows !== 'boolean') {
    return { kind: 'server-error' };
  }
  return { kind: 'ok', items, nextCursor: body.next_cursor, previousCursor: body.previous_cursor, tenantHasRows: body.tenant_has_rows };
}

/** `GetSupplier` for a filtered register's heading: the code, the name and whether they are archived, and nothing else of the supplier (an empty list has no row to take them from, and a row has no code). */
export async function loadPurchasingSupplierName(read: Read, id: string, signal?: AbortSignal): Promise<PurchasingSupplierNameLoad> {
  const a = await read('GetSupplier', { params: { id }, signal });
  if (a.kind !== 'ok') return a;
  const s = a.body;
  return isNamed(s) && s.id === id && 'code' in s && typeof s.code === 'string' && 'archived_at' in s && isNullableString(s.archived_at)
    ? { kind: 'ok', supplier: { code: s.code, name: s.name, archived: s.archived_at !== null } }
    : { kind: 'server-error' };
}

/** `GetPurchaseOrder`: the order page's first read. */
export async function loadPurchaseOrder(read: Read, id: string, signal?: AbortSignal): Promise<PurchaseOrderLoad> {
  const a = await read('GetPurchaseOrder', { params: { id }, signal });
  if (a.kind !== 'ok') return a;
  return isPurchaseOrder(a.body) ? { kind: 'ok', order: a.body } : { kind: 'server-error' };
}

/**
 * `ListPurchaseOrderLines`: the order's LIVE lines, the whole set in one answer, in served order (line number). It sends
 * the order id and nothing else — no `archived`, no `limit`, no cursor — and reports the answer's `next_cursor`, so a
 * later paging change shows the section's partial notice instead of truncating silently.
 *
 * It takes the ORDER, not its id (BK-40): the answer carries that order's version, and a caller cannot hold an order whose
 * read has not finished, so the version is always from before these lines were read — never newer than what they show.
 */
export async function loadLines(read: Read, order: PurchaseOrder, signal?: AbortSignal): Promise<LinesLoad> {
  const a = await read('ListPurchaseOrderLines', { params: { id: order.id }, signal });
  if (a.kind !== 'ok') return a;
  const body = a.body as { items?: unknown; next_cursor?: unknown } | null;
  const items = body?.items;
  if (!Array.isArray(items) || !items.every(isPurchaseOrderLine) || !isCursor(body?.next_cursor)) return { kind: 'server-error' };
  return { kind: 'ok', lines: items, nextCursor: body.next_cursor, orderVersion: order.version };
}

/**
 * `ListPurchaseOrderLines?archived=true` (PO-9): the draft's DELETED lines — those deleted on their own (a deleted draft is not
 * read: its page shows no lines, po-2-progress.md D-1) — the whole set in one answer, in served order. It sends `archived=true`
 * and nothing else (no `limit`, no cursor) and reports the answer's `next_cursor` as `loadLines` does.
 */
export async function loadDeletedLines(read: Read, orderId: string, signal?: AbortSignal): Promise<DeletedLinesLoad> {
  const a = await read('ListPurchaseOrderLines', { params: { id: orderId }, query: new URLSearchParams({ archived: 'true' }), signal });
  if (a.kind !== 'ok') return a;
  const body = a.body as { items?: unknown; next_cursor?: unknown } | null;
  const items = body?.items;
  if (!Array.isArray(items) || !items.every(isPurchaseOrderLine) || !isCursor(body?.next_cursor)) return { kind: 'server-error' };
  return { kind: 'ok', lines: items, nextCursor: body.next_cursor };
}

/** GR-1: one page of goods receipts (`ListGoodsReceipts`), structurally a `PagedLoad<GoodsReceipt>` (lib imports nothing from app). */
export type ReceiptsLoad =
  | { readonly kind: 'ok'; readonly items: GoodsReceipt[]; readonly nextCursor: string | null; readonly previousCursor: string | null; readonly tenantHasRows: boolean }
  | { readonly kind: ReadFailure };
export type ReceiptLoad = { readonly kind: 'ok'; readonly receipt: GoodsReceipt } | { readonly kind: ReadFailure };
/** Revision 10 R10-4: the one fixed filter a receipts list may carry (the order page's section: `purchase_order_id`). */
export type ReceiptsFilter = { readonly name: 'purchase_order_id'; readonly value: string };

const isReceiptLine = (x: unknown): x is GoodsReceiptLine =>
  isObject(x) &&
  typeof x.id === 'string' &&
  isObject(x.purchase_order_line) &&
  typeof x.purchase_order_line.id === 'string' &&
  typeof x.purchase_order_line.line_number === 'number' &&
  Number.isInteger(x.purchase_order_line.line_number) &&
  isObject(x.inventory_item) &&
  typeof x.inventory_item.id === 'string' &&
  typeof x.inventory_item.sku === 'string' &&
  typeof x.inventory_item.name === 'string' &&
  // A decimal string, as served (QR-1).
  typeof x.quantity === 'string' &&
  isObject(x.storage_location) &&
  typeof x.storage_location.id === 'string' &&
  typeof x.storage_location.code === 'string';

export const isGoodsReceipt = (x: unknown): x is GoodsReceipt =>
  isObject(x) &&
  typeof x.id === 'string' &&
  typeof x.receipt_number === 'string' &&
  typeof x.received_at === 'string' &&
  isObject(x.purchase_order) &&
  typeof x.purchase_order.id === 'string' &&
  typeof x.purchase_order.order_number === 'string' &&
  (x.received_by === null || isActor(x.received_by)) &&
  Array.isArray(x.lines) &&
  x.lines.every(isReceiptLine);

/** What `ListGoodsReceipts` sends: the one place its query is built, for a page of rows and for the view's file (csv-export-design.md §3). */
export const receiptsQuery = (page: PageRequest, fixed?: ReceiptsFilter) => pageQuery(false, page, undefined, fixed);

/**
 * `ListGoodsReceipts` (GR-1): one page for a search and a cursor, its query built only by `pageQuery(false, page,
 * undefined, fixed)` (final RED L-7; Revision 10 R10-3: a receipt has no Archived view, so `archived` is never sent; R10-4:
 * the order page's section passes `purchase_order_id` as its fixed filter, the register passes none). Never `limit`, never
 * `sort`, at most one cursor, `q` as typed only when not empty. Served order: the register newest receipt number first, an
 * order's receipts newest received first (`GoodsReceiptReader`). `tenant_has_rows` is required, as for the other lists.
 */
export async function loadReceipts(read: Read, page: PageRequest, signal?: AbortSignal, fixed?: ReceiptsFilter): Promise<ReceiptsLoad> {
  const a = await read('ListGoodsReceipts', { query: receiptsQuery(page, fixed), signal });
  if (a.kind !== 'ok') return a;
  const body = a.body as { items?: unknown; next_cursor?: unknown; previous_cursor?: unknown; tenant_has_rows?: unknown } | null;
  const items = body?.items;
  if (!Array.isArray(items) || !items.every(isGoodsReceipt) || !isCursor(body?.next_cursor) || !isCursor(body?.previous_cursor) || typeof body?.tenant_has_rows !== 'boolean') {
    return { kind: 'server-error' };
  }
  return { kind: 'ok', items, nextCursor: body.next_cursor, previousCursor: body.previous_cursor, tenantHasRows: body.tenant_has_rows };
}

/** `GetGoodsReceipt` (GR-1): the receipt page's one read. */
export async function loadReceipt(read: Read, id: string, signal?: AbortSignal): Promise<ReceiptLoad> {
  const a = await read('GetGoodsReceipt', { params: { id }, signal });
  if (a.kind !== 'ok') return a;
  return isGoodsReceipt(a.body) ? { kind: 'ok', receipt: a.body } : { kind: 'server-error' };
}

/**
 * The address names the view (IA TB-9): exactly `?archived=true` is the Archived view (and wins over a `status`, which the
 * address writer never writes beside it); otherwise `?status=` naming a served segment other than the default opens that
 * segment, and anything else opens the default one (Open).
 */
export function addressedView(query: Readonly<Record<string, string | string[] | undefined>>): { archived: boolean; segment: PurchaseOrderSegment } {
  const archived = query.archived === 'true';
  const segment = !archived && isPurchaseOrderSegment(query.status) ? query.status : PURCHASE_ORDER_SEGMENTS[0];
  return { archived, segment };
}


/**
 * PO-3: one row of the create page's supplier choice list (purchase-orders-plan.md Revision 0 §4 PO-3). A `Pick` of the
 * mirrored `Supplier` — never a hand-written projection — so C-1's check of `Supplier` holds it (the suppliers M-7 rule
 * for `ItemChoice`). `currency_code` is what the new order is sent in (PO D-5 (a)).
 */
export type SupplierChoice = Pick<Supplier, 'id' | 'code' | 'name' | 'currency_code' | 'archived_at'>;
/** A `PagedLoad<SupplierChoice>` for the paged list core (structurally; `lib` imports nothing from `app`). */
export type SupplierChoicesLoad =
  | { readonly kind: 'ok'; readonly items: SupplierChoice[]; readonly nextCursor: string | null; readonly previousCursor: string | null; readonly tenantHasRows: boolean }
  | { readonly kind: ReadFailure };

const isSupplierChoice = (x: unknown): x is SupplierChoice =>
  isObject(x) && typeof x.id === 'string' && typeof x.code === 'string' && typeof x.name === 'string' && typeof x.currency_code === 'string' && isNullableString(x.archived_at);

/**
 * `ListSuppliers` for the create page's supplier choice (the `loadItemChoices` shape, suppliers-final-red.md M-3/M-4): the
 * LIVE view only, one page for a search and a cursor, its query built only by `pageQuery(false, …)` — never `archived`,
 * `limit`, `sort` or `status`, at most one cursor, `q` as typed only when not empty. Each row must carry the five chosen
 * members, the answer both cursors and `tenant_has_rows` (without it a workspace whose suppliers are all archived would
 * read "No suppliers yet."). Run over the browser transport only (the dialog opens on a press).
 */
export async function loadSupplierChoices(read: Read, page: PageRequest, signal?: AbortSignal): Promise<SupplierChoicesLoad> {
  const a = await read('ListSuppliers', { query: pageQuery(false, page), signal });
  if (a.kind !== 'ok') return a;
  const body = a.body as { items?: unknown; next_cursor?: unknown; previous_cursor?: unknown; tenant_has_rows?: unknown } | null;
  const items = body?.items;
  if (!Array.isArray(items) || !items.every(isSupplierChoice) || !isCursor(body?.next_cursor) || !isCursor(body?.previous_cursor) || typeof body?.tenant_has_rows !== 'boolean') {
    return { kind: 'server-error' };
  }
  return { kind: 'ok', items, nextCursor: body.next_cursor, previousCursor: body.previous_cursor, tenantHasRows: body.tenant_has_rows };
}

/** The supplier an order is started for from the reorder suggestions: what the choice list would have given for them. */
export type OrderSupplierLoad = { readonly kind: 'ok'; readonly supplier: SupplierChoice } | { readonly kind: ReadFailure };

/** `GetSupplier` for an order started from the reorder suggestions: the choice list's five members, the currency among them. */
export async function loadOrderSupplier(read: Read, id: string, signal?: AbortSignal): Promise<OrderSupplierLoad> {
  const a = await read('GetSupplier', { params: { id }, signal });
  if (a.kind !== 'ok') return a;
  const s = a.body;
  if (!isSupplierChoice(s) || s.id !== id) return { kind: 'server-error' };
  return { kind: 'ok', supplier: { id: s.id, code: s.code, name: s.name, currency_code: s.currency_code, archived_at: s.archived_at } };
}

/** How many of a supplier's drafts are looked into before an order is started: the newest ones. */
const DRAFTS_READ = 5;
/** One draft order an item is already on. */
export type DraftReference = Pick<PurchaseOrder, 'id' | 'order_number'>;
export type SupplierDraftsLoad =
  /** `newest` are the drafts to look into; `more` says the supplier has others. */
  { readonly kind: 'ok'; readonly newest: readonly PurchaseOrder[]; readonly more: boolean } | { readonly kind: ReadFailure };

/**
 * One supplier's draft orders: the first page of their Draft list (lowest order number first), and the newest of it. Drafts
 * don't count as on order, so an item on one is still suggested.
 */
export async function loadSupplierDrafts(read: Read, supplierId: string, signal?: AbortSignal): Promise<SupplierDraftsLoad> {
  const list = await loadPurchaseOrders(read, false, { q: '', cursor: null }, signal, 'draft', supplierFilter(supplierId));
  if (list.kind !== 'ok') return list;
  return { kind: 'ok', newest: list.items.slice(-DRAFTS_READ), more: list.items.length > DRAFTS_READ || list.nextCursor !== null };
}

/** Which of these drafts each item is on, by item id. `complete` is false when any draft's lines weren't read whole. */
export type DraftedItemsLoad = { readonly kind: 'ok'; readonly onDrafts: ReadonlyMap<string, readonly DraftReference[]>; readonly complete: boolean } | { readonly kind: 'session-ended' };

export async function loadDraftedItems(read: Read, drafts: readonly PurchaseOrder[], signal?: AbortSignal): Promise<DraftedItemsLoad> {
  const answers = await Promise.all(drafts.map(async (order) => ({ order, lines: await loadLines(read, order, signal) })));
  const onDrafts = new Map<string, DraftReference[]>();
  let complete = true;
  for (const { order, lines } of answers) {
    if (lines.kind === 'session-ended') return { kind: 'session-ended' };
    if (lines.kind !== 'ok') {
      complete = false;
      continue;
    }
    if (lines.nextCursor !== null) complete = false;
    // Two lines of one draft can hold the same item: the draft is named once.
    for (const id of new Set(lines.lines.map((l) => l.inventory_item.id))) onDrafts.set(id, [...(onDrafts.get(id) ?? []), { id: order.id, order_number: order.order_number }]);
  }
  return { kind: 'ok', onDrafts, complete };
}

/** PO-3: one option of the create page's warehouse select (Revision 10 R10-5): a `Pick` of the mirrored `Warehouse`. */
export type WarehouseChoice = Pick<Warehouse, 'id' | 'code' | 'name'>;
export type WarehouseChoicesLoad = { readonly kind: 'ok'; readonly warehouses: WarehouseChoice[] } | { readonly kind: ReadFailure };

const isWarehouseChoice = (x: unknown): x is WarehouseChoice => isObject(x) && typeof x.id === 'string' && typeof x.code === 'string' && typeof x.name === 'string';

/**
 * `ListWarehouses` for the create page's Deliver to select (plan §2.4): the LIVE view, the whole set in one answer (the
 * read is not paged), in served order. It sends no query at all — never `archived`, never `q` — so an archived warehouse is
 * never offered. Run over the server transport on first render, the browser one for the field's Retry.
 */
export async function loadWarehouseChoices(read: Read, signal?: AbortSignal): Promise<WarehouseChoicesLoad> {
  const a = await read('ListWarehouses', { query: new URLSearchParams(), signal });
  if (a.kind !== 'ok') return a;
  const body = a.body as { items?: unknown } | null;
  const items = body?.items;
  if (!Array.isArray(items) || !items.every(isWarehouseChoice)) return { kind: 'server-error' };
  return { kind: 'ok', warehouses: items.map(({ id, code, name }) => ({ id, code, name })) };
}

/**
 * PO-5: one option of the new line row's Item select (purchase-orders-plan.md §2.3, Revision 0 §4 PO-5): the mirrored
 * `SupplierProduct` less the four members the row never reads — never a hand-written projection — so C-1's check of
 * `SupplierProduct` holds it (an `Omit`, not a `Pick`: the G-3 scan reads the item reference's member name as a typed
 * resource key; a member added to `SupplierProduct` then fails the loader's projection below, at the typecheck). The item
 * reference is the option's value and label (`{sku} — {name}`); the unit is shown beside Quantity; the cost and its currency
 * decide D-7's prefill (only when the entry's currency is the order's). An archived item's entry is never an option, so
 * `item_archived` is read by the loader alone; `archivedLeftOut` is true when it left one out.
 */
export type CatalogueChoice = Omit<SupplierProduct, 'supplier_sku' | 'lead_time_days' | 'minimum_order_quantity' | 'item_archived'>;
export type CatalogueChoicesLoad = { readonly kind: 'ok'; readonly entries: CatalogueChoice[]; readonly archivedLeftOut?: boolean } | { readonly kind: ReadFailure };

const isCatalogueEntry = (x: unknown): x is CatalogueChoice & Pick<SupplierProduct, 'item_archived'> =>
  isObject(x) &&
  typeof x.id === 'string' &&
  isObject(x.inventory_item) &&
  typeof x.inventory_item.id === 'string' &&
  typeof x.inventory_item.sku === 'string' &&
  typeof x.inventory_item.name === 'string' &&
  // A decimal string, as served (QR-1); prefilled untrimmed (PO D-7).
  typeof x.unit_cost === 'string' &&
  typeof x.currency_code === 'string' &&
  typeof x.unit_of_measure_code === 'string' &&
  (x.item_archived === undefined || typeof x.item_archived === 'boolean');

/**
 * `ListSupplierProducts` for the new line row's Item (plan Revision 0 §4 PO-5: `loadCatalogue`'s validation, re-implemented
 * here over the contract's `SupplierProduct`, not imported — R9-4 stays withdrawn): the order's supplier's whole catalogue
 * in one answer (G-42), in served order (supplier SKU), less the entries whose item is archived (BK-38): the server refuses a
 * line for one, so it isn't offered. An older API marks none; such an entry is then offered and refused, as before. It sends the supplier id and nothing else. Each entry must carry the
 * five chosen members; the members beyond them are not read, so they are not checked here. A non-null `next_cursor` is never
 * served today; the row offers the entries it was given. Run over the server transport on first render, the browser one for
 * the row's Retry and its re-read after L1 / H-2.
 */
export async function loadCatalogueChoices(read: Read, supplierId: string, signal?: AbortSignal): Promise<CatalogueChoicesLoad> {
  const a = await read('ListSupplierProducts', { params: { id: supplierId }, signal });
  if (a.kind !== 'ok') return a;
  const body = a.body as { items?: unknown } | null;
  const items = body?.items;
  if (!Array.isArray(items) || !items.every(isCatalogueEntry)) return { kind: 'server-error' };
  const live = items.filter((e) => e.item_archived !== true);
  return { kind: 'ok', archivedLeftOut: live.length < items.length, entries: live.map(({ id, inventory_item, unit_cost, currency_code, unit_of_measure_code }) => ({ id, inventory_item: { id: inventory_item.id, sku: inventory_item.sku, name: inventory_item.name }, unit_cost, currency_code, unit_of_measure_code })) };
}

/** GR-2: one option of a receive row's Location select — a live location of the order's warehouse (code + kind). */
export type LocationChoice = Pick<StorageLocation, 'id' | 'code' | 'kind'>;
export type LocationChoicesLoad = { readonly kind: 'ok'; readonly locations: LocationChoice[] } | { readonly kind: ReadFailure };

const isLocationChoice = (x: unknown): x is LocationChoice => isObject(x) && typeof x.id === 'string' && typeof x.code === 'string' && typeof x.kind === 'string';

/**
 * `ListStorageLocations` for the receive page's Location selects (plan §2.6): the order's warehouse's LIVE view, the whole
 * set in one answer, in served order (code). It sends no query at all — never `archived` — so an archived location is
 * never offered. Run over the server transport on first render, the browser one after a location refusal (R2).
 */
export async function loadLocationChoices(read: Read, warehouseId: string, signal?: AbortSignal): Promise<LocationChoicesLoad> {
  const a = await read('ListStorageLocations', { params: { id: warehouseId }, query: new URLSearchParams(), signal });
  if (a.kind !== 'ok') return a;
  const body = a.body as { items?: unknown; next_cursor?: unknown } | null;
  const items = body?.items;
  // gr-2-red.md L-2: the read is whole (not paged); an answer that says there is more is not the whole set.
  if (!Array.isArray(items) || !items.every(isLocationChoice) || (body?.next_cursor !== undefined && body.next_cursor !== null)) return { kind: 'server-error' };
  return { kind: 'ok', locations: items.map(({ id, code, kind }) => ({ id, code, kind })) };
}
