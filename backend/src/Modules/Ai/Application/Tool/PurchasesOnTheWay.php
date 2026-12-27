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
use App\Platform\Security\RequestIdentity;

/**
 * **Goods ordered from suppliers that haven't all arrived**, one row for each order line with something outstanding. "Late" is an
 * expected day before today, both as UTC days, which is how the web app shows them.
 *
 * A person who may not see suppliers gets the same rows from a statement that doesn't mention suppliers.
 */
final readonly class PurchasesOnTheWay
{
    public const NAME = 'purchases_on_the_way';

    public function __construct(private AiReadConnection $data, private RequestIdentity $identity)
    {
    }

    public static function definition(): AskToolDefinition
    {
        return new AskToolDefinition(
            self::NAME,
            'Goods ordered from suppliers that have not all arrived yet, with the day they are expected. Use it for deliveries to us: what is coming, late, due soon or without an expected day.',
            [
                AskParameter::typed('supplier', "Only orders placed with this supplier. The supplier's name or code, exactly as the person typed it, without correcting the spelling. Leave this out when none is named.", 'supplier.view'),
                AskParameter::typed('item', "Only this item. The item's name or code, exactly as the person typed it, without correcting the spelling. Leave this out when none is named."),
                AskParameter::listedOrLeftOut('due', "Only purchases with this expected day. late: the expected day has passed. next_7_days: expected within the next 7 days, or 'this week'. no_date: no expected day has been set. Leave this out when the question doesn't limit the day.", PurchaseDue::Any, PurchaseDue::Late, PurchaseDue::Next7Days, PurchaseDue::NoDate),
            ],
            ['purchase_order.view'],
            [AskStatement::PurchaseLines, AskStatement::PurchaseLinesWithSupplier, AskStatement::FindSupplier, AskStatement::FindItem],
        );
    }

    public function rows(PurchaseDue $due, #[BoundValue] ?string $supplier = null, #[BoundValue] ?string $item = null): AskRows
    {
        $asker = $this->identity->authenticated();
        [$bySupplier, $byItem] = [TypedName::values('supplier', $supplier), TypedName::values('item', $item)];
        $found = $this->lines($due, $bySupplier, $byItem);
        // Nothing found: each name is looked up on its own, and a plural that no record has is tried without its "s". A person
        // who may not see items gets no second try on an item and is never told whether one exists.
        [$knownSupplier, $knownItem] = [$bySupplier, $byItem];
        if ([] === $found && null !== $supplier) {
            $knownSupplier = TypedName::known($this->data, AskStatement::FindSupplier, 'supplier', $supplier);
        }
        if ([] === $found && null !== $item && $asker->holds('inventory_item.view')) {
            $knownItem = TypedName::known($this->data, AskStatement::FindItem, 'item', $item);
        }
        if (null !== $knownSupplier && null !== $knownItem && [$knownSupplier, $knownItem] !== [$bySupplier, $byItem]) {
            $found = $this->lines($due, $knownSupplier, $knownItem);
        }

        return new AskRows(array_map($this->row(...), $found), (int) ($found[0]['matched'] ?? 0), match (true) {
            [] !== $found => AskNotice::Found,
            null === $knownSupplier => AskNotice::NoSupplierMatches,
            null === $knownItem => AskNotice::NoItemMatches,
            default => AskNotice::NothingMatches,
        }, [] === $found || $asker->holds('supplier.view') ? null : 'supplier');
    }

    /**
     * @param array<string, string|null> $supplier
     * @param array<string, string|null> $item
     *
     * @return list<array<string, mixed>>
     */
    private function lines(PurchaseDue $due, array $supplier, array $item): array
    {
        $values = ['due' => $due->value, ...$item];
        if ($this->identity->authenticated()->holds('supplier.view')) {
            return $this->data->rows(AskStatement::PurchaseLinesWithSupplier, [...$values, ...$supplier]);
        }
        if (null !== $supplier['supplier']) {
            throw new \LogicException('A supplier was asked for by a person who may not see suppliers.');
        }

        return $this->data->rows(AskStatement::PurchaseLines, $values);
    }

    /** @param array<string, mixed> $row */
    private function row(array $row): PurchaseRow
    {
        return new PurchaseRow(
            (string) $row['order_number'],
            (string) $row['status'],
            isset($row['supplier']) ? (string) $row['supplier'] : null,
            (string) $row['warehouse'],
            (string) $row['ordered_day'],
            null === $row['expected_day'] ? null : (string) $row['expected_day'],
            null === $row['days_late'] ? null : (int) $row['days_late'],
            (string) $row['sku'],
            (string) $row['item_name'],
            (string) $row['outstanding'],
            (string) $row['unit_of_measure_code'],
        );
    }
}
