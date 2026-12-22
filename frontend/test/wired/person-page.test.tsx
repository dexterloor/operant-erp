import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
// R-13 (restore-role-design.md F-1 L-13, branch R): PersonPage refreshes the router cache after a restore; `refresh` is a spy.
const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: nav.refresh }) }));
import { PersonPage } from '@/app/(app)/admin/users/[id]/PersonPage';
import { formatDate } from '@/lib/format/dates';
import { ID, TZ, VIEWER_ID, empty, held, json, problem, refused, renderWired, stubFetch, user } from './harness';

// ux-copy-b3b.md C5-2 and b3b-design.md §9.1 / §10: the person page wires Delete / Restore person through the BFF; a
// delete whose re-read fails shows the after-message AND the region error (focus on the region error's heading); a
// GetUser re-read that answers 403 swaps to ST-4b, 404 to ST-5 with no other sentence.

afterEach(() => {
  vi.unstubAllGlobals();
  nav.refresh.mockReset();
});

const DELETED = user({ archived_at: '2026-10-28T10:00:00Z' });
const NO_ROLES = { delete: true, assign: false, view: false, confirm: false, edit: false };
const show = ({ person = user(), canDelete = true, viewerId = VIEWER_ID }: { person?: ReturnType<typeof user>; canDelete?: boolean; viewerId?: string } = {}) =>
  renderWired(<PersonPage initial={{ person, access: null, catalogue: null }} viewerId={viewerId} gates={{ ...NO_ROLES, delete: canDelete }} showAuditLog={false} workspaceSignInName="acme" signInAddress={null} />);

async function deleteIt(u: ReturnType<typeof userEvent.setup>) {
  await u.click(screen.getByRole('button', { name: 'Delete person' }));
  await u.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete person' }));
}


describe('/admin/users/[id] — wired', () => {
  it('h1 is the served display name; "(you)" on your own page; no actions without the delete gate', () => {
    show({ canDelete: false });
    expect(screen.getByRole('heading', { level: 1, name: 'Ada Lovelace' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete person' })).toBeNull();
  });

  it('own page: "{name} (you)"', () => {
    show({ viewerId: ID });
    expect(screen.getByRole('heading', { level: 1, name: 'Ada Lovelace (you)' })).toBeInTheDocument();
  });

  it('Delete → DELETE then GetUser; the page becomes the deleted person\'s, with the chip, banner and after-message', async () => {
    const calls = stubFetch([empty(204), json(200, DELETED)]);
    const u = userEvent.setup();
    show();
    await deleteIt(u);
    expect(await screen.findByText("Ada Lovelace was deleted. They're now in the archived people.")).toBeInTheDocument();
    expect(screen.getByText('Deleted')).toBeInTheDocument();
    expect(screen.getByText(/This person was deleted on/)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([`DELETE /bff/api/users/${ID}`, `GET /bff/api/users/${ID}`]);
  });

  it('T-P5 (FE-R8): Delete → 204 → the re-read reads the person live (restored in between): the page stays theirs, Delete person offered, and "has since been restored"', async () => {
    const calls = stubFetch([empty(204), json(200, user())]);
    const u = userEvent.setup();
    const RESTORED_MESSAGE = 'Ada Lovelace was deleted, and has since been restored.';
    const atRefresh: string[] = [];
    nav.refresh.mockImplementation(() => {
      atRefresh.push(screen.queryByText(/^Ada Lovelace was deleted,/)?.textContent ?? '(no message)');
    });
    show();
    await deleteIt(u);
    expect(await screen.findByText('Ada Lovelace was deleted, and has since been restored.')).toBeInTheDocument();
    // fe-r8-person-red.md M-1: the refresh still runs once in the restored case, with the sentence on screen.
    await waitFor(() => expect(nav.refresh).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    expect(atRefresh).toEqual([RESTORED_MESSAGE]);
    // L-2: the opener survives the close on the real page; focus still ends on the <h1>.
    expect(screen.getByRole('heading', { level: 1, name: 'Ada Lovelace' })).toHaveFocus();
    expect(screen.queryByText(/archived people/)).toBeNull();
    expect(screen.queryByText(/This person was deleted on/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Delete person' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([`DELETE /bff/api/users/${ID}`, `GET /bff/api/users/${ID}`]);
  });

  // FE-R1 L-1 (fe-r1-red.md): both failure kinds the region error shows — a 500 and a thrown fetch (unreachable).
  it.each([
    ['server error', () => json(500, {}), 'Something went wrong on our side.'],
    ['unreachable', () => () => {
      throw new TypeError('fetch failed');
    }, "We couldn't reach the server."],
  ] as const)('deleted, but the re-read failed (%s): the after-message and the region error (one body), focus on its heading; Retry re-reads', async (_kind, reread, errorHeading) => {
    stubFetch([empty(204), reread()]);
    const u = userEvent.setup();
    show();
    await u.click(screen.getByRole('button', { name: 'Delete person' }));
    // FE-R1 FE-D1b (fe-d1-ux-confirm.md): focus moves ONCE, from the dialog's button straight to the region error's
    // heading — no <h1> stop — and the after-message is written only after that move. Both are pinned: the focus
    // SEQUENCE from the confirm click on, and (synchronously, at the focusin) that no region holds the message yet.
    const MESSAGE = "Ada Lovelace was deleted. They're now in the archived people.";
    const focusSeq: string[] = [];
    let messageAtErrorFocus: boolean | null = null;
    const onFocusIn = (e: FocusEvent) => {
      const t = e.target as HTMLElement;
      focusSeq.push(`${t.tagName} ${t.textContent ?? ''}`);
      if (t.tagName === 'H2') messageAtErrorFocus = [...document.querySelectorAll('[role="status"]')].some((r) => r.textContent?.includes(MESSAGE));
    };
    document.addEventListener('focusin', onFocusIn);
    await u.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete person' }));
    expect(await screen.findByText("Ada Lovelace was deleted. They're now in the archived people.")).toBeInTheDocument();
    const heading = await screen.findByRole('heading', { name: errorHeading });
    expect(screen.getByText("We couldn't load this person's details again, so what's shown may be out of date.")).toBeInTheDocument();
    await waitFor(() => expect(heading).toHaveFocus());
    // Focus must stay there once the dialog's own close timers have run, not merely arrive (b3b-dialog-focus-red L-3).
    await new Promise((r) => setTimeout(r, 50));
    expect(heading).toHaveFocus();
    document.removeEventListener('focusin', onFocusIn);
    expect(focusSeq).toEqual(['BUTTON Delete person', `${heading.tagName} ${errorHeading}`]);
    expect(messageAtErrorFocus).toBe(false);
    expect(screen.getAllByRole('status').map((r) => r.textContent)).toContain(MESSAGE);
    stubFetch([json(200, DELETED)]);
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.queryByText("We couldn't load this person's details again, so what's shown may be out of date.")).toBeNull());
    expect(screen.getByText(/This person was deleted on/)).toBeInTheDocument();
  });

  it('a refusal renders inside the dialog under "Not deleted", the server sentence verbatim', async () => {
    stubFetch([refused('app_user.last_owner', 'They are the last owner, so they cannot be deleted.')]);
    const u = userEvent.setup();
    show();
    await deleteIt(u);
    expect(await within(screen.getByRole('dialog')).findByText('They are the last owner, so they cannot be deleted.')).toBeInTheDocument();
    expect(within(screen.getByRole('dialog')).getByText('Not deleted')).toBeInTheDocument();
  });

  it('a GetUser re-read that answers 403 swaps the page to ST-4b', async () => {
    stubFetch([empty(204), problem(403, 'permission-denied')]);
    const u = userEvent.setup();
    show();
    await deleteIt(u);
    expect(await screen.findByRole('heading', { level: 1, name: "You don't have access to people." })).toBeInTheDocument();
  });

  it('a GetUser re-read that answers 404 swaps to ST-5, with no other sentence', async () => {
    stubFetch([empty(204), problem(404, 'not-found')]);
    const u = userEvent.setup();
    show();
    await deleteIt(u);
    expect(await screen.findByRole('heading', { level: 1, name: "We couldn't find that." })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to the list' })).toHaveAttribute('href', '/admin/users');
    expect(screen.queryByText(/was deleted/)).toBeNull();
  });

  // FE-R1 R-14b (r14-gap-recommendation.md option B, as corrected by r14-gap-red.md M-1, L-5): a delete whose re-read
  // answers 403 / 404 swaps the page; the lifecycle component has stood down, so the page refreshes once, after the swap
  // commits — the swap page's <h1> is in the DOM at the call — and never adds a sentence of its own.
  it('R-14b: delete, then a GetUser re-read 403 / 404 → the swap page, then exactly one refresh with its <h1> on screen', async () => {
    const u = userEvent.setup();
    for (const [reread, heading] of [
      [problem(403, 'permission-denied'), "You don't have access to people."],
      [problem(404, 'not-found'), "We couldn't find that."],
    ] as const) {
      const atRefresh: string[] = [];
      nav.refresh.mockImplementation(() => {
        atRefresh.push(screen.getByRole('heading', { level: 1 }).textContent ?? '');
      });
      stubFetch([empty(204), reread]);
      const v = show();
      // FE-R1 L-1 (fe-r1-red.md): focus moves ONCE, from the dialog's button straight to the swap page's <h1> — no stop
      // on the person's <h1> first. Recorded from the confirm click on.
      await u.click(screen.getByRole('button', { name: 'Delete person' }));
      const focusSeq: string[] = [];
      const onFocusIn = (e: FocusEvent) => {
        const t = e.target as HTMLElement;
        focusSeq.push(`${t.tagName} ${t.textContent ?? ''}`);
      };
      document.addEventListener('focusin', onFocusIn);
      await u.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete person' }));
      const h1 = await screen.findByRole('heading', { level: 1, name: heading });
      await waitFor(() => expect(nav.refresh).toHaveBeenCalled());
      await new Promise((r) => setTimeout(r, 20));
      expect(nav.refresh).toHaveBeenCalledTimes(1);
      expect(atRefresh).toEqual([heading]);
      await waitFor(() => expect(h1).toHaveFocus());
      await new Promise((r) => setTimeout(r, 50));
      document.removeEventListener('focusin', onFocusIn);
      expect(focusSeq).toEqual(['BUTTON Delete person', `H1 ${heading}`]);
      expect(screen.queryByText(/was deleted/)).toBeNull();
      v.unmount();
      nav.refresh.mockReset();
    }
  });

  it('dates are in the zone the person signed in from (the session tz), never the browser default (A-9)', () => {
    const at = '2026-10-28T12:00:00Z';
    show({ person: user({ archived_at: at }) });
    const browser = formatDate(at, Intl.DateTimeFormat().resolvedOptions().timeZone);
    expect(formatDate(at, TZ)).not.toBe(browser);
    expect(screen.getByText(/This person was deleted on/)).toHaveTextContent(`This person was deleted on ${formatDate(at, TZ)}.`);
  });

  it('Restore → POST …/restoration; the served person replaces the page', async () => {
    const calls = stubFetch([json(200, user())]);
    const u = userEvent.setup();
    show({ person: DELETED });
    await u.click(screen.getByRole('button', { name: 'Restore person' }));
    await u.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Restore person' }));
    expect(await screen.findByText('Ada Lovelace was restored. Give them a role so they can work.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete person' })).toBeInTheDocument();
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([`POST /bff/api/users/${ID}/restoration`]);
  });

  it('R-13: after a restore, refresh once, with the message already on screen; never on a refusal or a failure, and a delete adds only its own (R-14)', async () => {
    const u = userEvent.setup();
    const restore = async () => {
      await u.click(screen.getByRole('button', { name: 'Restore person' }));
      await u.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Restore person' }));
    };
    let atRefresh: string[] = [];
    nav.refresh.mockImplementation(() => {
      atRefresh.push(screen.queryByText(/^Ada Lovelace was restored\./)?.textContent ?? '(no message)');
    });
    for (const [served, message] of [
      [user(), 'Ada Lovelace was restored. Give them a role so they can work.'],
      [user({ is_active: false }), 'Ada Lovelace was restored.'],
    ] as const) {
      stubFetch([json(200, served)]);
      const v = show({ person: DELETED });
      await restore();
      await screen.findByText(message);
      await waitFor(() => expect(nav.refresh).toHaveBeenCalled());
      // Let any later effect or timer run: still exactly one call, made after the message was committed.
      await new Promise((r) => setTimeout(r, 20));
      expect(nav.refresh).toHaveBeenCalledTimes(1);
      expect(atRefresh).toEqual([message]);
      v.unmount();
      nav.refresh.mockClear();
      atRefresh = [];
    }
    for (const reply of [
      refused('app_user.planted', 'X-planted restore sentence'),
      problem(403, 'permission-denied'),
      problem(404, 'not-found'),
      json(503, {}),
      json(500, {}),
      () => {
        throw new TypeError('fetch failed');
      },
    ]) {
      stubFetch([reply]);
      const v = show({ person: DELETED });
      await restore();
      await within(screen.getByRole('dialog')).findByText(/Not restored|We couldn't reach|Something went wrong/);
      await new Promise((r) => setTimeout(r, 20));
      v.unmount();
    }
    expect(nav.refresh).not.toHaveBeenCalled();
    // A delete refreshes once for itself (R-14); no restore-driven call rides along with it.
    stubFetch([empty(204), json(200, DELETED)]);
    const v = show();
    await deleteIt(u);
    await screen.findByText("Ada Lovelace was deleted. They're now in the archived people.");
    await new Promise((r) => setTimeout(r, 20));
    v.unmount();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    expect(atRefresh).toEqual(['(no message)']);
  });

  it('R-14: after a delete, refresh once, with the message already on screen; never on a refusal or a failure; a restore adds only its own', async () => {
    const u = userEvent.setup();
    const DELETED_MESSAGE = "Ada Lovelace was deleted. They're now in the archived people.";
    let atRefresh: string[] = [];
    nav.refresh.mockImplementation(() => {
      atRefresh.push(screen.queryByText(/^Ada Lovelace was deleted\./)?.textContent ?? '(no message)');
    });
    // Success, with the follow-up read answering 200, then failing (the after-message still shows with the region error).
    for (const reread of [json(200, DELETED), json(500, {})]) {
      stubFetch([empty(204), reread]);
      const v = show();
      await deleteIt(u);
      await screen.findByText(DELETED_MESSAGE);
      await waitFor(() => expect(nav.refresh).toHaveBeenCalled());
      // Let any later effect or timer run: still exactly one call, made after the message was committed.
      await new Promise((r) => setTimeout(r, 20));
      expect(nav.refresh).toHaveBeenCalledTimes(1);
      expect(atRefresh).toEqual([DELETED_MESSAGE]);
      v.unmount();
      nav.refresh.mockClear();
      atRefresh = [];
    }
    for (const reply of [
      refused('app_user.planted', 'X-planted delete sentence'),
      problem(403, 'permission-denied'),
      problem(404, 'not-found'),
      json(503, {}),
      json(500, {}),
      () => {
        throw new TypeError('fetch failed');
      },
    ]) {
      stubFetch([reply]);
      const v = show();
      await deleteIt(u);
      await within(screen.getByRole('dialog')).findByText(/Not deleted|We couldn't reach|Something went wrong/);
      await new Promise((r) => setTimeout(r, 20));
      v.unmount();
    }
    expect(nav.refresh).not.toHaveBeenCalled();
    // A restore refreshes once for itself (R-13); no delete-driven call rides along with it.
    stubFetch([json(200, user())]);
    const v = show({ person: DELETED });
    await u.click(screen.getByRole('button', { name: 'Restore person' }));
    await u.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Restore person' }));
    await screen.findByText('Ada Lovelace was restored. Give them a role so they can work.');
    await new Promise((r) => setTimeout(r, 20));
    v.unmount();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    expect(atRefresh).toEqual(['(no message)']);
  });
});

// person-switch-design.md Revision 1 C1-1 (SD-1): the chip follows the served person and needs no role gate.
describe('/admin/users/[id] — T1-1: the Switched off chip', () => {
  const header = () => screen.getByRole('heading', { level: 1 }).closest('header')!;

  it('a live, switched-off person shows Switched off beside the name, to a viewer with no gate at all', () => {
    show({ person: user({ is_active: false }), canDelete: false });
    expect(within(header()).getByText('Switched off')).toBeInTheDocument();
    expect(within(header()).queryByText('Deleted')).toBeNull();
  });

  it('a deleted person who was switched off shows Deleted only', () => {
    show({ person: user({ is_active: false, archived_at: '2026-10-28T10:00:00Z' }) });
    expect(within(header()).getByText('Deleted')).toBeInTheDocument();
    expect(screen.queryByText('Switched off')).toBeNull();
  });

  it('a live person who is on shows neither', () => {
    show();
    expect(screen.queryByText('Switched off')).toBeNull();
    expect(screen.queryByText('Deleted')).toBeNull();
  });
});

// Switching an account off and on, through the page (person-switch-design.md Revision 1 C2; T2-1, T2-7).
describe('/admin/users/[id] — switch an account off and on', () => {
  const ARCHIVED_SENTENCE = "This person's account has been deleted, so it can't be changed.";
  const showSwitch = ({ person = user(), edit = true }: { person?: ReturnType<typeof user>; edit?: boolean } = {}) =>
    renderWired(<PersonPage initial={{ person, access: null, catalogue: null }} viewerId={VIEWER_ID} gates={{ ...NO_ROLES, edit }} showAuditLog={false} workspaceSignInName="acme" signInAddress={null} />);
  const switchButtons = () => screen.queryAllByRole('button', { name: /^Switch o(n|ff) account$/ }).map((b) => b.textContent);

  it('T2-1: shown only with UpdateUser’s gate, by what the account is now, and never for a deleted person', () => {
    for (const [person, edit, shown] of [
      [user(), true, ['Switch off account']],
      [user({ is_active: false }), true, ['Switch on account']],
      [user(), false, []],
      [user({ is_active: false }), false, []],
      [DELETED, true, []],
    ] as const) {
      const v = showSwitch({ person, edit });
      expect(switchButtons()).toEqual(shown);
      v.unmount();
    }
  });

  it('T2-7: 409 app_user.is_archived → the page turns to the deleted person behind the SAME open dialog, which holds the server sentence; Cancel → the <h1>; no refresh', async () => {
    const calls = stubFetch([refused('app_user.is_archived', ARCHIVED_SENTENCE), json(200, DELETED)]);
    const u = userEvent.setup();
    showSwitch();
    await u.click(screen.getByRole('button', { name: 'Switch off account' }));
    const dialog = screen.getByRole('dialog', { name: "Switch off Ada Lovelace's account?" });
    await u.click(within(dialog).getByRole('button', { name: 'Switch off account' }));
    expect(await within(dialog).findByText(ARCHIVED_SENTENCE)).toBeInTheDocument();
    await waitFor(() => expect(within(dialog).getByText('Not switched off')).toHaveFocus());
    expect(screen.getByRole('dialog')).toBe(dialog);
    expect(screen.getByText(/This person was deleted on/)).toBeInTheDocument();
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([`PATCH /bff/api/users/${ID}`, `GET /bff/api/users/${ID}`]);
    await u.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Ada Lovelace' })).toHaveFocus());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(switchButtons()).toEqual([]);
    expect(document.body.textContent).not.toMatch(/account is switched o(n|ff)/);
    expect(nav.refresh).not.toHaveBeenCalled();
  });
});

// Edit person, rename only (edit-person-rename-design.md T-3/T-4 as corrected by edit-person-rename-red.md H-1, M-4, L-3)
// and the email under the name (g66-rename-sec-rating-red.md H-1 + M-1).
describe('/admin/users/[id] — Edit person (rename only) and the email under the name', () => {
  const KING = user({ display_name: 'Ada King' });
  const ARCHIVED_SENTENCE = "This person's account has been deleted, so it can't be changed.";
  const showEdit = ({ person = user(), viewerId = VIEWER_ID, edit = true }: { person?: ReturnType<typeof user>; viewerId?: string; edit?: boolean } = {}) =>
    renderWired(<PersonPage initial={{ person, access: null, catalogue: null }} viewerId={viewerId} gates={{ ...NO_ROLES, edit }} showAuditLog={false} workspaceSignInName="acme" signInAddress={null} />);
  const nameField = () => screen.queryByRole('textbox', { name: 'Name' });
  async function rename(u: ReturnType<typeof userEvent.setup>, name: string) {
    await u.clear(nameField()!);
    await u.type(nameField()!, name);
    await u.click(screen.getByRole('button', { name: 'Save name' }));
  }

  it('the header shows the email to every viewer, with or without the edit gate', () => {
    showEdit({ edit: false });
    const h1 = screen.getByRole('heading', { level: 1, name: 'Ada Lovelace' });
    expect(h1.closest('header')!.textContent).toContain('ada@example.test');
    expect(screen.getByText('ada@example.test')).toBeInTheDocument();
  });

  it('the header shows the email of a deleted person too (g66-rename-sec-rating-red.md M-1: live or deleted)', () => {
    showEdit({ person: DELETED, edit: false });
    const h1 = screen.getByRole('heading', { level: 1, name: 'Ada Lovelace' });
    expect(h1.closest('header')!.textContent).toContain('ada@example.test');
    expect(screen.getByText('ada@example.test')).toBeInTheDocument();
  });

  it('the Name field is shown only with UpdateUser\'s gate, on a live person (also when switched off); never on a deleted person', () => {
    const a = showEdit({ edit: false });
    expect(nameField()).toBeNull();
    a.unmount();
    const b = showEdit({ person: DELETED });
    expect(nameField()).toBeNull();
    b.unmount();
    const c = showEdit({ person: user({ is_active: false }) });
    expect(nameField()).toHaveValue('Ada Lovelace');
    c.unmount();
    showEdit();
    expect(nameField()).toHaveValue('Ada Lovelace');
  });

  it('Save: ONE PATCH whose body keys are exactly display_name (as typed), no second read; h1 and status region say it; focus on the h1; one refresh, after the sentence', async () => {
    const calls = stubFetch([json(200, KING)]);
    const atRefresh: string[] = [];
    nav.refresh.mockImplementation(() => atRefresh.push(screen.getAllByRole('status').map((r) => r.textContent).join('|')));
    const u = userEvent.setup();
    showEdit();
    await rename(u, 'Ada King ');
    const h1 = await screen.findByRole('heading', { level: 1, name: 'Ada King' });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([`PATCH /bff/api/users/${ID}`]);
    const body = JSON.parse(calls[0]!.body!) as Record<string, unknown>;
    expect(Object.keys(body)).toEqual(['display_name']);
    expect(body.display_name).toBe('Ada King ');
    expect(screen.getAllByRole('status').map((r) => r.textContent)).toContain('Ada Lovelace is now called Ada King.');
    await waitFor(() => expect(h1).toHaveFocus());
    await new Promise((r) => setTimeout(r, 20));
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    expect(atRefresh[0]).toContain('Ada Lovelace is now called Ada King.');
    expect(nameField()).toHaveValue('Ada King');
  });

  it('own page: "Your name is now …", the h1 keeps "(you)"', async () => {
    stubFetch([json(200, KING)]);
    const u = userEvent.setup();
    showEdit({ viewerId: ID });
    expect(nameField()).toHaveAccessibleDescription('Older documents that name you will show your new name too.');
    await rename(u, 'Ada King');
    expect(await screen.findByRole('heading', { level: 1, name: 'Ada King (you)' })).toBeInTheDocument();
    expect(screen.getAllByRole('status').map((r) => r.textContent)).toContain('Your name is now Ada King.');
  });

  it('409 app_user.is_archived → the page turns to the deleted person; Not saved + the server sentence, focus on it; the form is gone; no refresh', async () => {
    const calls = stubFetch([refused('app_user.is_archived', ARCHIVED_SENTENCE), json(200, DELETED)]);
    const u = userEvent.setup();
    showEdit();
    await rename(u, 'Ada King');
    expect(await screen.findByText(ARCHIVED_SENTENCE)).toBeInTheDocument();
    const heading = screen.getByText('Not saved');
    await waitFor(() => expect(heading).toHaveFocus());
    expect(screen.getByText('Deleted')).toBeInTheDocument();
    expect(nameField()).toBeNull();
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([`PATCH /bff/api/users/${ID}`, `GET /bff/api/users/${ID}`]);
    expect(nav.refresh).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toMatch(/now called|Your name is now/);
  });

  it('404 → ST-5, with no other sentence', async () => {
    stubFetch([problem(404, 'not-found')]);
    const u = userEvent.setup();
    showEdit();
    await rename(u, 'Ada King');
    expect(await screen.findByRole('heading', { level: 1, name: "We couldn't find that." })).toBeInTheDocument();
  });

  // T-4: no refusal ever reads as a rename.
  it.each([
    ['409 contention', () => refused('transaction.contention', 'Someone else was changing this. Try again.'), 'Someone else was changing this. Try again.'],
    ['409 actor inactive', () => refused('user_role.actor_is_inactive', 'Your account is switched off.'), 'Your account is switched off.'],
    ['422', () => problem(422, 'validation-failed', { errors: [{ pointer: '/display_name', code: 'invalid_character', message: 'A name cannot hold an invisible character.' }] }), 'A name cannot hold an invisible character.'],
    ['403', () => problem(403, 'permission-denied'), 'Rename people and switch their accounts off and on (switching off takes away all their roles)'],
    ['5xx', () => json(500, {}), "We can't tell whether Ada Lovelace was renamed. Press Save name to try again."],
    ['unreachable', () => () => {
      throw new TypeError('fetch failed');
    }, "We can't tell whether Ada Lovelace was renamed. Press Save name to try again."],
  ] as const)('T-4 %s: the page never says "now called" or "Your name is now"; the h1 keeps the old name; no refresh', async (_n, reply, shown) => {
    stubFetch([reply()]);
    const u = userEvent.setup();
    showEdit();
    await rename(u, 'Ada King');
    expect(await screen.findByText(shown)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/now called|Your name is now/);
    expect(screen.getByRole('heading', { level: 1, name: 'Ada Lovelace' })).toBeInTheDocument();
    expect(nameField()).toHaveValue('Ada King');
    expect(nav.refresh).not.toHaveBeenCalled();
  });

  it('red L-3: a rename answered after the page committed the person\'s deletion is dropped — body and sentence', async () => {
    const patch = held();
    stubFetch([patch.reply, empty(204), json(200, DELETED)]);
    const u = userEvent.setup();
    showEdit();
    await rename(u, 'Ada King');
    await deleteIt(u);
    expect(await screen.findByText("Ada Lovelace was deleted. They're now in the archived people.")).toBeInTheDocument();
    patch.release(json(200, KING));
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.getByRole('heading', { level: 1, name: 'Ada Lovelace' })).toBeInTheDocument();
    expect(screen.getByText('Deleted')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/now called/);
  });
});
