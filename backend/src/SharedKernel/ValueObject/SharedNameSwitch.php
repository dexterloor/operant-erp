<?php

declare(strict_types=1);

namespace App\SharedKernel\ValueObject;

/**
 * **`?allow_shared_name`, BK-47** (`docs/session13/bk47-design.md` Revision 1 R1-3 / R1-6; `RESIDUAL_GAPS.md` G-48): the
 * query parameter that lets `CreateCustomer`, `UpdateCustomer` and `RestoreCustomer` go ahead when another customer,
 * live or archived, already has the name. It skips the shared-name refusal and nothing else: never the code check, never
 * any other rule (API-19e: a write's query parameter is a directive deciding one of the write's own refusals).
 * **`CreateSupplier`, `UpdateSupplier` and `RestoreSupplier` take it too**, for a name that differs from another supplier's
 * only in capitals or outer spaces, or is an archived one's; it never skips the refusal of a live supplier's exact name.
 *
 * It is here because the Customers and Suppliers modules both use it and neither may import the other's classes. Each
 * module has its own refusal sentences and statements.
 *
 * The value is the `archived` parse the list providers already ship: absent → off; `true` or `1` → on; `false`
 * or `0` → off; anything else — the empty value, `2`, `yes`, or PHP's array form `?allow_shared_name[]=1` — is the one
 * error {@see self::error()}. {@see self::fromQuery()} never throws: the writer puts the error into the SAME 422 as the
 * body's field errors (`bk47-red.md` L-4), so a request with a blank name and a malformed switch is told both at once.
 *
 * Every writer path takes the switch as a **required** argument, so every caller says what it passes; bulk restore passes
 * {@see self::off()} explicitly (design §2.4).
 */
final readonly class SharedNameSwitch
{
    public const PARAMETER = 'allow_shared_name';

    public const NOT_A_BOOLEAN = 'allow_shared_name must be true or false.';

    /**
     * The characters the name comparison ignores at either end: space, tab, line feed, carriage return and vertical tab —
     * PHP `trim()`'s set minus `\0` (which `text` cannot hold), so exactly what the `blank` check already treats as nothing.
     * **Bound as a parameter** in both writers' statements, never written into one as a literal (a standard-string
     * `' \t\n…'` would trim the letters `t`, `n`, `r`, `B`). Its other copies are the `chr()` lists that generate
     * `customer.name_normalised` (`Version20261125000100`) and `supplier.name_normalised` (`Version20261230000100`), held
     * equal to this constant by `CustomerSharedNameTest` and `SupplierSharedNameTest`. No-break and other Unicode spaces are
     * NOT trimmed, by choice.
     */
    public const NAME_TRIM_CHARACTERS = " \t\n\r\x0B";

    private function __construct(
        private bool $on,
        private bool $valid,
    ) {
    }

    /** The raw query value (`$request->query->all()[PARAMETER] ?? null`), so an array arrives as an array and is refused. */
    public static function fromQuery(mixed $raw): self
    {
        return match ($raw) {
            null, 'false', '0' => new self(false, true),
            'true', '1' => new self(true, true),
            default => new self(false, false),
        };
    }

    public static function off(): self
    {
        return new self(false, true);
    }

    /** On only when the value was valid and true: a malformed switch is refused, never read as on. */
    public function isOn(): bool
    {
        return $this->valid && $this->on;
    }

    /** @return array{pointer: string, code: string, message: string}|null */
    public function error(): ?array
    {
        return $this->valid ? null : ['pointer' => '?'.self::PARAMETER, 'code' => 'not_a_boolean', 'message' => self::NOT_A_BOOLEAN];
    }
}
