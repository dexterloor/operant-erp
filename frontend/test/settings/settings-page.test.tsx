import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { isValidElement, type ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Read, ReadAnswer } from '@/lib/bff/reads';

// Workspace settings T-8 to T-11 (settings-design.md Revision 1 R1-4): the page, with the viewer's codes and the API's answers as
// the only inputs. The REAL loader runs over a recording read, so the list of operations is what the page really asked for, and
// the real wired action runs over a stand-in caller.

const SETTINGS = { display_name: 'Acme Trading Ltd', workspace: 'acme', default_currency_code: 'PHP' };
const VIEW = 'tenant_settings.view';
const EDIT = 'tenant_settings.edit';
const HISTORY = 'audit_log.view_record';
const NO_EVENTS = { items: [], next_cursor: null, previous_cursor: null, tenant_has_rows: true };
const v = vi.hoisted(() => {
  const state = {
    codes: [] as string[],
    operations: [] as string[],
    /** Each read's query, in the same order. */
    queries: [] as (string | undefined)[],
    answer: { kind: 'server-error' } as unknown,
    historyAnswer: { kind: 'server-error' } as unknown,
    calls: [] as unknown[][],
    saveAnswer: { kind: 'server-error' } as unknown,
    /** The live region's text at each router.refresh(). */
    refreshedWith: [] as string[],
  };
  return {
    state,
    router: { refresh: () => void state.refreshedWith.push(document.querySelector('[role="status"]')?.textContent ?? '(no region)') },
    caller: {
      call: async (...args: unknown[]) => {
        state.calls.push(args);
        return state.saveAnswer;
      },
    },
  };
});
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
  useRouter: () => v.router,
}));
vi.mock('@/app/(app)/currentViewer', async (actual) => ({
  ...(await actual<typeof import('@/app/(app)/currentViewer')>()),
  currentViewer: async () => ({ session: { sid: 's' }, viewer: { id: 'p1', permissionCodes: v.state.codes } }),
}));
vi.mock('@/lib/bff/server/reads', () => ({
  serverRead: (): Read => async (operation, request) => {
    v.state.operations.push(operation);
    v.state.queries.push(request?.query?.toString());
    return (operation === 'ListAuditRecords' ? v.state.historyAnswer : v.state.answer) as ReadAnswer;
  },
}));
vi.mock('@/app/(app)/BffProvider', () => ({ useApiCaller: () => v.caller }));

const { default: Page, metadata } = await import('@/app/(app)/admin/settings/page');
const { SettingsDenied } = await import('@/app/(app)/admin/settings/SettingsStates');
const { SettingsPage } = await import('@/app/(app)/admin/settings/SettingsPage');
const { sessionEndedPath } = await import('@/app/(app)/currentViewer');
const { TooltipProvider } = await import('@/components/ui/Tooltip');

const s = v.state;
beforeEach(() => {
  s.codes = [VIEW];
  s.operations = [];
  s.queries = [];
  s.historyAnswer = { kind: 'ok', body: NO_EVENTS };
  s.answer = { kind: 'ok', body: SETTINGS };
  s.calls = [];
  s.saveAnswer = { kind: 'server-error' };
  s.refreshedWith = [];
});

const open = async () => {
  const el = await Page();
  expect(isValidElement(el)).toBe(true);
  return el as ReactElement<Record<string, unknown>>;
};
const show = async () => render(<TooltipProvider delayDuration={0}>{await open()}</TooltipProvider>);
/** The value shown for a label in the read-only list. */
const valueOf = (label: string) => screen.getByText(label, { selector: 'dt' }).nextElementSibling as HTMLElement;

describe('/admin/settings — the gate and the settings read (T-8)', () => {
  it('its title is Settings', () => {
    expect(metadata.title).toBe('Settings');
  });

  it.each([[[]], [[EDIT, 'app_user.view']]])('without tenant_settings.view (%j) the page is denied and nothing is read', async (codes) => {
    s.codes = codes;
    expect((await open()).type).toBe(SettingsDenied);
    expect(s.operations).toEqual([]);
  });

  it('the permission state names the settings and the permission', async () => {
    s.codes = [];
    await show();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent("You don't have access to workspace settings");
    expect(screen.getByText('View workspace settings')).toBeInTheDocument();
  });

  it('with it and without the history permission, exactly one read; the page gets the settings and may edit only with tenant_settings.edit', async () => {
    const el = await open();
    expect(s.operations).toEqual(['GetSettings']);
    expect(el.type).toBe(SettingsPage);
    expect(el.props).toEqual({ settings: SETTINGS, canEdit: false, history: null });
    s.codes = [VIEW, EDIT];
    expect((await open()).props).toEqual({ settings: SETTINGS, canEdit: true, history: null });
  });

  it('a 403 is denied; a 401 goes to sign-in, returning here', async () => {
    s.answer = { kind: 'forbidden' };
    expect((await open()).type).toBe(SettingsDenied);
    s.answer = { kind: 'session-ended' };
    const to = sessionEndedPath('/admin/settings');
    expect(decodeURIComponent(to)).toContain('/admin/settings');
    await expect(Page()).rejects.toThrow(`redirect ${to}`);
  });

  it.each(['server-error', 'not-found', 'unreachable'])('%s throws to the shared page error', async (kind) => {
    s.answer = { kind };
    await expect(Page()).rejects.toThrow('The workspace settings could not be read.');
  });
});

describe('/admin/settings — reading the workspace’s History', () => {
  // Plant: leave the viewer's id out of the value → red.
  it.each([[[VIEW, HISTORY]], [[VIEW, EDIT, HISTORY]]])('%j: read once, after the settings, by kind and with no id', async (codes) => {
    s.codes = codes;
    const el = await open();
    expect(s.operations).toEqual(['GetSettings', 'ListAuditRecords']);
    expect(s.queries[1]).toBe('subject_type=tenant_settings');
    expect(el.props).toMatchObject({ history: { subject: { type: 'tenant_settings', id: null }, load: { kind: 'ok', items: [] }, viewerId: 'p1' } });
  });

  it('without its permission nothing is asked and the page is given none, even for a reader of the whole Audit log', async () => {
    s.codes = [VIEW, EDIT, 'audit_log.view'];
    expect((await open()).props.history).toBeNull();
    expect(s.operations).toEqual(['GetSettings']);
  });

  it('without the settings’ permission nothing is read; nor is the History when the settings are refused', async () => {
    s.codes = [HISTORY];
    expect((await open()).type).toBe(SettingsDenied);
    expect(s.operations).toEqual([]);
    s.codes = [VIEW, HISTORY];
    s.answer = { kind: 'forbidden' };
    expect((await open()).type).toBe(SettingsDenied);
    expect(s.operations).toEqual(['GetSettings']);
  });

  it('a session that ends on this read goes to sign-in, returning here', async () => {
    s.codes = [VIEW, HISTORY];
    s.historyAnswer = { kind: 'session-ended' };
    await expect(Page()).rejects.toThrow(`redirect ${sessionEndedPath('/admin/settings')}`);
  });

  it.each(['forbidden', 'server-error', 'unreachable', 'not-found'])('%s doesn’t take the settings away: the section shows it', async (kind) => {
    s.codes = [VIEW, EDIT, HISTORY];
    s.historyAnswer = { kind };
    const el = await open();
    expect(el.type).toBe(SettingsPage);
    expect(el.props).toMatchObject({ settings: SETTINGS, canEdit: true, history: { load: { kind } } });
  });
});

describe('/admin/settings — who sees what (T-9)', () => {
  const SIGN_IN = /^acmePeople type this in the Workspace box to sign in\. It can't be changed here\.$/;
  const CURRENCY = /^PHPSales orders use the customer's currency and purchase orders use the supplier's\. It can't be changed here\.$/;

  it('view only: three values, who can change the name, no text box and no button', async () => {
    await show();
    expect(valueOf('Workspace display name')).toHaveTextContent(/^Acme Trading Ltd$/);
    expect(valueOf('Workspace sign-in name')).toHaveTextContent(SIGN_IN);
    expect(valueOf('Default currency')).toHaveTextContent(CURRENCY);
    expect(screen.getByText('Only an owner can change the display name.')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('with edit: the display name is the one input; the sign-in name and the currency are only shown', async () => {
    s.codes = [VIEW, EDIT];
    await show();
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
    expect(screen.getByRole('textbox', { name: 'Workspace display name' })).toHaveValue('Acme Trading Ltd');
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Save display name']);
    expect(valueOf('Workspace sign-in name')).toHaveTextContent(SIGN_IN);
    expect(valueOf('Default currency')).toHaveTextContent(CURRENCY);
    expect(screen.queryByText('Only an owner can change the display name.')).toBeNull();
  });
});

describe('/admin/settings — after a save (T-10)', () => {
  const save = async (name: string) => {
    const u = userEvent.setup();
    const field = screen.getByRole('textbox');
    await u.clear(field);
    await u.type(field, name);
    await u.click(screen.getByRole('button', { name: 'Save display name' }));
  };
  const answered = (display_name: string) => ({ kind: 'ok', status: 200, body: { ...SETTINGS, display_name } });

  it('one refresh per save, after the sentence is in the region; a second save refreshes once more', async () => {
    s.codes = [VIEW, EDIT];
    await show();
    s.saveAnswer = answered('Acme Two');
    await save('Acme Two');
    await waitFor(() => expect(s.refreshedWith).toEqual(["The workspace's display name is now Acme Two."]));
    expect(s.calls.map((c) => [c[0], c[2]])).toEqual([['UpdateSettings', { display_name: 'Acme Two' }]]);
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
    s.saveAnswer = answered('Acme Three');
    await save('Acme Three');
    await waitFor(() => expect(s.refreshedWith).toEqual(["The workspace's display name is now Acme Two.", "The workspace's display name is now Acme Three."]));
  });

  it.each([
    [{ kind: 'refused', rule: 'transaction.contention', message: 'Try again.' }, 'Not saved'],
    [{ kind: 'forbidden' }, 'Not saved'],
    [{ kind: 'server-error' }, 'Something went wrong on our side.'],
    [{ kind: 'unreachable' }, "We couldn't reach the server."],
  ])('%j: no refresh, and the earlier sentence is gone from the region', async (answer, heading) => {
    s.codes = [VIEW, EDIT];
    await show();
    s.saveAnswer = answered('Acme Two');
    await save('Acme Two');
    await waitFor(() => expect(s.refreshedWith).toHaveLength(1));
    s.saveAnswer = answer;
    await save('Acme Three');
    await waitFor(() => expect(screen.getByText(heading)).toHaveFocus());
    expect(s.refreshedWith).toHaveLength(1);
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('settings served again (the refresh) replace what the page holds', () => {
    const page = (name: string) => (
      <TooltipProvider>
        <SettingsPage settings={{ ...SETTINGS, display_name: name }} canEdit={false} history={null} />
      </TooltipProvider>
    );
    const { rerender } = render(page('Acme Two'));
    rerender(page('Acme Three'));
    expect(valueOf('Workspace display name')).toHaveTextContent(/^Acme Three$/);
  });
});

describe('/admin/settings — structure (T-11)', () => {
  it.each([[[VIEW]], [[VIEW, EDIT]]])('%j: one h1, the empty region from first render, no accessibility violation', async (codes) => {
    s.codes = codes;
    const { container } = await show();
    expect(screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent)).toEqual(['Settings']);
    expect(within(container).getByRole('status')).toBeEmptyDOMElement();
    const results = await axe.run(container, { rules: { region: { enabled: false } } });
    expect(results.violations).toEqual([]);
  });
});
