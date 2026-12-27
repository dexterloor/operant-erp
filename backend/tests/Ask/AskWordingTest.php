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
        $part = $this->say(new AskBlock(new AiQuestionPart(AiPartOutcome::Answered, 'purchases_on_the_way', ['due' => 'late'], [], 1061, true), AskNotice::Found, array_fill(0, 25, $row), suppliersHidden: true), seesSuppliers: false);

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
            'forecast.view' => 'You can\'t see reorder suggestions, so I can\'t answer that.',
            'inventory_item.view' => 'You can\'t see items, so I can\'t answer that.',
            'purchase_order.view' => 'You can\'t see purchase orders, so I can\'t answer that.',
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

        $ships = $this->say($block, ships: true);
        self::assertSame('other' === $reason ? ['If you want to see what to ship, open Orders to pick.', 'pick_queue'] : [null, null], [$ships->note, $ships->link]);
    }

    #[Test]
    public function onlyWhatThePersonCanAskIsOffered(): void
    {
        $block = new AskBlock(new AiQuestionPart(AiPartOutcome::NotCovered), AskNotice::OneOrTwoAtATime);
        $said = array_map(fn (array $canAsk): string => $this->say($block, $canAsk)->answer, [self::BOTH, ['items_to_reorder'], ['purchases_on_the_way'], []]);

        self::assertSame([
            'I can answer one or two questions at a time. I can tell you what needs reordering and what is on the way from suppliers.',
            'I can answer one or two questions at a time. I can tell you what needs reordering.',
            'I can answer one or two questions at a time. I can tell you what is on the way from suppliers.',
            'I can answer one or two questions at a time. You can\'t see the records I answer from: reorder suggestions and purchase orders.',
        ], $said);
    }

    #[Test]
    public function whatIsUnclearIsAskedAgain(): void
    {
        $unclear = new AiQuestionPart(AiPartOutcome::Unclear, 'purchases_on_the_way');
        self::assertSame('Which supplier do you mean? Type its name or code in your question.', $this->say(new AskBlock($unclear, AskNotice::NameNotInQuestion, about: 'supplier'))->answer);
        self::assertSame('Which item do you mean? Type its name or code in your question.', $this->say(new AskBlock($unclear, AskNotice::NameNotInQuestion, about: 'item'))->answer);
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
        return $this->say(new AskBlock(new AiQuestionPart(0 === $total ? AiPartOutcome::NothingFound : AiPartOutcome::Answered, $tool, $listed, $typed, $total), 0 === $total ? AskNotice::NothingMatches : AskNotice::Found), seesSuppliers: $seesSuppliers);
    }

    /** @param list<string> $canAsk */
    private function say(AskBlock $block, array $canAsk = self::BOTH, bool $seesSuppliers = true, bool $ships = false, bool $isOneOfTwo = false): AskAnswerPart
    {
        return (new AskWording())->part($block, $canAsk, $seesSuppliers, $ships, $isOneOfTwo);
    }
}
