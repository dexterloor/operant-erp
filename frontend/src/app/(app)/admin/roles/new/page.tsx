import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { NEW_ROLE } from '@/copy/roles';
import { serverRead } from '@/lib/bff/server/reads';
import { gateCode, viewerMay } from '@/lib/bff/surface';
import { loadPermissions } from '@/lib/permissions/load';
import { currentViewer, sessionEndedPath } from '../../../currentViewer';
import { RoleCreateDenied, RolesDenied } from '../RoleStates';
import { NewRolePage } from './NewRolePage';

// `/admin/roles/new`, New role (the `/admin/users/new` shape). Gates from the contract: the role page's two reads first (a
// creator who cannot view roles would land on ST-4b right after the 201), then `CreateRole`. The one first read is the
// permission catalogue: 401 → the session-ended notice; 403 → ST-4b; any other failure → the error page.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: NEW_ROLE.heading };

export default async function Page() {
  const { session, viewer } = await currentViewer(sessionEndedPath('/admin/roles/new'));
  if (!viewerMay('GetRole', viewer.permissionCodes) || !viewerMay('ListPermissions', viewer.permissionCodes)) return <RolesDenied />;
  const createCode = gateCode('CreateRole');
  if (!viewerMay('CreateRole', viewer.permissionCodes)) return <RoleCreateDenied code={createCode} />;
  const first = await loadPermissions(serverRead(session));
  if (first.kind === 'session-ended') redirect(sessionEndedPath('/admin/roles/new'));
  if (first.kind === 'forbidden') return <RolesDenied />;
  if (first.kind !== 'ok') throw new Error('The permissions could not be read.');
  return <NewRolePage permissions={first.permissions} createCode={createCode} />;
}
