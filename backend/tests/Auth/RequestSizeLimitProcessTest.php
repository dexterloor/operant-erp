<?php

declare(strict_types=1);

namespace App\Tests\Auth;

use App\Platform\Tenancy\DatabaseRoles;
use PHPUnit\Framework\Attributes\Test;
use PHPUnit\Framework\TestCase;

/**
 * G-121 over a real socket: `php -S` on the application's own front controller, sent chunked bodies with no `Content-Length`,
 * which the in-process client can't send. Nothing here reaches a database: every address in the environment is dead.
 *
 * Mutation: read the whole body before measuring it → the large `PATCH` dies on the memory limit and answers 500.
 */
final class RequestSizeLimitProcessTest extends TestCase
{
    private const AUTH_LIMIT = 32_768;

    /** @var resource|null */
    private static $server;

    private static int $port = 0;

    private static string $cache = '';

    public static function setUpBeforeClass(): void
    {
        $probe = stream_socket_server('tcp://127.0.0.1:0');
        self::assertIsResource($probe);
        self::$port = (int) substr((string) strrchr((string) stream_socket_get_name($probe, false), ':'), 1);
        fclose($probe);

        $dsn = static fn (string $role): string => 'postgresql://'.$role.':x@127.0.0.1:1/erp?serverVersion=17&charset=utf8';
        self::$cache = sys_get_temp_dir().'/erp-size-limit-'.bin2hex(random_bytes(6));
        self::$server = proc_open(
            [\PHP_BINARY, '-d', 'memory_limit=64M', '-S', '127.0.0.1:'.self::$port, '-t', 'public', 'public/index.php'],
            [0 => ['file', '/dev/null', 'r'], 1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']],
            $pipes,
            \dirname(__DIR__, 2),
            [
                'APP_ENV' => 'dev',
                'APP_DEBUG' => '0',
                'APP_CACHE_DIR' => self::$cache,
                'APP_RUNTIME_OPTIONS' => '{"disable_dotenv":true}',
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
                'PATH' => (string) getenv('PATH'),
            ],
        );
        self::assertIsResource(self::$server);
        for ($deadline = microtime(true) + 10; microtime(true) < $deadline; usleep(100_000)) {
            if (false !== $socket = @fsockopen('127.0.0.1', self::$port, $errno, $error, 0.2)) {
                fclose($socket);

                return;
            }
        }
        self::fail('The server did not start.');
    }

    public static function tearDownAfterClass(): void
    {
        if (\is_resource(self::$server)) {
            proc_terminate(self::$server);
            proc_close(self::$server);
        }
        if (is_dir(self::$cache)) {
            exec('rm -rf '.escapeshellarg(self::$cache));
        }
    }

    #[Test]
    public function aChunkedBodyIsMeasuredAsItIsRead(): void
    {
        self::assertSame(422, self::chunked('POST', '/api/v1/auth/token', self::AUTH_LIMIT)['status'], 'A chunked body at the limit was not read.');

        $over = self::chunked('POST', '/api/v1/auth/token', self::AUTH_LIMIT + 1);
        self::assertSame(413, $over['status'], $over['body']);
        self::assertStringContainsString('"urn:erp:problem:payload-too-large"', $over['body']);
    }

    /** PHP applies its own limit to a `POST` only, so a `PATCH` would be read whole: more than this process may hold. */
    #[Test]
    public function aBodyLargerThanTheMemoryLimitIsRefusedAndNotLoaded(): void
    {
        $answer = self::chunked('PATCH', '/api/v1/items/00000000-0000-4000-8000-000000000000', 80 * 1024 * 1024);
        self::assertSame(413, $answer['status'], substr($answer['body'], 0, 300));
    }

    /** @return array{status: int, body: string} */
    private static function chunked(string $method, string $path, int $bytes): array
    {
        $socket = fsockopen('127.0.0.1', self::$port, $errno, $error, 5);
        self::assertIsResource($socket);
        stream_set_timeout($socket, 60);
        fwrite($socket, $method.' '.$path." HTTP/1.1\r\nHost: localhost\r\nAccept: application/json\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n");
        self::chunk($socket, '{"x":"');
        for ($left = $bytes - 8; $left > 0; $left -= $size) {
            $size = min($left, 1_000_000);
            self::chunk($socket, str_repeat('a', $size));
        }
        self::chunk($socket, '"}');
        fwrite($socket, "0\r\n\r\n");
        $answer = (string) stream_get_contents($socket);
        fclose($socket);
        self::assertSame(1, preg_match('/\AHTTP\/1\.[01] (\d{3}) /', $answer, $match), 'No answer came back: '.substr($answer, 0, 200));

        return ['status' => (int) $match[1], 'body' => (string) strstr($answer, "\r\n\r\n")];
    }

    /** @param resource $socket */
    private static function chunk($socket, string $data): void
    {
        $framed = dechex(\strlen($data))."\r\n".$data."\r\n";
        for ($sent = 0; $sent < \strlen($framed); $sent += $written) {
            $written = (int) @fwrite($socket, substr($framed, $sent));
            if (0 === $written) {
                return;
            }
        }
    }
}
