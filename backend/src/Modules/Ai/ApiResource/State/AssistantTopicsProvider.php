<?php

declare(strict_types=1);

namespace App\Modules\Ai\ApiResource\State;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Modules\Ai\ApiResource\AssistantTopicsResource;
use App\Modules\Ai\Application\Ask;

/**
 * `GetAssistantTopics`. The gate has already refused a caller without `ai_assistant.use`.
 *
 * @implements ProviderInterface<AssistantTopicsResource>
 */
final readonly class AssistantTopicsProvider implements ProviderInterface
{
    public function __construct(private Ask $ask)
    {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): AssistantTopicsResource
    {
        return new AssistantTopicsResource($this->ask->topics());
    }
}
