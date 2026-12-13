<?php

declare(strict_types=1);

namespace App\Modules\Inventory\ApiResource\State;

use App\Modules\Inventory\ApiResource\ItemResource;
use App\Modules\Inventory\Application\ItemWriter;
use App\Platform\Http\Bulk\BulkArchiveMember;

/**
 * **`inventory_item` in `CreateBulkArchival`** (G5-C2, 2026-10-22; design §5.2, D-12). `DeleteItem`'s own
 * {@see ItemWriter::archive()}, verbatim, like every other member. Until 2026-12-14 this was the one member that was not
 * (D-13: a bulk-only stock refusal in front of the single delete, which then archived a stocked item); since G-51's closing
 * work the single delete refuses a stocked item itself, so single and bulk are one rule. Lock order: ascending id (§5.3).
 */
final readonly class ItemBulkArchiveMember implements BulkArchiveMember
{
    public function __construct(private ItemWriter $writer)
    {
    }

    public function resource(): string
    {
        return 'inventory_item';
    }

    public function deleteResourceClass(): string
    {
        return ItemResource::class;
    }

    public function deleteOperationName(): string
    {
        return 'DeleteItem';
    }

    public function lockOrder(array $ids): array
    {
        return $ids;
    }

    public function archive(string $id): void
    {
        $this->writer->archive($id);
    }

    public function restoreOperationName(): string
    {
        return 'RestoreItem';
    }

    /** G5-C3 (2026-10-23): exactly what `RestoreItem`'s processor runs — one copy of every restore rule and collision translation. */
    public function restore(string $id): void
    {
        $this->writer->restore($id);
    }
}
