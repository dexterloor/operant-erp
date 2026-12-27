<?php

declare(strict_types=1);

namespace App\Tests\Ask;

use App\Modules\Ai\ApiResource\AssistantResource;
use App\Modules\Ai\Application\AskAnswerPart;
use App\Modules\Ai\Application\AskBlock;
use App\Modules\Ai\Application\AskNotice;
use App\Modules\Ai\Application\AskTools;
use App\Modules\Ai\Application\AskWording;
use App\Modules\Ai\Application\Tool\PurchaseRow;
use App\Modules\Ai\Application\Tool\StockRow;
use App\Modules\Ai\Application\Tool\StockSummary;
use App\Modules\AuditLog\Application\Contract\AiPartOutcome;
use App\Modules\AuditLog\Application\Contract\AiQuestionPart;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Test;
use PHPUnit\Framework\TestCase;

/**
 * **Every sentence Ask says, as a literal.**
 *
 * *Mutations:* leave out "any item" or "any day"; leave out what the count was not narrowed to; say "Nothing needs reordering."
 * without its note → red.
 */
final class AskWordingTest extends TestCase
{
    private const BOTH = ['items_to_reorder', 'purchases_on_the_way'];

    /** Word for word, because it is what stands between a total and a wrong promise (`RESIDUAL_GAPS.md` G-47). */
    public const STOCK_LINE = 'On hand counts everything, including any stock in quarantine or already promised on confirmed sales orders, so some of it may not be free to ship.';

    /** @return iterable<string, array{string, int, string}> */
    public static function counts(): iterable
    {
        $ends = [
            'any' => [' is on the way, from all suppliers and for all items.', ' are on the way, from all suppliers and for all items.', 'No purchases are on the way.'],
            'late' => [' is late, from all suppliers and for all items.', ' are late, from all suppliers and for all items.', 'No purchases are late.'],
            'next_7_days' => [' is expected in the next 7 days, from all suppliers and for all items.', ' are expected in the next 7 days, from all suppliers and for all items.', 'No purchases are expected in the next 7 days.'],
            'no_date' => [' has no expected day, from all suppliers and for all items.', ' have no expected day, from all suppliers and for all items.', 'No purchases on the way are missing an expected day.'],
        ];
        foreach ($ends as $due => [$one, $many, $none]) {
            yield $due.', one' => [$due, 1, '1 purchase order line'.$one];
            yield $due.', many' => [$due, 1234, '1,234 purchase order lines'.$many];
            yield $due.', none' => [$due, 0, $none];
        }
    }

    #[Test]
    #[DataProvider('counts')]
    public function purchasesAreCounted(string $due, int $total, string $sentence): void
    {
        self::assertSame($sentence, $this->looked('purchases_on_the_way', $total, ['due' => $due])->answer);
    }

    #[Test]
    public function itemsToReorderAreCounted(): void
    {
        self::assertSame('1 item needs reordering.', $this->looked('items_to_reorder', 1)->answer);
        self::assertSame('7 items need reordering.', $this->looked('items_to_reorder', 7)->answer);

        $none = $this->looked('items_to_reorder', 0);
        self::assertSame(['Nothing needs reordering.', 'Items whose reorder point and reorder quantity are both 0 aren\'t counted.', 'overview', []], [$none->answer, $none->note, $none->link, $none->itemsToReorder]);
        $named = $this->looked('items_to_reorder', 0, typed: ['supplier' => 'Northwind']);
        self::assertSame(['Nothing matches.', null], [$named->answer, $named->note]);
    }

    /** The 2 + 16 reading lines. */
    #[Test]
    public function theReadingLineSaysEveryFilterUsedOrNot(): void
    {
        self::assertSame('I read this as: items to reorder, any supplier.', $this->looked('items_to_reorder', 1)->readAs);
        self::assertSame('I read this as: items to reorder, supplier "O\'Brien".', $this->looked('items_to_reorder', 1, typed: ['supplier' => 'O\'Brien'])->readAs);

        $expected = [
            'any' => [
                'I read this as: purchases on the way, any day, any supplier, any item.', 'I read this as: purchases on the way, any day, supplier "Northwind", any item.',
                'I read this as: purchases on the way, any day, any supplier, item "Bracket".', 'I read this as: purchases on the way, any day, supplier "Northwind", item "Bracket".',
            ],
            'late' => [
                'I read this as: purchases on the way, late, any supplier, any item.', 'I read this as: purchases on the way, late, supplier "Northwind", any item.',
                'I read this as: purchases on the way, late, any supplier, item "Bracket".', 'I read this as: purchases on the way, late, supplier "Northwind", item "Bracket".',
            ],
            'next_7_days' => [
                'I read this as: purchases on the way, expected in the next 7 days, any supplier, any item.', 'I read this as: purchases on the way, expected in the next 7 days, supplier "Northwind", any item.',
                'I read this as: purchases on the way, expected in the next 7 days, any supplier, item "Bracket".', 'I read this as: purchases on the way, expected in the next 7 days, supplier "Northwind", item "Bracket".',
            ],
            'no_date' => [
                'I read this as: purchases on the way, with no expected day, any supplier, any item.', 'I read this as: purchases on the way, with no expected day, supplier "Northwind", any item.',
                'I read this as: purchases on the way, with no expected day, any supplier, item "Bracket".', 'I read this as: purchases on the way, with no expected day, supplier "Northwind", item "Bracket".',
            ],
        ];
        foreach ($expected as $due => $lines) {
            foreach ([[], ['supplier' => 'Northwind'], ['item' => 'Bracket'], ['supplier' => 'Northwind', 'item' => 'Bracket']] as $i => $typed) {
                self::assertSame($lines[$i], $this->looked('purchases_on_the_way', 3, ['due' => $due], $typed)->readAs);
            }
        }
    }

    /** What a model most often gets wrong is a dropped name, so the headline says what the count is not limited to. */
    #[Test]
    public function theHeadlineSaysWhatWasNotNarrowedDown(): void
    {
        $answer = fn (array $typed, bool $seesSuppliers): string => $this->looked('purchases_on_the_way', 4, ['due' => 'late'], $typed, $seesSuppliers)->answer;

        self::assertSame('4 purchase order lines are late, from all suppliers and for all items.', $answer([], true));
        self::assertSame('4 purchase order lines are late, for all items.', $answer([], false));
        self::assertSame('4 purchase order lines are late, for all items.', $answer(['supplier' => 'Northwind'], true));
        self::assertSame('4 purchase order lines are late, from all suppliers.', $answer(['item' => 'Bracket'], true));
        self::assertSame('4 purchase order lines are late.', $answer(['item' => 'Bracket'], false));
        self::assertSame('4 purchase order lines are late.', $answer(['supplier' => 'Northwind', 'item' => 'Bracket'], true));
    }

    /**
     * What the chosen model really asked for in the trial, each time without the name the person typed: from Rhine Components (D12),
     * any Bracket (D15), from Northwind Supplies (D23), any Sprockets (D26). Each answer says that it is the wider one.
     */
    #[Test]
    public function aNameTheModelDroppedShows(): void
    {
        $part = $this->looked('purchases_on_the_way', 4, ['due' => 'any']);
        self::assertSame(['4 purchase order lines are on the way, from all suppliers and for all items.', 'I read this as: purchases on the way, any day, any supplier, any item.'], [$part->answer, $part->readAs]);
        self::assertSame('I read this as: items to reorder, any supplier.', $this->looked('items_to_reorder', 2)->readAs);
    }

    #[Test]
    public function aCutOffListSaysSo(): void
    {
        $row = new PurchaseRow('PO-1', 'ordered', null, 'Main', '2026-01-01', null, null, 'BRK-10', 'Bracket', '1.000000', 'EA');
        $part = $this->say(new AskBlock(new AiQuestionPart(AiPartOutcome::Answered, 'purchases_on_the_way', ['due' => 'late'], [], 1061, true), AskNotice::Found, array_fill(0, 25, $row), hidden: 'supplier'), holds: []);

        self::assertSame('1,061 purchase order lines are late, for all items. Showing 25 of 1,061.', $part->answer);
        self::assertSame(['Suppliers aren\'t shown because you can\'t see them.', 1061, true, 'purchase_orders', null], [$part->note, $part->total, $part->cutOff, $part->link, $part->itemsToReorder]);
        self::assertCount(25, $part->purchasesOnTheWay ?? []);
    }

    #[Test]
    public function aNameNobodyHasIsQuotedAsTyped(): void
    {
        $supplier = $this->say(new AskBlock(new AiQuestionPart(AiPartOutcome::NothingFound, 'purchases_on_the_way', ['due' => 'any'], ['supplier' => 'northwynd'], 0), AskNotice::NoSupplierMatches));
        self::assertSame(['No supplier matches "northwynd". Check the spelling.', 0], [$supplier->answer, $supplier->total]);
        self::assertNotNull($supplier->readAs);
        $item = $this->say(new AskBlock(new AiQuestionPart(AiPartOutcome::NothingFound, 'purchases_on_the_way', ['due' => 'any'], ['item' => 'brakcet'], 0), AskNotice::NoItemMatches));
        self::assertSame('No item matches "brakcet". Check the spelling.', $item->answer);
        self::assertSame('Nothing matches.', $this->looked('purchases_on_the_way', 0, ['due' => 'late'], ['item' => 'brakcet'])->answer);
    }

    /**
     * *Mutations:* give a figure for two items; "1 warehouses"; `count(rows)` for the total → red.
     */
    #[Test]
    public function stockIsOneFigureForOneItemAndNoneForMore(): void
    {
        self::assertSame('15 EA on hand, in 1 warehouse.', $this->stock(1, 1, '15.000000', 1)->answer);
        self::assertSame('20.5 EA on hand, in 2 warehouses.', $this->stock(1, 2, '20.500000', 2)->answer);
        self::assertSame('None on hand.', $this->stock(1, 0, '0.000000', 1)->answer);
        self::assertSame('2 items match "gadgets".', $this->stock(2, 3, '36.000000', 3)->answer);
        self::assertSame('30 items match "gadgets". Showing 25 of 41 lines.', $this->stock(30, 2, '36.000000', 41)->answer);
        self::assertSame('900 EA on hand, in 26 warehouses. Showing 25 of 26 lines.', $this->stock(1, 26, '900.000000', 26)->answer);
        self::assertSame('I read this as: stock on hand, item "gadgets".', $this->stock(1, 1, '15.000000', 1)->readAs);

        $none = $this->say(new AskBlock(new AiQuestionPart(AiPartOutcome::NothingFound, 'item_stock', [], ['item' => 'gagdets'], 0), AskNotice::NoItemMatches));
        self::assertSame(['No item matches "gagdets". Check the spelling.', null, []], [$none->answer, $none->note, $none->itemStock]);
    }

    /**
     * The caution is in every answer that has any stock, and in no other. It can't be left out by mistake: an answer that doesn't
     * know its total isn't given.
     *
     * *Mutations:* decide it by whether one item matched; decide it from the rows that are sent → red.
     */
    #[Test]
    public function everyAnswerWithStockCarriesTheCaution(): void
    {
        foreach ([[1, 1, '0.000001', 1], [1, 2, '20.000000', 2], [3, 1, '4.000000', 3], [40, 9, '4.000000', 41]] as [$items, $warehouses, $onHand, $total]) {
            self::assertSame(self::STOCK_LINE, $this->stock($items, $warehouses, $onHand, $total)->note);
        }
        self::assertSame([null, null], [$this->stock(1, 0, '0.000000', 1)->note, $this->stock(3, 0, '0.000000', 3)->note]);

        $this->expectException(\LogicException::class);
        $this->say(new AskBlock(new AiQuestionPart(AiPartOutcome::Answered, 'item_stock', [], ['item' => 'gadgets'], 1), AskNotice::Found, [new StockRow('WID-002', 'Gadget', 'EA', 'Main', '1.000000')]));
    }

    /** The stock screen shows its rows only to people with both permissions. *Mutation:* send everyone there → red. */
    #[Test]
    public function stockLeadsToTheScreenThatHasSomethingOnIt(): void
    {
        $link = fn (string ...$holds): ?string => $this->stock(1, 1, '15.000000', 1, array_values($holds))->link;

        self::assertSame(['stock', 'items', 'items', 'items'], [$link('storage_location.view', 'warehouse.view'), $link('storage_location.view'), $link('warehouse.view'), $link()]);
    }

    #[Test]
    public function salesToShipAreCountedWithWhatWasNotNarrowedDown(): void
    {
        self::assertSame('1 sales order line is still to ship, for any customer and any item.', $this->sales(1)->answer);
        self::assertSame('1,234 sales order lines are still to ship, for any customer and any item.', $this->sales(1234)->answer);
        self::assertSame('4 sales order lines are still to ship, for any item.', $this->sales(4, holds: [])->answer);
        self::assertSame('4 sales order lines are still to ship, for any item.', $this->sales(4, ['customer' => 'Alder'])->answer);
        self::assertSame('4 sales order lines are still to ship, for any customer.', $this->sales(4, ['item' => 'Widget'])->answer);
        self::assertSame('4 sales order lines are still to ship.', $this->sales(4, ['item' => 'Widget'], [])->answer);
        self::assertSame('4 sales order lines are still to ship.', $this->sales(4, ['customer' => 'Alder', 'item' => 'Widget'])->answer);
        self::assertSame(['No sales orders are waiting to be shipped.', 'sales_orders', null], [$this->sales(0)->answer, $this->sales(0)->link, $this->sales(0)->note]);
        self::assertSame('Nothing matches.', $this->sales(0, ['customer' => 'Alder'])->answer);
        $nobody = $this->say(new AskBlock(new AiQuestionPart(AiPartOutcome::NothingFound, 'sales_to_ship', [], ['customer' => 'aldr'], 0), AskNotice::NoCustomerMatches));
        self::assertSame('No customer matches "aldr". Check the spelling.', $nobody->answer);

        self::assertSame([
            'I read this as: sales still to ship, any customer, any item.', 'I read this as: sales still to ship, customer "Alder", any item.',
            'I read this as: sales still to ship, any customer, item "Widget".', 'I read this as: sales still to ship, customer "Alder", item "Widget".',
        ], array_map(fn (array $typed): ?string => $this->sales(1, $typed)->readAs, [[], ['customer' => 'Alder'], ['item' => 'Widget'], ['customer' => 'Alder', 'item' => 'Widget']]));
    }

    /** *Mutation:* say it for any refusal → red. */
    #[Test]
    public function whoShipsButMayNotSeeSalesOrdersIsShownWhereToLook(): void
    {
        $refused = static fn (string $tool, string $code): AskBlock => new AskBlock(new AiQuestionPart(AiPartOutcome::NotAllowed, $tool, deniedPermission: $code), AskNotice::NotAllowed);
        $pointer = fn (AskBlock $block, array $holds): array => [($part = $this->say($block, holds: $holds))->note, $part->link];

        self::assertSame(['To see what to ship, open Orders to pick.', 'pick_queue'], $pointer($refused('sales_to_ship', 'sales_order.view'), ['fulfilment.create']));
        self::assertSame([null, null], $pointer($refused('sales_to_ship', 'sales_order.view'), []));
        self::assertSame([null, null], $pointer($refused('sales_to_ship', 'customer.view'), ['fulfilment.create']));
        self::assertSame([null, null], $pointer($refused('items_to_reorder', 'forecast.view'), ['fulfilment.create']));
    }

    /** Every code that a lookup or one of its filters can need has words, so a refusal never fails for want of them. */
    #[Test]
    public function everyRefusalNamesTheKindOfRecord(): void
    {
        $codes = [];
        foreach (AskTools::definitions() as $tool) {
            $codes = [...$codes, ...$tool->permissions, ...array_filter(array_column($tool->parameters, 'permission'))];
        }
        $said = [];
        foreach (array_unique($codes) as $code) {
            $block = new AskBlock(new AiQuestionPart(AiPartOutcome::NotAllowed, 'items_to_reorder', deniedPermission: $code), AskNotice::NotAllowed);
            $part = $this->say($block);
            $said[$code] = $part->answer;
            self::assertSame(['items_to_reorder', null, null, null, null], [$part->topic, $part->readAs, $part->note, $part->total, $part->link]);
        }
        ksort($said);
        self::assertSame([
            'customer.view' => 'You can\'t see customers, so I can\'t answer that.',
            'forecast.view' => 'You can\'t see reorder suggestions, so I can\'t answer that.',
            'inventory_item.view' => 'You can\'t see items, so I can\'t answer that.',
            'purchase_order.view' => 'You can\'t see purchase orders, so I can\'t answer that.',
            'sales_order.view' => 'You can\'t see sales orders, so I can\'t answer that.',
            'stock_level.view' => 'You can\'t see stock, so I can\'t answer that.',
            'supplier.view' => 'You can\'t see suppliers, so I can\'t answer that.',
            'supplier_product.view' => 'You can\'t see supplier catalogues, so I can\'t answer that.',
        ], $said);
        $ofTwo = new AskBlock(new AiQuestionPart(AiPartOutcome::NotAllowed, 'items_to_reorder', deniedPermission: 'forecast.view'), AskNotice::NotAllowed);
        self::assertSame('You can\'t see reorder suggestions, so I can\'t answer that part.', $this->say($ofTwo, isOneOfTwo: true)->answer);
    }

    /** @return iterable<string, array{string, string}> */
    public static function reasons(): iterable
    {
        $can = 'I can tell you what needs reordering and what is on the way from suppliers.';
        yield 'forecast' => ['forecast', 'I can\'t predict sales or when stock will run out. '.$can];
        yield 'money' => ['money', 'I can\'t answer questions about prices, costs or payments. '.$can];
        yield 'change' => ['change', 'I can only look things up. I can\'t create or change anything.'];
        yield 'why' => ['why', 'I can\'t say why something happened. '.$can];
        yield 'other' => ['other', 'I can\'t answer that. '.$can];
    }

    #[Test]
    #[DataProvider('reasons')]
    public function whatAskCannotAnswerIsSaidWithWhatItCan(string $reason, string $sentence): void
    {
        $block = new AskBlock(new AiQuestionPart(AiPartOutcome::NotCovered, 'cannot_answer', ['reason' => $reason]), AskNotice::NotCovered);
        $part = $this->say($block);
        self::assertSame([$sentence, null, null, null], [$part->answer, $part->topic, $part->note, $part->link]);

        $ships = $this->say($block, holds: ['fulfilment.create']);
        self::assertSame([null, null], [$ships->note, $ships->link], 'What to ship is a lookup of its own, so nothing else points to picking.');
    }

    #[Test]
    public function onlyWhatThePersonCanAskIsOffered(): void
    {
        $block = new AskBlock(new AiQuestionPart(AiPartOutcome::NotCovered), AskNotice::OneOrTwoAtATime);
        [$reorder, $stock, $coming, $sales] = ['what needs reordering', 'how much of an item is on hand', 'what is on the way from suppliers', 'which sales orders are still to ship'];
        // Reorder, stock, purchases, sales: 1 for a person who may ask about it.
        $expected = [
            '0000' => null,
            '1000' => $reorder, '0100' => $stock, '0010' => $coming, '0001' => $sales,
            '1100' => "$reorder and $stock", '1010' => "$reorder and $coming", '1001' => "$reorder and $sales",
            '0110' => "$stock and $coming", '0101' => "$stock and $sales", '0011' => "$coming and $sales",
            '1110' => "$reorder, $stock and $coming", '1101' => "$reorder, $stock and $sales", '1011' => "$reorder, $coming and $sales", '0111' => "$stock, $coming and $sales",
            '1111' => "$reorder, $stock, $coming and $sales",
        ];
        self::assertCount(16, $expected);
        foreach ($expected as $may => $list) {
            // Given in another order than it is said in.
            $canAsk = array_reverse(array_values(array_filter(AssistantResource::TOPICS, static fn (int $i): bool => '1' === ((string) $may)[$i], \ARRAY_FILTER_USE_KEY)));
            self::assertSame('I can answer one or two questions at a time. '.(null === $list ? 'You can\'t see any of the records I answer from.' : 'I can tell you '.$list.'.'), $this->say($block, $canAsk)->answer, (string) $may);
        }
    }

    #[Test]
    public function whatIsUnclearIsAskedAgain(): void
    {
        $unclear = new AiQuestionPart(AiPartOutcome::Unclear, 'purchases_on_the_way');
        self::assertSame('Which supplier do you mean? Type its name or code in your question.', $this->say(new AskBlock($unclear, AskNotice::NameNotInQuestion, about: 'supplier'))->answer);
        self::assertSame('Which item do you mean? Type its name or code in your question.', $this->say(new AskBlock($unclear, AskNotice::NameNotInQuestion, about: 'item'))->answer);
        self::assertSame('Which customer do you mean? Type its name or code in your question.', $this->say(new AskBlock($unclear, AskNotice::NameNotInQuestion, about: 'customer'))->answer);
        self::assertSame('I didn\'t understand that. Try asking it another way.', $this->say(new AskBlock($unclear, AskNotice::NotUnderstood))->answer);

        $decline = $this->say(new AskBlock(new AiQuestionPart(AiPartOutcome::Unclear, 'cannot_answer'), AskNotice::NotUnderstood));
        self::assertNull($decline->topic, 'Declining is not a topic.');
    }

    /** The published lists are copies, because an attribute can't compute one. */
    #[Test]
    public function thePublishedListsAreTheRealOnes(): void
    {
        self::assertSame(array_column(AiPartOutcome::cases(), 'value'), AssistantResource::OUTCOMES);
        self::assertSame(array_values(array_diff(array_keys(AskTools::definitions()), ['cannot_answer'])), AssistantResource::TOPICS);
    }

    /**
     * @param array<string, string> $listed
     * @param array<string, string> $typed
     */
    private function looked(string $tool, int $total, array $listed = [], array $typed = [], bool $seesSuppliers = true): AskAnswerPart
    {
        return $this->say(new AskBlock(new AiQuestionPart(0 === $total ? AiPartOutcome::NothingFound : AiPartOutcome::Answered, $tool, $listed, $typed, $total), 0 === $total ? AskNotice::NothingMatches : AskNotice::Found), holds: $seesSuppliers ? ['supplier.view'] : []);
    }

    /** @param list<string> $holds */
    private function stock(int $items, int $warehouses, string $onHand, int $total, array $holds = []): AskAnswerPart
    {
        $rows = array_fill(0, min(25, $total), new StockRow('WID-002', 'Gadget', 'EA', 'Main', '1.000000'));

        return $this->say(new AskBlock(new AiQuestionPart(AiPartOutcome::Answered, 'item_stock', [], ['item' => 'gadgets'], $total, $total > 25), AskNotice::Found, $rows, stock: new StockSummary($items, $warehouses, $onHand, 'EA')), holds: $holds);
    }

    /**
     * @param array<string, string> $typed
     * @param list<string>          $holds
     */
    private function sales(int $total, array $typed = [], array $holds = ['customer.view']): AskAnswerPart
    {
        return $this->say(new AskBlock(new AiQuestionPart(0 === $total ? AiPartOutcome::NothingFound : AiPartOutcome::Answered, 'sales_to_ship', [], $typed, $total), 0 === $total ? AskNotice::NothingMatches : AskNotice::Found), holds: $holds);
    }

    /**
     * @param list<string> $canAsk
     * @param list<string> $holds
     */
    private function say(AskBlock $block, array $canAsk = self::BOTH, array $holds = ['supplier.view'], bool $isOneOfTwo = false): AskAnswerPart
    {
        return (new AskWording())->part($block, $canAsk, $holds, $isOneOfTwo);
    }
}
