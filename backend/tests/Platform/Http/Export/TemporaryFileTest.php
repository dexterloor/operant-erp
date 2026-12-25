<?php

declare(strict_types=1);

namespace App\Tests\Platform\Http\Export;

use App\Platform\Http\Export\TemporaryFile;
use PHPUnit\Framework\Attributes\Test;
use PHPUnit\Framework\TestCase;

/**
 * **The file an export is written to and sent from (BK-73).** *Mutations:* the length check dropped from `write()` → a full
 * disk leaves a short file and no error → red; `rewind()` dropped from `pieces()` → red; a piece larger than
 * `PIECE_BYTES` → red.
 */
final class TemporaryFileTest extends TestCase
{
    #[Test]
    public function aFileOnDiskComesBackWholeInSmallPieces(): void
    {
        $file = new TemporaryFile();
        $sent = '';
        for ($i = 0; \strlen($sent) <= 2 * TemporaryFile::MEMORY_BYTES; ++$i) {
            $row = str_repeat($i.',', 700)."\r\n";
            $file->write($row);
            $sent .= $row;
        }

        $pieces = iterator_to_array($file->pieces(), false);
        $file->close();

        self::assertSame(\strlen($sent), $file->bytes());
        self::assertSame(hash('sha256', $sent), hash('sha256', implode('', $pieces)));
        self::assertLessThanOrEqual(64 * 1024, max(array_map(\strlen(...), $pieces)));
    }

    /** A child process that may write no file past 4 or 8 MiB (shells count `ulimit -f` differently), as on a full disk. */
    #[Test]
    public function aWriteThatDidNotLandIsAnError(): void
    {
        $code = <<<'PHP'
            require $argv[1];
            $file = new App\Platform\Http\Export\TemporaryFile();
            try {
                for ($i = 0; $i < 100; ++$i) {
                    $file->write(str_repeat('x', 100_000));
                }
                echo 'no error';
            } catch (RuntimeException $e) {
                echo $e->getMessage();
            }
            PHP;
        $child = proc_open(
            ['/bin/sh', '-c', 'trap "" XFSZ; ulimit -f 8192; exec "$@"', 'sh', \PHP_BINARY, '-r', $code, \dirname(__DIR__, 4).'/src/Platform/Http/Export/TemporaryFile.php'],
            [1 => ['pipe', 'w'], 2 => ['pipe', 'w']],
            $pipes,
        );
        self::assertIsResource($child);
        $said = stream_get_contents($pipes[1]).stream_get_contents($pipes[2]);
        proc_close($child);

        self::assertStringStartsWith('The export could not write its temporary file. ', $said);
        self::assertStringContainsString('File too large', $said, 'The reason is lost.');
    }
}
