import { OWNER_MARKER } from '../api/roles';
import { viewerMay } from '../bff/surface';

/**
 * Whether the viewer decides role proposals as an owner: they hold the owner marker and may list, confirm and reject proposals
 * (role-requests-sec.md C3-1, C3-2). It decides what the page draws; the server decides what is allowed. Only a server page calls
 * it, and hands on the answer, never the codes.
 */
export function managesRolesAsOwner(codes: readonly string[]): boolean {
  return codes.includes(OWNER_MARKER) && viewerMay('ListRoleGrantProposals', codes) && viewerMay('ConfirmRoleGrantProposal', codes) && viewerMay('RejectRoleGrantProposal', codes);
}
