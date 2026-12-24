import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
// PersonPage refreshes the router cache after a restore (R-13), a delete (R-14) and a role change (R-15); outside Next
// there is no router, so `refresh` is a spy.
const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: nav.refresh }) }));
import { PersonPage, type PersonPageGates } from '@/app/(app)/admin/users/[id]/PersonPage';
import { COULD_NOT_REACH, WENT_WRONG } from '@/copy/headings';
import { PERSON_PAGE } from '@/copy/people';
import { PERSON_DELETED_WHILE_OPEN, PICKER, ROLES_FORBIDDEN_SENTENCE } from '@/copy/roles';
import type { PersonView } from '@/lib/people/load';
import { ID, PROPOSAL_1, ROLE_A, ROLE_B, VIEWER_ID, empty, held, json, later, offered, page, problem, proposal, refused, renderWired, role, stubFetch, user, type Reply } from './harness';

// b3b-design.md §10's per-read re-read table (Revision 4), A-10, T-RR, and ux-copy-b3b.md C6-1 with RED round 2 R2-M1:
// the page — never the B-4 components — decides what a re-read's 403 / 404 / newly-deleted answer does, and the
// "deleted while open" sentence is announced from a page-level region that is still in the DOM after the re-render.

afterEach(() => {
  vi.unstubAllGlobals();
  nav.refresh.mockReset();
});

const BUYER = role(ROLE_A, 'Buyer');
const FINANCE = role(ROLE_B, 'Finance');
const ALL: PersonPageGates = { delete: true, assign: true, view: true, confirm: true, edit: false };
const view = (over: Partial<PersonView> = {}): PersonView => ({
  person: user(),
  access: { offered: [offered(ROLE_A, 'Buyer'), offered(ROLE_B, 'Finance')], pending: [], page: page([]) },
  catalogue: { roles: [BUYER, FINANCE], permissions: [] },
  ...over,
});
const show = (gates: PersonPageGates = ALL, initial: PersonView = view()) => renderWired(<PersonPage initial={initial} viewerId={VIEWER_ID} gates={gates} showAuditLog={false} workspaceSignInName="acme" signInAddress={null} />);

/** The re-read's answers in order: GetUser, ListOfferedRoles, the walk's first page, ListRoles, ListPermissions. */
const rereadOf = (over: Partial<Record<'user' | 'offered' | 'walk' | 'roles' | 'permissions', Reply>> = {}): Reply[] => [
  over.user ?? json(200, user({ roles: [{ id: ROLE_A, name: 'Buyer' }] })),
  over.offered ?? json(200, page([offered(ROLE_A, 'Buyer'), offered(ROLE_B, 'Finance')])),
  over.walk ?? json(200, page([])),
  over.roles ?? json(200, page([BUYER, FINANCE])),
  over.permissions ?? json(200, page([])),
];
const pageStatus = () => document.querySelector<HTMLElement>('section > .visually-hidden[role="status"]')!;

async function giveBuyer(u: ReturnType<typeof userEvent.setup>) {
  await u.click(screen.getByRole('checkbox', { name: /Buyer/ }));
  await u.click(screen.getByRole('button', { name: PICKER.save }));
}

describe('the person page wires the picker (§9.2) and re-reads the whole page (T-RR)', () => {
  it('Save roles → AssignRole, then GetUser + ListOfferedRoles + the pending walk (user, status=pending) + ListRoles + ListPermissions', async () => {
    const calls = stubFetch([json(201, BUYER), ...rereadOf()]);
    const u = userEvent.setup();
    show();
    await giveBuyer(u);
    await waitFor(() => expect(calls).toHaveLength(6));
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `POST /bff/api/users/${ID}/roles`,
      `GET /bff/api/users/${ID}`,
      `GET /bff/api/users/${ID}/offered-roles`,
      `GET /bff/api/role-grant-proposals?user=${ID}&status=pending`,
      'GET /bff/api/roles',
      'GET /bff/api/permissions',
    ]);
    await waitFor(() => expect(screen.getByRole('button', { name: PICKER.save })).toHaveFocus());
  });

  it('a viewer with Delete and without role.assign: no picker, no offered-roles or proposals read ever; delete works (M-4)', async () => {
    const calls = stubFetch([empty(204), json(200, user({ archived_at: '2026-10-28T10:00:00Z' }))]);
    const u = userEvent.setup();
    show({ delete: true, assign: false, view: false, confirm: false, edit: false }, view({ access: null, catalogue: null }));
    expect(screen.queryByRole('button', { name: PICKER.save })).toBeNull();
    await u.click(screen.getByRole('button', { name: 'Delete person' }));
    await u.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete person' }));
    await screen.findByText(/This person was deleted on/);
    expect(calls.map((c) => c.url)).toEqual([`/bff/api/users/${ID}`, `/bff/api/users/${ID}`]);
  });

  it('a viewer without role.assign / role.view restores a person: only the restore is sent, no role read (M-4)', async () => {
    const calls = stubFetch([json(200, user())]);
    const u = userEvent.setup();
    show({ delete: true, assign: false, view: false, confirm: false, edit: false }, view({ person: user({ archived_at: '2026-10-28T10:00:00Z' }), access: null, catalogue: null }));
    await u.click(screen.getByRole('button', { name: 'Restore person' }));
    await u.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Restore person' }));
    await screen.findByText(/was restored/);
    await new Promise((r) => setTimeout(r, 20));
    expect(calls.map((c) => c.url)).toEqual([`/bff/api/users/${ID}/restoration`]);
  });

  it('a restore with role.assign re-reads the person\'s roles (they were read for a deleted person)', async () => {
    const calls = stubFetch([json(200, user()), ...rereadOf({ user: json(200, user()) })]);
    const u = userEvent.setup();
    show(ALL, view({ person: user({ archived_at: '2026-10-28T10:00:00Z' }) }));
    await u.click(screen.getByRole('button', { name: 'Restore person' }));
    await u.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Restore person' }));
    await waitFor(() => expect(calls).toHaveLength(6));
    expect(calls[2]!.url).toBe(`/bff/api/users/${ID}/offered-roles`);
  });

  it('the page re-read runs under the save\'s 60 s deadline: a read still out at 60 s is aborted (the picker then says it could not load)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const calls = stubFetch([
        json(201, BUYER),
        later(15_000, () => json(200, user({ roles: [{ id: ROLE_A, name: 'Buyer' }] }))),
        later(15_000, () => json(200, page([offered(ROLE_A, 'Buyer'), offered(ROLE_B, 'Finance')]))),
        later(15_000, () => json(200, page([]))),
        later(19_000, () => json(200, page([BUYER, FINANCE]))),
      ]);
      const u = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      show();
      await giveBuyer(u);
      for (let i = 0; i < 70; i += 1) await vi.advanceTimersByTimeAsync(1_000);
      // The ListRoles reply (due at 64 s) was aborted at 60 s, so ListPermissions was never asked.
      expect(calls.map((c) => c.url).at(-1)).toBe('/bff/api/roles');
      expect(await screen.findByRole('button', { name: PICKER_BANNERS_LOAD })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('a failed page of the walk → failed; the old props stay and the picker shows its own failure (Load roles again)', async () => {
    stubFetch([json(201, BUYER), ...rereadOf({ walk: json(500, {}) })]);
    const u = userEvent.setup();
    show();
    await giveBuyer(u);
    expect(await screen.findByRole('button', { name: PICKER_BANNERS_LOAD })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /Finance/ })).toBeInTheDocument();
  });
});

const PICKER_BANNERS_LOAD = 'Load roles again';

describe('§10 — a re-read answer the page takes over (A-10)', () => {
  it('ListOfferedRoles 403 (role.assign lost) after a successful save: the R1-5 body at the top, picker and Waiting gone, the page stays', async () => {
    // No walk after the 403: the access read stops there; the catalogue is still read (role.view held).
    const r = rereadOf({ offered: problem(403, 'permission-denied') });
    stubFetch([json(201, BUYER), r[0]!, r[1]!, r[3]!, r[4]!]);
    const u = userEvent.setup();
    show(ALL, view({ access: { offered: [offered(ROLE_A, 'Buyer'), offered(ROLE_B, 'Finance')], pending: [proposal(PROPOSAL_1, ROLE_B, 'Finance')], page: page([proposal(PROPOSAL_1, ROLE_B, 'Finance')]) } }));
    expect(screen.getByRole('heading', { name: 'Waiting for an owner' })).toBeInTheDocument();
    await giveBuyer(u);
    await waitFor(() => expect(screen.queryByRole('button', { name: PICKER.save })).toBeNull());
    expect(screen.getByText(/needs the/, { selector: 'p' })).toHaveTextContent(ROLES_FORBIDDEN_SENTENCE);
    expect(screen.queryByRole('heading', { name: 'Waiting for an owner' })).toBeNull();
    expect(screen.getByRole('heading', { level: 1, name: 'Ada Lovelace' })).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Delete person' })).toBeInTheDocument();
    expect(pageStatus()).toHaveTextContent(ROLES_FORBIDDEN_SENTENCE);
  });

  it('ListRoles 403 (role.view lost): no banner; the panel loses its permissions (R4-2), the picker stays', async () => {
    stubFetch([json(201, BUYER), ...rereadOf({ roles: problem(403, 'permission-denied') }).slice(0, 4)]);
    const u = userEvent.setup();
    show();
    await giveBuyer(u);
    expect(await screen.findByText(PICKER.permissionsHidden)).toBeInTheDocument();
    expect(screen.queryByText(/needs the/)).toBeNull();
    expect(screen.getByRole('button', { name: PICKER.save })).toBeInTheDocument();
  });

  it('GetUser 403 → the ST-4b page (the only swap to it)', async () => {
    stubFetch([json(201, BUYER), problem(403, 'permission-denied')]);
    const u = userEvent.setup();
    show();
    await giveBuyer(u);
    expect(await screen.findByRole('heading', { level: 1, name: "You don't have access to people." })).toBeInTheDocument();
  });

  it('a 404 on any read → ST-5, with no other sentence', async () => {
    stubFetch([json(201, BUYER), ...rereadOf({ offered: problem(404, 'not-found') }).slice(0, 2)]);
    const u = userEvent.setup();
    show();
    await giveBuyer(u);
    expect(await screen.findByRole('heading', { level: 1, name: "We couldn't find that." })).toBeInTheDocument();
    expect(screen.queryByText(/needs the|was deleted|couldn't load/)).toBeNull();
  });

  it('GetUser 200 with archived_at newly set: the deleted page (B-4 banner), the picker gone, the sentence spoken from a region still in the DOM (R2-M1)', async () => {
    stubFetch([json(201, BUYER), ...rereadOf({ user: json(200, user({ archived_at: '2026-10-28T10:00:00Z' })) })]);
    const u = userEvent.setup();
    show();
    const region = pageStatus();
    await giveBuyer(u);
    expect(await screen.findByText(/This person was deleted on/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: PICKER.save })).toBeNull();
    expect(region.isConnected).toBe(true);
    expect(region).toHaveTextContent(PERSON_DELETED_WHILE_OPEN);
    expect(screen.getByRole('heading', { level: 1, name: 'Ada Lovelace' })).toHaveFocus();
  });

  it('after a save that did not finish, the "deleted while open" sentence is the page banner body under "Not saved", outside the picker', async () => {
    stubFetch([problem(409, 'business-rule-violated', { rule: 'user_role.subject_is_deleted', message: 'They were deleted.' }), ...rereadOf({ user: json(200, user({ archived_at: '2026-10-28T10:00:00Z' })) })]);
    const u = userEvent.setup();
    show();
    await giveBuyer(u);
    const heading = await screen.findByText('Not saved');
    expect(heading.closest('div')!.parentElement).toHaveTextContent(PERSON_DELETED_WHILE_OPEN);
    expect(document.querySelector('[data-surface="role-picker"]')).toBeNull();
    await waitFor(() => expect(heading).toHaveFocus());
  });
});

describe('the Waiting group (§9.3) through the page', () => {
  it('Confirm → POST …/confirmation, then the whole re-read; the proposal leaves the group', async () => {
    const pending = proposal(PROPOSAL_1, ROLE_B, 'Finance');
    const calls = stubFetch([json(200, { ...pending, status: 'confirmed' }), ...rereadOf()]);
    const u = userEvent.setup();
    show(ALL, view({ access: { offered: [offered(ROLE_A, 'Buyer'), offered(ROLE_B, 'Finance')], pending: [pending], page: page([pending]) } }));
    await u.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Waiting for an owner' })).toBeNull());
    expect(calls[0]!.url).toBe(`/bff/api/role-grant-proposals/${PROPOSAL_1}/confirmation`);
    expect(calls).toHaveLength(6);
  });

  it("each proposal button is described by the role's name and then the person's email (edit-person-rename-ux-confirm.md L-5)", () => {
    const pending = proposal(PROPOSAL_1, ROLE_B, 'Finance');
    show(ALL, view({ access: { offered: [offered(ROLE_A, 'Buyer'), offered(ROLE_B, 'Finance')], pending: [pending], page: page([pending]) } }));
    for (const name of ['Confirm', 'Reject', 'Withdraw']) {
      expect(screen.getByRole('button', { name })).toHaveAccessibleDescription('Finance ada@example.test');
    }
  });
});

// role-requests-design.md Revision 1 as fixed by role-requests-final-red.md: on your own page only an owner sees the group, to
// reject. Nobody confirms a role for themselves, and withdrawing is the proposer's.
describe('the Waiting group on your own page', () => {
  const EXPIRED = '6b327f5e-9a0f-4c4e-9d8b-1ac4d5e67f80';
  const ROWS = [proposal(PROPOSAL_1, ROLE_B, 'Finance', { user: { id: VIEWER_ID, display_name: 'Me Myself' } }), proposal(EXPIRED, ROLE_A, 'Buyer', { user: { id: VIEWER_ID, display_name: 'Me Myself' }, is_expired: true })];
  const access = { offered: [offered(ROLE_A, 'Buyer'), offered(ROLE_B, 'Finance')], pending: ROWS, page: page(ROWS) };
  const own = (shown = ROWS) => view({ person: user({ id: VIEWER_ID, display_name: 'Me Myself' }), access: { ...access, pending: shown, page: page(shown) } });
  const NOTE = "You can't confirm a role for yourself.";
  const rows = () => within(screen.getByRole('region', { name: 'Waiting for an owner' })).getAllByRole('listitem');
  const buttonsOf = (row: HTMLElement) => within(row).getAllByRole('button').map((b) => b.textContent);

  it('an owner gets Reject alone on every row, live or expired, and nothing there is switched off', () => {
    show(ALL, own());
    expect(rows().map(buttonsOf)).toEqual([['Reject'], ['Reject']]);
    expect(screen.getByRole('region', { name: 'Waiting for an owner' }).querySelector('[aria-disabled]')).toBeNull();
  });

  it('an owner is told once why Confirm is missing, under the line about access, while a row can still be confirmed', () => {
    show(ALL, own([ROWS[0]!, { ...ROWS[0]!, id: ROLE_A }, ROWS[1]!]));
    const notes = screen.getAllByText(NOTE);
    expect(notes).toHaveLength(1);
    expect(notes[0]!.previousElementSibling).toHaveTextContent('These roles give no access until an owner confirms them.');
  });

  it('with only expired rows that line is not there', () => {
    show(ALL, own([ROWS[1]!]));
    expect(rows()).toHaveLength(1);
    expect(screen.queryByText(NOTE)).toBeNull();
  });

  it('someone who manages roles without being an owner does not get the group', () => {
    show({ ...ALL, confirm: false }, own());
    expect(screen.queryByText(NOTE)).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Waiting for an owner' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Withdraw' })).toBeNull();
  });

  it("on another person's page nothing changes: an owner gets all three, someone else Withdraw", () => {
    const first = show(ALL, view({ access }));
    expect(rows().map(buttonsOf)).toEqual([['Confirm', 'Reject', 'Withdraw'], ['Reject', 'Withdraw']]);
    first.unmount();
    show({ ...ALL, confirm: false }, view({ access }));
    expect(rows().map(buttonsOf)).toEqual([['Withdraw'], ['Withdraw']]);
  });

  it.each([true, false])("that line is never on another person's page (owner %s)", (confirm) => {
    show({ ...ALL, confirm }, view({ access }));
    expect(rows()).toHaveLength(2);
    expect(screen.queryByText(NOTE)).toBeNull();
  });

  it("a refused Reject shows the server's own sentence", async () => {
    const calls = stubFetch([refused('role_grant_proposal.planted', 'X-planted reject sentence'), ...rereadOf({ user: json(200, user({ id: VIEWER_ID, display_name: 'Me Myself' })), walk: json(200, page(ROWS)) })]);
    const u = userEvent.setup();
    show(ALL, own());
    await u.click(within(rows()[0]!).getByRole('button', { name: 'Reject' }));
    expect(await screen.findByText('X-planted reject sentence')).toBeInTheDocument();
    expect(screen.getByText('Not rejected')).toBeInTheDocument();
    expect(calls[0]!.url).toBe(`/bff/api/role-grant-proposals/${PROPOSAL_1}/rejection`);
  });
});

// R-15 (r15-red.md > r15-recommendation.md §3): the page wires the picker's and the Waiting group's reports to its one
// `refreshRouterCache`. Replies arrive on a timer, so the re-read cannot finish in the write's microtask drain.
describe('R-15 — the router cache is refreshed once after a role change is on screen', () => {
  const pickerStatus = () => document.querySelector<HTMLElement>('[data-surface="role-picker"] [role="status"]');
  const quiet = () => new Promise((r) => setTimeout(r, 30));
  const recordAtRefresh = (read: () => string) => {
    const seen: string[] = [];
    nav.refresh.mockImplementation(() => {
      seen.push(read());
    });
    return seen;
  };

  it('T-13: AssignRole 201 + the re-read 200 → refresh once, after "Given: Buyer."; AssignRole 201 + GetUser 403 / 404 → once, from the page, after the swap (FE-R1 R-15a)', async () => {
    const seen = recordAtRefresh(() => pickerStatus()?.textContent ?? '(no picker)');
    const u = userEvent.setup();
    const r = rereadOf();
    stubFetch([later(5, () => json(201, BUYER)), later(5, () => r[0]! as Response), ...r.slice(1)]);
    let v = show();
    await giveBuyer(u);
    await waitFor(() => expect(nav.refresh).toHaveBeenCalled());
    await quiet();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    expect(seen).toEqual(['Given: Buyer.']);
    v.unmount();
    nav.refresh.mockClear();
    // R-15a (FE-R1): the give changed the lists and the swap unmounts the picker before it can report, so the page
    // refreshes once itself, with the swap page's <h1> already in the DOM (r14-gap-red.md L-5).
    for (const [reply, heading] of [
      [() => problem(403, 'permission-denied'), "You don't have access to people."],
      [() => problem(404, 'not-found'), "We couldn't find that."],
    ] as const) {
      const atRefresh = recordAtRefresh(() => screen.getByRole('heading', { level: 1 }).textContent ?? '');
      stubFetch([later(5, () => json(201, BUYER)), later(5, reply)]);
      v = show();
      await giveBuyer(u);
      expect(await screen.findByRole('heading', { level: 1, name: heading })).toBeInTheDocument();
      await quiet();
      expect(nav.refresh).toHaveBeenCalledTimes(1);
      expect(atRefresh).toEqual([heading]);
      v.unmount();
      nav.refresh.mockClear();
    }
  });

  // r14-gap-red.md M-2 (k′), re-specified by FE-R1 D-2: a swap that follows NO successful write gives 0 calls — a save
  // that was entirely refused, or a Confirm that was refused, then a 403 re-read.
  it("(k′): a refused give or a refused Confirm, then a GetUser 403 → the denied page and 0 refreshes", async () => {
    const u = userEvent.setup();
    stubFetch([later(5, () => problem(409, 'business-rule-violated', { rule: 'user_role.planted', message: 'X-planted give sentence' })), later(5, () => problem(403, 'permission-denied'))]);
    let v = show();
    await giveBuyer(u);
    expect(await screen.findByRole('heading', { level: 1, name: "You don't have access to people." })).toBeInTheDocument();
    await quiet();
    v.unmount();
    const pending = proposal(PROPOSAL_1, ROLE_B, 'Finance');
    stubFetch([later(5, () => problem(409, 'business-rule-violated', { rule: 'role_grant_proposal.planted', message: 'X-planted confirm sentence' })), later(5, () => problem(403, 'permission-denied'))]);
    v = show(ALL, view({ access: { offered: [offered(ROLE_A, 'Buyer'), offered(ROLE_B, 'Finance')], pending: [pending], page: page([pending]) } }));
    await u.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(await screen.findByRole('heading', { level: 1, name: "You don't have access to people." })).toBeInTheDocument();
    await quiet();
    v.unmount();
    expect(nav.refresh).not.toHaveBeenCalled();
  });

  it('R-15a: Confirm 200, then GetUser 403 → once, from the page, after the swap', async () => {
    const atRefresh = recordAtRefresh(() => screen.getByRole('heading', { level: 1 }).textContent ?? '');
    const pending = proposal(PROPOSAL_1, ROLE_B, 'Finance');
    stubFetch([later(5, () => json(200, { ...pending, status: 'confirmed' })), later(5, () => problem(403, 'permission-denied'))]);
    const u = userEvent.setup();
    show(ALL, view({ access: { offered: [offered(ROLE_A, 'Buyer'), offered(ROLE_B, 'Finance')], pending: [pending], page: page([pending]) } }));
    await u.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(await screen.findByRole('heading', { level: 1, name: "You don't have access to people." })).toBeInTheDocument();
    await quiet();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    expect(atRefresh).toEqual(["You don't have access to people."]);
  });

  /**
   * T-7's wired twin. Until FE-R1 this pinned the known gap R-15b (r15-red.md H-1): the give succeeded, the re-read found
   * `role.assign` lost, the page stays (no swap) and the picker unmounts without reporting. The page now reports it from
   * its re-read: one refresh, with the R1-5 banner already on screen; a give that changed nothing gives none.
   */
  it('T-7 (wired): AssignRole 201, GetUser 200, ListOfferedRoles 403 → the R1-5 banner, the person still shown, and 1 refresh from the page (R-15b closed)', async () => {
    const atRefresh = recordAtRefresh(() => screen.queryByText(/needs the/, { selector: 'p' })?.textContent ?? '(no banner)');
    const u = userEvent.setup();
    const r = rereadOf({ offered: problem(403, 'permission-denied') });
    stubFetch([later(5, () => json(201, BUYER)), later(5, () => r[0]! as Response), r[1]!, r[3]!, r[4]!]);
    const first = show();
    await giveBuyer(u);
    await waitFor(() => expect(screen.queryByRole('button', { name: PICKER.save })).toBeNull());
    expect(screen.getByText(/needs the/, { selector: 'p' })).toHaveTextContent(ROLES_FORBIDDEN_SENTENCE);
    expect(screen.getByRole('heading', { level: 1, name: 'Ada Lovelace' })).toBeInTheDocument();
    await quiet();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    expect(atRefresh).toEqual([ROLES_FORBIDDEN_SENTENCE]);
    first.unmount();
    nav.refresh.mockClear();
    // The same answer after a give that was refused: nothing changed, nothing to refresh.
    const r2 = rereadOf({ offered: problem(403, 'permission-denied') });
    stubFetch([later(5, () => problem(409, 'business-rule-violated', { rule: 'user_role.planted', message: 'X-planted give sentence' })), later(5, () => r2[0]! as Response), r2[1]!, r2[3]!, r2[4]!]);
    const v = show();
    await giveBuyer(u);
    await waitFor(() => expect(within(v.container).queryByRole('button', { name: PICKER.save })).toBeNull());
    await quiet();
    expect(nav.refresh).not.toHaveBeenCalled();
  });

  // R-13b (r14-gap-red.md M-2 (ii), M-3): after a restore the page re-reads the role reads; if that re-read swaps, the
  // restore's own refresh must still happen exactly once, whichever lands first. Two orders, made deterministic: the
  // re-read answering a network round trip later (the restore's own refresh runs first), and answering at once (the
  // swap can land before the restore's refresh effect has run; the page then refreshes instead).
  it('R-13b: restore, then the follow-up re-read answers 403 later or at once → exactly 1 refresh in both orders', async () => {
    const RESTORED = 'Ada Lovelace was restored. Give them a role so they can work.';
    const u = userEvent.setup();
    const deleted = view({ person: user({ archived_at: '2026-10-28T10:00:00Z' }) });
    for (const replies of [
      [later(5, () => json(200, user())), later(60, () => problem(403, 'permission-denied'))],
      [json(200, user()), problem(403, 'permission-denied')],
    ] as const) {
      stubFetch([...replies]);
      const v = show(ALL, deleted);
      await u.click(screen.getByRole('button', { name: 'Restore person' }));
      await u.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Restore person' }));
      expect(await screen.findByRole('heading', { level: 1, name: "You don't have access to people." })).toBeInTheDocument();
      await new Promise((r) => setTimeout(r, 100));
      expect(nav.refresh).toHaveBeenCalledTimes(1);
      v.unmount();
      nav.refresh.mockClear();
    }
    // The delayed order: the restore's own refresh ran, with its message on screen, before the swap.
    const atRefresh = recordAtRefresh(() => screen.queryByText(RESTORED)?.textContent ?? '(no message)');
    stubFetch([later(5, () => json(200, user())), later(60, () => problem(403, 'permission-denied'))]);
    show(ALL, deleted);
    await u.click(screen.getByRole('button', { name: 'Restore person' }));
    await u.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Restore person' }));
    expect(await screen.findByRole('heading', { level: 1, name: "You don't have access to people." })).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 100));
    expect(atRefresh).toEqual([RESTORED]);
  });

  it('T-14: Confirm 200 + the re-read 200 → refresh once, after the confirmation message', async () => {
    const MESSAGE = 'Proposal confirmed: Finance is now given to this person.';
    const seen = recordAtRefresh(() => screen.queryByText(MESSAGE)?.textContent ?? '(no message)');
    const pending = proposal(PROPOSAL_1, ROLE_B, 'Finance');
    const r = rereadOf();
    stubFetch([later(5, () => json(200, { ...pending, status: 'confirmed' })), later(5, () => r[0]! as Response), ...r.slice(1)]);
    const u = userEvent.setup();
    show(ALL, view({ access: { offered: [offered(ROLE_A, 'Buyer'), offered(ROLE_B, 'Finance')], pending: [pending], page: page([pending]) } }));
    await u.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(nav.refresh).toHaveBeenCalled());
    await quiet();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([MESSAGE]);
  });
});

// person-switch-design.md Revision 1 C1: the page stays true after a restore, a delete or a rename (SD-2 to SD-5). Every
// interleaving is released by hand (`held`), so the order under test is the order that runs.
describe('C1 — the page stays true after the person is restored, deleted or renamed', () => {
  const DELETED_AT = '2026-10-28T10:00:00Z';
  const DELETED = () => user({ archived_at: DELETED_AT });
  const EDIT: PersonPageGates = { ...ALL, edit: true };
  const FINANCE_PENDING = proposal(PROPOSAL_1, ROLE_B, 'Finance');
  const OFFERS = [offered(ROLE_A, 'Buyer'), offered(ROLE_B, 'Finance')];
  const waitingView = (over: Partial<PersonView> = {}, pageOver: Record<string, unknown> = {}) => view({ access: { offered: OFFERS, pending: [FINANCE_PENDING], page: page([FINANCE_PENDING], pageOver) }, ...over });
  const waiting = () => screen.queryByRole('heading', { name: 'Waiting for an owner' });
  const chip = () => screen.queryByText('Switched off');
  const h1 = () => screen.getByRole('heading', { level: 1 });
  const regionError = () => screen.queryByText(PERSON_PAGE.rereadFailed, { selector: 'p' });
  const settle = (ms = 40) => new Promise((r) => setTimeout(r, ms));
  const through = async (u: ReturnType<typeof userEvent.setup>, name: string) => {
    await u.click(screen.getByRole('button', { name }));
    await u.click(within(screen.getByRole('dialog')).getByRole('button', { name }));
  };
  const restoreIt = async (u: ReturnType<typeof userEvent.setup>) => {
    await through(u, 'Restore person');
    expect(await screen.findByText('Ada Lovelace was restored. Give them a role so they can work.')).toBeInTheDocument();
  };
  const deleteIt = async (u: ReturnType<typeof userEvent.setup>) => {
    await through(u, 'Delete person');
    expect(await screen.findByText("Ada Lovelace was deleted. They're now in the archived people.")).toBeInTheDocument();
  };
  const renameTo = async (u: ReturnType<typeof userEvent.setup>, name: string) => {
    const field = screen.getByRole('textbox', { name: 'Name' });
    await u.clear(field);
    await u.type(field, name);
    await u.click(screen.getByRole('button', { name: 'Save name' }));
  };
  const lineOf = (calls: ReturnType<typeof stubFetch>) => calls.map((c) => `${c.method} ${c.url}`);

  it('T1-2 (SD-3): Restore, then Delete while the follow-up read is out → the older live answer is not put back, and adds no sentence', async () => {
    const read = held();
    const calls = stubFetch([json(200, user()), read.reply, empty(204), json(200, DELETED()), ...rereadOf().slice(1)]);
    const u = userEvent.setup();
    show(ALL, view({ person: DELETED() }));
    await restoreIt(u);
    await waitFor(() => expect(calls).toHaveLength(2));
    await deleteIt(u);
    expect(lineOf(calls).slice(1)).toEqual([`GET /bff/api/users/${ID}`, `DELETE /bff/api/users/${ID}`, `GET /bff/api/users/${ID}`]);
    read.release(json(200, user()));
    await waitFor(() => expect(calls).toHaveLength(8)); // the follow-up's other four reads were made and answered 200
    await settle();
    expect(screen.getByText(/This person was deleted on/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Restore person' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete person' })).toBeNull();
    expect(pageStatus().textContent).toBe('');
    expect(screen.queryByText(PERSON_DELETED_WHILE_OPEN)).toBeNull();
    expect(regionError()).toBeNull();
  });

  it('T1-3 (SD-5): a proposal was waiting; Delete, then Restore → it does not come back, neither while the follow-up read is out nor after that read fails', async () => {
    const read = held();
    const calls = stubFetch([empty(204), json(200, DELETED()), json(200, user()), read.reply]);
    const u = userEvent.setup();
    show(ALL, waitingView());
    expect(waiting()).toBeInTheDocument();
    await deleteIt(u);
    expect(waiting()).toBeNull();
    await restoreIt(u);
    await waitFor(() => expect(calls).toHaveLength(4));
    // The role parts are back on screen, so the group had somewhere to draw its rows.
    expect(screen.getByRole('button', { name: PICKER.save })).toBeInTheDocument();
    expect(waiting()).toBeNull();
    read.release(json(500, {}));
    await waitFor(() => expect(regionError()).toBeInTheDocument());
    expect(waiting()).toBeNull();
  });

  it('T1-4 (SD-4): a rename answered for someone switched off meanwhile → the chip, no Waiting group, and no role read', async () => {
    const calls = stubFetch([json(200, user({ display_name: 'Ada King', is_active: false }))]);
    const u = userEvent.setup();
    show(EDIT, waitingView());
    expect(waiting()).toBeInTheDocument();
    expect(chip()).toBeNull();
    await renameTo(u, 'Ada King');
    expect(await screen.findByRole('heading', { level: 1, name: 'Ada King' })).toBeInTheDocument();
    expect(chip()).toBeInTheDocument();
    expect(waiting()).toBeNull();
    await settle();
    expect(lineOf(calls)).toEqual([`PATCH /bff/api/users/${ID}`]);
  });

  it('T1-5 (SD-4): a rename answered for someone switched on meanwhile → exactly one follow-up read, then a role can be ticked; one refresh', async () => {
    const REFUSED_OFFERS = [offered(ROLE_A, 'Buyer', { refusal: 'user_role.subject_is_inactive' }), offered(ROLE_B, 'Finance', { refusal: 'user_role.subject_is_inactive' })];
    const KING = user({ display_name: 'Ada King' });
    const read = held();
    const calls = stubFetch([json(200, KING), read.reply, ...rereadOf().slice(1)]);
    const u = userEvent.setup();
    show(EDIT, view({ person: user({ is_active: false }), access: { offered: REFUSED_OFFERS, pending: [], page: page([]) } }));
    expect(chip()).toBeInTheDocument();
    await renameTo(u, 'Ada King');
    expect(await screen.findByRole('heading', { level: 1, name: 'Ada King' })).toBeInTheDocument();
    expect(chip()).toBeNull();
    await waitFor(() => expect(calls).toHaveLength(2));
    // Before the follow-up read lands the offers are still the ones read for a switched-off person.
    await u.click(screen.getByRole('checkbox', { name: /Buyer/ }));
    expect(screen.getByRole('checkbox', { name: /Buyer/ })).not.toBeChecked();
    read.release(json(200, KING));
    await waitFor(() => expect(calls).toHaveLength(6));
    await settle();
    await u.click(screen.getByRole('checkbox', { name: /Buyer/ }));
    expect(screen.getByRole('checkbox', { name: /Buyer/ })).toBeChecked();
    expect(lineOf(calls)).toEqual([
      `PATCH /bff/api/users/${ID}`,
      `GET /bff/api/users/${ID}`,
      `GET /bff/api/users/${ID}/offered-roles`,
      `GET /bff/api/role-grant-proposals?user=${ID}&status=pending`,
      'GET /bff/api/roles',
      'GET /bff/api/permissions',
    ]);
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });

  it('T1-5 (C1-6): the same rename, then the follow-up read answers 403 → the denied page, and still one refresh (the rename’s own)', async () => {
    stubFetch([json(200, user({ display_name: 'Ada King' })), later(60, () => problem(403, 'permission-denied'))]);
    const u = userEvent.setup();
    show(EDIT, view({ person: user({ is_active: false }) }));
    await renameTo(u, 'Ada King');
    expect(await screen.findByRole('heading', { level: 1, name: "You don't have access to people." })).toBeInTheDocument();
    await settle(100);
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });

  it('T1-6: Confirm refused and the re-read finds the person switched off → Not confirmed, the server sentence, focus on that heading, no Waiting group', async () => {
    const LAPSED = 'X-planted lapsed sentence';
    stubFetch([refused('role_grant_proposal.planted', LAPSED), ...rereadOf({ user: json(200, user({ is_active: false })) })]);
    const u = userEvent.setup();
    show(ALL, waitingView());
    await u.click(screen.getByRole('button', { name: 'Confirm' }));
    const heading = await screen.findByText('Not confirmed');
    expect(screen.getByText(LAPSED)).toBeInTheDocument();
    await waitFor(() => expect(heading).toHaveFocus());
    expect(chip()).toBeInTheDocument();
    expect(waiting()).toBeNull();
  });

  it('T1-7: an Older page asked before the person was switched off puts no rows back when it lands', async () => {
    const older = held();
    const calls = stubFetch([older.reply, json(200, user({ display_name: 'Ada King', is_active: false }))]);
    const u = userEvent.setup();
    show(EDIT, waitingView({}, { next_cursor: 'c2' }));
    await u.click(screen.getByRole('button', { name: 'Older' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    await renameTo(u, 'Ada King');
    expect(await screen.findByRole('heading', { level: 1, name: 'Ada King' })).toBeInTheDocument();
    expect(waiting()).toBeNull();
    older.release(json(200, page([FINANCE_PENDING], { previous_cursor: 'c1' })));
    await settle();
    expect(waiting()).toBeNull();
    expect(calls).toHaveLength(2);
  });

  it.each([
    ['a 500', () => json(500, {}), WENT_WRONG],
    [
      'no connection',
      () => {
        throw new TypeError('fetch failed');
      },
      COULD_NOT_REACH,
    ],
  ] as const)('T1-8 (SD-2): Restore, then the follow-up read fails (%s) → the region error; both its sentences are spoken; focus stays on the name', async (_kind, fail, heading) => {
    const read = held();
    const calls = stubFetch([json(200, user()), read.reply, fail]);
    const u = userEvent.setup();
    show(ALL, view({ person: DELETED() }));
    await restoreIt(u);
    await waitFor(() => expect(h1()).toHaveFocus());
    await waitFor(() => expect(calls).toHaveLength(2));
    read.release(json(200, user()));
    expect(await screen.findByRole('heading', { level: 2, name: heading })).toBeInTheDocument();
    expect(regionError()).toBeInTheDocument();
    expect(pageStatus().textContent).toBe(`${heading} ${PERSON_PAGE.rereadFailed}`);
    await settle(60);
    expect(h1()).toHaveFocus();
  });

  it('T1-8: Retry after that failure works → the error is gone, focus is on the name, and the failure is no longer in the status region', async () => {
    const calls = stubFetch([json(200, user()), json(500, {}), ...rereadOf({ user: json(200, user()) })]);
    const u = userEvent.setup();
    show(ALL, view({ person: DELETED() }));
    await restoreIt(u);
    await waitFor(() => expect(pageStatus().textContent).toBe(`${WENT_WRONG} ${PERSON_PAGE.rereadFailed}`));
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(regionError()).toBeNull());
    expect(calls).toHaveLength(7);
    await waitFor(() => expect(h1()).toHaveFocus());
    expect(pageStatus().textContent).toBe('');
  });

  it('T1-9: the follow-up read answers 401 → nothing is shown or spoken for it (the caller goes to sign-in)', async () => {
    const read = held();
    const calls = stubFetch([json(200, user()), read.reply]);
    const u = userEvent.setup();
    show(ALL, view({ person: DELETED() }));
    await restoreIt(u);
    await waitFor(() => expect(calls).toHaveLength(2));
    read.release(new Response(JSON.stringify({ type: 'urn:erp:bff:session-ended', title: 'x', status: 401 }), { status: 401, headers: { 'content-type': 'application/problem+json' } }));
    await settle();
    expect(regionError()).toBeNull();
    expect(screen.queryByText(COULD_NOT_REACH)).toBeNull();
    expect(pageStatus().textContent).toBe('');
  });

  it('T1-10: a failed follow-up read, then Delete, Restore and a good one → the region error is gone', async () => {
    const calls = stubFetch([json(200, user()), json(500, {}), empty(204), json(200, DELETED()), json(200, user()), ...rereadOf({ user: json(200, user()) })]);
    const u = userEvent.setup();
    show(ALL, view({ person: DELETED() }));
    await restoreIt(u);
    await waitFor(() => expect(regionError()).toBeInTheDocument());
    await deleteIt(u);
    await restoreIt(u);
    await waitFor(() => expect(calls).toHaveLength(10));
    await waitFor(() => expect(regionError()).toBeNull());
    expect(pageStatus().textContent).toBe('');
  });

  it('T1-10: Retry on that region error fails again → focus goes to the new error’s heading, as it does today', async () => {
    stubFetch([json(200, user()), json(500, {}), json(500, {})]);
    const u = userEvent.setup();
    show(ALL, view({ person: DELETED() }));
    await restoreIt(u);
    const first = await screen.findByRole('heading', { level: 2, name: WENT_WRONG });
    expect(first).not.toHaveFocus();
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(first.isConnected).toBe(false));
    await waitFor(() => expect(screen.getByRole('heading', { level: 2, name: WENT_WRONG })).toHaveFocus());
    await settle();
    expect(screen.getByRole('heading', { level: 2, name: WENT_WRONG })).toHaveFocus();
  });

  it('T1-11: a rename that leaves the person as they were (live, on) sends no role read, and a Save roles re-read asked before it is still shown', async () => {
    const read = held();
    const KING = user({ display_name: 'Ada King' });
    const calls = stubFetch([json(201, BUYER), read.reply, json(200, KING), ...rereadOf().slice(1)]);
    const u = userEvent.setup();
    show(EDIT);
    await giveBuyer(u);
    await waitFor(() => expect(calls).toHaveLength(2));
    await renameTo(u, 'Ada King');
    expect(await screen.findByRole('heading', { level: 1, name: 'Ada King' })).toBeInTheDocument();
    await settle();
    expect(lineOf(calls)).toEqual([`POST /bff/api/users/${ID}/roles`, `GET /bff/api/users/${ID}`, `PATCH /bff/api/users/${ID}`]);
    expect(screen.getByRole('checkbox', { name: /Buyer/ })).not.toBeChecked(); // given, but not yet re-read
    read.release(json(200, user({ display_name: 'Ada King', roles: [{ id: ROLE_A, name: 'Buyer' }] })));
    await waitFor(() => expect(screen.getByRole('checkbox', { name: /Buyer/ })).toBeChecked());
    expect(calls).toHaveLength(7);
  });

  it.each([
    ['answers the person live', () => json(200, user()), 8],
    ['fails', () => json(500, {}), 4],
  ] as const)('T1-13: Restore, then a Delete whose own read fails, then the older follow-up read %s → the delete’s error, its focus and Retry stay', async (_kind, answer, requests) => {
    const read = held();
    const calls = stubFetch([json(200, user()), read.reply, empty(204), json(500, {}), ...rereadOf().slice(1)]);
    const u = userEvent.setup();
    show(ALL, view({ person: DELETED() }));
    await restoreIt(u);
    await waitFor(() => expect(calls).toHaveLength(2));
    await deleteIt(u);
    const heading = await screen.findByRole('heading', { level: 2, name: WENT_WRONG });
    await waitFor(() => expect(heading).toHaveFocus());
    read.release(answer());
    await waitFor(() => expect(calls).toHaveLength(requests));
    await settle();
    expect(heading.isConnected).toBe(true);
    expect(heading).toHaveFocus();
    expect(regionError()).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });
});

// person-switch-design.md Revision 1 C2: switching an account off and on, with the role parts on screen.
describe('C2 — switching an account off and on, with the roles on the page', () => {
  const DELETED_AT = '2026-10-28T10:00:00Z';
  const EDIT: PersonPageGates = { ...ALL, edit: true };
  const FINANCE_PENDING = proposal(PROPOSAL_1, ROLE_B, 'Finance');
  const OFFERS = [offered(ROLE_A, 'Buyer'), offered(ROLE_B, 'Finance')];
  /** What the server offers for someone switched off: every role refused. */
  const REFUSED_OFFERS = [offered(ROLE_A, 'Buyer', { refusal: 'user_role.subject_is_inactive' }), offered(ROLE_B, 'Finance', { refusal: 'user_role.subject_is_inactive' })];
  const OFF_USER = () => user({ is_active: false });
  const waitingView = () => view({ access: { offered: OFFERS, pending: [FINANCE_PENDING], page: page([FINANCE_PENDING]) } });
  const offView = () => view({ person: OFF_USER(), access: { offered: REFUSED_OFFERS, pending: [], page: page([]) } });
  const OFF_SAID = "Ada Lovelace's account is switched off.";
  const ON_SAID = "Ada Lovelace's account is switched on. Give them a role so they can work.";
  const waiting = () => screen.queryByRole('heading', { name: 'Waiting for an owner' });
  const chip = () => screen.queryByText('Switched off');
  const regionError = () => screen.queryByText(PERSON_PAGE.rereadFailed, { selector: 'p' });
  const settle = (ms = 40) => new Promise((r) => setTimeout(r, ms));
  const lineOf = (calls: ReturnType<typeof stubFetch>) => calls.map((c) => `${c.method} ${c.url}`);
  const FOLLOW_UP = [
    `GET /bff/api/users/${ID}`,
    `GET /bff/api/users/${ID}/offered-roles`,
    `GET /bff/api/role-grant-proposals?user=${ID}&status=pending`,
    'GET /bff/api/roles',
    'GET /bff/api/permissions',
  ];
  const press = async (u: ReturnType<typeof userEvent.setup>, name: string) => {
    await u.click(screen.getByRole('button', { name }));
    await u.click(within(screen.getByRole('dialog')).getByRole('button', { name }));
  };
  const switchOff = async (u: ReturnType<typeof userEvent.setup>) => {
    await press(u, 'Switch off account');
    expect(await screen.findByText(OFF_SAID)).toBeInTheDocument();
  };
  const switchOn = async (u: ReturnType<typeof userEvent.setup>) => {
    await press(u, 'Switch on account');
    expect(await screen.findByText(ON_SAID)).toBeInTheDocument();
  };

  it('T2-9: switch off with a proposal waiting → the chip, the picker’s one banner, no Waiting group, the Name field still there, and no role read', async () => {
    const calls = stubFetch([json(200, OFF_USER())]);
    const u = userEvent.setup();
    show(EDIT, waitingView());
    expect(waiting()).toBeInTheDocument();
    expect(chip()).toBeNull();
    await switchOff(u);
    expect(chip()).toBeInTheDocument();
    expect(screen.getByText(PICKER.inactiveBanner)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: PICKER.save })).toBeNull();
    expect(waiting()).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Name' })).toBeInTheDocument();
    await settle();
    expect(lineOf(calls)).toEqual([`PATCH /bff/api/users/${ID}`]);
  });

  it('T2-10: switch on, with every offer refused → exactly one follow-up read, then a role can be ticked', async () => {
    const calls = stubFetch([json(200, user()), ...rereadOf({ user: json(200, user()) })]);
    const u = userEvent.setup();
    show(EDIT, offView());
    await switchOn(u);
    expect(chip()).toBeNull();
    await waitFor(() => expect(calls).toHaveLength(6));
    await settle();
    await u.click(screen.getByRole('checkbox', { name: /Buyer/ }));
    expect(screen.getByRole('checkbox', { name: /Buyer/ })).toBeChecked();
    expect(lineOf(calls)).toEqual([`PATCH /bff/api/users/${ID}`, ...FOLLOW_UP]);
  });

  // FE-R25: the message asked for a role; a role is what the person has just been given.
  it('switch on, then Save roles gives one → "Give them a role" goes, and the picker says what was given', async () => {
    stubFetch([json(200, user()), ...rereadOf({ user: json(200, user()) }), json(201, BUYER), ...rereadOf()]);
    const u = userEvent.setup();
    show(EDIT, offView());
    await switchOn(u);
    expect(screen.getByRole('button', { name: 'Give a role' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('checkbox', { name: /Buyer/ })).toBeEnabled());
    await settle();
    expect(screen.getByText(ON_SAID)).toBeInTheDocument();
    await giveBuyer(u);
    expect(await screen.findByText('Given: Buyer.')).toBeInTheDocument();
    expect(screen.queryByText(/Give them a role/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Give a role' })).toBeNull();
    await waitFor(() => expect(screen.getByRole('button', { name: PICKER.save })).toHaveFocus());
  });

  it('switch on, then a refused give → the message stays: they still hold no role', async () => {
    stubFetch([json(200, user()), ...rereadOf({ user: json(200, user()) }), refused('user_role.planted', 'X-planted give sentence'), ...rereadOf({ user: json(200, user()) })]);
    const u = userEvent.setup();
    show(EDIT, offView());
    await switchOn(u);
    await settle();
    await giveBuyer(u);
    expect(await screen.findByText('X-planted give sentence')).toBeInTheDocument();
    expect(screen.getByText(ON_SAID)).toBeInTheDocument();
  });

  it('T2-10: switch on without role.assign or role.view → no follow-up read', async () => {
    const calls = stubFetch([json(200, user())]);
    const u = userEvent.setup();
    show({ delete: false, assign: false, view: false, confirm: false, edit: true }, view({ person: OFF_USER(), access: null, catalogue: null }));
    await switchOn(u);
    expect(screen.queryByRole('button', { name: 'Give a role' })).toBeNull();
    await settle();
    expect(lineOf(calls)).toEqual([`PATCH /bff/api/users/${ID}`]);
  });

  it('T2-11: switch on, then off while the follow-up read is out → its older "on" answer is not put back', async () => {
    const read = held();
    const calls = stubFetch([json(200, user()), read.reply, json(200, OFF_USER()), ...rereadOf().slice(1)]);
    const u = userEvent.setup();
    show(EDIT, offView());
    await switchOn(u);
    await waitFor(() => expect(calls).toHaveLength(2));
    await switchOff(u);
    expect(chip()).toBeInTheDocument();
    read.release(json(200, user()));
    await waitFor(() => expect(calls).toHaveLength(7)); // the follow-up's other four reads were made and answered 200
    await settle();
    expect(chip()).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Switch on account' })).toBeInTheDocument();
    expect(regionError()).toBeNull();
  });

  it('T2-11: a proposal was waiting; off, then on → it does not come back, neither while the follow-up read is out nor after that read fails', async () => {
    const read = held();
    const calls = stubFetch([json(200, OFF_USER()), json(200, user()), read.reply]);
    const u = userEvent.setup();
    show(EDIT, waitingView());
    expect(waiting()).toBeInTheDocument();
    await switchOff(u);
    await switchOn(u);
    await waitFor(() => expect(calls).toHaveLength(3));
    // The picker is back on screen, so the group had somewhere to draw its rows.
    expect(screen.getByRole('button', { name: PICKER.save })).toBeInTheDocument();
    expect(waiting()).toBeNull();
    read.release(json(500, {}));
    await waitFor(() => expect(regionError()).toBeInTheDocument());
    expect(waiting()).toBeNull();
  });

  it('T2-12: give a role, switch off, switch on → nothing of the old picker is left: no Given chip, no "Given" sentence, nothing ticked', async () => {
    const read = held();
    const calls = stubFetch([json(201, BUYER), ...rereadOf(), json(200, OFF_USER()), json(200, user()), read.reply, ...rereadOf().slice(1)]);
    const u = userEvent.setup();
    show(EDIT);
    await giveBuyer(u);
    expect(await screen.findByText('Given: Buyer.')).toBeInTheDocument();
    expect(await screen.findByText(PICKER.given)).toBeInTheDocument();
    const nothingLeft = () => {
      expect(screen.getByRole('button', { name: PICKER.save })).toBeInTheDocument();
      expect(screen.queryByText(PICKER.given)).toBeNull();
      expect(screen.queryByText('Given: Buyer.')).toBeNull();
      for (const box of screen.getAllByRole('checkbox')) expect(box).not.toBeChecked();
    };
    await switchOff(u);
    await switchOn(u);
    await waitFor(() => expect(calls).toHaveLength(9));
    nothingLeft();
    read.release(json(200, user()));
    await waitFor(() => expect(calls).toHaveLength(13));
    await settle();
    nothingLeft();
  });

  it('T2-12b: a give refused because someone else switched the person off, then switch on → the refusal and the tick do not come back', async () => {
    const MSG = "This person's account is not active, so they can't be given a role.";
    const calls = stubFetch([
      refused('user_role.subject_is_inactive', MSG),
      ...rereadOf({ user: json(200, OFF_USER()), offered: json(200, page(REFUSED_OFFERS)) }),
      json(200, user()),
      ...rereadOf({ user: json(200, user()) }),
    ]);
    const u = userEvent.setup();
    show(EDIT);
    await giveBuyer(u);
    await waitFor(() => expect(chip()).toBeInTheDocument());
    await switchOn(u);
    await waitFor(() => expect(calls).toHaveLength(12));
    await settle();
    expect(screen.getByRole('button', { name: PICKER.save })).toBeInTheDocument();
    expect(screen.queryByText('Not given: Buyer')).toBeNull();
    expect(screen.queryByText(MSG)).toBeNull();
    for (const box of screen.getAllByRole('checkbox')) expect(box).not.toBeChecked();
  });

  it('T2-13: the router cache is refreshed exactly once per switch, with its sentence on screen; never on a refusal', async () => {
    const u = userEvent.setup();
    for (const [name, initial, answered, said] of [
      ['Switch off account', view(), OFF_USER(), OFF_SAID],
      ['Switch on account', offView(), user(), ON_SAID],
    ] as const) {
      const atRefresh: string[] = [];
      nav.refresh.mockImplementation(() => {
        atRefresh.push(screen.queryByText(said)?.textContent ?? '(no message)');
      });
      stubFetch([json(200, answered), ...rereadOf({ user: json(200, answered) })]);
      const v = show(EDIT, initial);
      await press(u, name);
      expect(await screen.findByText(said)).toBeInTheDocument();
      await settle();
      expect(atRefresh).toEqual([said]);
      v.unmount();
      nav.refresh.mockReset();

      stubFetch([refused('app_user.planted', 'X-planted refusal.')]);
      const w = show(EDIT, initial);
      await press(u, name);
      expect(await screen.findByText('X-planted refusal.')).toBeInTheDocument();
      await settle();
      expect(nav.refresh).not.toHaveBeenCalled();
      w.unmount();
    }
  });

  it('T2-13 (R-13b for a switch): switch on, then the follow-up read answers 403 later or at once → exactly 1 refresh in both orders', async () => {
    const u = userEvent.setup();
    for (const replies of [
      [later(5, () => json(200, user())), later(60, () => problem(403, 'permission-denied'))],
      [json(200, user()), problem(403, 'permission-denied')],
    ] as const) {
      stubFetch([...replies]);
      const v = show(EDIT, offView());
      await press(u, 'Switch on account');
      expect(await screen.findByRole('heading', { level: 1, name: "You don't have access to people." })).toBeInTheDocument();
      await settle(100);
      expect(nav.refresh).toHaveBeenCalledTimes(1);
      v.unmount();
      nav.refresh.mockClear();
    }
  });

  it('T2-14 (red L-1): a switch-on answered after the page committed the person’s deletion → "is switched on." with no "Give them a role", and the page stays deleted', async () => {
    const retry = held();
    const patch = held();
    const calls = stubFetch([json(200, OFF_USER()), json(500, {}), retry.reply, patch.reply, ...rereadOf().slice(1)]);
    const u = userEvent.setup();
    show(EDIT, view({ person: user({ is_active: false, archived_at: DELETED_AT }) }));
    await press(u, 'Restore person');
    await waitFor(() => expect(regionError()).toBeInTheDocument());
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(calls).toHaveLength(3));
    await press(u, 'Switch on account');
    await waitFor(() => expect(calls).toHaveLength(4));
    expect(lineOf(calls).slice(2)).toEqual([`GET /bff/api/users/${ID}`, `PATCH /bff/api/users/${ID}`]);
    retry.release(json(200, user({ is_active: false, archived_at: DELETED_AT })));
    expect(await screen.findByText(/This person was deleted on/)).toBeInTheDocument();
    patch.release(json(200, user()));
    expect(await screen.findByText("Ada Lovelace's account is switched on.")).toBeInTheDocument();
    await settle();
    expect(screen.queryByText(/Give them a role/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Give a role' })).toBeNull();
    expect(screen.getByText(/This person was deleted on/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Switch o(n|ff) account$/ })).toBeNull();
  });
});
