import { PermissionDenied } from '@/components/states/PageStates';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { ROLE_PROPOSALS } from '@/copy/roles';
import { gateCode } from '@/lib/bff/surface';

/** `/admin/users/role-proposals`' ST-4b. The permission it names is the read's own gate, from the contract. */
export function RoleProposalsDenied() {
  const code = gateCode('ListRoleGrantProposals');
  return <PermissionDenied resourcePlural={ROLE_PROPOSALS.resourcePlural} permissionName={(code !== null ? PERMISSION_LABELS[code]?.label : undefined) ?? ''} />;
}
