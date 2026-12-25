<?php

declare(strict_types=1);

namespace App\Tests\Platform\Http\Export;

use App\Platform\Http\Export\ExportSpool;
use App\Platform\Http\Export\TemporaryFile;
use App\Tests\Support\ExportRowFixture;
use App\Tests\Support\ExportRowFixtureRef;
use PHPUnit\Framework\Attributes\Test;
use PHPUnit\Framework\TestCase;

/** **An export's rows, out of memory and back (BK-73).** */
final class ExportSpoolTest extends TestCase
{
    #[Test]
    public function everyRowComesBackAsItWasInOrder(): void
    {
        // The second row alone is larger than what the file keeps in memory.
        $rows = [
            new ExportRowFixture('1', "Ünïcode\r\n\0", new ExportRowFixtureRef('r1', 'Ref one'), 'shown', ['a', 'b'], 2, true),
            new ExportRowFixture('2', str_repeat('long name ', intdiv(TemporaryFile::MEMORY_BYTES, 5)), null, null, [], 0, false),
            new ExportRowFixture('3', '', null, null, [], 1, true),
        ];
        $spool = new ExportSpool();
        self::assertSame([0, 0], [$spool->count(), $spool->bytes()]);
        array_map($spool->add(...), $rows);

        self::assertSame(3, $spool->count());
        self::assertSame(array_sum(array_map(static fn (object $row): int => 8 + \strlen(serialize($row)), $rows)), $spool->bytes());
        self::assertEquals($rows, iterator_to_array($spool->rows(), false));
        $spool->close();
        $spool->close();
    }
}
