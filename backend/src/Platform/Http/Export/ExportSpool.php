<?php

declare(strict_types=1);

namespace App\Platform\Http\Export;

/**
 * An export's rows between the tenancy transaction and the renderer (BK-73): written one at a time while the transaction is
 * open, read back one at a time after it has committed. So the transaction waits for no rendering and nothing is rendered
 * from a live entity (P-7), and the view is never held in memory.
 *
 * Rows are the List's plain row objects (`ExportContractTest::noExportedRowCanLazyLoadAfterCommit`), each serialized by PHP
 * with its length in front, in this process's own {@see TemporaryFile}: nothing a client sent is ever unserialized.
 */
final class ExportSpool
{
    /** The width of the length in front of each row: an unsigned 64-bit number (`pack('J')`). */
    private const LENGTH_BYTES = 8;

    private readonly TemporaryFile $file;

    private int $rows = 0;

    public function __construct()
    {
        $this->file = new TemporaryFile();
    }

    public function add(object $row): void
    {
        $bytes = serialize($row);
        $this->file->write(pack('J', \strlen($bytes)));
        $this->file->write($bytes);
        ++$this->rows;
    }

    public function count(): int
    {
        return $this->rows;
    }

    /** The size of the rows as PHP writes them, lengths included: what `app.export.spool_byte_cap` limits. */
    public function bytes(): int
    {
        return $this->file->bytes();
    }

    /** @return \Generator<int, object> every row, in the order added */
    public function rows(): \Generator
    {
        $this->file->rewind();
        for ($i = 0; $i < $this->rows; ++$i) {
            /** @var array{1: int} $length */
            $length = unpack('J', $this->file->read(self::LENGTH_BYTES));
            $row = unserialize($this->file->read($length[1]));
            if (!\is_object($row)) {
                throw new \RuntimeException('The export read back something that is not a row.');
            }
            yield $row;
        }
    }

    /** Deletes the file. Safe to call twice. */
    public function close(): void
    {
        $this->file->close();
    }
}
