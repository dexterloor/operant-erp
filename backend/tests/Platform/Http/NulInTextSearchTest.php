<?php

declare(strict_types=1);

namespace App\Tests\Platform\Http;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\Metadata\Post;
use ApiPlatform\State\ProviderInterface;
use App\Platform\Http\NonObjectBodyRefusal;
use App\Platform\Http\Problem\ApiProblem;
use PHPUnit\Framework\Attributes\Test;
use PHPUnit\Framework\TestCase;
use Symfony\Component\HttpFoundation\Request;

/** The search for a NUL in a request body's text, without a server or a database (`NonObjectBodyRefusalTest` has both). */
final class NulInTextSearchTest extends TestCase
{
    #[Test]
    public function theFirstTextHoldingANulIsNamed(): void
    {
        foreach ([
            '{"a":"x\u0000"}' => '/a',
            '{"a":"fine","b":{"c":[1,null,"\u0000"]}}' => '/b/c/2',
            '{"a/b~c":"\u0000"}' => '/a~1b~0c',
            '{"":{"7":"\u0000"}}' => '//7',
            '{"a":"1\u0000","b":"2\u0000"}' => '/a',
            // Only the array form can hold a name that starts with one, and the deserializer reads that form.
            '{"\u0000k":1,"email":"a\u0000b"}' => '/email',
            '{"\u0000k":"a\u0000b"}' => "/\0k",
            '{"a":"fine","b":"\\\\u0000"}' => null,
            '{"\u0000k":1,"email":"fine"}' => null,
            '[{"\u0000":"\u0000"}]' => null,
            '{"a":"\u0000"' => null,
        ] as $body => $pointer) {
            self::assertSame($pointer, self::refusedAt($body), $body);
        }
    }

    /**
     * A signed-out caller can send these bodies, so a search that finds nothing must copy nothing. A long name over many
     * members once cost a megabyte for each member. Names that look like numbers, made into an array's integers, can be chosen
     * to collide: 1.65 MB of them took over 8 seconds. Measured as memory, which doesn't depend on how busy the machine is.
     *
     * *Mutations, run:* build the pointer on the way down; walk `(array) $value`; each red.
     */
    #[Test]
    public function aSearchThatFindsNothingCopiesNothing(): void
    {
        $names = array_map(static fn (int $n): string => '"'.($n * 2_097_152).'":1', range(0, 9_999));

        self::assertLessThan(100_000, self::memoryToSearch('{"'.str_repeat('a', 1_000_000).'":[1,"fine",{"b":2}]}'), 'It copied a long name.');
        self::assertLessThan(100_000, self::memoryToSearch('{'.implode(',', $names).'}'), 'It copied the names that look like numbers.');
    }

    private static function memoryToSearch(string $json): int
    {
        $search = new \ReflectionMethod(NonObjectBodyRefusal::class, 'firstTextHoldingANul');
        $body = json_decode($json, false, 512, \JSON_THROW_ON_ERROR);
        $search->invoke(null, new \stdClass());

        memory_reset_peak_usage();
        $before = memory_get_usage();
        $found = $search->invoke(null, $body);
        $used = memory_get_peak_usage() - $before;

        self::assertNull($found);

        return $used;
    }

    private static function refusedAt(string $body): ?string
    {
        $inner = new class implements ProviderInterface {
            public function provide(Operation $operation, array $uriVariables = [], array $context = []): null
            {
                return null;
            }
        };
        $request = Request::create('/', 'POST', content: $body);
        $request->attributes->set('input_format', 'json');

        try {
            (new NonObjectBodyRefusal($inner))->provide(new Post(deserialize: true), [], ['request' => $request]);
        } catch (ApiProblem $problem) {
            $error = ($problem->getErrors() ?? [])[0] ?? [];

            return 'invalid_format' === ($error['code'] ?? null) ? $error['pointer'] : null;
        }

        return null;
    }
}
