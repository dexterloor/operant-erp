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
 * **Goods on confirmed sales orders that haven't all been shipped**, one row for each order line with something left, oldest order
 * first. It needs `sales_order.view`: the picking screens' permissions don't open it, and it doesn't read through them.
 *
 * A person who may not see customers gets the same rows from a statement that doesn't mention customers.
 */
final readonly class SalesToShip
{
    public const NAME = 'sales_to_ship';

    public function __construct(private AiReadConnection $data, private RequestIdentity $identity)
    {
    }

    public static function definition(): AskToolDefinition
    {
        return new AskToolDefinition(
            self::NAME,
            'Goods that customers have ordered and we have not shipped yet. Use it for what still has to be shipped, to whom.',
            [
                AskParameter::typed('customer', "Only orders from this customer. The customer's name or code, exactly as the person typed it, without correcting the spelling. Leave this out when none is named.", 'customer.view'),
                AskParameter::typed('item', "Only this item. The item's name or code, exactly as the person typed it, without correcting the spelling. Leave this out when none is named."),
            ],
            ['sales_order.view'],
            [AskStatement::SalesLines, AskStatement::SalesLinesWithCustomer, AskStatement::FindCustomer, AskStatement::FindItem],
        );
    }

    public function rows(#[BoundValue] ?string $customer = null, #[BoundValue] ?string $item = null): AskRows
    {
        $asker = $this->identity->authenticated();
        [$byCustomer, $byItem] = [TypedName::values('customer', $customer), TypedName::values('item', $item)];
        $found = $this->lines($byCustomer, $byItem);
        // As for purchases: each name on its own, and nothing about items to a person who may not see them.
        [$knownCustomer, $knownItem] = [$byCustomer, $byItem];
        if ([] === $found && null !== $customer) {
            $knownCustomer = TypedName::known($this->data, AskStatement::FindCustomer, 'customer', $customer);
        }
        if ([] === $found && null !== $item && $asker->holds('inventory_item.view')) {
            $knownItem = TypedName::known($this->data, AskStatement::FindItem, 'item', $item);
        }
        if (null !== $knownCustomer && null !== $knownItem && [$knownCustomer, $knownItem] !== [$byCustomer, $byItem]) {
            $found = $this->lines($knownCustomer, $knownItem);
        }

        return new AskRows(array_map($this->row(...), $found), (int) ($found[0]['matched'] ?? 0), match (true) {
            [] !== $found => AskNotice::Found,
            null === $knownCustomer => AskNotice::NoCustomerMatches,
            null === $knownItem => AskNotice::NoItemMatches,
            default => AskNotice::NothingMatches,
        }, [] === $found || $asker->holds('customer.view') ? null : 'customer');
    }

    /**
     * @param array<string, string|null> $customer
     * @param array<string, string|null> $item
     *
     * @return list<array<string, mixed>>
     */
    private function lines(array $customer, array $item): array
    {
        if ($this->identity->authenticated()->holds('customer.view')) {
            return $this->data->rows(AskStatement::SalesLinesWithCustomer, [...$item, ...$customer]);
        }
        if (null !== $customer['customer']) {
            throw new \LogicException('A customer was asked for by a person who may not see customers.');
        }

        return $this->data->rows(AskStatement::SalesLines, $item);
    }

    /** @param array<string, mixed> $row */
    private function row(array $row): SalesRow
    {
        return new SalesRow(
            (string) $row['order_number'],
            (string) $row['status'],
            isset($row['customer_code']) ? (string) $row['customer_code'] : null,
            isset($row['customer']) ? (string) $row['customer'] : null,
            (string) $row['warehouse'],
            (string) $row['sku'],
            (string) $row['item_name'],
            (string) $row['outstanding'],
            (string) $row['unit_of_measure_code'],
        );
    }
}
