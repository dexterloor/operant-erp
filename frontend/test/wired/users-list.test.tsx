import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// b3b-followup C-4 (final-red L-1): the list keeps its view in the address through the App Router, which Next refuses to
// give outside a mounted router. The list is never made tolerant of a missing router; the test supplies one.
const nav = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: nav.replace }), usePathname: () => '/admin/users' }));
import { UsersList } from '@/app/(app)/admin/users/UsersList';
import { SEARCH_SETTLE_MS } from '@/app/(app)/ArchivableList';
import { formatDate } from '@/lib/format/dates';
import { ID, TZ, VIEWER_ID, json, page, renderWired, stubFetch, textsOf, user } from './harness';

// ux-copy-b3b.md C5-1 (`/admin/users`) and RED round 2 R2-L2: columns, cells, order, search (client-side, a
// case-insensitive email prefix), the empty states, the settled announcement, the region error on first load and the
// refetch failure that keeps the earlier rows — with the Archived control showing the view actually on screen.

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const ADA = user({ roles: [{ id: 'r1', name: 'Buyer' }, { id: 'r2', name: 'Finance' }] });
const ME = user({ id: VIEWER_ID, email: 'me@example.test', display_name: 'Me Myself', is_active: false });
const OLD = user({ id: 'a1', email: 'old@example.test', display_name: 'Old One', archived_at: '2026-01-02T10:00:00Z' });
const NEW = user({ id: 'a2', email: 'new@example.test', display_name: 'New One', archived_at: '2026-09-02T10:00:00Z' });

const status = () => document.querySelector<HTMLElement>('.visually-hidden[role="status"]')!;
const show = (ui = <UsersList initial={{ kind: 'ok', users: [ADA, ME] }} viewerId={VIEWER_ID} />) => renderWired(ui);

describe('/admin/users — the live view', () => {
  it('h1 Users; columns Name · Email · Roles · Status; roles joined, "No roles", Active / Switched off, "{name} (you)"', () => {
    show();
    expect(screen.getByRole('heading', { level: 1, name: 'Users' })).toBeInTheDocument();
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Name', 'Email', 'Roles', 'Status']);
    const rows = screen.getAllByRole('row').slice(1);
    expect(within(rows[0]!).getAllByRole('cell').map((c) => c.textContent)).toEqual(['Ada Lovelace', 'ada@example.test', 'Buyer and Finance', 'Active']);
    expect(within(rows[1]!).getAllByRole('cell').map((c) => c.textContent)).toEqual(['Me Myself (you)', 'me@example.test', 'No roles', 'Switched off']);
    expect(within(rows[0]!).getByRole('link', { name: 'Ada Lovelace' })).toHaveAttribute('href', `/admin/users/${ID}`);
    expect(screen.queryByText('Most recently deleted first')).toBeNull();
    expect(screen.getByRole('button', { name: 'Archived' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('search: label and placeholder; a case-insensitive email prefix, on the client; nothing is fetched', async () => {
    const calls = stubFetch([]);
    const u = userEvent.setup();
    show();
    const box = screen.getByRole('searchbox', { name: 'Search by email' });
    expect(box).toHaveAttribute('placeholder', 'Start of an email address');
    await u.type(box, 'ADA');
    expect(screen.getAllByRole('row')).toHaveLength(2);
    await waitFor(() => expect(status()).toHaveTextContent('1 person shown. Email starts with “ADA”.'));
    expect(calls).toHaveLength(0);
  });

  it('nothing is announced on first paint, and "0 shown" is never spoken: the filtered-empty heading is', async () => {
    const u = userEvent.setup();
    show();
    expect(status()).toHaveTextContent('');
    await u.type(screen.getByRole('searchbox'), 'zz');
    expect(screen.getByText("No one's email starts with “zz”.", { selector: 'p' })).toBeInTheDocument();
    await waitFor(() => expect(status()).toHaveTextContent("No one's email starts with “zz”."));
    expect(status().textContent).not.toMatch(/0 people shown/);
  });

  it('Clear search empties the box and returns focus to the search field', async () => {
    const u = userEvent.setup();
    show();
    const box = screen.getByRole('searchbox');
    await u.type(box, 'zz');
    await u.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(box).toHaveValue('');
    expect(box).toHaveFocus();
    expect(screen.getAllByRole('row')).toHaveLength(3);
  });
});

// T-B2 (add-person-design.md D-8, §4.3): the Status cell's second line, "No password yet", exactly where the served
// `has_password` is false, live view only. Every row sets `has_password` explicitly (add-person-a-commit-red.md Info-3).
describe('/admin/users — who hasn\'t got a password yet', () => {
  const NONE = user({ id: 'p1', email: 'ann@example.test', display_name: 'Ann Lee', has_password: false });
  const OFF = user({ id: 'p2', email: 'bo@example.test', display_name: 'Bo Ng', has_password: false, is_active: false });
  const HAS = user({ id: 'p3', email: 'cy@example.test', display_name: 'Cy Ode', has_password: true });
  const ABSENT: Partial<ReturnType<typeof user>> = user({ id: 'p4', email: 'di@example.test', display_name: 'Di Fox', has_password: false });
  delete ABSENT.has_password;
  const statusCells = () => screen.getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell')[3]!);

  it('live view: a second line only on has_password === false rows (never on true or a missing value)', () => {
    show(<UsersList initial={{ kind: 'ok', users: [NONE, OFF, HAS, ABSENT as ReturnType<typeof user>] }} viewerId={VIEWER_ID} />);
    expect(statusCells().map((c) => c.textContent)).toEqual(['ActiveNo password yet', 'Switched offNo password yet', 'Active', 'Active']);
    expect(within(statusCells()[0]!).getByText('No password yet')).toBeInTheDocument();
    expect(screen.getAllByText('No password yet')).toHaveLength(2);
  });

  it('the Archived view shows no password line (its columns are Name, Email, Deleted on)', async () => {
    stubFetch([json(200, page([{ ...OLD, has_password: false }, { ...NEW, has_password: false }]))]);
    const u = userEvent.setup();
    show(<UsersList initial={{ kind: 'ok', users: [HAS] }} viewerId={VIEWER_ID} />);
    await u.click(screen.getByRole('button', { name: 'Archived' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Archived' })).toHaveAttribute('aria-pressed', 'true'));
    expect(screen.getAllByRole('row')).toHaveLength(3);
    expect(screen.queryByText('No password yet')).toBeNull();
  });
});

describe('/admin/users — the Archived view', () => {
  it('fetches ?archived=true; columns Name · Email · Deleted on; most recently deleted first, with its caption; announced', async () => {
    const calls = stubFetch([json(200, page([OLD, NEW]))]);
    const u = userEvent.setup();
    show();
    await u.click(screen.getByRole('button', { name: 'Archived' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Archived' })).toHaveAttribute('aria-pressed', 'true'));
    expect(calls[0]!.url).toBe('/bff/api/users?archived=true');
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Name', 'Email', 'Deleted on']);
    expect(screen.getByText('Most recently deleted first')).toBeInTheDocument();
    const names = screen.getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell')[0]!.textContent);
    expect(names).toEqual(['New One', 'Old One']);
    // The Deleted on date is in the session's zone (A-9).
    expect(within(screen.getAllByRole('row')[1]!).getAllByRole('cell')[2]).toHaveTextContent(formatDate(NEW.archived_at!, TZ));
    await waitFor(() => expect(status()).toHaveTextContent('2 people shown. Archived.'));
  });

  it('empty Archived view: "Nobody in this workspace has been deleted."', async () => {
    stubFetch([json(200, page([]))]);
    const u = userEvent.setup();
    show();
    await u.click(screen.getByRole('button', { name: 'Archived' }));
    expect(await screen.findByText('Nobody in this workspace has been deleted.', { selector: 'p' })).toBeInTheDocument();
  });

  it("searched Archived view with no match: \"No archived person's email starts with “{q}”.\"", async () => {
    stubFetch([json(200, page([OLD]))]);
    const u = userEvent.setup();
    show();
    await u.click(screen.getByRole('button', { name: 'Archived' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Archived' })).toHaveAttribute('aria-pressed', 'true'));
    await u.type(screen.getByRole('searchbox'), 'q');
    expect(screen.getByText("No archived person's email starts with “q”.", { selector: 'p' })).toBeInTheDocument();
  });

  it('R2-L2: a failed switch keeps the earlier rows, shows the refetch banner by cause, and the control reverts to the view on screen', async () => {
    stubFetch([json(503, {})]);
    const u = userEvent.setup();
    show();
    await u.click(screen.getByRole('button', { name: 'Archived' }));
    expect(await screen.findByText("The list couldn't be updated, so it still shows the earlier results.")).toBeInTheDocument();
    // The banner shows the heading; the list's one status region speaks it (FE-R3: the banner has no live role).
    expect(screen.getByText('Something went wrong on our side.', { selector: 'p' })).toBeInTheDocument();
    expect(status()).toHaveTextContent('Something went wrong on our side.');
    expect(screen.getByRole('button', { name: 'Archived' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText('Ada Lovelace')).toBeInTheDocument();
    stubFetch([json(200, page([NEW]))]);
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Archived' })).toHaveAttribute('aria-pressed', 'true'));
    expect(screen.queryByText("The list couldn't be updated, so it still shows the earlier results.")).toBeNull();
  });
});

describe('/admin/users — the first load failed', () => {
  it('region error: R1-1 heading by cause, "The list of people couldn\'t be loaded.", Retry loads the live view', async () => {
    const calls = stubFetch([json(200, page([ADA]))]);
    const u = userEvent.setup();
    show(<UsersList initial={{ kind: 'unreachable' }} viewerId={VIEWER_ID} />);
    expect(screen.getByRole('heading', { name: "We couldn't reach the server." })).toBeInTheDocument();
    expect(screen.getByText("The list of people couldn't be loaded.")).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Ada Lovelace')).toBeInTheDocument();
    expect(calls[0]!.url).toBe('/bff/api/users');
  });

  it('a 403 on a later fetch swaps to the ST-4b page (the permission was lost)', async () => {
    const res = new Response(JSON.stringify({ type: 'urn:erp:problem:permission-denied' }), { status: 403, headers: { 'content-type': 'application/problem+json' } });
    stubFetch([res]);
    const u = userEvent.setup();
    show();
    await act(async () => u.click(screen.getByRole('button', { name: 'Archived' })));
    expect(await screen.findByRole('heading', { level: 1, name: "You don't have access to people." })).toBeInTheDocument();
    expect(screen.getByText(/needs the/)).toHaveTextContent('This needs the View people permission. Your workspace administrator can grant it.');
  });
});

describe('/admin/users — the Archived view is in the address (b3b-followup C-4, O-1)', () => {
  beforeEach(() => nav.replace.mockReset());

  it('initialArchived: the first render is the Archived view, with nothing fetched', () => {
    const calls = stubFetch([]);
    show(<UsersList initial={{ kind: 'ok', users: [OLD, NEW] }} initialArchived viewerId={VIEWER_ID} />);
    expect(screen.getByRole('button', { name: 'Archived' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Name', 'Email', 'Deleted on']);
    expect(calls).toHaveLength(0);
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it('a successful switch replaces the address after the rows arrive; switching back drops the parameter', async () => {
    stubFetch([json(200, page([OLD])), json(200, page([ADA, ME]))]);
    const u = userEvent.setup();
    show();
    await u.click(screen.getByRole('button', { name: 'Archived' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Archived' })).toHaveAttribute('aria-pressed', 'true'));
    expect(nav.replace.mock.calls).toEqual([['/admin/users?archived=true', { scroll: false }]]);
    await u.click(screen.getByRole('button', { name: 'Archived' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Archived' })).toHaveAttribute('aria-pressed', 'false'));
    expect(nav.replace.mock.calls).toEqual([
      ['/admin/users?archived=true', { scroll: false }],
      ['/admin/users', { scroll: false }],
    ]);
  });

  it('a failed switch leaves the address alone', async () => {
    stubFetch([json(503, {})]);
    const u = userEvent.setup();
    show();
    await u.click(screen.getByRole('button', { name: 'Archived' }));
    expect(await screen.findByText("The list couldn't be updated, so it still shows the earlier results.")).toBeInTheDocument();
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it('final-red L-2: after a failed first load of the Archived view, Retry loads the Archived view again', async () => {
    const calls = stubFetch([json(200, page([OLD]))]);
    const u = userEvent.setup();
    show(<UsersList initial={{ kind: 'server-error' }} initialArchived viewerId={VIEWER_ID} />);
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Old One')).toBeInTheDocument();
    expect(calls[0]!.url).toBe('/bff/api/users?archived=true');
    expect(screen.getByRole('button', { name: 'Archived' })).toHaveAttribute('aria-pressed', 'true');
    expect(nav.replace).not.toHaveBeenCalled();
  });
});

// FE-R4 (fe-r4-ux.md Revision 1, final rule and test list): a keystroke never writes the list's status region; the first write
// caused by typing is the settled result for the new query. A switch that succeeds while a search is settling settles it at
// once. The mount settle and a type-and-erase start nothing. Recorded with `textsOf` (every text the region held, in order).
describe('/admin/users — FE-R4: what the status region holds while a search is unsettled', () => {
  const wait = (ms: number) => act(() => new Promise((r) => setTimeout(r, ms)));

  /** 1. The settle, not a fetch, is what starts announcements here; no fetch happens (`calls` is empty). */
  it('1. the first search, with no prior interaction, speaks only its settled result — never the previous count', async () => {
    const calls = stubFetch([]);
    const u = userEvent.setup();
    show();
    const log = textsOf(status());
    await u.type(screen.getByRole('searchbox'), 'ADA');
    await waitFor(() => expect(status()).toHaveTextContent('1 person shown. Email starts with “ADA”.'));
    await wait(SEARCH_SETTLE_MS + 200);
    log.stop();
    expect(log.texts).toEqual(['', '1 person shown. Email starts with “ADA”.']);
    expect(log.texts).not.toContain('2 people shown.');
    expect(calls).toHaveLength(0);
  });

  it('2. a first search that matches nothing speaks only its settled empty heading', async () => {
    stubFetch([]);
    const u = userEvent.setup();
    show();
    const log = textsOf(status());
    await u.type(screen.getByRole('searchbox'), 'zz');
    await waitFor(() => expect(status()).toHaveTextContent("No one's email starts with “zz”."));
    await wait(SEARCH_SETTLE_MS + 200);
    log.stop();
    expect(log.texts).toEqual(['', "No one's email starts with “zz”."]);
  });

  it('3. pin: after a successful Archived switch, typing leaves the region unchanged until the settle', async () => {
    stubFetch([json(200, page([OLD, NEW]))]);
    const u = userEvent.setup();
    show();
    await u.click(screen.getByRole('button', { name: 'Archived' }));
    await waitFor(() => expect(status()).toHaveTextContent('2 people shown. Archived.'));
    const log = textsOf(status());
    await u.type(screen.getByRole('searchbox'), 'n');
    expect(status()).toHaveTextContent('2 people shown. Archived.');
    await waitFor(() => expect(status()).toHaveTextContent('1 person shown. Email starts with “n”. Archived.'));
    log.stop();
    expect(log.texts).toEqual(['2 people shown. Archived.', '1 person shown. Email starts with “n”. Archived.']);
  });

  it('5. a switch that succeeds while a search is settling speaks the result for the query in the box, once', async () => {
    stubFetch([json(200, page([OLD, NEW]))]);
    const u = userEvent.setup();
    show();
    const log = textsOf(status());
    await u.type(screen.getByRole('searchbox'), 'ADA');
    await u.click(screen.getByRole('button', { name: 'Archived' }));
    await waitFor(() => expect(status()).toHaveTextContent("No archived person's email starts with “ADA”."));
    await wait(SEARCH_SETTLE_MS + 200);
    log.stop();
    expect(log.texts).toEqual(['', "No archived person's email starts with “ADA”."]);
    expect(log.texts).not.toContain('2 people shown. Archived.');
  });

  it('7. with no interaction the mount settle speaks nothing; typing and erasing within the settle window speaks nothing', async () => {
    stubFetch([]);
    const u = userEvent.setup();
    show();
    const log = textsOf(status());
    await wait(SEARCH_SETTLE_MS + 200);
    expect(log.texts).toEqual(['']);
    await u.type(screen.getByRole('searchbox'), 'a{Backspace}');
    await wait(SEARCH_SETTLE_MS + 200);
    log.stop();
    expect(log.texts).toEqual(['']);
  });
});

// T-C6 (add-person-design.md D-2): the header's Add person link, live view only, before Archived, only with `canCreate`.
describe('/admin/users — Add person in the header (add person commit C)', () => {
  it('with canCreate: an Add person link to /admin/users/new, before Archived', () => {
    show(<UsersList initial={{ kind: 'ok', users: [ADA, ME] }} viewerId={VIEWER_ID} canCreate />);
    const link = screen.getByRole('link', { name: 'Add person' });
    expect(link).toHaveAttribute('href', '/admin/users/new');
    expect(link.compareDocumentPosition(screen.getByRole('button', { name: 'Archived' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('without canCreate: no Add person', () => {
    show();
    expect(screen.queryByRole('link', { name: 'Add person' })).toBeNull();
  });

  it('the Archived view never shows Add person, and its toggle still switches back', async () => {
    stubFetch([json(200, page([OLD])), json(200, page([ADA, ME]))]);
    const u = userEvent.setup();
    show(<UsersList initial={{ kind: 'ok', users: [ADA, ME] }} viewerId={VIEWER_ID} canCreate />);
    await u.click(screen.getByRole('button', { name: 'Archived' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Archived' })).toHaveAttribute('aria-pressed', 'true'));
    expect(screen.queryByRole('link', { name: 'Add person' })).toBeNull();
    await u.click(screen.getByRole('button', { name: 'Archived' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Archived' })).toHaveAttribute('aria-pressed', 'false'));
    expect(screen.getByRole('link', { name: 'Add person' })).toBeInTheDocument();
  });
});

// role-requests-design.md Revision 1: the list of open role proposals is reached from here.
describe('/admin/users: Role proposals in the header', () => {
  const list = (props: { canCreate?: boolean; canSeeProposals?: boolean }) => show(<UsersList initial={{ kind: 'ok', users: [ADA, ME] }} viewerId={VIEWER_ID} {...props} />);
  const before = (a: HTMLElement, b: HTMLElement) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

  it('with both, it follows Add person and comes before Archived, with no number', () => {
    list({ canCreate: true, canSeeProposals: true });
    const link = screen.getByRole('link', { name: 'Role proposals' });
    expect(link).toHaveAttribute('href', '/admin/users/role-proposals');
    expect(before(screen.getByRole('link', { name: 'Add person' }), link)).toBe(true);
    expect(before(link, screen.getByRole('button', { name: 'Archived' }))).toBe(true);
  });

  it('alone, there is no Add person; without it, no Role proposals', () => {
    const first = list({ canSeeProposals: true });
    expect(screen.getByRole('link', { name: 'Role proposals' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Add person' })).toBeNull();
    first.unmount();
    list({ canCreate: true });
    expect(screen.queryByRole('link', { name: 'Role proposals' })).toBeNull();
  });

  it('the Archived view does not show it', async () => {
    stubFetch([json(200, page([OLD]))]);
    const u = userEvent.setup();
    list({ canSeeProposals: true });
    await u.click(screen.getByRole('button', { name: 'Archived' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Archived' })).toHaveAttribute('aria-pressed', 'true'));
    expect(screen.queryByRole('link', { name: 'Role proposals' })).toBeNull();
  });
});
