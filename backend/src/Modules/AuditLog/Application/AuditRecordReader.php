<?php

declare(strict_types=1);

namespace App\Modules\AuditLog\Application;

use App\Platform\Http\Rfc3339Timestamp;
use App\Platform\Tenancy\CurrentTenant;
use App\Platform\Tenancy\TenantContext;
use App\SharedKernel\Display\WrittenText;
use App\SharedKernel\ValueObject\AuditEvent;
use Doctrine\ORM\EntityManagerInterface;

/**
 * **The read behind `GET /audit-log/records` — `ListAuditRecords`**, one record's History (audit reads C2;
 * `docs/session13/audit-reads-design.md` §3.2, §4.2, §5.3 and R1.5; PC-11's colleague-readable half,
 * `audit_log.view_record`). The caller's subject code has already been checked ({@see AuditRecordAccess}, E-5).
 *
 * **Bounded to ONE subject** — `subject_type = ? AND subject_id = ?::uuid`, both halves (a uuid alone would leak across
 * types: mutation N7). The one exception is a type a workspace has a single row of
 * ({@see RecordHistorySubjects::ONE_PER_WORKSPACE}): with no id the statement leaves the `subject_id` half out and row-level
 * security bounds it to the workspace; a null id for any other type is a `LogicException`, never a whole type's rows. With
 * `includeParts` the bound is the record and its parts ({@see RecordHistorySubjects::PARTS}, {@see self::statementWithParts()}).
 * Every fetched row is checked against that bound before it is mapped ({@see self::view()}). And
 * **only allowlisted events**: the `IN` list is built from
 * {@see AuditEvent::isReadableAsRecordHistory()} at runtime and bound as parameters — the method, never a typed copy of
 * `BUSINESS` and never an exclusion (`NOT IN` / `NOT LIKE` / `<> ALL`; PC-11's own warning, mutation N3's source scan). As a
 * second, independent layer every fetched row is checked against the method again before it is mapped: a miss means the
 * SQL and the method disagree, and is a `LogicException`, never a row served. So denials and sign-ins naming a business
 * subject (`authz.permission.denied` rows carry one) never appear, and `role.*` — SECURITY events subjecting `app_user`
 * and `role` — make those Histories an empty page.
 *
 * **No `ip_address`, and of `metadata` only two things** (§4.4.3): the two days of `purchase_order.expected_date_changed`
 * (`docs/session13/supplier-delay-sec.md`: a stored value may be served when it was the subject row's own column and this
 * History's read code serves that column today), and what a person wrote to explain their own act: the reason for a cancellation
 * and the note on a count or a move ({@see self::WRITTEN_BY_A_PERSON}). The statement selects those keys and
 * never the object, and {@see self::view()} refuses each on a row of any other event. **Code-level, not row-level** (H-3 (ii)): no
 * "is the row still openable" filter — a deleted record's History is served by id to its type's code holders
 * (`RESIDUAL_GAPS.md` G-52; mutation N16).
 *
 * **Order, keyset, statement shape: `AuditLogEntryReader`'s exactly** (including what a stamp means under the
 * audit-order trigger, `Version20261022004000`) — newest first, `(occurred_at, id)` as one row
 * comparison, the page cut from `audit_log` alone, then `LEFT JOIN app_user` for the live name. Served by
 * `audit_log_tenant_subject_occurred_id_idx (tenant_id, subject_type, subject_id, occurred_at, id)` (C2's migration,
 * `Version20261021000200`), so a tie group pages without a sort (without an id this
 * index gives the rows but not their order: a few are sorted, and for many the planner walks `audit_log_tenant_occurred_id_idx`
 * instead; measured 2026-12-23); the allowlist is a `Filter`, discarding only security
 * rows on this subject (denials, capped per actor/code/day by E-3a). Runs as `erp_app` inside {@see TenantContext::run()}.
 * The same caveats as the trail: SQL as `erp_app` can forge a row (A-3), and a forward walk can miss a late commit (L-8);
 * with parts, also a late commit on a different part from the one last read.
 *
 * An unknown id, another workspace's id, and a real id with no allowlisted event are the same empty page (never a 404).
 */
final readonly class AuditRecordReader
{
    public function __construct(
        private TenantContext $tenants,
        private CurrentTenant $tenant,
    ) {
    }

    public function list(AuditRecordCriteria $criteria): AuditRecordPage
    {
        return $this->tenants->run($this->tenant->tenantId(), static function (EntityManagerInterface $em) use ($criteria): AuditRecordPage {
            $connection = $em->getConnection();
            [$sql, $parameters] = self::listStatement($criteria);

            $rows = $connection->fetchAllAssociative($sql, $parameters);
            $hasMore = \count($rows) > $criteria->limit;
            if ($hasMore) {
                array_splice($rows, $criteria->limit);
            }
            if ($criteria->isBackwards()) {
                $rows = array_reverse($rows);
            }

            [$next, $previous] = AuditLogEntryReader::pageCursors($criteria->isBackwards(), null !== $criteria->after, $rows, $hasMore);

            return new AuditRecordPage(
                items: array_map(static fn (array $row): AuditRecordView => self::view($row, $criteria), $rows),
                nextCursor: $next,
                previousCursor: $previous,
                // API-22: an EXISTS probe with no filter, only when the page is empty (design §9: unfiltered, `SEC` TO CONFIRM).
                tenantHasRows: [] === $rows ? (bool) $connection->fetchOne('SELECT EXISTS (SELECT 1 FROM audit_log)') : true,
            );
        });
    }

    /**
     * The events a History may show — {@see AuditEvent::isReadableAsRecordHistory()} over the catalogue, derived here and
     * nowhere else.
     *
     * @return list<string>
     */
    public static function admittedEvents(): array
    {
        return array_values(array_filter(AuditEvent::ALL, AuditEvent::isReadableAsRecordHistory(...)));
    }

    /**
     * The one statement a `ListAuditRecords` page runs — public so `SchemaQueryPlanTest` explains THIS statement.
     *
     * @return array{string, list<mixed>}
     *
     * @throws \LogicException for a null id on a type that isn't one per workspace
     */
    public static function listStatement(AuditRecordCriteria $criteria): array
    {
        if (null === $criteria->subjectId && !RecordHistorySubjects::isOnePerWorkspace($criteria->subjectType)) {
            throw new \LogicException(\sprintf('A "%s" History was asked for without a subject id; only a type a workspace has one row of may leave it out (RecordHistorySubjects::ONE_PER_WORKSPACE).', $criteria->subjectType));
        }
        if ($criteria->includeParts) {
            return self::statementWithParts($criteria);
        }

        $admitted = self::admittedEvents();
        $where = ['a.subject_type = ?'];
        $parameters = [$criteria->subjectType];
        if (null !== $criteria->subjectId) {
            $where[] = 'a.subject_id = ?::uuid';
            $parameters[] = $criteria->subjectId;
        }
        $where[] = 'a.event_type IN ('.implode(', ', array_fill(0, \count($admitted), '?')).')';
        $parameters = [...$parameters, ...$admitted];

        $descending = !$criteria->isBackwards();
        $cursor = $criteria->after ?? $criteria->before;
        if (null !== $cursor) {
            $where[] = \sprintf('(a.occurred_at, a.id) %s (?::timestamptz, ?::uuid)', $descending ? '<' : '>');
            $parameters[] = $cursor->sortKey;
            $parameters[] = $cursor->id;
        }

        $direction = $descending ? 'DESC' : 'ASC';
        $order = \sprintf(' ORDER BY a.occurred_at %s, a.id %s', $direction, $direction);
        $sql = self::SELECT
            .' FROM (SELECT '.self::RECORD_COLUMNS.' FROM audit_log a WHERE '.implode(' AND ', $where)
            .$order.' LIMIT ?) a '
            .self::JOINS
            .$order;
        $parameters[] = $criteria->limit + 1;

        return [$sql, $parameters];
    }

    /**
     * The record's rows and its parts', one page. Each subject gives at most `limit + 1` rows, so the cursor and the direction are
     * inside that part: outside it, a subject with more rows would lose some. A removed part's type is the map's literal, never the
     * audit row's, and its row must have that type.
     *
     * @return array{string, list<mixed>}
     */
    private static function statementWithParts(AuditRecordCriteria $criteria): array
    {
        $record = $criteria->subjectType;
        $id = $criteria->subjectId;

        $subjects = [\sprintf("SELECT '%s'::text AS subject_type, ?::uuid AS subject_id", $record)];
        $parameters = [$id];
        foreach (RecordHistorySubjects::partsOf($record) as $part => [$column, $deleted]) {
            $subjects[] = \sprintf("SELECT '%1\$s', p.id FROM %1\$s p WHERE p.%2\$s = ?::uuid", $part, $column);
            $subjects[] = \sprintf("SELECT '%1\$s', d.subject_id FROM audit_log d WHERE d.event_type = '%2\$s' AND d.subject_type = '%1\$s' AND d.metadata->>'%3\$s' = ?", $part, $deleted, $column);
            $parameters[] = $id;
            $parameters[] = $id;
        }

        $admitted = self::admittedEvents();
        $where = 'a.subject_type = f.subject_type AND a.subject_id = f.subject_id AND a.event_type IN ('
            .implode(', ', array_fill(0, \count($admitted), '?')).')';
        $parameters = [...$parameters, ...$admitted];

        $descending = !$criteria->isBackwards();
        $cursor = $criteria->after ?? $criteria->before;
        if (null !== $cursor) {
            $where .= \sprintf(' AND (a.occurred_at, a.id) %s (?::timestamptz, ?::uuid)', $descending ? '<' : '>');
            $parameters[] = $cursor->sortKey;
            $parameters[] = $cursor->id;
        }

        $direction = $descending ? 'DESC' : 'ASC';
        $order = \sprintf(' ORDER BY a.occurred_at %s, a.id %s', $direction, $direction);
        $parameters[] = $criteria->limit + 1;
        $parameters[] = $criteria->limit + 1;

        return [self::SELECT
            .' FROM (SELECT h.* FROM ('.implode(' UNION ', $subjects).') f'
            .' CROSS JOIN LATERAL (SELECT '.self::RECORD_COLUMNS.' FROM audit_log a WHERE '.$where.$order.' LIMIT ?) h'
            .\sprintf(' ORDER BY h.occurred_at %s, h.id %s LIMIT ?) a ', $direction, $direction)
            .self::JOINS
            .$order, $parameters];
    }

    private const SELECT = <<<'SQL'
        SELECT a.id, a.occurred_at, a.event_type, a.actor_user_id, u.display_name AS actor_display_name, a.actor_label,
               a.subject_type, a.subject_id, a.old_expected_at, a.new_expected_at, a.written_note
        SQL;

    /** The events whose written text History serves, and the key each stores it under. Another event needs a security decision of its own. */
    private const WRITTEN_BY_A_PERSON = [
        AuditEvent::PURCHASE_ORDER_CANCELLED => 'reason',
        AuditEvent::SALES_ORDER_CANCELLED => 'reason',
        AuditEvent::STOCK_MOVEMENT_ADJUSTED => 'note',
    ];

    /**
     * What the derived page carries: never `ip_address`, and never the `metadata` object. The two days are read as JSON, so a
     * missing key (SQL NULL) and a day that was not set (JSON `null`) stay apart, and are NULL for every other event. The
     * written text is read as JSON too, so a value that isn't a text is told from one that is, and is NULL for every other event.
     */
    private const RECORD_COLUMNS = 'a.id, a.tenant_id, a.occurred_at, a.event_type, a.actor_user_id, a.actor_label, a.subject_type, a.subject_id, '
        ."CASE WHEN a.event_type = '".AuditEvent::PURCHASE_ORDER_EXPECTED_DATE_CHANGED."' THEN a.metadata->'from' END AS old_expected_at, "
        ."CASE WHEN a.event_type = '".AuditEvent::PURCHASE_ORDER_EXPECTED_DATE_CHANGED."' THEN a.metadata->'to' END AS new_expected_at, "
        .'CASE a.event_type'
        ." WHEN '".AuditEvent::PURCHASE_ORDER_CANCELLED."' THEN a.metadata->'".self::WRITTEN_BY_A_PERSON[AuditEvent::PURCHASE_ORDER_CANCELLED]."'"
        ." WHEN '".AuditEvent::SALES_ORDER_CANCELLED."' THEN a.metadata->'".self::WRITTEN_BY_A_PERSON[AuditEvent::SALES_ORDER_CANCELLED]."'"
        ." WHEN '".AuditEvent::STOCK_MOVEMENT_ADJUSTED."' THEN a.metadata->'".self::WRITTEN_BY_A_PERSON[AuditEvent::STOCK_MOVEMENT_ADJUSTED]."'"
        .' END AS written_note';

    private const JOINS = 'LEFT JOIN app_user u ON u.tenant_id = a.tenant_id AND u.id = a.actor_user_id';

    /** @param array<string, mixed> $row */
    private static function view(array $row, AuditRecordCriteria $criteria): AuditRecordView
    {
        $eventType = (string) $row['event_type'];
        if (!AuditEvent::isReadableAsRecordHistory($eventType)) {
            throw new \LogicException(\sprintf('audit_log %s (%s) reached a History page although PC-11\'s allowlist does not admit it: the statement and AuditEvent::isReadableAsRecordHistory() disagree.', (string) $row['id'], $eventType));
        }
        $type = (string) $row['subject_type'];
        $isTheRecord = $type === $criteria->subjectType && (null === $criteria->subjectId || (string) $row['subject_id'] === $criteria->subjectId);
        $isItsPart = $criteria->includeParts && isset(RecordHistorySubjects::partsOf($criteria->subjectType)[$type]);
        if (!$isTheRecord && !$isItsPart) {
            throw new \LogicException(\sprintf('audit_log %s is about another record than the History asked for (%s).', (string) $row['id'], $type));
        }
        if (AuditEvent::PURCHASE_ORDER_EXPECTED_DATE_CHANGED !== $eventType && (null !== $row['old_expected_at'] || null !== $row['new_expected_at'])) {
            throw new \LogicException(\sprintf('audit_log %s (%s) reached a History page with values that only %s may serve.', (string) $row['id'], $eventType, AuditEvent::PURCHASE_ORDER_EXPECTED_DATE_CHANGED));
        }
        if (!isset(self::WRITTEN_BY_A_PERSON[$eventType]) && null !== $row['written_note']) {
            throw new \LogicException(\sprintf('audit_log %s (%s) reached a History page with a written text that only %s may serve.', (string) $row['id'], $eventType, implode(', ', array_keys(self::WRITTEN_BY_A_PERSON))));
        }
        $hasActor = null !== $row['actor_user_id'];

        return new AuditRecordView(
            id: (string) $row['id'],
            occurredAt: new \DateTimeImmutable((string) $row['occurred_at'])->format(\DateTimeInterface::RFC3339_EXTENDED),
            eventType: $eventType,
            actorId: $hasActor ? (string) $row['actor_user_id'] : null,
            actorDisplayName: $hasActor ? (string) $row['actor_display_name'] : null,
            actorLabel: (string) $row['actor_label'],
            subjectType: (string) $row['subject_type'],
            subjectId: (string) $row['subject_id'],
            expectedDateChange: self::expectedDateChange($row['old_expected_at'], $row['new_expected_at']),
            note: self::writtenNote($row['written_note']),
        );
    }

    /**
     * What the person wrote, trimmed, or null when the row holds no text: none given, blank, or a value that isn't a text. Never
     * an exception, for {@see self::expectedDateChange()}'s reason. A text longer than today's limit is served whole.
     */
    private static function writtenNote(?string $json): ?string
    {
        $text = null === $json ? null : json_decode($json, true);
        $text = \is_string($text) ? WrittenText::trimmed($text) : '';

        return '' === $text ? null : $text;
    }

    /**
     * The two days, or null when the row has none it can serve. A key that is missing, or a value that is neither `null` nor
     * a full timestamp, gives null and never an exception: audit rows are not edited, so one unreadable row would close its
     * record's History for good.
     *
     * @return array{old: ?string, new: ?string}|null
     */
    private static function expectedDateChange(?string $old, ?string $new): ?array
    {
        $days = [];
        foreach (['old' => $old, 'new' => $new] as $side => $json) {
            $value = null === $json ? false : json_decode($json, true);
            if (null !== $value) {
                $value = \is_string($value) ? Rfc3339Timestamp::parse($value) : null;
                if (null === $value) {
                    return null;
                }
            }
            $days[$side] = $value?->setTimezone(new \DateTimeZone('UTC'))->format(\DateTimeInterface::RFC3339_EXTENDED);
        }

        return $days;
    }
}
