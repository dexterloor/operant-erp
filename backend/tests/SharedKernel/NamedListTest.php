<?php

declare(strict_types=1);

namespace App\Tests\SharedKernel;

use App\SharedKernel\Display\NamedList;
use PHPUnit\Framework\Attributes\Test;
use PHPUnit\Framework\TestCase;

/** {@see NamedList} — the names in a refusal sentence (BK-62), as a person reads them. */
final class NamedListTest extends TestCase
{
    #[Test]
    public function namesAreJoinedAsAPersonReadsThem(): void
    {
        self::assertSame('SO-000001', NamedList::of(['SO-000001']));
        self::assertSame('SO-000001 and SO-000002', NamedList::of(['SO-000001', 'SO-000002']));
        self::assertSame('SO-000001, SO-000002 and SO-000003', NamedList::of(['SO-000001', 'SO-000002', 'SO-000003']));
    }

    #[Test]
    public function itNeitherSortsNorShortens(): void
    {
        self::assertSame('B, A, D and C', NamedList::of(['B', 'A', 'D', 'C']));
    }

    #[Test]
    public function anEmptyListIsTheCallersMistake(): void
    {
        $this->expectException(\LogicException::class);
        NamedList::of([]);
    }
}
