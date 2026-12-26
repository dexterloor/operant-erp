<?php

declare(strict_types=1);

namespace App\Modules\Ai\Application\Tool;

/** Which expected days to list. Days are UTC days, as everywhere in the web app. */
enum PurchaseDue: string
{
    case Any = 'any';

    /** The expected day is before today. */
    case Late = 'late';

    /** From today up to and including the day a week from today. */
    case Next7Days = 'next_7_days';

    case NoDate = 'no_date';
}
