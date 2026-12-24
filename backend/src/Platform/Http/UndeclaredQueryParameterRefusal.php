<?php

declare(strict_types=1);

namespace App\Platform\Http;

use ApiPlatform\Metadata\Error as ErrorOperation;
use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Platform\Http\Problem\ApiProblem;
use Symfony\Component\DependencyInjection\Attribute\AsDecorator;
use Symfony\Component\DependencyInjection\Attribute\AutowireDecorated;
use Symfony\Component\HttpFoundation\Request;

/**
 * API-19b for every operation — *"§4.2's `Query parameters` column is exhaustive
 * per row"*, and *"`—` means this operation takes no query parameter"*.
 *
 * Until 2026-09-15 the refusal lived in the three list providers only
 * (`ItemCollectionProvider`'s own copy and `Purchasing`'s `QueryParameters`), so
 * every other operation — all nineteen built reads, writes and the two
 * credential operations — answered 2xx to a query parameter it does not declare
 * and ignored it (`QueryParameterContractTest::everyDeclaredParameterIsAcceptedAndNoOtherIs`,
 * C5 inventory row 20; fixed as step F2 under standing rule 1). This is now the
 * one place it happens, and the list providers no longer carry a copy.
 *
 * ---------------------------------------------------------------------------
 * The declared set is the operation's registry `parameters`
 * ---------------------------------------------------------------------------
 * The same source `QueryParameterContractTest` compares with §4.2's cell, so there
 * is no second list: an operation declares a `QueryParameter` and that name is
 * accepted, on the day it is declared. Names compare exactly — `?Limit=` is not
 * `?limit=`, and a client that sends it is told so rather than silently served
 * the default. `?a[]=1` is the parameter `a`, and `?a=` is the parameter `a` with
 * an empty value.
 *
 * **A name is compared as it was sent, not as PHP parsed it** (2026-12-23). PHP turns
 * a dot, a space or an unclosed `[` in a name into `_`, drops leading spaces and cuts a
 * name at a NUL byte, so `?subject.id=x` reaches the providers as `subject_id`; the
 * framework's value validation reads the raw query string and sees no `subject_id` at
 * all. Until then such a name passed as the declared one with its value never
 * validated: a malformed id was an uncaught exception instead of a 422. PHP's parsed
 * keys are still compared when every raw name is declared, because PHP also makes
 * names of its own (`limit[` becomes `limit_`).
 *
 * ---------------------------------------------------------------------------
 * Order — where the list providers already refused, measured before moving it
 * ---------------------------------------------------------------------------
 *   401 authentication → 403 permission → 428 idempotency key (`kernel.controller`,
 *   `AuthorizationOrderTest`) → 406 content negotiation (provider, 100) → the
 *   vendor's value validation of **declared** parameters (191) → **this refusal
 *   (400)** → the row load (`read`, 500: a missing id is `not-found`) → the body
 *   (`deserialize`, 300, and `BodylessWriteRefusal`, 250, both after their inner
 *   call) → validation (200).
 *
 * The list providers refused as the first statement of the operation's own
 * provider, which `read` calls — so refusing immediately outside `read`, before
 * calling it, is the identical position for a list: `/purchase-orders/{missing}/lines?x=1`
 * was 422 before 404 and still is, and `/items?limit=0&x=1` was the vendor's
 * `limit` refusal and still is (`docs/session10/progress-F2.md`, byte-compared
 * before and after). For every other operation it puts the query string where it
 * belongs among the request's shape checks: after the gates, before the row and
 * the body, so a request is refused for what its URL carries before anything is
 * read on its behalf. `BodylessWriteRefusal` sits after the row load because its
 * body-reading counterpart does; the query string has no such counterpart, and
 * the lists fix its position.
 *
 * **Residual (V1-R-17, recorded 2026-09-16, V4 B4e):** the refusal acts only when
 * the provider chain runs with the HTTP `Request` in its context. Step F2 removed
 * the three list providers' own copies of this refusal, so a caller that invokes
 * a provider without a request — a GraphQL resolver, or an internal `provide()`
 * call — gets no refusal at all (the `HeaderParameter` residual is separate and
 * already named). Owner: BE-LEAD. Trigger to revisit: GraphQL is enabled, or any
 * code calls a state provider outside an HTTP request.
 *
 * **Unauthenticated and credential operations are not exempt.** `IssueToken` and
 * `ChangePassword` both have `—` in the column. The refusal depends only on the
 * URL the caller wrote — never on an account, a tenant or a password — so it
 * discloses nothing E-3 cares about, and it runs before the processor, so no
 * rate-limit budget is spent, no hasher is invoked and no trail row is written
 * for a request that is refused for its shape (`UndeclaredQueryParameterRefusalTest`).
 *
 * **Shape:** `ApiProblem::validationFailed` with one `{pointer: "?<name>", code:
 * undeclared_parameter, message}` per undeclared name, in the order the query
 * string carries them — exactly what the list providers returned. At most
 * {@see self::MAXIMUM_REPORTED} are reported, so a long URL cannot ask for a body many
 * times its size; names only PHP makes are reported when every raw name is declared.
 *
 * Only this application's operations are subject, and **not its error
 * operations**: an error operation (`ApiProblem`'s `_api_problem`, and the
 * vendor's) re-enters the provider chain while rendering a problem and declares
 * nothing, so refusing there would turn every problem raised on a URL with a
 * query string into a second one. **The exemption is decided by the operation's
 * kind (`ApiPlatform\Metadata\Error`), never by its name** (V1-S-8, 2026-09-16):
 * until then it was "name starts with `_api_`", which is also the name API
 * Platform gives an operation declared without `name:`, so such an `App\`
 * operation was silently exempt — a planted one answered 200 to `?probe=1`.
 * Pinned by `UndeclaredQueryParameterRefusalTest::onlyAnErrorOperationIsExemptWhateverAnOperationIsNamed`.
 */
#[AsDecorator(decorates: 'api_platform.state_provider.main', priority: self::PRIORITY)]
final readonly class UndeclaredQueryParameterRefusal implements ProviderInterface
{
    /** Outside `api_platform.state_provider.read` (500), inside `.deserialize` (300) and `.parameter_validator` (191). */
    public const PRIORITY = 400;

    public const CODE = 'undeclared_parameter';

    /** How many undeclared names one refusal reports. */
    public const MAXIMUM_REPORTED = 100;

    /**
     * @param ProviderInterface<object> $inner
     */
    public function __construct(
        #[AutowireDecorated]
        private ProviderInterface $inner,
    ) {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): object|array|null
    {
        $request = $context['request'] ?? null;

        if ($request instanceof Request
            && str_starts_with((string) $operation->getClass(), 'App\\')
            && !$operation instanceof ErrorOperation
        ) {
            self::refuseUndeclared($operation, $request);
        }

        return $this->inner->provide($operation, $uriVariables, $context);
    }

    private static function refuseUndeclared(Operation $operation, Request $request): void
    {
        $declared = [];
        foreach ($operation->getParameters() ?? [] as $key => $parameter) {
            $declared[] = (string) ($parameter->getKey() ?? $key);
        }

        $undeclared = array_values(array_diff(self::namesAsSent($request), $declared))
            ?: array_values(array_diff(array_map(strval(...), array_keys($request->query->all())), $declared));

        if ([] === $undeclared) {
            return;
        }

        throw ApiProblem::validationFailed(array_map(
            static fn (string $name): array => [
                // A query parameter is not addressable by a JSON pointer into a
                // body, so it is named with the `?` form the lists have always used.
                'pointer' => '?'.$name,
                'code' => self::CODE,
                'message' => \sprintf('This operation declares no query parameter named "%s".', $name),
            ],
            \array_slice($undeclared, 0, self::MAXIMUM_REPORTED),
        ));
    }

    /**
     * The parameter names of the raw query string, decoded, each once, without their `[…]` part. A pair with no name
     * (`?=1`) is the empty name, so it is refused: PHP counts it towards `max_input_vars` and the framework's parser does
     * not, so enough of them make the two read different values.
     *
     * @return list<string>
     */
    private static function namesAsSent(Request $request): array
    {
        $names = [];
        foreach (explode('&', (string) $request->server->get('QUERY_STRING', '')) as $pair) {
            $name = explode('[', urldecode(explode('=', $pair, 2)[0]), 2)[0];
            if ('' !== $name || str_starts_with($pair, '=')) {
                $names[$name] = $name;
            }
        }

        return array_map(strval(...), array_values($names));
    }
}
