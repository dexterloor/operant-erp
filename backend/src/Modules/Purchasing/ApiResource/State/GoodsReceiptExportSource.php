<?php

declare(strict_types=1);

namespace App\Modules\Purchasing\ApiResource\State;

use App\Modules\Purchasing\ApiResource\GoodsReceiptCollection;
use App\Modules\Purchasing\ApiResource\GoodsReceiptResource;
use App\Modules\Purchasing\Application\GoodsReceiptReader;
use App\Platform\Http\Export\ExportSource;
use App\Platform\Http\Export\ExportedRows;

/**
 * `CreateExport`'s `goods_receipt` source: `ListGoodsReceipts`' current view (G6-C1).
 *
 * The parse is the list's own ({@see GoodsReceiptCollectionProvider::criteriaFrom()}) with the cap as the page size;
 * the read is the list's reader ({@see GoodsReceiptReader::each()}): at most `cap` rows, and whether the view holds more
 * (the `LIMIT cap + 1` row, design §6.4), the lines read in batches as the rows are walked (BK-73). `purchase_order_id` and `q`, and the order's view by receipt time, are the list's.
 */
final readonly class GoodsReceiptExportSource implements ExportSource
{
    public function __construct(private GoodsReceiptReader $reader)
    {
    }

    public function resource(): string
    {
        return 'goods_receipt';
    }

    public function listResourceClass(): string
    {
        return GoodsReceiptCollection::class;
    }

    public function listOperationName(): string
    {
        return 'ListGoodsReceipts';
    }

    public function rowClass(): string
    {
        return GoodsReceiptResource::class;
    }

    public function prepare(array $filters, int $cap): \Closure
    {
        $criteria = GoodsReceiptCollectionProvider::criteriaFrom($filters, $cap);

        return function () use ($criteria): ExportedRows {
            [$views, $overCap] = $this->reader->each($criteria);

            return new ExportedRows((static function () use ($views): \Generator {
                foreach ($views as $view) {
                    yield GoodsReceiptResource::fromView($view);
                }
            })(), $overCap);
        };
    }
}
