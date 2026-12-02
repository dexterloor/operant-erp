<?php

declare(strict_types=1);

namespace App\Modules\Sales\Application;

/**
 * API-23b clause (iii)'s `customer = {id, code, name}`, as an `Application` value (BK-48, owner ruling Q-1(iii) of
 * 2026-12-02). Every reference to a customer on the API carries the customer's code beside its name, so two customers
 * with the same name read differently on a document (`RESIDUAL_GAPS.md` G-48 D-3). The code is the customer's current one,
 * read from the live row like the name, and unique among live customers only.
 *
 * **Not `SalesNamedRef`:** that class also serves `warehouse`, which stays `{id, name}` by the same ruling; adding `code`
 * there would give every warehouse reference a code too.
 *
 * **An `Application` class, not an `ApiResource` one:** `SalesOrderRow` builds the sales order's customer, and an
 * `ApiResource` class built there would be an unregistered A-7 deviation (BK-48 RED H-1). Each serving property states the
 * published shape with `#[ApiProperty(schema: SalesReferenceSchema::CUSTOMER)]`, and the reference is served inline.
 */
final readonly class SalesCustomerRef
{
    public function __construct(
        public string $id,
        public string $code,
        public string $name,
    ) {
    }
}
