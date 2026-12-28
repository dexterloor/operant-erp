import { StrictMode, useEffect, useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { AppShell } from '@/app/(app)/AppShell';
import { RouteFocus } from '@/components/shell/RouteFocus';
import { NotFound, PermissionDenied } from '@/components/states/PageStates';

const nav = vi.hoisted(() => ({ path: '', push: (() => {}) as (href: string) => void, refresh: () => {} }));
vi.mock('next/navigation', () => ({ usePathname: () => nav.path, useRouter: () => ({ push: (href: string) => nav.push(href), refresh: () => nav.refresh() }) }));

describe('RouteFocus under StrictMode', () => {
  it('does not move focus on arrival even though effects run twice', () => {
    render(
      <StrictMode>
        <main id="main-content" tabIndex={-1}>
          <h1>Arrived</h1>
        </main>
        <RouteFocus routeKey="/a" />
      </StrictMode>,
    );
    expect(screen.getByRole('heading', { name: 'Arrived' })).not.toHaveFocus();
  });
});

// FE-R70: the links of a refused page. A document load moves no focus, so a keyboard user started again from the top of the browser
// page; a plain move inside the app keeps the menu as it was. So they move inside the app and read the server's parts again with it.
describe('the links of a refused page (FE-R70)', () => {
  const START = 'Go to your start page';
  const server = { path: '', codes: [] as string[] };
  /**
   * Next's router, as seen in the built app: `/` is shown for a moment and then leads on to the server's destination, and a refresh
   * brings the server's permissions of now.
   */
  function App({ first, pages }: { first: string; pages: (path: string, codes: readonly string[]) => React.ReactNode }) {
    const [path, setPath] = useState(first);
    const [codes, setCodes] = useState<readonly string[]>(['inventory_item.view', 'role.view']);
    nav.path = path;
    nav.push = setPath;
    useEffect(() => {
      if (path === '/') setPath(server.path);
    }, [path]);
    nav.refresh = () => setCodes(server.codes);
    return (
      <AppShell viewer={{ displayName: 'Wes', email: 'wes@example.com', permissionCodes: codes }} workspaceSignInName="demo">
        {path === '/' ? null : pages(path, codes)}
      </AppShell>
    );
  }
  const menu = () => screen.queryAllByRole('link', { name: 'Roles' }).length;

  it.each([
    ['no access, to the start page', START, '/items', <PermissionDenied key="d" resourcePlural="roles" permissionName="View roles" />],
    ['not found, to the start page', START, '/items', <NotFound key="n" listHref="/" label={START} />],
    ['not found, back to the list', 'Back to the list', '/items', <NotFound key="l" listHref="/items" />],
  ])('%s: the focus lands on the new heading, and the menu loses what the person has lost', async (_name, link, to, refused) => {
    Object.assign(server, { path: to, codes: ['inventory_item.view'] });
    render(<App first="/admin/roles" pages={(path) => (path === to ? <h1>Items</h1> : refused)} />);
    expect(menu()).toBeGreaterThan(0);
    await userEvent.setup().click(screen.getByRole('link', { name: link }));
    expect(screen.getByRole('heading', { level: 1, name: 'Items' })).toHaveFocus();
    expect(menu()).toBe(0);
  });

  it('the start page is the page they are on: a refusal the page kept is gone, and the focus lands on its heading', async () => {
    Object.assign(server, { path: '/admin/roles', codes: ['role.view'] });
    // A page that was refused once and keeps saying so, whatever it is given later.
    function Page({ may }: { may: boolean }) {
      const [refused] = useState(!may);
      return refused ? <PermissionDenied resourcePlural="roles" permissionName="View roles" /> : <h1>Roles</h1>;
    }
    render(<App first="/admin/roles" pages={(_path, codes) => <Page may={!codes.includes('inventory_item.view')} />} />);
    await userEvent.setup().click(screen.getByRole('link', { name: START }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Roles' })).toHaveFocus();
  });

  it('a press with Command, which opens a new tab, is left to the browser', () => {
    render(<App first="/admin/roles" pages={() => <NotFound listHref="/items" />} />);
    const link = screen.getByRole('link', { name: 'Back to the list' });
    expect(link).toHaveAttribute('href', '/items');
    expect(fireEvent.click(link, { metaKey: true })).toBe(true);
    expect(nav.path).toBe('/admin/roles');
    expect(fireEvent.click(link)).toBe(false);
  });
});
