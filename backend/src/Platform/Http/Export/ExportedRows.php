<?php

declare(strict_types=1);

namespace App\Platform\Http\Export;

/**
 * What an {@see ExportSource}'s read returns: at most `cap` hydrated row objects (all at once, or read in
 * batches as they are walked: BK-73), and whether the view held more.
 *
 * `$overCap` comes from the same statement as the rows, or as their headers (`LIMIT cap + 1`), so "more than the cap" and
 * "these rows" are one snapshot's answer (`g5-g6-bulk-export-design.md` §6.4). An over-cap view exports nothing (409 `export.too_many_rows`).
 */
final readonly class ExportedRows
{
    /**
     * @param iterable<object> $rows in the List's order. A generator reads as it is walked, so it is walked once, inside the
     *                               transaction that made it; over the cap it holds nothing
     */
    public function __construct(
        public iterable $rows,
        public bool $overCap,
    ) {
        if (\is_array($rows) && !array_is_list($rows)) {
            throw new \LogicException('An export reads rows in the List\'s order, so they are a list.');
        }
    }

    /**
     * The common shape: the reader fetched `cap + 1` rows (or a bounded list read them all), so anything past `cap` means
     * over. The extra row is dropped here, never rendered.
     *
     * @param list<object> $fetched
     */
    public static function capped(array $fetched, int $cap): self
    {
        $over = \count($fetched) > $cap;

        return new self($over ? array_slice($fetched, 0, $cap) : $fetched, $over);
    }
}
