import { OWNER_MARKER } from '../api/roles';
import type { Read } from '../bff/reads';
import { viewerMay } from '../bff/surface';
import { loadOpenProposals } from './load';

/**
 * Whether the viewer decides role proposals as an owner: they hold the owner marker and may list, confirm and reject proposals
 * (role-requests-sec.md C3-1, C3-2). It decides what the page draws; the server decides what is allowed. Only a server page calls
 * it, and hands on the answer, never the codes.
 */
export function managesRolesAsOwner(codes: readonly string[]): boolean {
  return codes.includes(OWNER_MARKER) && viewerMay('ListRoleGrantProposals', codes) && viewerMay('ConfirmRoleGrantProposal', codes) && viewerMay('RejectRoleGrantProposal', codes);
}

/**
 * Whether Overview shows its line: a proposal this owner can decide is on the first page. Live rows come before expired ones
 * (RESIDUAL_GAPS.md G-31), so one page is enough. One about the viewer, or proposed by them, is left out. Any answer but `ok` is no.
 * It doesn't catch a thrown error; the page does. Nothing is asked for a viewer who can't decide proposals or open a person.
 */
export async function ownerProposalsWaiting(read: Read, viewer: { readonly id: string; readonly permissionCodes: readonly string[] }): Promise<boolean> {
  if (!managesRolesAsOwner(viewer.permissionCodes) || !viewerMay('GetUser', viewer.permissionCodes)) return false;
  const first = await loadOpenProposals(read, { q: '', cursor: null });
  return first.kind === 'ok' && first.items.some((p) => !p.is_expired && p.user.id !== viewer.id && p.proposed_by.id !== viewer.id);
}
