<?php

declare(strict_types=1);

namespace App\Tests\Ask;

use App\Modules\Ai\Application\AskInstructions;
use App\Modules\Ai\Application\ModelFailed;
use App\Modules\Ai\Infrastructure\CloudflareModelClient;
use ErpAiEval\Key;
use ErpAiEval\Tools;
use ErpAiEval\Transport;
use ErpAiEval\Trial;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Test;
use PHPUnit\Framework\TestCase;
use Psr\Log\AbstractLogger;
use Psr\Log\LogLevel;
use Symfony\Component\HttpClient\HttpClient;
use Symfony\Component\HttpClient\MockHttpClient;
use Symfony\Component\HttpClient\Response\MockResponse;
use Symfony\Component\HttpKernel\Log\Logger;
use Symfony\Contracts\HttpClient\HttpClientInterface;
use Symfony\Contracts\HttpClient\ResponseInterface;
use Symfony\Contracts\HttpClient\ResponseStreamInterface;

require_once \dirname(__DIR__, 2).'/bin/ai-eval.php';

/**
 * **The one call to an outside service**: what is sent, what a reply or its absence costs, and that the key and the question are in no
 * log line. The key is made up at run time, and the only sockets opened are on this machine.
 */
final class CloudflareModelClientTest extends TestCase
{
    private const QUESTION = 'What is late from ZQXname?';

    /** The most one question can cost, in millionths of a dollar. */
    private const WORST = 701;

    private string $account;

    private string $token;

    /** @var list<array{level: mixed, message: string, context: array<string, mixed>}> */
    private array $log = [];

    /** @var list<array{method: string, url: string, options: array<string, mixed>}> */
    private array $sent = [];

    private string $ignoresArguments;

    protected function setUp(): void
    {
        // As the server runs (`make serve`): the trace of an exception, read below for what it gives away, has no arguments in it.
        $this->ignoresArguments = (string) ini_set('zend.exception_ignore_args', '1');
        $this->account = bin2hex(random_bytes(16));
        $this->token = 'made-up_'.bin2hex(random_bytes(16));
    }

    protected function tearDown(): void
    {
        ini_set('zend.exception_ignore_args', $this->ignoresArguments);
    }

    /**
     * The trial's script and the product send the same bytes, so the trial's score describes the product.
     *
     * *Mutations:* swap two keys of the body; send it with the client's `json` option → red.
     */
    #[Test]
    public function whatIsSentIsWhatTheTrialMeasured(): void
    {
        $definition = json_decode((string) file_get_contents(\dirname(__DIR__).'/Fixtures/ai/tools.json'), true, flags: \JSON_THROW_ON_ERROR);
        self::assertSame($definition['instructions'], AskInstructions::TEXT);

        $transport = new class implements Transport {
            /** @var array{string, list<string>, string}|null */
            public ?array $sent = null;

            public function post(#[\SensitiveParameter] string $url, #[\SensitiveParameter] array $headers, string $body): array
            {
                $this->sent = [$url, $headers, $body];

                return ['status' => 200, 'body' => '{"choices":[{"message":{"tool_calls":[]},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":1,"completion_tokens":1}}'];
            }
        };
        $trial = new Trial($transport, new Key($this->account, $this->token), new Tools($definition, true), 'chat', static function (int $seconds): void {}, static fn (): float => 0.0);
        $question = 'What is late from "O\'Brien" & Söhne/Co? 📦';
        $trial->run('gemma', [['id' => 'X', 'group' => 'purchases', 'question' => $question, 'expected_first_release' => [['name' => 'cannot_answer', 'arguments' => ['reason' => 'other']]]]], true);
        self::assertNotNull($transport->sent);

        $this->client(new MockResponse(self::reply()))->ask($question);

        self::assertCount(1, $this->sent);
        self::assertSame($transport->sent[2], $this->sent[0]['options']['body']);
        self::assertSame(['POST', $transport->sent[0]], [$this->sent[0]['method'], $this->sent[0]['url']]);
        foreach ($transport->sent[1] as $header) {
            self::assertContains($header, $this->sent[0]['options']['headers']);
        }
        self::assertSame([10.0, 10.0, 0], [(float) $this->sent[0]['options']['timeout'], (float) $this->sent[0]['options']['max_duration'], $this->sent[0]['options']['max_redirects']]);
    }

    /** Both shapes the provider answers in. *Mutation:* read only one → red. */
    #[Test]
    public function aReplyIsReadWithAndWithoutItsWrapper(): void
    {
        foreach ([self::reply(), json_encode(['result' => json_decode(self::reply(), true), 'success' => true], \JSON_THROW_ON_ERROR)] as $body) {
            $reply = $this->client(new MockResponse($body))->ask(self::QUESTION);
            self::assertSame([900, 20, 97, CloudflareModelClient::MODEL], [$reply->tokensIn, $reply->tokensOut, $reply->costMicrousd, $reply->model]);
            self::assertCount(1, $reply->calls);
            self::assertSame(['purchases_on_the_way', ['due' => 'late']], [$reply->calls[0]->name, $reply->calls[0]->arguments]);
        }
        self::assertSame([], $this->log);
    }

    /** What the model garbles arrives as a call that is refused later, never as an error. */
    #[Test]
    public function strangeCallsBecomeCallsThatAreRefusedLater(): void
    {
        $calls = [
            ['function' => ['name' => 'a', 'arguments' => '{not json']], ['function' => ['name' => 'b', 'arguments' => '']], ['function' => ['name' => 'c', 'arguments' => 'null']],
            ['function' => ['name' => 'd', 'arguments' => '7']], ['function' => ['name' => 'e', 'arguments' => ['due' => 'late']]], ['function' => ['name' => ['x']]], 'text', ['name' => 'f', 'arguments' => '{}'],
        ];
        $reply = $this->client(new MockResponse(self::reply($calls)))->ask(self::QUESTION);
        self::assertSame([['a', false], ['b', null], ['c', null], ['d', false], ['e', ['due' => 'late']], ['', null], ['', null], ['f', []]], array_map(static fn (object $call): array => [$call->name, $call->arguments], $reply->calls));

        self::assertSame([], $this->client(new MockResponse('{"choices":[{"message":{"content":"Hello"},"finish_reason":"stop"}],"usage":{"prompt_tokens":5,"completion_tokens":5}}'))->ask(self::QUESTION)->calls);
    }

    /** @return iterable<string, array{string, int, int, bool, string}> body, status, cost, allowance used up, kind */
    public static function failures(): iterable
    {
        $error = static fn (int $code): string => '{"errors":[{"code":'.$code.',"message":"ZQXmessage"}]}';
        yield 'our settings are wrong' => [$error(10000), 401, 0, false, 'status'];
        yield 'our request is wrong' => [$error(5006), 400, 0, false, 'status'];
        yield 'the model is gone' => [$error(5007), 410, 0, false, 'status'];
        yield 'the free allowance is used up' => [$error(3036), 429, 0, true, 'status'];
        yield 'the model is busy' => [$error(3040), 429, 0, false, 'status'];
        yield 'the allowance\'s number on another status' => [$error(3036), 500, 0, false, 'status'];
        yield 'the provider is down' => ['ZQXmessage', 502, 0, false, 'status'];
        yield 'a redirect is not followed' => ['', 302, 0, false, 'status'];
        yield 'not JSON' => ['ZQXmessage', 200, self::WORST, false, 'unreadable'];
        yield 'no choice' => ['{"choices":[]}', 200, self::WORST, false, 'unreadable'];
        yield 'filtered' => ['{"choices":[{"message":{"content":"ZQXmessage"},"finish_reason":"content_filter"}],"usage":{"prompt_tokens":900,"completion_tokens":20}}', 200, 97, false, 'filtered'];
    }

    /**
     * The line is read as the server writes it: its log drops everything below an error, and shows the text and not the values beside it.
     *
     * *Mutations:* treat every 429 alike; log the reply; log a warning; keep the kind out of the text → red.
     */
    #[Test]
    #[DataProvider('failures')]
    public function aFailureCostsWhatItUsed(string $body, int $status, int $cost, bool $usedUp, string $kind): void
    {
        $failed = $this->failing($this->client(new MockResponse($body, ['http_code' => $status])));

        self::assertSame([$cost, $usedUp], [$failed->costMicrousd, $failed->allowanceUsedUp]);
        self::assertCount(1, $this->log);
        self::assertSame(['error', $kind, $status], [$this->log[0]['level'], $this->log[0]['context']['kind'], $this->log[0]['context']['status']]);
        self::assertStringContainsString('Ask: the model call failed ('.$kind.', status '.$status.', code ', $this->asTheServerWritesIt());
        self::assertCount(1, $this->sent, 'It was asked again.');
        $this->assertNothingSecret($failed);
    }

    /** It could use up the memory, which nothing can catch. *Mutation:* take the limit out → the reply is read → red. */
    #[Test]
    public function aReplyThatNeverEndsIsCutOff(): void
    {
        $chunks = static function (): \Generator {
            for ($i = 0; $i < 12; ++$i) {
                yield str_repeat('Z', 100_000);
            }
        };
        $failed = $this->failing($this->client(new MockResponse($chunks())));

        self::assertSame([self::WORST, 'no_answer'], [$failed->costMicrousd, $this->log[0]['context']['kind']]);
        self::assertContains('Accept-Encoding: identity', $this->sent[0]['options']['headers']);
        $this->assertNothingSecret($failed);
    }

    /** A reply that hides or invents what it used costs the most it could. The instructions alone are hundreds of tokens, so none is invented. */
    #[Test]
    public function aStrangeCountCostsTheMost(): void
    {
        foreach (['{}', '{"prompt_tokens":"900","completion_tokens":20}', '{"prompt_tokens":-1,"completion_tokens":20}', '{"prompt_tokens":0,"completion_tokens":0}', '{"prompt_tokens":900,"completion_tokens":100001}'] as $usage) {
            $reply = $this->client(new MockResponse('{"choices":[{"message":{"tool_calls":[]}}],"usage":'.$usage.'}'))->ask(self::QUESTION);
            self::assertSame([self::WORST, 0, 0], [$reply->costMicrousd, $reply->tokensIn, $reply->tokensOut], $usage);
        }
        self::assertSame(self::WORST, $this->client()->worstCaseMicrousd());
    }

    /**
     * Real sockets on this machine. Nobody listens on the first, and the second never finishes the handshake: nothing was sent, and it
     * costs nothing. The same one without a handshake gets the question and stays silent: it may have been answered and is paid for,
     * once. About 2 seconds.
     *
     * *Mutations:* charge nothing for a timeout; decide by `pretransfer_time` → red.
     */
    #[Test]
    public function noAnswerCostsTheMostAndNoConnectionCostsNothing(): void
    {
        $silent = stream_socket_server('tcp://127.0.0.1:0');
        self::assertIsResource($silent);
        $closed = stream_socket_server('tcp://127.0.0.1:0');
        self::assertIsResource($closed);
        $closedAddress = (string) stream_socket_get_name($closed, false);
        fclose($closed);

        $silentAddress = (string) stream_socket_get_name($silent, false);
        foreach (['https://'.$closedAddress => ['not_sent', 0], 'https://'.$silentAddress => ['not_sent', 0], 'http://'.$silentAddress => ['no_answer', self::WORST]] as $address => [$kind, $cost]) {
            $this->log = [];
            $started = hrtime(true);
            $failed = $this->failing($this->clientOn(self::to($address.'/', HttpClient::create())));
            self::assertLessThan(5.0, (hrtime(true) - $started) / 1e9);
            self::assertSame([$kind, $cost], [$this->log[0]['context']['kind'], $failed->costMicrousd], $address);
            $this->assertNothingSecret($failed);
        }
        fclose($silent);
    }

    /** @return iterable<string, array{array{string, string, string}, string|null}> provider, account, token => the setting that is named */
    public static function settings(): iterable
    {
        $account = str_repeat('a1', 16);
        $token = str_repeat('t', 40);
        yield 'switched off' => [['none', '', ''], null];
        yield 'switched off, with a key' => [['none', $account, $token], null];
        yield 'an unknown provider' => [['openai', $account, $token], 'AI_PROVIDER'];
        yield 'nothing' => [['', $account, $token], 'AI_PROVIDER'];
        yield 'no account' => [['cloudflare', '', $token], 'AI_PROVIDER_ACCOUNT'];
        yield 'an account that changes the address' => [['cloudflare', '../'.substr($account, 3), $token], 'AI_PROVIDER_ACCOUNT'];
        yield 'an account with a line break' => [['cloudflare', $account."\n", $token], 'AI_PROVIDER_ACCOUNT'];
        yield 'no token' => [['cloudflare', $account, ''], 'AI_PROVIDER_TOKEN'];
        yield 'a token with another header' => [['cloudflare', $account, $token."\r\nX: y"], 'AI_PROVIDER_TOKEN'];
        yield 'a placeholder' => [['cloudflare', $account, 'your token'], 'AI_PROVIDER_TOKEN'];
        yield 'a placeholder in one word' => [['cloudflare', $account, 'CHANGE_ME'], 'AI_PROVIDER_TOKEN'];
    }

    /**
     * Asking whether it is ready never logs, because pages ask too. The log names the setting and never its value.
     *
     * *Mutation:* accept any token → red.
     *
     * @param array{string, string, string} $settings
     */
    #[Test]
    #[DataProvider('settings')]
    public function aWrongSettingSwitchesItOffAndIsNamed(array $settings, ?string $named): void
    {
        $client = new CloudflareModelClient(new MockHttpClient(), $this->logger(), ...$settings);
        self::assertFalse($client->isReady());
        self::assertSame([], $this->log);
        $client->logWhyNotReady();
        self::assertSame(null === $named ? [] : [['error', 'Ask is switched off: '.$named.' is missing or has the wrong shape.', []]], array_map(array_values(...), $this->log));

        self::assertTrue($this->client()->isReady(), 'Control: the right shapes are accepted.');
    }

    /** *Mutation:* leave `__debugInfo()` out → red. */
    #[Test]
    public function itCannotBePrintedOrWrittenDown(): void
    {
        $client = $this->client();
        ob_start();
        var_dump($client);
        $shown = print_r($client, true).ob_get_clean();
        self::assertStringNotContainsString($this->token, $shown);
        self::assertStringNotContainsString($this->account, $shown);

        $this->expectException(\LogicException::class);
        serialize($client);
    }

    /** @param list<mixed>|null $calls */
    private static function reply(?array $calls = null): string
    {
        return json_encode([
            'choices' => [['message' => ['content' => null, 'tool_calls' => $calls ?? [['id' => 'x', 'type' => 'function', 'function' => ['name' => 'purchases_on_the_way', 'arguments' => '{"due":"late"}']]]], 'finish_reason' => 'tool_calls']],
            'usage' => ['prompt_tokens' => 900, 'completion_tokens' => 20],
        ], \JSON_THROW_ON_ERROR);
    }

    private function client(?MockResponse $response = null): CloudflareModelClient
    {
        $this->sent = [];
        $this->log = [];

        return $this->clientOn(new MockHttpClient(function (string $method, string $url, array $options) use ($response): MockResponse {
            $this->sent[] = ['method' => $method, 'url' => $url, 'options' => $options];

            return $response ?? new MockResponse(self::reply());
        }));
    }

    private function clientOn(HttpClientInterface $http): CloudflareModelClient
    {
        return new CloudflareModelClient($http, $this->logger(), 'cloudflare', $this->account, $this->token);
    }

    private function failing(CloudflareModelClient $client): ModelFailed
    {
        try {
            $client->ask(self::QUESTION);
        } catch (ModelFailed $failed) {
            return $failed;
        }
        self::fail('There was a reply.');
    }

    private function assertNothingSecret(ModelFailed $failed): void
    {
        $said = json_encode($this->log, \JSON_THROW_ON_ERROR).$this->asTheServerWritesIt().' '.$failed;
        foreach ([$this->token, $this->account, 'cloudflare.com', 'ZQX', '127.0.0.1'] as $secret) {
            self::assertStringNotContainsString($secret, $said);
        }
        self::assertNull($failed->getPrevious());
    }

    /** The recorded lines through Symfony's own logger, at the level it has when nobody sets one. */
    private function asTheServerWritesIt(): string
    {
        $file = fopen('php://memory', 'w+');
        \assert(\is_resource($file));
        $logger = new Logger(LogLevel::ERROR, $file);
        foreach ($this->log as $line) {
            $logger->log($line['level'], $line['message'], $line['context']);
        }

        return (string) stream_get_contents($file, offset: 0);
    }

    private function logger(): AbstractLogger
    {
        return new class($this->log) extends AbstractLogger {
            /** @param list<array{level: mixed, message: string, context: array<string, mixed>}> $lines */
            public function __construct(private array &$lines)
            {
            }

            public function log($level, string|\Stringable $message, array $context = []): void
            {
                $this->lines[] = ['level' => $level, 'message' => (string) $message, 'context' => $context];
            }
        };
    }

    /** The real client, sent to an address on this machine and given less time. */
    private static function to(string $address, HttpClientInterface $client): HttpClientInterface
    {
        return new class($address, $client) implements HttpClientInterface {
            public function __construct(private readonly string $address, private readonly HttpClientInterface $client)
            {
            }

            public function request(string $method, string $url, array $options = []): ResponseInterface
            {
                return $this->client->request($method, $this->address, ['timeout' => 1, 'max_duration' => 1] + $options);
            }

            public function stream(ResponseInterface|iterable $responses, ?float $timeout = null): ResponseStreamInterface
            {
                return $this->client->stream($responses, $timeout);
            }

            public function withOptions(array $options): static
            {
                return $this;
            }
        };
    }
}
