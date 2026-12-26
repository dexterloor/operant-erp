<?php

declare(strict_types=1);

namespace App\Modules\Ai\Application\Tool;

use App\Modules\Ai\Application\AskParameter;
use App\Modules\Ai\Application\AskToolDefinition;

/** The model's way to decline. It reads nothing, so it needs no permission. */
final class CannotAnswer
{
    public const NAME = 'cannot_answer';

    public static function definition(): AskToolDefinition
    {
        return new AskToolDefinition(self::NAME, 'Use this when none of the other lookups answers the question.', [
            AskParameter::listed('reason', 'forecast: asks what will happen, such as future sales or when stock will run out. money: asks about prices, costs, spending, profit or payments. change: asks to create, edit, move, approve, cancel or delete something. why: asks for the cause of something. other: everything else, including a subject none of the lookups covers.', ...DeclineReason::cases()),
        ]);
    }
}
