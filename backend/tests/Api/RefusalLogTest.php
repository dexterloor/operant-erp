<?php

declare(strict_types=1);

namespace App\Tests\Api;

use App\Platform\Http\Idempotency\IdempotencyKeyGuard;
use App\Platform\Http\Problem\ApiProblem;
use App\Platform\Http\Problem\FrameworkProblemTranslator;
use App\Platform\Http\Problem\ProblemType;
use App\Tests\Support\ReadsTheServerLog;
use PHPUnit\Framework\Attributes\Test;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Event\ExceptionEvent;
use Symfony\Component\HttpKernel\Event\RequestEvent;
use Symfony\Component\HttpKernel\Exception\MethodNotAllowedHttpException;
use Symfony\Component\HttpKernel\HttpKernelInterface;
use Symfony\Component\HttpKernel\KernelEvents;
use Symfony\Component\Uid\Uuid;

/**
 * **A refusal is an answer, so it leaves nothing in the server's log.** Each used to be a `critical` line that anybody could write,
 * signed in or not, and an alert on `critical` would have been useless. What stays loud is held by
 * `TransactionContentionTest::anyOtherDriverFailureIsStillAServerError`.
 *
 * *Mutations:* a class taken out of the setting in `framework.yaml` → red; its level raised to `error` → red; the line for a 5xx
 * problem taken out → red.
 */
final class RefusalLogTest extends ApiTestCase
{
    use ReadsTheServerLog;

    #[Test]
    public function anOrdinaryRefusalWritesNothing(): void
    {
        $statuses = [];
        $lines = $this->logged(function () use (&$statuses): void {
            self::getContainer()->get('logger')->error('control');
            $this->send('GET', '/items/'.Uuid::v4()->toRfc4122());
            $statuses[] = $this->httpStatus();
            $this->send('POST', '/items', [], [IdempotencyKeyGuard::HEADER => Uuid::v4()->toRfc4122()]);
            $statuses[] = $this->httpStatus();
            $this->actAsNobody();
            $this->send('GET', '/items');
            $statuses[] = $this->httpStatus();
            // Outside `/api/v1` the framework answers, and its message holds the address and the whole `Referer`.
            $this->client()->request('GET', '/nothing-here', server: ['HTTP_REFERER' => 'http://elsewhere.test/?a=alice@example.test']);
            $statuses[] = $this->httpStatus();
        });

        self::assertSame([404, 422, 401, 404], $statuses);
        self::assertCount(1, $lines, implode("\n", $lines));
        self::assertStringEndsWith('[error] control', $lines[0]);
    }

    /** There is no 405 to ask for outside `/api/v1`, so it is handed to the listeners. */
    #[Test]
    public function outsideTheApiAWrongMethodIsQuietAndAFaultIsStillLoud(): void
    {
        $handle = static fn (\Throwable $thrown) => self::getContainer()->get('event_dispatcher')->dispatch(
            new ExceptionEvent(self::$kernel, Request::create('/nothing-here'), HttpKernelInterface::MAIN_REQUEST, $thrown), KernelEvents::EXCEPTION);
        self::assertSame([], $this->logged(static fn () => $handle(new MethodNotAllowedHttpException(['GET'], 'from alice@example.test'))));

        self::getContainer()->get('event_dispatcher')->addListener(KernelEvents::REQUEST, static function (RequestEvent $event): void {
            if ($event->isMainRequest()) {
                throw new \RuntimeException('planted');
            }
        }, 4096);
        $log = implode("\n", $this->logged(fn () => $this->client()->request('GET', '/nothing-here')));

        self::assertSame(500, $this->httpStatus());
        self::assertSame(1, substr_count($log, '[critical] Uncaught PHP Exception RuntimeException: "planted"'), $log);
    }

    /** The setting goes by class, and a 5xx problem is not a refusal. Made by reflection, because nothing here answers one yet. */
    #[Test]
    public function aProblemOfFiveHundredOrAboveLeavesOneErrorLine(): void
    {
        $class = new \ReflectionClass(ApiProblem::class);
        $full = $class->newInstanceWithoutConstructor();
        $class->getConstructor()?->invoke($full, ProblemType::AiCapacityExhausted);
        $lines = $this->logged(static function () use ($full): void {
            foreach ([$full, ApiProblem::notFound()] as $problem) {
                $request = Request::create('/api/v1/items');
                $request->attributes->set('_api_resource_class', \stdClass::class);
                self::getContainer()->get(FrameworkProblemTranslator::class)(new ExceptionEvent(self::$kernel, $request, HttpKernelInterface::MAIN_REQUEST, $problem));
            }
        });

        self::assertCount(1, $lines, implode("\n", $lines));
        self::assertStringEndsWith('[error] A request was answered 503 ('.$full->getType().').', $lines[0]);
    }
}
