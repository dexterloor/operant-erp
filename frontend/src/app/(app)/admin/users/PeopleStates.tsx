import { NotFound, PermissionDenied } from '@/components/states/PageStates';
import { NEW_PERSON, USERS_LIST } from '@/copy/people';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { gateCode } from '@/lib/bff/surface';

// The people pages' ST-4b and ST-5 (ux-copy-b3b.md C5-1 403 row, C5-2 404 row): REUSE the RULED page-state templates.
// The permission named is the list's own gate, read from the contract (`ListUsers` and `GetUser` share it), labelled
// from `copy/permissionLabels.ts` — never typed here.

export function PeopleDenied() {
  const code = gateCode('ListUsers');
  return <PermissionDenied resourcePlural={USERS_LIST.resourcePlural} permissionName={(code !== null ? PERMISSION_LABELS[code]?.label : undefined) ?? ''} />;
}

/**
 * `/admin/users/new` without the create's codes (add-person-design.md D-2): ST-4b naming *adding people* and the create
 * permission. The code is read by the server page and passed here (so this file never names the operation).
 */
export function PersonCreateDenied({ code }: { code: string | null }) {
  return <PermissionDenied resourcePlural={NEW_PERSON.deniedResource} permissionName={(code !== null ? PERMISSION_LABELS[code]?.label : undefined) ?? ''} />;
}

export function PersonNotFound() {
  return <NotFound listHref="/admin/users" />;
}
