<?php

declare(strict_types=1);

namespace App\Tests\Api;

use App\Modules\AuditLog\ApiResource\AuditRecordResource;
use App\Modules\AuditLog\Application\AuditRecordCriteria;
use App\Modules\AuditLog\Application\AuditRecordReader;
use App\Modules\AuditLog\Application\RecordHistorySubjects;
use App\Modules\UserManagement\Domain\DefaultRoles;
use App\Platform\Http\Idempotency\IdempotencyKeyGuard;
use App\SharedKernel\ValueObject\AuditEvent;
use App\Tests\Support\SqlRecorder;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Test;
use Symfony\Component\Serializer\Attribute\SerializedName;
use Symfony\Component\Uid\Uuid;

/**
 * **Audit reads C2 — `ListAuditRecords`**, `GET /api/v1/audit-log/records`, `audit_log.view_record` — one record's History
 * (PC-11's colleague-readable half; `docs/session13/audit-reads-design.md` §3.2, §4, R1.5; `audit-reads-final-red.md`;
 * `audit-reads-owner-q-ruling.md` §3 and §5 C2, H-3 = (ii) code-level).
 *
 * Pins (the path family is pinned in `AuditLogReadTest::PINNED_AUDIT_OPERATIONS`):
 *  - the row's members (no `metadata`, no `ip_address`; of a changed expected delivery, its two days and nothing else; of a cancellation, a count or a move, what the person wrote and nothing else), and its inline wire schema equal to them (N6, N17);
 *  - **refusal order:** the gate's 403 first (a non-holder with no parameters, N9), then 422 `required` on each missing
 *    parameter (`subject_id` may be left out for `tenant_settings` only: `everyOtherTypeStillNeedsItsId`), then the subject's own code (E-5): 403 naming it and one E-3 row on the query's pair (N1, N10), before
 *    any History statement runs;
 *  - **R-7:** a credit note's History under `invoice.view` (N2); a contact's under `customer.view`;
 *  - **the allowlist:** a denial and a sign-in naming the subject never appear (N3, N5); `role.*` on a user → empty page;
 *  - **the bound:** both halves of the subject pair (N7); another tenant's id → empty; an unknown id → empty, not 404;
 *  - newest first, a tie group walked at `limit=1` both ways (C1's M2/M3 on this read); and newest first across a backward
 *    clock step (T-H, `audit_log_monotonic_occurred_at`);
 *  - **H-3 (ii), code-level:** a hard-deleted contact's History is served to `customer.view` holders (N16; `RESIDUAL_GAPS.md`
 *    G-52 trigger (a)); a deleted draft order's History is its deletion row only (N18; G-52 trigger (b)); an archived
 *    customer's History is served;
 *  - **the workspace's own History** (`RESIDUAL_GAPS.md` G-62 closing work 1, 2026-12-23): `tenant_settings`, and no other type,
 *    may be asked for without `subject_id`; bounded to the caller's workspace, read under `tenant_settings.view`;
 *  - **a customer's History with its parts** (`RESIDUAL_GAPS.md` G-53, `include_parts=true`): its contacts' and addresses' events,
 *    removed ones included, and nobody else's; paged across subjects both ways; never without the parameter;
 *  - **a supplier's History with its catalogue entries** (`RESIDUAL_GAPS.md` G-55): only for a holder of `supplier_product.view`,
 *    refused and never shortened for anyone else.
 */
final class AuditRecordReadTest extends PurchaseOrderTestCase
{
    /** `AuditRecordResource`'s serialized members — §4.4.3's AuditRecord row, plus `id`. */
    public const PINNED_RECORD_FIELDS = ['id', 'occurred_at', 'event_type', 'actor', 'actor_label', 'subject_type', 'subject_id', 'expected_date_change', 'note'];

    /** The reader's own page statement — `FROM (SELECT … FROM audit_log a WHERE a.subject_type` — never the bare table name. */
    private const READER_SHAPE = '/FROM \\(SELECT a\\.id[^)]* FROM audit_log a WHERE a\\.subject_type = /';

    /** The parts statement, which `READER_SHAPE` does not match: each subject's rows are cut inside a `LATERAL`. */
    private const PARTS_SHAPE = '/CROSS JOIN LATERAL \\(SELECT a\\.id/';

    private const VIEW_RECORD = 'audit_log.view_record';

    #[Test]
    public function theRecordShapeIsTheRowsMinusMetadataAndAddress(): void
    {
        $members = [];
        foreach (new \ReflectionClass(AuditRecordResource::class)->getConstructor()?->getParameters() ?? [] as $parameter) {
            $attribute = new \ReflectionProperty(AuditRecordResource::class, $parameter->getName())->getAttributes(SerializedName::class)[0] ?? null;
            $members[] = null === $attribute ? $parameter->getName() : $attribute->newInstance()->serializedName;
        }

        self::assertSame(self::PINNED_RECORD_FIELDS, $members);
        self::assertSame(self::PINNED_RECORD_FIELDS, array_keys(AuditRecordResource::WIRE_SCHEMA['properties']));
        self::assertSame(self::PINNED_RECORD_FIELDS, AuditRecordResource::WIRE_SCHEMA['required']);
    }

    /** A History row is served without `metadata` and `ip_address`, even when the row carries both (N6, N17; literal). */
    #[Test]
    public function aRowIsServedWithoutItsMetadataOrAddress(): void
    {
        $order = Uuid::v4()->toRfc4122();
        $row = $this->entry(AuditEvent::PURCHASE_ORDER_PLACED, '2026-05-01 10:00:00+00', null, 'Ann', 'purchase_order', $order, '{"reason":"secret reason"}');
        $this->actAs(self::TENANT_A, [self::VIEW_RECORD, 'purchase_order.view']);

        $this->send('GET', '/audit-log/records?subject_type=purchase_order&subject_id='.$order);

        self::assertSame(200, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        $items = $this->json()['items'];
        self::assertSame([$row], array_column($items, 'id'));
        self::assertSame(self::PINNED_RECORD_FIELDS, array_keys($items[0]));
        $raw = (string) $this->client()->getResponse()->getContent();
        self::assertStringNotContainsString('secret reason', $raw, 'metadata leaked onto the History.');
        self::assertStringNotContainsString('ip_address', $raw);
        self::assertStringNotContainsString('metadata', $raw);
        self::assertSame(['purchase_order', $order, 'Ann', null], [$items[0]['subject_type'], $items[0]['subject_id'], $items[0]['actor_label'], $items[0]['actor']]);
    }

    private const DAY = '2026-06-01T12:00:00.000+00:00';
    private const LATER_DAY = '2026-06-09T12:00:00.000+00:00';

    /** @return iterable<string, array{string, array<string, ?string>|null}> the stored object, and the member served for it */
    public static function changedDays(): iterable
    {
        $served = static fn (?string $old, ?string $new): array => ['old_expected_at' => $old, 'new_expected_at' => $new];
        yield 'both days' => ['{"from":"'.self::DAY.'","to":"'.self::LATER_DAY.'"}', $served(self::DAY, self::LATER_DAY)];
        yield 'no day before' => ['{"from":null,"to":"'.self::DAY.'"}', $served(null, self::DAY)];
        yield 'cleared' => ['{"from":"'.self::DAY.'","to":null}', $served(self::DAY, null)];
        yield 'another offset is served in UTC' => ['{"from":"2026-06-01T20:00:00+08:00","to":"2026-06-09T20:00:00+08:00"}', $served(self::DAY, self::LATER_DAY)];
        yield 'a key nobody asked for' => ['{"from":"'.self::DAY.'","to":null,"reason":"secret"}', $served(self::DAY, null)];
        // A row that can't be read is served without its days: a refusal would close the record's History for good.
        yield 'no keys' => ['{}', null];
        yield 'no day after' => ['{"from":"'.self::DAY.'"}', null];
        yield 'no day before, and no key for it' => ['{"to":"'.self::DAY.'"}', null];
        yield 'a number' => ['{"from":5,"to":"'.self::DAY.'"}', null];
        yield 'an object' => ['{"from":{"secret":1},"to":"'.self::DAY.'"}', null];
        yield 'not a day' => ['{"from":"x","to":"'.self::DAY.'"}', null];
        yield 'a word PHP reads as a day' => ['{"from":"tomorrow","to":"'.self::DAY.'"}', null];
    }

    /** @param array<string, ?string>|null $served */
    #[Test]
    #[DataProvider('changedDays')]
    public function aChangedExpectedDeliveryIsServedAsItsTwoDaysAndNothingElse(string $metadata, ?array $served): void
    {
        $order = Uuid::v4()->toRfc4122();
        $row = $this->entry(AuditEvent::PURCHASE_ORDER_EXPECTED_DATE_CHANGED, '2026-05-01 10:00:00+00', null, 'Ann', 'purchase_order', $order, $metadata);
        $this->actAs(self::TENANT_A, [self::VIEW_RECORD, 'purchase_order.view']);

        self::assertSame([$row], $this->history($order, '', 'purchase_order'));

        self::assertSame($served, $this->json()['items'][0]['expected_date_change']);
        self::assertStringNotContainsString('secret', (string) $this->client()->getResponse()->getContent());
    }

    /** @return iterable<string, array{string, string, string, string}> event, subject type, its stored object, the code that opens it */
    public static function eventsWhoseValuesStayPrivate(): iterable
    {
        yield 'the workspace renamed' => [AuditEvent::TENANT_SETTINGS_UPDATED, 'tenant_settings', '{"fields":["display_name"],"from":"PRIVATE old","to":"PRIVATE new"}', 'tenant_settings.view'];
        yield 'an item edited' => [AuditEvent::INVENTORY_ITEM_UPDATED, 'inventory_item', '{"fields":["name"],"from":{"name":"PRIVATE old"},"to":{"name":"PRIVATE new"}}', 'inventory_item.view'];
        yield 'a customer edited' => [AuditEvent::CUSTOMER_UPDATED, 'customer', '{"fields":["payment_terms_days"],"payment_terms_days":{"from":"PRIVATE","to":"PRIVATE"}}', 'customer.view'];
        yield 'a customer edited, with values planted' => [AuditEvent::CUSTOMER_UPDATED, 'customer', '{"fields":["payment_terms_days"],"from":{"payment_terms_days":"PRIVATE"},"to":{"payment_terms_days":"PRIVATE"}}', 'customer.view'];
        yield 'an order placed, with days planted' => [AuditEvent::PURCHASE_ORDER_PLACED, 'purchase_order', '{"from":"PRIVATE","to":"'.self::DAY.'"}', 'purchase_order.view'];
        // Two readable days: the only case whose values the reader's own parser would let through.
        yield 'an order placed, with two days planted' => [AuditEvent::PURCHASE_ORDER_PLACED, 'purchase_order', '{"from":"'.self::DAY.'","to":"'.self::DAY.'"}', 'purchase_order.view'];
    }

    /** Every other event serves `null`, though some store a `from` and a `to` of their own: names, terms and prices. */
    #[Test]
    #[DataProvider('eventsWhoseValuesStayPrivate')]
    public function anotherEventsOldAndNewValuesAreNotServed(string $event, string $type, string $metadata, string $code): void
    {
        $subject = 'tenant_settings' === $type ? $this->settingsOf(self::TENANT_A) : Uuid::v4()->toRfc4122();
        $row = $this->entry($event, '2026-05-01 10:00:00+00', null, 'Ann', $type, $subject, $metadata);
        $this->actAs(self::TENANT_A, [self::VIEW_RECORD, $code]);

        self::assertSame([$row], $this->history($subject, '', $type));

        self::assertNull($this->json()['items'][0]['expected_date_change']);
        $raw = (string) $this->client()->getResponse()->getContent();
        self::assertStringNotContainsString('PRIVATE', $raw);
        self::assertStringNotContainsString(self::DAY, $raw);
    }

    /** @return iterable<string, array{string, string, ?string}> event, its stored object, and the text served for it */
    public static function writtenTexts(): iterable
    {
        $purchase = AuditEvent::PURCHASE_ORDER_CANCELLED;
        $sales = AuditEvent::SALES_ORDER_CANCELLED;
        $stock = AuditEvent::STOCK_MOVEMENT_ADJUSTED;
        yield 'a purchase order cancelled' => [$purchase, '{"reason":"Supplier is late"}', 'Supplier is late'];
        yield 'a purchase order cancelled, no reason given' => [$purchase, '{}', null];
        yield 'a sales order cancelled' => [$sales, '{"reason":"Customer withdrew"}', 'Customer withdrew'];
        yield 'a sales order cancelled, no reason given' => [$sales, '{}', null];
        yield 'a count, without the quantity counted' => [$stock, '{"counted_quantity":"7.123456","note":"Shelf recount"}', 'Shelf recount'];
        yield 'a move' => [$stock, '{"note":"Front shelf restock"}', 'Front shelf restock'];
        yield 'a move, no note given' => [$stock, '{"note":null}', null];
        yield 'markup is a text like any other' => [$purchase, '{"reason":"<b>Late</b>"}', '<b>Late</b>'];
        yield 'line breaks inside are kept' => [$sales, '{"reason":"One\\nTwo"}', "One\nTwo"];
        yield 'space around it is dropped' => [$stock, '{"note":"\\n\\n  Recount \\n"}', 'Recount'];
        yield 'longer than the limit, written before there was one' => [$purchase, '{"reason":"'.str_repeat('x', 900).'"}', str_repeat('x', 900)];
        // The other event's key is not this event's text, alone or beside its own.
        yield 'a note on a cancelled purchase order' => [$purchase, '{"note":"PRIVATE"}', null];
        yield 'a note beside a sales order\'s reason' => [$sales, '{"reason":"Withdrew","note":"PRIVATE"}', 'Withdrew'];
        yield 'a reason on a count' => [$stock, '{"counted_quantity":"7.123456","reason":"PRIVATE"}', null];
        // A row that can't be read is served without its text: a refusal would close the record's History for good.
        yield 'a number' => [$purchase, '{"reason":5}', null];
        yield 'an object' => [$sales, '{"reason":{"x":"PRIVATE"}}', null];
        yield 'a list' => [$stock, '{"note":["PRIVATE"]}', null];
        yield 'blank' => [$stock, '{"note":"  \\n "}', null];
        yield 'only characters that can\'t be seen' => [$purchase, '{"reason":"\\u00a0\\u200b"}', null];
        yield 'other white space around it is dropped' => [$sales, '{"reason":"\\u3000Withdrew\\u00a0"}', 'Withdrew'];
    }

    /**
     * What a person wrote to explain their own act is served, and only that: not another key of the same row.
     *
     * *Mutations:* the wrong key, or an event left out of the reader's list; the two keys merged with `COALESCE`; `metadata`
     * served whole; an exception for a value that isn't a text.
     */
    #[Test]
    #[DataProvider('writtenTexts')]
    public function whatAPersonWroteIsServedAndNothingElseOfTheRow(string $event, string $metadata, ?string $served): void
    {
        $type = AuditEvent::SUBJECT_TYPES[$event];
        $subject = Uuid::v4()->toRfc4122();
        $row = $this->entry($event, '2026-05-01 10:00:00+00', null, 'Ann', $type, $subject, $metadata);
        $this->actAs(self::TENANT_A, [self::VIEW_RECORD, RecordHistorySubjects::READ_CODES[$type]]);

        self::assertSame([$row], $this->history($subject, '', $type));

        self::assertSame($served, $this->json()['items'][0]['note']);
        $raw = (string) $this->client()->getResponse()->getContent();
        self::assertStringNotContainsString('PRIVATE', $raw);
        self::assertStringNotContainsString('7.123456', $raw, 'The quantity counted is not part of the note.');
    }

    /**
     * Every other event a History admits serves no text, though its row holds one under both keys. An invoice voided or a
     * payment reversed stores a real `reason`, which History has not been cleared to serve.
     *
     * *Mutation:* the reader's `CASE` replaced by the bare key.
     */
    #[Test]
    public function everyOtherEventsWrittenTextStaysPrivate(): void
    {
        $others = array_values(array_diff(AuditRecordReader::admittedEvents(),
            [AuditEvent::PURCHASE_ORDER_CANCELLED, AuditEvent::SALES_ORDER_CANCELLED, AuditEvent::STOCK_MOVEMENT_ADJUSTED]));
        self::assertContains(AuditEvent::INVOICE_VOIDED, $others, 'Control: an event that stores a reason is not in the list.');
        self::assertContains(AuditEvent::INVOICE_PAYMENT_REVERSED, $others, 'Control: an event that stores a reason is not in the list.');
        $this->actAs(self::TENANT_A, [self::VIEW_RECORD, ...array_values(array_unique(RecordHistorySubjects::READ_CODES))]);

        foreach ($others as $event) {
            $type = AuditEvent::SUBJECT_TYPES[$event];
            $subject = Uuid::v4()->toRfc4122();
            $row = $this->entry($event, '2026-05-01 10:00:00+00', null, 'Ann', $type, $subject, '{"reason":"PRIVATE","note":"PRIVATE"}');

            self::assertSame([$row], $this->history($subject, '', $type), $event);
            self::assertNull($this->json()['items'][0]['note'], $event);
            self::assertStringNotContainsString('PRIVATE', (string) $this->client()->getResponse()->getContent(), $event);
        }
    }

    /**
     * Who reads each text: whoever may read the record's History and the record itself, and nobody else. A role that lacks the
     * record's own code is told so; one without `audit_log.view_record` is refused first.
     */
    #[Test]
    public function aWrittenTextIsReadByThoseWhoMayOpenTheRecord(): void
    {
        $texts = [];
        foreach ([
            [AuditEvent::PURCHASE_ORDER_CANCELLED, 'reason', [DefaultRoles::OWNER, DefaultRoles::ADMIN, DefaultRoles::BUYER, DefaultRoles::PURCHASING_MANAGER, DefaultRoles::WAREHOUSE_OPERATOR]],
            [AuditEvent::SALES_ORDER_CANCELLED, 'reason', [DefaultRoles::OWNER, DefaultRoles::ADMIN, DefaultRoles::SALES_REP, DefaultRoles::VIEWER]],
            [AuditEvent::STOCK_MOVEMENT_ADJUSTED, 'note', [DefaultRoles::OWNER, DefaultRoles::ADMIN, DefaultRoles::WAREHOUSE_OPERATOR, DefaultRoles::VIEWER]],
        ] as [$event, $key, $readers]) {
            $subject = Uuid::v4()->toRfc4122();
            $type = AuditEvent::SUBJECT_TYPES[$event];
            $this->entry($event, '2026-05-01 10:00:00+00', null, 'Ann', $type, $subject, '{"'.$key.'":"Written by Ann"}');
            $texts[] = [$type, $subject, $readers];
        }

        foreach (DefaultRoles::names() as $role) {
            $this->actAs(self::TENANT_A, DefaultRoles::codesFor($role));
            foreach ($texts as [$type, $subject, $readers]) {
                $this->send('GET', '/audit-log/records?subject_type='.$type.'&subject_id='.$subject);
                $raw = (string) $this->client()->getResponse()->getContent();
                $mayRead = \in_array($role, $readers, true);
                self::assertSame($mayRead ? 200 : 403, $this->httpStatus(), $role.', '.$type.': '.$raw);
                if ($mayRead) {
                    self::assertSame(['Written by Ann'], array_column($this->json()['items'], 'note'), $role.', '.$type);
                } else {
                    self::assertSame(RecordHistorySubjects::READ_CODES[$type], $this->json()['required_permission'] ?? null, $role.', '.$type);
                    self::assertStringNotContainsString('Written by Ann', $raw, $role.', '.$type);
                }
            }
        }

        foreach ($texts as [$type, $subject]) {
            $this->actAs(self::TENANT_A, [RecordHistorySubjects::READ_CODES[$type]]);
            $this->send('GET', '/audit-log/records?subject_type='.$type.'&subject_id='.$subject);
            self::assertSame(403, $this->httpStatus(), $type);
            self::assertSame(self::VIEW_RECORD, $this->json()['required_permission'] ?? null, $type);
        }
    }

    /** Newest first; the live actor name beside the label as recorded. */
    #[Test]
    public function rowsAreNewestFirstWithTheLiveActorName(): void
    {
        $order = Uuid::v4()->toRfc4122();
        $alice = $this->user('Alice Live');
        $old = $this->entry(AuditEvent::PURCHASE_ORDER_PLACED, '2026-01-01 00:00:00+00', $alice, 'Alice Then', 'purchase_order', $order);
        $new = $this->entry(AuditEvent::PURCHASE_ORDER_CANCELLED, '2026-02-01 00:00:00+00', null, 'system', 'purchase_order', $order);
        $this->actAs(self::TENANT_A, [self::VIEW_RECORD, 'purchase_order.view']);

        $this->send('GET', '/audit-log/records?subject_type=purchase_order&subject_id='.$order);

        self::assertSame(200, $this->httpStatus());
        $items = $this->json()['items'];
        self::assertSame([$new, $old], array_column($items, 'id'));
        self::assertNull($items[0]['actor']);
        self::assertSame(['id' => $alice, 'display_name' => 'Alice Live'], $items[1]['actor']);
        self::assertSame('Alice Then', $items[1]['actor_label']);
    }

    /**
     * **Refusal order (N9):** a caller without `audit_log.view_record` gets the gate's 403 even with no parameters; a holder
     * missing either parameter gets 422 `required` on that pointer (`subject_id` may be left out for `tenant_settings` only:
     * `everyOtherTypeStillNeedsItsId`) — never a 500, never a whole-tenant History.
     */
    #[Test]
    public function theGateRefusesFirstThenEachMissingParameterIsRequired(): void
    {
        $this->actAs(self::TENANT_A, ['purchase_order.view']);
        $this->send('GET', '/audit-log/records');
        self::assertSame(403, $this->httpStatus(), 'A non-holder must be refused by the gate before any parameter is read.');

        $this->actAs(self::TENANT_A, [self::VIEW_RECORD, 'purchase_order.view']);
        $this->send('GET', '/audit-log/records');
        self::assertSame(422, $this->httpStatus());
        self::assertSame([['pointer' => '?subject_type', 'code' => 'required'], ['pointer' => '?subject_id', 'code' => 'required']], $this->errorCodes());

        $this->send('GET', '/audit-log/records?subject_type=purchase_order');
        self::assertSame(422, $this->httpStatus());
        self::assertSame([['pointer' => '?subject_id', 'code' => 'required']], $this->errorCodes());

        $this->send('GET', '/audit-log/records?subject_id='.Uuid::v4()->toRfc4122());
        self::assertSame(422, $this->httpStatus());
        self::assertSame([['pointer' => '?subject_type', 'code' => 'required']], $this->errorCodes());
    }

    /** The schema refuses a subject type with no History and a malformed id (422, never a 500). */
    #[Test]
    public function anUnknownSubjectTypeAndAMalformedIdAreRefused(): void
    {
        $this->actAs(self::TENANT_A, [self::VIEW_RECORD, 'purchase_order.view']);

        $this->send('GET', '/audit-log/records?subject_type=role_grant_proposal&subject_id='.Uuid::v4()->toRfc4122());
        self::assertSame(422, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertContains('?subject_type', array_column($this->json()['errors'], 'pointer'));

        $this->send('GET', '/audit-log/records?subject_type=purchase_order&subject_id=not-a-uuid');
        self::assertSame(422, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertContains('?subject_id', array_column($this->json()['errors'], 'pointer'));
    }

    /**
     * **E-5 (N1, N10):** `.view_record` without the subject's own code → 403 naming THAT code, exactly one E-3 row naming
     * the code and the query's `(subject_type, subject_id)`, and no History statement runs.
     */
    #[Test]
    public function aHolderWithoutTheSubjectsCodeIsRefusedBeforeTheHistoryIsRead(): void
    {
        $order = Uuid::v4()->toRfc4122();
        $this->entry(AuditEvent::PURCHASE_ORDER_PLACED, '2026-03-01 00:00:00+00', null, 'system', 'purchase_order', $order);
        $this->actAs(self::TENANT_A, [self::VIEW_RECORD, 'sales_order.view']);
        $recorder = self::getContainer()->get('test.sql_recorder.app');
        \assert($recorder instanceof SqlRecorder);

        $recorder->start();
        $this->send('GET', '/audit-log/records?subject_type=purchase_order&subject_id='.$order);
        $recorder->stop();

        self::assertSame(403, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertStringContainsString('purchase_order.view', (string) $this->client()->getResponse()->getContent());
        self::assertSame([], $recorder->matching(self::READER_SHAPE), 'The History was read for a caller E-5 refused.');
        self::assertNotSame([], $recorder->matching('/audit_log/'), 'Control: the denial\'s own statements were not recorded, so the match above proves nothing.');

        $denials = $this->auditRowsOf(AuditEvent::AUTHZ_PERMISSION_DENIED);
        self::assertCount(1, $denials);
        self::assertSame(['purchase_order.view', 'purchase_order', $order, $this->actorId],
            [$denials[0]['permission_code'], $denials[0]['subject_type'], $denials[0]['subject_id'], $denials[0]['actor_user_id']]);

        // Control for the match: a holder's read DOES run the reader's statement.
        $this->actAs(self::TENANT_A, [self::VIEW_RECORD, 'purchase_order.view']);
        $recorder->start();
        $this->send('GET', '/audit-log/records?subject_type=purchase_order&subject_id='.$order);
        $recorder->stop();
        self::assertSame(200, $this->httpStatus());
        self::assertNotSame([], $recorder->matching(self::READER_SHAPE), 'Control: the reader\'s statement is not recognised by its shape.');
    }

    /**
     * **R-7 (N2):** a credit note's History is read under `invoice.view` — no `credit_note.view` exists — and a contact's
     * under `customer.view`. Default roles: `finance` (holds `invoice.view`) and `viewer` (holds `customer.view`).
     */
    #[Test]
    public function aChildIsReadOnItsParentsCodeThroughPc9(): void
    {
        $credit = Uuid::v4()->toRfc4122();
        $issued = $this->entry(AuditEvent::CREDIT_NOTE_ISSUED, '2026-03-01 00:00:00+00', null, 'system', 'credit_note', $credit);
        $contact = Uuid::v4()->toRfc4122();
        $added = $this->entry(AuditEvent::CUSTOMER_CONTACT_CREATED, '2026-03-02 00:00:00+00', null, 'system', 'customer_contact', $contact);

        $this->actAs(self::TENANT_A, DefaultRoles::codesFor(DefaultRoles::FINANCE));
        self::assertContains(self::VIEW_RECORD, DefaultRoles::codesFor(DefaultRoles::FINANCE), 'Control: finance does not hold .view_record.');
        $this->send('GET', '/audit-log/records?subject_type=credit_note&subject_id='.$credit);
        self::assertSame(200, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertSame([$issued], array_column($this->json()['items'], 'id'));

        $this->actAs(self::TENANT_A, DefaultRoles::codesFor(DefaultRoles::VIEWER));
        $this->send('GET', '/audit-log/records?subject_type=customer_contact&subject_id='.$contact);
        self::assertSame(200, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertSame([$added], array_column($this->json()['items'], 'id'));
    }

    /**
     * **The allowlist (N3, N5):** a denial and a failed sign-in naming this purchase order are never on its History; the
     * order's business row is. `role.*` rows subjecting a user (SECURITY) make a user's History an empty page, never a 422.
     */
    #[Test]
    public function onlyAllowlistedEventsAppear(): void
    {
        $order = Uuid::v4()->toRfc4122();
        $placed = $this->entry(AuditEvent::PURCHASE_ORDER_PLACED, '2026-03-01 00:00:00+00', null, 'system', 'purchase_order', $order);
        $this->entry(AuditEvent::AUTHZ_PERMISSION_DENIED, '2026-03-02 00:00:00+00', null, 'system', 'purchase_order', $order, '{}', '203.0.113.7');
        $user = $this->user('Subject User');
        $this->entry(AuditEvent::ROLE_ASSIGNED, '2026-03-03 00:00:00+00', null, 'system', 'app_user', $user);

        $this->actAs(self::TENANT_A, [self::VIEW_RECORD, 'purchase_order.view', 'app_user.view']);
        $this->send('GET', '/audit-log/records?subject_type=purchase_order&subject_id='.$order);
        self::assertSame(200, $this->httpStatus());
        self::assertSame([$placed], array_column($this->json()['items'], 'id'), 'A security row reached a History.');

        $this->send('GET', '/audit-log/records?subject_type=app_user&subject_id='.$user);
        self::assertSame(200, $this->httpStatus(), 'A user\'s History is an empty page, not a refusal.');
        self::assertSame([], $this->json()['items']);
        self::assertTrue($this->json()['tenant_has_rows']);
    }

    /** N3's source half: the statement admits by an `IN` built from the method — no exclusion form anywhere in the reader. */
    #[Test]
    public function theAllowlistIsAnInclusionBuiltFromTheMethod(): void
    {
        [$sql, $parameters] = AuditRecordReader::listStatement(new AuditRecordCriteria('purchase_order', Uuid::v4()->toRfc4122()));
        $source = (string) file_get_contents((string) new \ReflectionClass(AuditRecordReader::class)->getFileName());

        foreach (['/NOT\s+IN\b/i', '/NOT\s+LIKE\b/i', '/<>\s*ALL\b/i', '/!=\s*ALL\b/i'] as $exclusion) {
            self::assertDoesNotMatchRegularExpression($exclusion, $sql, 'The History statement excludes rather than admits.');
            self::assertDoesNotMatchRegularExpression($exclusion, (string) preg_replace('#/\*.*?\*/#s', '', $source), 'The reader\'s source carries an exclusion form.');
        }
        self::assertStringContainsString('a.event_type IN (', $sql);
        $admitted = array_values(array_filter(AuditEvent::ALL, AuditEvent::isReadableAsRecordHistory(...)));
        self::assertSame($admitted, \array_slice($parameters, 2, \count($admitted)), 'The bound IN list is not the method\'s answer over the catalogue.');
        self::assertSame(AuditEvent::BUSINESS, $admitted, 'Control: the method and BUSINESS disagree, so the comparison above is about the wrong set.');

        // The statement with parts (G-53): the record's id, then a live and a removed id per part, then the same bound list.
        [$sql, $parameters] = AuditRecordReader::listStatement(new AuditRecordCriteria('customer', Uuid::v4()->toRfc4122(), includeParts: true));
        foreach (['/NOT\s+IN\b/i', '/NOT\s+LIKE\b/i', '/<>\s*ALL\b/i', '/!=\s*ALL\b/i'] as $exclusion) {
            self::assertDoesNotMatchRegularExpression($exclusion, $sql, 'The statement with parts excludes rather than admits.');
        }
        self::assertStringContainsString('a.event_type IN (', $sql);
        self::assertSame($admitted, \array_slice($parameters, 1 + 2 * \count(RecordHistorySubjects::partsOf('customer')), \count($admitted)),
            'The bound IN list of the statement with parts is not the method\'s answer over the catalogue.');
        self::assertSame(substr_count($sql, '?'), \count($parameters), 'The placeholders and the bound values disagree.');
    }

    /**
     * **The bound (N7):** the same uuid under two types is two Histories; another tenant's subject is an empty page; an
     * unknown id is an empty page, not a 404.
     */
    #[Test]
    public function theSubjectPairAndTheTenantBoundTheHistory(): void
    {
        $shared = Uuid::v4()->toRfc4122();
        $asCustomer = $this->entry(AuditEvent::CUSTOMER_UPDATED, '2026-03-01 00:00:00+00', null, 'system', 'customer', $shared);
        $this->entry(AuditEvent::SUPPLIER_UPDATED, '2026-03-02 00:00:00+00', null, 'system', 'supplier', $shared);
        $foreign = Uuid::v4()->toRfc4122();
        $this->entry(AuditEvent::CUSTOMER_UPDATED, '2026-03-03 00:00:00+00', null, 'system', 'customer', $foreign, tenant: self::TENANT_B);

        $this->actAs(self::TENANT_A, [self::VIEW_RECORD, 'customer.view', 'supplier.view']);

        $this->send('GET', '/audit-log/records?subject_type=customer&subject_id='.$shared);
        self::assertSame([$asCustomer], array_column($this->json()['items'], 'id'), 'A row of another subject type with the same id leaked across.');

        foreach ([$foreign, Uuid::v4()->toRfc4122()] as $id) {
            $this->send('GET', '/audit-log/records?subject_type=customer&subject_id='.$id);
            self::assertSame(200, $this->httpStatus());
            self::assertSame([], $this->json()['items']);
            self::assertTrue($this->json()['tenant_has_rows']);
        }
    }

    /** A tie group (one transaction's rows share `now()`) walked at `limit=1` forward and backward, each row once. */
    #[Test]
    public function aTieGroupIsWalkedOneRowAtATimeInBothDirections(): void
    {
        $order = Uuid::v4()->toRfc4122();
        $ids = [];
        for ($i = 0; $i < 3; ++$i) {
            $ids[] = $this->entry(AuditEvent::PURCHASE_ORDER_PLACED, '2026-04-01 12:00:00+00', null, 'system', 'purchase_order', $order);
        }
        usort($ids, static fn (string $a, string $b): int => strcmp($b, $a));
        $this->actAs(self::TENANT_A, [self::VIEW_RECORD, 'purchase_order.view']);
        $path = '/audit-log/records?subject_type=purchase_order&subject_id='.$order;

        $seen = [];
        $cursor = null;
        $pages = 0;
        do {
            $this->send('GET', $path.'&limit=1'.(null === $cursor ? '' : '&after='.urlencode($cursor)));
            self::assertSame(200, $this->httpStatus());
            $body = $this->json();
            $seen = [...$seen, ...array_column($body['items'], 'id')];
            $cursor = $body['next_cursor'];
        } while (null !== $cursor && ++$pages < 10);
        self::assertSame($ids, $seen);

        $backward = array_column($body['items'], 'id');
        $cursor = $body['previous_cursor'];
        $pages = 0;
        while (null !== $cursor && $pages++ < 10) {
            $this->send('GET', $path.'&limit=1&before='.urlencode($cursor));
            self::assertSame(200, $this->httpStatus());
            $backward = [...array_column($this->json()['items'], 'id'), ...$backward];
            $cursor = $this->json()['previous_cursor'];
        }
        self::assertSame($ids, $backward);
    }

    /** `?sort` is undeclared; a cursor whose key is not a timestamp is `malformed_cursor`, never a 500. */
    #[Test]
    public function sortIsUndeclaredAndAForeignCursorIsMalformed(): void
    {
        $this->actAs(self::TENANT_A, [self::VIEW_RECORD, 'purchase_order.view']);
        $path = '/audit-log/records?subject_type=purchase_order&subject_id='.Uuid::v4()->toRfc4122();

        $this->send('GET', $path.'&sort=occurred_at');
        self::assertSame(422, $this->httpStatus());
        self::assertSame('undeclared_parameter', $this->json()['errors'][0]['code'] ?? null);

        $this->send('GET', $path.'&after='.urlencode(new \App\Platform\Http\Pagination\Cursor('SKU-1', Uuid::v4()->toRfc4122())->encode()));
        self::assertSame(422, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertSame([['pointer' => '?after', 'code' => 'malformed_cursor']], $this->errorCodes());
    }

    /**
     * ⚖ **H-3 (ii), code-level — `RESIDUAL_GAPS.md` G-52** (`audit-reads-owner-q-ruling.md` §3, judge ruling under the owner's
     * delegation): a contact added, changed and then HARD-deleted keeps its History, readable by id to a `customer.view`
     * holder — `viewer` included. Mutation N16 (filter to subjects that still exist) → red here.
     */
    #[Test]
    public function aDeletedChildsHistoryIsServedToItsViewHolders(): void
    {
        $customer = $this->seedCustomer(self::TENANT_A, 'History Customer');
        $this->actAs(self::TENANT_A, DefaultRoles::codesFor(DefaultRoles::SALES_REP));
        $this->send('POST', '/customers/'.$customer.'/contacts', ['name' => 'Ada Lovelace', 'email' => 'ada@example.test', 'phone' => null, 'is_primary' => false],
            [IdempotencyKeyGuard::HEADER => Uuid::v4()->toRfc4122()]);
        self::assertSame(201, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        $contact = (string) $this->json()['id'];
        $this->send('PATCH', '/customers/'.$customer.'/contacts/'.$contact, ['name' => 'Ada King']);
        self::assertSame(200, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        $this->send('DELETE', '/customers/'.$customer.'/contacts/'.$contact);
        self::assertSame(204, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertSame([], $this->fetchAsOwnerForTenant(self::TENANT_A, 'SELECT id FROM customer_contact WHERE id = ?::uuid', [$contact]), 'Control: the contact is not gone.');

        $this->actAs(self::TENANT_A, DefaultRoles::codesFor(DefaultRoles::VIEWER));
        $this->send('GET', '/audit-log/records?subject_type=customer_contact&subject_id='.$contact);

        self::assertSame(200, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertSame(
            [AuditEvent::CUSTOMER_CONTACT_DELETED, AuditEvent::CUSTOMER_CONTACT_UPDATED, AuditEvent::CUSTOMER_CONTACT_CREATED],
            array_column($this->json()['items'], 'event_type'),
            'A deleted contact\'s History must stay readable by id to customer.view holders: History is code-level (H-3 (ii)), and '
            .'RESIDUAL_GAPS.md G-52 records the exposure. If this went empty because a row-scoped check was added, that is G-52\'s '
            .'trigger (a) — the first row-scoped permission — and the ruling must move with it, deliberately.',
        );
    }

    /**
     * **T-H — History stays in the order things happened when the database clock steps back** (`Version20261022004000`;
     * `docs/session13/audit-order-clock-design.md` R1.3; Move 702). A contact is created; the owner then plants an update row
     * 5 s in the database's future — what the last row looks like to the next writer after a backward step — and the contact is
     * changed over HTTP. The change's row must come FIRST (raised to just after the planted one), then the planted row, then
     * the creation; and a `limit=1` walk forward and back gives the same sequence with no repeat or skip across the raised
     * pair. Red without the trigger (M1): the change sorts below the planted row.
     */
    #[Test]
    public function historyStaysInOrderWhenTheClockStepsBack(): void
    {
        $customer = $this->seedCustomer(self::TENANT_A, 'Order Customer');
        $this->actAs(self::TENANT_A, DefaultRoles::codesFor(DefaultRoles::SALES_REP));
        $this->send('POST', '/customers/'.$customer.'/contacts', ['name' => 'Grace Hopper', 'email' => 'grace@example.test', 'phone' => null, 'is_primary' => false],
            [IdempotencyKeyGuard::HEADER => Uuid::v4()->toRfc4122()]);
        self::assertSame(201, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        $contact = (string) $this->json()['id'];
        $created = $this->rowOf(AuditEvent::CUSTOMER_CONTACT_CREATED, $contact);

        $planted = Uuid::v4()->toRfc4122();
        $this->insertAsOwnerForTenant(self::TENANT_A, <<<'SQL'
            INSERT INTO audit_log (id, tenant_id, event_type, actor_label, subject_type, subject_id, occurred_at)
            VALUES (?::uuid, ?::uuid, ?, 'Ahead', 'customer_contact', ?::uuid, clock_timestamp() + interval '5 seconds')
            SQL, [$planted, self::TENANT_A, AuditEvent::CUSTOMER_CONTACT_UPDATED, $contact]);

        $this->send('PATCH', '/customers/'.$customer.'/contacts/'.$contact, ['name' => 'Grace B. Hopper']);
        self::assertSame(200, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        $changed = array_values(array_diff(array_column($this->fetchAsOwnerForTenant(self::TENANT_A,
            'SELECT id::text AS id FROM audit_log WHERE event_type = ? AND subject_id = ?::uuid', [AuditEvent::CUSTOMER_CONTACT_UPDATED, $contact]), 'id'), [$planted]));
        self::assertCount(1, $changed);

        $expected = [$changed[0], $planted, $created];
        $path = '/audit-log/records?subject_type=customer_contact&subject_id='.$contact;
        $this->actAs(self::TENANT_A, DefaultRoles::codesFor(DefaultRoles::VIEWER));
        $this->send('GET', $path);
        self::assertSame(200, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertSame($expected, array_column($this->json()['items'], 'id'),
            'History is out of order: the change made after the clock stepped back sorts below the event it followed.');

        $seen = [];
        $cursor = null;
        $pages = 0;
        do {
            $this->send('GET', $path.'&limit=1'.(null === $cursor ? '' : '&after='.urlencode($cursor)));
            self::assertSame(200, $this->httpStatus());
            $body = $this->json();
            $seen = [...$seen, ...array_column($body['items'], 'id')];
            $cursor = $body['next_cursor'];
        } while (null !== $cursor && ++$pages < 10);
        self::assertSame($expected, $seen, 'A forward walk repeated or skipped a row across the raised pair.');

        $backward = array_column($body['items'], 'id');
        $cursor = $body['previous_cursor'];
        $pages = 0;
        while (null !== $cursor && $pages++ < 10) {
            $this->send('GET', $path.'&limit=1&before='.urlencode($cursor));
            self::assertSame(200, $this->httpStatus());
            $backward = [...array_column($this->json()['items'], 'id'), ...$backward];
            $cursor = $this->json()['previous_cursor'];
        }
        self::assertSame($expected, $backward, 'A backward walk repeated or skipped a row across the raised pair.');
    }

    /**
     * `RESIDUAL_GAPS.md` G-52 trigger (b)'s pin: a deleted draft sales order's History is exactly its deletion row — no
     * `sales_order.created`/`.updated` event exists. Mutation N18 (mint and write a `sales_order.created`) → red here.
     */
    #[Test]
    public function aDeletedDraftOrdersHistoryIsItsDeletionRowOnly(): void
    {
        $order = $this->seedSalesOrder(self::TENANT_A, 'SO-152000');
        $this->actAs(self::TENANT_A, DefaultRoles::codesFor(DefaultRoles::SALES_REP));
        $this->send('DELETE', '/sales-orders/'.$order);
        self::assertSame(204, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());

        $this->send('GET', '/audit-log/records?subject_type=sales_order&subject_id='.$order);

        self::assertSame(200, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertSame([AuditEvent::SALES_ORDER_DELETED], array_column($this->json()['items'], 'event_type'),
            'A deleted draft order\'s History is its deletion row only (G-52\'s "only its deletion row"). A second row means an order '
            .'event now carries more of the record: re-check G-52 trigger (b) and its Low rating.');
    }

    /** An archived customer's History is served — created, then deleted (archive) — to `customer.view` holders. */
    #[Test]
    public function anArchivedCustomersHistoryIsServed(): void
    {
        $this->actAs(self::TENANT_A, DefaultRoles::codesFor(DefaultRoles::OWNER));
        $this->send('POST', '/customers', ['code' => 'C-HIST', 'name' => 'History Ltd', 'country_code' => 'DE', 'currency_code' => 'EUR',
            'payment_terms_days' => 30], [IdempotencyKeyGuard::HEADER => Uuid::v4()->toRfc4122()]);
        self::assertSame(201, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        $customer = (string) $this->json()['id'];
        $this->send('DELETE', '/customers/'.$customer);
        self::assertSame(204, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());

        $this->actAs(self::TENANT_A, DefaultRoles::codesFor(DefaultRoles::VIEWER));
        $this->send('GET', '/audit-log/records?subject_type=customer&subject_id='.$customer);

        self::assertSame(200, $this->httpStatus());
        self::assertSame([AuditEvent::CUSTOMER_DELETED, AuditEvent::CUSTOMER_CREATED], array_column($this->json()['items'], 'event_type'));
    }

    /**
     * **G-62 "Verified by", 1:** a `viewer`, who has no way to learn the settings id, reads the workspace's renames without it,
     * newest first, and another workspace's rename never appears. Two real renames over HTTP. Control: the other workspace's
     * row is there, and its own viewer reads exactly it.
     */
    #[Test]
    public function aViewerReadsTheWorkspacesRenamesWithoutAnId(): void
    {
        $path = '/audit-log/records?subject_type=tenant_settings';
        $foreign = $this->entry(AuditEvent::TENANT_SETTINGS_UPDATED, '2026-03-03 00:00:00+00', null, 'Other Owner', 'tenant_settings', $this->settingsOf(self::TENANT_B), tenant: self::TENANT_B);
        // Another type's row in the same workspace: the type is the only bound left in the statement, so it must hold.
        $this->entry(AuditEvent::CUSTOMER_UPDATED, '2026-03-04 00:00:00+00', null, 'system', 'customer', Uuid::v4()->toRfc4122());

        $this->actAs(self::TENANT_A, DefaultRoles::codesFor(DefaultRoles::OWNER));
        foreach (['First Name', 'Second Name'] as $name) {
            $this->send('PATCH', '/settings', ['display_name' => $name]);
            self::assertSame(200, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        }
        $renames = array_column($this->fetchAsOwnerForTenant(self::TENANT_A,
            'SELECT id::text AS id FROM audit_log WHERE event_type = ? ORDER BY occurred_at DESC, id DESC', [AuditEvent::TENANT_SETTINGS_UPDATED]), 'id');
        self::assertCount(2, $renames, 'Control: the two renames were not recorded.');

        $this->actAs(self::TENANT_A, DefaultRoles::codesFor(DefaultRoles::VIEWER));
        $this->send('GET', $path);
        self::assertSame(200, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        $items = $this->json()['items'];
        self::assertSame($renames, array_column($items, 'id'));
        self::assertSame(['tenant_settings'], array_values(array_unique(array_column($items, 'subject_type'))));
        self::assertStringNotContainsString('Second Name', (string) $this->client()->getResponse()->getContent(), 'metadata leaked onto the History.');

        // Sending the id still works, and answers the same.
        $this->send('GET', $path.'&subject_id='.$this->settingsOf(self::TENANT_A));
        self::assertSame(200, $this->httpStatus());
        self::assertSame($renames, array_column($this->json()['items'], 'id'));

        $this->actAs(self::TENANT_B, DefaultRoles::codesFor(DefaultRoles::VIEWER));
        $this->send('GET', $path);
        self::assertSame(200, $this->httpStatus());
        self::assertSame([$foreign], array_column($this->json()['items'], 'id'), 'Control: the other workspace\'s rename is not readable even there, so its absence above proves nothing.');
    }

    /** Every type but `tenant_settings` still needs its id: 422 `required`, never a whole type's rows. */
    #[Test]
    public function everyOtherTypeStillNeedsItsId(): void
    {
        $this->actAs(self::TENANT_A, DefaultRoles::codesFor(DefaultRoles::OWNER));

        $refused = [];
        foreach (RecordHistorySubjects::TYPES as $type) {
            $this->send('GET', '/audit-log/records?subject_type='.$type);
            if (422 === $this->httpStatus() && [['pointer' => '?subject_id', 'code' => 'required']] === $this->errorCodes()) {
                $refused[] = $type;
            } else {
                self::assertSame(200, $this->httpStatus(), $type.': '.$this->client()->getResponse()->getContent());
            }
        }
        self::assertSame(array_values(array_diff(RecordHistorySubjects::TYPES, ['tenant_settings'])), $refused);
    }

    /** An id that is sent but empty, not a string or not a uuid is refused for every type, `tenant_settings` too. */
    #[Test]
    public function anIdThatIsSentMustBeAnIdForTheSettingsToo(): void
    {
        $this->actAs(self::TENANT_A, DefaultRoles::codesFor(DefaultRoles::OWNER));

        foreach (['tenant_settings', 'purchase_order'] as $type) {
            foreach (['subject_id=', 'subject_id', 'subject_id[]='.Uuid::v4()->toRfc4122(), 'subject_id=not-a-uuid'] as $sent) {
                $this->send('GET', '/audit-log/records?subject_type='.$type.'&'.$sent);
                self::assertSame(422, $this->httpStatus(), $type.' '.$sent.': '.$this->client()->getResponse()->getContent());
                self::assertSame(['?subject_id'], array_values(array_unique(array_column($this->json()['errors'], 'pointer'))), $type.' '.$sent);
            }
        }
    }

    /** Without an id, a tie group in the workspace's History is walked at `limit=1` forward and backward, each row once. */
    #[Test]
    public function theWorkspacesHistoryIsPagedBothWaysWithoutAnId(): void
    {
        $settings = $this->settingsOf(self::TENANT_A);
        $tied = [];
        for ($i = 0; $i < 3; ++$i) {
            $tied[] = $this->entry(AuditEvent::TENANT_SETTINGS_UPDATED, '2026-04-01 12:00:00+00', null, 'system', 'tenant_settings', $settings);
        }
        usort($tied, static fn (string $a, string $b): int => strcmp($b, $a));
        $newest = $this->entry(AuditEvent::TENANT_SETTINGS_UPDATED, '2026-04-02 12:00:00+00', null, 'system', 'tenant_settings', $settings);
        $expected = [$newest, ...$tied];
        $this->actAs(self::TENANT_A, [self::VIEW_RECORD, 'tenant_settings.view']);
        $path = '/audit-log/records?subject_type=tenant_settings&limit=1';

        $seen = [];
        $cursor = null;
        $pages = 0;
        do {
            $this->send('GET', $path.(null === $cursor ? '' : '&after='.urlencode($cursor)));
            self::assertSame(200, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
            $body = $this->json();
            $seen = [...$seen, ...array_column($body['items'], 'id')];
            $cursor = $body['next_cursor'];
        } while (null !== $cursor && ++$pages < 10);
        self::assertSame($expected, $seen);

        $backward = array_column($body['items'], 'id');
        $cursor = $body['previous_cursor'];
        $pages = 0;
        while (null !== $cursor && $pages++ < 10) {
            $this->send('GET', $path.'&before='.urlencode($cursor));
            self::assertSame(200, $this->httpStatus());
            $backward = [...array_column($this->json()['items'], 'id'), ...$backward];
            $cursor = $this->json()['previous_cursor'];
        }
        self::assertSame($expected, $backward);
    }

    /**
     * **E-5 without an id:** the order is unchanged — the gate, then the parameters, then `tenant_settings.view` — and the
     * denial row names the missing code with a null subject pair (`DenialAuditWriter`: both or neither). A repeat the same day
     * names no new resource, so it adds no row (E-3a).
     */
    #[Test]
    public function aCallerWithoutTheSettingsCodeIsRefusedAndTheDenialNamesNoSubject(): void
    {
        $this->entry(AuditEvent::TENANT_SETTINGS_UPDATED, '2026-03-01 00:00:00+00', null, 'system', 'tenant_settings', $this->settingsOf(self::TENANT_A));
        $path = '/audit-log/records?subject_type=tenant_settings';

        $this->actAs(self::TENANT_A, ['tenant_settings.view']);
        $this->send('GET', $path);
        self::assertSame(403, $this->httpStatus());
        self::assertStringContainsString(self::VIEW_RECORD, (string) $this->client()->getResponse()->getContent());

        $this->actAs(self::TENANT_A, [self::VIEW_RECORD, 'purchase_order.view']);
        $this->send('GET', $path.'&limit=0');
        self::assertSame(422, $this->httpStatus(), 'The parameters are read before the subject\'s own code.');

        $recorder = self::getContainer()->get('test.sql_recorder.app');
        \assert($recorder instanceof SqlRecorder);
        $recorder->start();
        $this->send('GET', $path);
        $recorder->stop();
        self::assertSame(403, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertStringContainsString('tenant_settings.view', (string) $this->client()->getResponse()->getContent());
        self::assertSame([], $recorder->matching(self::READER_SHAPE), 'The History was read for a caller E-5 refused.');
        $this->send('GET', $path);
        self::assertSame(403, $this->httpStatus());

        $denials = array_values(array_filter($this->auditRowsOf(AuditEvent::AUTHZ_PERMISSION_DENIED), static fn (array $r): bool => 'tenant_settings.view' === $r['permission_code']));
        self::assertCount(1, $denials);
        self::assertSame([null, null, $this->actorId], [$denials[0]['subject_type'], $denials[0]['subject_id'], $denials[0]['actor_user_id']]);

        // Control: the same read by a holder runs the reader's statement and serves the row.
        $this->actAs(self::TENANT_A, [self::VIEW_RECORD, 'tenant_settings.view']);
        $recorder->start();
        $this->send('GET', $path);
        $recorder->stop();
        self::assertSame(200, $this->httpStatus());
        self::assertCount(1, $this->json()['items']);
        self::assertNotSame([], $recorder->matching(self::READER_SHAPE), 'Control: the reader\'s statement is not recognised by its shape.');
    }

    /** The reader's own refusal, behind the provider's: a null id builds a statement for `tenant_settings` and no other type. */
    #[Test]
    public function theReaderRefusesANullIdForEveryOtherType(): void
    {
        $built = [];
        foreach (RecordHistorySubjects::TYPES as $type) {
            try {
                [$sql, $parameters] = AuditRecordReader::listStatement(new AuditRecordCriteria($type, null));
            } catch (\LogicException) {
                continue;
            }
            $built[] = $type;
            self::assertStringContainsString('WHERE a.subject_type = ? AND a.event_type IN (', $sql);
            self::assertSame($type, $parameters[0]);
            self::assertSame(substr_count($sql, '?'), \count($parameters), 'The placeholders and the bound values disagree.');
        }
        self::assertSame(['tenant_settings'], $built);
    }

    /** `RecordHistorySubjects::ONE_PER_WORKSPACE` is a claim about the schema: each table has a `UNIQUE (tenant_id)`. */
    #[Test]
    public function everyTypeAskedForWithoutAnIdHasOneRowPerWorkspace(): void
    {
        $unique = array_column($this->fetchAsOwnerForTenant(self::TENANT_A, <<<'SQL'
            SELECT c.conrelid::regclass::text AS name FROM pg_constraint c
            JOIN pg_attribute a ON a.attrelid = c.conrelid AND c.conkey = ARRAY[a.attnum]
            WHERE c.contype = 'u' AND a.attname = 'tenant_id'
            SQL, []), 'name');

        self::assertNotContains('purchase_order', $unique, 'Control: the lookup finds a table that has many rows per workspace.');
        self::assertSame([], array_values(array_diff(RecordHistorySubjects::ONE_PER_WORKSPACE, $unique)));
    }

    /**
     * **A customer's History with its parts (G-53)**, over HTTP: a contact and an address are added, changed and removed, another
     * of each is kept, and a `viewer` who asks with `include_parts=true` gets every event, newest first, each naming its record.
     */
    #[Test]
    public function aCustomersHistoryWithItsPartsHoldsTheRemovedOnesToo(): void
    {
        $customer = $this->seedCustomer(self::TENANT_A, 'Family Customer');
        $this->actAs(self::TENANT_A, DefaultRoles::codesFor(DefaultRoles::OWNER));
        $expected = [];
        $this->send('PATCH', '/customers/'.$customer, ['name' => 'Family Customer Ltd']);
        self::assertSame(200, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        $expected[] = [AuditEvent::CUSTOMER_UPDATED, 'customer', $customer];
        foreach ([
            'contacts' => ['customer_contact', ['name' => 'Ada', 'email' => 'ada@example.test', 'phone' => null, 'is_primary' => false], ['name' => 'Ada King']],
            'addresses' => ['customer_address', ['kind' => 'shipping', 'line' => '1 High Street', 'city' => 'London', 'postal_code' => 'EC2R 8AH', 'country_code' => 'GB'], ['city' => 'Leeds']],
        ] as $path => [$type, $body, $change]) {
            $ids = [];
            foreach ([0, 1] as $_) {
                $this->send('POST', '/customers/'.$customer.'/'.$path, $body, [IdempotencyKeyGuard::HEADER => Uuid::v4()->toRfc4122()]);
                self::assertSame(201, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
                $ids[] = (string) $this->json()['id'];
                $expected[] = [$type.'.created', $type, end($ids)];
            }
            $this->send('PATCH', '/customers/'.$customer.'/'.$path.'/'.$ids[0], $change);
            self::assertSame(200, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
            $expected[] = [$type.'.updated', $type, $ids[0]];
            $this->send('DELETE', '/customers/'.$customer.'/'.$path.'/'.$ids[0]);
            self::assertSame(204, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
            $expected[] = [$type.'.deleted', $type, $ids[0]];
        }

        $this->actAs(self::TENANT_A, DefaultRoles::codesFor(DefaultRoles::VIEWER));
        $this->history($customer);

        self::assertSame(array_reverse($expected), array_map(
            static fn (array $i): array => [$i['event_type'], $i['subject_type'], $i['subject_id']], $this->json()['items']));
    }

    /** Without `include_parts`, and with it false, only the customer's own rows: the shipped answer. */
    #[Test]
    public function withoutTheParameterTheHistoryIsTheCustomersOwn(): void
    {
        $customer = $this->seedCustomer(self::TENANT_A);
        $contact = $this->seedCustomerContact(self::TENANT_A, $customer);
        $own = $this->entry(AuditEvent::CUSTOMER_UPDATED, '2026-03-01 00:00:00+00', null, 'system', 'customer', $customer);
        $parts = $this->entry(AuditEvent::CUSTOMER_CONTACT_UPDATED, '2026-03-02 00:00:00+00', null, 'system', 'customer_contact', $contact);
        $this->actAs(self::TENANT_A, [self::VIEW_RECORD, 'customer.view']);

        foreach (['', '&include_parts=false', '&include_parts=0'] as $sent) {
            self::assertSame([$own], $this->history($customer, $sent), 'Sent: "'.$sent.'"');
        }
        foreach (['&include_parts=true', '&include_parts=1'] as $sent) {
            self::assertSame([$parts, $own], $this->history($customer, $sent), 'Control, sent: "'.$sent.'"');
        }
    }

    /**
     * Another customer's parts, live and removed, never appear; `.deleted` rows whose metadata names no customer, or something
     * that isn't an id, neither appear nor fail the page; and an id sent in upper case still finds the removed part.
     */
    #[Test]
    public function anotherCustomersPartsNeverAppear(): void
    {
        $customer = $this->seedCustomer(self::TENANT_A, 'Mine');
        $other = $this->seedCustomer(self::TENANT_A, 'Theirs');
        $removed = Uuid::v4()->toRfc4122();
        $gone = $this->entry(AuditEvent::CUSTOMER_CONTACT_DELETED, '2026-03-05 00:00:00+00', null, 'system', 'customer_contact', $removed, $this->of($customer));
        $live = $this->entry(AuditEvent::CUSTOMER_ADDRESS_UPDATED, '2026-03-04 00:00:00+00', null, 'system', 'customer_address', $this->seedCustomerAddress(self::TENANT_A, $customer));

        $this->entry(AuditEvent::CUSTOMER_UPDATED, '2026-03-06 00:00:00+00', null, 'system', 'customer', $other);
        $this->entry(AuditEvent::CUSTOMER_ADDRESS_UPDATED, '2026-03-06 00:00:00+00', null, 'system', 'customer_address', $this->seedCustomerAddress(self::TENANT_A, $other));
        $this->entry(AuditEvent::CUSTOMER_CONTACT_UPDATED, '2026-03-06 00:00:00+00', null, 'system', 'customer_contact', $this->seedCustomerContact(self::TENANT_A, $other));
        foreach ([$this->of($other), '{}', '{"customer_id":"x"}'] as $metadata) {
            $this->entry(AuditEvent::CUSTOMER_CONTACT_DELETED, '2026-03-07 00:00:00+00', null, 'system', 'customer_contact', Uuid::v4()->toRfc4122(), $metadata);
            $this->entry(AuditEvent::CUSTOMER_ADDRESS_DELETED, '2026-03-07 00:00:00+00', null, 'system', 'customer_address', Uuid::v4()->toRfc4122(), $metadata);
        }
        $this->actAs(self::TENANT_A, [self::VIEW_RECORD, 'customer.view']);

        self::assertSame([$gone, $live], $this->history($customer));
        self::assertSame([$gone, $live], $this->history(strtoupper($customer)), 'The id in upper case names the same customer.');
    }

    /** Another workspace's customer is an empty page, and its audit rows cannot put a part on this workspace's customer. */
    #[Test]
    public function partsStopAtTheWorkspace(): void
    {
        $mine = $this->seedCustomer(self::TENANT_A, 'Mine');
        $theirs = $this->seedCustomer(self::TENANT_B, 'Theirs');
        $live = $this->entry(AuditEvent::CUSTOMER_CONTACT_UPDATED, '2026-03-01 00:00:00+00', null, 'system', 'customer_contact',
            $this->seedCustomerContact(self::TENANT_B, $theirs), tenant: self::TENANT_B);
        $gone = $this->entry(AuditEvent::CUSTOMER_ADDRESS_DELETED, '2026-03-02 00:00:00+00', null, 'system', 'customer_address',
            Uuid::v4()->toRfc4122(), $this->of($theirs), tenant: self::TENANT_B);
        $this->entry(AuditEvent::CUSTOMER_CONTACT_DELETED, '2026-03-03 00:00:00+00', null, 'system', 'customer_contact',
            Uuid::v4()->toRfc4122(), $this->of($mine), tenant: self::TENANT_B);

        $this->actAs(self::TENANT_A, [self::VIEW_RECORD, 'customer.view']);
        self::assertSame([], $this->history($theirs), 'Another workspace\'s History was served.');
        self::assertSame([], $this->history($mine), 'Another workspace\'s row put a part on this customer.');

        $this->actAs(self::TENANT_B, [self::VIEW_RECORD, 'customer.view']);
        self::assertSame([$gone, $live], $this->history($theirs), 'Control: the rows are not readable even in their own workspace.');
    }

    /** Seven rows over four subjects, five of them at one instant, walked both ways at two page sizes: each row once, one order. */
    #[Test]
    public function aTieGroupAcrossPartsIsWalkedInBothDirections(): void
    {
        $customer = $this->seedCustomer(self::TENANT_A);
        $contact = $this->seedCustomerContact(self::TENANT_A, $customer);
        $address = $this->seedCustomerAddress(self::TENANT_A, $customer);
        $removed = Uuid::v4()->toRfc4122();
        $tie = '2026-04-01 12:00:00+00';
        $tied = [
            $this->entry(AuditEvent::CUSTOMER_UPDATED, $tie, null, 'system', 'customer', $customer),
            $this->entry(AuditEvent::CUSTOMER_CONTACT_UPDATED, $tie, null, 'system', 'customer_contact', $contact),
            $this->entry(AuditEvent::CUSTOMER_CONTACT_UPDATED, $tie, null, 'system', 'customer_contact', $contact),
            $this->entry(AuditEvent::CUSTOMER_ADDRESS_UPDATED, $tie, null, 'system', 'customer_address', $address),
            $this->entry(AuditEvent::CUSTOMER_CONTACT_UPDATED, $tie, null, 'system', 'customer_contact', $removed),
        ];
        rsort($tied, \SORT_STRING);
        $newest = $this->entry(AuditEvent::CUSTOMER_CONTACT_DELETED, '2026-04-02 12:00:00+00', null, 'system', 'customer_contact', $removed, $this->of($customer));
        $oldest = $this->entry(AuditEvent::CUSTOMER_ADDRESS_CREATED, '2026-03-31 12:00:00+00', null, 'system', 'customer_address', $address);
        $expected = [$newest, ...$tied, $oldest];
        $this->actAs(self::TENANT_A, [self::VIEW_RECORD, 'customer.view']);

        foreach ([1, 2] as $limit) {
            self::assertSame([$expected, $expected], $this->walk($customer, $limit), 'limit='.$limit);
        }
    }

    /** One contact with far more rows than a page, other subjects' rows between them: the cursor must bound EACH subject's rows. */
    #[Test]
    public function aPartWithManyRowsIsPagedToItsEndAndBack(): void
    {
        $customer = $this->seedCustomer(self::TENANT_A);
        $contact = $this->seedCustomerContact(self::TENANT_A, $customer);
        $rows = [];
        for ($i = 1; $i <= 9; ++$i) {
            $rows[] = $this->entry(AuditEvent::CUSTOMER_CONTACT_UPDATED, \sprintf('2026-04-%02d 12:00:00+00', $i), null, 'system', 'customer_contact', $contact);
            if (0 === $i % 3) {
                $rows[] = $this->entry(AuditEvent::CUSTOMER_UPDATED, \sprintf('2026-04-%02d 18:00:00+00', $i), null, 'system', 'customer', $customer);
            }
        }
        $expected = array_reverse($rows);
        $this->actAs(self::TENANT_A, [self::VIEW_RECORD, 'customer.view']);

        self::assertSame([$expected, $expected], $this->walk($customer, 2));
    }

    /** A contact that is in its table and also has a `.deleted` row (only SQL can do that) is one subject, listed once. */
    #[Test]
    public function aPartFoundBothWaysIsListedOnce(): void
    {
        $customer = $this->seedCustomer(self::TENANT_A);
        $contact = $this->seedCustomerContact(self::TENANT_A, $customer);
        $updated = $this->entry(AuditEvent::CUSTOMER_CONTACT_UPDATED, '2026-03-01 00:00:00+00', null, 'system', 'customer_contact', $contact);
        $deleted = $this->entry(AuditEvent::CUSTOMER_CONTACT_DELETED, '2026-03-02 00:00:00+00', null, 'system', 'customer_contact', $contact, $this->of($customer));
        $this->actAs(self::TENANT_A, [self::VIEW_RECORD, 'customer.view']);

        self::assertSame([$deleted, $updated], $this->history($customer));
    }

    /** `include_parts=true` for a type without parts is 422 `no_parts`; a value that is not a boolean is 422 `not_a_boolean`. */
    #[Test]
    public function partsAreRefusedForATypeThatHasNone(): void
    {
        $this->actAs(self::TENANT_A, DefaultRoles::codesFor(DefaultRoles::OWNER));
        $id = Uuid::v4()->toRfc4122();

        foreach (['purchase_order&subject_id='.$id, 'warehouse&subject_id='.$id, 'tenant_settings'] as $scope) {
            $this->send('GET', '/audit-log/records?subject_type='.$scope.'&include_parts=true');
            self::assertSame(422, $this->httpStatus(), $scope.': '.$this->client()->getResponse()->getContent());
            self::assertSame([['pointer' => '?include_parts', 'code' => 'no_parts']], $this->errorCodes(), $scope);
        }
        foreach (['include_parts=maybe', 'include_parts=', 'include_parts[]=true', 'include_parts=TRUE'] as $sent) {
            $this->send('GET', '/audit-log/records?subject_type=customer&subject_id='.$id.'&'.$sent);
            self::assertSame(422, $this->httpStatus(), $sent.': '.$this->client()->getResponse()->getContent());
            self::assertSame([['pointer' => '?include_parts', 'code' => 'not_a_boolean']], $this->errorCodes(), $sent);
        }

        $this->send('GET', '/audit-log/records?subject_type=purchase_order&subject_id='.$id.'&include_parts=false');
        self::assertSame(200, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
    }

    /** E-5 with parts: without `customer.view`, 403 naming it, one denial row on the customer, and no History statement runs. */
    #[Test]
    public function aCallerWithoutTheCustomersCodeIsRefusedBeforeThePartsAreRead(): void
    {
        $customer = $this->seedCustomer(self::TENANT_A);
        $row = $this->entry(AuditEvent::CUSTOMER_CONTACT_UPDATED, '2026-03-01 00:00:00+00', null, 'system', 'customer_contact', $this->seedCustomerContact(self::TENANT_A, $customer));
        $path = '/audit-log/records?subject_type=customer&subject_id='.$customer.'&include_parts=true';
        $this->actAs(self::TENANT_A, [self::VIEW_RECORD, 'purchase_order.view']);
        $recorder = self::getContainer()->get('test.sql_recorder.app');
        \assert($recorder instanceof SqlRecorder);

        $recorder->start();
        foreach ([1, 2] as $_) {
            $this->send('GET', $path);
            self::assertSame(403, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
            self::assertStringContainsString('customer.view', (string) $this->client()->getResponse()->getContent());
        }
        $recorder->stop();
        self::assertSame([], $recorder->matching(self::PARTS_SHAPE), 'The parts were read for a caller E-5 refused.');
        self::assertSame([], $recorder->matching(self::READER_SHAPE));

        $denials = $this->auditRowsOf(AuditEvent::AUTHZ_PERMISSION_DENIED);
        self::assertCount(1, $denials);
        self::assertSame(['customer.view', 'customer', $customer, $this->actorId],
            [$denials[0]['permission_code'], $denials[0]['subject_type'], $denials[0]['subject_id'], $denials[0]['actor_user_id']]);

        $this->actAs(self::TENANT_A, [self::VIEW_RECORD, 'customer.view']);
        $recorder->start();
        self::assertSame([$row], $this->history($customer));
        $recorder->stop();
        self::assertNotSame([], $recorder->matching(self::PARTS_SHAPE), 'Control: the parts statement is not recognised by its shape.');
    }

    /** The allowlist holds for a part's rows as it does for the record's: a denial naming a contact never appears. */
    #[Test]
    public function aDenialAboutAPartNeverAppears(): void
    {
        $customer = $this->seedCustomer(self::TENANT_A);
        $contact = $this->seedCustomerContact(self::TENANT_A, $customer);
        $updated = $this->entry(AuditEvent::CUSTOMER_CONTACT_UPDATED, '2026-03-01 00:00:00+00', null, 'system', 'customer_contact', $contact);
        $this->entry(AuditEvent::AUTHZ_PERMISSION_DENIED, '2026-03-02 00:00:00+00', null, 'system', 'customer_contact', $contact);
        $this->actAs(self::TENANT_A, [self::VIEW_RECORD, 'customer.view']);

        self::assertSame([$updated], $this->history($customer));
    }

    /** An archived customer's contacts and addresses still show: History is code-level (H-3 (ii)). */
    #[Test]
    public function anArchivedCustomersPartsStillShow(): void
    {
        $customer = $this->seedCustomer(self::TENANT_A);
        $contact = $this->entry(AuditEvent::CUSTOMER_CONTACT_UPDATED, '2026-03-01 00:00:00+00', null, 'system', 'customer_contact', $this->seedCustomerContact(self::TENANT_A, $customer));
        $address = $this->entry(AuditEvent::CUSTOMER_ADDRESS_DELETED, '2026-03-02 00:00:00+00', null, 'system', 'customer_address', Uuid::v4()->toRfc4122(), $this->of($customer));
        $this->insertAsOwnerForTenant(self::TENANT_A, 'UPDATE customer SET deleted_at = now() WHERE id = ?::uuid', [$customer]);
        $this->actAs(self::TENANT_A, [self::VIEW_RECORD, 'customer.view']);

        self::assertSame([$address, $contact], $this->history($customer));
    }

    /** `metadata.customer_id` selects a removed part's rows and is never served: the row has the same seven members. */
    #[Test]
    public function aPartsRowIsServedWithoutItsMetadata(): void
    {
        $customer = $this->seedCustomer(self::TENANT_A);
        $row = $this->entry(AuditEvent::CUSTOMER_CONTACT_DELETED, '2026-03-01 00:00:00+00', null, 'system', 'customer_contact', Uuid::v4()->toRfc4122(), $this->of($customer));
        $this->actAs(self::TENANT_A, [self::VIEW_RECORD, 'customer.view']);

        self::assertSame([$row], $this->history($customer));
        self::assertSame(self::PINNED_RECORD_FIELDS, array_keys($this->json()['items'][0]));
        self::assertStringNotContainsString($customer, (string) $this->client()->getResponse()->getContent(), 'metadata leaked onto the History.');
    }

    /**
     * A `.deleted` row that names another kind of record (only SQL can plant one) does not bring that record's History in. Two
     * things in the statement each stop it: the part's type is the map's literal, and the row must have that type.
     */
    #[Test]
    public function aPlantedRemovalCannotBringInAnotherKindOfRecord(): void
    {
        $customer = $this->seedCustomer(self::TENANT_A);
        $own = $this->entry(AuditEvent::CUSTOMER_UPDATED, '2026-03-01 00:00:00+00', null, 'system', 'customer', $customer);
        $invoice = Uuid::v4()->toRfc4122();
        $this->entry(AuditEvent::CUSTOMER_CONTACT_DELETED, '2026-03-02 00:00:00+00', null, 'system', 'invoice', $invoice, $this->of($customer));
        $this->entry(AuditEvent::INVOICE_ISSUED, '2026-03-03 00:00:00+00', null, 'system', 'invoice', $invoice);
        $this->actAs(self::TENANT_A, [self::VIEW_RECORD, 'customer.view']);

        self::assertSame([$own], $this->history($customer));
    }

    /** The row check behind the statement: a row about anything but the record asked for, or its parts when asked, is refused. */
    #[Test]
    public function aRowAboutAnotherRecordIsNeverMapped(): void
    {
        $view = new \ReflectionMethod(AuditRecordReader::class, 'view');
        $id = Uuid::v4()->toRfc4122();
        $row = static fn (string $event, string $type, string $subject): array => ['id' => Uuid::v4()->toRfc4122(), 'occurred_at' => '2026-03-01 00:00:00+00',
            'event_type' => $event, 'actor_user_id' => null, 'actor_display_name' => null, 'actor_label' => 'system', 'subject_type' => $type, 'subject_id' => $subject,
            'old_expected_at' => null, 'new_expected_at' => null, 'written_note' => null];
        $alone = new AuditRecordCriteria('customer', $id);
        $withParts = new AuditRecordCriteria('customer', $id, includeParts: true);
        $part = $row(AuditEvent::CUSTOMER_CONTACT_UPDATED, 'customer_contact', Uuid::v4()->toRfc4122());

        foreach ([
            'another type' => [$row(AuditEvent::INVOICE_ISSUED, 'invoice', $id), $withParts],
            'the same type, another id' => [$row(AuditEvent::CUSTOMER_UPDATED, 'customer', Uuid::v4()->toRfc4122()), $withParts],
            'a part nobody asked for' => [$part, $alone],
        ] as $case => [$fetched, $criteria]) {
            try {
                $view->invoke(null, $fetched, $criteria);
                self::fail($case.' was mapped onto the History.');
            } catch (\LogicException $e) {
                self::assertStringContainsString('is about another record than the History asked for', $e->getMessage(), $case);
            }
        }
        foreach ([
            [$row(AuditEvent::CUSTOMER_UPDATED, 'customer', $id), $alone],
            [$part, $withParts],
            [$row(AuditEvent::TENANT_SETTINGS_UPDATED, 'tenant_settings', $id), new AuditRecordCriteria('tenant_settings', null)],
        ] as [$fetched, $criteria]) {
            self::assertSame($fetched['id'], $view->invoke(null, $fetched, $criteria)->id);
        }
        // Either day on a row of another event means the statement read values it may not: refused, not served.
        foreach (['old_expected_at', 'new_expected_at'] as $day) {
            try {
                $view->invoke(null, [$day => '"2026-06-01T12:00:00Z"'] + $row(AuditEvent::CUSTOMER_UPDATED, 'customer', $id), $alone);
                self::fail($day.' of another event was mapped onto the History.');
            } catch (\LogicException $e) {
                self::assertStringContainsString('with values that only purchase_order.expected_date_changed may serve', $e->getMessage());
            }
        }
        try {
            $view->invoke(null, ['written_note' => '"A text"'] + $row(AuditEvent::CUSTOMER_UPDATED, 'customer', $id), $alone);
            self::fail('The written text of another event was mapped onto the History.');
        } catch (\LogicException $e) {
            self::assertStringContainsString('with a written text that only purchase_order.cancelled, sales_order.cancelled, stock_movement.adjusted may serve', $e->getMessage());
        }
    }

    /** `RecordHistorySubjects::PARTS` is a claim about the schema: each part's table has a foreign key to its record on that column. */
    #[Test]
    public function everyPartsColumnIsItsForeignKeyToTheRecord(): void
    {
        $keys = $this->fetchAsOwnerForTenant(self::TENANT_A, <<<'SQL'
            SELECT c.conrelid::regclass::text AS part, c.confrelid::regclass::text AS record, a.attname AS col
            FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
            WHERE c.contype = 'f' AND a.attname <> 'tenant_id'
            SQL, []);
        $columns = static fn (string $part, string $record): array => array_column(array_filter($keys, static fn (array $k): bool => $part === $k['part'] && $record === $k['record']), 'col');

        self::assertSame([], $columns('customer_contact', 'supplier'), 'Control: the lookup finds a key that does not exist.');
        $checked = 0;
        foreach (RecordHistorySubjects::PARTS as $record => $parts) {
            foreach ($parts as $part => [$column]) {
                self::assertContains($column, $columns($part, $record), \sprintf('%s has no foreign key to %s on %s.', $part, $record, $column));
                ++$checked;
            }
        }
        self::assertGreaterThan(0, $checked);
    }

    /**
     * **A supplier's History with its catalogue entries (G-55)**, over HTTP: the supplier is changed, two items are added to its
     * catalogue, and one is changed and removed. A `buyer` who asks with `include_parts=true` gets every event, newest first,
     * each naming its own record.
     */
    #[Test]
    public function aSuppliersHistoryWithItsPartsHoldsTheRemovedEntriesToo(): void
    {
        $supplier = $this->seedSupplier(self::TENANT_A, 'Catalogue Supplier');
        $this->actAs(self::TENANT_A, DefaultRoles::codesFor(DefaultRoles::OWNER));
        $this->send('PATCH', '/suppliers/'.$supplier, ['name' => 'Catalogue Supplier Ltd']);
        self::assertSame(200, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        $entries = [];
        foreach (['SKU-HIST-1', 'SKU-HIST-2'] as $sku) {
            $this->send('POST', '/suppliers/'.$supplier.'/products', ['inventory_item_id' => $this->seedItem(self::TENANT_A, $sku), 'supplier_sku' => 'SP-'.$sku,
                'unit_cost' => '2', 'lead_time_days' => 3], [IdempotencyKeyGuard::HEADER => Uuid::v4()->toRfc4122()]);
            self::assertSame(201, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
            $entries[] = (string) $this->json()['id'];
        }
        $this->send('PATCH', '/suppliers/'.$supplier.'/products/'.$entries[0], ['unit_cost' => '3']);
        self::assertSame(200, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        $this->send('DELETE', '/suppliers/'.$supplier.'/products/'.$entries[0]);
        self::assertSame(204, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());

        $this->actAs(self::TENANT_A, DefaultRoles::codesFor(DefaultRoles::BUYER));
        $this->history($supplier, type: 'supplier');

        self::assertSame([
            [AuditEvent::SUPPLIER_PRODUCT_DELETED, 'supplier_product', $entries[0]],
            [AuditEvent::SUPPLIER_PRODUCT_UPDATED, 'supplier_product', $entries[0]],
            [AuditEvent::SUPPLIER_PRODUCT_CREATED, 'supplier_product', $entries[1]],
            [AuditEvent::SUPPLIER_PRODUCT_CREATED, 'supplier_product', $entries[0]],
            [AuditEvent::SUPPLIER_UPDATED, 'supplier', $supplier],
        ], array_map(static fn (array $i): array => [$i['event_type'], $i['subject_type'], $i['subject_id']], $this->json()['items']));
    }

    /**
     * E-5 with parts that have a code of their own: a `viewer` holds `supplier.view` and not `supplier_product.view`, so asking
     * for the entries is refused 403 naming that code, never answered with a shorter list. The answer is the same for a real and
     * an invented supplier, nothing is read, and the denial names the entry's code on the supplier asked for.
     */
    #[Test]
    public function aViewerIsRefusedASuppliersEntriesBeforeAnythingIsRead(): void
    {
        $supplier = $this->seedSupplier(self::TENANT_A, 'Withheld Supplier');
        $entry = $this->entry(AuditEvent::SUPPLIER_PRODUCT_UPDATED, '2026-03-02 00:00:00+00', null, 'system', 'supplier_product',
            $this->seedSupplierProduct(self::TENANT_A, $supplier, $this->seedItem(self::TENANT_A, 'SKU-WITHHELD')));
        $own = $this->entry(AuditEvent::SUPPLIER_UPDATED, '2026-03-01 00:00:00+00', null, 'system', 'supplier', $supplier);
        $invented = Uuid::v4()->toRfc4122();
        $this->actAs(self::TENANT_A, DefaultRoles::codesFor(DefaultRoles::VIEWER));
        $viewer = $this->actorId;
        $recorder = self::getContainer()->get('test.sql_recorder.app');
        \assert($recorder instanceof SqlRecorder);
        $denials = fn (): array => array_map(static fn (array $d): array => [$d['permission_code'], $d['subject_type'], $d['subject_id'], $d['actor_user_id']],
            $this->auditRowsOf(AuditEvent::AUTHZ_PERMISSION_DENIED));

        $recorder->start();
        $bodies = [];
        foreach ([$supplier, $supplier, $invented] as $i => $id) {
            $this->send('GET', '/audit-log/records?subject_type=supplier&subject_id='.$id.'&include_parts=true');
            self::assertSame(403, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
            self::assertSame('supplier_product.view', $this->json()['required_permission'] ?? null);
            $bodies[] = array_diff_key($this->json(), ['instance' => true, 'trace_id' => true]);
            if (1 === $i) {
                self::assertSame([['supplier_product.view', 'supplier', $supplier, $viewer]], $denials(), 'The same refusal twice must leave one denial row.');
            }
        }
        $recorder->stop();
        self::assertSame($bodies[0], $bodies[2], 'The refusal tells a real supplier from an invented one.');
        self::assertSame([], $recorder->matching(self::PARTS_SHAPE), 'The entries were read for a caller E-5 refused.');
        self::assertSame([], $recorder->matching(self::READER_SHAPE));
        self::assertSame([['supplier_product.view', 'supplier', $supplier, $viewer], ['supplier_product.view', 'supplier', $invented, $viewer]], $denials());

        self::assertSame([$own], $this->history($supplier, '', 'supplier'), 'Control: the viewer still reads the supplier\'s own History.');
        $this->actAs(self::TENANT_A, [self::VIEW_RECORD, 'supplier.view', 'supplier_product.view']);
        $recorder->start();
        self::assertSame([$entry, $own], $this->history($supplier, type: 'supplier'));
        $recorder->stop();
        self::assertNotSame([], $recorder->matching(self::PARTS_SHAPE), 'Control: the parts statement is not recognised by its shape.');
    }

    /** Which default role gets a supplier's History with its entries, and which code each of the others is told it lacks. Typed by hand. */
    #[Test]
    public function eachDefaultRoleGetsASuppliersEntriesOrIsToldTheCodeItLacks(): void
    {
        $supplier = $this->seedSupplier(self::TENANT_A, 'Everyone\'s Supplier');
        $entry = $this->entry(AuditEvent::SUPPLIER_PRODUCT_UPDATED, '2026-03-02 00:00:00+00', null, 'system', 'supplier_product',
            $this->seedSupplierProduct(self::TENANT_A, $supplier, $this->seedItem(self::TENANT_A, 'SKU-ROLES')));
        $lacks = [
            DefaultRoles::OWNER => null,
            DefaultRoles::ADMIN => null,
            DefaultRoles::BUYER => null,
            DefaultRoles::PURCHASING_MANAGER => null,
            DefaultRoles::VIEWER => 'supplier_product.view',
            DefaultRoles::WAREHOUSE_OPERATOR => 'supplier.view',
            DefaultRoles::SALES_REP => 'supplier.view',
            DefaultRoles::FINANCE => 'supplier.view',
        ];
        self::assertEqualsCanonicalizing(DefaultRoles::names(), array_keys($lacks), 'A default role is not in this list.');

        foreach ($lacks as $role => $code) {
            $this->actAs(self::TENANT_A, DefaultRoles::codesFor($role));
            $this->send('GET', '/audit-log/records?subject_type=supplier&subject_id='.$supplier.'&include_parts=true');
            self::assertSame(null === $code ? 200 : 403, $this->httpStatus(), $role.': '.$this->client()->getResponse()->getContent());
            if (null === $code) {
                self::assertSame([$entry], array_column($this->json()['items'], 'id'), $role);
            } else {
                self::assertSame($code, $this->json()['required_permission'] ?? null, $role);
            }
        }
    }

    /** The entry's code does not stand in for the supplier's: without `supplier.view`, 403 naming `supplier.view`. */
    #[Test]
    public function theEntrysCodeAloneDoesNotOpenASuppliersHistory(): void
    {
        $supplier = $this->seedSupplier(self::TENANT_A, 'Half Open Supplier');
        $this->actAs(self::TENANT_A, [self::VIEW_RECORD, 'supplier_product.view']);

        $this->send('GET', '/audit-log/records?subject_type=supplier&subject_id='.$supplier.'&include_parts=true');

        self::assertSame(403, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertSame('supplier.view', $this->json()['required_permission'] ?? null);
    }

    /**
     * Another supplier's entries, live and removed, never appear; a removed entry is found by its `.deleted` row alone; `.deleted`
     * rows whose metadata names no supplier, or something that isn't an id, neither appear nor fail the page; and an id sent in
     * upper case still finds the removed entry.
     */
    #[Test]
    public function anotherSuppliersEntriesNeverAppear(): void
    {
        $supplier = $this->seedSupplier(self::TENANT_A, 'Mine');
        $other = $this->seedSupplier(self::TENANT_A, 'Theirs');
        $item = $this->seedItem(self::TENANT_A, 'SKU-SHARED');
        $gone = $this->entry(AuditEvent::SUPPLIER_PRODUCT_DELETED, '2026-03-05 00:00:00+00', null, 'system', 'supplier_product', Uuid::v4()->toRfc4122(), $this->soldBy($supplier, $item));
        $live = $this->entry(AuditEvent::SUPPLIER_PRODUCT_UPDATED, '2026-03-04 00:00:00+00', null, 'system', 'supplier_product', $this->seedSupplierProduct(self::TENANT_A, $supplier, $item));

        $this->entry(AuditEvent::SUPPLIER_UPDATED, '2026-03-06 00:00:00+00', null, 'system', 'supplier', $other);
        $this->entry(AuditEvent::SUPPLIER_PRODUCT_UPDATED, '2026-03-06 00:00:00+00', null, 'system', 'supplier_product', $this->seedSupplierProduct(self::TENANT_A, $other, $item));
        foreach ([$this->soldBy($other, $item), '{}', '{"supplier_id":"x"}'] as $metadata) {
            $this->entry(AuditEvent::SUPPLIER_PRODUCT_DELETED, '2026-03-07 00:00:00+00', null, 'system', 'supplier_product', Uuid::v4()->toRfc4122(), $metadata);
        }
        $this->actAs(self::TENANT_A, [self::VIEW_RECORD, 'supplier.view', 'supplier_product.view']);

        self::assertSame([$gone, $live], $this->history($supplier, type: 'supplier'));
        self::assertSame([$gone, $live], $this->history(strtoupper($supplier), type: 'supplier'), 'The id in upper case names the same supplier.');
    }

    /** Another workspace's supplier is an empty page, and its audit rows cannot put an entry on this workspace's supplier. */
    #[Test]
    public function aSuppliersEntriesStopAtTheWorkspace(): void
    {
        $mine = $this->seedSupplier(self::TENANT_A, 'Mine');
        $theirs = $this->seedSupplier(self::TENANT_B, 'Theirs');
        $item = $this->seedItem(self::TENANT_B, 'SKU-ELSEWHERE');
        $live = $this->entry(AuditEvent::SUPPLIER_PRODUCT_UPDATED, '2026-03-01 00:00:00+00', null, 'system', 'supplier_product',
            $this->seedSupplierProduct(self::TENANT_B, $theirs, $item), tenant: self::TENANT_B);
        $gone = $this->entry(AuditEvent::SUPPLIER_PRODUCT_DELETED, '2026-03-02 00:00:00+00', null, 'system', 'supplier_product',
            Uuid::v4()->toRfc4122(), $this->soldBy($theirs, $item), tenant: self::TENANT_B);
        $this->entry(AuditEvent::SUPPLIER_PRODUCT_DELETED, '2026-03-03 00:00:00+00', null, 'system', 'supplier_product',
            Uuid::v4()->toRfc4122(), $this->soldBy($mine, $item), tenant: self::TENANT_B);
        $codes = [self::VIEW_RECORD, 'supplier.view', 'supplier_product.view'];

        $this->actAs(self::TENANT_A, $codes);
        self::assertSame([], $this->history($theirs, type: 'supplier'), 'Another workspace\'s History was served.');
        self::assertSame([], $this->history($mine, type: 'supplier'), 'Another workspace\'s row put an entry on this supplier.');

        $this->actAs(self::TENANT_B, $codes);
        self::assertSame([$gone, $live], $this->history($theirs, type: 'supplier'), 'Control: the rows are not readable even in their own workspace.');
    }

    /** An archived supplier's entries, live and removed, still show: History is code-level (H-3 (ii)). */
    #[Test]
    public function anArchivedSuppliersEntriesStillShow(): void
    {
        $supplier = $this->seedSupplier(self::TENANT_A, 'Archived Supplier');
        $item = $this->seedItem(self::TENANT_A, 'SKU-ARCHIVED-SUPPLIER');
        $live = $this->entry(AuditEvent::SUPPLIER_PRODUCT_UPDATED, '2026-03-01 00:00:00+00', null, 'system', 'supplier_product', $this->seedSupplierProduct(self::TENANT_A, $supplier, $item));
        $gone = $this->entry(AuditEvent::SUPPLIER_PRODUCT_DELETED, '2026-03-02 00:00:00+00', null, 'system', 'supplier_product', Uuid::v4()->toRfc4122(), $this->soldBy($supplier, $item));
        $this->insertAsOwnerForTenant(self::TENANT_A, 'UPDATE supplier SET deleted_at = now() WHERE id = ?::uuid', [$supplier]);
        $this->actAs(self::TENANT_A, [self::VIEW_RECORD, 'supplier.view', 'supplier_product.view']);

        self::assertSame([$gone, $live], $this->history($supplier, type: 'supplier'));
    }

    /** A removed entry's row has the same seven members: neither the supplier's id nor the item's, both in its metadata, is served. */
    #[Test]
    public function aRemovedEntrysRowDoesNotSayWhichItemItWas(): void
    {
        $supplier = $this->seedSupplier(self::TENANT_A, 'Discreet Supplier');
        $item = $this->seedItem(self::TENANT_A, 'SKU-DISCREET');
        $row = $this->entry(AuditEvent::SUPPLIER_PRODUCT_DELETED, '2026-03-01 00:00:00+00', null, 'system', 'supplier_product', Uuid::v4()->toRfc4122(), $this->soldBy($supplier, $item));
        $this->actAs(self::TENANT_A, [self::VIEW_RECORD, 'supplier.view', 'supplier_product.view']);

        self::assertSame([$row], $this->history($supplier, type: 'supplier'));
        self::assertSame(self::PINNED_RECORD_FIELDS, array_keys($this->json()['items'][0]));
        foreach (['supplier' => $supplier, 'item' => $item] as $of => $id) {
            self::assertStringNotContainsString($id, (string) $this->client()->getResponse()->getContent(), 'The '.$of.'\'s id leaked onto the History.');
        }
    }

    // -----------------------------------------------------------------------

    /**
     * One page of a record's History, a customer's unless `$type` says otherwise, with its parts unless `$sent` does.
     *
     * @return list<string> the rows' ids, in order
     */
    private function history(string $record, string $sent = '&include_parts=true', string $type = 'customer'): array
    {
        $this->send('GET', '/audit-log/records?subject_type='.$type.'&subject_id='.$record.$sent);
        self::assertSame(200, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());

        return array_column($this->json()['items'], 'id');
    }

    /**
     * A customer's History with its parts, walked to the last page and back to the first.
     *
     * @return array{list<string>, list<string>} the ids seen forwards, and backwards
     */
    private function walk(string $customer, int $limit): array
    {
        $sent = '&include_parts=true&limit='.$limit;
        $forward = $this->history($customer, $sent);
        for ($pages = 0; null !== ($cursor = $this->json()['next_cursor']) && $pages < 20; ++$pages) {
            $forward = [...$forward, ...$this->history($customer, $sent.'&after='.urlencode($cursor))];
        }
        $backward = array_column($this->json()['items'], 'id');
        for ($pages = 0; null !== ($cursor = $this->json()['previous_cursor']) && $pages < 20; ++$pages) {
            $backward = [...$this->history($customer, $sent.'&before='.urlencode($cursor)), ...$backward];
        }

        return [$forward, $backward];
    }

    /** The metadata a contact's or an address's `.deleted` event carries. */
    private function of(string $customer): string
    {
        return json_encode(['customer_id' => $customer], \JSON_THROW_ON_ERROR);
    }

    /** The metadata a catalogue entry's `.deleted` event carries. */
    private function soldBy(string $supplier, string $item): string
    {
        return json_encode(['supplier_id' => $supplier, 'inventory_item_id' => $item], \JSON_THROW_ON_ERROR);
    }

    private function settingsOf(string $tenant): string
    {
        return (string) $this->fetchAsOwnerForTenant($tenant, 'SELECT id::text AS id FROM tenant_settings WHERE tenant_id = ?::uuid', [$tenant])[0]['id'];
    }

    /** @return string the new user's id, in tenant A */
    private function user(string $displayName): string
    {
        $id = Uuid::v4()->toRfc4122();
        $this->insertAsOwnerForTenant(self::TENANT_A,
            "INSERT INTO app_user (id, tenant_id, email, password_hash, display_name) VALUES (?::uuid, ?::uuid, ?, 'not-a-hash', ?)",
            [$id, self::TENANT_A, 'history-'.$id.'@example.test', $displayName]);

        return $id;
    }

    private function entry(string $eventType, string $occurredAt, ?string $actor, string $label, string $subjectType, string $subjectId,
        string $metadata = '{}', ?string $ip = null, string $tenant = self::TENANT_A): string
    {
        $id = Uuid::v4()->toRfc4122();
        $this->insertAsOwnerForTenant($tenant, <<<'SQL'
            INSERT INTO audit_log (id, tenant_id, event_type, actor_user_id, actor_label, subject_type, subject_id, metadata, ip_address, occurred_at)
            VALUES (?::uuid, ?::uuid, ?, ?::uuid, ?, ?, ?::uuid, ?::jsonb, ?::inet, ?::timestamptz)
            SQL, [$id, $tenant, $eventType, $actor, $label, $subjectType, $subjectId, $metadata, $ip, $occurredAt]);

        return $id;
    }

    /** The id of the one `$eventType` row on `$subjectId`. */
    private function rowOf(string $eventType, string $subjectId): string
    {
        $rows = $this->fetchAsOwnerForTenant(self::TENANT_A, 'SELECT id::text AS id FROM audit_log WHERE event_type = ? AND subject_id = ?::uuid',
            [$eventType, $subjectId]);
        self::assertCount(1, $rows);

        return (string) $rows[0]['id'];
    }

    /** @return list<array{pointer: string, code: string}> */
    private function errorCodes(): array
    {
        return array_map(static fn (array $e): array => ['pointer' => $e['pointer'], 'code' => $e['code']], $this->json()['errors']);
    }
}
