<?php

declare(strict_types=1);

namespace App\Modules\Purchasing\Application;

use App\Modules\AuditLog\Infrastructure\PurchaseOrderAuditWriter;
use App\Modules\Purchasing\ApiResource\ChangePurchaseOrderExpectedDateInput;
use App\Modules\Purchasing\ApiResource\PurchaseOrderResource;
use App\Modules\Purchasing\Infrastructure\Entity\PurchaseOrder;
use App\Platform\Http\Problem\ApiProblem;
use App\Platform\Http\Rfc3339Timestamp;
use App\Platform\Security\RequestIdentity;
use App\Platform\Tenancy\CurrentTenant;
use App\Platform\Tenancy\TenantContext;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\Uid\Uuid;

/**
 * **`ChangePurchaseOrderExpectedDate` — the one value of an approved order that can still be changed: the day the goods are
 * now expected.** A draft's day is changed by `UpdatePurchaseOrder`.
 *
 * The order of the checks, and why:
 *
 *   1. The shape of both members (422), before any lock.
 *   2. An id that is not a uuid: 404, as for an id that names no row.
 *   3. The order's row lock, the first statement ({@see PurchaseOrderRowLock}). Approving, cancelling, editing and
 *      receiving all take it first, and this takes no other lock, so it adds no lock cycle.
 *   4. The row: missing is 404, archived is 409.
 *   5. The edit window (`API.md` §8.3a): approved or partly received. It is not a transition; no status is assigned.
 *   6. **The day is already the one asked for: 200, nothing written.** This runs before the version check because a repeat
 *      after a lost answer carries the old version, and would otherwise be told that the order changed when the change was
 *      its own. It is also why the operation needs no idempotency key.
 *   7. The version: 409 when the order or its lines have changed since it was read (BK-40).
 *   8. The day and its audit row, in this transaction.
 *
 * **The day is compared and written by statement, never through the entity.** Doctrine's `datetimetz_immutable` drops
 * fractions of a second on a write, so step 6 would not recognise a repeat that carries one.
 *
 * **Nothing here compares the day with a clock.** A past day is allowed, as on a draft and at approval.
 *
 * No second person is needed: this commits and withdraws no money (`ADR-008` §2). The audit row, which holds the day before
 * and after, is the control.
 */
final readonly class PurchaseOrderExpectedDateChange
{
    public const NOT_AWAITING_DELIVERY_RULE = 'purchase_order.is_awaiting_delivery';

    /** One sentence per status outside the window. Each is pinned as a literal by `RefusalSentencesTest`. */
    public const NOT_AWAITING_DELIVERY = [
        PurchaseOrder::STATUS_DRAFT => 'This purchase order hasn\'t been approved yet, so its expected delivery is changed on the draft.',
        PurchaseOrder::STATUS_RECEIVED => 'This purchase order has been received in full, so its expected delivery can\'t be changed.',
        PurchaseOrder::STATUS_CANCELLED => 'This purchase order has been cancelled, so its expected delivery can\'t be changed.',
    ];

    public const CHANGED_SINCE_READ = 'This purchase order has changed since you last checked it, so its expected delivery hasn\'t been changed. Check it again before you change it.';

    public function __construct(
        private TenantContext $tenants,
        private CurrentTenant $tenant,
        private RequestIdentity $identities,
        private PurchaseOrderAuditWriter $audit,
    ) {
    }

    public function change(string $id, ChangePurchaseOrderExpectedDateInput $input): PurchaseOrderResource
    {
        [$expectedAt, $expectedVersion] = self::requested($input);

        if (!Uuid::isValid($id)) {
            // §5.3 clause 2: the answer another tenant's id gets.
            throw ApiProblem::notFound();
        }

        $identity = $this->identities->authenticated();

        return $this->tenants->run(
            $this->tenant->tenantId(),
            function (EntityManagerInterface $em) use ($id, $identity, $expectedAt, $expectedVersion): PurchaseOrderResource {
                PurchaseOrderRowLock::holdInside($em, $id);
                $connection = $em->getConnection();

                // `IS NOT DISTINCT FROM`, so clearing a day that is already clear is a repeat too.
                $row = $connection->fetchAssociative(
                    'SELECT status, deleted_at, version, expected_at, expected_at IS NOT DISTINCT FROM ?::timestamptz AS already '
                    .'FROM purchase_order WHERE id = ?::uuid',
                    [$expectedAt, $id],
                );

                if (false === $row) {
                    throw ApiProblem::notFound();
                }

                if (null !== $row['deleted_at']) {
                    throw ApiProblem::businessRuleViolated(
                        'purchase_order.is_archived',
                        'This purchase order is archived, so it can\'t be changed.',
                    );
                }

                self::refuseUnlessAwaitingDelivery((string) $row['status']);

                if (true !== $row['already']) {
                    if ((int) $row['version'] !== $expectedVersion) {
                        throw ApiProblem::businessRuleViolated('purchase_order.changed_since_read', self::CHANGED_SINCE_READ);
                    }

                    $connection->executeStatement(
                        'UPDATE purchase_order SET expected_at = ?::timestamptz, updated_at = now() WHERE id = ?::uuid',
                        [$expectedAt, $id],
                    );

                    // Joins this transaction (`TenantContext::run()` is re-entrant), so the day and the row that says who
                    // changed it commit together or not at all.
                    $this->audit->recordExpectedDateChanged(
                        tenantId: $identity->tenantId,
                        actorUserId: $identity->userId,
                        actorLabel: $identity->actorLabel,
                        purchaseOrderId: $id,
                        // The day held before the write, read under the lock.
                        from: null === $row['expected_at'] ? null : self::inUtc(new \DateTimeImmutable((string) $row['expected_at'])),
                        to: $expectedAt,
                    );
                }

                $read = $connection->fetchAssociative(
                    'SELECT '.PurchaseOrderRow::COLUMNS.' '.PurchaseOrderRow::FROM.' WHERE po.id = ?::uuid',
                    [$id],
                );

                return false === $read
                    ? throw new \LogicException('The order just changed is not visible to its own transaction.')
                    : PurchaseOrderRow::toResource($read);
            },
        );
    }

    /**
     * Both members, checked together so that one answer names every fault.
     *
     * @return array{?string, int} the instant as it is bound and recorded, and the version that was read
     */
    private static function requested(ChangePurchaseOrderExpectedDateInput $input): array
    {
        $submitted = $input->submitted();
        $errors = [];

        $day = null;
        if (!\array_key_exists('expectedAt', $submitted)) {
            $errors[] = ['pointer' => '/expected_at', 'code' => 'required', 'message' => 'This field is required. Send null to clear the day.'];
        } elseif (null !== $submitted['expectedAt']) {
            $day = Rfc3339Timestamp::parse((string) $submitted['expectedAt']);
            if (null === $day) {
                $errors[] = ['pointer' => '/expected_at', 'code' => 'not_a_timestamp', 'message' => 'This field must be an RFC 3339 timestamp.'];
            }
        }

        $version = $submitted['expectedVersion'] ?? null;
        if (!\array_key_exists('expectedVersion', $submitted)) {
            $errors[] = ['pointer' => '/expected_version', 'code' => 'required', 'message' => 'This field is required.'];
        } elseif (!\is_int($version) || $version < 1) {
            $errors[] = ['pointer' => '/expected_version', 'code' => 'not_an_integer', 'message' => 'The version must be a whole number of at least 1.'];
        }

        if ([] !== $errors) {
            throw ApiProblem::validationFailed($errors);
        }

        return [null === $day ? null : self::inUtc($day), (int) $version];
    }

    /** In UTC, so the audit row, which is never edited, doesn't keep the time zone of the person who sent the day. */
    private static function inUtc(\DateTimeImmutable $instant): string
    {
        return PurchaseOrderWriter::boundInstant($instant->setTimezone(new \DateTimeZone('UTC')));
    }

    /** `API.md` §8.3a's second purchase order row. */
    private static function refuseUnlessAwaitingDelivery(string $status): void
    {
        if (!\in_array($status, [PurchaseOrder::STATUS_ORDERED, PurchaseOrder::STATUS_PARTIALLY_RECEIVED], true)) {
            throw ApiProblem::businessRuleViolated(self::NOT_AWAITING_DELIVERY_RULE, self::NOT_AWAITING_DELIVERY[$status]);
        }
    }
}
