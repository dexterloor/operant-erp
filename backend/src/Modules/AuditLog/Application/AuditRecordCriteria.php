<?php

declare(strict_types=1);

namespace App\Modules\AuditLog\Application;

use App\Platform\Http\Pagination\Cursor;

/**
 * The parsed, validated form of `ListAuditRecords`' query parameters (audit reads C2; `API.md` §4.2: **required**
 * `subject_type`, `subject_id`; `include_parts`; `limit`; `after`│`before`). One subject — the History of ONE row (E-5: an unbounded History
 * endpoint is the whole defect) — newest first, `occurred_at DESC, id DESC`. `limit` shares `ListAuditLogEntries`' bounds.
 *
 * `subjectId` is null only for a type a workspace has one row of ({@see RecordHistorySubjects::ONE_PER_WORKSPACE});
 * {@see AuditRecordReader} refuses null for every other type.
 *
 * `includeParts` widens the bound to that record and its parts ({@see RecordHistorySubjects::PARTS}): only for a type that has
 * parts, and only with an id.
 */
final readonly class AuditRecordCriteria
{
    public function __construct(
        public string $subjectType,
        public ?string $subjectId,
        public int $limit = AuditLogListCriteria::DEFAULT_LIMIT,
        public ?Cursor $after = null,
        public ?Cursor $before = null,
        public bool $includeParts = false,
    ) {
        if (null === RecordHistorySubjects::readCodeOf($subjectType)) {
            throw new \LogicException(\sprintf('"%s" is not a History subject (RecordHistorySubjects).', $subjectType));
        }
        if ($includeParts && (null === $subjectId || [] === RecordHistorySubjects::partsOf($subjectType))) {
            throw new \LogicException(\sprintf('The parts of a "%s" History were asked for without an id, or the type has none (RecordHistorySubjects::PARTS).', $subjectType));
        }
    }

    public function isBackwards(): bool
    {
        return null !== $this->before;
    }
}
