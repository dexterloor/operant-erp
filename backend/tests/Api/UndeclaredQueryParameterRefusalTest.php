<?php

declare(strict_types=1);

namespace App\Tests\Api;

use ApiPlatform\Metadata\Error as ErrorOperation;
use ApiPlatform\Metadata\Get;
use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Modules\Inventory\ApiResource\ItemResource;
use App\Platform\Http\Problem\ApiProblem;
use App\Platform\Http\UndeclaredQueryParameterRefusal;
use App\Tests\Support\CountingKdf;
use PHPUnit\Framework\Attributes\Test;
use Symfony\Component\HttpFoundation\Request;

/**
 * The decisions `Platform\Http\UndeclaredQueryParameterRefusal` takes, each pinned
 * (step F2, 2026-09-15). The registry-wide half — every operation refuses, every
 * declared parameter is accepted — is
 * `QueryParameterContractTest::everyDeclaredParameterIsAcceptedAndNoOtherIs`.
 *
 * Nothing here reads a gitignored document.
 */
final class UndeclaredQueryParameterRefusalTest extends PurchaseOrderTestCase
{
    private const PASSWORD = 'a-password-long-enough-for-e23';

    private const MISSING = '00000000-0000-4000-8000-00000000abcd';

    /**
     * **The shape is the list providers' own, byte for byte**: one entry per
     * undeclared name in query-string order, `?<name>` pointer,
     * `undeclared_parameter`, the same message — on a list and on a non-list alike.
     */
    #[Test]
    public function theRefusalIsTheListShapeOnEveryKindOfOperation(): void
    {
        $item = $this->seedItem(self::TENANT_A, 'SKU-1');

        $expected = '{"errors":[{"pointer":"?c5","code":"undeclared_parameter","message":"This operation declares no query parameter named \u0022c5\u0022."},'
            .'{"pointer":"?c6","code":"undeclared_parameter","message":"This operation declares no query parameter named \u0022c6\u0022."}],'
            .'"type":"urn:erp:problem:validation-failed","title":"Validation failed","status":422}';

        foreach (['/items?c5=1&c6=2', '/items/'.$item.'?c5=1&c6=2', '/me?c5=1&c6=2'] as $path) {
            $this->send('GET', $path);
            self::assertSame(422, $this->httpStatus(), $path);
            self::assertStringStartsWith('application/problem+json', $this->contentType(), $path);
            self::assertSame($expected, (string) $this->client()->getResponse()->getContent(), $path);
        }

        self::assertSame('undeclared_parameter', UndeclaredQueryParameterRefusal::CODE);
    }

    /**
     * **Order: after the gates and the idempotency key, before the row load and
     * the body.** 401, 403 and 428 still win; a missing row and an undeclared body
     * field both lose to the query string, as they did on the lists.
     */
    #[Test]
    public function theRefusalFallsAfterTheGatesAndBeforeTheRowAndTheBody(): void
    {
        $this->send('GET', '/items/'.self::MISSING.'?c5=1');
        self::assertSame('?c5', $this->json()['errors'][0]['pointer'] ?? null, 'A missing row answered before the query string was checked.');

        $this->send('PATCH', '/items/'.self::MISSING.'?c5=1', ['bogus' => 1]);
        self::assertSame(['?c5'], array_column($this->json()['errors'] ?? [], 'pointer'), 'The row load or the body answered before the query string.');

        $this->send('POST', '/items?c5=1', ['sku' => 'N', 'name' => 'N', 'unit_of_measure_code' => 'EA', 'bogus' => 1], ['Idempotency-Key' => '00000000-0000-4000-8000-0000000000aa']);
        self::assertSame(['?c5'], array_column($this->json()['errors'] ?? [], 'pointer'), 'The body was refused before the query string.');

        $this->send('POST', '/items?c5=1', ['sku' => 'N', 'name' => 'N', 'unit_of_measure_code' => 'EA']);
        self::assertSame(428, $this->httpStatus(), 'The idempotency-key gate no longer precedes the query string.');

        $this->actAs(self::TENANT_A, []);
        $this->send('GET', '/items/'.self::MISSING.'?c5=1');
        self::assertSame(403, $this->httpStatus(), 'The permission gate no longer precedes the query string.');

        $this->actAsNobody();
        $this->send('GET', '/items/'.self::MISSING.'?c5=1');
        self::assertSame(401, $this->httpStatus(), 'Authentication no longer precedes the query string.');
    }

    /**
     * **`IssueToken` is not exempt**, and a refused sign-in is not an attempt: the
     * hasher is not invoked and no trail row is written. Control: the same request
     * without the parameter signs in and invokes the hasher.
     */
    #[Test]
    public function aSignInCarryingAnUndeclaredParameterIsRefusedBeforeAnyCredentialWork(): void
    {
        $this->setPassword(self::TENANT_A, $this->actorId, self::PASSWORD);
        $hasher = self::getContainer()->get(CountingKdf::class);
        \assert($hasher instanceof CountingKdf);
        $email = (string) $this->fetchAsOwnerForTenant(self::TENANT_A, 'SELECT email FROM app_user WHERE id = ?::uuid', [$this->actorId])[0]['email'];
        $body = ['workspace' => 'tenant-a', 'email' => $email, 'password' => self::PASSWORD];

        $trail = (int) $this->owner()->fetchOne('SELECT count(*) FROM audit_log');
        $hasher->reset();
        $this->send('POST', '/auth/token?c5=1', $body);

        self::assertSame(422, $this->httpStatus());
        self::assertSame([['pointer' => '?c5', 'code' => 'undeclared_parameter']], array_map(
            static fn (array $e): array => ['pointer' => $e['pointer'], 'code' => $e['code']], $this->json()['errors'] ?? []));
        self::assertSame(0, $hasher->invocations(), 'The hasher ran for a sign-in refused for its URL.');
        self::assertSame($trail, (int) $this->owner()->fetchOne('SELECT count(*) FROM audit_log'), 'A trail row was written for a sign-in refused for its URL.');

        $this->send('POST', '/auth/token', $body);
        self::assertSame(200, $this->httpStatus(), 'Control: the same sign-in without the parameter did not succeed.');
        self::assertGreaterThan(0, $hasher->invocations(), 'Control: the hasher is not counted on this path.');
    }

    /** **`ChangePassword` is not exempt**, and a refused change changes nothing. */
    #[Test]
    public function aPasswordChangeCarryingAnUndeclaredParameterChangesNothing(): void
    {
        $this->setPassword(self::TENANT_A, $this->actorId, self::PASSWORD);
        $before = $this->fetchAsOwnerForTenant(self::TENANT_A, 'SELECT password_hash FROM app_user WHERE id = ?::uuid', [$this->actorId])[0]['password_hash'];

        $this->send('POST', '/me/password?c5=1', ['current_password' => self::PASSWORD, 'new_password' => self::PASSWORD.'-changed']);

        self::assertSame(422, $this->httpStatus());
        self::assertSame('?c5', $this->json()['errors'][0]['pointer'] ?? null);
        self::assertSame($before, $this->fetchAsOwnerForTenant(self::TENANT_A, 'SELECT password_hash FROM app_user WHERE id = ?::uuid', [$this->actorId])[0]['password_hash'],
            'The password changed on a request refused for its URL.');
    }

    /**
     * **Mail-C2: `CreatePasswordResetRedemption` is not exempt**, and a refused redeem consumes nothing — a fresh link per
     * request, so the control proves the link was still good. Control: the same body without the parameter redeems it.
     */
    #[Test]
    public function aRedeemCarryingAnUndeclaredParameterConsumesNothing(): void
    {
        $token = $this->mintResetLink(self::TENANT_A, $this->actorId);
        $body = ['token' => $token, 'password' => self::PASSWORD.'-reset'];

        $this->send('POST', '/auth/password-resets/redemption?c5=1', $body);

        self::assertSame(422, $this->httpStatus());
        self::assertSame('?c5', $this->json()['errors'][0]['pointer'] ?? null);
        self::assertSame(1, $this->countAsOwnerForTenant(self::TENANT_A, 'SELECT count(*) FROM password_reset_token WHERE used_at IS NULL'),
            'A redeem refused for its URL consumed the link.');

        $this->send('POST', '/auth/password-resets/redemption', $body);
        self::assertSame(200, $this->httpStatus(), 'Control: the same redeem without the parameter did not succeed.');
    }

    /**
     * **The exemption is API Platform's error operations, decided by what the
     * operation IS, not by what it is called** (V1-S-8, V4 B4b, ⚑ standing rule 1).
     *
     * Until 2026-09-16 the refusal skipped every operation whose name starts with
     * `_api_`. That is also the name API Platform gives an operation declared
     * without `name:` — so an `App\` operation shipped without one was silently
     * exempt (fail-open). Measured with a planted `App\` resource whose `Get` has
     * no `name:` (Rule 17, cache deleted before and after): `GET …?probe=1`
     * answered **200** (`docs/session10/progress-B4.md`). The exemption exists
     * for one reason — an error operation re-enters the provider chain while it
     * renders a problem and declares nothing — so it is now
     * `$operation instanceof ApiPlatform\Metadata\Error`.
     *
     * Driven on the decorator directly, with a recording inner provider, so the
     * three cases need no planted resource:
     * 1. an `App\` `Get` named the way API Platform names an unnamed one → refused;
     * 2. `ApiProblem`'s own error operation (`_api_problem`, an `App\` class) → passed through;
     * 3. an error operation whose name does NOT start with `_api_` → passed through
     *    (so the criterion is the operation's kind, not a second spelling of the name).
     *
     * Mutations (Rule 17, cache deleted before and after): the `instanceof
     * ErrorOperation` test replaced by the old name prefix → RED on case 1 ("An App
     * operation named the way API Platform names an unnamed one was not refused");
     * the exemption removed altogether → RED on case 2 ("ApiProblem's error
     * operation was refused…") and every HTTP test in this class errors, so the
     * exemption is load-bearing. After the fix the same planted unnamed `Get`
     * answers 422 to `?probe=1`.
     */
    #[Test]
    public function onlyAnErrorOperationIsExemptWhateverAnOperationIsNamed(): void
    {
        $inner = new class implements ProviderInterface {
            public int $calls = 0;

            public function provide(Operation $operation, array $uriVariables = [], array $context = []): object|array|null
            {
                ++$this->calls;

                return null;
            }
        };
        $refusal = new UndeclaredQueryParameterRefusal($inner);
        $request = Request::create('/api/v1/items/x?probe=1');

        $unnamed = new Get(uriTemplate: '/items/{id}/unnamed', class: ItemResource::class, name: '_api_/items/{id}/unnamed_get');
        $refused = null;
        try {
            $refusal->provide($unnamed, [], ['request' => $request]);
        } catch (ApiProblem $problem) {
            $refused = $problem;
        }
        self::assertNotNull($refused, 'An App operation named the way API Platform names an unnamed one was not refused (V1-S-8: fail-open).');
        self::assertSame(0, $inner->calls, 'The refused request reached the inner provider.');

        foreach ([
            'ApiProblem\'s error operation' => new ErrorOperation(class: ApiProblem::class, name: '_api_problem'),
            'an error operation not named _api_' => new ErrorOperation(class: ApiProblem::class, name: 'problem'),
        ] as $label => $error) {
            $before = $inner->calls;
            try {
                $refusal->provide($error, [], ['request' => $request]);
            } catch (ApiProblem) {
                self::fail($label.' was refused: rendering a problem on a URL with a query string would raise a second one.');
            }
            self::assertSame($before + 1, $inner->calls, $label.' did not reach the inner provider.');
        }

        // Control: a named App operation is refused the same way (the refusal is live at all).
        $named = new Get(uriTemplate: '/items/{id}', class: ItemResource::class, name: 'GetItem');
        $this->expectException(ApiProblem::class);
        $refusal->provide($named, [], ['request' => $request]);
    }

    /**
     * **A repeated or array parameter is its name; an empty value is still the
     * parameter; a name differing only in case is a different name.** And a
     * declared name sent as an array is not this refusal's — it is the vendor's
     * value validation of a declared parameter.
     */
    #[Test]
    public function arraysEmptyValuesAndCaseAreDecidedByTheName(): void
    {
        $item = $this->seedItem(self::TENANT_A, 'SKU-1');

        $cases = [
            '/items/'.$item.'?c5[]=1&c5[]=2' => ['?c5'],
            '/items/'.$item.'?c5[x]=1' => ['?c5'],
            '/items/'.$item.'?c5=' => ['?c5'],
            '/items/'.$item.'?c5' => ['?c5'],
            '/items?Limit=1' => ['?Limit'],
            '/items?LIMIT=1&limit=1' => ['?LIMIT'],
        ];
        foreach ($cases as $path => $pointers) {
            $this->send('GET', $path);
            self::assertSame(422, $this->httpStatus(), $path);
            self::assertSame($pointers, array_column($this->json()['errors'] ?? [], 'pointer'), $path);
            self::assertSame(['undeclared_parameter'], array_values(array_unique(array_column($this->json()['errors'], 'code'))), $path);
        }

        $this->send('GET', '/items?limit[]=1');
        self::assertSame(422, $this->httpStatus());
        self::assertNotContains('undeclared_parameter', array_column($this->json()['errors'] ?? [], 'code'), 'A declared name sent as an array was called undeclared.');

        $this->send('GET', '/items?limit=1');
        self::assertSame(200, $this->httpStatus(), 'Control: the declared lower-case name is accepted.');
    }

    /**
     * **A name PHP would rewrite into a declared one is refused as it was sent.** PHP reads `subject.id` as `subject_id`,
     * while the framework validates values by the raw name, so the value of such a parameter was never validated. With both
     * spellings, the value the provider would read is the unvalidated one. A pair with no name is refused too: 999 of them
     * use up PHP's `max_input_vars`, so PHP keeps the first `subject_id` and the framework validates the last. Only PHP makes
     * `limit_` out of `limit[`. Controls: the declared spelling is accepted, plain and percent-encoded.
     */
    #[Test]
    public function aNamePhpWouldRewriteIsRefusedAsItWasSent(): void
    {
        $history = '/audit-log/records?subject_type=purchase_order&';
        $cases = [
            $history.'subject.id=garbage' => '?subject.id',
            $history.'subject%2Eid='.self::MISSING => '?subject.id',
            $history.'subject+id=garbage' => '?subject id',
            $history.'subject%5Bid=garbage' => '?subject',
            '/audit-log/records?subject.type=zzz&subject_id='.self::MISSING => '?subject.type',
            '/items?+limit=0' => '? limit',
            $history.'subject_id='.self::MISSING.'&subject.id=garbage' => '?subject.id',
            $history.'subject_id%00=garbage' => "?subject_id\0",
            '/items?limit%5B=0' => '?limit_',
            '/items?limit=1&=1' => '?',
            $history.'subject_id=garbage'.str_repeat('&=', 999).'&subject_id='.self::MISSING => '?',
        ];
        foreach ($cases as $path => $pointer) {
            $this->send('GET', $path);
            self::assertSame(422, $this->httpStatus(), $path);
            self::assertSame([[$pointer, 'undeclared_parameter']], array_map(
                static fn (array $e): array => [$e['pointer'], $e['code']], $this->json()['errors'] ?? []), $path);
        }

        foreach ([$history.'subject_id='.self::MISSING, $history.'subject%5Fid='.self::MISSING, '/items?limit=1&&'] as $path) {
            $this->send('GET', $path);
            self::assertSame(200, $this->httpStatus(), 'Control: '.$path);
        }
    }

    /** **One refusal reports at most 100 names**, the first ones, so a long URL cannot ask for a body many times its size. */
    #[Test]
    public function aRefusalReportsAtMostAHundredNames(): void
    {
        $this->send('GET', '/items?'.implode('&', array_map(static fn (int $n): string => 'c'.$n.'=', range(1, 101))));
        self::assertSame(422, $this->httpStatus());
        self::assertSame(array_map(static fn (int $n): string => '?c'.$n, range(1, 100)), array_column($this->json()['errors'] ?? [], 'pointer'));
    }
}
