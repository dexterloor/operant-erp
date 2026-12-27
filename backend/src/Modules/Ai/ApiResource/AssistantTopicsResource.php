<?php

declare(strict_types=1);

namespace App\Modules\Ai\ApiResource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\OpenApi\Model\Operation as OpenApiOperation;
use App\Modules\Ai\ApiResource\State\AssistantTopicsProvider;
use App\Platform\Security\PermissionGate;

/**
 * **`GetAssistantTopics`, `GET /ai/topics`**: whether to offer Ask at all, and what to suggest asking. Empty for every reason there
 * could be, and it doesn't say which. **A hint, never a permission**: `AskAssistant` decides everything again.
 *
 * No `id`: it is about the caller, and nothing addresses it by one. A resource of its own, because `Assistant` has no read.
 */
#[ApiResource(
    shortName: 'AssistantTopics',
    operations: [
        new Get(
            uriTemplate: '/ai/topics',
            name: 'GetAssistantTopics',
            openapi: new OpenApiOperation(
                operationId: 'GetAssistantTopics',
                summary: 'Get what Ask can answer',
                description: 'The topics the caller can ask about here and now. Empty when Ask is switched off, the workspace isn\'t included, or the caller may see none of the records it answers from.',
            ),
            provider: AssistantTopicsProvider::class,
            extraProperties: [PermissionGate::OPERATION_PERMISSION => 'ai_assistant.use'],
        ),
    ],
)]
final class AssistantTopicsResource
{
    /** @param list<string> $topics */
    public function __construct(
        #[ApiProperty(schema: ['type' => 'array', 'items' => ['type' => 'string', 'enum' => AssistantResource::TOPICS]])]
        public array $topics,
    ) {
    }
}
