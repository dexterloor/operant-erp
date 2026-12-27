<?php

declare(strict_types=1);

namespace App\Tests\Api;

use ApiPlatform\Metadata\Post;
use App\Modules\AuditLog\ApiResource\CreateExportInput;
use App\Modules\AuditLog\ApiResource\State\CreateExportProcessor;
use App\Modules\AuditLog\Application\ExportRunner;
use App\Platform\Http\Export\TemporaryFile;
use App\Platform\Security\PermissionRequirements;
use PHPUnit\Framework\Attributes\Test;
use PHPUnit\Framework\Attributes\TestWith;
use Psr\Log\AbstractLogger;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\StreamedResponse;

/**
 * **`CreateExport` while its file is being sent (BK-73).** *Mutations:* the `catch` removed → the error leaves the callback,
 * where a server would print an error page after the rows → red; the `finally`'s close removed → red; the exception itself
 * put in the log line, which would write its message and its trace → red.
 */
final class ExportSendingTest extends PurchaseOrderTestCase
{
    /** The file shrinks after its length was announced, so reading it back fails halfway. */
    #[Test]
    public function aFileThatCannotBeReadBackEndsTheAnswerThere(): void
    {
        $this->seedItem(self::TENANT_A, 'SKU-1');
        $logger = new class extends AbstractLogger {
            /** @var list<array{mixed, string, array<mixed>}> */
            public array $entries = [];

            public function log($level, string|\Stringable $message, array $context = []): void
            {
                $this->entries[] = [$level, (string) $message, $context];
            }
        };
        $response = $this->exported($logger);
        $length = (int) $response->headers->get('Content-Length');
        $file = (new \ReflectionFunction((new \ReflectionProperty(StreamedResponse::class, 'callback'))->getValue($response)))->getClosureUsedVariables()['file'];
        self::assertInstanceOf(TemporaryFile::class, $file);
        $stream = (new \ReflectionProperty(TemporaryFile::class, 'stream'))->getValue($file);
        rewind($stream);
        $half = (string) stream_get_contents($stream, intdiv($length, 2));
        ftruncate($stream, \strlen($half));

        $sent = '';
        ob_start(static function (string $piece) use (&$sent): string {
            $sent .= $piece;

            return '';
        });
        try {
            $response->sendContent();
        } finally {
            ob_end_clean();
        }

        self::assertSame($half, $sent, 'Something was sent after the read failed.');
        self::assertCount(1, $logger->entries);
        [$level, $message, $context] = $logger->entries[0];
        self::assertSame(['error', 'An export stopped while it was being sent ({exception_class} at {place}).'], [$level, $message]);
        self::assertSame(['exception_class', 'place'], array_keys($context));
        self::assertSame(\RuntimeException::class, $context['exception_class']);
        self::assertMatchesRegularExpression('/\ATemporaryFile\.php:\d+\z/', $context['place']);
        self::assertFalse(\is_resource($stream), 'The file was left open.');
    }

    /** Raised to 120 seconds, never lowered, and left alone where there is no limit. */
    #[Test]
    #[TestWith(['30', '120'])]
    #[TestWith(['119', '120'])]
    #[TestWith(['300', '300'])]
    #[TestWith(['0', '0'])]
    public function theTimeLimitIsOnlyEverRaised(string $set, string $then): void
    {
        $before = (string) ini_get('max_execution_time');
        try {
            ini_set('max_execution_time', $set);
            $this->exported(new \Psr\Log\NullLogger());
            self::assertSame($then, ini_get('max_execution_time'));
        } finally {
            set_time_limit((int) $before);
        }
    }

    private function exported(\Psr\Log\LoggerInterface $logger): StreamedResponse
    {
        $runner = self::getContainer()->get(ExportRunner::class);
        \assert($runner instanceof ExportRunner);
        $request = Request::create('/api/v1/exports', 'POST');
        $request->attributes->set(PermissionRequirements::REQUEST_ATTRIBUTE, ['resource' => 'inventory_item', 'code' => 'inventory_item.view']);
        $input = new CreateExportInput();
        $input->resource = 'inventory_item';

        return (new CreateExportProcessor($runner, $this->identities(), $logger))->process($input, new Post(), [], ['request' => $request]);
    }
}
