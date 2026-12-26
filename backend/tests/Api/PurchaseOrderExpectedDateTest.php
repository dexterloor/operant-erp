<?php

declare(strict_types=1);

namespace App\Tests\Api;

use App\Modules\Purchasing\Infrastructure\Entity\PurchaseOrder;
use App\Modules\UserManagement\Domain\DefaultRoles;
use App\SharedKernel\ValueObject\AuditEvent;
use App\Tests\Support\SqlRecorder;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Test;
use Symfony\Component\Uid\Uuid;

/**
 * **`ChangePurchaseOrderExpectedDate`, `POST /purchase-orders/{id}/expected-date-change`** (`docs/session13/supplier-delay-design.md`):
 * the day the goods are expected can still be moved, or cleared, while an approved order waits for them.
 *
 * The changes that commit while this one waits for the order's lock are {@see PurchaseOrderRowLockTest}'s; the refused
 * statuses against the published table are {@see EditWindowGuardTest}'s.
 */
final class PurchaseOrderExpectedDateTest extends PurchaseOrderTestCase
{
    private const BEFORE = '2026-06-01T12:00:00.000+00:00';
    private const AFTER = '2026-06-09T12:00:00.000+00:00';

    /** Spelled here on its own, so a reworded constant is not compared with itself. */
    private const CHANGED = 'This purchase order has changed since you last checked it, so its expected delivery hasn\'t been changed. Check it again before you change it.';

    /** @return iterable<string, array{string, ?string, ?string}> */
    public static function changes(): iterable
    {
        foreach ([PurchaseOrder::STATUS_ORDERED, PurchaseOrder::STATUS_PARTIALLY_RECEIVED] as $status) {
            yield $status.', later' => [$status, self::BEFORE, self::AFTER];
            yield $status.', earlier' => [$status, self::AFTER, self::BEFORE];
            yield $status.', cleared' => [$status, self::BEFORE, null];
            yield $status.', set when there was none' => [$status, null, self::AFTER];
            yield $status.', a day already past' => [$status, self::BEFORE, '2020-01-01T12:00:00.000+00:00'];
        }
    }

    /** The answer, the row and the audit row each hold the new day, and nothing else about the order moves. */
    #[Test]
    #[DataProvider('changes')]
    public function theDayOfAnApprovedOrderIsChangedAndRecorded(string $status, ?string $from, ?string $to): void
    {
        $order = $this->approved($status, $from);
        $before = $this->readOrder($order);
        $lines = $this->linesOf($order);

        $this->change($order, $to, $before['version']);

        self::assertSame(200, $this->httpStatus(), $this->content());
        $after = $this->json();
        self::assertSame($after, $this->readOrder($order), 'The answer is not the order as it now is.');
        self::assertGreaterThan($before['version'], $after['version']);
        self::assertSame(['expected_at' => $to] + array_diff_key($before, ['version' => 1, 'updated_at' => 1]),
            ['expected_at' => $after['expected_at']] + array_diff_key($after, ['version' => 1, 'updated_at' => 1]));
        self::assertSame($status, $after['status']);
        self::assertSame($lines, $this->linesOf($order), 'Changing the day touched a line.');

        $rows = $this->auditRowsOf(AuditEvent::PURCHASE_ORDER_EXPECTED_DATE_CHANGED);
        self::assertCount(1, $rows);
        self::assertSame(['from' => $from, 'to' => $to], $this->metadata($rows[0]));
        self::assertSame([$this->actorId, 'purchase_order', $order, null, null],
            [$rows[0]['actor_user_id'], $rows[0]['subject_type'], $rows[0]['subject_id'], $rows[0]['ip_address'], $rows[0]['permission_code']]);
        self::assertNotSame('', $rows[0]['actor_label']);
    }

    /** Each change is one row, and the second one starts from the day the first one left. */
    #[Test]
    public function aSecondChangeIsRecordedFromTheFirst(): void
    {
        $order = $this->approved(PurchaseOrder::STATUS_ORDERED, self::BEFORE);
        $this->change($order, self::AFTER, $this->readOrder($order)['version']);
        self::assertSame(200, $this->httpStatus(), $this->content());
        $this->change($order, null, $this->json()['version']);
        self::assertSame(200, $this->httpStatus(), $this->content());

        self::assertSame([['from' => self::BEFORE, 'to' => self::AFTER], ['from' => self::AFTER, 'to' => null]],
            array_map($this->metadata(...), $this->auditRowsOf(AuditEvent::PURCHASE_ORDER_EXPECTED_DATE_CHANGED)));
    }

    /** A day sent, or held, in another time zone is stored, recorded and served as the same instant in UTC, on both sides. */
    #[Test]
    public function aDayInAnotherTimeZoneIsKeptInUtc(): void
    {
        $order = $this->approved(PurchaseOrder::STATUS_ORDERED, null);
        $this->change($order, '2026-06-01T20:00:00+08:00', $this->readOrder($order)['version']);
        self::assertSame(200, $this->httpStatus(), $this->content());
        self::assertSame(self::BEFORE, $this->json()['expected_at']);
        $this->change($order, '2026-06-09T20:00:00+08:00', $this->json()['version']);
        self::assertSame(200, $this->httpStatus(), $this->content());

        self::assertSame([['from' => null, 'to' => self::BEFORE], ['from' => self::BEFORE, 'to' => self::AFTER]],
            array_map($this->metadata(...), $this->auditRowsOf(AuditEvent::PURCHASE_ORDER_EXPECTED_DATE_CHANGED)));
        self::assertSame([
            ['old_expected_at' => self::BEFORE, 'new_expected_at' => self::AFTER],
            ['old_expected_at' => null, 'new_expected_at' => self::BEFORE],
        ], $this->historyChanges($order));
    }

    /** @return iterable<string, array{?string, string|null}> the day held after the first change, and how it is sent */
    public static function repeats(): iterable
    {
        yield 'a day' => ['2026-06-09T12:00:00+00:00'];
        // The entity's own column type drops the fraction, so a repeat compared through it would look like a new change.
        yield 'a day with a fraction of a second' => ['2026-06-09T12:00:00.123Z'];
        yield 'cleared' => [null];
    }

    /** A repeat after a lost answer carries the old version. It is answered with the order, and it is recorded once. */
    #[Test]
    #[DataProvider('repeats')]
    public function aRepeatWithTheOldVersionIsAnsweredAndRecordedOnce(?string $day): void
    {
        $order = $this->approved(PurchaseOrder::STATUS_ORDERED, self::BEFORE);
        $version = $this->readOrder($order)['version'];

        $this->change($order, $day, $version);
        self::assertSame(200, $this->httpStatus(), $this->content());
        $first = $this->json();

        $this->change($order, $day, $version);
        self::assertSame(200, $this->httpStatus(), $this->content());
        self::assertSame($first, $this->json(), 'A repeat changed something.');
        self::assertCount(1, $this->auditRowsOf(AuditEvent::PURCHASE_ORDER_EXPECTED_DATE_CHANGED));
    }

    /** A line received since the order was read is a change too. The refusal says so and gives nothing of the order away. */
    #[Test]
    public function anOldVersionIsRefusedAndNothingIsWritten(): void
    {
        $order = $this->approved(PurchaseOrder::STATUS_ORDERED, self::BEFORE);
        $read = $this->readOrder($order);
        $this->executeAsOwnerForTenant(self::TENANT_A,
            'UPDATE purchase_order_line SET quantity_received = 1 WHERE purchase_order_id = ?::uuid', [$order]);
        $now = $this->readOrder($order);
        self::assertGreaterThan($read['version'], $now['version'], 'The premise: the receipt moved the version.');

        $this->change($order, self::AFTER, $read['version']);

        self::assertSame(409, $this->httpStatus(), $this->content());
        $body = $this->json();
        self::assertSame(['urn:erp:problem:business-rule-violated', 'purchase_order.changed_since_read', self::CHANGED],
            [$body['type'], $body['rule'], $body['detail']]);
        foreach (['2026-06', '"version"', $now['order_number'], $now['supplier']['name']] as $given) {
            self::assertStringNotContainsString($given, $this->content(), 'The refusal carries a value of the order.');
        }
        self::assertSame($now, $this->readOrder($order));
        self::assertSame([], $this->auditRowsOf(AuditEvent::PURCHASE_ORDER_EXPECTED_DATE_CHANGED));
    }

    /** @return iterable<string, array{string, string}> */
    public static function closedStatuses(): iterable
    {
        yield 'draft' => [PurchaseOrder::STATUS_DRAFT, 'This purchase order hasn\'t been approved yet, so its expected delivery is changed on the draft.'];
        yield 'received' => [PurchaseOrder::STATUS_RECEIVED, 'This purchase order has been received in full, so its expected delivery can\'t be changed.'];
        yield 'cancelled' => [PurchaseOrder::STATUS_CANCELLED, 'This purchase order has been cancelled, so its expected delivery can\'t be changed.'];
    }

    /** Refused with its own sentence, and before both the version and the repeat: the day already held is refused as well. */
    #[Test]
    #[DataProvider('closedStatuses')]
    public function anOrderThatIsNotAwaitingDeliveryIsRefusedWithItsReason(string $status, string $sentence): void
    {
        $order = $this->approved($status, self::BEFORE);
        $read = $this->readOrder($order);

        foreach ([[self::AFTER, $read['version']], [self::BEFORE, $read['version']], [self::AFTER, $read['version'] + 7]] as [$day, $version]) {
            $this->change($order, $day, $version);

            self::assertSame(409, $this->httpStatus(), $this->content());
            self::assertSame(['purchase_order.is_awaiting_delivery', $sentence], [$this->json()['rule'], $this->json()['detail']]);
        }
        self::assertSame($read, $this->readOrder($order));
        self::assertSame([], $this->auditRowsOf(AuditEvent::PURCHASE_ORDER_EXPECTED_DATE_CHANGED));
    }

    #[Test]
    public function anArchivedOrderIsRefused(): void
    {
        $order = $this->approved(PurchaseOrder::STATUS_DRAFT, self::BEFORE);
        $this->executeAsOwnerForTenant(self::TENANT_A, 'UPDATE purchase_order SET deleted_at = now() WHERE id = ?::uuid', [$order]);
        $stored = fn (): array => $this->fetchAsOwnerForTenant(self::TENANT_A, 'SELECT expected_at, version FROM purchase_order WHERE id = ?::uuid', [$order]);
        $before = $stored();
        self::assertNotNull($before[0]['expected_at']);

        $this->change($order, self::AFTER, 1);

        self::assertSame(409, $this->httpStatus(), $this->content());
        self::assertSame(['purchase_order.is_archived', 'This purchase order is archived, so it can\'t be changed.'],
            [$this->json()['rule'], $this->json()['detail']]);
        self::assertSame($before, $stored());
        self::assertSame([], $this->auditRowsOf(AuditEvent::PURCHASE_ORDER_EXPECTED_DATE_CHANGED));
    }

    /** An id of nothing, a malformed one and another workspace's order are one answer. */
    #[Test]
    public function anOrderThatIsNotInTheWorkspaceIsNotFound(): void
    {
        $foreign = $this->seedDraft(self::TENANT_B)['order'];
        $this->executeAsOwnerForTenant(self::TENANT_B,
            "UPDATE purchase_order SET status = 'ordered', ordered_at = now() WHERE id = ?::uuid", [$foreign]);

        foreach ([$foreign, Uuid::v4()->toRfc4122(), 'not-an-id'] as $id) {
            $this->change($id, self::AFTER, 1);
            self::assertSame(404, $this->httpStatus(), $id.': '.$this->content());
        }
        self::assertSame([['d' => null]], $this->fetchAsOwnerForTenant(self::TENANT_B,
            'SELECT expected_at AS d FROM purchase_order WHERE id = ?::uuid', [$foreign]));
    }

    /** @return iterable<string, array{array<string, mixed>, list<array{string, string}>}> */
    public static function malformedBodies(): iterable
    {
        yield 'nothing sent' => [[], [['/expected_at', 'required'], ['/expected_version', 'required']]];
        // Not the same as null, which clears the day.
        yield 'no day' => [['expected_version' => 1], [['/expected_at', 'required']]];
        yield 'no version' => [['expected_at' => null], [['/expected_version', 'required']]];
        yield 'a day alone' => [['expected_at' => '2026-06-09', 'expected_version' => 1], [['/expected_at', 'not_a_timestamp']]];
        yield 'a day that does not exist' => [['expected_at' => '2026-02-30T12:00:00Z', 'expected_version' => 1], [['/expected_at', 'not_a_timestamp']]];
        foreach (['null' => null, 'a string' => '2', 'a fraction' => 2.5, 'zero' => 0, 'negative' => -1] as $name => $version) {
            yield 'version: '.$name => [['expected_at' => self::AFTER, 'expected_version' => $version], [['/expected_version', 'not_an_integer']]];
        }
        yield 'both wrong' => [['expected_at' => 'soon', 'expected_version' => '2'], [['/expected_at', 'not_a_timestamp'], ['/expected_version', 'not_an_integer']]];
    }

    /**
     * @param array<string, mixed>        $body
     * @param list<array{string, string}> $refused
     */
    #[Test]
    #[DataProvider('malformedBodies')]
    public function aMissingOrMalformedMemberIsRefusedAtItsField(array $body, array $refused): void
    {
        $order = $this->approved(PurchaseOrder::STATUS_ORDERED, self::BEFORE);
        $read = $this->readOrder($order);

        $this->send('POST', '/purchase-orders/'.$order.'/expected-date-change', $body);

        self::assertSame(422, $this->httpStatus(), $this->content());
        self::assertSame($refused, array_map(static fn (array $e): array => [$e['pointer'], $e['code']], $this->json()['errors']));
        self::assertSame($read, $this->readOrder($order));
    }

    /** Whoever may edit purchase orders may change the day; approving is not enough, and neither is seeing them. */
    #[Test]
    public function itNeedsThePermissionToEdit(): void
    {
        $order = $this->approved(PurchaseOrder::STATUS_ORDERED, self::BEFORE);
        $version = $this->readOrder($order)['version'];

        $this->actAs(self::TENANT_A, ['purchase_order.view', 'purchase_order.approve', 'purchase_order.cancel', 'purchase_order.delete']);
        $this->change($order, self::AFTER, $version);
        self::assertSame(403, $this->httpStatus(), $this->content());
        self::assertStringContainsString('purchase_order.edit', $this->content());

        $this->actAs(self::TENANT_A, ['purchase_order.edit']);
        $this->change($order, self::AFTER, $version);
        self::assertSame(200, $this->httpStatus(), $this->content());
    }

    /**
     * The control this operation rests on: the person who approved the order, and may not open the audit log, sees in the
     * order's History that a buyer moved the day, from which day and to which.
     */
    #[Test]
    public function thePurchasingManagerReadsBothDaysOfABuyersChange(): void
    {
        $order = $this->approved(PurchaseOrder::STATUS_ORDERED, self::BEFORE);
        $this->actAs(self::TENANT_A, DefaultRoles::codesFor(DefaultRoles::BUYER));
        $buyer = $this->actorId;
        $this->change($order, self::AFTER, $this->readOrder($order)['version']);
        self::assertSame(200, $this->httpStatus(), $this->content());

        $codes = DefaultRoles::codesFor(DefaultRoles::PURCHASING_MANAGER);
        self::assertNotContains('audit_log.view', $codes, 'The premise: this role cannot open the audit log.');
        $this->actAs(self::TENANT_A, $codes);
        $rows = $this->history($order);

        self::assertSame([AuditEvent::PURCHASE_ORDER_EXPECTED_DATE_CHANGED], array_column($rows, 'event_type'));
        self::assertSame($buyer, $rows[0]['actor']['id']);
        self::assertSame(['old_expected_at' => self::BEFORE, 'new_expected_at' => self::AFTER], $rows[0]['expected_date_change']);
    }

    /** `audit_log.view_record` alone doesn't open it: refused, recorded once, and the History is not read. */
    #[Test]
    public function theHistoryOfAChangeNeedsThePermissionToViewOrders(): void
    {
        $order = $this->approved(PurchaseOrder::STATUS_ORDERED, self::BEFORE);
        $this->change($order, self::AFTER, $this->readOrder($order)['version']);
        self::assertSame(200, $this->httpStatus(), $this->content());
        $recorder = self::getContainer()->get('test.sql_recorder.app');
        \assert($recorder instanceof SqlRecorder);

        $this->actAs(self::TENANT_A, ['audit_log.view_record', 'sales_order.view']);
        $recorder->start();
        $this->send('GET', '/audit-log/records?subject_type=purchase_order&subject_id='.$order);
        $recorder->stop();

        self::assertSame(403, $this->httpStatus(), $this->content());
        self::assertSame([], $recorder->matching('/new_expected_at/'), 'The History was read for a caller who may not see the order.');
        self::assertCount(1, $this->auditRowsOf(AuditEvent::AUTHZ_PERMISSION_DENIED));

        $this->actAs(self::TENANT_A, ['audit_log.view_record', 'purchase_order.view']);
        $recorder->start();
        self::assertCount(1, $this->history($order));
        $recorder->stop();
        self::assertNotSame([], $recorder->matching('/new_expected_at/'), 'Control: the History statement is not recognised.');
    }

    /** An order whose day was changed cannot be deleted, so its History never outlives it (`RESIDUAL_GAPS.md` G-52). */
    #[Test]
    public function anOrderWithAChangeCannotBeDeletedAndItsHistoryStays(): void
    {
        $order = $this->approved(PurchaseOrder::STATUS_ORDERED, self::BEFORE);
        $this->change($order, self::AFTER, $this->readOrder($order)['version']);
        self::assertSame(200, $this->httpStatus(), $this->content());

        $this->send('DELETE', '/purchase-orders/'.$order);
        self::assertSame(409, $this->httpStatus(), $this->content());

        self::assertSame([['old_expected_at' => self::BEFORE, 'new_expected_at' => self::AFTER]], $this->historyChanges($order));
    }

    // -----------------------------------------------------------------------

    private function approved(string $status, ?string $expectedAt): string
    {
        $supplier = $this->seedSupplier(self::TENANT_A, 'Delayed Supplies');
        $warehouse = $this->seedWarehouse(self::TENANT_A, 'Main');
        $order = $this->seedOrder(self::TENANT_A, self::freshNumber('PO'), $supplier, $warehouse,
            $this->seedPrincipal(self::TENANT_A, []), $status, expectedAt: $expectedAt);
        $this->seedLine(self::TENANT_A, $order, $this->seedItem(self::TENANT_A, 'SKU-DELAY'));

        return $order;
    }

    private function change(string $order, ?string $day, int $version): void
    {
        $this->send('POST', '/purchase-orders/'.$order.'/expected-date-change', ['expected_at' => $day, 'expected_version' => $version]);
    }

    /** @return array<string, mixed> */
    private function readOrder(string $order): array
    {
        $this->send('GET', '/purchase-orders/'.$order);
        self::assertSame(200, $this->httpStatus(), $this->content());

        return $this->json();
    }

    /** @return list<array<string, mixed>> */
    private function history(string $order): array
    {
        $this->send('GET', '/audit-log/records?subject_type=purchase_order&subject_id='.$order);
        self::assertSame(200, $this->httpStatus(), $this->content());

        return $this->json()['items'];
    }

    /** @return list<array<string, mixed>|null> */
    private function historyChanges(string $order): array
    {
        return array_column($this->history($order), 'expected_date_change');
    }

    /** @return list<array<string, mixed>> */
    private function linesOf(string $order): array
    {
        return $this->fetchAsOwnerForTenant(self::TENANT_A, 'SELECT * FROM purchase_order_line WHERE purchase_order_id = ?::uuid ORDER BY line_number', [$order]);
    }

    /**
     * The stored object, both keys in a fixed order.
     *
     * @param array{metadata: string} $row
     *
     * @return array<string, mixed>
     */
    private function metadata(array $row): array
    {
        $metadata = json_decode($row['metadata'], true, flags: \JSON_THROW_ON_ERROR);
        ksort($metadata);

        return $metadata;
    }

    private function content(): string
    {
        return (string) $this->client()->getResponse()->getContent();
    }
}
