<?php

declare(strict_types=1);

namespace App\Platform\Http\Export;

/**
 * The private temporary file an export is written to and sent from (BK-73): kept in memory up to {@see self::MEMORY_BYTES},
 * on disk past that, deleted when it is closed or the request ends.
 *
 * **A write that did not land is an exception**, never a shorter file: a full disk makes `fwrite()` return less than it was
 * given, and a file cut that way would be sent with a length that matches it.
 */
final class TemporaryFile
{
    /** Bytes `php://temp` keeps in memory before it spills to disk. */
    public const MEMORY_BYTES = 2 * 1024 * 1024;

    /** Bytes {@see self::pieces()} reads at once: the most that sending a file of any size holds. */
    public const PIECE_BYTES = 64 * 1024;

    /** @var resource */
    private $stream;

    private int $bytes = 0;

    public function __construct()
    {
        $stream = fopen('php://temp/maxmemory:'.self::MEMORY_BYTES, 'w+b');
        if (false === $stream) {
            throw new \RuntimeException('The export could not open its temporary file.');
        }
        $this->stream = $stream;
    }

    public function write(string $bytes): void
    {
        error_clear_last();
        if (\strlen($bytes) !== @fwrite($this->stream, $bytes)) {
            // The reason (a full disk, no temporary directory) is PHP's; it reaches the log, never the caller.
            throw new \RuntimeException(rtrim('The export could not write its temporary file. '.(error_get_last()['message'] ?? '')));
        }
        $this->bytes += \strlen($bytes);
    }

    /** The size of the file, counted as it was written. */
    public function bytes(): int
    {
        return $this->bytes;
    }

    /** Back to the start, to {@see self::read()} what was written. */
    public function rewind(): void
    {
        rewind($this->stream);
    }

    /** The next `$length` bytes, all of them: a shorter read is an exception. */
    public function read(int $length): string
    {
        $bytes = stream_get_contents($this->stream, $length);
        if (false === $bytes || \strlen($bytes) !== $length) {
            throw new \RuntimeException('The export could not read its temporary file back.');
        }

        return $bytes;
    }

    /**
     * The whole file from its start, {@see self::PIECE_BYTES} at a time. Never `fpassthru()` or `stream_copy_to_stream()`:
     * both hand a file on disk to PHP's output as ONE piece, and an active output buffer (php.ini `output_buffering`) then
     * allocates a second copy of the whole file (measured, BK-73).
     *
     * @return \Generator<string>
     */
    public function pieces(): \Generator
    {
        rewind($this->stream);
        for ($left = $this->bytes; $left > 0; $left -= \strlen($piece)) {
            $piece = fread($this->stream, min($left, self::PIECE_BYTES));
            if (false === $piece || '' === $piece) {
                throw new \RuntimeException('The export could not read its temporary file back.');
            }
            yield $piece;
        }
    }

    /** Deletes the file. Safe to call twice. */
    public function close(): void
    {
        if (\is_resource($this->stream)) {
            fclose($this->stream);
        }
    }
}
