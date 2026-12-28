<?php

declare(strict_types=1);

namespace App\Modules\AuditLog\Application;

/**
 * One `audit_log` row as `ListAuditRecords` serves it (audit reads C2; `API.md` §4.4.3's AuditRecord row): the
 * {@see AuditLogEntryView} members **minus `metadata` and `ip_address`** (PC-11's colleague-readable view), plus the only
 * stored values History serves: `expectedDateChange`, the days a `purchase_order.expected_date_changed` row holds, and `note`,
 * what a person wrote to explain a cancellation, a count or a move of stock. Each is null on every other row. `actorId`/`actorDisplayName` are both null iff the row has no actor; `actorLabel` is
 * always the name as recorded.
 */
final readonly class AuditRecordView
{
    /** @param array{old: ?string, new: ?string}|null $expectedDateChange RFC 3339, in UTC; a side is null when no day was set */
    public function __construct(
        public string $id,
        public string $occurredAt,
        public string $eventType,
        public ?string $actorId,
        public ?string $actorDisplayName,
        public string $actorLabel,
        public string $subjectType,
        public string $subjectId,
        public ?array $expectedDateChange,
        public ?string $note,
    ) {
    }
}
