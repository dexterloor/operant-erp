<?php

declare(strict_types=1);

namespace App\Modules\AuditLog\ApiResource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\Metadata\QueryParameter;
use ApiPlatform\OpenApi\Model\Operation as OpenApiOperation;
use App\Modules\AuditLog\ApiResource\State\AuditRecordCollectionProvider;
use App\Modules\AuditLog\Application\AuditLogListCriteria;
use App\Modules\AuditLog\Application\RecordHistorySubjects;
use App\Platform\Security\PermissionGate;
use Symfony\Component\Serializer\Attribute\SerializedName;

/**
 * API-22 — the list envelope, and **`ListAuditRecords`** (audit reads C2; `docs/session13/audit-reads-design.md` §3.2,
 * R1.5; `audit-reads-owner-q-ruling.md` §3, §5 C2). `Get` on `/audit-log/records`, `AuditLogEntryCollection`'s reason.
 *
 * **PC-11's colleague-readable half — one record's History** (L-7): gated `audit_log.view_record` (E-1), then the
 * subject's own read code through PC-9's map (E-5, `AuditRecordAccess`), bounded to one `(subject_type, subject_id)` (or, for
 * `tenant_settings`, to the workspace's rows of that type, at most one record: `RecordHistorySubjects::ONE_PER_WORKSPACE`; or,
 * when `include_parts` is sent, to that record and its parts: `RecordHistorySubjects::PARTS`), and admitting only `AuditEvent::isReadableAsRecordHistory()` events. **Code-level** (H-3 (ii)): a deleted record's History
 * is served by id to its type's code holders (`RESIDUAL_GAPS.md` G-52).
 *
 * **Parameters:** `subject_type` and `subject_id`, **both required** (`subject_id` may be left out for `tenant_settings` only) — refused in the provider AFTER the gate (the
 * `ListStockLevels` precedent: a non-holder sending nothing gets the gate's 403, never a 422; mutation N9), so the schema
 * does not mark them `required`; `include_parts` (false unless sent; true only for a type with parts); `limit`; `after`│`before`. `subject_type`'s enum is `RecordHistorySubjects::TYPES`.
 * **No `sort`**: one order, newest first, `occurred_at DESC, id DESC`.
 */
#[ApiResource(
    shortName: 'AuditRecordCollection',
    operations: [
        new Get(
            uriTemplate: '/audit-log/records',
            name: 'ListAuditRecords',
            openapi: new OpenApiOperation(operationId: 'ListAuditRecords'),
            provider: AuditRecordCollectionProvider::class,
            parameters: [
                'subject_type' => new QueryParameter(
                    description: 'Required. The kind of record whose history to list, one of the listed values. You also need that kind of record\'s read permission (for example `invoice.view` for `credit_note`); without it the answer is 403 naming that permission. Leaving it out is refused 422 `required`, but only after the check for `audit_log.view_record`: a caller without it is told 403 first. A customer\'s history leaves out its contacts and addresses, and a supplier\'s leaves out its catalogue entries, unless you set `include_parts`.',
                    schema: ['type' => 'string', 'enum' => RecordHistorySubjects::TYPES],
                ),
                'subject_id' => new QueryParameter(
                    description: 'The record\'s id. Required, except when `subject_type` is `tenant_settings`: a workspace has at most one settings record, so you can leave the id out and get that record\'s history. For any other kind, leaving it out is refused 422 `required`; sending it empty is refused for every kind. An id this workspace has no history for (unknown, another workspace\'s, or a record with no listed event) is an empty page, never a 404.',
                    schema: ['type' => 'string', 'format' => 'uuid'],
                ),
                'include_parts' => new QueryParameter(
                    description: 'Set to true to include the history of the record\'s parts in the same list. Two kinds have parts, and deleted ones are included: `customer` (its contacts and addresses) and `supplier` (its catalogue entries). For a supplier you also need `supplier_product.view`; without it, true is refused 403 naming that permission. Each row\'s `subject_type` and `subject_id` say which record it is about. For any other kind, true is refused 422 `no_parts`.',
                    schema: ['type' => 'boolean', 'default' => false],
                ),
                'limit' => new QueryParameter(
                    description: 'How many rows to return: 50 if not sent, at most 200.',
                    schema: [
                        'type' => 'integer',
                        'minimum' => 1,
                        'maximum' => AuditLogListCriteria::MAXIMUM_LIMIT,
                        'default' => AuditLogListCriteria::DEFAULT_LIMIT,
                    ],
                ),
                'after' => new QueryParameter(
                    description: 'The `next_cursor` of the previous page, to fetch the next one. Not with `before`.',
                    schema: ['type' => 'string'],
                ),
                'before' => new QueryParameter(
                    description: 'The `previous_cursor` of a later page, to fetch the one before it. Not with `after`.',
                    schema: ['type' => 'string'],
                ),
            ],
            // §4.2's `Perm` cell, enforced before the provider runs (E-1). The subject's own code is the provider's (E-5).
            extraProperties: [PermissionGate::OPERATION_PERMISSION => 'audit_log.view_record'],
        ),
    ],
)]
final class AuditRecordCollection
{
    /**
     * @param list<AuditRecordResource> $items
     */
    public function __construct(
        // INLINE, not a `$ref`: no operation outputs a single History row, so no component exists to point at.
        #[ApiProperty(schema: ['type' => 'array', 'items' => AuditRecordResource::WIRE_SCHEMA])]
        public array $items,
        /** Null on the last page and only there (API-22). Passed back as `after`. */
        #[SerializedName('next_cursor')]
        public ?string $nextCursor,
        /** Passed back as `before`. */
        #[SerializedName('previous_cursor')]
        public ?string $previousCursor,
        /** ST-2's discriminator, computed only when `items` is empty. */
        #[SerializedName('tenant_has_rows')]
        public bool $tenantHasRows,
    ) {
    }
}
