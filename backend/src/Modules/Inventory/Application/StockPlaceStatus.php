<?php

declare(strict_types=1);

namespace App\Modules\Inventory\Application;

use Symfony\Component\Serializer\Attribute\SerializedName;

/**
 * What keeps a stock row's place from being picked: the location is a quarantine location, the location is archived, or its
 * warehouse is. All three are false exactly when {@see Contract\PickableStockSql::WHERE} accepts the location. It is a member
 * of the stock row and never of {@see StockLocationRef}, because the movement reads share that reference.
 */
final readonly class StockPlaceStatus
{
    public function __construct(
        public bool $quarantine,
        #[SerializedName('location_archived')]
        public bool $locationArchived,
        #[SerializedName('warehouse_archived')]
        public bool $warehouseArchived,
    ) {
    }
}
