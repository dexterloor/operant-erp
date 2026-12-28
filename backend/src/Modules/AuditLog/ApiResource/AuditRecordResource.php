<?php

declare(strict_types=1);

namespace App\Modules\AuditLog\ApiResource;

use App\Modules\AuditLog\Application\AuditRecordView;
use App\Platform\Http\Instant;
use Symfony\Component\Serializer\Attribute\SerializedName;

/**
 * **One History row — `ListAuditRecords`' item** (audit reads C2; `API.md` §4.4.3's AuditRecord row; PC-11's
 * colleague-readable half, `audit_log.view_record`).
 *
 * `AuditLogEntryResource`'s members **minus `metadata` and `ip_address`**: an IP address is the personal datum API-16
 * restricts to security events, and `metadata` is withheld. There are two exceptions, each `null` on every other row:
 * `expected_date_change`, the two days of a `purchase_order.expected_date_changed` row, and `note`, what a person wrote to explain
 * their own act: the reason on `purchase_order.cancelled` and `sales_order.cancelled`, the note on `stock_movement.adjusted`. It is
 * free text and may name people. The only other place it is served is the workspace's whole audit log, inside `metadata`
 * (`ListAuditLogEntries`, owners and admins). Never add it to another list, an export or a log. Another event's values need their own ruling: a
 * value may be served when it was the subject row's own column and the History's read code serves that column today
 * (`docs/session13/supplier-delay-sec.md`), and never a `*_id` key. Not an `ApiResource` of its own: no operation reads one row,
 * so `AuditRecordCollection` publishes the schema INLINE ({@see self::WIRE_SCHEMA}), held equal to these members by
 * `AuditRecordReadTest::theWireSchemaIsTheResourcesOwnMembers` (the `AuditLogEntryResource` precedent).
 */
final readonly class AuditRecordResource
{
    /** The published item schema — the members below, nothing more. */
    public const WIRE_SCHEMA = [
        'type' => 'object',
        'required' => ['id', 'occurred_at', 'event_type', 'actor', 'actor_label', 'subject_type', 'subject_id', 'expected_date_change', 'note'],
        'properties' => [
            'id' => ['type' => 'string', 'format' => 'uuid'],
            'occurred_at' => Instant::SCHEMA,
            'event_type' => ['type' => 'string'],
            'actor' => ['type' => ['object', 'null'], 'required' => ['id', 'display_name'], 'properties' => ['id' => ['type' => 'string', 'format' => 'uuid'], 'display_name' => ['type' => 'string']]],
            'actor_label' => ['type' => 'string'],
            'subject_type' => ['type' => 'string'],
            'subject_id' => ['type' => 'string', 'format' => 'uuid'],
            'expected_date_change' => [
                'type' => ['object', 'null'],
                'description' => 'When the event changed a purchase order\'s expected delivery: the day before and the day after. Either is null when no day was set. Null for every other event.',
                'required' => ['old_expected_at', 'new_expected_at'],
                'properties' => [
                    'old_expected_at' => ['type' => ['string', 'null'], 'format' => Instant::FORMAT],
                    'new_expected_at' => ['type' => ['string', 'null'], 'format' => Instant::FORMAT],
                ],
            ],
            'note' => [
                'type' => ['string', 'null'],
                'description' => 'What the person wrote when they cancelled an order, counted stock or moved it. Plain text, which can hold line breaks. Null when nothing was written, and for every other event.',
            ],
        ],
    ];

    public function __construct(
        public string $id,
        #[SerializedName('occurred_at')]
        public string $occurredAt,
        #[SerializedName('event_type')]
        public string $eventType,
        public ?AuditActorReference $actor,
        #[SerializedName('actor_label')]
        public string $actorLabel,
        #[SerializedName('subject_type')]
        public string $subjectType,
        #[SerializedName('subject_id')]
        public string $subjectId,
        #[SerializedName('expected_date_change')]
        public ?ExpectedDateChangeReference $expectedDateChange,
        public ?string $note,
    ) {
    }

    public static function fromView(AuditRecordView $view): self
    {
        return new self(
            id: $view->id,
            occurredAt: $view->occurredAt,
            eventType: $view->eventType,
            actor: null === $view->actorId ? null : new AuditActorReference($view->actorId, (string) $view->actorDisplayName),
            actorLabel: $view->actorLabel,
            subjectType: $view->subjectType,
            subjectId: $view->subjectId,
            expectedDateChange: null === $view->expectedDateChange ? null : new ExpectedDateChangeReference($view->expectedDateChange['old'], $view->expectedDateChange['new']),
            note: $view->note,
        );
    }
}
