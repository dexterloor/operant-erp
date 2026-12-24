import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { ROLE_PROPOSALS } from '@/copy/roles';
import { serverRead } from '@/lib/bff/server/reads';
import { viewerMay } from '@/lib/bff/surface';
import { loadOpenProposals } from '@/lib/roles/load';
import { managesRolesAsOwner } from '@/lib/roles/owner';
import { currentViewer, sessionEndedPath } from '../../../currentViewer';
import { RoleProposalsList } from './RoleProposalsList';
import { RoleProposalsDenied } from './RoleProposalsStates';

// `/admin/users/role-proposals` (role-requests-design.md Revision 1): the workspace's open role proposals. Without the read's
// codes nothing is read. 401 → the session-ended notice; 403 → ST-4b; any other failure renders the list's own error with Retry.
// The list is given yes or no answers, never the viewer's codes.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: ROLE_PROPOSALS.heading };

export default async function Page() {
  const { session, viewer } = await currentViewer(sessionEndedPath('/admin/users/role-proposals'));
  if (!viewerMay('ListRoleGrantProposals', viewer.permissionCodes)) return <RoleProposalsDenied />;
  const first = await loadOpenProposals(serverRead(session), { q: '', cursor: null });
  if (first.kind === 'session-ended') redirect(sessionEndedPath('/admin/users/role-proposals'));
  if (first.kind === 'forbidden') return <RoleProposalsDenied />;
  return <RoleProposalsList initial={first} viewerId={viewer.id} canOpenPerson={viewerMay('GetUser', viewer.permissionCodes)} isOwner={managesRolesAsOwner(viewer.permissionCodes)} />;
}
