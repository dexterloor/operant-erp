<?php

declare(strict_types=1);

namespace App\Modules\Ai\Application;

/** The question has taken so long that nothing more is read for it. */
final class AskOutOfTime extends \RuntimeException
{
    public function __construct()
    {
        parent::__construct('The question took too long.');
    }
}
