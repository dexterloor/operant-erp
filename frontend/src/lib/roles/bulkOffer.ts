import { REFUSAL, type OfferedRole } from '../api/roles';
import type { User } from '../api/users';
import type { Read } from '../bff/reads';
import { loadOfferedRoles, type Load } from './load';

// Which roles can be given to several people at once, and what to say before one is. Pure, over served data only: no role
// name, no permission code and no rule of the server's own is worked out here. The server decides again, for the role first
// and then for each person.

/** What this file needs to know about a person on the list. */
export type Candidate = Pick<User, 'id' | 'display_name' | 'email' | 'is_active' | 'archived_at' | 'roles'>;

/** The people a role could be given to: switched on, not deleted, and not the viewer, who can't give themselves one. */
export function eligible<P extends Candidate>(people: readonly P[], viewerId: string): P[] {
  return people.filter((p) => p.is_active && p.archived_at === null && p.id !== viewerId);
}

/**
 * Whom to ask `ListOfferedRoles` about, best first: fewest roles, then the list's own order. The facts wanted from it depend on
 * the giver and the role only, so anyone on the list will do, ticked or not. But the server answers with the FIRST thing in
 * the way, and a role the person already has, or one that conflicts, hides that it needs an owner's confirmation. Somebody
 * with no roles hides nothing.
 */
export function askOrder(people: readonly Candidate[], viewerId: string): string[] {
  return [...eligible(people, viewerId)].sort((a, b) => a.roles.length - b.roles.length).map((p) => p.id);
}

/** Why nobody can be given a role this way. */
export type RoleBlock = 'needs-confirmation' | typeof REFUSAL.markerNeedsOwner | typeof REFUSAL.exceedsActorPermissions;

/**
 * The three served facts that are about the role and the giver. Every other refusal is about the one person asked about, so
 * it blocks nothing here.
 */
export function blockedBy(role: OfferedRole): RoleBlock | null {
  if (role.requires_owner_confirmation) return 'needs-confirmation';
  if (role.refusal === REFUSAL.markerNeedsOwner || role.refusal === REFUSAL.exceedsActorPermissions) return role.refusal;
  return null;
}

const has = (role: OfferedRole, person: Candidate) => person.roles.some((held) => held.id === role.id);

/**
 * This person already has the role, or one it conflicts with, so may be left out. "May": the served pairs are stricter than
 * the server is for somebody who already holds a conflicting pair (`availability.ts`).
 */
const hasOrConflicts = (role: OfferedRole, person: Candidate) => has(role, person) || person.roles.some((held) => role.conflicts_with.some((c) => c.role.id === held.id));

export function someMayBeLeftOut(role: OfferedRole, people: readonly Candidate[]): boolean {
  return people.some((p) => hasOrConflicts(role, p));
}

/**
 * Somebody would, with this role as well as one they have, see both kinds of price. Somebody who sees both already counts, as on
 * their own page. A conflicting role leaves nobody out: the server may still give the role to somebody who already holds a
 * conflicting pair.
 */
export function someCouldSeeMargin(role: OfferedRole, people: readonly Candidate[]): boolean {
  return people.some((p) => !has(role, p) && role.margin_exposure_with.some((m) => p.roles.some((held) => held.id === m.id)));
}

/** Refusals that say the person asked about can't be given anything: the server stops there, so its answer says nothing about the roles. */
const ABOUT_THE_PERSON: readonly (string | null)[] = [REFUSAL.subjectIsDeleted, REFUSAL.subjectIsInactive, REFUSAL.actorIsSubject];

const isRef = (x: unknown): boolean => !!x && typeof x === 'object' && typeof (x as { id?: unknown }).id === 'string';
/** Checked whole: a missing fact would otherwise read as "nothing in the way". */
function isOffered(x: unknown): x is OfferedRole {
  if (!x || typeof x !== 'object') return false;
  const r = x as Partial<Record<keyof OfferedRole, unknown>>;
  return (
    typeof r.id === 'string' &&
    typeof r.name === 'string' &&
    Array.isArray(r.conflicts_with) &&
    r.conflicts_with.every((c: unknown) => isRef((c as { role?: unknown } | null)?.role)) &&
    Array.isArray(r.margin_exposure_with) &&
    r.margin_exposure_with.every(isRef) &&
    (r.refusal === null || typeof r.refusal === 'string') &&
    typeof r.requires_owner_confirmation === 'boolean'
  );
}

/**
 * The live roles, as offered to one person. `not-found`: that person can't be asked about (gone, or deleted or switched off
 * since the list was read, which answers 200 with every role refused for that reason), so ask about another.
 */
export async function loadOffered(read: Read, personId: string, signal?: AbortSignal): Promise<Load<OfferedRole[]>> {
  const a = await loadOfferedRoles(read, personId, signal);
  if (a.kind !== 'ok') return a;
  if (!a.value.every(isOffered)) return { kind: 'server-error' };
  return a.value.some((r) => ABOUT_THE_PERSON.includes(r.refusal)) ? { kind: 'not-found' } : a;
}
