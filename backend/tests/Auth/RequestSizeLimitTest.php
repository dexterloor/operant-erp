<?php

declare(strict_types=1);

namespace App\Tests\Auth;

use App\Platform\Http\RequestSizeLimit;
use PHPUnit\Framework\Attributes\Test;

/**
 * G-121: a body over the limit is refused 413 before anything decodes it, signed in or not. The limits are written here as
 * numbers, because they are published. {@see RequestSizeLimitProcessTest} sends what this client can't: a chunked body.
 *
 * Mutations: remove `isMainRequest()` → the 413 becomes a 500; compare with `>=` → the two bodies at the limit are refused;
 * priority below 32 → the signed-out 413 becomes a 401; drop `rawurldecode()` → the escaped address gets the larger limit.
 */
final class RequestSizeLimitTest extends AuthTestCase
{
    private const AUTH_LIMIT = 32_768;

    private const LIMIT = 131_072;

    #[Test]
    public function theLimitsAreThePublishedOnes(): void
    {
        self::assertSame([self::AUTH_LIMIT, self::LIMIT], [RequestSizeLimit::PRE_AUTHENTICATION_BYTES, RequestSizeLimit::BYTES]);
    }

    #[Test]
    public function aBodyAtTheLimitIsReadAndOneByteMoreIsRefused(): void
    {
        $this->sendRawBody('POST', '/auth/token', self::padded(self::AUTH_LIMIT));
        self::assertSame(422, $this->httpStatus(), 'A body of exactly the limit was not read.');

        $this->sendRawBody('POST', '/auth/token', self::padded(self::AUTH_LIMIT + 1));
        $this->assertTooLarge(self::AUTH_LIMIT);
        self::assertSame(0, (int) $this->owner()->fetchOne('SELECT (SELECT count(*) FROM auth_attempt) + (SELECT count(*) FROM auth_ip_budget) + (SELECT count(*) FROM auth_lockout)'),
            'A refused body was counted as an attempt to sign in.');

        $this->actAs(self::TENANT_A);
        $this->sendRawBody('POST', '/items', self::padded(self::LIMIT));
        self::assertNotSame(413, $this->httpStatus(), 'A body of exactly the limit was refused.');
        self::assertLessThan(500, $this->httpStatus());

        $this->sendRawBody('POST', '/items', self::padded(self::LIMIT + 1));
        $this->assertTooLarge(self::LIMIT);
    }

    /** Size is judged before the token, the permission, the record and the media type, and on every method. */
    #[Test]
    public function theSizeIsJudgedBeforeAnythingElse(): void
    {
        $body = self::padded(self::LIMIT + 1);
        foreach ([['POST', '/items'], ['PATCH', '/items/00000000-0000-4000-8000-000000000000'], ['GET', '/items'], ['POST', '/me/password']] as [$method, $path]) {
            $this->sendRawBody($method, $path, $body);
            $this->assertTooLarge(self::LIMIT, $method.' '.$path);
        }
        $this->sendRawBody('POST', '/items', $body, contentType: 'text/plain');
        $this->assertTooLarge(self::LIMIT, 'text/plain');
    }

    /** The router decodes the address before it matches, so the limit must too. */
    #[Test]
    public function anEscapedAddressHasTheSameLimit(): void
    {
        $this->sendRawBody('POST', '/%61uth/token', self::padded(self::AUTH_LIMIT + 1));
        $this->assertTooLarge(self::AUTH_LIMIT);
    }

    #[Test]
    public function theDeclaredLengthRefusesAndIsNeverTrustedToAllow(): void
    {
        $this->sendRawBody('POST', '/auth/token', '{}', ['Content-Length' => (string) (self::AUTH_LIMIT + 1)]);
        $this->assertTooLarge(self::AUTH_LIMIT, 'a declared length over the limit');

        $this->sendRawBody('POST', '/auth/token', self::padded(self::AUTH_LIMIT + 1), ['Content-Length' => '2']);
        $this->assertTooLarge(self::AUTH_LIMIT, 'a false declared length');

        $this->sendRawBody('POST', '/auth/token', '{}', ['Content-Length' => str_repeat('9', 40)]);
        $this->assertTooLarge(self::AUTH_LIMIT, 'a declared length no integer holds');
    }

    /** The largest honest signed-out body: the longest password accepted, every byte escaped, beside the longest other fields. */
    #[Test]
    public function theLongestPasswordFits(): void
    {
        $escaped = static fn (int $bytes): string => str_repeat('\u0061', $bytes);
        $body = '{"workspace":"'.$escaped(63).'","email":"'.$escaped(254).'","password":"'.$escaped(4096).'"}';
        $this->sendRawBody('POST', '/auth/token', $body);
        self::assertNotSame(413, $this->httpStatus());
        self::assertLessThan(500, $this->httpStatus());
    }

    /**
     * The slowest bodies that still fit: names PHP turns into integers that all collide. On a laptop about 10 ms and 190 ms; the
     * bounds are wide because this machine also runs other things. 1.65 MB took 9 seconds before there was a limit.
     */
    #[Test]
    public function theSlowestBodyThatFitsIsAnsweredQuickly(): void
    {
        $this->sendRawBody('POST', '/auth/token', self::colliding(1_000));
        $started = microtime(true);
        $this->sendRawBody('POST', '/auth/token', self::colliding(self::AUTH_LIMIT));
        self::assertLessThan(1.0, microtime(true) - $started);
        self::assertSame(422, $this->httpStatus());

        $this->actAs(self::TENANT_A);
        $started = microtime(true);
        $this->sendRawBody('POST', '/items', self::colliding(self::LIMIT));
        self::assertLessThan(4.0, microtime(true) - $started);
        self::assertLessThan(500, $this->httpStatus());
        self::assertNotSame(413, $this->httpStatus());
    }

    private function assertTooLarge(int $limit, string $case = ''): void
    {
        self::assertSame(413, $this->httpStatus(), $case.' '.substr($this->responseContent(), 0, 300));
        self::assertStringStartsWith('application/problem+json', $this->contentType(), $case);
        self::assertEquals([
            'type' => 'urn:erp:problem:payload-too-large',
            'title' => 'Payload too large',
            'status' => 413,
            'detail' => 'The request body is too large. This address accepts at most '.number_format($limit).' bytes.',
        ], $this->json(), $case);
    }

    /** A JSON object of exactly this many bytes, with one field no operation has. */
    private static function padded(int $bytes): string
    {
        return '{"x":"'.str_repeat('a', $bytes - 8).'"}';
    }

    /** Colliding integer names, as many as fit. */
    private static function colliding(int $bytes): string
    {
        $body = '{"0":1';
        for ($i = 1; \strlen($body) + 20 < $bytes; ++$i) {
            $body .= ',"'.($i * 16_384).'":1';
        }

        return $body.'}';
    }
}
