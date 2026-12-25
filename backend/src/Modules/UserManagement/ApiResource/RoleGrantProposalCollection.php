<?php

declare(strict_types=1);

namespace App\Modules\UserManagement\ApiResource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\Metadata\QueryParameter;
use ApiPlatform\OpenApi\Model\Operation as OpenApiOperation;
use App\Modules\UserManagement\ApiResource\State\RoleGrantProposalCollectionProvider;
use App\Platform\Security\PermissionGate;
use Symfony\Component\Serializer\Attribute\SerializedName;

/**
 * **`ListRoleGrantProposals` — the open (and decided) role proposals, newest first** (roles slice 3, C1;
 * `docs/session13/roles-s3-design.md` §3.1, §4.6). Gated on **`role.assign`, deliberately not `role.view`** (§5.2.3): a
 * pending proposal is privilege history and `viewer` holds `role.view`. **Keyset-paginated, not `(bounded)`** (design F-7,
 * owner acknowledgement Q-4 (a)): proposals are class `none` and accumulate for the tenant's lifetime. It is also the
 * route the role screens use to find the proposal behind a refusal (`?user=&role=&status=pending`, Q-4 (d)).
 */
#[ApiResource(
    shortName: 'RoleGrantProposalCollection',
    operations: [
        new Get(
            uriTemplate: '/role-grant-proposals',
            name: 'ListRoleGrantProposals',
            openapi: new OpenApiOperation(operationId: 'ListRoleGrantProposals'),
            provider: RoleGrantProposalCollectionProvider::class,
            parameters: [
                'status' => new QueryParameter(
                    description: 'Only the proposals with one `status`. An expired proposal is still `pending`; that it has expired is shown as `is_expired`.',
                    schema: ['type' => 'string', 'enum' => RoleGrantProposalCollectionProvider::STATUSES],
                ),
                'expired' => new QueryParameter(
                    description: '`true`: only the proposals whose `is_expired` is true: still `pending`, but past `expires_at`. `false`: all the others, decided ones included. For pending proposals that have not expired, send `status=pending` with `expired=false`. An expired one can no longer be confirmed, but it can still be rejected or cancelled.',
                    schema: ['type' => 'string', 'enum' => ['true', 'false']],
                ),
                'user' => new QueryParameter(
                    description: 'Only the proposals whose `user` is one person. A person this workspace cannot see matches nothing: the answer is an empty page, never a 404.',
                    schema: ['type' => 'string', 'format' => 'uuid'],
                ),
                'role' => new QueryParameter(
                    description: 'Only the proposals of one role. A role this workspace cannot see matches nothing: the answer is an empty page, never a 404.',
                    schema: ['type' => 'string', 'format' => 'uuid'],
                ),
                'limit' => new QueryParameter(
                    description: 'How many rows to return: 50 if not sent, at most 200.',
                    schema: [
                        'type' => 'integer',
                        'minimum' => 1,
                        'maximum' => RoleGrantProposalCollectionProvider::MAXIMUM_LIMIT,
                        'default' => RoleGrantProposalCollectionProvider::DEFAULT_LIMIT,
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
            extraProperties: [PermissionGate::OPERATION_PERMISSION => 'role.assign'],
        ),
    ],
)]
final class RoleGrantProposalCollection
{
    /**
     * @param list<RoleGrantProposalResource> $items
     */
    public function __construct(
        #[ApiProperty(schema: ['type' => 'array', 'items' => ['$ref' => '#/components/schemas/RoleGrantProposal']])]
        public array $items,
        #[SerializedName('next_cursor')]
        public ?string $nextCursor,
        #[SerializedName('previous_cursor')]
        public ?string $previousCursor,
        /** ST-2's discriminator: probed only on an empty page, with no filter predicate (API-22). */
        #[SerializedName('tenant_has_rows')]
        public bool $tenantHasRows,
    ) {
    }
}
