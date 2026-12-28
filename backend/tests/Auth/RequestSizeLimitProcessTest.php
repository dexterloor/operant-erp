<?php

declare(strict_types=1);

namespace App\Tests\Auth;

use App\Tests\Support\ServedApi;
use PHPUnit\Framework\Attributes\Test;
use PHPUnit\Framework\TestCase;

/**
 * G-121 over a real socket: chunked bodies with no `Content-Length`, which the in-process client can't send. Nothing here reaches
 * a database.
 *
 * Mutation: read the whole body before measuring it → the large `PATCH` dies on the memory limit and answers 500.
 */
final class RequestSizeLimitProcessTest extends TestCase
{
    private const AUTH_LIMIT = 32_768;

    private static ?ServedApi $api = null;

    public static function setUpBeforeClass(): void
    {
        self::$api = ServedApi::withoutServices('64M');
    }

    public static function tearDownAfterClass(): void
    {
        self::$api?->stop();
        self::$api = null;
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
        \assert(null !== self::$api);
        $socket = self::$api->connect();
        fwrite($socket, self::$api->request($method, $path, ['Content-Type' => 'application/json', 'Transfer-Encoding' => 'chunked']));
        self::chunk($socket, '{"x":"');
        for ($left = $bytes - 8; $left > 0; $left -= $size) {
            $size = min($left, 1_000_000);
            self::chunk($socket, str_repeat('a', $size));
        }
        self::chunk($socket, '"}');
        fwrite($socket, "0\r\n\r\n");

        return ServedApi::answer($socket);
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
