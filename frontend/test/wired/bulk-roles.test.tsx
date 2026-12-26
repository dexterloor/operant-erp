import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => nav, usePathname: () => '/admin/users' }));
import { UsersList } from '@/app/(app)/admin/users/UsersList';
import listStyles from '@/app/(app)/Lists.module.css';
import bulkStyles from '@/components/bulk/Bulk.module.css';
import { COULD_NOT_REACH, REFUSED_WITHOUT_MESSAGE, WENT_WRONG } from '@/copy/headings';
import { REFUSAL } from '@/lib/api/roles';
import type { User } from '@/lib/api/users';
import { bulkMaxIds } from '@/lib/bff/surface';
import { VIEWER_ID, json, offered, page, problem, refused, renderWired, stubFetch, user, type Recorded, type Reply } from './harness';

// Give one role to several people from the Users list. Every answer is released by hand, so what is on screen while a request
// is open is asserted, not inferred.

afterEach(() => {
  vi.unstubAllGlobals();
  nav.replace.mockReset();
  nav.refresh.mockReset();
});

const idOf = (n: number) => `a1b2c3d4-0000-4000-8000-${String(n).padStart(12, '0')}`;
const BUYER = { id: idOf(901), name: 'Buyer' };
const SALES = { id: idOf(902), name: 'Sales rep' };
const VIEWER = { id: idOf(903), name: 'Viewer' };
const FINANCE = { id: idOf(904), name: 'Finance' };
const person = (n: number, over: Partial<User> = {}) => user({ id: idOf(n), email: `p${n}@example.test`, display_name: `Person ${n}`, roles: [BUYER], ...over });
const ME = user({ id: VIEWER_ID, email: 'me@example.test', display_name: 'Me Myself' });
const PEOPLE = [ME, person(1), person(2), person(3)];
const ROLES = [offered(VIEWER.id, VIEWER.name), offered(FINANCE.id, FINANCE.name)];

function server() {
  const open: { req: Recorded; resolve: (r: Response) => void }[] = [];
  const reply: Reply = (req) => new Promise<Response>((resolve) => open.push({ req, resolve }));
  const calls = stubFetch(Array.from({ length: 40 }, () => reply));
  const answer = async (r: Response) => {
    await vi.waitFor(() => expect(open.length).toBeGreaterThan(0));
    const { req, resolve } = open.shift()!;
    await act(async () => {
      resolve(r);
      await new Promise((t) => setTimeout(t, 30));
    });
    return req;
  };
  return {
    calls,
    open,
    answer,
    roles: (roles: unknown[] = ROLES) => answer(json(200, page(roles))),
    done: (requested: number, applied = requested, margin_exposure = false) => answer(json(200, { requested, applied, margin_exposure })),
    people: (users: User[] = PEOPLE) => answer(json(200, page(users))),
    fail: () => answer(json(504, {})),
  };
}

const show = (users: User[] = PEOPLE, canGiveRoles = true) => renderWired(<UsersList initial={{ kind: 'ok', users }} viewerId={VIEWER_ID} canGiveRoles={canGiveRoles} />);
const box = (n: number) => screen.getByRole('checkbox', { name: `Select Person ${n}, p${n}@example.test` });
const allBox = () => screen.getByRole('checkbox', { name: 'Select every row on this page' });
const bar = () => document.querySelector<HTMLElement>('section[aria-label="Actions for the selected rows"]');
const giveARole = () => within(bar()!).getByRole('button', { name: 'Give a role' });
const dialog = () => screen.getByRole('dialog');
const button = (name: string) => within(dialog()).getByRole('button', { name });
const radio = (name: string) => within(dialog()).getByRole('radio', { name });
const h1 = () => screen.getByRole('heading', { level: 1 });
/** The after-message: the region that comes after the list's own and isn't the export's. */
const after = () => [...document.querySelectorAll<HTMLElement>('section > div > [role="status"]')].find((el) => !el.closest(`.${listStyles.toolbar}`))!;
const said = (text: string) => waitFor(() => expect(after().textContent).toBe(text));
const warned = (text: string) => waitFor(() => expect(within(dialog()).getByRole('status').textContent).toBe(text));
/** The people the dialog names, as written. */
const named = () => [...within(dialog()).getByRole('group', { name: 'People selected' }).querySelectorAll('li')].map((li) => li.textContent);
const sent = (req: Recorded) => JSON.parse(req.body!) as { role_id: string; user_ids: string[] };
const key = (req: Recorded) => req.headers.get('idempotency-key');
const setup = () => userEvent.setup();
type U = ReturnType<typeof setup>;
/** Ticks people 1 to `n`, opens the dialog and answers its read. */
async function opened(u: U, srv: ReturnType<typeof server>, n = 3, roles: unknown[] = ROLES) {
  for (let i = 1; i <= n; i += 1) await u.click(box(i));
  await u.click(giveARole());
  await srv.roles(roles);
}
const give = async (u: U, role?: string) => {
  if (role !== undefined) await u.click(radio(role));
  await u.click(button('Give role'));
};

const REMAINDER =
  "Anyone not given it wasn't changed: they may already have this role, have one that conflicts with it, have an open proposal for it, or be switched off or deleted. Nobody can give themselves a role.";
const EARLIER = "An earlier try may have gone through. Cancel to see each person's roles as they are now.";
const FORBIDDEN = 'This needs the Give and take away roles permission, which you no longer have. Your workspace administrator can grant it.';

describe('Users — who can be ticked', () => {
  it('without the permission: no checkbox, no space kept, no second message region, and the same columns', () => {
    show(PEOPLE, false);
    expect(screen.queryAllByRole('checkbox')).toEqual([]);
    expect(document.querySelector(`.${listStyles.bulkSpace}, .${listStyles.bulkNoSpace}`)).toBeNull();
    expect(after()).toBeUndefined();
    expect([...document.querySelectorAll('thead tr > *')].map((c) => c.textContent)).toEqual(['Name', 'Email', 'Roles', 'Status']);
  });

  it('the Archived view has no checkbox and no bar, and the ticks don’t come back with the live view', async () => {
    const srv = server();
    const u = setup();
    show();
    await u.click(box(1));
    expect(bar()).toHaveTextContent('1 selected');
    await u.click(screen.getByRole('button', { name: 'Archived' }));
    await srv.people([person(9, { archived_at: '2026-11-02T10:00:00Z', roles: [] })]);
    expect(screen.queryAllByRole('checkbox')).toEqual([]);
    expect(bar()).toBeNull();
    expect(document.querySelector(`.${listStyles.bulkSpace}`)).toBeNull();
    await u.click(screen.getByRole('button', { name: 'Archived' }));
    await srv.people();
    expect(box(1)).not.toBeChecked();
    expect(bar()).toBeNull();
  });

  it('over the served limit, and with nobody ticked who could be given one, the button says why and asks nothing', async () => {
    const srv = server();
    const u = setup();
    const { unmount } = show(Array.from({ length: bulkMaxIds() + 1 }, (_, i) => person(i + 1)));
    fireEvent.click(allBox());
    expect(giveARole()).toHaveAccessibleDescription(`You can give a role to up to ${bulkMaxIds()} people at a time.`);
    await u.click(giveARole());
    expect(screen.queryByRole('dialog')).toBeNull();
    unmount();
    show([ME, person(1, { is_active: false })]);
    await u.click(allBox());
    expect(giveARole()).toHaveAccessibleDescription("A role can't be given to yourself or to someone who is switched off. Select someone else.");
    await u.click(giveARole());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(srv.calls).toEqual([]);
  });
});

describe('Give a role — the dialog', () => {
  it('asks about the best person on the whole list, ticked or hidden by the search; starts on Cancel with nothing chosen', async () => {
    const srv = server();
    const u = setup();
    show([ME, person(1), person(2, { is_active: false, roles: [] }), user({ id: idOf(7), email: 'zoe@example.test', display_name: 'Zoe', roles: [] })]);
    await u.type(screen.getByRole('searchbox'), 'p');
    await u.click(box(1));
    await u.click(giveARole());
    expect(dialog()).toHaveAccessibleName('Give a role to 1 person');
    expect(button('Cancel')).toHaveFocus();
    expect(button('Give role')).toHaveAttribute('aria-busy', 'true');
    expect(dialog()).toHaveTextContent('Loading…');
    expect((await srv.roles()).url).toBe(`/bff/api/users/${idOf(7)}/offered-roles`);
    expect(within(dialog()).getByRole('group', { name: 'Role' })).toBeInTheDocument();
    expect(within(dialog()).getAllByRole('radio').filter((r) => (r as HTMLInputElement).checked)).toEqual([]);
    await give(u);
    expect(radio('Viewer')).toHaveFocus();
    expect(radio('Viewer')).toHaveAccessibleDescription('Choose a role.');
    expect(srv.calls).toHaveLength(1);
  });

  it('says how many of the people ticked will be left out: the viewer and anyone switched off', async () => {
    const srv = server();
    const u = setup();
    show([ME, person(1), person(2, { is_active: false })]);
    await u.click(allBox());
    await u.click(giveARole());
    await srv.roles();
    expect(dialog()).toHaveAccessibleName('Give a role to 3 people');
    expect(dialog()).toHaveAccessibleDescription(
      "Choose one role. People keep the roles they already have, and anyone who can't be given this one is left out. You can take a role away later on each person's page. You can't give a role to yourself or to someone who is switched off, so 2 of the people selected will be left out.",
    );
    // Sent all the same, so "3 people" and "of 3" agree.
    await give(u, 'Viewer');
    expect(sent(await srv.done(3, 1)).user_ids).toEqual([VIEWER_ID, idOf(1), idOf(2)]);
  });

  it('names the people ticked, with their emails, and marks the ones left out; the list is a keyboard stop', async () => {
    const srv = server();
    const u = setup();
    show([ME, person(1), person(2, { is_active: false }), person(3, { display_name: 'Person 1' })]);
    await u.click(box(1));
    await u.click(box(2));
    await u.click(screen.getByRole('checkbox', { name: 'Select Me Myself, me@example.test' }));
    await u.click(giveARole());
    // Before the roles are read, and after.
    const all = ['Me Myself, me@example.test (will be left out)', 'Person 1, p1@example.test', 'Person 2, p2@example.test (will be left out)'];
    expect(named()).toEqual(all);
    await srv.roles();
    expect(named()).toEqual(all);
    expect(button('Cancel')).toHaveFocus();
    await u.tab({ shift: true });
    await u.tab({ shift: true });
    expect(within(dialog()).getByRole('group', { name: 'People selected' })).toHaveFocus();
  });

  it('a role that can’t be given this way can’t be chosen and says why; one that is only about the person asked about can', async () => {
    const srv = server();
    const u = setup();
    show();
    await opened(u, srv, 1, [
      offered(idOf(11), 'Admin', { requires_owner_confirmation: true }),
      offered(idOf(12), 'Owner', { refusal: REFUSAL.markerNeedsOwner }),
      offered(idOf(13), 'Custom', { refusal: REFUSAL.exceedsActorPermissions }),
      offered(BUYER.id, BUYER.name, { refusal: REFUSAL.alreadyHeld }),
      offered(SALES.id, SALES.name, { refusal: REFUSAL.separationOfDuty, conflicts_with: [{ role: BUYER, sod_row: 'SoD-1' }] }),
    ]);
    const why = {
      Admin: "Needs an owner's confirmation, so it can't be given to several people at once. You can propose it on each person's page.",
      Owner: 'Only an owner can give someone this role, because it makes them an owner.',
      Custom: "This role includes permissions you don't have yourself, so you can't give it to anyone. Ask an owner, or someone who holds all of its permissions.",
    };
    for (const [name, reason] of Object.entries(why)) {
      expect(radio(name)).toHaveAttribute('aria-disabled', 'true');
      expect(radio(name)).toHaveAccessibleDescription(reason);
      expect(within(dialog()).getByText(name)).toHaveClass(bulkStyles.roleUnavailable!);
      await u.click(radio(name));
      expect(radio(name)).not.toBeChecked();
    }
    for (const name of ['Buyer', 'Sales rep']) {
      expect(radio(name)).not.toHaveAttribute('aria-disabled');
      expect(within(dialog()).getByText(name)).not.toHaveClass(bulkStyles.roleUnavailable!);
      await u.click(radio(name));
      expect(radio(name)).toBeChecked();
    }
    await u.click(radio('Admin'));
    expect(radio('Sales rep')).toBeChecked();
    expect(srv.calls).toHaveLength(1);
  });

  it('warns before sending when somebody has the role or a conflicting one, and when somebody could see both prices', async () => {
    const srv = server();
    const u = setup();
    // Person 2 is switched off, so what they hold counts for nothing.
    show([ME, person(1), person(2, { is_active: false, roles: [SALES] })]);
    await u.click(allBox());
    await u.click(giveARole());
    await srv.roles([
      offered(VIEWER.id, 'Viewer', { conflicts_with: [{ role: SALES, sod_row: 'SoD-1' }], margin_exposure_with: [SALES] }),
      offered(FINANCE.id, 'Finance', { margin_exposure_with: [BUYER] }),
      offered(BUYER.id, 'Buyer', { refusal: REFUSAL.alreadyHeld }),
    ]);
    await u.click(radio('Buyer'));
    await warned('Some of the people selected already have Buyer or a role that conflicts with it, and may be left out.');
    await u.click(radio('Finance'));
    await warned('With Finance as well, at least one person selected could see both what goods are bought for and what they are sold for.');
    await u.click(radio('Viewer'));
    await warned('');
    // A warning, never a block.
    await give(u, 'Finance');
    expect(sent(await srv.done(3)).role_id).toBe(FINANCE.id);
  });

  it('while another view is being read, the button waits', async () => {
    const srv = server();
    const u = setup();
    show();
    await u.click(box(1));
    await u.click(screen.getByRole('button', { name: 'Archived' }));
    expect(giveARole()).toHaveAttribute('aria-busy', 'true');
    await u.click(giveARole());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(srv.open).toHaveLength(1);
    await srv.people([]);
    expect(bar()).toBeNull();
  });

  it('says when the roles have loaded, unseen, until one is chosen', async () => {
    const srv = server();
    const u = setup();
    show();
    await u.click(box(1));
    await u.click(giveARole());
    await warned('');
    await srv.roles();
    await warned('Choose a role.');
    expect(within(dialog()).getByRole('status')).toHaveClass('visually-hidden');
    await u.click(radio('Viewer'));
    await warned('');
    expect(within(dialog()).getByRole('status')).not.toHaveClass('visually-hidden');
  });

  it('every role blocked: the reasons, with Cancel only, and nobody is told to choose', async () => {
    const srv = server();
    const u = setup();
    show();
    await opened(u, srv, 1, [offered(idOf(11), 'Admin', { requires_owner_confirmation: true }), offered(idOf(12), 'Owner', { refusal: REFUSAL.markerNeedsOwner })]);
    expect(within(dialog()).getAllByRole('radio')).toHaveLength(2);
    expect(within(dialog()).getAllByRole('button').map((b) => b.textContent)).toEqual(['Cancel']);
    await warned('');
  });

  it('no roles at all: says so, with Cancel only', async () => {
    const srv = server();
    const u = setup();
    show();
    await opened(u, srv, 1, []);
    expect(dialog()).toHaveTextContent('There are no roles to give.');
    expect(within(dialog()).getAllByRole('button').map((b) => b.textContent)).toEqual(['Cancel']);
    await u.click(button('Cancel'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(bar()).toHaveTextContent('1 selected');
    await waitFor(() => expect(giveARole()).toHaveFocus());
    expect(srv.open).toEqual([]);
    expect(nav.refresh).not.toHaveBeenCalled();
  });
});

describe('Give a role — the roles can’t be read', () => {
  it('a person deleted since the list was read: another is asked about; no answer: the same one again', async () => {
    const srv = server();
    const u = setup();
    show();
    await u.click(box(3));
    await u.click(giveARole());
    const asked = [(await srv.roles([offered(VIEWER.id, 'Viewer', { refusal: REFUSAL.subjectIsDeleted })])).url];
    expect(within(dialog()).getByText(WENT_WRONG)).toHaveFocus();
    expect(dialog()).toHaveTextContent("The roles couldn't be loaded.");
    expect(within(dialog()).queryByRole('radio')).toBeNull();
    expect(within(dialog()).queryByRole('button', { name: 'Give role' })).toBeNull();
    await u.click(button('Try again'));
    expect(button('Try again')).toHaveAttribute('aria-busy', 'true');
    asked.push((await srv.fail()).url);
    await u.click(button('Try again'));
    asked.push((await srv.roles()).url);
    expect(asked).toEqual([1, 2, 2].map((n) => `/bff/api/users/${idOf(n)}/offered-roles`));
    expect(within(dialog()).queryByText(WENT_WRONG)).toBeNull();
    expect(button('Cancel')).toHaveFocus();
    expect(radio('Viewer')).toBeInTheDocument();
  });

  it('a 403: says which permission is gone, with Cancel only', async () => {
    const srv = server();
    const u = setup();
    show();
    await u.click(box(1));
    await u.click(giveARole());
    await srv.answer(problem(403, 'permission-denied'));
    expect(within(dialog()).getByText('Permission needed')).toHaveFocus();
    expect(dialog()).toHaveTextContent(FORBIDDEN);
    expect(within(dialog()).getAllByRole('button').map((b) => b.textContent)).toEqual(['Cancel']);
  });
});

describe('Give a role — the result', () => {
  const run = async (requested: number, applied: number, margin = false) => {
    const srv = server();
    const u = setup();
    show();
    await opened(u, srv, requested);
    await give(u, 'Viewer');
    const req = await srv.done(requested, applied, margin);
    return { srv, u, req };
  };

  it('everybody: closes, focuses the heading, says how many, reads the list again and refreshes the page once', async () => {
    const { srv, req } = await run(3, 3);
    expect([req.method, req.url, sent(req)]).toEqual(['POST', '/bff/api/bulk/role-assignments', { role_id: VIEWER.id, user_ids: [1, 2, 3].map(idOf) }]);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(bar()).toBeNull();
    expect(h1()).toHaveFocus();
    await said('3 of 3 given Viewer.');
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    expect((await srv.people([ME, person(1, { roles: [BUYER, VIEWER] })])).url).toBe('/bff/api/users');
    expect(screen.getByText('Buyer and Viewer')).toBeInTheDocument();
    await said('3 of 3 given Viewer.');
    expect(srv.open).toEqual([]);
  });

  it('the heading takes focus as the dialog goes, before the message is written', async () => {
    const srv = server();
    const u = setup();
    show();
    await opened(u, srv, 1);
    await give(u, 'Viewer');
    // Runs straight after the press's own code, before any timer: the dialog's own return of focus is on one, and comes later.
    const gone: { focus: Element | null; message: string }[] = [];
    const watch = new MutationObserver(() => {
      if (screen.queryByRole('dialog') === null) gone.push({ focus: document.activeElement, message: after().textContent ?? '' });
    });
    watch.observe(document.body, { childList: true });
    await srv.done(1);
    await said('1 of 1 given Viewer.');
    watch.disconnect();
    expect(gone[0]).toEqual({ focus: h1(), message: '' });
    expect(h1()).toHaveFocus();
  });

  it('some: why the others weren’t, without saying who', async () => {
    await run(3, 1);
    await said(`1 of 3 given Viewer. ${REMAINDER}`);
  });

  it('nobody: no price sentence, and nothing to refresh', async () => {
    const { srv } = await run(2, 0, true);
    await said(`0 of 2 given Viewer. ${REMAINDER}`);
    expect(nav.refresh).not.toHaveBeenCalled();
    expect((await srv.people()).method).toBe('GET');
  });

  it('a role that shows both prices by itself is said', async () => {
    await run(2, 2, true);
    await said('2 of 2 given Viewer. People with this role can see both what goods are bought for and what they are sold for, so they can work out the margin on them.');
  });

  it('the message stays when the list can’t be read again, and through a look at Archived', async () => {
    const { srv, u } = await run(1, 1);
    await srv.fail();
    await said('1 of 1 given Viewer.');
    expect(screen.getByText(WENT_WRONG, { selector: 'p' })).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Archived' }));
    await srv.people([]);
    await said('1 of 1 given Viewer.');
  });
});

describe('Give a role — it wasn’t given', () => {
  it('a refusal: the server’s sentence; the roles and ticks stay, another role has another key, the same one its own', async () => {
    const srv = server();
    const u = setup();
    show();
    await opened(u, srv);
    await give(u, 'Viewer');
    const a = await srv.answer(refused('bulk.contention', 'Some of these records were being changed. Nothing was done; try again.'));
    expect(within(dialog()).getByText('Not given: Viewer')).toHaveFocus();
    expect(dialog()).toHaveTextContent('Some of these records were being changed. Nothing was done; try again.');
    expect(radio('Viewer')).toBeChecked();
    await give(u, 'Finance');
    const b = await srv.answer(problem(409, 'idempotency-key-conflict'));
    expect(within(dialog()).getByText('Not given: Finance')).toHaveFocus();
    expect(dialog()).toHaveTextContent(REFUSED_WITHOUT_MESSAGE);
    await give(u, 'Viewer');
    const c = await srv.answer(problem(403, 'permission-denied'));
    expect(within(dialog()).getByText('Not given: Viewer')).toHaveFocus();
    expect(dialog()).toHaveTextContent(FORBIDDEN);
    expect(key(c)).toBe(key(a));
    expect(key(b)).not.toBe(key(a));
    // Nothing was given, so Cancel only closes.
    await u.click(button('Cancel'));
    expect(bar()).toHaveTextContent('3 selected');
    expect(srv.open).toEqual([]);
    expect(nav.refresh).not.toHaveBeenCalled();
  });

  it('while it is being sent: no Cancel, Escape and a second press do nothing, and the role can’t be changed', async () => {
    const srv = server();
    const u = setup();
    show();
    await opened(u, srv, 1);
    await give(u, 'Viewer');
    expect(within(dialog()).queryByRole('button', { name: 'Cancel' })).toBeNull();
    await u.keyboard('{Escape}');
    await u.click(button('Give role'));
    await u.click(radio('Finance'));
    expect(radio('Viewer')).toBeChecked();
    expect(srv.open).toHaveLength(1);
    await srv.done(1);
    await said('1 of 1 given Viewer.');
  });

  it('the sign-in ended: nothing is said here', async () => {
    const srv = server();
    const u = setup();
    show();
    await opened(u, srv, 1);
    await give(u, 'Viewer');
    await srv.answer(new Response(JSON.stringify({ type: 'urn:erp:bff:session-ended' }), { status: 401, headers: { 'content-type': 'application/problem+json' } }));
    expect(dialog()).not.toHaveTextContent('Not given');
    expect(dialog()).not.toHaveTextContent("We can't tell");
  });

  it('a key past its day: closes, says it was already sent, and reads everything again', async () => {
    const srv = server();
    const u = setup();
    show();
    await opened(u, srv, 1);
    await give(u, 'Viewer');
    await srv.fail();
    await give(u);
    await srv.answer(problem(422, 'validation-failed', { errors: [{ pointer: '#Idempotency-Key', code: 'key_expired', message: 'x' }] }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent('Already sent');
    expect(h1()).toHaveFocus();
    expect((await srv.people()).url).toBe('/bff/api/users');
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });
});

describe('Give a role — no answer', () => {
  const lost = async (n = 3) => {
    const srv = server();
    const u = setup();
    show();
    await opened(u, srv, n);
    await give(u, 'Viewer');
    const first = await srv.fail();
    return { srv, u, first };
  };

  it('says so and takes the roles away; the same press sends the same request and shows the first result', async () => {
    const { srv, u, first } = await lost();
    expect(within(dialog()).getByText(WENT_WRONG)).toHaveFocus();
    expect(dialog()).toHaveTextContent("We can't tell whether these people were given Viewer. Press Give role to try again: if they were, you'll see the result.");
    expect(within(dialog()).queryByRole('radio')).toBeNull();
    expect(dialog()).not.toHaveTextContent('Choose one role');
    expect(named()).toEqual([1, 2, 3].map((n) => `Person ${n}, p${n}@example.test`));
    await give(u);
    const again = await srv.done(3, 2);
    expect(sent(again)).toEqual(sent(first));
    expect(key(again)).toBe(key(first));
    await said(`2 of 3 given Viewer. ${REMAINDER}`);
  });

  it('then a refusal or a lost permission: never "Not given", and the role stays fixed; Cancel reads everything again and says it isn’t known', async () => {
    const { srv, u, first } = await lost();
    for (const [answer, sentence] of [
      [problem(403, 'permission-denied'), FORBIDDEN],
      [refused('user_role.actor_is_inactive', "Your account is not active, so you can't change anyone's roles."), "Your account is not active, so you can't change anyone's roles."],
    ] as const) {
      await give(u);
      expect(key(await srv.answer(answer))).toBe(key(first));
      expect(within(dialog()).getByText("We can't tell whether Viewer was given")).toHaveFocus();
      expect(dialog()).toHaveTextContent(sentence);
      expect(dialog()).toHaveTextContent(EARLIER);
      expect(dialog()).not.toHaveTextContent('Not given');
      expect(within(dialog()).queryByRole('radio')).toBeNull();
    }
    await u.click(button('Cancel'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(h1()).toHaveFocus();
    expect(bar()).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent(`${WENT_WRONG}We can't tell whether these people were given Viewer. Check each person's roles in the list.`);
    expect((await srv.people()).url).toBe('/bff/api/users');
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('alert')).toHaveTextContent('Check each person');
  });

  it('then a 404, a 429 or a key used for something else: it is said of this try only, after what the earlier one may have done', async () => {
    const { srv, u, first } = await lost();
    for (const answer of [problem(404, 'not-found'), problem(429, 'rate-limited'), problem(409, 'idempotency-key-conflict')]) {
      await give(u);
      expect(key(await srv.answer(answer))).toBe(key(first));
      expect(within(dialog()).getByText("We can't tell whether Viewer was given")).toHaveFocus();
      expect(dialog()).toHaveTextContent(`${EARLIER}This try didn't go through.`);
      expect(dialog()).not.toHaveTextContent(/wasn't made|Reload/);
      expect(within(dialog()).queryByRole('radio')).toBeNull();
    }
    // The server's own sentence comes after it too.
    await give(u);
    await srv.answer(refused('bulk.contention', 'Nothing was done; try again.'));
    expect(dialog()).toHaveTextContent(`${EARLIER}Nothing was done; try again.`);
  });

  it('Escape is Cancel', async () => {
    const { srv, u } = await lost(1);
    await u.keyboard('{Escape}');
    expect(screen.getByRole('alert')).toHaveTextContent('Check each person');
    expect((await srv.people()).url).toBe('/bff/api/users');
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });

  it('nothing answered at all, or an answer that makes no sense, is the same', async () => {
    const srv = server();
    const u = setup();
    show();
    await opened(u, srv, 1);
    await give(u, 'Viewer');
    await srv.answer(json(200, { requested: 1, applied: 1 }));
    expect(within(dialog()).getByText(WENT_WRONG)).toHaveFocus();
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('offline'))));
    await give(u);
    await waitFor(() => expect(within(dialog()).getByText(COULD_NOT_REACH)).toHaveFocus());
    expect(within(dialog()).queryByRole('radio')).toBeNull();
  });

  it('a new dialog starts again: another key, and the roles are back', async () => {
    const { srv, u, first } = await lost(1);
    await u.click(button('Cancel'));
    await srv.people();
    await opened(u, srv, 1);
    await give(u, 'Viewer');
    expect(key(await srv.done(1))).not.toBe(key(first));
  });
});

describe('Give a role — the list is read again behind the dialog', () => {
  it('what the dialog says and sends stays as it was at the press', async () => {
    const srv = server();
    const u = setup();
    show([ME, person(1), person(2)]);
    await opened(u, srv, 1);
    await give(u, 'Viewer');
    await srv.done(1);
    // The read after that run is still open.
    await u.click(allBox());
    await u.click(giveARole());
    await srv.people([ME, person(1, { roles: [] }), person(2, { roles: [] })]);
    expect(bar()).toBeNull();
    const said = () => [dialog().querySelector('h2')!.textContent, dialog().textContent!.includes('so 1 of the people selected will be left out.')];
    expect(said()).toEqual(['Give a role to 3 people', true]);
    expect(named()).toHaveLength(3);
    await srv.roles([offered(FINANCE.id, 'Finance', { margin_exposure_with: [BUYER] })]);
    await u.click(radio('Finance'));
    await warned('With Finance as well, at least one person selected could see both what goods are bought for and what they are sold for.');
    await give(u);
    expect(sent(await srv.done(3, 2)).user_ids).toEqual([VIEWER_ID, idOf(1), idOf(2)]);
    expect(h1()).toHaveFocus();
  });
});
