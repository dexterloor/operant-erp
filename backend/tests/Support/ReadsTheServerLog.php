<?php

declare(strict_types=1);

namespace App\Tests\Support;

/** Reads what PHP's own log receives, which is where the application's logger writes. */
trait ReadsTheServerLog
{
    /**
     * @param callable(): void $work
     *
     * @return list<string> the lines written while it ran
     */
    private function logged(callable $work): array
    {
        $file = (string) tempnam(sys_get_temp_dir(), 'log');
        $before = ini_set('error_log', $file);
        try {
            $work();

            return (array) file($file, \FILE_IGNORE_NEW_LINES);
        } finally {
            ini_set('error_log', (string) $before);
            unlink($file);
        }
    }
}
