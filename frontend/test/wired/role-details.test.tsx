import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: nav.refresh }) }));
/** Set: the next Save details throws instead of answering. */
const broken = vi.hoisted(() => ({ next: false }));
vi.mock('@/lib/permissions/wired', async (original) => {
  const real = await original<typeof import('@/lib/permissions/wired')>();
  const roleDetailsSave: typeof real.roleDetailsSave = (w) => {
    if (!broken.next) return real.roleDetailsSave(w);
    broken.next = false;
    return () => Promise.reject(new Error('planted'));
  };
  return { ...real, roleDetailsSave };
});
import { RolePage } from '@/app/(app)/admin/roles/[id]/RolePage';
import type { Permission } from '@/lib/api/permissions';
import type { Role } from '@/lib/api/roles';
import { ROLE_A, empty, held, json, problem, refused, renderWired, role, stubFetch } from './harness';

// A role's name and description on its page (roles-create-design.md §5, as corrected by roles-create-red.md M-6 and L-3).
// Every sentence is typed here independently of src/copy.

afterEach(() => {
  vi.unstubAllGlobals();
  nav.refresh.mockReset();
});

const PERMS: Permission[] = [
  { code: 'role.view', module: 'Modules\\UserManagement', description: 'role: view', sod_rows: [], margin_side: 'none' },
  { code: 'role.edit', module: 'Modules\\UserManagement', description: 'role: edit', sod_rows: [], margin_side: 'none' },
];
const BUYER: Role = { ...role(ROLE_A, 'Buyer', ['role.view']), description: 'Buys things' };
const REREAD_FAILED = "We couldn't load this role again, so what's shown may be out of date.";
/** `RoleUpdate` / `SeparationOfDuty`, as served: the server checks the whole resulting role, on a rename too. */
const SPLIT = 'One role can\'t cover both sides of a job that has to be split: raise and approve purchase orders (SoD-1).';

const show = (r: Role = BUYER, o: { canEdit?: boolean; canDelete?: boolean } = {}) =>
  renderWired(<RolePage initial={{ role: r, permissions: PERMS }} canEdit={o.canEdit ?? true} canRestore canDelete={o.canDelete ?? false} />);
const nameField = () => screen.getByRole('textbox', { name: 'Name' });
const descriptionField = () => screen.getByRole('textbox', { name: 'Description (optional)' });
const saveButton = () => screen.getByRole('button', { name: 'Save details' });
const heading = () => screen.getByRole('heading', { level: 1 });
const pageRegion = () => heading().closest('section')!.lastElementChild as HTMLElement;
const editBox = () => screen.getByRole('checkbox', { name: 'Edit roles' });
const quiet = () => new Promise((r) => setTimeout(r, 40));
type U = ReturnType<typeof userEvent.setup>;
const retype = async (u: U, field: HTMLElement, text: string) => {
  await u.clear(field);
  if (text !== '') await u.type(field, text);
};
const sent = (calls: ReturnType<typeof stubFetch>) => JSON.parse(calls.find((c) => c.method === 'PATCH')!.body!) as unknown;

describe('Name and description — who gets the form', () => {
  it('a live custom role with the edit right only; never a built-in or deleted role, nor without the right', () => {
    for (const [r, canEdit, offered] of [
      [BUYER, true, true],
      [BUYER, false, false],
      [{ ...BUYER, is_system: true }, true, false],
      [{ ...BUYER, archived_at: '2026-12-23T10:00:00Z' }, true, false],
    ] as const) {
      const v = show(r, { canEdit });
      expect(screen.queryAllByRole('textbox')).toHaveLength(offered ? 2 : 0);
      v.unmount();
    }
  });
});

describe('Name and description — what is sent, and what is said', () => {
  it('the name alone sends {name}; focus on the h1, then "{old} is now called {new}." with the served name; one refresh', async () => {
    const served = { ...BUYER, name: 'Purchasing' };
    const calls = stubFetch([json(200, served), json(200, served)]);
    const u = userEvent.setup();
    show();
    const region = pageRegion();
    const focusAtMessage: Array<Element | null> = [];
    const observer = new MutationObserver(() => {
      if (region.textContent !== '' && focusAtMessage.length === 0) focusAtMessage.push(document.activeElement);
    });
    observer.observe(region, { childList: true, subtree: true, characterData: true });
    await retype(u, nameField(), ' Purchasing ');
    await u.click(saveButton());
    await waitFor(() => expect(region).toHaveTextContent('Buyer is now called Purchasing.'));
    observer.disconnect();
    expect(sent(calls)).toEqual({ name: ' Purchasing ' });
    expect(calls.map((c) => c.method)).toEqual(['PATCH', 'GET']);
    expect(focusAtMessage).toEqual([heading()]);
    expect(heading()).toHaveTextContent('Purchasing');
    expect(nameField()).toHaveValue('Purchasing');
    expect(screen.queryByRole('button', { name: 'Save details' })).toBeNull();
    await quiet();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });

  it('the description alone sends {description}; clearing it sends an empty text', async () => {
    const calls = stubFetch([json(200, { ...BUYER, description: '' }), json(200, { ...BUYER, description: '' })]);
    const u = userEvent.setup();
    show();
    await retype(u, descriptionField(), '');
    await u.click(saveButton());
    await waitFor(() => expect(pageRegion()).toHaveTextContent("Buyer's description was saved."));
    expect(sent(calls)).toEqual({ description: '' });
  });

  it('both: one request with both, one sentence', async () => {
    const served = { ...BUYER, name: 'Purchasing', description: 'Orders goods' };
    const calls = stubFetch([json(200, served), json(200, served)]);
    const u = userEvent.setup();
    show();
    await retype(u, nameField(), 'Purchasing');
    await retype(u, descriptionField(), 'Orders goods');
    await u.click(saveButton());
    await waitFor(() => expect(pageRegion()).toHaveTextContent('Buyer is now called Purchasing, and its description was saved.'));
    expect(sent(calls)).toEqual({ name: 'Purchasing', description: 'Orders goods' });
  });

  it('Save details is there only once something differs; spaces around the name are no change; an empty name is refused here, with nothing sent', async () => {
    const calls = stubFetch([]);
    const u = userEvent.setup();
    show();
    expect(screen.queryByRole('button', { name: 'Save details' })).toBeNull();
    await u.type(nameField(), '  ');
    expect(screen.queryByRole('button', { name: 'Save details' })).toBeNull();
    await u.type(nameField(), '{Enter}');
    await retype(u, nameField(), '   ');
    await u.click(saveButton());
    expect(await screen.findByText('Enter a name.')).toBeInTheDocument();
    expect(nameField()).toHaveFocus();
    expect(calls).toEqual([]);
  });

  it('the same description saved twice is announced twice: the region is emptied when a save is sent', async () => {
    const one = { ...BUYER, description: 'One' };
    const two = held();
    stubFetch([json(200, one), json(200, one), two.reply, json(200, { ...BUYER, description: 'Two' })]);
    const u = userEvent.setup();
    show();
    await retype(u, descriptionField(), 'One');
    await u.click(saveButton());
    await waitFor(() => expect(pageRegion()).toHaveTextContent("Buyer's description was saved."));
    await retype(u, descriptionField(), 'Two');
    await u.click(saveButton());
    await waitFor(() => expect(pageRegion()).toHaveTextContent(''));
    two.release(json(200, { ...BUYER, description: 'Two' }));
    await waitFor(() => expect(pageRegion()).toHaveTextContent("Buyer's description was saved."));
  });
});

describe('Name and description — back to the saved values', () => {
  it('an "Enter a name." and a refusal both go with the button when the name is put back', async () => {
    stubFetch([refused('role.separation_of_duty', SPLIT)]);
    const u = userEvent.setup();
    show();
    await retype(u, nameField(), '   ');
    await u.click(saveButton());
    expect(await screen.findByText('Enter a name.')).toBeInTheDocument();
    await retype(u, nameField(), 'Buyer');
    expect(screen.queryByText('Enter a name.')).toBeNull();
    await u.type(nameField(), '2');
    expect(screen.queryByText('Enter a name.')).toBeNull();
    expect(nameField()).not.toHaveAttribute('aria-invalid');
    await retype(u, nameField(), 'Purchasing');
    await u.click(saveButton());
    expect(await screen.findByText(SPLIT)).toBeInTheDocument();
    await retype(u, nameField(), 'Buyer');
    expect(screen.queryByText(SPLIT)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save details' })).toBeNull();
    await u.type(nameField(), '2');
    expect(screen.queryByText(SPLIT)).toBeNull();
    expect(saveButton()).toBeInTheDocument();
  });
});

describe('Name and description — after a lost answer', () => {
  const LOST = "We can't tell whether your changes to Buyer were saved. Press Save details to try again.";
  const PURCHASING: Role = { ...BUYER, name: 'Purchasing' };
  const loseTheRename = async (more: Parameters<typeof stubFetch>[0]) => {
    const calls = stubFetch([
      () => {
        throw new TypeError('offline');
      },
      ...more,
    ]);
    const u = userEvent.setup();
    show();
    await retype(u, nameField(), 'Purchasing');
    await u.click(saveButton());
    expect(await screen.findByText(LOST)).toBeInTheDocument();
    return { u, calls };
  };
  const bodies = (calls: ReturnType<typeof stubFetch>) => calls.filter((c) => c.method === 'PATCH').map((c) => c.body);

  it('the old name put back is still sent, and the warning stays until then; the sentence does not say nothing was changed', async () => {
    const { u, calls } = await loseTheRename([json(200, BUYER), json(200, { ...BUYER })]);
    await retype(u, nameField(), 'Buyer');
    expect(screen.getByText(LOST)).toBeInTheDocument();
    await u.click(saveButton());
    await waitFor(() => expect(pageRegion()).toHaveTextContent('This role is called Buyer.'));
    expect(pageRegion()).not.toHaveTextContent('Nothing was changed');
    expect(bodies(calls)).toEqual(['{"name":"Purchasing"}', '{"name":"Buyer"}']);
    expect(screen.queryByText(LOST)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save details' })).toBeNull();
  });

  it('a refusal in between changes nothing of that: the earlier request may still have gone through', async () => {
    const { u, calls } = await loseTheRename([refused('role.separation_of_duty', SPLIT), json(200, BUYER), json(200, { ...BUYER })]);
    await u.click(saveButton());
    expect(await screen.findByText(SPLIT)).toBeInTheDocument();
    await retype(u, nameField(), 'Buyer');
    await u.click(saveButton());
    await waitFor(() => expect(pageRegion()).toHaveTextContent('This role is called Buyer.'));
    expect(bodies(calls)[2]).toBe('{"name":"Buyer"}');
  });

  it('a permission save that reads the new name settles it: the warning and the button go', async () => {
    const both: Role = { ...PURCHASING, permission_codes: ['role.edit', 'role.view'] };
    const { u } = await loseTheRename([json(200, both), json(200, { ...both })]);
    await u.click(editBox());
    await u.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(heading()).toHaveTextContent('Purchasing'));
    expect(screen.queryByText(LOST)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save details' })).toBeNull();
  });

  it('but the old name put back before that is kept, and can be saved', async () => {
    const both: Role = { ...PURCHASING, permission_codes: ['role.edit', 'role.view'] };
    const { u } = await loseTheRename([json(200, both), json(200, { ...both })]);
    await retype(u, nameField(), 'Buyer');
    await u.click(editBox());
    await u.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(heading()).toHaveTextContent('Purchasing'));
    expect(nameField()).toHaveValue('Buyer');
    expect(saveButton()).toBeInTheDocument();
    expect(screen.queryByText(LOST)).toBeNull();
  });
});

describe('Name and description — one save at a time with the permission boxes', () => {
  const CODES = ['role.edit', 'role.view'];
  const PURCHASING: Role = { ...BUYER, name: 'Purchasing' };
  const CODED: Role = { ...BUYER, permission_codes: CODES };
  const BOTH: Role = { ...PURCHASING, permission_codes: CODES };
  const OTHER_OUT = "This wasn't sent, because your other changes to this role were still being saved. Try again in a moment.";
  type Label = 'Save details' | 'Save changes';
  const button = (name: Label) => screen.getByRole('button', { name });
  const writes = (calls: ReturnType<typeof stubFetch>) => calls.filter((c) => c.method === 'PATCH').map((c) => Object.keys(JSON.parse(c.body!) as object).join());
  const settled = () => waitFor(() => expect(document.querySelector('[aria-busy="true"]')).toBeNull());
  /** Both edited, `first` held by the server, and `second` pressed meanwhile. */
  const pressBoth = async (first: Label, second: Label, more: Parameters<typeof stubFetch>[0]) => {
    const out = held();
    const calls = stubFetch([out.reply, ...more]);
    const u = userEvent.setup();
    const v = show();
    await retype(u, nameField(), 'Purchasing');
    await u.click(editBox());
    await u.click(button(first));
    await u.click(button(second));
    expect(await screen.findByText(OTHER_OUT)).toBeInTheDocument();
    return { u, v, calls, out };
  };

  it('the second press is refused with a sentence and keeps everything; pressed again later it goes, and both changes are shown', async () => {
    for (const [first, second, body, order] of [
      ['Save details', 'Save changes', PURCHASING, ['name', 'permission_codes']],
      ['Save changes', 'Save details', CODED, ['permission_codes', 'name']],
    ] as const) {
      for (const reread of [() => json(200, { ...body }), () => json(503, {})]) {
        const { u, v, calls, out } = await pressBoth(first, second, [reread(), json(200, BOTH), json(200, { ...BOTH })]);
        await waitFor(() => expect(screen.getByText('Not saved')).toHaveFocus());
        expect(nameField()).toHaveValue('Purchasing');
        expect(editBox()).toBeChecked();
        expect(button(second)).not.toHaveAttribute('aria-busy');
        expect(writes(calls)).toEqual([order[0]]);
        out.release(json(200, body));
        await settled();
        await quiet();
        expect(writes(calls)).toEqual([order[0]]);
        await u.click(button(second));
        await waitFor(() => expect(writes(calls)).toEqual([...order]));
        await settled();
        await waitFor(() => expect(heading()).toHaveTextContent('Purchasing'));
        expect(editBox()).toBeChecked();
        expect(screen.queryByText(OTHER_OUT)).toBeNull();
        expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Save details' })).toBeNull();
        v.unmount();
      }
    }
  });

  it('ticks discarded after the refused press are never sent', async () => {
    const { u, calls, out } = await pressBoth('Save details', 'Save changes', [json(200, { ...PURCHASING })]);
    await u.click(screen.getByRole('button', { name: /Discard/ }));
    expect(screen.queryByText(OTHER_OUT)).toBeNull();
    out.release(json(200, PURCHASING));
    await settled();
    await quiet();
    expect(writes(calls)).toEqual(['name']);
    expect(editBox()).not.toBeChecked();
  });

  it('however the first save ends, a later press of the other goes out', async () => {
    for (const answer of [
      () => refused('role.separation_of_duty', SPLIT),
      () => refused('transaction.contention', 'X-planted contention sentence'),
      () => problem(422, 'validation-failed', { errors: [{ pointer: '/name', code: 'too_long', message: 'X' }] }),
      () => problem(403, 'permission-denied'),
      () => problem(404, 'not-found'),
      () => json(503, {}),
      () => json(200, { nope: 1 }),
    ]) {
      const { u, v, calls, out } = await pressBoth('Save details', 'Save changes', [json(200, CODED), json(200, { ...CODED })]);
      out.release(answer());
      await settled();
      await u.click(button('Save changes'));
      await waitFor(() => expect(writes(calls)).toEqual(['name', 'permission_codes']));
      await settled();
      v.unmount();
    }
  });

  it('also when the first save throws', async () => {
    broken.next = true;
    const calls = stubFetch([json(200, CODED), json(200, { ...CODED })]);
    const u = userEvent.setup();
    show();
    await retype(u, nameField(), 'Purchasing');
    await u.click(editBox());
    await u.click(button('Save details'));
    expect(await screen.findByText("We couldn't reach the server.")).toBeInTheDocument();
    await u.click(button('Save changes'));
    await waitFor(() => expect(writes(calls)).toEqual(['permission_codes']));
  });

  it('also when the first save never answers: it ends at its time limit', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const calls = stubFetch(['hang', json(200, CODED), json(200, { ...CODED })]);
      const u = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      show();
      await retype(u, nameField(), 'Purchasing');
      await u.click(editBox());
      await u.click(button('Save details'));
      await u.click(button('Save changes'));
      expect(await screen.findByText(OTHER_OUT)).toBeInTheDocument();
      await vi.advanceTimersByTimeAsync(30_000);
      await settled();
      await u.click(button('Save changes'));
      await waitFor(() => expect(writes(calls)).toEqual(['name', 'permission_codes']));
    } finally {
      vi.useRealTimers();
    }
  });

  it('leaving the page sends nothing more', async () => {
    const { v, calls, out } = await pressBoth('Save details', 'Save changes', []);
    v.unmount();
    out.release(json(200, PURCHASING));
    await quiet();
    expect(writes(calls)).toEqual(['name']);
  });

  it('the pressed button stays, busy, when the name is put back while its save is out', async () => {
    stubFetch([held().reply]);
    const u = userEvent.setup();
    show();
    await retype(u, nameField(), 'Purchasing');
    await u.click(button('Save details'));
    await retype(u, nameField(), 'Buyer');
    expect(button('Save details')).toHaveAttribute('aria-busy', 'true');
  });
});

describe('Name and description — typing is not disturbed', () => {
  it('a permission save or a rename answered while a text field has the focus leaves it there', async () => {
    const CODED: Role = { ...BUYER, permission_codes: ['role.edit', 'role.view'] };
    const slow = held();
    const renamed: Role = { ...CODED, name: 'Purchasing' };
    stubFetch([slow.reply, json(200, CODED), json(200, renamed), json(200, { ...renamed })]);
    const u = userEvent.setup();
    show();
    await u.click(editBox());
    await u.click(screen.getByRole('button', { name: 'Save changes' }));
    await retype(u, nameField(), 'Purch');
    slow.release(json(200, CODED));
    expect(await screen.findByText("This role's permissions are saved.")).toBeInTheDocument();
    expect(nameField()).toHaveFocus();
    await u.type(nameField(), 'asing{Enter}');
    await waitFor(() => expect(pageRegion()).toHaveTextContent('Buyer is now called Purchasing.'));
    expect(nameField()).toHaveFocus();
  });

  it('a re-read that fails while a text field has the focus leaves it there: the error is shown, and its heading said', async () => {
    const out = held();
    stubFetch([out.reply, json(503, {})]);
    const u = userEvent.setup();
    show();
    await u.click(editBox());
    await u.click(screen.getByRole('button', { name: 'Save changes' }));
    await u.type(nameField(), ' a');
    out.release(json(200, { ...BUYER, permission_codes: ['role.edit', 'role.view'] }));
    expect(await screen.findByText(REREAD_FAILED)).toBeInTheDocument();
    await u.keyboard('bcd');
    expect(nameField()).toHaveValue('Buyer abcd');
    await waitFor(() => expect(pageRegion()).toHaveTextContent(/^Something went wrong on our side\.$/));
  });

  it('after a rename sent with Enter, both are said: what was saved, and that the re-read failed', async () => {
    const served: Role = { ...BUYER, name: 'Purchasing' };
    stubFetch([json(200, served), json(503, {})]);
    const u = userEvent.setup();
    show();
    await u.clear(nameField());
    await u.type(nameField(), 'Purchasing{Enter}');
    expect(await screen.findByText(REREAD_FAILED)).toBeInTheDocument();
    expect(nameField()).toHaveFocus();
    await waitFor(() => expect(pageRegion()).toHaveTextContent(/^Buyer is now called Purchasing\. Something went wrong on our side\.$/));
  });

  it('what was said about a failed re-read goes with the error, when Retry finds the role deleted', async () => {
    const served: Role = { ...BUYER, name: 'Purchasing' };
    stubFetch([json(200, served), json(503, {}), json(200, { ...served, archived_at: '2026-12-23T10:00:00Z' })]);
    const u = userEvent.setup();
    show();
    await u.clear(nameField());
    await u.type(nameField(), 'Purchasing{Enter}');
    await waitFor(() => expect(pageRegion()).toHaveTextContent(/went wrong on our side\.$/));
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.queryByText(REREAD_FAILED)).toBeNull());
    expect(pageRegion()).toBeEmptyDOMElement();
  });

  it('the same after a Retry that failed too, with the focus on its button', async () => {
    const served: Role = { ...BUYER, name: 'Purchasing' };
    const calls = stubFetch([json(200, served), json(503, {}), json(503, {}), json(200, { ...served, archived_at: '2026-12-23T10:00:00Z' })]);
    const u = userEvent.setup();
    show();
    await u.clear(nameField());
    await u.type(nameField(), 'Purchasing{Enter}');
    await waitFor(() => expect(pageRegion()).toHaveTextContent(/went wrong on our side\.$/));
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(calls).toHaveLength(3));
    await quiet();
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.queryByText(REREAD_FAILED)).toBeNull());
    expect(pageRegion()).toBeEmptyDOMElement();
  });

  it('a space after the name, or in an empty description, is not unsaved typing: the field follows the server', async () => {
    const EMPTY: Role = { ...BUYER, description: '' };
    const served: Role = { ...EMPTY, name: 'Buying', description: 'By a colleague', permission_codes: ['role.edit', 'role.view'] };
    stubFetch([json(200, served), json(200, { ...served })]);
    const u = userEvent.setup();
    show(EMPTY);
    await u.type(nameField(), ' ');
    await u.type(descriptionField(), '  ');
    expect(screen.queryByRole('button', { name: 'Save details' })).toBeNull();
    await u.click(editBox());
    await u.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(nameField()).toHaveValue('Buying'));
    expect(descriptionField()).toHaveValue('By a colleague');
    expect(screen.queryByRole('button', { name: 'Save details' })).toBeNull();
  });

  it('a description replaced by spaces only is sent as empty', async () => {
    const served: Role = { ...BUYER, description: '' };
    const calls = stubFetch([json(200, served), json(200, { ...served })]);
    const u = userEvent.setup();
    show();
    await retype(u, descriptionField(), '   ');
    await u.click(saveButton());
    await waitFor(() => expect(pageRegion()).toHaveTextContent("Buyer's description was saved."));
    expect(sent(calls)).toEqual({ description: '' });
  });
});

describe('Name and description — beside the permission boxes', () => {
  it('unsaved ticks survive a rename; the rename sends no permissions', async () => {
    const served = { ...BUYER, name: 'Purchasing' };
    const calls = stubFetch([json(200, served), json(200, { ...served })]);
    const u = userEvent.setup();
    show();
    await u.click(editBox());
    await retype(u, nameField(), 'Purchasing');
    await u.click(saveButton());
    await waitFor(() => expect(pageRegion()).toHaveTextContent('Buyer is now called Purchasing.'));
    expect(editBox()).toBeChecked();
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeInTheDocument();
    expect(sent(calls)).toEqual({ name: 'Purchasing' });
  });

  it('unsaved typing survives a permission save, field by field: the untouched one follows the server', async () => {
    const served = { ...BUYER, permission_codes: ['role.edit', 'role.view'], description: 'Changed by someone else' };
    stubFetch([json(200, served), json(200, served)]);
    const u = userEvent.setup();
    show();
    await retype(u, nameField(), 'Purch');
    await u.click(editBox());
    await u.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(descriptionField()).toHaveValue('Changed by someone else'));
    expect(nameField()).toHaveValue('Purch');
    // Not "your changes to this role": the name above is not saved.
    expect(screen.getByText("This role's permissions are saved.")).toBeInTheDocument();
  });
});

describe('The permission boxes — their notice belongs to the codes it was raised over', () => {
  const STILL_HERE = "Your changes may not have been saved. They're still here: press Save changes to send them again.";
  const PURCHASING: Role = { ...BUYER, name: 'Purchasing' };
  const saveChanges = () => screen.getByRole('button', { name: 'Save changes' });

  it('a lost answer, then a rename whose re-read has the new codes: the save landed, so nothing says to press again', async () => {
    const landed: Role = { ...PURCHASING, permission_codes: ['role.edit', 'role.view'] };
    stubFetch([json(503, {}), json(200, landed), json(200, { ...landed })]);
    const u = userEvent.setup();
    show();
    await u.click(editBox());
    await u.click(saveChanges());
    expect(await screen.findByText(STILL_HERE)).toBeInTheDocument();
    await retype(u, nameField(), 'Purchasing');
    await u.click(saveButton());
    await waitFor(() => expect(pageRegion()).toHaveTextContent('Buyer is now called Purchasing.'));
    expect(editBox()).toBeChecked();
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
    expect(screen.queryByText(STILL_HERE)).toBeNull();
  });

  it('the same with the old codes: the changes are still here, and so is the notice', async () => {
    stubFetch([json(503, {}), json(200, PURCHASING), json(200, { ...PURCHASING })]);
    const u = userEvent.setup();
    show();
    await u.click(editBox());
    await u.click(saveChanges());
    expect(await screen.findByText(STILL_HERE)).toBeInTheDocument();
    await retype(u, nameField(), 'Purchasing');
    await u.click(saveButton());
    await waitFor(() => expect(pageRegion()).toHaveTextContent('Buyer is now called Purchasing.'));
    expect(screen.getByText(STILL_HERE)).toBeInTheDocument();
    expect(saveChanges()).toBeInTheDocument();
    expect(heading()).toHaveFocus();
  });

  const CHANGED = "We can't tell whether your changes were saved. This role's permissions have changed since. Reload the page to see them as they are now, then make any of your changes that are missing.";
  /** Save changes is out while a Retry reads the role with `codes`; then the save's answer is lost. */
  const lostAfterReading = async (codes: string[]) => {
    const out = held();
    const calls = stubFetch([json(200, PURCHASING), json(503, {}), out.reply, json(200, { ...PURCHASING, permission_codes: codes })]);
    const u = userEvent.setup();
    show();
    await retype(u, nameField(), 'Purchasing');
    await u.click(saveButton());
    const retry = await screen.findByRole('button', { name: 'Retry' });
    await u.click(editBox());
    await u.click(saveChanges());
    await u.click(retry);
    await waitFor(() => expect(screen.queryByText(REREAD_FAILED)).toBeNull());
    expect(calls).toHaveLength(4);
    out.release(json(503, {}));
    await quiet();
  };

  it("a lost answer after a colleague's change was read: we can't tell, with the focus", async () => {
    await lostAfterReading([]);
    expect(screen.getByText(CHANGED, { selector: 'p' })).toBeInTheDocument();
    expect(screen.getByText('Something went wrong on our side.')).toHaveFocus();
    expect(screen.queryByText(STILL_HERE)).toBeNull();
  });

  it('a lost answer after exactly the sent codes were read: nothing is said', async () => {
    await lostAfterReading(['role.view', 'role.edit']);
    expect(editBox()).toBeChecked();
    expect(screen.queryByText(CHANGED)).toBeNull();
    expect(screen.queryByText(STILL_HERE)).toBeNull();
  });

  it("a colleague's change read after the lost answer replaces the notice; the next save that works takes it away", async () => {
    const theirs: Role = { ...PURCHASING, permission_codes: [] };
    const mine: Role = { ...PURCHASING, permission_codes: ['role.edit'] };
    stubFetch([json(503, {}), json(200, theirs), json(200, { ...theirs }), json(200, mine), json(200, { ...mine })]);
    const u = userEvent.setup();
    show();
    await u.click(editBox());
    await u.click(saveChanges());
    expect(await screen.findByText(STILL_HERE)).toBeInTheDocument();
    await retype(u, nameField(), 'Purchasing');
    await u.click(saveButton());
    expect(await screen.findByText(CHANGED, { selector: 'p' })).toBeInTheDocument();
    expect(screen.queryByText(STILL_HERE)).toBeNull();
    await u.click(editBox());
    await u.click(saveChanges());
    await waitFor(() => expect(screen.queryByText(CHANGED)).toBeNull());
  });

  it.each([
    ["a colleague's", []],
    ['the old', ['role.view']],
  ] as const)('once the sent codes were read, a later read with %s codes brings no notice back', async (_, later) => {
    const landed: Role = { ...PURCHASING, permission_codes: ['role.view', 'role.edit'] };
    const after: Role = { ...landed, name: 'Procurement', permission_codes: [...later] };
    const calls = stubFetch([json(503, {}), json(200, landed), json(200, { ...landed }), json(200, after), json(200, { ...after })]);
    const u = userEvent.setup();
    show();
    await u.click(editBox());
    await u.click(saveChanges());
    expect(await screen.findByText(STILL_HERE)).toBeInTheDocument();
    await retype(u, nameField(), 'Purchasing');
    await u.click(saveButton());
    await waitFor(() => expect(screen.queryByText(STILL_HERE)).toBeNull());
    expect(editBox()).toBeChecked();
    await retype(u, nameField(), 'Procurement');
    await u.click(saveButton());
    await waitFor(() => expect(calls).toHaveLength(5));
    await screen.findByRole('heading', { level: 1, name: 'Procurement' });
    await quiet();
    expect(screen.queryByText(CHANGED)).toBeNull();
    expect(screen.queryByText(STILL_HERE)).toBeNull();
  });

  it('a refusal answered after a Retry read other codes is still shown, with the focus', async () => {
    const out = held();
    const calls = stubFetch([json(200, PURCHASING), json(503, {}), out.reply, json(200, { ...PURCHASING, permission_codes: [] })]);
    const u = userEvent.setup();
    show();
    await retype(u, nameField(), 'Purchasing');
    await u.click(saveButton());
    const retry = await screen.findByRole('button', { name: 'Retry' });
    await u.click(editBox());
    await u.click(saveChanges());
    await u.click(retry);
    await waitFor(() => expect(screen.queryByText(REREAD_FAILED)).toBeNull());
    expect(calls).toHaveLength(4);
    out.release(refused('role.separation_of_duty', SPLIT));
    expect(await screen.findByText(SPLIT)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('Not saved')).toHaveFocus());
  });
});

describe('Name and description — after a restore', () => {
  it('"Buyer was restored." goes when the role is renamed', async () => {
    const renamed: Role = { ...BUYER, name: 'Purchasing' };
    stubFetch([json(200, { ...BUYER }), json(200, renamed), json(200, { ...renamed })]);
    const u = userEvent.setup();
    show({ ...BUYER, archived_at: '2026-12-23T10:00:00Z' });
    await u.click(screen.getByRole('button', { name: 'Restore role' }));
    expect(await screen.findByText('Buyer was restored.')).toBeInTheDocument();
    await retype(u, nameField(), 'Purchasing');
    await u.click(saveButton());
    await waitFor(() => expect(pageRegion()).toHaveTextContent('Buyer is now called Purchasing.'));
    expect(screen.queryByText('Buyer was restored.')).toBeNull();
    expect(heading()).toHaveFocus();
  });
});

describe('Name and description — refusals and lost answers', () => {
  it('a separation-of-duty refusal of a rename: the sentence as sent under "Not saved", focus there, the typing kept', async () => {
    const calls = stubFetch([refused('role.separation_of_duty', SPLIT)]);
    const u = userEvent.setup();
    show();
    await retype(u, nameField(), 'Purchasing');
    await u.click(saveButton());
    expect(await screen.findByText(SPLIT)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('Not saved')).toHaveFocus());
    expect(nameField()).toHaveValue('Purchasing');
    expect(heading()).toHaveTextContent('Buyer');
    expect(calls).toHaveLength(1);
    expect(nav.refresh).not.toHaveBeenCalled();
  });

  it('a 422 shows each sentence beside its field, focus on the first', async () => {
    stubFetch([
      problem(422, 'validation-failed', {
        errors: [
          { pointer: '/description', code: 'too_long', message: 'X-planted description sentence' },
          { pointer: '/name', code: 'too_long', message: 'X-planted name sentence' },
        ],
      }),
    ]);
    const u = userEvent.setup();
    show();
    await retype(u, nameField(), 'P');
    await retype(u, descriptionField(), 'D');
    await u.click(saveButton());
    await waitFor(() => expect(nameField()).toHaveAccessibleDescription(expect.stringContaining('X-planted name sentence')));
    expect(descriptionField()).toHaveAccessibleDescription(expect.stringContaining('X-planted description sentence'));
    expect(nameField()).toHaveFocus();
    expect(screen.queryByText('Not saved')).toBeNull();
  });

  it('a 403 names the permission; a lost answer says to press again, and the next press sends the same', async () => {
    const calls = stubFetch([
      problem(403, 'permission-denied'),
      () => {
        throw new TypeError('offline');
      },
      json(200, { ...BUYER, name: 'Purchasing' }),
      json(200, { ...BUYER, name: 'Purchasing' }),
    ]);
    const u = userEvent.setup();
    show();
    await retype(u, nameField(), 'Purchasing');
    await u.click(saveButton());
    expect((await screen.findByText('Not saved')).closest('[role], div')!.parentElement).toHaveTextContent('This needs the Edit roles permission, which you no longer have. Your workspace administrator can grant it.');
    await u.click(saveButton());
    expect(await screen.findByText("We can't tell whether your changes to Buyer were saved. Press Save details to try again.")).toBeInTheDocument();
    expect(screen.getByText("We couldn't reach the server.")).toBeInTheDocument();
    await u.click(saveButton());
    await waitFor(() => expect(pageRegion()).toHaveTextContent('Buyer is now called Purchasing.'));
    expect(calls.filter((c) => c.method === 'PATCH').map((c) => c.body)).toEqual(Array(3).fill('{"name":"Purchasing"}'));
    expect(screen.queryByText("We couldn't reach the server.")).toBeNull();
  });

  it('saved, but the re-read failed: the page shows the saved name, the region error, and the refresh waits for Retry', async () => {
    const served = { ...BUYER, name: 'Purchasing' };
    stubFetch([json(200, served), json(503, {}), json(200, served)]);
    const u = userEvent.setup();
    show();
    await retype(u, nameField(), 'Purchasing');
    await u.click(saveButton());
    expect(await screen.findByText(REREAD_FAILED)).toBeInTheDocument();
    expect(heading()).toHaveTextContent('Purchasing');
    expect(pageRegion()).toHaveTextContent('Buyer is now called Purchasing.');
    await quiet();
    expect(nav.refresh).toHaveBeenCalledTimes(0);
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(REREAD_FAILED)).toBeNull();
  });

  it('a re-read that answers 403 or 404 swaps the page, with one refresh', async () => {
    for (const [answer, title] of [
      [() => problem(403, 'permission-denied'), "You don't have access to roles."],
      [() => problem(404, 'not-found'), "We couldn't find that."],
    ] as const) {
      stubFetch([json(200, { ...BUYER, name: 'Purchasing' }), answer()]);
      const u = userEvent.setup();
      const v = show();
      await retype(u, nameField(), 'Purchasing');
      await u.click(saveButton());
      expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument();
      await quiet();
      expect(nav.refresh).toHaveBeenCalledTimes(1);
      v.unmount();
      nav.refresh.mockReset();
    }
  });
});

describe('Name and description — with a delete', () => {
  const DELETED: Role = { ...BUYER, archived_at: '2026-12-23T10:00:00Z' };

  it('a re-read that finds the role deleted: the form goes, focus on the h1, the sentence is said', async () => {
    stubFetch([json(200, { ...BUYER, name: 'Purchasing' }), json(200, { ...DELETED, name: 'Purchasing' })]);
    const u = userEvent.setup();
    show();
    await retype(u, nameField(), 'Purchasing');
    await u.click(saveButton());
    await waitFor(() => expect(pageRegion()).toHaveTextContent('Buyer is now called Purchasing.'));
    expect(screen.getByText(/This role was deleted on/)).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(heading()).toHaveFocus();
  });

  it('a save answered after the person\'s own delete says nothing and does not turn the page live, also when its re-read fails', async () => {
    for (const reread of [() => json(200, DELETED), () => json(503, {})]) {
      const late = held();
      const calls = stubFetch([late.reply, empty(204), json(200, DELETED), reread()]);
      const u = userEvent.setup();
      const v = show(BUYER, { canDelete: true });
      await retype(u, nameField(), 'Purchasing');
      await u.click(saveButton());
      await u.click(screen.getByRole('button', { name: 'Delete role' }));
      await u.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete role' }));
      const after = "Buyer was deleted. It's now in the archived roles.";
      await waitFor(() => expect(pageRegion()).toHaveTextContent(after));
      late.release(json(200, { ...BUYER, name: 'Purchasing' }));
      await waitFor(() => expect(calls).toHaveLength(4));
      await quiet();
      expect(pageRegion()).toHaveTextContent(after);
      expect(screen.getByText(/This role was deleted on/)).toBeInTheDocument();
      expect(screen.queryByRole('textbox')).toBeNull();
      expect(screen.queryByText(REREAD_FAILED)).toBeNull();
      v.unmount();
    }
  });
});
