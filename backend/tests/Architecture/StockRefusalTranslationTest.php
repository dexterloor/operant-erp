<?php

declare(strict_types=1);

namespace App\Tests\Architecture;

use App\Modules\Inventory\Application\Contract\StockDepletionRefused;
use App\Modules\Inventory\Application\Contract\StockReceiptRefused;
use App\Modules\Inventory\Application\Contract\StockReturnRefused;
use App\Modules\Purchasing\Application\GoodsReceiptWriter;
use App\Modules\Sales\Application\FulfilmentWriter;
use App\Modules\Sales\Application\SalesReturnWriter;
use App\Platform\Http\Problem\ApiProblem;
use App\Tests\Support\PhpSourceScan;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Test;
use PHPUnit\Framework\TestCase;

/**
 * **BK-61** (`docs/session13/bk61-design.md` Revision 1 R1-8; first RED M-2, final RED M-2/M-3/L-5): no Inventory stock
 * refusal reaches an API caller in Inventory's own words. Those messages are Inventory's internal contract: they name raw
 * item, location and warehouse ids and count lines from 0. A writer that catches one must answer in its own sentences.
 *
 * **Domain, derived from `src/`, not listed:** every `catch (X $e)` outside `src/Modules/Inventory/` where `X` is a class
 * of `App\Modules\Inventory\Application\Contract` whose short name ends in `Refused`. The derived set of (catching class,
 * X) must equal {@see self::PAIRS}; a new caller fails here with its file and line until it is added with a `translated()`
 * of its own. Each pair must have exactly one catch, and its body must be exactly `throw self::translated(…);`, with no
 * `getMessage`. A grouped or comma-separated import that names Inventory fails, because this reader would not follow it.
 * **A catch of a parent class (`\DomainException`, `\Throwable`) is not seen.**
 *
 * **Cases, derived by reflection:** every public static factory of each exception class, with arguments built from its
 * parameters (a `bool` gives one case per value). Each case runs the writer's private `translated()`. The result is
 * either an {@see ApiProblem} whose every sentence carries no UUID, no "Line 0:"-shaped index (case-sensitive: "Order
 * line 3:" is V2-C-19's sanctioned form) and none of Inventory's own message, and whose field errors point at the line
 * the refusal named, or the same exception instance, and then only for a rule listed in
 * {@see self::UNREACHABLE} with its reason. **A rule Inventory adds later fails here until it is classified.**
 *
 * **Anti-vacuity** lives in its own method, not in the provider rows ({@see self::theCasesCoverEveryClassAndEveryUnreachableRule()}).
 *
 * *Mutation, run:* BK-61 M1, M3, M4, M7, M8, M11, M12, M13, M14, M15 (`docs/session13/bk61-build-progress.md`); BK-50
 * M-24, M-25, M-26 (`docs/session13/bk50-build-progress.md`).
 */
final class StockRefusalTranslationTest extends TestCase
{
    /** A fixed lower-case location id: the one the fixture's bin carries. */
    private const LOCATION = '11111111-2222-4333-8444-555555555555';

    /** Any other id a factory takes (item, warehouse, document). */
    private const OTHER = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

    private const LINE_A = '0a0a0a0a-0000-4000-8000-00000000000a';
    private const LINE_B = '0b0b0b0b-0000-4000-8000-00000000000b';

    /** The writer that catches each Inventory stock refusal. */
    private const PAIRS = [
        StockDepletionRefused::class => FulfilmentWriter::class,
        StockReceiptRefused::class => GoodsReceiptWriter::class,
        StockReturnRefused::class => SalesReturnWriter::class,
    ];

    /** `"<ExceptionShortName>::<rule>"` => why no product path reaches the writer with it. */
    private const UNREACHABLE = [
        'StockDepletionRefused::stock_movement.quantity_is_positive' => 'FulfilmentWriter::lines() applies the same check first.',
        'StockDepletionRefused::stock_movement.fulfilment_posted_once' => 'the fulfilment id is minted inside the writer.',
        'StockDepletionRefused::stock_movement.depletion_has_a_line' => 'the writer never sends an empty list.',
        'StockReceiptRefused::stock_movement.quantity_is_positive' => 'GoodsReceiptWriter::lines() applies the same check first.',
        'StockReceiptRefused::stock_movement.goods_receipt_posted_once' => 'the receipt id is minted inside the writer.',
        'StockReceiptRefused::stock_movement.receipt_has_a_line' => 'the writer never sends an empty list.',
        'StockReturnRefused::stock_movement.quantity_is_positive' => 'SalesReturnWriter::lines() applies the same check first.',
        'StockReturnRefused::stock_movement.sales_return_posted_once' => 'the return id is minted inside the writer.',
        'StockReturnRefused::stock_movement.return_has_a_line' => 'the writer never sends an empty list.',
    ];

    /** @return iterable<string, array{string, string, list<mixed>}> */
    public static function cases(): iterable
    {
        foreach (array_keys(self::PAIRS) as $exceptionClass) {
            foreach ((new \ReflectionClass($exceptionClass))->getMethods(\ReflectionMethod::IS_STATIC) as $factory) {
                if (!$factory->isPublic() || !self::returnsItself($factory, $exceptionClass)) {
                    continue;
                }
                foreach (self::argumentSets($factory) as $label => $arguments) {
                    yield self::short($exceptionClass).'::'.$factory->getName().$label => [$exceptionClass, $factory->getName(), $arguments];
                }
            }
        }
    }

    /** @param list<mixed> $arguments */
    #[Test]
    #[DataProvider('cases')]
    public function noStockRefusalReachesACallerInInventorysWords(string $exceptionClass, string $factory, array $arguments): void
    {
        [$e, $result] = self::outcome($exceptionClass, $factory, $arguments);
        $where = \sprintf('%s::translated() given %s::%s() (rule %s)', self::PAIRS[$exceptionClass], self::short($exceptionClass), $factory, $e->rule());

        if ($result instanceof ApiProblem) {
            $sentences = array_values(array_filter([$result->getDetail(), $result->getRuleMessage()], static fn (?string $s): bool => null !== $s));
            foreach ($result->getErrors() ?? [] as $error) {
                $sentences[] = (string) $error['message'];
                // The factories are given line index 1, so a pointer built from a constant or an off-by-one shows here.
                self::assertStringStartsWith('/lines/1/', (string) $error['pointer'], $where.' points at the wrong line.');
            }
            self::assertNotSame([], $sentences, $where.' answered a problem with no sentence at all.');
            foreach ($sentences as $sentence) {
                self::assertStringNotContainsString($e->getMessage(), $sentence, $where.' passes Inventory\'s own message on.');
                self::assertDoesNotMatchRegularExpression('/[0-9a-f]{8}-[0-9a-f]{4}-/i', $sentence, $where.' answers with an id: "'.$sentence.'"');
                self::assertDoesNotMatchRegularExpression('/\bLines? \d[\d, ]*:/', $sentence, $where.' answers with a request line index: "'.$sentence.'"');
            }

            return;
        }

        self::assertSame($e, $result, $where.' answered something that is neither a problem nor the refusal itself.');
        self::assertArrayHasKey(self::short($exceptionClass).'::'.$e->rule(), self::UNREACHABLE,
            $where.' fell through to `return $e` (a 500) for a rule nobody classified. Translate it with a sentence of the '
            .'writer\'s own, or add it to UNREACHABLE with the reason no product path reaches it.');
    }

    /** Anti-vacuity, across every case (final RED M-2): not inside a provider row, which cannot see the others. */
    #[Test]
    public function theCasesCoverEveryClassAndEveryUnreachableRule(): void
    {
        $classes = [];
        $problems = 0;
        $same = [];
        foreach (iterator_to_array(self::cases()) as [$exceptionClass, $factory, $arguments]) {
            $classes[$exceptionClass] = true;
            [$e, $result] = self::outcome($exceptionClass, $factory, $arguments);
            if ($result instanceof ApiProblem) {
                ++$problems;
            } elseif ($result === $e) {
                $same[self::short($exceptionClass).'::'.$e->rule()] = true;
            }
        }

        foreach (array_keys(self::PAIRS) as $exceptionClass) {
            self::assertArrayHasKey($exceptionClass, $classes, $exceptionClass.' yields no factory: the provider reads nothing.');
        }
        self::assertGreaterThan(0, $problems, 'No case answered an ApiProblem.');
        self::assertNotSame([], $same, 'No case answered the same instance.');
        $expected = array_keys(self::UNREACHABLE);
        $actual = array_keys($same);
        sort($expected);
        sort($actual);
        self::assertSame($expected, $actual,
            'The rules answered with the refusal itself must be exactly UNREACHABLE: a stale key, or a live branch deleted '
            .'into `return $e`, shows here.');
    }

    /** Final RED M-3: the (catching class, refusal) pairs are derived from `src/`, and each catch only translates. */
    #[Test]
    public function everyCatchOfAStockRefusalIsAKnownWriterThatOnlyTranslates(): void
    {
        $found = self::catches(\dirname(__DIR__, 2).'/src');

        self::assertNotSame([], $found, 'Positive control: the scan found no catch at all.');
        self::assertContains(FulfilmentWriter::class.' catches '.StockDepletionRefused::class, array_keys($found),
            'Positive control: the scan missed FulfilmentWriter.');

        $expected = [];
        foreach (self::PAIRS as $exception => $writer) {
            $expected[] = $writer.' catches '.$exception;
        }
        $derived = array_keys($found);
        sort($expected);
        sort($derived);
        self::assertSame($expected, $derived, "The catches of an Inventory stock refusal outside Inventory are not PAIRS:\n"
            .implode("\n", array_map(static fn (string $k, array $v): string => $k.' at '.implode(', ', array_column($v, 'at')), array_keys($found), $found)));

        foreach ($found as $pair => $catches) {
            self::assertCount(1, $catches, $pair.' more than once, at '.implode(', ', array_column($catches, 'at')).'.');
            $catch = $catches[0];
            self::assertSame(1, preg_match('/^throw\s*self::translated\([^;]*\);$/s', $catch['body']),
                $pair.' at '.$catch['at'].': the catch body must be exactly `throw self::translated(…);`, got: '.$catch['body']);
            self::assertStringNotContainsString('getMessage', $catch['body'], $pair.' at '.$catch['at'].' reads the refusal\'s message.');
        }
    }

    /**
     * Every `catch (X $e)` under `$src`, outside Inventory, where X resolves to an Inventory contract `…Refused` class.
     *
     * @return array<string, list<array{at: string, body: string}>> "<class> catches <X>" => each catch: where, and the body's code
     */
    private static function catches(string $src): array
    {
        $found = [];
        foreach (PhpSourceScan::phpFilesUnder($src) as $path) {
            if (str_contains($path, '/src/Modules/Inventory/')) {
                continue;
            }
            $tokens = array_values(array_filter(token_get_all((string) file_get_contents($path)),
                static fn ($t): bool => !\is_array($t) || !\in_array($t[0], [\T_WHITESPACE, \T_COMMENT, \T_DOC_COMMENT], true)));
            $namespace = '';
            $uses = [];
            $class = null;
            $n = \count($tokens);
            for ($i = 0; $i < $n; ++$i) {
                $t = $tokens[$i];
                if (!\is_array($t)) {
                    continue;
                }
                $next = $tokens[$i + 1] ?? null;
                if (\T_NAMESPACE === $t[0] && \is_array($next)) {
                    $namespace = $next[1];
                } elseif (\T_USE === $t[0] && null === $class && \is_array($next)
                    && \in_array($next[0], [\T_NAME_QUALIFIED, \T_NAME_FULLY_QUALIFIED, \T_STRING], true)) {
                    $statement = '';
                    for ($j = $i + 1; $j < $n && ';' !== $tokens[$j]; ++$j) {
                        $statement .= \is_array($tokens[$j]) ? $tokens[$j][1] : $tokens[$j];
                    }
                    self::assertFalse(str_contains($statement, 'Inventory') && false !== strpbrk($statement, '{,'),
                        $path.':'.$t[2].' imports from Inventory in a group or a list, which this scan does not follow. Import one class per `use`.');
                    $fqcn = ltrim($next[1], '\\');
                    $alias = self::short($fqcn);
                    if (\is_array($tokens[$i + 2] ?? null) && \T_AS === $tokens[$i + 2][0]) {
                        $alias = $tokens[$i + 3][1];
                    }
                    $uses[$alias] = $fqcn;
                } elseif (\in_array($t[0], [\T_CLASS, \T_TRAIT, \T_ENUM, \T_INTERFACE], true)
                    && \is_array($next) && \T_STRING === $next[0] && null === $class) {
                    $class = ('' === $namespace ? '' : $namespace.'\\').$next[1];
                } elseif (\T_CATCH === $t[0]) {
                    [$types, $body] = self::catchAt($tokens, $i);
                    foreach ($types as $type) {
                        $resolved = self::resolve($type, $uses, $namespace);
                        if (str_starts_with($resolved, 'App\\Modules\\Inventory\\Application\\Contract\\') && str_ends_with($resolved, 'Refused')) {
                            $found[$class.' catches '.$resolved][] = [
                                'at' => substr($path, (int) strpos($path, '/src/') + 1).':'.$t[2],
                                'body' => $body,
                            ];
                        }
                    }
                }
            }
        }

        return $found;
    }

    /**
     * @param list<mixed> $tokens without whitespace and comments
     *
     * @return array{0: list<string>, 1: string} the caught type names as written, and the body's code without braces
     */
    private static function catchAt(array $tokens, int $i): array
    {
        $n = \count($tokens);
        $types = [];
        $j = $i + 1;
        while ($j < $n && !(\is_array($tokens[$j]) && \T_VARIABLE === $tokens[$j][0]) && ')' !== $tokens[$j]) {
            if (\is_array($tokens[$j]) && \in_array($tokens[$j][0], [\T_STRING, \T_NAME_QUALIFIED, \T_NAME_FULLY_QUALIFIED], true)) {
                $types[] = $tokens[$j][1];
            }
            ++$j;
        }
        while ($j < $n && '{' !== $tokens[$j]) {
            ++$j;
        }
        $depth = 0;
        $body = '';
        for ($k = $j; $k < $n; ++$k) {
            $text = \is_array($tokens[$k]) ? $tokens[$k][1] : $tokens[$k];
            $opens = '{' === $text || (\is_array($tokens[$k]) && \in_array($tokens[$k][0], [\T_CURLY_OPEN, \T_DOLLAR_OPEN_CURLY_BRACES], true));
            if ($opens) {
                ++$depth;
            } elseif ('}' === $text && 0 === --$depth) {
                break;
            }
            if ($k > $j) {
                $body .= (\is_array($tokens[$k]) && \in_array($tokens[$k][0], [\T_THROW, \T_RETURN, \T_NEW], true)) ? $text.' ' : $text;
            }
        }

        return [$types, trim($body)];
    }

    /** @param array<string, string> $uses alias => FQCN */
    private static function resolve(string $type, array $uses, string $namespace): string
    {
        if (str_starts_with($type, '\\')) {
            return ltrim($type, '\\');
        }
        $first = explode('\\', $type, 2);
        if (isset($uses[$first[0]])) {
            return $uses[$first[0]].(isset($first[1]) ? '\\'.$first[1] : '');
        }

        return ('' === $namespace ? '' : $namespace.'\\').$type;
    }

    /**
     * @param list<mixed> $arguments
     *
     * @return array{0: StockDepletionRefused|StockReceiptRefused|StockReturnRefused, 1: \Throwable}
     */
    private static function outcome(string $exceptionClass, string $factory, array $arguments): array
    {
        $e = $exceptionClass::$factory(...$arguments);
        $writer = new \ReflectionMethod(self::PAIRS[$exceptionClass], 'translated');
        $lineKey = StockReturnRefused::class === $exceptionClass ? 'fulfilmentLine' : 'orderLine';
        $lines = [
            [$lineKey => self::LINE_A, 'quantity' => '1.000000', 'bin' => self::LOCATION],
            [$lineKey => self::LINE_B, 'quantity' => '1.000000', 'bin' => self::LOCATION],
        ];
        $rows = [
            self::LINE_A => ['line_number' => 1, 'sku' => 'SKU-1'],
            self::LINE_B => ['line_number' => 2, 'sku' => 'SKU-1'],
        ];
        $result = StockDepletionRefused::class === $exceptionClass
            ? $writer->invoke(null, $e, $lines, $rows, [self::LOCATION => 'BIN-A'])
            : $writer->invoke(null, $e, $lines, $rows);

        return [$e, $result];
    }

    private static function returnsItself(\ReflectionMethod $method, string $class): bool
    {
        $type = $method->getReturnType();

        return $type instanceof \ReflectionNamedType && \in_array($type->getName(), ['self', 'static', $class], true);
    }

    /** @return array<string, list<mixed>> label => arguments */
    private static function argumentSets(\ReflectionMethod $factory): array
    {
        $sets = ['' => []];
        foreach ($factory->getParameters() as $parameter) {
            $type = $parameter->getType();
            $name = $parameter->getName();
            if (!$type instanceof \ReflectionNamedType) {
                throw new \LogicException(\sprintf('%s::%s() parameter $%s has no single named type.', $factory->class, $factory->getName(), $name));
            }
            $values = match ($type->getName()) {
                'int' => ['' => 1],
                'bool' => ['(true)' => true, '(false)' => false],
                'array' => ['' => [1]],
                'string' => ['' => 1 === preg_match('/(?:^|[a-z])[Ll]ocationId$/', $name) ? self::LOCATION
                    : (str_ends_with($name, 'Id') ? self::OTHER : '1')],
                default => throw new \LogicException(\sprintf('%s::%s() parameter $%s has a type this test cannot build: %s.', $factory->class, $factory->getName(), $name, $type->getName())),
            };
            $next = [];
            foreach ($sets as $label => $arguments) {
                foreach ($values as $suffix => $value) {
                    $next[$label.$suffix] = [...$arguments, $value];
                }
            }
            $sets = $next;
        }

        return $sets;
    }

    private static function short(string $class): string
    {
        return substr($class, (int) strrpos($class, '\\') + 1);
    }
}
