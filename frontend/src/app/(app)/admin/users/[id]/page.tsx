import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { cache } from 'react';
import { USERS_LIST } from '@/copy/people';
import { isRecordId } from '@/lib/bff/paths';
import { signInAddress } from '@/lib/bff/server/publicOrigin';
import { serverRead } from '@/lib/bff/server/reads';
import { viewerMay } from '@/lib/bff/surface';
import { OWNER_MARKER } from '@/lib/api/roles';
import { loadPersonView } from '@/lib/people/load';
import { currentViewer, sessionEndedPath } from '../../../currentViewer';
import { PeopleDenied } from '../PeopleStates';
import { PersonPage } from './PersonPage';

// `/admin/users/[id]` (b3b-design.md §9.1–§9.3, §10; ux-copy-b3b.md C5-2, C6-1). First render: GetUser and the role
// reads the viewer's codes allow, over the server transport,
// once per request (shared with the title). 401 → the session-ended notice; 403 → ST-4b; 404, or an id that is not a
// record id → ST-5 (`not-found.tsx`); any other failure throws to the error page (there is no person to show).
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

/** The viewer's gates, all read from the contract (§9 "The gate helper"); each secondary read only with its codes (M-4). */
function gatesOf(codes: readonly string[]) {
  const assign = viewerMay('ListOfferedRoles', codes) && viewerMay('ListRoleGrantProposals', codes);
  return {
    delete: viewerMay('DeleteUser', codes),
    // Edit person's Name field and the account switch: UpdateUser's codes.
    edit: viewerMay('UpdateUser', codes),
    assign,
    view: viewerMay('ListRoles', codes) && viewerMay('ListPermissions', codes),
    confirm: viewerMay('ConfirmRoleGrantProposal', codes) && codes.includes(OWNER_MARKER),
  };
}

const personFor = cache(async (id: string) => {
  const { session, viewer } = await currentViewer(sessionEndedPath(`/admin/users/${encodeURIComponent(id)}`));
  return loadPersonView(serverRead(session), id, gatesOf(viewer.permissionCodes));
});

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { id } = await params;
  const { viewer } = await currentViewer(sessionEndedPath(`/admin/users/${encodeURIComponent(id)}`));
  if (!isRecordId(id) || !viewerMay('GetUser', viewer.permissionCodes)) return { title: USERS_LIST.heading };
  const p = await personFor(id);
  return { title: p.kind === 'ok' ? p.view.person.display_name : USERS_LIST.heading };
}

export default async function Page({ params }: Params) {
  const { id } = await params;
  const { session, viewer } = await currentViewer(sessionEndedPath(`/admin/users/${encodeURIComponent(id)}`));
  if (!viewerMay('GetUser', viewer.permissionCodes)) return <PeopleDenied />;
  if (!isRecordId(id)) notFound();
  const first = await personFor(id);
  if (first.kind === 'session-ended') redirect(sessionEndedPath(`/admin/users/${encodeURIComponent(id)}`));
  if (first.kind === 'forbidden') return <PeopleDenied />;
  if (first.kind === 'not-found') notFound();
  if (first.kind !== 'ok') throw new Error('The person could not be read.');
  // add-person-design.md D-9: the no-password notice's workspace name (as the viewer typed it at sign-in) and sign-in
  // address (from the server's configuration, never from the request).
  return (
    <PersonPage
      initial={first.view}
      viewerId={viewer.id}
      gates={gatesOf(viewer.permissionCodes)}
      showAuditLog={viewerMay('ListAuditLogEntries', viewer.permissionCodes)}
      workspaceSignInName={session.workspaceTyped}
      signInAddress={signInAddress()}
    />
  );
}
