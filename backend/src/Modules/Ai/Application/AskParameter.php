<?php

declare(strict_types=1);

namespace App\Modules\Ai\Application;

/** One argument of a lookup: words the person typed, or a value from a fixed list. */
final readonly class AskParameter
{
    public const TEXT_MAX_LENGTH = 100;

    /**
     * @param array<string, \BackedEnum> $values     the fixed list by value; empty for typed words
     * @param string|null                $permission the code needed to use this argument, beyond the lookup's own
     * @param \BackedEnum|null           $leftOut    what a fixed-list argument means when it is left out. The model isn't told of
     *                                                it, and if it returns the value anyway, that is the same as leaving it out.
     */
    private function __construct(
        public string $name,
        public string $description,
        public bool $required,
        public array $values,
        public ?string $permission,
        public ?\BackedEnum $leftOut = null,
    ) {
    }

    public static function typed(string $name, string $description, ?string $permission = null): self
    {
        return new self($name, $description, false, [], $permission);
    }

    /** Words without which the lookup makes no sense. When the model has none, the person is asked for them. */
    public static function typedAlways(string $name, string $description): self
    {
        return new self($name, $description, true, [], null);
    }

    public static function listed(string $name, string $description, \BackedEnum ...$values): self
    {
        return new self($name, $description, true, array_column($values, null, 'value'), null);
    }

    public static function listedOrLeftOut(string $name, string $description, \BackedEnum $leftOut, \BackedEnum ...$values): self
    {
        return new self($name, $description, false, array_column($values, null, 'value'), null, $leftOut);
    }

    public function isListed(): bool
    {
        return [] !== $this->values;
    }

    /** @return array<string, mixed> as the model is told of it */
    public function schema(): array
    {
        return $this->isListed()
            ? ['type' => 'string', 'enum' => array_keys($this->values), 'description' => $this->description]
            : ['type' => 'string', 'minLength' => 1, 'maxLength' => self::TEXT_MAX_LENGTH, 'description' => $this->description];
    }
}
