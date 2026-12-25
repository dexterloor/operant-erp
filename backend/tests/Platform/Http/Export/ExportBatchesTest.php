<?php

declare(strict_types=1);

namespace App\Tests\Platform\Http\Export;

use App\Platform\Http\Export\ExportBatches;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Test;
use PHPUnit\Framework\TestCase;

/**
 * **How an export with lines is cut into reads (BK-73).** *Mutation:* `>=` for `>` in the size check → a batch that would
 * hold exactly the maximum closes early → red.
 */
final class ExportBatchesTest extends TestCase
{
    /** @return iterable<string, array{list<?int>, list<list<int>>}> lines per document (`null`: not counted), and the documents of each batch */
    public static function views(): iterable
    {
        yield 'an exact fit' => [[2, 2, 1], [[0, 1], [2]]];
        yield 'one line over' => [[2, 3, 1], [[0], [1, 2]]];
        yield 'one document larger than a batch' => [[1, 9, 1], [[0], [1], [2]]];
        yield 'the first document larger than a batch' => [[9], [[0]]];
        yield 'no documents' => [[], []];
        yield 'documents without lines count none' => [[4, null, 0, 1], [[0, 1, 2], [3]]];
        yield 'documents without lines, more than a batch may hold' => [[null, null, null, null, null], [[0, 1, 2, 3], [4]]];
    }

    /**
     * @param list<?int>      $lines
     * @param list<list<int>> $expected
     */
    #[Test]
    #[DataProvider('views')]
    public function aBatchClosesBeforeItWouldPassTheMaximum(array $lines, array $expected): void
    {
        $headers = array_map(static fn (int $n): array => ['id' => 'd'.$n, 'n' => $n], array_keys($lines));
        $counted = [];
        foreach ($lines as $n => $count) {
            if (null !== $count) {
                $counted['d'.$n] = $count;
            }
        }

        $batches = iterator_to_array((new ExportBatches(4))->of($headers, $counted), false);

        self::assertSame($expected, array_map(static fn (array $batch): array => array_column($batch, 'n'), $batches));
        self::assertSame($headers, array_merge(...$batches), 'A batch changed a header, its order, or lost one.');
    }

    #[Test]
    public function aBatchOfNoLinesIsRefused(): void
    {
        $this->expectException(\LogicException::class);
        new ExportBatches(0);
    }
}
