<?php

declare(strict_types=1);

namespace App\Modules\Ai\Application;

/** What a lookup is: for the model, for the permission check, and for the tests that hold it to its word. */
final readonly class AskToolDefinition
{
    /**
     * @param list<AskParameter> $parameters
     * @param list<string>       $permissions every code the lookup needs, in byte order
     * @param list<AskStatement> $statements  every statement it can run. One that needs a code beyond `$permissions` is run only
     *                                        for a person who has it.
     */
    public function __construct(
        public string $name,
        public string $description,
        public array $parameters,
        public array $permissions = [],
        public array $statements = [],
    ) {
    }

    /** @return array<string, AskParameter> by name */
    public function parametersByName(): array
    {
        return array_column($this->parameters, null, 'name');
    }

    /** @return array{type: string, function: array<string, mixed>} as the model is told of it */
    public function schema(): array
    {
        $parameters = $this->parametersByName();

        return ['type' => 'function', 'function' => [
            'name' => $this->name,
            'description' => $this->description,
            'parameters' => [
                'type' => 'object',
                'properties' => array_map(static fn (AskParameter $parameter): array => $parameter->schema(), $parameters),
                'required' => array_keys(array_filter($parameters, static fn (AskParameter $parameter): bool => $parameter->required)),
                'additionalProperties' => false,
            ],
        ]];
    }
}
