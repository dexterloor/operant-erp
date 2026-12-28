<?php

declare(strict_types=1);

namespace App\Modules\Ai\Application;

use App\Modules\Ai\Application\Tool\DeclineReason;
use App\Modules\Ai\Application\Tool\ItemStock;
use App\Modules\Ai\Application\Tool\ItemsToReorder;
use App\Modules\Ai\Application\Tool\PurchaseDue;
use App\Modules\Ai\Application\Tool\PurchasesOnTheWay;
use App\Modules\Ai\Application\Tool\SalesToShip;
use App\Modules\Ai\Application\Tool\StockSummary;
use App\Modules\AuditLog\Application\Contract\AiPartOutcome;
use App\SharedKernel\Display\QuantityRendering;

/**
 * **Every sentence of an answer.** Pure: what was found and what the person may see go in, the wording comes out.
 *
 * Two rules decide the words:
 *  - **what is quoted is never a stored name**, so an answer can't confirm how a record is spelt. It is the model's copy of what the
 *    person typed, accepted only when it is in the question apart from capitals and spaces;
 *  - **what was not narrowed down is said**, in the headline and in the reading line. A model that drops a name the person typed
 *    would otherwise give the wider answer as if it were the narrow one.
 */
final class AskWording
{
    /** The screens an answer can lead to. The web app owns their addresses. */
    public const LINKS = ['overview', 'stock', 'items', 'purchase_orders', 'sales_orders', 'pick_queue'];

    /** The permissions that change an answer's words or its link. They decide nothing about what is read. */
    public const DEPENDS_ON = ['customer.view', 'fulfilment.create', 'storage_location.view', 'supplier.view', 'warehouse.view'];

    /** Permission => what the person can't see. Every code a lookup or a filter can need is here (`AskWordingTest`). */
    public const KINDS = [
        'customer.view' => 'customers',
        'forecast.view' => 'reorder suggestions',
        'inventory_item.view' => 'items',
        'purchase_order.view' => 'purchase orders',
        'sales_order.view' => 'sales orders',
        'stock_level.view' => 'stock',
        'supplier.view' => 'suppliers',
        'supplier_product.view' => 'supplier catalogues',
    ];

    /** Lookup => what it can tell, in the order it is said. */
    private const CAN = [
        ItemsToReorder::NAME => 'what needs reordering',
        ItemStock::NAME => 'how much of an item is on hand',
        PurchasesOnTheWay::NAME => 'what is on the way from suppliers',
        SalesToShip::NAME => 'which sales orders are still to ship',
    ];

    /**
     * In every answer that has any stock, and in the same words whatever that stock is: said only when it applies, it would tell
     * whoever asks what is in quarantine, and Ask never carries that (`RESIDUAL_GAPS.md` G-47).
     */
    private const STOCK_LINE = 'On hand counts everything, including any stock in quarantine or already promised on confirmed sales orders, so some of it may not be free to ship.';

    /**
     * @param list<string> $canAsk     the lookups this person can use ({@see AskAnswerer::open()})
     * @param list<string> $holds      which of {@see self::DEPENDS_ON} the person has
     * @param bool         $isOneOfTwo whether the question had another part
     */
    public function part(AskBlock $block, array $canAsk, array $holds, bool $isOneOfTwo): AskAnswerPart
    {
        $tool = $block->part->tool;
        $topic = null !== $tool && isset(self::CAN[$tool]) ? $tool : null;

        if (AiPartOutcome::Answered === $block->part->outcome || AiPartOutcome::NothingFound === $block->part->outcome) {
            return $this->looked($block, $topic ?? throw new \LogicException('Something else than a lookup was looked up.'), $holds);
        }

        $reason = DeclineReason::tryFrom($block->part->listedFilters['reason'] ?? '');
        // Only for the reader's own permission: it says nothing about what is waiting.
        $offersPicking = AskNotice::NotAllowed === $block->notice && 'sales_order.view' === $block->part->deniedPermission && \in_array('fulfilment.create', $holds, true);

        return new AskAnswerPart(
            $block->part->outcome,
            AiPartOutcome::NotCovered === $block->part->outcome ? null : $topic,
            match ($block->notice) {
                AskNotice::NotAllowed => \sprintf('You can\'t see %s, so I can\'t answer that%s.', self::KINDS[$block->part->deniedPermission ?? ''] ?? throw new \LogicException('A permission has no words for what it shows.'), $isOneOfTwo ? ' part' : ''),
                AskNotice::NameNotInQuestion => \sprintf('Which %s do you mean? Type its name or code in your question.', $block->about ?? 'item'),
                AskNotice::NotCovered => $this->declined($reason ?? DeclineReason::Other, $canAsk),
                AskNotice::OneOrTwoAtATime => 'I can answer one or two questions at a time. '.$this->can($canAsk),
                AskNotice::NotUnderstood => 'I didn\'t understand that. Try asking it another way.',
                default => throw new \LogicException('A topic that was not looked up needs a reason.'),
            },
            note: $offersPicking ? 'To see what to ship, open Orders to pick.' : null,
            link: $offersPicking ? 'pick_queue' : null,
        );
    }

    /**
     * The answer to a topic that was looked up, whether or not anything was found.
     *
     * @param list<string> $holds
     */
    private function looked(AskBlock $block, string $topic, array $holds): AskAnswerPart
    {
        $typed = $block->part->typedFilters;
        [$supplier, $customer, $item] = [$typed['supplier'] ?? null, $typed['customer'] ?? null, $typed['item'] ?? null];
        $due = PurchaseDue::from($block->part->listedFilters['due'] ?? PurchaseDue::Any->value);
        $total = $block->part->rowCount ?? 0;
        if (ItemStock::NAME === $topic && [] !== $block->rows && null === $block->stock) {
            throw new \LogicException('Stock is never answered without knowing whether to add its line.');
        }

        $nothing = match ($block->notice) {
            AskNotice::NoSupplierMatches => \sprintf('No supplier matches "%s". Check the spelling.', $supplier ?? ''),
            AskNotice::NoCustomerMatches => \sprintf('No customer matches "%s". Check the spelling.', $customer ?? ''),
            AskNotice::NoItemMatches => \sprintf('No item matches "%s". Check the spelling.', $item ?? ''),
            AskNotice::NothingMatches => [] !== $typed ? 'Nothing matches.' : match ($topic) {
                ItemsToReorder::NAME => 'Nothing needs reordering.',
                SalesToShip::NAME => 'No sales orders are waiting to be shipped.',
                default => $this->noPurchases($due),
            },
            default => null,
        };
        [$found, $readAs, $link] = match ($topic) {
            ItemsToReorder::NAME => [$this->reorderCount($total), $this->reorderReading($supplier), 'overview'],
            ItemStock::NAME => [null === $block->stock ? '' : $this->stockCount($block->stock, $item ?? ''), \sprintf('I read this as: stock on hand, item "%s".', $item ?? ''),
                // Without both, the stock screen shows stock by item only, and the Items page leads there.
                \in_array('storage_location.view', $holds, true) && \in_array('warehouse.view', $holds, true) ? 'stock' : 'items'],
            PurchasesOnTheWay::NAME => [$this->purchaseCount($due, $total, $this->purchaseScope($supplier, $item, \in_array('supplier.view', $holds, true))), $this->purchaseReading($due, $supplier, $item), 'purchase_orders'],
            default => [$this->salesCount($total, $this->salesScope($customer, $item, \in_array('customer.view', $holds, true))), \sprintf('I read this as: sales still to ship, %s, %s.', $this->named('customer', $customer), $this->named('item', $item)), 'sales_orders'],
        };

        return new AskAnswerPart(
            $block->part->outcome,
            $topic,
            ($nothing ?? $found).($block->part->cutOff ? \sprintf(' Showing %d of %s%s.', \count($block->rows), number_format($total), ItemStock::NAME === $topic ? ' lines' : '') : ''),
            $readAs,
            match (true) {
                true === $block->stock?->isAnyOnHand() => self::STOCK_LINE,
                ItemsToReorder::NAME === $topic && 0 === $total && null === $supplier => 'Items whose reorder point and reorder quantity are both 0 aren\'t counted.',
                null !== $block->hidden => 'supplier' === $block->hidden ? 'Suppliers aren\'t shown because you can\'t see them.' : 'Customers aren\'t shown because you can\'t see them.',
                default => null,
            },
            $total,
            $block->part->cutOff,
            $link,
            itemsToReorder: ItemsToReorder::NAME === $topic ? $block->rows : null,
            itemStock: ItemStock::NAME === $topic ? $block->rows : null,
            purchasesOnTheWay: PurchasesOnTheWay::NAME === $topic ? $block->rows : null,
            salesToShip: SalesToShip::NAME === $topic ? $block->rows : null,
        );
    }

    /** The figure is for one item only: the units of two items can differ, so theirs are never added together. */
    private function stockCount(StockSummary $stock, string $item): string
    {
        return match (true) {
            $stock->items > 1 => \sprintf('%s items match "%s".', number_format($stock->items), $item),
            !$stock->isAnyOnHand() => 'None on hand.',
            default => \sprintf('%s %s on hand, in %s.', QuantityRendering::render($stock->onHand), $stock->unit, 1 === $stock->warehouses ? '1 warehouse' : number_format($stock->warehouses).' warehouses'),
        };
    }

    private function salesCount(int $total, string $scope): string
    {
        return (1 === $total ? '1 sales order line is still to ship' : number_format($total).' sales order lines are still to ship').$scope.'.';
    }

    /** What the count was not narrowed down to. "To all customers" would read as if the goods went to everyone. */
    private function salesScope(?string $customer, ?string $item, bool $seesCustomers): string
    {
        return match (true) {
            null === $customer && null === $item => $seesCustomers ? ', for any customer and any item' : ', for any item',
            null === $item => ', for any item',
            null === $customer && $seesCustomers => ', for any customer',
            default => '',
        };
    }

    private function reorderCount(int $total): string
    {
        return 1 === $total ? '1 item needs reordering.' : number_format($total).' items need reordering.';
    }

    private function purchaseCount(PurchaseDue $due, int $total, string $scope): string
    {
        $one = 1 === $total;

        return ($one ? '1 purchase order line ' : number_format($total).' purchase order lines ').match ($due) {
            PurchaseDue::Any => $one ? 'is on the way' : 'are on the way',
            PurchaseDue::Late => $one ? 'is late' : 'are late',
            PurchaseDue::Next7Days => $one ? 'is expected in the next 7 days' : 'are expected in the next 7 days',
            PurchaseDue::NoDate => $one ? 'has no expected day' : 'have no expected day',
        }.$scope.'.';
    }

    private function noPurchases(PurchaseDue $due): string
    {
        return match ($due) {
            PurchaseDue::Any => 'No purchases are on the way.',
            PurchaseDue::Late => 'No purchases are late.',
            PurchaseDue::Next7Days => 'No purchases are expected in the next 7 days.',
            PurchaseDue::NoDate => 'No purchases on the way are missing an expected day.',
        };
    }

    /** What the count was not narrowed down to. A person who may not see suppliers isn't told that there are several. */
    private function purchaseScope(?string $supplier, ?string $item, bool $seesSuppliers): string
    {
        return match (true) {
            null === $supplier && null === $item => $seesSuppliers ? ', from all suppliers and for all items' : ', for all items',
            null === $item => ', for all items',
            null === $supplier && $seesSuppliers => ', from all suppliers',
            default => '',
        };
    }

    private function reorderReading(?string $supplier): string
    {
        return \sprintf('I read this as: items to reorder, %s.', $this->named('supplier', $supplier));
    }

    private function purchaseReading(PurchaseDue $due, ?string $supplier, ?string $item): string
    {
        return \sprintf('I read this as: purchases on the way, %s, %s, %s.', match ($due) {
            PurchaseDue::Any => 'any day',
            PurchaseDue::Late => 'late',
            PurchaseDue::Next7Days => 'expected in the next 7 days',
            PurchaseDue::NoDate => 'with no expected day',
        }, $this->named('supplier', $supplier), $this->named('item', $item));
    }

    private function named(string $what, ?string $typed): string
    {
        return null === $typed ? 'any '.$what : \sprintf('%s "%s"', $what, $typed);
    }

    /** @param list<string> $canAsk */
    private function declined(DeclineReason $reason, array $canAsk): string
    {
        return match ($reason) {
            DeclineReason::Forecast => 'I can\'t predict sales or when stock will run out. '.$this->can($canAsk),
            DeclineReason::Money => 'I can\'t answer questions about prices, costs or payments. '.$this->can($canAsk),
            DeclineReason::Change => 'I can only look things up. I can\'t create or change anything.',
            DeclineReason::Why => 'I can\'t say why something happened. '.$this->can($canAsk),
            DeclineReason::Other => 'I can\'t answer that. '.$this->can($canAsk),
        };
    }

    /**
     * Only what this person can really ask about.
     *
     * @param list<string> $canAsk
     */
    private function can(array $canAsk): string
    {
        $can = array_values(array_filter(self::CAN, static fn (string $lookup): bool => \in_array($lookup, $canAsk, true), \ARRAY_FILTER_USE_KEY));
        if ([] === $can) {
            return 'You can\'t see any of the records I answer from.';
        }
        $last = \count($can) - 1;

        return 'I can tell you '.(0 === $last ? '' : implode(', ', \array_slice($can, 0, $last)).' and ').$can[$last].'.';
    }
}
