<?php

declare(strict_types=1);

namespace App\Modules\Ai\Application\Tool;

/** Why Ask can't answer, as the model sees it. */
enum DeclineReason: string
{
    case Forecast = 'forecast';
    case Money = 'money';
    case Change = 'change';
    case Why = 'why';
    case Other = 'other';
}
