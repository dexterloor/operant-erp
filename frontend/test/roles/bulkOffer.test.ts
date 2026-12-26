import { afterEach, describe, expect, it, vi } from 'vitest';
import { REFUSAL, type OfferedRole } from '@/lib/api/roles';
import { readOf } from '@/lib/bff/reads';
import { askOrder, blockedBy, eligible, loadOffered, someCouldSeeMargin, someMayBeLeftOut } from '@/lib/roles/bulkOffer';
import { ID, json, offered, page, problem, stubFetch, testCaller, user, VIEWER_ID } from '../wired/harness';

// Giving one role to several people: whom to ask about the roles, which roles can't be given this way, and the two warnings.

afterEach(() => vi.unstubAllGlobals());

const BUYER = { id: 'r-buyer', name: 'Buyer' };
const SALES = { id: 'r-sales', name: 'Sales rep' };
const role = (over: Record<string, unknown> = {}) => offered('r-new', 'New', over) as OfferedRole;
const me = user({ id: VIEWER_ID });
const off = user({ id: 'off', is_active: false });
const gone = user({ id: 'gone', archived_at: '2026-11-02T10:00:00Z' });
const two = user({ id: 'two', roles: [BUYER, SALES] });
const one = user({ id: 'one', roles: [BUYER] });
const uno = user({ id: 'uno', roles: [SALES] });

describe('whom a role can be given to, and whom to ask about', () => {
  it('never the viewer, somebody switched off or somebody deleted', () => {
    expect(eligible([me, off, gone, two], VIEWER_ID)).toEqual([two]);
  });
  it('asks about the person with the fewest roles, then in the list’s order', () => {
    expect(askOrder([me, off, gone, two, one, uno], VIEWER_ID)).toEqual(['one', 'uno', 'two']);
  });
});

describe('which roles can’t be given this way', () => {
  it('only the three facts about the role and the giver block; one about the person asked about doesn’t', () => {
    expect(blockedBy(role({ requires_owner_confirmation: true }))).toBe('needs-confirmation');
    expect(blockedBy(role({ refusal: REFUSAL.markerNeedsOwner }))).toBe(REFUSAL.markerNeedsOwner);
    expect(blockedBy(role({ refusal: REFUSAL.exceedsActorPermissions }))).toBe(REFUSAL.exceedsActorPermissions);
    for (const refusal of [null, REFUSAL.alreadyHeld, REFUSAL.separationOfDuty, 'user_role.something_new']) expect(blockedBy(role({ refusal })), String(refusal)).toBeNull();
  });
});

describe('some may be left out', () => {
  it('when somebody has the role, or one it conflicts with; not for another role', () => {
    const r = role({ conflicts_with: [{ role: SALES, sod_row: 'SoD-1' }] });
    expect(someMayBeLeftOut(r, [one])).toBe(false);
    expect(someMayBeLeftOut(r, [one, uno])).toBe(true);
    expect(someMayBeLeftOut(role(), [user({ roles: [{ id: 'r-new', name: 'New' }] })])).toBe(true);
  });
});

describe('somebody could see both kinds of price', () => {
  const r = role({ margin_exposure_with: [BUYER], conflicts_with: [{ role: SALES, sod_row: 'SoD-1' }] });
  it('when somebody holds a role that completes the pair', () => {
    expect(someCouldSeeMargin(r, [uno, one])).toBe(true);
    expect(someCouldSeeMargin(r, [uno, user()])).toBe(false);
  });
  it('also for somebody who sees both already, as on their own page', () => {
    expect(someCouldSeeMargin(r, [user({ roles: [BUYER], margin_exposure: true })])).toBe(true);
  });
  it('not for somebody who has the role', () => {
    expect(someCouldSeeMargin(r, [user({ roles: [BUYER, { id: 'r-new', name: 'New' }] })])).toBe(false);
  });
  it('also for somebody who holds a role it conflicts with: the server may still give it to them', () => {
    expect(someCouldSeeMargin(r, [two])).toBe(true);
  });
});

describe('the roles, as offered to one person', () => {
  const load = async (body: unknown) => {
    const calls = stubFetch([json(200, body)]);
    return { calls, r: await loadOffered(readOf(testCaller()), ID) };
  };
  it('asks about that person', async () => {
    const { calls, r } = await load(page([role()]));
    expect(calls[0]!.url).toBe(`/bff/api/users/${ID}/offered-roles`);
    expect(r).toEqual({ kind: 'ok', value: [role()] });
  });
  it('a person deleted or switched off since, or the viewer, can’t be asked about, though the answer is a 200', async () => {
    for (const refusal of [REFUSAL.subjectIsDeleted, REFUSAL.subjectIsInactive, REFUSAL.actorIsSubject]) {
      expect((await load(page([role(), role({ refusal })]))).r, refusal).toEqual({ kind: 'not-found' });
    }
  });
  it('a role with a fact missing fails the read: it would look as if nothing were in the way', async () => {
    for (const k of ['id', 'name', 'conflicts_with', 'margin_exposure_with', 'refusal', 'requires_owner_confirmation']) {
      expect((await load(page([{ ...role(), [k]: undefined }]))).r, k).toEqual({ kind: 'server-error' });
    }
    expect((await load(page([role({ conflicts_with: [null] })]))).r).toEqual({ kind: 'server-error' });
  });
  it('a failure keeps its kind', async () => {
    stubFetch([problem(403, 'permission-denied'), problem(404, 'not-found')]);
    expect(await loadOffered(readOf(testCaller()), ID)).toEqual({ kind: 'forbidden' });
    expect(await loadOffered(readOf(testCaller()), ID)).toEqual({ kind: 'not-found' });
  });
});
