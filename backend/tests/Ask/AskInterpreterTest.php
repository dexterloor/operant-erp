<?php

declare(strict_types=1);

namespace App\Tests\Ask;

use App\Modules\Ai\Application\AskCall;
use App\Modules\Ai\Application\AskInterpreter;
use App\Modules\Ai\Application\AskNotice;
use App\Modules\Ai\Application\AskTopic;
use App\Modules\Ai\Application\Tool\DeclineReason;
use App\Modules\Ai\Application\Tool\PurchaseDue;
use PHPUnit\Framework\Attributes\DataProvider;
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
        self::assertContains($topics[0]->tool?->name, [null, 'items_to_reorder', 'purchases_on_the_way', 'cannot_answer']);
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
