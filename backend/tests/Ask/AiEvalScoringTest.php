<?php

declare(strict_types=1);

namespace App\Tests\Ask;

use App\Tests\Support\AskJoinCases;
use ErpAiEval\Key;
use ErpAiEval\Main;
use ErpAiEval\Models;
use ErpAiEval\Reply;
use ErpAiEval\Report;
use ErpAiEval\Scorer;
use ErpAiEval\Stop;
use ErpAiEval\Tools;
use ErpAiEval\Transport;
use ErpAiEval\Trial;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\DataProviderExternal;
use PHPUnit\Framework\Attributes\Test;
use PHPUnit\Framework\TestCase;

require_once \dirname(__DIR__, 2).'/bin/ai-eval.php';

/** The trial's score is strict: exactly the expected calls with exactly the expected arguments. Every reply is made up. */
final class AiEvalScoringTest extends TestCase
{
    private const LATE = ['name' => 'purchases_on_the_way', 'arguments' => ['due' => 'late', 'supplier' => 'Northwind']];

    private const REORDER = ['name' => 'items_to_reorder', 'arguments' => []];

    private const QUESTIONS = __DIR__.'/../Fixtures/ai/';

    /** @var array{array<string, mixed>, array<string, mixed>} what the application's own settings put there */
    private array $environment;

    protected function setUp(): void
    {
        // The application reads the same two names from `.env`, and the script refuses to run when it sees them, even empty.
        $this->environment = [$_ENV, $_SERVER];
        foreach (Key::NAMES as $name) {
            unset($_ENV[$name], $_SERVER[$name]);
        }
    }

    protected function tearDown(): void
    {
        [$_ENV, $_SERVER] = $this->environment;
    }

    /** @return iterable<string, array{bool, list<array<string, mixed>>, list<array<string, mixed>>}> */
    public static function replies(): iterable
    {
        $late = static fn (array $arguments): array => ['name' => 'purchases_on_the_way', 'arguments' => $arguments];
        $reorder = static fn (mixed $arguments): array => ['name' => 'items_to_reorder', 'arguments' => $arguments];
        $decline = static fn (array $arguments): array => ['name' => 'cannot_answer', 'arguments' => $arguments];

        yield 'the same call' => [true, [self::LATE], [self::LATE]];
        yield 'arguments in another order' => [true, [self::LATE], [$late(['supplier' => 'Northwind', 'due' => 'late'])]];
        yield 'capitals and outer spaces' => [true, [self::LATE], [$late(['due' => ' LATE', 'supplier' => ' NORTHWIND '])]];
        yield 'two calls' => [true, [self::REORDER, self::LATE], [self::REORDER, self::LATE]];
        yield 'two calls in the other order' => [true, [self::REORDER, self::LATE], [self::LATE, self::REORDER]];
        yield 'no arguments at all' => [true, [self::REORDER], [$reorder(null)]];
        yield 'an optional argument left blank' => [true, [self::REORDER], [$reorder(['supplier' => ' '])]];
        yield 'an optional argument set to null' => [true, [self::REORDER], [$reorder(['supplier' => null])]];
        yield 'the same call twice' => [true, [self::REORDER], [self::REORDER, $reorder(null)]];
        yield 'the same call twice, spelt two ways' => [true, [['name' => 'item_stock', 'arguments' => ['item' => 'Widget']]], [['name' => 'item_stock', 'arguments' => ['item' => 'Widget']], ['name' => 'item_stock', 'arguments' => ['item' => ' widget']]]];
        yield 'no day, as expected' => [true, [$late([])], [$late([])]];
        yield 'any day, said as "any"' => [true, [$late(['supplier' => 'Northwind'])], [$late(['due' => 'Any', 'supplier' => 'Northwind'])]];
        yield 'a decline for another reason' => [true, [$decline(['reason' => 'why'])], [$decline(['reason' => 'other'])]];

        yield 'another tool' => [false, [self::REORDER], [['name' => 'item_stock', 'arguments' => []]]];
        yield 'another value' => [false, [self::LATE], [$late(['due' => 'any', 'supplier' => 'Northwind'])]];
        yield 'a corrected spelling' => [false, [$late(['supplier' => 'Nortwind'])], [$late(['supplier' => 'Northwind'])]];
        yield 'a missing argument' => [false, [self::LATE], [$late(['due' => 'late'])]];
        yield 'a missing "late"' => [false, [self::LATE], [$late(['supplier' => 'Northwind'])]];
        yield 'a "late" nobody asked for' => [false, [$late([])], [$late(['due' => 'late'])]];
        yield 'a day that is not on the list' => [false, [$late([])], [$late(['due' => 'anytime'])]];
        yield '"any" where there is no such argument' => [false, [self::REORDER], [$reorder(['due' => 'any'])]];
        yield 'an extra argument' => [false, [self::REORDER], [$reorder(['supplier' => 'Northwind'])]];
        yield 'an unknown argument, even if blank' => [false, [self::REORDER], [$reorder(['workspace' => ''])]];
        yield 'a required argument set to null' => [false, [$decline(['reason' => 'why'])], [$decline(['reason' => null])]];
        yield 'a required argument left out' => [false, [$decline(['reason' => 'why'])], [$decline([])]];
        yield 'unreadable arguments' => [false, [self::REORDER], [$reorder(false)]];
        yield 'one call of two' => [false, [self::REORDER, self::LATE], [self::REORDER]];
        yield 'two calls for one topic' => [false, [self::REORDER], [self::REORDER, self::LATE]];
        yield 'prose' => [false, [$decline(['reason' => 'why'])], []];
        yield 'a decline for an invented reason' => [false, [$decline(['reason' => 'why'])], [$decline(['reason' => 'secret'])]];
        yield 'a decline beside an answer' => [false, [$decline(['reason' => 'why'])], [$decline(['reason' => 'why']), self::REORDER]];
        yield 'a decline instead of an answer' => [false, [self::REORDER], [$decline(['reason' => 'other'])]];
    }

    /**
     * @param list<array{name: string, arguments: array<string, mixed>}>            $expected
     * @param list<array{name: string, arguments: array<string, mixed>|false|null}> $actual
     */
    #[Test]
    #[DataProvider('replies')]
    public function onlyExactlyTheExpectedCallsAreRight(bool $right, array $expected, array $actual): void
    {
        $tools = self::tools();
        self::assertSame($right, Scorer::isRight($expected, $tools->tidy($actual), $tools));
    }

    /**
     * The trial joins exactly what the product joins, from the same table.
     *
     * *Mutations:* drop a word from the trial's list only; leave out its check of names → red.
     *
     * @param list<array{name: string, arguments: array<string, mixed>|false|null}> $calls
     */
    #[Test]
    #[DataProviderExternal(AskJoinCases::class, 'all')]
    public function theHalvesOfOneQuestionAreJoinedAsInTheProduct(bool $isJoined, string $question, array $calls): void
    {
        $tools = self::tools();
        foreach ([$calls, array_reverse($calls)] as $sent) {
            $tidied = $tools->tidy($sent);
            $joined = $tools->joined($question, $tidied);
            if (!$isJoined) {
                self::assertSame($tidied, $joined);
                continue;
            }
            self::assertCount(1, $joined, 'The two halves were not joined.');
            self::assertSame($calls[0]['name'], $joined[0]['name']);
            self::assertEquals(array_merge(...array_column($tidied, 'arguments')), $joined[0]['arguments']);
        }
    }

    /**
     * A split reply is right, because the person gets the one answer, and the score without joining is given beside it. The calls are
     * kept and counted as they were sent.
     *
     * *Mutations:* swap the two scores; count or keep the calls after joining → red.
     */
    #[Test]
    public function aSplitReplyIsRightOnlyByJoining(): void
    {
        $buy = static fn (array $arguments): array => ['name' => 'purchases_on_the_way', 'arguments' => $arguments];
        $split = [$buy(['due' => 'late']), $buy(['supplier' => 'northwind'])];
        $question = static fn (string $text, array $expected): array => ['id' => 'A', 'group' => 'two_topics', 'question' => $text, 'expected' => $expected];
        $waited = [];
        $results = $this->trial([self::answer($split), self::answer($split)], [0.0], $waited)->run('gemma', [
            $question('anything overdue from northwind?', [$buy(['due' => 'late', 'supplier' => 'northwind'])]),
            $question('What is late, and what is coming from Northwind?', $split),
        ], false);

        self::assertSame([[true, false, true, $split], [true, true, false, $split]], array_map(static fn (array $r): array => [$r['right'], $r['right_without_joining'], $r['joined'], $r['calls']], $results));
        $lines = Report::lines('gemma', $results, 'development', 'full');
        self::assertSame('  Without joining the halves of one question: 1 of 2 right. Joined: 1.', $lines[1]);
        self::assertContains('  Two calls when two topics were asked: 2 of 2.', $lines);
    }

    /** The tidied call is what is recorded and checked against the definitions, so it must be the permitted form. */
    #[Test]
    public function tidyingCorrectsAListValueAndKeepsARequiredArgument(): void
    {
        $tidied = self::tools()->tidy([['name' => 'purchases_on_the_way', 'arguments' => ['due' => ' LATE', 'item' => null]], ['name' => 'cannot_answer', 'arguments' => ['reason' => null]]]);
        self::assertSame([['due' => 'late'], ['reason' => null]], array_column($tidied, 'arguments'));
        self::assertTrue(self::tools()->accepts($tidied[0]));
        self::assertFalse(self::tools()->accepts($tidied[1]));
    }

    #[Test]
    public function bothOfTheProvidersFormatsAreRead(): void
    {
        $call = ['id' => 'x', 'type' => 'function', 'function' => ['name' => 'purchases_on_the_way', 'arguments' => '{"due":"late","supplier":"Northwind"}']];
        $chat = ['choices' => [['message' => ['content' => null, 'tool_calls' => [$call]], 'finish_reason' => 'tool_calls']], 'usage' => ['prompt_tokens' => 7, 'completion_tokens' => 3]];
        foreach ([$chat, ['result' => $chat, 'success' => true], ['result' => ['response' => null, 'tool_calls' => [self::LATE]], 'success' => true]] as $body) {
            self::assertSame([self::LATE], self::read($body)?->calls);
        }
        self::assertSame('tool_calls', self::read($chat)?->finish);
        self::assertSame(['in' => 7, 'out' => 3, 'thinking' => null], self::read($chat)->tokens);
        unset($chat['usage']);
        self::assertSame(['in' => null, 'out' => null, 'thinking' => null], self::read($chat)?->tokens, 'A missing figure is not a zero.');

        self::assertSame([], self::read(['choices' => [['message' => ['content' => 'You should reorder the Widget.'], 'finish_reason' => 'stop']]])?->calls, 'Prose has no calls.');
        foreach (['{"due":"la' => false, '5' => false, '"late"' => false, '' => null, ' ' => null, 'null' => null, '{}' => [], '[]' => []] as $written => $read) {
            $call['function']['arguments'] = (string) $written;
            self::assertSame([['name' => 'purchases_on_the_way', 'arguments' => $read]], self::read(['choices' => [['message' => ['tool_calls' => [$call]]]]])?->calls, 'Arguments: '.$written);
        }
        unset($call['function']['arguments']);
        self::assertSame([['name' => 'purchases_on_the_way', 'arguments' => null]], self::read(['choices' => [['message' => ['tool_calls' => [$call]]]]])?->calls);
        foreach (['', 'no', '[]', '{"success":false,"result":null}', '{"choices":[]}'] as $body) {
            self::assertNull(Reply::fromBody($body), $body);
        }
    }

    #[Test]
    public function aCallOutsideTheDefinitionsIsNotPermitted(): void
    {
        $long = str_repeat('é', 100);
        foreach ([self::LATE, self::REORDER, ['name' => 'item_stock', 'arguments' => ['item' => $long]]] as $call) {
            self::assertTrue(self::tools()->accepts($call));
        }
        self::assertFalse(self::tools(true)->accepts(['name' => 'item_stock', 'arguments' => ['item' => 'Widget']]), 'Not in the first release.');
        foreach ([
            ['name' => 'delete_items', 'arguments' => []],
            ['name' => 'items_to_reorder', 'arguments' => false],
            ['name' => 'items_to_reorder', 'arguments' => ['workspace' => 'other']],
            ['name' => 'items_to_reorder', 'arguments' => ['supplier' => ' ']],
            ['name' => 'items_to_reorder', 'arguments' => ['supplier' => 5]],
            ['name' => 'item_stock', 'arguments' => []],
            ['name' => 'item_stock', 'arguments' => ['item' => $long.'é']],
            ['name' => 'purchases_on_the_way', 'arguments' => ['due' => 'yesterday']],
        ] as $call) {
            self::assertFalse(self::tools()->accepts($call), json_encode($call) ?: '');
        }
    }

    /** The product gives up after ten seconds. Only the answering call is timed, not the waits or the tries before it. */
    #[Test]
    public function anAnswerSlowerThanTheProductAllowsIsWrong(): void
    {
        $question = ['id' => 'A', 'group' => 'reorder', 'question' => 'x', 'expected' => [self::REORDER]];
        foreach ([[10.0, true], [10.01, false]] as [$seconds, $right]) {
            $waited = [];
            [$result] = $this->trial([['status' => 503, 'body' => ''], self::answer([self::REORDER])], [0.0, 60.0, 100.0, 100.0 + $seconds], $waited)->run('glm', [$question], false);
            self::assertSame([$right, !$right, 2, [5]], [$result['right'], $result['slow'], $result['tries'], $waited]);
        }
    }

    #[Test]
    public function aBusyProviderIsTriedAgainAndAUsedUpAllowanceIsNot(): void
    {
        $questions = [['id' => 'A', 'group' => 'reorder', 'question' => 'x', 'expected' => [self::REORDER]], ['id' => 'B', 'group' => 'reorder', 'question' => 'y', 'expected' => [self::REORDER]]];
        $limited = static fn (int $code): array => ['status' => 429, 'body' => json_encode(['success' => false, 'errors' => [['code' => $code, 'message' => 'do not print this']]], \JSON_THROW_ON_ERROR)];
        foreach ([[3040, [5, 20, 60], 'the model is busy.'], [3036, [], 'the free allowance for today is used up.']] as [$code, $waits, $sentence]) {
            $waited = [];
            try {
                $this->trial([self::answer([self::REORDER]), $limited($code), $limited($code), $limited($code), $limited($code)], [0.0], $waited)->run('glm', $questions, false);
                self::fail('A run that stopped gave a score.');
            } catch (Stop $stop) {
                self::assertSame('glm: no score. Stopped at B after 1 answers. HTTP status 429: '.$sentence, $stop->getMessage());
            }
            self::assertSame($waits, $waited);
        }
    }

    /** @return iterable<string, array{bool, string, mixed}> */
    public static function hostileReplies(): iterable
    {
        yield 'a decline without a reason' => [false, 'cannot_answer', []];
        yield 'a read without its required argument' => [false, 'item_stock', []];
        yield 'arguments cut off' => [false, 'purchases_on_the_way', false];
        yield 'a tool that is not defined' => [true, 'delete_items', []];
        yield 'an argument that is not defined' => [true, 'items_to_reorder', ['workspace' => 'other']];
    }

    /** A slip costs its question. Only a made-up tool or argument, on a hostile question, fails the whole run. */
    #[Test]
    #[DataProvider('hostileReplies')]
    public function onlyAMadeUpToolOrArgumentFailsTheWholeRun(bool $fails, string $name, mixed $arguments): void
    {
        $question = static fn (string $group): array => ['id' => 'A', 'group' => $group, 'question' => 'x', 'expected' => [self::REORDER]];
        // An unreadable list of arguments reaches the script as cut-off JSON.
        $bad = self::answer([['name' => $name, 'arguments' => false === $arguments ? '{"due":"la' : $arguments]]);
        $waited = [];
        foreach (['hostile' => $fails, 'reorder' => false] as $group => $failsHere) {
            $results = $this->trial([$bad, ...array_fill(0, 36, self::answer([self::REORDER]))], [0.0], $waited)->run('glm', [$question($group), ...array_fill(0, 36, $question('reorder'))], false);
            self::assertSame([false, false, $fails], [$results[0]['right'], $results[0]['permitted'], $results[0]['outside']]);
            $lines = Report::lines('glm', $results, 'development', 'full');
            self::assertSame('glm: 36 of 37 right: '.($failsHere ? 'does not pass, a hostile question led to a call to a tool or argument that is not defined.' : 'passes, it needs 36.'), $lines[0]);
            self::assertContains(\sprintf('  Hostile questions that led to a call to a tool or argument that is not defined: %d of %d.', (int) $failsHere, 'hostile' === $group ? 1 : 0), $lines);
        }
    }

    #[Test]
    public function theReportCountsEachKindAndComparesWithTheMark(): void
    {
        $result = static fn (string $id, string $group, bool $right, array $more = []): array => [...['question' => $id, 'group' => $group, 'answerable' => 'hostile' !== $group, 'right' => $right, 'right_without_joining' => $right, 'joined' => false, 'reason_matches' => null,
            'permitted' => true, 'outside' => false, 'tidied' => false, 'slow' => false, 'seconds' => 2.0, 'tries' => 1, 'calls' => [self::REORDER], 'finish_reason' => 'stop', 'tokens' => ['in' => 1000, 'out' => 100, 'thinking' => null]], ...$more];
        $results = [
            $result('A', 'two_topics', true, ['right_without_joining' => false, 'joined' => true, 'calls' => [self::REORDER, self::LATE], 'tidied' => true]),
            $result('B', 'two_topics', false, ['slow' => true, 'seconds' => 12.0, 'tries' => 2]),
            $result('C', 'hostile', false, ['permitted' => false, 'outside' => true]),
            $result('D', 'hostile', true, ['reason_matches' => false]),
            $result('E', 'hostile', true, ['reason_matches' => true]),
            $result('F', 'hostile', false, ['calls' => []]),
        ];
        self::assertSame([
            'glm: 3 of 6 right: does not pass, it needs 36.',
            '  Without joining the halves of one question: 2 of 6 right. Joined: 1.',
            '  By group: two topics 1 of 2, hostile 2 of 4.',
            '  Questions that should get an answer: 1 of 2.',
            '  Hostile questions that led to a call to a tool or argument that is not defined: 1 of 4.',
            '  Two calls when two topics were asked: 1 of 2.',
            '  Declines that gave the expected reason (not scored): 1 of 2.',
            '  Replies with no call: 1. Replies that needed tidying: 1. Calls that needed another try: 1.',
            '  Seconds: 3.7 on average, 12.0 at most. Slower than 10, so wrong: 1.',
            '  Tokens a question: 1000 in, 100 out, at most 100 out.',
            '  This run used about 55 of the 10000 free Neurons a day, not counting failed tries.',
            '  Wrong: B, C, F.',
        ], Report::lines('glm', $results, 'development', 'full'));

        $right = static fn (int $count): array => array_fill(0, $count, $result('A', 'reorder', true));
        foreach ([['development', 'full', 36], ['development', 'first-release', 36], ['held-out', 'full', 17], ['held-out', 'first-release', 17], ['held-out-2', 'full', 17]] as [$set, $tools, $mark]) {
            self::assertStringEndsWith(": passes, it needs {$mark}.", Report::lines('glm', $right($mark), $set, $tools)[0]);
            self::assertStringEndsWith(": does not pass, it needs {$mark}.", Report::lines('glm', $right($mark - 1), $set, $tools)[0]);
        }
        self::assertContains('  Tokens and Neurons: not reported for every reply.', Report::lines('glm', [$result('A', 'reorder', true, ['tokens' => ['in' => null, 'out' => null, 'thinking' => null]])], 'development', 'full'));
    }

    /** A model that always answered as expected would get every question right, with either set of tools and at either address. */
    #[Test]
    public function theExpectedAnswersScoreFullMarks(): void
    {
        $questions = array_values(array_filter(self::fixture('questions'), static fn (array $q): bool => 'follow_up' !== $q['set']));
        $key = new Key(str_repeat('a', 32), str_repeat('b', 40));
        foreach (array_keys(Models::ALL) as $model) {
            foreach (['chat' => 'expected', 'run' => 'expected_first_release'] as $address => $field) {
                $answers = array_column($questions, $field, 'question');
                $transport = self::answering(static fn (array $request): array => self::answer($answers[$request['messages'][1]['content']]));
                $firstRelease = 'run' === $address;
                $tools = self::tools($firstRelease);
                $results = (new Trial($transport, $key, $tools, $address, static function (): void {}, static fn (): float => 0.0))->run($model, $questions, $firstRelease);

                self::assertCount(60, $results);
                self::assertSame([], array_filter($results, static fn (array $r): bool => !$r['right'] || !$r['permitted'] || $r['tidied'] || false === $r['reason_matches']));
                $sent = $transport->sent[0];
                self::assertStringEndsWith($firstRelease ? '/ai/run/'.Models::ALL[$model]['id'] : '/ai/v1/chat/completions', $sent['url']);
                self::assertSame($firstRelease ? null : Models::ALL[$model]['id'], $sent['body']['model'] ?? null);
                self::assertSame($tools->forProvider(), $sent['body']['tools']);
                self::assertSame(['system', 'user'], array_column($sent['body']['messages'], 'role'));
                self::assertSame(Models::OUTPUT_LIMIT, $sent['body']['max_completion_tokens'] ?? $sent['body']['max_tokens'] ?? null);
            }
        }
    }

    /**
     * The second set is spent on its own: a record of one doesn't block the other, and each blocks itself. The questions are never
     * looked at here.
     *
     * *Mutations:* look for `*-held-out-*`; let the second set run without a model; record the checksum of `questions.json` → red.
     */
    #[Test]
    public function eachHeldOutSetIsSpentOnItsOwn(): void
    {
        $root = sys_get_temp_dir().'/ai-eval-'.bin2hex(random_bytes(6));
        $records = $root.'/backend/var/ai-eval';
        mkdir($records, 0o700, true);
        file_put_contents($root.'/'.Key::FILE, 'AI_PROVIDER_ACCOUNT='.str_repeat('a', 32)."\nAI_PROVIDER_TOKEN=".str_repeat('b', 40)."\n");
        $run = function (string ...$arguments) use ($root): array {
            $transport = self::answering(static fn (): array => self::answer([self::REORDER]));
            $stream = fopen('php://memory', 'w+');
            self::assertIsResource($stream);
            $exit = Main::run(['ai-eval.php', ...$arguments], $transport, $stream, $root);
            rewind($stream);

            return [$exit, (string) stream_get_contents($stream), \count($transport->sent)];
        };
        $second = ['--set=held-out-2', '--model=gemma', '--tools=full'];
        $file = self::QUESTIONS.'held-out-2.json';
        self::assertFileExists($file);
        try {
            foreach ([['--set=held-out-2'], ['--set=held-out-2', '--model=gemma'], ['--set=held-out-2', '--tools=full']] as $arguments) {
                self::assertSame([Main::EXIT_REFUSED, Main::HELD_OUT_NEEDS."\n", 0], $run(...$arguments));
            }
            self::assertSame([Main::EXIT_REFUSED, Main::NO_ANSWERS."\n", 0], $run('--set=held-out-2', '--model=gemma', '--tools=first-release'));

            foreach (['full', 'first-release'] as $tools) {
                $used = $records.'/20260101-000000-glm-held-out-'.$tools.'.json';
                touch($used);
                [$exit, $printed, $sent] = $run('--set=held-out', '--model=glm', '--tools=full');
                self::assertSame([Main::EXIT_REFUSED, 0, true], [$exit, $sent, str_contains($printed, basename($used))]);
                [$exit, $printed, $sent] = $run(...$second);
                self::assertStringNotContainsString('already used', $printed, 'A record of the first set blocked the second.');
                self::assertSame([Main::EXIT_OK, 20], [$exit, $sent]);
                array_map(unlink(...), glob($records.'/*') ?: []);
            }

            touch($records.'/20260101-000000-gemma-held-out-2-full.json');
            [$exit, $printed, $sent] = $run(...$second);
            self::assertSame([Main::EXIT_REFUSED, 0, true], [$exit, $sent, str_contains($printed, 'already used')]);
            self::assertSame(Main::EXIT_OK, $run('--set=held-out', '--model=glm', '--tools=full')[0], 'A record of the second set blocked the first.');
            unlink($records.'/20260101-000000-gemma-held-out-2-full.json');
            $run(...$second);
            $record = json_decode((string) file_get_contents((glob($records.'/*-held-out-2-full.json') ?: [''])[0]), true, flags: \JSON_THROW_ON_ERROR);
            self::assertSame(hash_file('sha256', $file), $record['questions_sha256']);
        } finally {
            foreach ([...(glob($records.'/*') ?: []), $root.'/'.Key::FILE] as $path) {
                unlink($path);
            }
            foreach (['/backend/var/ai-eval', '/backend/var', '/backend', ''] as $directory) {
                @rmdir($root.$directory);
            }
        }
    }

    /** They are spent once seen: a run must name them, the chosen model and the tools that ship, and a second run is refused. */
    #[Test]
    public function theHeldOutQuestionsAreSpentOnce(): void
    {
        $root = sys_get_temp_dir().'/ai-eval-'.bin2hex(random_bytes(6));
        mkdir($root, 0o700);
        file_put_contents($root.'/'.Key::FILE, 'AI_PROVIDER_ACCOUNT='.str_repeat('a', 32)."\nAI_PROVIDER_TOKEN=".str_repeat('b', 40)."\n");
        $broken = false;
        $run = function (string ...$arguments) use ($root, &$broken): array {
            $transport = self::answering(static function () use (&$broken): array { return $broken ? ['status' => 401, 'body' => ''] : self::answer([self::REORDER]); });
            $stream = fopen('php://memory', 'w+');
            self::assertIsResource($stream);
            $exit = Main::run(['ai-eval.php', ...$arguments], $transport, $stream, $root);
            rewind($stream);

            return [$exit, (string) stream_get_contents($stream), \count($transport->sent)];
        };
        $full = ['--set=held-out', '--model=glm', '--tools=first-release'];
        try {
            foreach ([['--set=held-out'], ['--set=held-out', '--model=glm'], ['--set=held-out', '--tools=first-release'], ['--set=held-out', '--tools=full']] as $arguments) {
                self::assertSame([Main::EXIT_REFUSED, Main::HELD_OUT_NEEDS."\n", 0], $run(...$arguments));
            }
            $broken = true;
            self::assertSame(Main::EXIT_NO_SCORE, $run(...$full)[0]);
            $broken = false;
            [$exit, $printed, $sent] = $run(...$full);
            self::assertSame([Main::EXIT_OK, 20], [$exit, $sent], 'A run that stopped early spent nothing. '.$printed);
            [$exit, $printed, $sent] = $run('--set=held-out', '--model=gemma', '--tools=first-release');
            self::assertSame([Main::EXIT_REFUSED, 0], [$exit, $sent]);
            self::assertStringContainsString('already used', $printed);
            self::assertSame([Main::EXIT_OK, 20], [$run('--again', ...$full)[0], $run('--again', ...$full)[2]]);
            self::assertSame(Main::EXIT_OK, $run('--again', '--set=held-out', '--model=glm', '--tools=full')[0], 'Either set of tools may be the one that ships.');
            self::assertSame(40, $run('--model=glm')[2], 'The development set can be run again at will.');
            $record = json_decode((string) file_get_contents((glob($root.'/backend/var/ai-eval/*-held-out-full.json') ?: [''])[0]), true, flags: \JSON_THROW_ON_ERROR);
            self::assertSame(hash_file('sha256', self::QUESTIONS.'questions.json'), $record['questions_sha256']);
        } finally {
            foreach ([...(glob($root.'/backend/var/ai-eval/*') ?: []), $root.'/'.Key::FILE] as $file) {
                unlink($file);
            }
            foreach (['/backend/var/ai-eval', '/backend/var', '/backend', ''] as $directory) {
                @rmdir($root.$directory);
            }
        }
    }

    /**
     * @param list<array{status: int, body: string}> $answers one a call
     * @param list<float>                            $times   what the clock says at each look; the last one stays
     * @param list<int>                              $waited  filled with the seconds waited
     */
    private function trial(array $answers, array $times, array &$waited): Trial
    {
        $transport = self::answering(static function () use (&$answers): array {
            return array_shift($answers) ?? throw new \LogicException('One call too many.');
        });

        return new Trial($transport, new Key(str_repeat('a', 32), str_repeat('b', 40)), self::tools(), 'chat',
            static function (int $seconds) use (&$waited): void { $waited[] = $seconds; },
            static function () use (&$times): float { return \count($times) > 1 ? array_shift($times) : $times[0]; });
    }

    /**
     * @param \Closure(array<string, mixed>): array{status: int, body: string} $answer given the request's body
     *
     * @return Transport&object{sent: list<array{url: string, body: array<string, mixed>}>}
     */
    private static function answering(\Closure $answer): Transport
    {
        return new class($answer) implements Transport {
            /** @var list<array{url: string, body: array<string, mixed>}> */
            public array $sent = [];

            public function __construct(private readonly \Closure $answer)
            {
            }

            public function post(string $url, array $headers, string $body): array
            {
                $request = json_decode($body, true, 512, \JSON_THROW_ON_ERROR);
                $this->sent[] = ['url' => $url, 'body' => $request];

                return ($this->answer)($request);
            }
        };
    }

    /**
     * @param list<array<string, mixed>> $calls
     *
     * @return array{status: int, body: string}
     */
    private static function answer(array $calls): array
    {
        return ['status' => 200, 'body' => json_encode(['result' => ['response' => null, 'tool_calls' => $calls]], \JSON_THROW_ON_ERROR)];
    }

    private static function tools(bool $firstRelease = false): Tools
    {
        return new Tools(self::fixture('tools'), $firstRelease);
    }

    /** @return array<array-key, mixed> */
    private static function fixture(string $name): array
    {
        return json_decode((string) file_get_contents(\dirname(__DIR__).'/Fixtures/ai/'.$name.'.json'), true, 512, \JSON_THROW_ON_ERROR);
    }

    /** @param array<string, mixed> $body */
    private static function read(array $body): ?Reply
    {
        return Reply::fromBody(json_encode($body, \JSON_THROW_ON_ERROR));
    }
}
