<?php

declare(strict_types=1);

namespace App\Modules\Ai\Application;

use App\Modules\Ai\Application\Tool\DeclineReason;
use App\Modules\Ai\Application\Tool\ItemsToReorder;
use App\Modules\Ai\Application\Tool\PurchaseDue;
use App\Modules\Ai\Application\Tool\PurchasesOnTheWay;
use App\Modules\AuditLog\Application\Contract\AiPartOutcome;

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
    public const LINKS = ['overview', 'purchase_orders', 'pick_queue'];

    /** Permission => what the person can't see. Every code a lookup or a filter can need is here (`AskWordingTest`). */
    public const KINDS = [
        'forecast.view' => 'reorder suggestions',
        'inventory_item.view' => 'items',
        'purchase_order.view' => 'purchase orders',
        'stock_level.view' => 'stock',
        'supplier.view' => 'suppliers',
        'supplier_product.view' => 'supplier catalogues',
    ];

    /**
     * @param list<string> $canAsk        the lookups this person can use ({@see AskAnswerer::open()})
     * @param bool         $seesSuppliers whether the person may see suppliers
     * @param bool         $ships         whether the person may open Orders to pick
     * @param bool         $isOneOfTwo    whether the question had another part
     */
    public function part(AskBlock $block, array $canAsk, bool $seesSuppliers, bool $ships, bool $isOneOfTwo): AskAnswerPart
    {
        $tool = $block->part->tool;
        $topic = \in_array($tool, [ItemsToReorder::NAME, PurchasesOnTheWay::NAME], true) ? $tool : null;
        $supplier = $block->part->typedFilters['supplier'] ?? null;
        $item = $block->part->typedFilters['item'] ?? null;

        if (AiPartOutcome::Answered === $block->part->outcome || AiPartOutcome::NothingFound === $block->part->outcome) {
            $total = $block->part->rowCount ?? 0;
            $due = PurchaseDue::from($block->part->listedFilters['due'] ?? PurchaseDue::Any->value);
            $isReorder = ItemsToReorder::NAME === $topic;
            $nothing = match ($block->notice) {
                AskNotice::NoSupplierMatches => \sprintf('No supplier matches "%s". Check the spelling.', $supplier ?? ''),
                AskNotice::NoItemMatches => \sprintf('No item matches "%s". Check the spelling.', $item ?? ''),
                AskNotice::NothingMatches => null !== $supplier || null !== $item ? 'Nothing matches.' : ($isReorder ? 'Nothing needs reordering.' : $this->noPurchases($due)),
                default => null,
            };
            $answer = $nothing ?? ($isReorder ? $this->reorderCount($total) : $this->purchaseCount($due, $total, $this->scope($supplier, $item, $seesSuppliers)));

            return new AskAnswerPart(
                $block->part->outcome,
                $topic,
                $answer.($block->part->cutOff ? \sprintf(' Showing %d of %s.', \count($block->rows), number_format($total)) : ''),
                $isReorder ? $this->reorderReading($supplier) : $this->purchaseReading($due, $supplier, $item),
                match (true) {
                    $isReorder && 0 === $total && null === $supplier => 'Items whose reorder point and reorder quantity are both 0 aren\'t counted.',
                    $block->suppliersHidden => 'Suppliers aren\'t shown because you can\'t see them.',
                    default => null,
                },
                $total,
                $block->part->cutOff,
                $isReorder ? 'overview' : 'purchase_orders',
                $isReorder ? $block->rows : null,
                $isReorder ? null : $block->rows,
            );
        }

        $reason = DeclineReason::tryFrom($block->part->listedFilters['reason'] ?? '');
        $offersPicking = AskNotice::NotCovered === $block->notice && DeclineReason::Other === $reason && $ships;

        return new AskAnswerPart(
            $block->part->outcome,
            AiPartOutcome::NotCovered === $block->part->outcome ? null : $topic,
            match ($block->notice) {
                AskNotice::NotAllowed => \sprintf('You can\'t see %s, so I can\'t answer that%s.', self::KINDS[$block->part->deniedPermission ?? ''] ?? throw new \LogicException('A permission has no words for what it shows.'), $isOneOfTwo ? ' part' : ''),
                AskNotice::NameNotInQuestion => \sprintf('Which %s do you mean? Type its name or code in your question.', 'supplier' === $block->about ? 'supplier' : 'item'),
                AskNotice::NotCovered => $this->declined($reason ?? DeclineReason::Other, $canAsk),
                AskNotice::OneOrTwoAtATime => 'I can answer one or two questions at a time. '.$this->can($canAsk),
                AskNotice::NotUnderstood => 'I didn\'t understand that. Try asking it another way.',
                default => throw new \LogicException('A topic that was not looked up needs a reason.'),
            },
            note: $offersPicking ? 'If you want to see what to ship, open Orders to pick.' : null,
            link: $offersPicking ? 'pick_queue' : null,
        );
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
    private function scope(?string $supplier, ?string $item, bool $seesSuppliers): string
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
        $reorder = \in_array(ItemsToReorder::NAME, $canAsk, true);
        $purchases = \in_array(PurchasesOnTheWay::NAME, $canAsk, true);

        return match (true) {
            $reorder && $purchases => 'I can tell you what needs reordering and what is on the way from suppliers.',
            $reorder => 'I can tell you what needs reordering.',
            $purchases => 'I can tell you what is on the way from suppliers.',
            default => 'You can\'t see the records I answer from: reorder suggestions and purchase orders.',
        };
    }
}
