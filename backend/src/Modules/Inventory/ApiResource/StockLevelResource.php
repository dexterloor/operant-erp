<?php

declare(strict_types=1);

namespace App\Modules\Inventory\ApiResource;

use App\Modules\Inventory\Application\StockItemRef;
use App\Modules\Inventory\Application\StockLevelView;
use App\Modules\Inventory\Application\StockLocationRef;
use App\Modules\Inventory\Application\StockPlaceStatus;
use App\Modules\Inventory\Application\StockWarehouseRef;
use App\SharedKernel\Reference\UnitsOfMeasure;
use Symfony\Component\Serializer\Attribute\SerializedName;

/**
 * **One stock row — `ListStockLevels`' item** (stock reads C1; `API.md` §4.4.3's StockLevel row; owner ruling Q1 of
 * 2026-10-14). On-hand in one bin, with its item and the item's current unit (BK-42), its bin, the bin's warehouse and the
 * row's `version`, then `place_status`: whether that place is in quarantine or archived. **No other stock figure:**
 * no `qty_reserved`, no `qty_available` (Q1; held by `OwedAmendmentTripwireTest::noResponseServesAnAvailableOrReservedStockFigure`).
 *
 * Not an `ApiResource` of its own: no §4.2 row reads one stock level, so API Platform mints no component for it and
 * `StockLevelCollection` publishes the item schema INLINE ({@see self::WIRE_SCHEMA}), held equal to this class's members by
 * `StockLevelReadTest::theWireSchemaIsTheResourcesOwnMembers` (the `InvoiceLineResource` precedent). `ResponseShapeTest`
 * finds it by the `<Resource>Resource` convention beside its envelope.
 *
 * `warehouse = {id, name}` is `SECURITY_MODEL.md` PC-9's fourth named exception, not a PC-15 reference (`SEC`, 2026-10-14).
 * `place_status` is three booleans, always present. It names no kind and no date, and it is not on `storage_location`, whose
 * shape the movement reads share. It is the last member, so the export's three new columns come after every older one.
 * `qty_on_hand` is numeric(19,6) as a string (S-12; `wire-scale.json`); `version` is an integer (ST-6's lock).
 */
final readonly class StockLevelResource
{
    /** The published item schema — the members below, nothing more. */
    public const WIRE_SCHEMA = [
        'type' => 'object',
        'required' => ['id', 'inventory_item', 'storage_location', 'warehouse', 'qty_on_hand', 'unit_of_measure_code', 'version', 'place_status'],
        'properties' => [
            'id' => ['type' => 'string', 'format' => 'uuid'],
            'inventory_item' => ['type' => 'object', 'required' => ['id', 'sku', 'name'], 'properties' => ['id' => ['type' => 'string', 'format' => 'uuid'], 'sku' => ['type' => 'string'], 'name' => ['type' => 'string']]],
            'storage_location' => ['type' => 'object', 'required' => ['id', 'code'], 'properties' => ['id' => ['type' => 'string', 'format' => 'uuid'], 'code' => ['type' => 'string']]],
            'warehouse' => ['type' => 'object', 'required' => ['id', 'name'], 'properties' => ['id' => ['type' => 'string', 'format' => 'uuid'], 'name' => ['type' => 'string']]],
            'qty_on_hand' => ['type' => 'string'],
            // BK-42: the item's current unit (PC-9's eleventh exception); beside the item reference, never inside it.
            'unit_of_measure_code' => ['type' => 'string', 'enum' => UnitsOfMeasure::CODES],
            'version' => ['type' => 'integer'],
            'place_status' => ['type' => 'object', 'required' => ['quarantine', 'location_archived', 'warehouse_archived'], 'properties' => ['quarantine' => ['type' => 'boolean'], 'location_archived' => ['type' => 'boolean'], 'warehouse_archived' => ['type' => 'boolean']]],
        ],
    ];

    public function __construct(
        public string $id,
        #[SerializedName('inventory_item')]
        public StockItemRef $inventoryItem,
        #[SerializedName('storage_location')]
        public StockLocationRef $storageLocation,
        public StockWarehouseRef $warehouse,
        #[SerializedName('qty_on_hand')]
        public string $qtyOnHand,
        #[SerializedName('unit_of_measure_code')]
        public string $unitOfMeasureCode,
        public int $version,
        #[SerializedName('place_status')]
        public StockPlaceStatus $placeStatus,
    ) {
    }

    public static function fromView(StockLevelView $view): self
    {
        return new self($view->id, $view->inventoryItem, $view->storageLocation, $view->warehouse, $view->qtyOnHand, $view->unitOfMeasureCode, $view->version, $view->placeStatus);
    }
}
