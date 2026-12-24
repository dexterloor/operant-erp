<?php

declare(strict_types=1);

namespace App\Modules\AuditLog\ApiResource\State;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Modules\AuditLog\ApiResource\AuditRecordCollection;
use App\Modules\AuditLog\ApiResource\AuditRecordResource;
use App\Modules\AuditLog\Application\AuditRecordAccess;
use App\Modules\AuditLog\Application\AuditRecordCriteria;
use App\Modules\AuditLog\Application\AuditRecordReader;
use App\Modules\AuditLog\Application\RecordHistorySubjects;
use App\Platform\Http\Problem\ApiProblem;
use App\Platform\Security\RequestIdentity;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\Uid\Uuid;

/**
 * `ListAuditRecords`. **Order of refusals** (design §3.2): the gate has already refused a caller without
 * `audit_log.view_record` (E-1), and `UndeclaredQueryParameterRefusal` anything undeclared; the declared schema has refused
 * a `subject_type` outside `RecordHistorySubjects::TYPES` and a malformed `subject_id`. What is left, in order:
 *  1. **422** — `subject_type` / `subject_id` missing (`required`, each on its own pointer; `subject_id` may be left out, but
 *     not sent empty, for a type a workspace has one row of: `RecordHistorySubjects::ONE_PER_WORKSPACE`), `include_parts` (not a
 *     boolean, or true for a type without parts), `limit`, the cursors;
 *  2. **403** — the caller lacks the subject's own read code, or, with `include_parts`, a part's (E-5,
 *     {@see AuditRecordAccess}: one E-3 row on the query's pair (null without an id), the gate's body) — before any
 *     `audit_log` read, outside any transaction;
 *  3. **200** — the page.
 *
 * @implements ProviderInterface<AuditRecordCollection>
 */
final readonly class AuditRecordCollectionProvider implements ProviderInterface
{
    public function __construct(
        private AuditRecordReader $reader,
        private AuditRecordAccess $access,
        private RequestIdentity $identities,
    ) {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): AuditRecordCollection
    {
        $request = $context['request'] ?? null;
        $query = $request instanceof Request ? $request->query->all() : [];

        $criteria = self::criteria($query);

        $identity = $this->identities->current() ?? throw new \LogicException('ListAuditRecords reached its provider with no identity; the gate admits none.');
        $this->access->refuseUnlessTheSubjectIsReadable($identity, $request instanceof Request ? $request->getClientIp() : null, $criteria);

        $page = $this->reader->list($criteria);

        return new AuditRecordCollection(
            items: array_map(AuditRecordResource::fromView(...), $page->items),
            nextCursor: $page->nextCursor,
            previousCursor: $page->previousCursor,
            tenantHasRows: $page->tenantHasRows,
        );
    }

    /** @param array<string, mixed> $query */
    private static function criteria(array $query): AuditRecordCriteria
    {
        $errors = [];

        // Placeholder copy (`UX` owns it, TO CONFIRM).
        $type = self::sent($query, 'subject_type');
        if (null === $type) {
            $errors[] = AuditListParameters::error('subject_type', 'required', 'subject_type is required: say which kind of record\'s history you want.');
        }
        $id = self::sent($query, 'subject_id');
        $mayLeaveIdOut = null !== $type && RecordHistorySubjects::isOnePerWorkspace($type) && !\array_key_exists('subject_id', $query);
        if (null === $id && !$mayLeaveIdOut) {
            $errors[] = AuditListParameters::error('subject_id', 'required', \sprintf(
                'subject_id is required: send the id of the record whose history you want. It can be left out only when subject_type is %s.',
                implode(' or ', RecordHistorySubjects::ONE_PER_WORKSPACE),
            ));
        }

        $includeParts = false;
        if (isset($query['include_parts'])) {
            $includeParts = match ($query['include_parts']) {
                'true', '1' => true,
                'false', '0' => false,
                default => null,
            };
            if (null === $includeParts) {
                $errors[] = AuditListParameters::error('include_parts', 'not_a_boolean', 'include_parts must be true or false.');
            } elseif ($includeParts && null !== $type && [] === RecordHistorySubjects::partsOf($type)) {
                $errors[] = AuditListParameters::error('include_parts', 'no_parts', \sprintf(
                    'include_parts can be true only when subject_type is %s.',
                    implode(' or ', array_keys(RecordHistorySubjects::PARTS)),
                ));
            }
        }

        $limit = AuditListParameters::limit($query, $errors);
        [$after, $before] = AuditListParameters::cursors($query, $errors);

        if ([] !== $errors) {
            throw ApiProblem::validationFailed($errors);
        }

        // Both are already schema-valid (the enum, `format: uuid`): no second, unreachable branch here (CD-5).
        return new AuditRecordCriteria(
            subjectType: (string) $type,
            subjectId: null === $id ? null : Uuid::fromString($id)->toRfc4122(),
            limit: $limit,
            after: $after,
            before: $before,
            includeParts: true === $includeParts,
        );
    }

    /**
     * The parameter's value, or null when it was left out, sent empty, or isn't a string.
     *
     * @param array<string, mixed> $query
     */
    private static function sent(array $query, string $name): ?string
    {
        $value = $query[$name] ?? null;

        return \is_string($value) && '' !== $value ? $value : null;
    }
}
