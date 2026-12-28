import { render, screen, within } from '@testing-library/react';
import { isValidElement, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Read, ReadAnswer } from '@/lib/bff/reads';

// Workspace settings (settings-design.md Revision 1 R1-2, T-12 and T-13): the signed-in frame's workspace label (D14). The REAL
// loader runs over a recording read, so the list of operations below is what the layout really asked for.

const SETTINGS = { display_name: 'Acme Trading Ltd', workspace: 'acme', default_currency_code: 'PHP' };
const v = vi.hoisted(() => ({ codes: [] as string[], operations: [] as string[], answer: (async () => ({ kind: 'server-error' })) as () => Promise<unknown> }));

vi.mock('next/navigation', () => ({
  usePathname: () => '/items',
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));
vi.mock('@/app/(app)/currentViewer', async (actual) => ({
  ...(await actual<typeof import('@/app/(app)/currentViewer')>()),
  currentViewer: async () => ({
    session: { sid: 's', tz: 'UTC', workspaceTyped: 'acme-typed' },
    viewer: { id: 'p1', displayName: 'Sample Person', email: 'person@example.com', permissionCodes: v.codes },
  }),
  sessionHasEnded: async () => false,
}));
vi.mock('@/lib/bff/server/session', () => ({ clientSessionView: () => ({ sid: 's', tz: 'UTC' }) }));
vi.mock('@/lib/bff/server/reads', () => ({
  serverRead: (): Read => (operation) => {
    v.operations.push(operation);
    return v.answer() as Promise<ReadAnswer>;
  },
}));

const { default: AppLayout } = await import('@/app/(app)/layout');
const { AppShell } = await import('@/app/(app)/AppShell');
const { LABEL_WAIT_MS } = await import('@/app/(app)/workspaceSettings');

const layout = () => AppLayout({ children: <p>the page</p> });
const bar = () => within(screen.getByRole('banner'));

beforeEach(() => {
  v.codes = ['tenant_settings.view'];
  v.operations = [];
  v.answer = async () => ({ kind: 'ok', body: SETTINGS });
});
afterEach(() => vi.useRealTimers());

describe('the top bar’s workspace label (T-12)', () => {
  it('with tenant_settings.view the layout reads GetSettings once and passes the display name', async () => {
    const el = (await layout()) as ReactElement<Record<string, unknown>>;
    expect(isValidElement(el)).toBe(true);
    expect(el.type).toBe(AppShell);
    expect(el.props).toMatchObject({ workspaceDisplayName: 'Acme Trading Ltd', workspaceSignInName: 'acme-typed' });
    expect(v.operations).toEqual(['GetSettings']);
  });

  it.each([[[]], [['tenant_settings.edit', 'app_user.view']]])('without it (%j) nothing is read and no name is passed', async (codes) => {
    v.codes = codes;
    const el = (await layout()) as ReactElement<Record<string, unknown>>;
    expect(el.type).toBe(AppShell);
    expect(el.props.workspaceDisplayName).toBeNull();
    expect(v.operations).toEqual([]);
  });

  it('the frame shows the display name to a holder, and the sign-in name to anyone else', () => {
    const shell = (codes: string[]) => (
      <AppShell viewer={{ displayName: 'Sample Person', email: 'person@example.com', permissionCodes: codes }} workspaceSignInName="acme-typed" workspaceDisplayName="Acme Trading Ltd">
        <p>the page</p>
      </AppShell>
    );
    const { rerender } = render(shell(['tenant_settings.view']));
    expect(bar().getByText('Acme Trading Ltd')).toBeInTheDocument();
    expect(bar().queryByText('acme-typed')).toBeNull();
    rerender(shell(['app_user.view']));
    expect(bar().getByText('acme-typed')).toBeInTheDocument();
    expect(bar().queryByText('Acme Trading Ltd')).toBeNull();
  });
});

describe('a display name that can’t be read never costs the page (T-13)', () => {
  const failures: [string, () => Promise<unknown>][] = [
    ['401', async () => ({ kind: 'session-ended' })],
    ['403', async () => ({ kind: 'forbidden' })],
    ['404', async () => ({ kind: 'not-found' })],
    ['5xx', async () => ({ kind: 'server-error' })],
    ['a wrong body', async () => ({ kind: 'ok', body: { display_name: 7 } })],
    ['a rejected read', () => Promise.reject(new Error('the read failed'))],
  ];
  it.each(failures)('%s: the sign-in name, the page rendered, no redirect', async (_, answer) => {
    v.answer = answer;
    render(await layout());
    expect(v.operations).toEqual(['GetSettings']);
    expect(bar().getByText('acme-typed')).toBeInTheDocument();
    expect(screen.getByText('the page')).toBeInTheDocument();
  });

  it('a read that never answers: the frame waits LABEL_WAIT_MS and no longer, then shows the sign-in name', async () => {
    expect(LABEL_WAIT_MS).toBe(2_000);
    vi.useFakeTimers();
    v.answer = () => new Promise(() => {});
    const settled: ReactElement[] = [];
    void layout().then((el) => settled.push(el as ReactElement));
    await vi.advanceTimersByTimeAsync(LABEL_WAIT_MS - 1);
    expect(v.operations).toEqual(['GetSettings']);
    expect(settled).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toHaveLength(1);
    vi.useRealTimers();
    render(settled[0]!);
    expect(bar().getByText('acme-typed')).toBeInTheDocument();
    expect(screen.getByText('the page')).toBeInTheDocument();
  });

  it('a read that answers leaves no timer behind', async () => {
    vi.useFakeTimers();
    await layout();
    expect(vi.getTimerCount()).toBe(0);
  });
});
