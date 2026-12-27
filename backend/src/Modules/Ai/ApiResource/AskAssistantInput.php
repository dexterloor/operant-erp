<?php

declare(strict_types=1);

namespace App\Modules\Ai\ApiResource;

use ApiPlatform\Metadata\ApiProperty;

/** The body of `AskAssistant`: the question and nothing else. A field the API doesn't declare is refused, never ignored. */
final class AskAssistantInput
{
    public const MAX_LENGTH = 300;

    public function __construct(
        #[ApiProperty(required: true, schema: ['type' => 'string', 'minLength' => 1, 'maxLength' => self::MAX_LENGTH, 'description' => 'What the person typed, 1 to 300 characters.'])]
        public string $question,
    ) {
    }
}
