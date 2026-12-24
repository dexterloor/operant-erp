import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: nav.refresh }) }));
import { RolePage } from '@/app/(app)/admin/roles/[id]/RolePage';
import { leaveArrivalMessage } from '@/app/(app)/arrivalMessage';
import type { Permission } from '@/lib/api/permissions';
import type { Role } from '@/lib/api/roles';
import { ROLE_A, empty, held, json, problem, refused, renderWired, role, stubFetch } from './harness';

// Delete role on the role page (roles-create-design.md §4, as corrected by roles-create-red.md H-1…H-3, M-1…M-4, M-7).
// Every sentence is typed here independently of src/copy.

afterEach(() => {
  vi.unstubAllGlobals();
  nav.refresh.mockReset();
});

const PERMS: Permission[] = [
  { code: 'role.view', module: 'Modules\\UserManagement', description: 'role: view', sod_rows: [], margin_side: 'none' },
  { code: 'role.edit', module: 'Modules\\UserManagement', description: 'role: edit', sod_rows: [], margin_side: 'none' },
];
const VIEW = 'View roles and their permissions';
const EDIT = 'Edit roles';
const LIVE: Role = role(ROLE_A, 'Buyer', ['role.view']);
const DELETED: Role = { ...LIVE, archived_at: '2026-12-23T10:00:00Z' };
const SAVED_LIVE: Role = role(ROLE_A, 'Buyer', ['role.edit', 'role.view']);
const AFTER = "Buyer was deleted. It's now in the archived roles.";
const REREAD_FAILED = "We couldn't load this role again, so what's shown may be out of date.";
const SAVED = "This role's permissions are saved.";
/** `RoleDeletion::HAS_HOLDERS`, as served for three holders. */
const HAS_HOLDERS = 'This role is still given to 3 people, counting anyone whose account is deactivated. It can be deleted once nobody holds it.';

const show = (o: { role?: Role; canEdit?: boolean; canRestore?: boolean; canDelete?: boolean } = {}) =>
  renderWired(<RolePage initial={{ role: o.role ?? LIVE, permissions: PERMS }} canEdit={o.canEdit ?? true} canRestore={o.canRestore ?? true} canDelete={o.canDelete ?? true} />);
const deleteButton = () => screen.queryByRole('button', { name: 'Delete role' });
const dialog = () => screen.getByRole('dialog');
const h1 = () => screen.getByRole('heading', { level: 1, name: 'Buyer' });
const deletedBanner = () => screen.queryByText(/This role was deleted on/);
/** The page's own message region: the last child of the page's section. */
const pageRegion = () => h1().closest('section')!.lastElementChild as HTMLElement;
const quiet = () => new Promise((r) => setTimeout(r, 40));
type U = ReturnType<typeof userEvent.setup>;
const openDialog = (u: U) => u.click(deleteButton()!);
const confirm = (u: U) => u.click(within(dialog()).getByRole('button', { name: 'Delete role' }));
const tick = (u: U) => u.click(screen.getByRole('checkbox', { name: EDIT }));
const save = (u: U) => u.click(screen.getByRole('button', { name: 'Save changes' }));

describe('Delete role — who is offered it, and the dialog', () => {
  it('offered on a live custom role to a DeleteRole holder only; never on a built-in or a deleted role', () => {
    for (const [r, canDelete, offered] of [
      [LIVE, true, true],
      [LIVE, false, false],
      [{ ...LIVE, is_system: true }, true, false],
      [DELETED, true, false],
    ] as const) {
      const v = show({ role: r, canDelete });
      expect(deleteButton() !== null).toBe(offered);
      v.unmount();
    }
  });

  it('offered, enabled, while people hold the role; the dialog states no number; focus on Cancel; Cancel sends nothing', async () => {
    const calls = stubFetch([]);
    const u = userEvent.setup();
    show({ role: { ...LIVE, holder_count: 3 } });
    expect(deleteButton()).not.toHaveAttribute('aria-disabled');
    await openDialog(u);
    expect(within(dialog()).getByRole('heading', { name: 'Delete Buyer?' })).toBeInTheDocument();
    expect(dialog()).toHaveTextContent(
      "It moves to the archived roles. It can be deleted only once nobody has it and no request to give it to someone is open. Open requests are on each person's page, under Waiting for an owner. A request for you isn't shown on your own page: ask someone else who manages roles.",
    );
    expect(dialog().textContent).not.toMatch(/\d/);
    await waitFor(() => expect(within(dialog()).getByRole('button', { name: 'Cancel' })).toHaveFocus());
    await u.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls).toEqual([]);
  });
});

describe('Delete role — a 204', () => {
  it('DELETE with no body and no key, then GetRole; focus on the h1, then the message, then one refresh; the deleted banner and Restore role', async () => {
    const calls = stubFetch([empty(204), json(200, DELETED)]);
    const u = userEvent.setup();
    show();
    const region = pageRegion();
    expect(region).toHaveAttribute('role', 'status');
    expect(region).toHaveTextContent('');
    const focusAtMessage: Array<Element | null> = [];
    const observer = new MutationObserver(() => {
      if (focusAtMessage.length === 0 && region.textContent === AFTER) focusAtMessage.push(document.activeElement);
    });
    observer.observe(region, { childList: true, subtree: true, characterData: true });
    await openDialog(u);
    await confirm(u);
    await waitFor(() => expect(region).toHaveTextContent(AFTER));
    await quiet();
    observer.disconnect();
    expect(focusAtMessage).toEqual([h1()]);
    expect(h1()).toHaveFocus();
    expect(pageRegion()).toBe(region);
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([`DELETE /bff/api/roles/${ROLE_A}`, `GET /bff/api/roles/${ROLE_A}`]);
    expect(calls[0]!.body).toBeNull();
    expect(calls[0]!.headers.has('idempotency-key')).toBe(false);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(deletedBanner()).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Restore role' })).toBeInTheDocument();
    expect(deleteButton()).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('an unsaved tick, then a 204: the deleted role lists only its saved permissions', async () => {
    stubFetch([empty(204), json(200, DELETED)]);
    const u = userEvent.setup();
    show();
    await tick(u);
    await openDialog(u);
    await confirm(u);
    await waitFor(() => expect(deletedBanner()).toBeInTheDocument());
    expect(screen.getByText(VIEW)).toBeInTheDocument();
    expect(screen.queryByText(EDIT)).toBeNull();
  });

  it('an unsaved tick, then a 204 whose re-read fails: still only the saved permissions, read-only, no Delete; the region error; Retry shows the deleted role and refreshes no second time', async () => {
    stubFetch([empty(204), json(503, {}), json(200, DELETED)]);
    const u = userEvent.setup();
    show();
    await tick(u);
    await openDialog(u);
    await confirm(u);
    expect(await screen.findByText(REREAD_FAILED)).toBeInTheDocument();
    expect(pageRegion()).toHaveTextContent(AFTER);
    expect(screen.getByText(VIEW)).toBeInTheDocument();
    expect(screen.queryByText(EDIT)).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(deleteButton()).toBeNull();
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(deletedBanner()).toBeInTheDocument());
    expect(screen.queryByText(REREAD_FAILED)).toBeNull();
    await quiet();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });

  it('a re-read that finds the role live again says so, and the page is live', async () => {
    stubFetch([empty(204), json(200, LIVE)]);
    const u = userEvent.setup();
    show();
    await openDialog(u);
    await confirm(u);
    await waitFor(() => expect(pageRegion()).toHaveTextContent('Buyer was deleted, and has since been restored.'));
    expect(deletedBanner()).toBeNull();
    expect(deleteButton()).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: EDIT })).toBeInTheDocument();
  });

  it('the message uses the name last read, not the one the dialog opened with', async () => {
    stubFetch([empty(204), json(200, { ...DELETED, name: 'Purchasing' })]);
    const u = userEvent.setup();
    show();
    await openDialog(u);
    await confirm(u);
    expect(await screen.findByText("Purchasing was deleted. It's now in the archived roles.")).toBeInTheDocument();
  });

  it('a save that owed a refresh, then a 204 whose re-read fails, then Retry: one refresh in all', async () => {
    stubFetch([json(200, SAVED_LIVE), json(503, {}), empty(204), json(503, {}), json(200, { ...SAVED_LIVE, archived_at: DELETED.archived_at })]);
    const u = userEvent.setup();
    show();
    await tick(u);
    await save(u);
    expect(await screen.findByText(REREAD_FAILED)).toBeInTheDocument();
    await quiet();
    expect(nav.refresh).toHaveBeenCalledTimes(0);
    await openDialog(u);
    await confirm(u);
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(1));
    await quiet();
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(deletedBanner()).toBeInTheDocument());
    await quiet();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });
});

describe('Delete role — an earlier region error', () => {
  /** A save whose re-read failed leaves the region error and a refresh owed. */
  const saveWithFailedReread = async (rest: Response[]) => {
    stubFetch([json(200, SAVED_LIVE), json(503, {}), ...rest]);
    const u = userEvent.setup();
    show();
    await tick(u);
    await save(u);
    expect(await screen.findByText(REREAD_FAILED)).toBeInTheDocument();
    await quiet();
    expect(nav.refresh).toHaveBeenCalledTimes(0);
    await openDialog(u);
    await confirm(u);
    return u;
  };

  it('goes when the delete\'s own re-read shows the role', async () => {
    await saveWithFailedReread([empty(204), json(200, { ...SAVED_LIVE, archived_at: DELETED.archived_at })]);
    await waitFor(() => expect(deletedBanner()).toBeInTheDocument());
    await quiet();
    expect(screen.queryByText(REREAD_FAILED)).toBeNull();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });

  it('goes when the re-read after a refused delete shows the role, with the refresh the save owed', async () => {
    const u = await saveWithFailedReread([refused('role.has_holders', HAS_HOLDERS), json(200, SAVED_LIVE)]);
    await u.click(await within(dialog()).findByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByText(REREAD_FAILED)).toBeNull());
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(1));
    await quiet();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    expect(deleteButton()).toBeInTheDocument();
  });
});

describe('Delete role — with Restore role', () => {
  it('restore, then delete: "was restored" is gone; the restore had emptied the page\'s message; a restore after a 204 is shown', async () => {
    stubFetch([json(200, LIVE), empty(204), json(200, DELETED), json(200, LIVE)]);
    const u = userEvent.setup();
    show({ role: DELETED });
    await u.click(screen.getByRole('button', { name: 'Restore role' }));
    expect(await screen.findByText('Buyer was restored.')).toBeInTheDocument();
    await openDialog(u);
    await confirm(u);
    await waitFor(() => expect(pageRegion()).toHaveTextContent(AFTER));
    expect(deletedBanner()).toBeInTheDocument();
    expect(screen.queryByText('Buyer was restored.')).toBeNull();
    await u.click(screen.getByRole('button', { name: 'Restore role' }));
    expect(await screen.findByText('Buyer was restored.')).toBeInTheDocument();
    expect(pageRegion()).toHaveTextContent('');
    expect(deletedBanner()).toBeNull();
    expect(deleteButton()).toBeInTheDocument();
  });

  it('a restore turns the list editable without a remount', async () => {
    stubFetch([json(200, LIVE)]);
    const u = userEvent.setup();
    show({ role: DELETED });
    const section = h1().closest('section')!;
    const list = pageRegion().previousElementSibling;
    const restore = section.children[1];
    await u.click(screen.getByRole('button', { name: 'Restore role' }));
    expect(await screen.findByRole('checkbox', { name: EDIT })).toBeInTheDocument();
    expect(pageRegion().previousElementSibling).toBe(list);
    expect(section.children[1]).toBe(restore);
  });
});

describe('Delete role — refusals and lost answers', () => {
  it('people still hold it: the sentence as sent under "Not deleted", Close only, one re-read on Close, the page still live', async () => {
    const calls = stubFetch([refused('role.has_holders', HAS_HOLDERS), json(200, { ...LIVE, holder_count: 3 })]);
    const u = userEvent.setup();
    show();
    await openDialog(u);
    await confirm(u);
    expect(await within(dialog()).findByText(HAS_HOLDERS)).toBeInTheDocument();
    expect(within(dialog()).getByText('Not deleted')).toBeInTheDocument();
    expect(within(dialog()).getAllByRole('button').map((b) => b.textContent)).toEqual(['Close']);
    await u.click(within(dialog()).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(calls.map((c) => c.method)).toEqual(['DELETE', 'GET']));
    await quiet();
    expect(calls).toHaveLength(2);
    expect(deleteButton()).toBeInTheDocument();
    expect(pageRegion()).toHaveTextContent('');
    expect(nav.refresh).not.toHaveBeenCalled();
  });

  it('a 403 names the permission and keeps Delete role', async () => {
    stubFetch([problem(403, 'permission-denied')]);
    const u = userEvent.setup();
    show();
    await openDialog(u);
    await confirm(u);
    expect(await within(dialog()).findByText('Delete and restore roles')).toBeInTheDocument();
    expect(dialog()).toHaveTextContent('This needs the Delete and restore roles permission, which you no longer have. Your workspace administrator can grant it.');
    expect(within(dialog()).getByRole('button', { name: 'Delete role' })).toBeInTheDocument();
  });

  it('a lost answer, then Cancel, and the re-read finds it deleted: focus on the h1, the deleted page, unsaved ticks gone, one refresh', async () => {
    const reread = held();
    stubFetch([
      () => {
        throw new TypeError('offline');
      },
      reread.reply,
    ]);
    const u = userEvent.setup();
    show();
    await tick(u);
    await openDialog(u);
    await confirm(u);
    expect(await within(dialog()).findByText("We can't tell whether Buyer was deleted. Press Delete role to try again.")).toBeInTheDocument();
    expect(within(dialog()).getByRole('button', { name: 'Delete role' })).toBeInTheDocument();
    await u.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    // The dialog gives focus back to its opener first; the answer then takes that button away.
    await waitFor(() => expect(deleteButton()).toHaveFocus());
    reread.release(json(200, DELETED));
    await waitFor(() => expect(deletedBanner()).toBeInTheDocument());
    await waitFor(() => expect(h1()).toHaveFocus());
    expect(screen.queryByText(EDIT)).toBeNull();
    await quiet();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });
});

describe('Delete role — late answers', () => {
  /** A save whose own re-read is still out when the role is deleted. */
  const saveThenDelete = async (deleteReread: Response) => {
    const late = held();
    const calls = stubFetch([json(200, SAVED_LIVE), late.reply, empty(204), deleteReread]);
    const u = userEvent.setup();
    show();
    await tick(u);
    await save(u);
    await waitFor(() => expect(calls.map((c) => c.method)).toEqual(['PATCH', 'GET']));
    await openDialog(u);
    await confirm(u);
    await waitFor(() => expect(pageRegion()).toHaveTextContent(AFTER));
    expect(calls.map((c) => c.method)).toEqual(['PATCH', 'GET', 'DELETE', 'GET']);
    late.release(json(200, SAVED_LIVE));
    await quiet();
  };

  it('a save\'s re-read landing after the delete\'s own does not turn the page live', async () => {
    await saveThenDelete(json(200, { ...SAVED_LIVE, archived_at: DELETED.archived_at }));
    expect(deletedBanner()).toBeInTheDocument();
    expect(deleteButton()).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('nor when the delete\'s own re-read failed', async () => {
    await saveThenDelete(json(503, {}));
    expect(screen.getByText(REREAD_FAILED)).toBeInTheDocument();
    expect(deleteButton()).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('a save answered after the 204, whose re-read then fails: no error over the deleted page, no "saved", the message stands', async () => {
    const late = held();
    const calls = stubFetch([late.reply, empty(204), json(200, DELETED), json(503, {})]);
    const u = userEvent.setup();
    show();
    await tick(u);
    await save(u);
    await openDialog(u);
    await confirm(u);
    await waitFor(() => expect(pageRegion()).toHaveTextContent(AFTER));
    late.release(json(200, SAVED_LIVE));
    await waitFor(() => expect(calls).toHaveLength(4));
    await quiet();
    expect(screen.queryByText(REREAD_FAILED)).toBeNull();
    expect(screen.queryByText(SAVED)).toBeNull();
    expect(pageRegion()).toHaveTextContent(AFTER);
    expect(deletedBanner()).toBeInTheDocument();
  });

  it('a restore answered after a later 204 does not turn the page live', async () => {
    // Restore sent; its answer is slow. Retry reads the role live (the restore had committed), the person deletes it,
    // and only then does the restore's own 200 arrive.
    const slow = held();
    stubFetch([refused('role.is_not_archived', 'X-planted sentence'), json(500, {}), slow.reply, json(200, LIVE), empty(204), json(200, DELETED)]);
    const u = userEvent.setup();
    show({ role: DELETED });
    await u.click(screen.getByRole('button', { name: 'Restore role' }));
    const retry = await screen.findByRole('button', { name: 'Retry' });
    await u.click(screen.getByRole('button', { name: 'Restore role' }));
    await u.click(retry);
    await waitFor(() => expect(deleteButton()).toBeInTheDocument());
    await openDialog(u);
    await confirm(u);
    await waitFor(() => expect(pageRegion()).toHaveTextContent(AFTER));
    slow.release(json(200, LIVE));
    await quiet();
    expect(deletedBanner()).toBeInTheDocument();
    expect(deleteButton()).toBeNull();
    expect(screen.queryByText('Buyer was restored.')).toBeNull();
  });
});

describe('Delete role — its own re-read hides the record (delete-swap, branch A1)', () => {
  for (const [st, answer, heading] of [
    [403, () => problem(403, 'permission-denied'), "You don't have access to roles."],
    [404, () => problem(404, 'not-found'), "We couldn't find that."],
  ] as const) {
    it(`a 204 whose re-read answers ${st}: focus moves once, to "${heading}"; nothing says it was deleted; one refresh; no dialog`, async () => {
      const calls = stubFetch([empty(204), answer()]);
      const u = userEvent.setup();
      show();
      await openDialog(u);
      const stops: string[] = [];
      const rec = (e: FocusEvent) => {
        const t = e.target as HTMLElement;
        stops.push(`${t.tagName} ${t.textContent?.trim()}`);
      };
      document.addEventListener('focusin', rec);
      try {
        await confirm(u);
        await screen.findByRole('heading', { level: 1, name: heading });
        await quiet();
      } finally {
        document.removeEventListener('focusin', rec);
      }
      const pressed = stops.findIndex((s) => s.startsWith('BUTTON'));
      expect(stops[pressed]).toBe('BUTTON Delete role');
      expect(stops.slice(pressed + 1)).toEqual([`H1 ${heading}`]);
      expect(screen.getByRole('heading', { level: 1, name: heading })).toHaveFocus();
      expect(document.body.textContent).not.toContain('Buyer was deleted');
      expect(nav.refresh).toHaveBeenCalledTimes(1);
      expect(calls.map((c) => c.method)).toEqual(['DELETE', 'GET']);
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  }
});

describe('Delete role — on the page New role has just opened', () => {
  const DOUBT = "We couldn't tell whether Counter was created too, so check the list of roles.";
  /** The page's own, not the permission checklist's. */
  const hiddenRegions = () => [...document.querySelectorAll('section > .visually-hidden[role="status"]')].map((r) => r.textContent);

  it('one hidden region for both: after the delete it says only that, and the doubt about the other role stays on screen', async () => {
    leaveArrivalMessage(`/admin/roles/${ROLE_A}`, `Buyer was created. ${DOUBT}`, DOUBT);
    stubFetch([empty(204), json(200, DELETED)]);
    const u = userEvent.setup();
    show();
    await waitFor(() => expect(hiddenRegions()).toEqual([`Buyer was created. ${DOUBT}`]));
    await openDialog(u);
    await confirm(u);
    await waitFor(() => expect(hiddenRegions()).toEqual([AFTER]));
    expect(pageRegion()).toHaveTextContent(AFTER);
    expect(deletedBanner()).toBeInTheDocument();
    const shown = screen.getByText(DOUBT);
    expect(shown.closest('.visually-hidden')).toBeNull();
  });

  it('the header holds the name, then Delete role, then the description, unless the form below has it to edit', () => {
    for (const [canEdit, held] of [
      [false, ['Buyer', 'Delete role', 'Buys stock.']],
      [true, ['Buyer', 'Delete role']],
    ] as const) {
      const { container, unmount } = show({ role: { ...LIVE, description: 'Buys stock.' }, canEdit });
      expect([...container.querySelector('header')!.children].map((e) => e.textContent)).toEqual(held);
      unmount();
    }
  });
});

describe('Delete role — which reading the page keeps', () => {
  const closeRefusal = async (u: U) => {
    await openDialog(u);
    await confirm(u);
    await u.click(await within(dialog()).findByRole('button', { name: 'Close' }));
  };

  it('a reading sent before a save whose re-read failed does not replace it: the error stays, and no save bar comes back', async () => {
    const slow = held();
    const calls = stubFetch([refused('role.has_holders', HAS_HOLDERS), slow.reply, json(200, SAVED_LIVE), json(503, {})]);
    const u = userEvent.setup();
    show();
    await closeRefusal(u);
    await waitFor(() => expect(calls).toHaveLength(2));
    await tick(u);
    await save(u);
    expect(await screen.findByText(REREAD_FAILED)).toBeInTheDocument();
    slow.release(json(200, LIVE));
    await quiet();
    expect(screen.getByText(REREAD_FAILED)).toBeInTheDocument();
    expect(screen.getByText(SAVED)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
    expect(screen.getByRole('checkbox', { name: EDIT })).toBeChecked();
  });

  /** A save whose re-read failed, its Retry still out, then a second save that was read back. */
  const retryOvertaken = async (more: Array<Response | (() => Response | Promise<Response>)>) => {
    const slow = held();
    const calls = stubFetch([json(200, SAVED_LIVE), json(503, {}), slow.reply, json(200, LIVE), json(200, { ...LIVE }), ...more]);
    const u = userEvent.setup();
    show();
    await tick(u);
    await save(u);
    await u.click(await screen.findByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(calls).toHaveLength(3));
    await tick(u);
    await save(u);
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(1));
    return { u, calls, slow };
  };

  it('a Retry overtaken by a newer reading takes the error away, and does not bring its older role back', async () => {
    const { slow } = await retryOvertaken([]);
    expect(screen.getByText(REREAD_FAILED)).toBeInTheDocument();
    slow.release(json(200, SAVED_LIVE));
    await waitFor(() => expect(screen.queryByText(REREAD_FAILED)).toBeNull());
    expect(h1()).toHaveFocus();
    expect(screen.getByRole('checkbox', { name: EDIT })).not.toBeChecked();
    await quiet();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });

  it('a Retry that lands after a delete already took the error away leaves the focus where the person put it', async () => {
    const slow = held();
    const calls = stubFetch([json(200, SAVED_LIVE), json(503, {}), slow.reply, empty(204), json(200, DELETED)]);
    const u = userEvent.setup();
    show();
    await tick(u);
    await save(u);
    await u.click(await screen.findByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(calls).toHaveLength(3));
    await openDialog(u);
    await confirm(u);
    const restore = await screen.findByRole('button', { name: 'Restore role' });
    await waitFor(() => expect(pageRegion()).toHaveTextContent(AFTER));
    expect(screen.queryByText(REREAD_FAILED)).toBeNull();
    restore.focus();
    slow.release(json(200, SAVED_LIVE));
    await quiet();
    expect(restore).toHaveFocus();
    expect(deletedBanner()).toBeInTheDocument();
  });

  it('but not when a later re-read has failed since: that error is about something newer', async () => {
    const { u, calls, slow } = await retryOvertaken([
      () => {
        throw new TypeError('offline');
      },
      json(503, {}),
    ]);
    await openDialog(u);
    await confirm(u);
    await within(dialog()).findByText(/We can't tell whether Buyer was deleted/);
    await u.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(calls).toHaveLength(7));
    await quiet();
    slow.release(json(200, SAVED_LIVE));
    await quiet();
    expect(screen.getByText(REREAD_FAILED)).toBeInTheDocument();
  });

  it('nor when it is the Retry that is shown and a later re-read has failed: the warning stays over the older role', async () => {
    const slow = held();
    const calls = stubFetch([
      json(200, SAVED_LIVE),
      json(503, {}),
      slow.reply,
      () => {
        throw new TypeError('offline');
      },
      json(503, {}),
    ]);
    const u = userEvent.setup();
    show();
    await tick(u);
    await save(u);
    await u.click(await screen.findByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(calls).toHaveLength(3));
    await openDialog(u);
    await confirm(u);
    await within(dialog()).findByText(/We can't tell whether Buyer was deleted/);
    await u.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(calls).toHaveLength(5));
    await quiet();
    slow.release(json(200, { ...SAVED_LIVE, holder_count: 1 }));
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(1));
    expect(screen.getByText(REREAD_FAILED)).toBeInTheDocument();
  });

  it('a Retry that reads the role still deleted leaves "was deleted" in the page\'s region', async () => {
    stubFetch([empty(204), json(503, {}), json(200, DELETED)]);
    const u = userEvent.setup();
    show();
    await openDialog(u);
    await confirm(u);
    await waitFor(() => expect(pageRegion()).toHaveTextContent(AFTER));
    await u.click(await screen.findByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull());
    expect(pageRegion()).toHaveTextContent(AFTER);
  });

  it('a Retry that reads the role live takes "was deleted" out of the page\'s region', async () => {
    stubFetch([empty(204), json(503, {}), json(200, LIVE)]);
    const u = userEvent.setup();
    show();
    await openDialog(u);
    await confirm(u);
    await waitFor(() => expect(pageRegion()).toHaveTextContent(AFTER));
    await u.click(await screen.findByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(deleteButton()).toBeInTheDocument());
    expect(pageRegion()).toHaveTextContent('');
  });

  it('a save\'s own re-read that finds the role deleted at its old permissions lists those, not the ticks', async () => {
    stubFetch([json(200, SAVED_LIVE), json(200, DELETED)]);
    const u = userEvent.setup();
    show();
    await tick(u);
    await save(u);
    await waitFor(() => expect(deletedBanner()).toBeInTheDocument());
    expect(screen.getByText(VIEW)).toBeInTheDocument();
    expect(screen.queryByText(EDIT)).toBeNull();
  });

  it('an unsaved tick does not come back when the deleted role is restored', async () => {
    stubFetch([empty(204), json(200, DELETED), json(200, { ...LIVE })]);
    const u = userEvent.setup();
    show();
    await tick(u);
    await openDialog(u);
    await confirm(u);
    await u.click(await screen.findByRole('button', { name: 'Restore role' }));
    expect(await screen.findByRole('checkbox', { name: EDIT })).not.toBeChecked();
  });
});
