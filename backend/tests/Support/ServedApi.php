<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Platform\Tenancy\DatabaseRoles;
use PHPUnit\Framework\Assert;

/**
 * The application behind a real socket: `php -S` on its own front controller, in processes of their own, so a test can send what
 * the in-process client can't: a chunked body, or requests that are really in flight together.
 *
 * The child gets only the variables named here and reads no dotenv file. `stop()` ends only the processes this class started.
 */
final class ServedApi
{
    /** Never the schema owner's login: the served application refuses to start beside it. */
    private const FROM_THIS_RUN = ['APP_SECRET', 'AUTH_TOKEN_SIGNING_KEY', 'AUTH_EMAIL_HASH_KEY', 'AUTH_CREDENTIAL_MAC_KEY', 'MESSENGER_TRANSPORT_DSN', 'DEFAULT_URI', 'APP_DATABASE_URL', 'AI_DATABASE_URL', 'AUTH_DATABASE_URL', 'AUTHLOG_DATABASE_URL', 'RATELIMIT_DATABASE_URL'];

    /** @param resource $process */
    private function __construct(private $process, private readonly int $port, private readonly string $cache)
    {
    }

    /** Every address is dead: for what is answered before a database is asked. */
    public static function withoutServices(string $memoryLimit): self
    {
        $dsn = static fn (string $role): string => 'postgresql://'.$role.':x@127.0.0.1:1/erp?serverVersion=17&charset=utf8';

        return self::start(1, $memoryLimit, [
            'APP_SECRET' => str_repeat('s', 32),
            'AUTH_TOKEN_SIGNING_KEY' => str_repeat('k', 32),
            'AUTH_EMAIL_HASH_KEY' => str_repeat('e', 32),
            'AUTH_CREDENTIAL_MAC_KEY' => base64_encode(str_repeat('c', 32)),
            'MESSENGER_TRANSPORT_DSN' => 'redis://:x@127.0.0.1:1',
            'DEFAULT_URI' => 'http://localhost',
            'APP_DATABASE_URL' => $dsn(DatabaseRoles::APP),
            'AI_DATABASE_URL' => $dsn(DatabaseRoles::AI),
            'AUTH_DATABASE_URL' => $dsn(DatabaseRoles::AUTH),
            'AUTHLOG_DATABASE_URL' => $dsn(DatabaseRoles::AUTH_LOG),
            'RATELIMIT_DATABASE_URL' => $dsn(DatabaseRoles::RATE_LIMIT),
        ]);
    }

    /**
     * The database and the keys of this test run, so rows seeded here can sign in there. Answers `$workers` at a time, each on
     * Postgres backends of its own: the tests' pooler gives a login one, which would put the requests in a queue.
     */
    public static function onTheTestDatabase(int $workers): self
    {
        $env = [];
        foreach (self::FROM_THIS_RUN as $name) {
            Assert::assertIsString($_SERVER[$name] ?? null, $name.' is not set for the tests.');
            $env[$name] = $_SERVER[$name];
        }
        $direct = parse_url((string) $_SERVER['APP_DIRECT_DATABASE_URL']);
        foreach (preg_grep('/^postgresql:/', $env) ?: [] as $name => $url) {
            $env[$name] = (string) preg_replace('~@[^/]+/~', '@'.($direct['host'] ?? '').':'.($direct['port'] ?? '').'/', $url);
        }
        $server = self::start($workers, '256M', $env);
        // The first request builds the container; the next ones must not wait for it.
        $server->together([$server->request('GET', '/api/v1/me')]);

        return $server;
    }

    /** @param array<string, string> $env */
    private static function start(int $workers, string $memoryLimit, array $env): self
    {
        $probe = stream_socket_server('tcp://127.0.0.1:0');
        Assert::assertIsResource($probe);
        $port = (int) substr((string) strrchr((string) stream_socket_get_name($probe, false), ':'), 1);
        fclose($probe);

        $cache = sys_get_temp_dir().'/erp-served-api-'.bin2hex(random_bytes(6));
        // A busy machine must not end a request at php.ini's time limit, whose message would be sent with a 200.
        // Without the E in `variables_order` the process ignores the environment given here and reads `.env` instead.
        $process = proc_open(
            [\PHP_BINARY, '-d', 'variables_order=EGPCS', '-d', 'max_execution_time=600', '-d', 'display_errors=0', '-d', 'memory_limit='.$memoryLimit, '-d', 'zend.exception_ignore_args=1', '-S', '127.0.0.1:'.$port, '-t', 'public', 'public/index.php'],
            [0 => ['file', '/dev/null', 'r'], 1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']],
            $pipes,
            \dirname(__DIR__, 2),
            // libpq's look for a Kerberos login crashes a forked worker on macOS.
            $env + ['PGGSSENCMODE' => 'disable', 'APP_RUNTIME_OPTIONS' => '{"disable_dotenv":true}', 'APP_ENV' => 'dev', 'APP_DEBUG' => '0', 'APP_CACHE_DIR' => $cache, 'PATH' => (string) getenv('PATH')]
                + ($workers > 1 ? ['PHP_CLI_SERVER_WORKERS' => (string) $workers] : []),
        );
        Assert::assertIsResource($process);
        $server = new self($process, $port, $cache);
        for ($deadline = microtime(true) + 10; microtime(true) < $deadline; usleep(100_000)) {
            if (false !== $socket = @fsockopen('127.0.0.1', $port, $errno, $error, 0.2)) {
                fclose($socket);

                return $server;
            }
        }
        $server->stop();
        Assert::fail('The server did not start.');
    }

    public function stop(): void
    {
        if (\is_resource($this->process)) {
            // The workers outlive their parent, so they are stopped by name.
            $parent = proc_get_status($this->process)['pid'];
            exec('pgrep -P '.$parent, $workers);
            proc_terminate($this->process);
            foreach ($workers as $worker) {
                posix_kill((int) $worker, \SIGTERM);
            }
            proc_close($this->process);
        }
        if (is_dir($this->cache)) {
            exec('rm -rf '.escapeshellarg($this->cache));
        }
    }

    /** @return resource */
    public function connect()
    {
        $socket = fsockopen('127.0.0.1', $this->port, $errno, $error, 5);
        Assert::assertIsResource($socket);
        stream_set_timeout($socket, 60);

        return $socket;
    }

    /**
     * @param array<string, string>     $headers
     * @param array<string, mixed>|null $body
     */
    public function request(string $method, string $path, array $headers = [], ?array $body = null): string
    {
        $content = null === $body ? '' : json_encode($body, \JSON_THROW_ON_ERROR);
        $headers += ['Host' => 'localhost', 'Accept' => 'application/json', 'Connection' => 'close']
            + (null === $body ? [] : ['Content-Type' => 'application/json', 'Content-Length' => (string) \strlen($content)]);
        $lines = array_map(static fn (string $name, string $value): string => $name.': '.$value, array_keys($headers), $headers);

        return $method.' '.$path." HTTP/1.1\r\n".implode("\r\n", $lines)."\r\n\r\n".$content;
    }

    /**
     * Sends every request before reading any answer.
     *
     * @param list<string> $requests
     *
     * @return list<array{status: int, body: string}>
     */
    public function together(array $requests): array
    {
        $sockets = array_map(fn (): mixed => $this->connect(), $requests);
        foreach ($requests as $i => $request) {
            fwrite($sockets[$i], $request);
        }

        return array_map(self::answer(...), $sockets);
    }

    /**
     * @param resource $socket
     *
     * @return array{status: int, body: string}
     */
    public static function answer($socket): array
    {
        $answer = (string) stream_get_contents($socket);
        fclose($socket);
        Assert::assertSame(1, preg_match('/\AHTTP\/1\.[01] (\d{3}) /', $answer, $match), 'No answer came back: '.substr($answer, 0, 200));

        return ['status' => (int) $match[1], 'body' => substr((string) strstr($answer, "\r\n\r\n"), 4)];
    }
}
