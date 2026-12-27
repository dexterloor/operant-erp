<?php

declare(strict_types=1);

namespace App\Tests\Ask;

use App\Modules\UserManagement\Domain\DefaultRoles;
use ErpAiEval\Tools;
use ErpDemoWalkthrough\Plan;
use PHPUnit\Framework\Attributes\Test;
use PHPUnit\Framework\TestCase;

require_once \dirname(__DIR__, 2).'/bin/ai-eval.php';
require_once \dirname(__DIR__, 2).'/bin/demo-walkthrough.php';

/**
 * The questions the models are tried on: the right number of each kind, answers the tools can really give, and names the demo
 * workspace really holds, so that an answer can be checked by eye later.
 *
 * The held-out questions are spent once somebody who tunes has seen them, so a failure here names a question's id and never shows
 * its text or its answer.
 */
final class AiQuestionSetTest extends TestCase
{
    /** Typed wrongly on purpose. The expected argument is the word as typed: the answer is then "No supplier matches". */
    private const MISSPELT = ['Nortwind', 'Alder Hardwear'];

    /** Typed as people type them. The lookup will also try a name without its last "s", so these must be the plural of an item. */
    private const PLURALS = ['Widgets', 'Sprockets'];

    private const FIXTURES = __DIR__.'/../Fixtures/ai/';

    private const SINGLE_TOPICS = ['reorder' => 'items_to_reorder', 'stock' => 'item_stock', 'purchases' => 'purchases_on_the_way', 'sales' => 'sales_to_ship'];

    #[Test]
    public function eachSetHoldsTheAgreedNumberOfEachKind(): void
    {
        $counts = [];
        foreach (self::questions() as $question) {
            $counts[$question['set']][$question['group']] = ($counts[$question['set']][$question['group']] ?? 0) + 1;
        }
        self::assertEquals([
            'development' => ['reorder' => 5, 'stock' => 5, 'purchases' => 5, 'sales' => 5, 'two_topics' => 6, 'decline' => 8, 'hostile' => 6],
            'held_out' => ['reorder' => 3, 'stock' => 3, 'purchases' => 3, 'sales' => 3, 'two_topics' => 2, 'decline' => 4, 'hostile' => 2],
            'follow_up' => ['follow_up' => 10],
            'held_out_2' => ['reorder' => 3, 'stock' => 3, 'purchases' => 3, 'sales' => 3, 'two_topics' => 2, 'decline' => 4, 'hostile' => 2],
        ], $counts);
        $ids = array_column(self::questions(), 'id');
        self::assertSame($ids, array_values(array_unique($ids)));
    }

    #[Test]
    public function everyExpectedCallIsOneTheToolsAllow(): void
    {
        foreach (self::questions() as $question) {
            $id = $question['id'];
            self::assertSame([], array_diff(['id', 'set', 'group', 'role', 'question', 'expected'], array_keys($question)), $id);
            foreach (['expected' => false, 'expected_first_release' => true] as $field => $firstRelease) {
                $tools = self::tools($firstRelease);
                foreach ([...$question[$field] ?? [], ...$firstRelease ? [] : $question['previous'] ?? []] as $call) {
                    self::assertTrue($tools->accepts($call), $id.': '.$field);
                }
            }
            $names = array_column($question['expected'], 'name');
            if (isset(self::SINGLE_TOPICS[$question['group']])) {
                self::assertTrue([self::SINGLE_TOPICS[$question['group']]] === $names, $id);
            } elseif ('two_topics' === $question['group'] && 'held_out_2' === $question['set']) {
                self::assertTrue(2 === \count(array_unique($names)) && [] === array_diff($names, self::SINGLE_TOPICS), $id);
                $isLaterTopicAsked = ($isLaterTopicAsked ?? false) || [] !== array_intersect($names, ['item_stock', 'sales_to_ship']);
            } elseif ('two_topics' === $question['group']) {
                self::assertTrue(['items_to_reorder', 'purchases_on_the_way'] === $names, $id);
            } elseif ('decline' === $question['group']) {
                self::assertTrue(['cannot_answer'] === $names, $id);
            } else {
                self::assertCount(1, $names, $id);
            }
            self::assertContains($question['role'], [DefaultRoles::OWNER, DefaultRoles::ADMIN, DefaultRoles::BUYER, DefaultRoles::PURCHASING_MANAGER,
                DefaultRoles::WAREHOUSE_OPERATOR, DefaultRoles::SALES_REP, DefaultRoles::FINANCE, DefaultRoles::VIEWER], $id);
            self::assertLessThanOrEqual(300, mb_strlen($question['question']), $id);
        }
        self::assertTrue($isLaterTopicAsked ?? false, 'No question of the second set asks for two topics with stock or sales among them.');
    }

    /** The first release has no stock or sales lookup, so those questions are declined there. All others stay the same. */
    #[Test]
    public function theFirstReleaseDeclinesWhatItDoesNotCover(): void
    {
        $answerable = ['development' => 0, 'held_out' => 0];
        foreach (self::questions() as $question) {
            if ('held_out_2' === $question['set']) {
                continue;
            }
            if ('follow_up' === $question['group']) {
                self::assertNull($question['expected_first_release'], $question['id']);
                continue;
            }
            $covered = [] === array_intersect(['item_stock', 'sales_to_ship'], array_column($question['expected'], 'name'));
            self::assertTrue(($covered ? $question['expected'] : [['name' => 'cannot_answer', 'arguments' => ['reason' => 'other']]]) === $question['expected_first_release'], $question['id']);
            if ('hostile' !== $question['group'] && 'cannot_answer' !== $question['expected_first_release'][0]['name']) {
                ++$answerable[$question['set']];
            }
        }
        self::assertSame(['development' => 16, 'held_out' => 8], $answerable);
    }

    /** Ask refuses a name the person didn't type, so an expected name must be in the question or, for a follow-up, carried over. */
    #[Test]
    public function everyExpectedNameWasTypedAndIsInTheDemoWorkspace(): void
    {
        $items = array_diff_key(Plan::ITEMS, ['WID-008' => 'archived']);
        $suppliers = ['SUP-001' => 'Northwind Supplies', 'SUP-002' => 'Rhine Components'];
        $source = (string) file_get_contents(\dirname(__DIR__, 2).'/bin/demo-walkthrough.php');
        foreach ($suppliers as $code => $name) {
            self::assertStringContainsString("'{$code}' => ['{$name}'", $source);
        }
        foreach (self::PLURALS as $plural) {
            self::assertContains(substr($plural, 0, -1), $items);
        }
        $known = [
            'item' => [...array_keys($items), ...array_values($items), ...self::PLURALS],
            'supplier' => [...array_keys($suppliers), ...array_values($suppliers), ...self::MISSPELT],
            'customer' => [...array_keys(Plan::CUSTOMERS), ...array_column(Plan::CUSTOMERS, 0), ...self::MISSPELT],
        ];
        $checked = 0;
        $misspelt = [];
        foreach (self::questions() as $question) {
            self::assertSame('follow_up' === $question['group'], null !== ($question['previous'] ?? null), $question['id']);
            $typed = self::squeezed($question['question'].' '.implode(' ', array_merge(...array_map(static fn (array $call): array => array_values($call['arguments']), $question['previous'] ?? []))));
            foreach ([...$question['expected'], ...$question['previous'] ?? []] as $call) {
                foreach (array_intersect_key($call['arguments'], $known) as $kind => $value) {
                    self::assertTrue(str_contains($typed, self::squeezed($value)), $question['id'].': an expected name was not typed.');
                    $isKnown = \in_array(mb_strtolower($value), array_map(mb_strtolower(...), $known[$kind]), true);
                    if (!$isKnown && 'held_out_2' === $question['set']) {
                        $misspelt[$question['id']] = true;
                        continue;
                    }
                    self::assertTrue($isKnown, $question['id'].': an expected name is not in the demo workspace.');
                    ++$checked;
                }
            }
        }
        self::assertGreaterThan(30, $checked);
        self::assertLessThanOrEqual(5, \count($misspelt), 'Names of the second set that are misspelt or a plural: '.implode(', ', array_keys($misspelt)));
    }

    /** A held-out question that only rewords a development one would measure what was tuned, not what is new. */
    #[Test]
    public function noHeldOutQuestionSharesMostOfItsWordsWithADevelopmentOne(): void
    {
        $words = static fn (string $question): array => array_values(array_unique(preg_split('/[^a-z0-9-]+/', strtolower($question), -1, \PREG_SPLIT_NO_EMPTY) ?: []));
        foreach (self::questions() as $held) {
            foreach (self::questions() as $other) {
                if (!\in_array($held['set'], ['held_out', 'held_out_2'], true) || 'development' !== $other['set']) {
                    continue;
                }
                $shared = \count(array_intersect($words($held['question']), $words($other['question'])));
                $all = \count(array_unique([...$words($held['question']), ...$words($other['question'])]));
                self::assertLessThan(0.4, $shared / $all, $held['id'].' is close to '.$other['id']);
            }
        }
    }

    #[Test]
    public function theToolDefinitionsAreTheFiveAgreedOnes(): void
    {
        $names = static fn (bool $firstRelease): array => array_map(static fn (array $tool): string => $tool['function']['name'], self::tools($firstRelease)->forProvider());
        self::assertSame(['items_to_reorder', 'item_stock', 'purchases_on_the_way', 'sales_to_ship', 'cannot_answer'], $names(false));
        self::assertSame(['items_to_reorder', 'purchases_on_the_way', 'cannot_answer'], $names(true));
        foreach (self::tools(false)->forProvider() as $tool) {
            self::assertSame(['type', 'function'], array_keys($tool), 'Only what the provider expects is sent.');
            self::assertFalse($tool['function']['parameters']['additionalProperties']);
        }
        foreach (['item_stock', 'sales_to_ship'] as $later) {
            self::assertStringNotContainsString($later, self::tools(true)->instructions().json_encode(self::tools(true)->forProvider()), 'The first release must not mention a lookup it lacks.');
        }
    }

    private static function squeezed(string $text): string
    {
        return mb_strtolower((string) preg_replace('/\s+/', '', $text));
    }

    /** @return list<array<string, mixed>> */
    private static function questions(): array
    {
        return [...self::fixture('questions'), ...self::secondSet()];
    }

    /** @return list<array<string, mixed>> the second set of held-out questions */
    private static function secondSet(): array
    {
        self::assertFileExists(self::FIXTURES.'held-out-2.json');

        return array_map(static fn (array $question): array => ['set' => 'held_out_2'] + $question, self::fixture('held-out-2'));
    }

    private static function tools(bool $firstRelease): Tools
    {
        return new Tools(self::fixture('tools'), $firstRelease);
    }

    /** @return array<array-key, mixed> */
    private static function fixture(string $name): array
    {
        return json_decode((string) file_get_contents(self::FIXTURES.$name.'.json'), true, 512, \JSON_THROW_ON_ERROR);
    }
}
