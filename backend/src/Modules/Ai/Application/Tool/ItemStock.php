<?php

declare(strict_types=1);

namespace App\Modules\Ai\Application\Tool;

use App\Modules\Ai\Application\AiReadConnection;
use App\Modules\Ai\Application\AskNotice;
use App\Modules\Ai\Application\AskParameter;
use App\Modules\Ai\Application\AskRows;
use App\Modules\Ai\Application\AskStatement;
use App\Modules\Ai\Application\AskToolDefinition;
use App\Modules\Ai\Application\BoundValue;

/**
 * **How much of an item is on hand, and in which warehouses**: the stock screen's figures (`ListStockLevels`), added up for each
 * warehouse. They count stock that can't be picked, so they can differ from the reorder answer's, and
 * {@see \App\Modules\Ai\Application\AskWording} says so in every answer that has any.
 *
 * It gives totals by warehouse with no mark, also to people who can't list locations, which is a named exception
 * (`RESIDUAL_GAPS.md` G-47). It holds only while no storage location and no mark is returned, to anyone.
 */
final readonly class ItemStock
{
    public const NAME = 'item_stock';

    public function __construct(private AiReadConnection $data)
    {
    }

    public static function definition(): AskToolDefinition
    {
        return new AskToolDefinition(
            self::NAME,
            'How much of one item is in stock and in which warehouses. Use it when a question names an item and asks how many there are or where it is.',
            [AskParameter::typedAlways('item', "The item's name or code, exactly as the person typed it, without correcting the spelling.")],
            ['inventory_item.view', 'stock_level.view'],
            [AskStatement::ItemStock, AskStatement::FindItem],
        );
    }

    /**
     * Which item is meant is settled first, deleted ones included. The stock statement can't settle it: it gives no row for a deleted
     * item of which nothing is left, and trying the name without its "s" then would give another item's figure.
     */
    public function rows(#[BoundValue] string $item): AskRows
    {
        $known = TypedName::known($this->data, AskStatement::FindItem, 'item', $item);
        $found = null === $known ? [] : $this->data->rows(AskStatement::ItemStock, $known);
        if ([] === $found) {
            return new AskRows([], 0, AskNotice::NoItemMatches);
        }

        return new AskRows(array_map($this->row(...), $found), (int) $found[0]['matched'], AskNotice::Found, stock: new StockSummary(
            (int) $found[0]['items'],
            (int) $found[0]['warehouses'],
            (string) $found[0]['all_on_hand'],
            (string) $found[0]['unit_of_measure_code'],
        ));
    }

    /** @param array<string, mixed> $row */
    private function row(array $row): StockRow
    {
        return new StockRow(
            (string) $row['sku'],
            (string) $row['item_name'],
            (string) $row['unit_of_measure_code'],
            null === $row['warehouse'] ? null : (string) $row['warehouse'],
            (string) $row['on_hand'],
        );
    }
}
