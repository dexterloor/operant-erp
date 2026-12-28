<?php

declare(strict_types=1);

namespace App\Platform\Http;

use App\Platform\Http\Problem\ApiProblem;
use App\Platform\Security\AuthenticationGate;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\EventDispatcher\Attribute\AsEventListener;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Event\ControllerEvent;

/**
 * Refuses a request body over the limit, 413, before anything decodes it (G-121).
 *
 * Decoding is what costs: field names chosen to collide make it quadratic, so 1.65 MB kept a process busy for 9 seconds. It
 * also runs before any limit on sign-in attempts is counted, which is why the addresses open to anyone get the smaller limit.
 *
 * The largest honest bodies are about 70,000 bytes (an order of 200 lines) and 25,000 bytes (the longest password accepted,
 * every byte escaped). The answer depends on the size alone, so signed out it tells nothing about an account.
 */
#[AsEventListener(event: ControllerEvent::class, priority: self::PRIORITY)]
final readonly class RequestSizeLimit
{
    public const BYTES = 131_072;

    /** Under `/auth/`. */
    public const PRE_AUTHENTICATION_BYTES = 32_768;

    /** Before the listeners that look a caller up or read the body. */
    public const PRIORITY = AuthenticationGate::PRIORITY + 8;

    public function __construct(#[Autowire('%app.api_base_path%')] private string $basePath)
    {
    }

    public function __invoke(ControllerEvent $event): void
    {
        // The refusal is rendered by a sub-request that carries the same body. Refusing that one too would answer 500.
        if (!$event->isMainRequest()) {
            return;
        }

        $request = $event->getRequest();
        // Decoded, because the router matches the decoded address.
        $limit = str_starts_with(rawurldecode($request->getPathInfo()), $this->basePath.'/auth/') ? self::PRE_AUTHENTICATION_BYTES : self::BYTES;

        if ($this->exceeds($request, $limit)) {
            throw ApiProblem::payloadTooLarge($limit);
        }
    }

    /**
     * A declared length can refuse, never allow: it can be false, and a chunked body has none. At most one byte over the limit is
     * read, because PHP applies `post_max_size` to a `POST` only.
     */
    private function exceeds(Request $request, int $limit): bool
    {
        $declared = (string) $request->headers->get('Content-Length');
        if (ctype_digit($declared) && (int) $declared > $limit) {
            return true;
        }

        return \strlen((string) stream_get_contents($request->getContent(true), $limit + 1)) > $limit;
    }
}
