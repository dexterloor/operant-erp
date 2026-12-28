<?php

declare(strict_types=1);

namespace App\Tests\Ask;

use ErpAiEval\Key;
use ErpAiEval\Main;
use ErpAiEval\Models;
use ErpAiEval\Output;
use ErpAiEval\StreamTransport;
use ErpAiEval\Transport;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Test;
use PHPUnit\Framework\TestCase;

require_once \dirname(__DIR__, 2).'/bin/ai-eval.php';

/**
 * The trial script never shows or stores the provider's key. Every key here is made up at run time, every reply is made up,
 * and the only sockets opened are on this machine. `EntryPointScanTest` rule 7 holds the other half: the script parses the
 * key file into variables and never into the environment.
 */
final class AiEvalKeyTest extends TestCase
{
    private string $root;

    private string $account;

    private string $token;

    /** @var array{array<string, mixed>, array<string, mixed>} what the application's own settings put there */
    private array $environment;

    protected function setUp(): void
    {
        // The application reads the same two names from `.env`, and the script refuses to run when it sees them.
        $this->environment = [$_ENV, $_SERVER];
        foreach (Key::NAMES as $name) {
            unset($_ENV[$name], $_SERVER[$name]);
        }
        $this->root = sys_get_temp_dir().'/ai-eval-'.bin2hex(random_bytes(6));
        mkdir($this->root, 0o700);
        $this->account = bin2hex(random_bytes(16));
        $this->token = 'made-up_'.bin2hex(random_bytes(16));
        $this->writeKeyFile("AI_PROVIDER_ACCOUNT={$this->account}\nAI_PROVIDER_TOKEN={$this->token}\n");
    }

    protected function tearDown(): void
    {
        [$_ENV, $_SERVER] = $this->environment;
        foreach ([...$this->records(), $this->root.'/'.Key::FILE] as $file) {
            @unlink($file);
        }
        foreach (['/backend/var/ai-eval', '/backend/var', '/backend', ''] as $directory) {
            @rmdir($this->root.$directory);
        }
    }

    #[Test]
    public function theKeyGoesToTheProviderAndNowhereElse(): void
    {
        $before = getenv();
        $transport = self::answering(200, self::reply([['name' => 'items_to_reorder', 'arguments' => '{}']]));
        [$exit, $printed] = $this->trial(['--model=glm'], $transport);

        self::assertSame(Main::EXIT_OK, $exit, $printed);
        self::assertCount(40, $transport->sent);
        self::assertSame('https://api.cloudflare.com/client/v4/accounts/'.$this->account.'/ai/v1/chat/completions', $transport->sent[0]['url']);
        self::assertContains('Authorization: Bearer '.$this->token, $transport->sent[0]['headers']);
        $this->assertNoKeyIn($transport->sent[0]['body']);
        self::assertStringStartsWith(Key::FOUND."\n", $printed);
        $this->assertNoKeyIn($printed);
        self::assertSame($before, getenv());
        $this->assertNoKeyIn(json_encode([$_ENV, $_SERVER], \JSON_PARTIAL_OUTPUT_ON_ERROR | \JSON_INVALID_UTF8_SUBSTITUTE) ?: '');
    }

    #[Test]
    public function aRecordKeepsOnlyTheCallsTheFinishReasonAndTheTokenCounts(): void
    {
        $body = json_encode(['id' => 'reply-id', 'system_fingerprint' => 'print', 'choices' => [[
            'message' => ['role' => 'assistant', 'content' => 'some prose', 'reasoning_content' => 'some thoughts',
                'tool_calls' => [['id' => 'call-id', 'type' => 'function', 'function' => ['name' => 'items_to_reorder', 'arguments' => '{}']]]],
            'finish_reason' => 'tool_calls',
        ]], 'usage' => ['prompt_tokens' => 900, 'completion_tokens' => 20, 'completion_tokens_details' => ['reasoning_tokens' => 5]]], \JSON_THROW_ON_ERROR);
        [$exit] = $this->trial(['--model=glm'], self::answering(200, $body));

        self::assertSame(Main::EXIT_OK, $exit);
        self::assertCount(1, $this->records());
        $record = json_decode((string) file_get_contents($this->records()[0]), true, 512, \JSON_THROW_ON_ERROR);
        self::assertSame(['model', 'at', 'tools', 'set', 'address', 'settings', 'questions_sha256', 'tools_sha256', 'results'], array_keys($record));
        self::assertSame(Models::ALL['glm']['settings'], $record['settings']);
        self::assertSame(hash_file('sha256', \dirname(__DIR__).'/Fixtures/ai/tools.json'), $record['tools_sha256']);
        self::assertSame(Models::ALL['glm']['id'], $record['model']);
        $first = $record['results'][0];
        unset($first['seconds']);
        self::assertSame(['question' => 'D01', 'group' => 'reorder', 'answerable' => true, 'right' => true, 'right_without_joining' => true, 'joined' => false, 'reason_matches' => null, 'permitted' => true, 'outside' => false,
            'tidied' => false, 'slow' => false, 'tries' => 1, 'calls' => [['name' => 'items_to_reorder', 'arguments' => []]], 'finish_reason' => 'tool_calls', 'tokens' => ['in' => 900, 'out' => 20, 'thinking' => 5]], $first);
    }

    /** @return iterable<string, array{string}> */
    public static function eachSecret(): iterable
    {
        yield 'the token' => ['token'];
        yield 'the account id' => ['account'];
    }

    #[Test]
    #[DataProvider('eachSecret')]
    public function aRecordThatWouldHoldTheKeyIsNotWritten(string $which): void
    {
        $secret = 'token' === $which ? $this->token : strtoupper($this->account);
        $arguments = json_encode(['supplier' => 'x '.$secret.' y'], \JSON_THROW_ON_ERROR);
        [$exit, $printed] = $this->trial(['--model=glm'], self::answering(200, self::reply([['name' => 'items_to_reorder', 'arguments' => $arguments]])));

        self::assertSame(Main::EXIT_REFUSED, $exit);
        self::assertStringEndsWith(Main::NOT_RECORDED."\n", $printed);
        self::assertSame([], $this->records());
        $this->assertNoKeyIn($printed);
    }

    /** @return iterable<string, array{int, string}> */
    public static function failures(): iterable
    {
        yield 'no answer' => [0, 'the provider could not be reached.'];
        yield 'redirect' => [302, 'the provider answered with a redirect, which is never followed.'];
        yield 'bad request' => [400, 'the request was refused. If this is the first question, check the key file or try --address=run.'];
        yield 'bad key' => [401, 'the key was not accepted.'];
        yield 'not allowed' => [403, 'this account may not use this model.'];
        yield 'gone' => [410, 'the model is not there any more.'];
        yield 'used up or busy' => [429, 'the free allowance for today is used up, or the model is busy.'];
        yield 'broken' => [500, 'the provider failed.'];
    }

    #[Test]
    #[DataProvider('failures')]
    public function aFailurePrintsOnlyTheModelTheStatusAndAFixedSentence(int $status, string $sentence): void
    {
        $transport = self::answering($status, 'refused for account '.$this->account.' with token '.$this->token);
        [$exit, $printed] = $this->trial(['--model=gemma'], $transport);

        self::assertSame(Main::EXIT_NO_SCORE, $exit);
        self::assertSame(Key::FOUND."\ngemma: no score. Stopped at D01 after 0 answers. HTTP status {$status}: {$sentence}\n", $printed);
        self::assertSame([], $this->records());
        self::assertCount(\in_array($status, [0, 429, 500], true) ? 4 : 1, $transport->sent, 'Only a passing fault is tried again.');
    }

    #[Test]
    public function anExceptionPrintsItsClassOnly(): void
    {
        $transport = new class implements Transport {
            public function post(string $url, array $headers, string $body): array
            {
                throw new \RuntimeException($url.implode('', $headers));
            }
        };
        [$exit, $printed] = $this->trial(['--model=glm'], $transport);
        self::assertSame(Main::EXIT_REFUSED, $exit);
        self::assertSame(Key::FOUND."\nfailed (RuntimeException); stopped.\n", $printed);
    }

    /** PHP's own warning would print the address, and the address holds the account id. */
    #[Test]
    public function aDeadConnectionWarnsNobody(): void
    {
        $warnings = [];
        error_clear_last();
        ob_start();
        set_error_handler(static function (int $level, string $message) use (&$warnings): bool {
            $warnings[] = $message;

            return true;
        });
        try {
            $answer = (new StreamTransport())->post('http://127.0.0.1:'.self::freePort().'/'.$this->account, ['Authorization: Bearer '.$this->token], '{}');
        } finally {
            restore_error_handler();
            $printed = (string) ob_get_clean();
        }
        self::assertSame(['status' => 0, 'body' => ''], $answer);
        self::assertSame([[], '', null], [$warnings, $printed, error_get_last()]);
    }

    #[Test]
    public function aRedirectIsNotFollowed(): void
    {
        $port = self::freePort();
        $server = proc_open([\PHP_BINARY, '-S', '127.0.0.1:'.$port, \dirname(__DIR__).'/DemoSeed/support/stub-api.php'],
            [0 => ['pipe', 'r'], 1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes, null, ['PATH' => (string) getenv('PATH')]);
        self::assertIsResource($server);
        try {
            $deadline = microtime(true) + 10;
            do {
                usleep(50_000);
                $answer = (new StreamTransport())->post('http://127.0.0.1:'.$port.'/redirect', [], '{}');
            } while (0 === $answer['status'] && microtime(true) < $deadline);
        } finally {
            proc_terminate($server);
            proc_close($server);
        }
        self::assertSame(302, $answer['status']);
    }

    /** Stated, not left to PHP's default, so that switching them off can't go unnoticed. */
    #[Test]
    public function certificatesAreChecked(): void
    {
        self::assertSame(['verify_peer' => true, 'verify_peer_name' => true], StreamTransport::options([], '')['ssl']);
    }

    #[Test]
    public function tracesCarryNoArguments(): void
    {
        $before = ini_set('zend.exception_ignore_args', '0');
        try {
            $this->trial(['--model=glm'], self::answering(401, ''));
            self::assertSame('1', ini_get('zend.exception_ignore_args'));
        } finally {
            ini_set('zend.exception_ignore_args', (string) $before);
        }
    }

    #[Test]
    public function aDumpOfTheKeyShowsNothing(): void
    {
        $key = new Key($this->account, $this->token);
        $this->assertNoKeyIn(print_r($key, true));
        $this->assertNoKeyIn(json_encode($key, \JSON_THROW_ON_ERROR));
        ob_start();
        var_dump($key);
        $this->assertNoKeyIn((string) ob_get_clean());
    }

    #[Test]
    public function aLineThatHoldsTheKeyIsNotPrinted(): void
    {
        $stream = fopen('php://memory', 'w+');
        self::assertIsResource($stream);
        $output = new Output($stream);
        $output->guard(new Key($this->account, $this->token));
        foreach (['x '.$this->token, 'x '.$this->account, 'fine'] as $line) {
            $output->line($line);
        }
        rewind($stream);
        $withheld = "(a line was withheld because it contained the key)\n";
        self::assertSame($withheld.$withheld."fine\n", stream_get_contents($stream));
    }

    #[Test]
    public function aKeyIsNeverAnArgument(): void
    {
        foreach (['--token='.$this->token, '--account='.$this->account, $this->token, '--model='.$this->token] as $argument) {
            $transport = self::answering(200, '{}');
            self::assertSame([Main::EXIT_REFUSED, Main::USAGE."\n"], $this->trial([$argument], $transport));
            self::assertSame([], $transport->sent);
        }
    }

    #[Test]
    public function aKeyInTheEnvironmentIsRefused(): void
    {
        foreach (Key::NAMES as $name) {
            $_SERVER[$name] = 'made-up';
            try {
                $transport = self::answering(200, '{}');
                self::assertSame([Main::EXIT_REFUSED, Key::IN_ENVIRONMENT."\n"], $this->trial([], $transport));
                self::assertSame([], $transport->sent);
            } finally {
                unset($_SERVER[$name]);
            }
        }
    }

    #[Test]
    public function aMissingOrUnusableKeyFileIsNamedWithoutItsContents(): void
    {
        foreach ([
            "AI_PROVIDER_ACCOUNT={$this->account}\n",
            "AI_PROVIDER_ACCOUNT=\nAI_PROVIDER_TOKEN={$this->token}\n",
            "AI_PROVIDER_ACCOUNT={$this->account}/x\nAI_PROVIDER_TOKEN={$this->token}\n",
            "AI_PROVIDER_ACCOUNT={$this->account}\nAI_PROVIDER_TOKEN=\"{$this->token} more\"\n",
            "AI_PROVIDER_ACCOUNT={$this->account}\nAI_PROVIDER_TOKEN={$this->token} more\n",
        ] as $contents) {
            $this->writeKeyFile($contents);
            self::assertSame([Main::EXIT_REFUSED, Key::UNUSABLE."\n"], $this->trial([], self::answering(200, '{}')));
        }
        unlink($this->root.'/'.Key::FILE);
        self::assertSame([Main::EXIT_REFUSED, Key::MISSING."\n"], $this->trial([], self::answering(200, '{}')));
    }

    /**
     * @param list<string> $arguments
     *
     * @return array{int, string}
     */
    private function trial(array $arguments, Transport $transport): array
    {
        $stream = fopen('php://memory', 'w+');
        self::assertIsResource($stream);
        $exit = Main::run(['ai-eval.php', ...$arguments], $transport, $stream, $this->root, static function (): void {});
        rewind($stream);

        return [$exit, (string) stream_get_contents($stream)];
    }

    private function writeKeyFile(string $contents): void
    {
        file_put_contents($this->root.'/'.Key::FILE, $contents);
    }

    /** @return list<string> */
    private function records(): array
    {
        return glob($this->root.'/backend/var/ai-eval/*') ?: [];
    }

    private function assertNoKeyIn(string $text): void
    {
        self::assertFalse(false !== stripos($text, $this->account) || false !== stripos($text, $this->token), 'The key is in it.');
    }

    /** @param list<array{name: string, arguments: string}> $calls */
    private static function reply(array $calls): string
    {
        return json_encode(['choices' => [['message' => ['content' => null, 'tool_calls' => array_map(static fn (array $call): array => ['type' => 'function', 'function' => $call], $calls)], 'finish_reason' => 'tool_calls']]], \JSON_THROW_ON_ERROR);
    }

    /** @return Transport&object{sent: list<array{url: string, headers: list<string>, body: string}>} */
    private static function answering(int $status, string $body): Transport
    {
        return new class($status, $body) implements Transport {
            /** @var list<array{url: string, headers: list<string>, body: string}> */
            public array $sent = [];

            public function __construct(private readonly int $status, private readonly string $body)
            {
            }

            public function post(string $url, array $headers, string $body): array
            {
                $this->sent[] = ['url' => $url, 'headers' => $headers, 'body' => $body];

                return ['status' => $this->status, 'body' => $this->body];
            }
        };
    }

    private static function freePort(): int
    {
        $socket = stream_socket_server('tcp://127.0.0.1:0');
        self::assertIsResource($socket);
        $port = (int) substr((string) strrchr((string) stream_socket_get_name($socket, false), ':'), 1);
        fclose($socket);

        return $port;
    }
}
