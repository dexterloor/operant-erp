<?php

declare(strict_types=1);

namespace App\Modules\Sales\Application;

/**
 * API-23b's `{id, name}` expansion, as an `Application` value the fulfilment-side
 * read models (`PickListView`, `PickQueueEntryView`) can hold without reaching into
 * `ApiResource` (A-7). It serves the **warehouse** only: since BK-48 (owner ruling
 * Q-1(iii) of 2026-12-02) every customer reference is `{id, code, name}` through
 * `SalesCustomerRef` (API-23b clause (iii)), and a warehouse stays `{id, name}`.
 * `SalesNamedReference` is the `ApiResource` twin the order reads use for their
 * warehouse; the short names differ on purpose, because the source scans key
 * classes by short name.
 */
final readonly class SalesNamedRef
{
    public function __construct(
        public string $id,
        public string $name,
    ) {
    }
}
