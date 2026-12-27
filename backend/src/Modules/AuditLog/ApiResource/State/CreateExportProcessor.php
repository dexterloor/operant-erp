<?php

declare(strict_types=1);

namespace App\Modules\AuditLog\ApiResource\State;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Modules\AuditLog\ApiResource\CreateExportInput;
use App\Modules\AuditLog\Application\ExportRunner;
use App\Platform\Http\Problem\ApiProblem;
use App\Platform\Security\PermissionRequirements;
use App\Platform\Security\RequestIdentity;
use Psr\Log\LoggerInterface;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\StreamedResponse;

/**
 * `CreateExport` — acts ONLY on the resource the gate resolved (G5-D0 M-3, carry (1)).
 *
 * {@see PermissionRequirements::resolvedFor()} returns the code the gate checked for this request, provided the DTO's
 * `resource` is the one it was resolved from: a body read two ways is a 500, never an export under a code nobody checked
 * (`ExportContractTest::aBodyReadTwoWaysIsAServerErrorNotAnExport` plants a mismatched attribute).
 *
 * The CSV is rendered by {@see ExportRunner} after the tenancy transaction commits, into a temporary file; this class only
 * hands that finished file to the client, so no byte leaves before rendering completed (L-6). It goes out in small pieces
 * and with its exact `Content-Length`, so a client can tell a cut or lengthened file from a whole one (BK-73).
 *
 * **An error while sending ends the answer there:** it is logged and nothing more is written, so what arrived is shorter than
 * its length says. An error page printed after the rows could make up the difference near the end of the file. Running out of
 * time or memory cannot be caught, so for those two that stays possible.
 *
 * @implements ProcessorInterface<CreateExportInput, StreamedResponse>
 */
final readonly class CreateExportProcessor implements ProcessorInterface
{
    public const CONTENT_TYPE = 'text/csv; charset=utf-8';

    /** Seconds a large export may take, where PHP's own limit is lower. */
    public const TIME_LIMIT = 120;

    public function __construct(
        private ExportRunner $runner,
        private RequestIdentity $identities,
        private LoggerInterface $logger,
    ) {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): StreamedResponse
    {
        \assert($data instanceof CreateExportInput);
        $request = $context['request'] ?? null;
        if (!$request instanceof Request) {
            throw new \LogicException('CreateExport runs only on an HTTP request.');
        }

        // The gate refused a non-string `resource` before the 403, so a non-string here means the body was read two ways.
        $resource = \is_string($data->resource) ? $data->resource : '';
        PermissionRequirements::resolvedFor($request, $resource);

        if (null !== $data->sort && !\is_string($data->sort)) {
            throw ApiProblem::validationFailed([['pointer' => '/sort', 'code' => 'not_a_string', 'message' => 'sort must be given as text.']]);
        }

        // Raised, never lowered: 0 is no limit, and a server set higher keeps its own.
        $seconds = (int) ini_get('max_execution_time');
        if ($seconds > 0 && $seconds < self::TIME_LIMIT) {
            set_time_limit(self::TIME_LIMIT);
        }

        $export = $this->runner->run($resource, $data->filters, $data->sort, $this->identities->authenticated(), $request->getClientIp());
        $file = $export['file'];

        return new StreamedResponse(function () use ($file): void {
            try {
                foreach ($file->pieces() as $piece) {
                    echo $piece;
                    // An output buffer without a size (`output_buffering = On`) would collect the whole file again.
                    if (ob_get_level() > 0) {
                        ob_flush();
                    }
                    flush();
                }
            } catch (\Throwable $failure) {
                $this->logger->error('An export stopped while it was being sent ({exception_class} at {place}).', [
                    'exception_class' => $failure::class,
                    'place' => basename($failure->getFile()).':'.$failure->getLine(),
                ]);
            } finally {
                $file->close();
            }
        }, 200, [
            'Content-Type' => self::CONTENT_TYPE,
            'Content-Length' => (string) $file->bytes(),
            'Content-Disposition' => \sprintf('attachment; filename="%s"', self::filename($resource)),
        ]);
    }

    /** `<resource>-<YYYYMMDD>.csv`, the UTC date (design §6.2; `UX` to confirm the name). */
    public static function filename(string $resource): string
    {
        return \sprintf('%s-%s.csv', $resource, gmdate('Ymd'));
    }
}
