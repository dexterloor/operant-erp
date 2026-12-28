<?php

declare(strict_types=1);

namespace App\Platform\Http;

use ApiPlatform\Metadata\HttpOperation;
use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Platform\Http\Problem\ApiProblem;
use App\Platform\Http\Problem\FrameworkProblemTranslator;
use Symfony\Component\DependencyInjection\Attribute\AsDecorator;
use Symfony\Component\DependencyInjection\Attribute\AutowireDecorated;
use Symfony\Component\HttpFoundation\Request;

/**
 * A request body must be a JSON object (`RESIDUAL_GAPS.md` G-102, closed by this class), and no text in it may hold a NUL.
 *
 * API Platform's item denormalizer treats a top-level JSON **string** body as a link (an IRI) and resolves it by running
 * the linked route's provider. That route's permission is never decided -- `PermissionGate` decides only the request's
 * own operation -- so until this class a caller holding `inventory_item.create` could tell which item and user ids exist
 * in its own workspace (400 for an existing id, 404 for a missing one), and an anonymous sign-in request with a link body
 * answered 500. Every other non-object body (a number, `true`/`false`, `null`, any list) was answered inconsistently: a
 * 400, a field 422 at `/0`, or, for `PATCH []`, a 200 that changed nothing.
 *
 * Every operation that reads a body now refuses one that is not a JSON object with one `validation-failed` entry,
 * `{pointer: "", code: not_an_object}`, before any field is read and before anything is looked up. The sentence is the
 * one the derived operations already answered with (`PermissionRequirements`), single-sourced in
 * {@see FrameworkProblemTranslator::NOT_AN_OBJECT_MESSAGE}.
 *
 * ---------------------------------------------------------------------------
 * Why a provider at 350, and why it calls its inner provider first
 * ---------------------------------------------------------------------------
 * The chain, outermost first: content negotiation (100) → parameter validation → `validate` (200) →
 * `BodylessWriteRefusal` (250) → `deserialize` (300) → **this (350)** → `UndeclaredQueryParameterRefusal` (400) → `read`
 * (500). `DeserializeProvider` calls its inner provider before it deserializes, so a decorator here runs after the row
 * load and before the link is resolved:
 *  - **after the row load:** the inner provider runs first, so an operation whose provider loads the path's row still
 *    answers 404 for a missing row before its body is looked at (the order `BodylessWriteRefusal` keeps for the same
 *    reason). On a `read: false` operation the row is found by its processor, which runs later; there a field refusal
 *    already came first, and this refusal does too.
 *  - **before the link is resolved:** at 250 (around `deserialize`) the link would already have been looked up. A
 *    `kernel.request` listener would refuse ahead of 401, 403 and 404 and change the shipped order on every write.
 *
 * ---------------------------------------------------------------------------
 * What it acts on, and what it leaves alone
 * ---------------------------------------------------------------------------
 *  - `POST`/`PUT`/`PATCH` on an operation whose `canDeserialize()` is `true`. The condition is kept as a statement of
 *    intent; it is equivalent today to the `input_format` condition, because content negotiation sets no input format
 *    when `canDeserialize()` is `false`, so no mutation of it can go red. Body-less writes are `BodylessWriteRefusal`'s.
 *  - Only when content negotiation resolved the input format to `json`. A missing `Content-Type` sets none, so
 *    `DeserializeProvider` still answers its own 415 ("The "Content-Type" header must exist."); a present non-JSON type is
 *    refused by content negotiation before this runs.
 *  - The body is decoded as `PermissionRequirements::resolve()` decodes it: object mode, `JSON_THROW_ON_ERROR`. On a
 *    `\JsonException` (unparseable bytes, a BOM, too deep, a property name starting with "\u0000") it returns and the
 *    deserializer answers `malformed_body` as before, so that answer keeps one source (the text beside such a name is still
 *    searched, below). One list is therefore answered as
 *    before: a list whose decoding fails on a NUL-led object key (`[{"\u0000":1}]`) is the deserializer's
 *    `undeclared_field` at `/0`. It names no record: only a top-level string is ever looked up, and a string always
 *    decodes.
 *  - A decoded value that is not an object is refused. `{}` passes unchanged, and so does every object without a NUL in it.
 *
 * ---------------------------------------------------------------------------
 * Text holding a NUL character
 * ---------------------------------------------------------------------------
 * PostgreSQL can't store U+0000. Until 2026-12-28 it went wrong three ways:
 *  - a text parameter: the driver cuts the value at the NUL and says nothing, so `Acme<NUL>Ltd` was saved as `Acme`, and the
 *    audit log kept a reason only up to it. At sign-in the address was looked up cut short but counted whole, so a different
 *    ending on each guess got round the pause (`AuthLockoutThresholdTest`);
 *  - a value written as JSON (a note, a warehouse's name): an error, answered 500;
 *  - a date: PHP's own parser throws, answered 500.
 * So the first text value holding one, at any depth, is refused as `{pointer: <the value>, code: invalid_format}`. The answer
 * depends on the body alone and nothing has been looked up, so signed out it tells nothing about an account.
 *  - The DECODED text is searched, so how the client escaped it doesn't matter, and the six typed characters `\u0000` pass.
 *  - Only the first is reported.
 *  - A NUL in a field's NAME isn't looked for: no operation accepts such a field, so the name is refused as undeclared. The
 *    values beside a name that starts with one are still searched, in the array form the deserializer reads.
 *  - On the operations whose permission depends on the body, `resource` is read first (`PermissionRequirements`), so a NUL
 *    there is an unknown kind of record.
 *
 * The body is decoded twice (here and by the deserializer). {@see RequestSizeLimit} has already bounded its size; this must
 * still stay about as cheap as the decoding, because at sign-in it runs before any limit on attempts.
 */
#[AsDecorator(decorates: 'api_platform.state_provider.main', priority: self::PRIORITY)]
final readonly class NonObjectBodyRefusal implements ProviderInterface
{
    /** Inside `api_platform.state_provider.deserialize` (300), around `UndeclaredQueryParameterRefusal` (400) and `read` (500). */
    public const PRIORITY = 350;

    public const CODE = 'not_an_object';

    public const UNSTORABLE_TEXT_CODE = 'invalid_format';

    public const UNSTORABLE_TEXT_MESSAGE = 'This field contains a character that can\'t be saved. Remove it and try again.';

    private const BODY_METHODS = ['POST', 'PUT', 'PATCH'];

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
        $data = $this->inner->provide($operation, $uriVariables, $context);

        $request = $context['request'] ?? null;

        if (!$operation instanceof HttpOperation
            || !$request instanceof Request
            || true !== $operation->canDeserialize()
            || !\in_array($operation->getMethod(), self::BODY_METHODS, true)
            || 'json' !== $request->attributes->get('input_format')
        ) {
            return $data;
        }

        try {
            $body = json_decode((string) $request->getContent(), false, 512, \JSON_THROW_ON_ERROR);

            if (!$body instanceof \stdClass) {
                throw ApiProblem::validationFailed([[
                    'pointer' => '',
                    'code' => self::CODE,
                    'message' => FrameworkProblemTranslator::NOT_AN_OBJECT_MESSAGE,
                ]]);
            }
        } catch (\JsonException) {
            // A field name starting with a NUL can't be an object's property, but the deserializer's arrays accept it.
            $body = json_decode((string) $request->getContent(), true);
            if (!\is_array($body) || array_is_list($body)) {
                return $data;
            }
        }

        $pointer = self::firstTextHoldingANul($body);
        if (null !== $pointer) {
            throw ApiProblem::validationFailed([[
                'pointer' => $pointer,
                'code' => self::UNSTORABLE_TEXT_CODE,
                'message' => self::UNSTORABLE_TEXT_MESSAGE,
            ]]);
        }

        return $data;
    }

    /**
     * The JSON pointer of the first text value holding a NUL, or null. It is put together on the way back from a NUL that was
     * found: built on the way down, every member copied the names above it, and a 2 MB body took 16 seconds. The decoder's own
     * depth limit bounds the recursion.
     */
    private static function firstTextHoldingANul(mixed $value): ?string
    {
        if (\is_string($value)) {
            return str_contains($value, "\0") ? '' : null;
        }

        if (!\is_array($value) && !$value instanceof \stdClass) {
            return null;
        }

        // An object is walked as it is: as an array, names that look like numbers become integers, which can be chosen to collide.
        foreach ($value as $name => $member) {
            $found = self::firstTextHoldingANul($member);
            if (null !== $found) {
                return '/'.strtr((string) $name, ['~' => '~0', '/' => '~1']).$found;
            }
        }

        return null;
    }
}
