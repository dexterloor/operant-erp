<?php

declare(strict_types=1);

namespace App\Modules\Inventory\Application\Contract;

/**
 * **What stock can be picked, as SQL over a `stock_level sl` row** (owner ruling R2: a live location of a live warehouse whose
 * kind is not {@see PickableStock::NEVER_PICKABLE_KIND}). Written once, here. The pick read, the reorder read and Ask's reorder
 * tool are all built from it: Ask reads on its own login, so it can share the text and not the reader. The joined tables belong
 * to `Modules\Warehouses`, which is the known cross-module read (`ARCHITECTURE.md` A-2).
 */
final class PickableStockSql
{
    /** The bin and its warehouse, joined to a `stock_level sl` row by tenant and id. */
    public const FROM = <<<'SQL'
        JOIN storage_location loc ON loc.tenant_id = sl.tenant_id AND loc.id = sl.storage_location_id
        JOIN warehouse w ON w.tenant_id = loc.tenant_id AND w.id = loc.warehouse_id
        SQL;

    public const WHERE = "w.deleted_at IS NULL AND loc.deleted_at IS NULL AND loc.kind <> '".PickableStock::NEVER_PICKABLE_KIND."'";
}
