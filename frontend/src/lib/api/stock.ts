// Hand-mirrored from `backend/src/Modules/Inventory/ApiResource/StockMovementResource.php` (served schema `StockMovement`
// and its two inline references in `contracts/openapi.json`). Checked both ways by C-1 (`test/contract/wireParity.test.ts`;
// names only). This file imports nothing (A-18; Revision 11 R11-1). Wire field names stay snake_case, as served. Stock
// ST-1 (stock-plan.md §1.1) mirrors the one shape the movement pages read. Stock ST-3a-1 adds Record count's body and the
// refusal rules it branches on.
// Stock ST-2 (stock-st2-plan.md §4) adds a stock-on-hand row (`StockLevel`, served inline in its collection; mirrored
// from `StockLevelResource.php`). This file never names the stock read: its importers include the movement pages (G-47).

/** `StockMovement.inventory_item` (served inline): the item that moved, by id, SKU and name. No unit (owner Q-A). */
export interface StockMovementItemReference {
  id: string;
  sku: string;
  name: string;
}

/**
 * `StockMovement.storage_location` (served inline): the location the stock moved into or out of, by id and code. No
 * warehouse and no kind are served, and a code is unique only within its warehouse (stock-plan.md §2.7).
 */
export interface StockMovementLocationReference {
  id: string;
  code: string;
}

/**
 * `GetStockMovement` / `ListStockMovements` item. `quantity` is a signed decimal string (scale 6, never zero), never a
 * number (QR-1; rendered by `renderSignedQuantity`). `reason` and `source_type` are plain strings: no enum is served, so
 * every comparison of them lives in `lib/stock/source.ts` and `copy/stock.ts`, with a fallback that never shows the raw
 * value. `source_id` is served bare (stock-reads N-2) and is never shown as text. Each movement carries its item's unit (BK-41).
 */
export interface StockMovement {
  id: string;
  quantity: string;
  occurred_at: string;
  reason: string;
  source_type: string | null;
  source_id: string | null;
  inventory_item: StockMovementItemReference;
  storage_location: StockMovementLocationReference;
  /** The item's current unit code, served on every movement beside the item reference, never inside it (BK-41). */
  unit_of_measure_code: string;
}

/** A stock-on-hand row's `inventory_item` (served inline): the item stored, by id, SKU and name. No unit on the reference; the row carries it (BK-42). */
export interface StockLevelItemReference {
  id: string;
  sku: string;
  name: string;
}

/**
 * A stock-on-hand row's `storage_location` (served inline): the location, by id and code, the same shape a movement's
 * location has. Whether it is in quarantine or archived is on the row, in `place_status`.
 */
export interface StockLevelLocationReference {
  id: string;
  code: string;
}

/** A stock-on-hand row's `warehouse` (served inline): by id and name only. No code; whether it is archived is in `place_status`. */
export interface StockLevelWarehouseReference {
  id: string;
  name: string;
}

/** Why stock in a row's place can't be picked: its location is a quarantine location, is archived, or is in an archived warehouse. All false: it can be. */
export interface StockLevelPlaceStatus {
  quarantine: boolean;
  location_archived: boolean;
  warehouse_archived: boolean;
}

/**
 * A stock-on-hand row: what is physically in one location for one item. `qty_on_hand` is a decimal string (scale 6),
 * never a number (QR-1; rendered by `renderQuantity`), never "available". The row carries its item's unit (BK-42).
 */
export interface StockLevel {
  id: string;
  inventory_item: StockLevelItemReference;
  storage_location: StockLevelLocationReference;
  warehouse: StockLevelWarehouseReference;
  qty_on_hand: string;
  /** The item's current unit code, served on every stock-on-hand row beside the item reference, never inside it (BK-42). */
  unit_of_measure_code: string;
  version: number;
  /** On every row, whoever reads it. */
  place_status: StockLevelPlaceStatus;
}

/**
 * Record count's body (`CreateStockAdjustmentInput.php`): one item counted in one location. `counted_quantity` is what is
 * there, as a decimal string, never the difference. `version` is the one read with the figure it was counted against, and
 * null where the location shows no row for the item; it must always be sent. `note` says why the stock is corrected.
 */
export interface CreateStockAdjustmentInput {
  inventory_item_id: string;
  storage_location_id: string;
  counted_quantity: string;
  version: number | null;
  note: string;
}

/**
 * The rules a count is refused with (`StockAdjuster.php`), chosen by rule, never by the served text. `matches` is an outcome
 * rather than a failure. The two owner-only rules leave the form usable; the three archived ones end it.
 */
export const STOCK_COUNT_REFUSAL = {
  matches: 'stock_level.count_matches_on_hand',
  countDownNeedsOwner: 'stock_level.count_down_needs_owner',
  heldItemNeedsOwner: 'stock_level.held_item_needs_owner',
  itemArchived: 'inventory_item.is_archived',
  warehouseArchived: 'warehouse.is_archived',
  locationArchived: 'storage_location.is_archived',
} as const;

/**
 * Move's body (`CreateStockTransferInput.php`, stock ST-3c): one item from one location to another, in one quantity.
 * `quantity` is the typed decimal string, never a number. `note` is optional; absent, null and blank are one value.
 */
export interface CreateStockTransferInput {
  inventory_item_id: string;
  source_storage_location_id: string;
  destination_storage_location_id: string;
  quantity: string;
  note: string | null;
}

/**
 * The rules a move is refused with (`StockTransferrer.php`), chosen by rule, never by the served text. The archived rules
 * name the side only in words, so the code never tells the source from the destination.
 */
export const STOCK_MOVE_REFUSAL = {
  itemArchived: 'inventory_item.is_archived',
  warehouseArchived: 'warehouse.is_archived',
  locationArchived: 'storage_location.is_archived',
  releaseNeedsOwner: 'stock_level.release_needs_owner',
  shortage: 'stock_level.on_hand_covers_the_transfer',
  overflow: 'stock_level.on_hand_fits',
} as const;
