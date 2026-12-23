<?php

declare(strict_types=1);

namespace App\Platform\Http;

use ApiPlatform\Metadata\HttpOperation;
use ApiPlatform\Metadata\Operation;
use ApiPlatform\OpenApi\Model\Operation as OpenApiOperation;
use ApiPlatform\State\ProviderInterface;
use Symfony\Component\DependencyInjection\Attribute\AsDecorator;
use Symfony\Component\DependencyInjection\Attribute\AutowireDecorated;
use Symfony\Component\HttpFoundation\Request;

/**
 * An operation whose published request body is optional also accepts a request with no body at all.
 *
 * API Platform refuses an empty request on an operation that reads a body: 415 without a JSON `Content-Type`, 422 with one.
 * `ConfirmSalesOrder` read no body until BK-66, and callers that send none must keep working. For such a request this turns
 * deserialization off, so the processor receives no input object. A request with any content goes the normal way.
 *
 * The subject is `requestBody.required: false` on the operation's own `openapi:`, so what is published and what is accepted
 * cannot differ. `RequestBody` defaults to `required: false`, so an operation that only wants a description must write
 * `required: true`; `SalesOrderConfirmVersionTest` pins the set.
 */
#[AsDecorator(decorates: 'api_platform.state_provider.main', priority: self::PRIORITY)]
final readonly class OptionalRequestBody implements ProviderInterface
{
    /** Outside content negotiation (100), which refuses a `Content-Type` that is not JSON before anything else runs. */
    public const PRIORITY = 50;

    /** @param ProviderInterface<object> $inner */
    public function __construct(#[AutowireDecorated] private ProviderInterface $inner)
    {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): object|array|null
    {
        $request = $context['request'] ?? null;
        if ($operation instanceof HttpOperation && $request instanceof Request && self::isOptional($operation) && self::isEmpty($request)) {
            $operation = $operation->withDeserialize(false);
        }

        return $this->inner->provide($operation, $uriVariables, $context);
    }

    public static function isOptional(HttpOperation $operation): bool
    {
        $openapi = $operation->getOpenapi();

        return $openapi instanceof OpenApiOperation && false === $openapi->getRequestBody()?->getRequired();
    }

    /** PHP keeps nothing of a multipart request's raw content, so an empty one cannot be told from one it could not read: it is never "no body". */
    private static function isEmpty(Request $request): bool
    {
        return '' === $request->getContent() && 0 !== stripos((string) $request->headers->get('CONTENT_TYPE'), 'multipart/');
    }
}
