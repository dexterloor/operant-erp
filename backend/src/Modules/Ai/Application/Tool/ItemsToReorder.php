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
use App\Modules\Analytics\Application\Contract\ReorderRule;

/**
 * **What to reorder, and how much**: the same items and figures as the reorder screen (`ListReorderSuggestions`), under the same
 * six permissions, without cost or currency. The items, the open orders and the arithmetic are the shared text and the shared
 * rule, so the two can differ only if this class puts them together wrongly (`ItemsToReorderTest` compares them).
 */
final readonly class ItemsToReorder
{
    public const NAME = 'items_to_reorder';

    public function __construct(private AiReadConnection $data)
    {
    }

    public static function definition(): AskToolDefinition
    {
        return new AskToolDefinition(
            self::NAME,
            'Items whose stock has fallen to their reorder point, with how much to buy. Use it for what to reorder, buy again or restock, and for what is running low.',
            [AskParameter::typed('supplier', "Only items normally bought from this supplier. The supplier's name or code, exactly as the person typed it, without correcting the spelling. Leave this out when none is named.")],
            ['forecast.view', 'inventory_item.view', 'purchase_order.view', 'stock_level.view', 'supplier.view', 'supplier_product.view'],
            [AskStatement::ManagedItems, AskStatement::OnOrder, AskStatement::PreferredSuppliers, AskStatement::FindSupplier],
        );
    }

    public function rows(#[BoundValue] ?string $supplier = null): AskRows
    {
        $due = $this->due();
        $typed = TypedName::values('supplier', $supplier);
        $rows = $this->withTerms($due, $typed);
        $known = [] === $rows && null !== $supplier ? TypedName::known($this->data, AskStatement::FindSupplier, 'supplier', $supplier) : $typed;
        if (null !== $known && $known !== $typed) {
            $rows = $this->withTerms($due, $known);
        }

        return new AskRows(\array_slice($rows, 0, AskRows::MAX_ROWS), \count($rows), match (true) {
            [] !== $rows => AskNotice::Found,
            null === $known => AskNotice::NoSupplierMatches,
            default => AskNotice::NothingMatches,
        });
    }

    /**
     * Every item at or below its reorder point, by SKU. Open orders are read first, as the screen's reader does.
     *
     * @return list<array{item: array<string, mixed>, on_hand: string, on_order: string}>
     */
    private function due(): array
    {
        $onOrder = array_column($this->data->rows(AskStatement::OnOrder), 'on_order', 'item');

        $due = [];
        foreach ($this->data->rows(AskStatement::ManagedItems) as $item) {
            $line = ['item' => $item, 'on_hand' => ReorderRule::quantity($item['on_hand']), 'on_order' => ReorderRule::quantity($onOrder[$item['id']] ?? null)];
            if (ReorderRule::isDue($line['on_hand'], $line['on_order'], (string) $item['reorder_point'])) {
                $due[] = $line;
            }
        }

        return $due;
    }

    /**
     * @param list<array{item: array<string, mixed>, on_hand: string, on_order: string}> $due
     * @param array<string, string|null>                                                 $supplier from {@see TypedName}
     *
     * @return list<ReorderRow> only those of the supplier, when one was asked for
     */
    private function withTerms(array $due, array $supplier): array
    {
        $supplierIds = array_filter(array_column(array_column($due, 'item'), 'supplier_id', 'id'), static fn (?string $id): bool => null !== $id);
        $terms = [] === $supplierIds ? [] : array_column($this->data->rows(AskStatement::PreferredSuppliers, [
            'item_ids' => '{'.implode(',', array_keys($supplierIds)).'}',
            'supplier_ids' => '{'.implode(',', $supplierIds).'}',
            ...$supplier,
        ]), null, 'item');

        $rows = [];
        foreach ($due as ['item' => $item, 'on_hand' => $onHand, 'on_order' => $onOrder]) {
            $term = $terms[$item['id']] ?? null;
            // An archived supplier is never suggested. The item still is: it needs stock.
            $live = null === $term || $term['archived'] ? null : $term;
            if (null !== $supplier['supplier'] && true !== ($live['asked_for'] ?? null)) {
                continue;
            }
            $rows[] = new ReorderRow(
                (string) $item['sku'],
                (string) $item['name'],
                (string) $item['unit_of_measure_code'],
                $onHand,
                $onOrder,
                ReorderRule::quantity($item['reorder_point']),
                ReorderRule::quantity($item['reorder_quantity']),
                ReorderRule::suggestedQuantity($onHand, $onOrder, (string) $item['reorder_point'], (string) $item['reorder_quantity'], $live['min_order_quantity'] ?? null),
                $live['supplier'] ?? null,
                $live['lead_time_days'] ?? null,
            );
        }

        return $rows;
    }
}
