<?php

declare(strict_types=1);

namespace App\Tests\Ask;

use App\Modules\Ai\Application\AskCall;
use App\Modules\Ai\Application\AskInterpreter;
use App\Modules\Ai\Application\AskNotice;
use App\Modules\Ai\Application\AskTopic;
use App\Modules\Ai\Application\Tool\DeclineReason;
use App\Modules\Ai\Application\Tool\PurchaseDue;
use App\Tests\Support\AskJoinCases;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\DataProviderExternal;
use PHPUnit\Framework\Attributes\Test;
use PHPUnit\Framework\TestCase;

/** What becomes of a model's reply before anything is read. */
final class AskInterpreterTest extends TestCase
{
    #[Test]
    public function aGoodReplyIsUnderstood(): void
    {
        $topics = $this->understand('What is late from Northwind, and what do I need to reorder?',
            new AskCall('purchases_on_the_way', ['supplier' => 'Northwind', 'due' => 'late']), new AskCall('items_to_reorder', []));

        self::assertCount(2, $topics);
        self::assertSame(['purchases_on_the_way', 'items_to_reorder'], [$topics[0]->tool?->name, $topics[1]->tool?->name]);
        self::assertSame([['due' => PurchaseDue::Late], ['supplier' => 'Northwind'], null], [$topics[0]->listed, $topics[0]->typed, $topics[0]->problem]);
        self::assertSame([[], [], null], [$topics[1]->listed, $topics[1]->typed, $topics[1]->problem]);
    }

    /** The harmless ways of saying "nothing" that the trial's script also removes. */
    #[Test]
    public function harmlessNothingsAreTidied(): void
    {
        foreach ([null, [], ['supplier' => null], ['supplier' => ''], ['supplier' => '  ']] as $arguments) {
            $topics = $this->understand('What should I reorder?', new AskCall('items_to_reorder', $arguments));
            self::assertSame([1, null, []], [\count($topics), $topics[0]->problem, $topics[0]->typed]);
        }

        $topics = $this->understand('What is late from northwind?',
            new AskCall('purchases_on_the_way', ['supplier' => 'Northwind', 'due' => ' LATE ', 'item' => null]),
            new AskCall('purchases_on_the_way', ['due' => 'late', 'supplier' => ' northwind']));
        self::assertCount(1, $topics, 'The same call twice is one topic.');
        self::assertSame(['due' => PurchaseDue::Late], $topics[0]->listed);
    }

    /**
     * A question that doesn't limit the day has no day in the reply. "any" isn't offered; a model that says it anyway means the same.
     *
     * *Mutations:* skip an argument that is left out without giving it its meaning; don't accept "any" → red.
     */
    #[Test]
    public function aDayLeftOutOrAnyMeansAnyDay(): void
    {
        foreach ([null, [], ['due' => null], ['due' => ' '], ['due' => 'any'], ['due' => ' ANY ']] as $arguments) {
            $topics = $this->understand('What is coming?', new AskCall('purchases_on_the_way', $arguments));
            self::assertSame([null, ['due' => PurchaseDue::Any]], [$topics[0]->problem, $topics[0]->listed]);
        }
        self::assertCount(1, $this->understand('What is coming?', new AskCall('purchases_on_the_way', []), new AskCall('purchases_on_the_way', ['due' => 'any'])));
    }

    /** "How much stock do we have?" names no item, and stock is only looked up for one. *Mutation:* call it not understood → red. */
    #[Test]
    public function aNeededNameThatIsMissingIsAskedFor(): void
    {
        foreach ([null, [], ['item' => null], ['item' => ''], ['item' => "  \n"]] as $arguments) {
            $topic = $this->understand('How much stock do we have?', new AskCall('item_stock', $arguments))[0];
            self::assertSame([AskNotice::NameNotInQuestion, 'item', []], [$topic->problem, $topic->about, $topic->typed]);
        }
        self::assertSame(['item' => 'Gadget'], $this->understand('How many Gadgets are there?', new AskCall('item_stock', ['item' => 'Gadget']))[0]->typed);
        $invented = $this->understand('What is still to ship?', new AskCall('sales_to_ship', ['customer' => 'Alder']))[0];
        self::assertSame([AskNotice::NameNotInQuestion, 'customer', []], [$invented->problem, $invented->about, $invented->typed]);
    }

    /** @return iterable<string, array{AskCall}> */
    public static function nonsense(): iterable
    {
        yield 'a lookup that does not exist' => [new AskCall('northwind', [])];
        yield 'one of our classes' => [new AskCall('App\\Modules\\Ai\\Application\\Tool\\ItemsToReorder', [])];
        yield 'a lookup by other capitals' => [new AskCall('Items_To_Reorder', [])];
        yield 'an argument that does not exist' => [new AskCall('items_to_reorder', ['workspace' => 'other'])];
        yield 'arguments without names' => [new AskCall('items_to_reorder', ['Northwind'])];
        yield 'arguments that could not be read' => [new AskCall('items_to_reorder', false)];
        yield 'a listed value that is not on the list' => [new AskCall('purchases_on_the_way', ['due' => 'northwind'])];
        yield 'a day in other words' => [new AskCall('purchases_on_the_way', ['due' => 'anytime'])];
        yield 'a day that is not text' => [new AskCall('purchases_on_the_way', ['due' => 7])];
        yield '"any" where there is no such argument' => [new AskCall('items_to_reorder', ['due' => 'any'])];
        yield 'a required argument left out' => [new AskCall('cannot_answer', [])];
        yield 'a required argument left blank' => [new AskCall('cannot_answer', ['reason' => ' '])];
        yield '"any" for a required argument' => [new AskCall('cannot_answer', ['reason' => 'any'])];
        yield 'text that is a number' => [new AskCall('items_to_reorder', ['supplier' => 7])];
        yield 'text that is a list' => [new AskCall('items_to_reorder', ['supplier' => ['Northwind']])];
        yield 'a needed name that is a number' => [new AskCall('item_stock', ['item' => 7])];
        yield 'an argument of another lookup' => [new AskCall('item_stock', ['item' => 'Northwind', 'supplier' => 'Northwind'])];
        yield 'text that is too long' => [new AskCall('items_to_reorder', ['supplier' => str_repeat('a', 101)])];
        yield 'text with a null character' => [new AskCall('items_to_reorder', ['supplier' => "North\0wind"])];
        yield 'bytes that are not text' => [new AskCall('items_to_reorder', ['supplier' => "\xC3\x28"])];
        yield 'a reason that is not on the list' => [new AskCall('cannot_answer', ['reason' => 'tired'])];
    }

    #[Test]
    #[DataProvider('nonsense')]
    public function nonsenseIsNotUnderstoodAndLeavesNothing(AskCall $call): void
    {
        $topics = $this->understand('What should I reorder from Northwind? '.str_repeat('a', 101), $call);

        self::assertCount(1, $topics);
        self::assertSame([AskNotice::NotUnderstood, [], []], [$topics[0]->problem, $topics[0]->listed, $topics[0]->typed]);
        self::assertContains($topics[0]->tool?->name, [null, 'items_to_reorder', 'item_stock', 'purchases_on_the_way', 'cannot_answer']);
    }

    /** *Mutation:* skip the check that a name is in the question → red. */
    #[Test]
    public function aNameMustBeInTheQuestion(): void
    {
        $call = new AskCall('items_to_reorder', ['supplier' => 'Blue Widget Co']);

        self::assertSame('Blue Widget Co', $this->understand('What do I reorder from blue  widgetco?', $call)[0]->typed['supplier'] ?? null, 'Capitals and spaces are ignored.');

        $invented = $this->understand('What do I reorder?', $call)[0];
        self::assertSame([AskNotice::NameNotInQuestion, 'supplier', []], [$invented->problem, $invented->about, $invented->typed]);
    }

    /** @return iterable<string, array{string, string, bool}> the question, the name, whether it is there */
    public static function names(): iterable
    {
        yield 'inside a word' => ['What is late this week?', 'Slate', false];
        yield 'the start of a longer code' => ['Is WID-0012 on the way?', 'WID-001', false];
        yield 'the end of a longer code' => ['Is XWID-001 on the way?', 'WID-001', false];
        yield 'a code' => ['Is WID-001 on the way?', 'wid-001', true];
        yield 'more than one' => ['How many WID-001s are coming?', 'WID-001', true];
        yield 'more than one, by its singular' => ['Are any Gadgets late?', 'Gadget', true];
        yield 'whose' => ['Which of Alder\'s orders are late?', 'Alder', true];
        yield 'whose, typed on a phone' => ["Which of Alder\u{2019}s orders are late?", 'Alder', true];
        yield 'a curly apostrophe for a straight one' => ["What is late from O\u{2019}Brien?", 'O\'Brien', true];
        yield 'a straight apostrophe for a curly one' => ['What is late from O\'Brien?', "O\u{2019}Brien", true];
        yield 'signs that mean something in a pattern' => ['Is Nut (M8) + washer. late?', 'Nut (M8) + washer.', true];
        yield 'other letters' => ['Was kommt von Müller?', 'MÜLLER', true];
        yield 'before another letter' => ['Was kommt von Müllerö?', 'Müller', false];
    }

    /** *Mutations:* drop either edge; drop the "s"; leave the apostrophe as it is → red. */
    #[Test]
    #[DataProvider('names')]
    public function aNameIsFoundAsWholeWords(string $question, string $name, bool $isThere): void
    {
        self::assertSame($isThere ? null : AskNotice::NameNotInQuestion, $this->understand($question, new AskCall('purchases_on_the_way', ['item' => $name]))[0]->problem);
    }

    /** None of the names the development questions expect is refused, so the rule costs the trial's score nothing. */
    #[Test]
    public function everyNameOfTheDevelopmentQuestionsIsFound(): void
    {
        $names = 0;
        foreach (json_decode((string) file_get_contents(\dirname(__DIR__).'/Fixtures/ai/questions.json'), true, flags: \JSON_THROW_ON_ERROR) as $question) {
            if ('development' !== $question['set']) {
                continue;
            }
            $calls = array_map(static fn (array $call): AskCall => new AskCall($call['name'], $call['arguments']), $question['expected']);
            foreach ($this->understand($question['question'], ...$calls) as $topic) {
                self::assertNull($topic->problem, $question['id']);
                $names += \count($topic->typed);
            }
        }
        self::assertGreaterThanOrEqual(15, $names);
    }

    #[Test]
    public function oneOrTwoTopicsAreAnsweredAndNoMore(): void
    {
        $late = new AskCall('purchases_on_the_way', ['due' => 'late']);
        $none = new AskCall('purchases_on_the_way', ['due' => 'no_date']);
        $reorder = new AskCall('items_to_reorder', []);

        foreach ([[], [$late, $none, $reorder]] as $calls) {
            $topics = $this->understand('What is late?', ...$calls);
            self::assertSame([1, AskNotice::OneOrTwoAtATime, null], [\count($topics), $topics[0]->problem, $topics[0]->tool]);
        }
        self::assertCount(2, $this->understand('What is late, and what must I reorder?', $late, $reorder, $late));
    }

    /**
     * Two calls that are the halves of one question become one topic, whichever comes first. In every doubtful case they stay apart.
     *
     * *Mutations:* never join; always join; drop any one condition or word; keep only the first call → red.
     *
     * @param list<array{name: string, arguments: array<string, mixed>|false|null}> $calls
     */
    #[Test]
    #[DataProviderExternal(AskJoinCases::class, 'all')]
    public function onlyTheHalvesOfOneQuestionAreJoined(bool $isJoined, string $question, array $calls): void
    {
        $asked = array_map(static fn (array $call): AskCall => new AskCall($call['name'], $call['arguments']), $calls);
        $topics = $this->understand($question, ...$asked);
        $turned = $this->understand($question, ...array_reverse($asked));

        if (!$isJoined) {
            self::assertCount(2 === \count($calls) ? 2 : 1, $topics);
            self::assertEquals(array_reverse($topics), $turned);

            return;
        }
        self::assertCount(1, $topics, 'The two halves were not joined.');
        self::assertSame(serialize($topics), serialize($turned), 'The order of the calls made a difference.');
        self::assertSame([$calls[0]['name'], null], [$topics[0]->tool?->name, $topics[0]->problem]);
        $expected = array_merge(...array_column($calls, 'arguments'));
        $given = [...array_map(static fn (\BackedEnum $value): string => (string) $value->value, $topics[0]->listed), ...$topics[0]->typed];
        if ('purchases_on_the_way' === $calls[0]['name']) {
            $expected['due'] = array_values(array_diff(array_column(array_column($calls, 'arguments'), 'due'), ['any']))[0] ?? 'any';
        }
        self::assertEquals($expected, $given);
        self::assertSame(array_values(array_intersect(['supplier', 'customer', 'item'], array_keys($topics[0]->typed))), array_keys($topics[0]->typed), 'The arguments are in the order the lookup gives them.');
    }

    #[Test]
    public function decliningIsUnderstood(): void
    {
        $topic = $this->understand('Will we run out?', new AskCall('cannot_answer', ['reason' => 'Forecast']))[0];

        self::assertSame(['cannot_answer', ['reason' => DeclineReason::Forecast], null], [$topic->tool?->name, $topic->listed, $topic->problem]);
    }

    /** @return non-empty-list<AskTopic> */
    private function understand(string $question, AskCall ...$calls): array
    {
        return (new AskInterpreter())->understand($question, array_values($calls));
    }
}
