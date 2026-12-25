<?php

declare(strict_types=1);

namespace App\Platform\Http\Export;

use Symfony\Component\DependencyInjection\Attribute\Autowire;

/**
 * **How an export with lines is cut into reads (BK-73):** the documents of a view, in the list's order, in batches of at
 * most `app.export.line_batch` lines, so that a view with many lines is never held whole and a view with few is not read in
 * hundreds of statements.
 *
 * A batch closes before it would pass the maximum and always holds at least one document, whatever its size. A document
 * without lines counts none, but a batch never holds more documents than the maximum either.
 */
final readonly class ExportBatches
{
    public function __construct(
        #[Autowire('%app.export.line_batch%')]
        private int $maximum,
    ) {
        if ($maximum < 1) {
            throw new \LogicException('An export batch must hold at least 1 line.');
        }
    }

    /**
     * @param list<array<string, mixed>> $headers each with its document's `id`
     * @param array<string, int>         $lines   the number of lines per document id; a document that is absent has none
     *
     * @return \Generator<int, list<array<string, mixed>>>
     */
    public function of(array $headers, array $lines): \Generator
    {
        $batch = [];
        $held = 0;
        foreach ($headers as $header) {
            $own = $lines[(string) $header['id']] ?? 0;
            if ([] !== $batch && ($held + $own > $this->maximum || \count($batch) >= $this->maximum)) {
                yield $batch;
                $batch = [];
                $held = 0;
            }
            $batch[] = $header;
            $held += $own;
        }
        if ([] !== $batch) {
            yield $batch;
        }
    }
}
