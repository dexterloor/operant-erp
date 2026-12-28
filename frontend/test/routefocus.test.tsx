import { StrictMode, useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { AppFrame } from '@/components/shell/AppFrame';
import { RouteFocus } from '@/components/shell/RouteFocus';
import type { LinkComponent } from '@/components/shell/types';
import { NotFound, PermissionDenied } from '@/components/states/PageStates';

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

// FE-R70: "Go to your start page" must be the app's own link. A plain one loads the whole document again, and on a document load
// no focus is moved, so a keyboard user started again from the top of the browser page.
describe('the start-page link of a refused page (FE-R70)', () => {
  const START = 'Go to your start page';
  /** The app's frame with a router of one step: `/` sends the person on to Overview, as the server does. */
  function App({ refused }: { refused: React.ReactNode }) {
    const [path, setPath] = useState('/admin/roles');
    const [RouterLink] = useState<LinkComponent>(() => {
      const Step: LinkComponent = ({ href, children, ...rest }) => (
        <a href={href} {...rest} data-app-link="" onClick={(e) => { e.preventDefault(); setPath(href === '/' ? '/overview' : href); }}>
          {children}
        </a>
      );
      return Step;
    });
    return (
      <AppFrame permissionCodes={['forecast.view']} currentPath={path} user={{ displayName: 'Wes', email: 'wes@example.com' }} workspace={{ signInName: 'demo' }} theme="light" onThemeChange={() => {}} onChangePassword={() => {}} onSignOut={() => {}} Link={RouterLink}>
        {path === '/overview' ? <h1>Overview</h1> : refused}
      </AppFrame>
    );
  }

  it.each([
    ['no access', <PermissionDenied key="d" resourcePlural="roles" permissionName="View roles" />],
    ['not found', <NotFound key="n" listHref="/" label={START} />],
  ])('%s: the link stays in the app, and the focus lands on the heading of the page it leads to', async (_name, refused) => {
    render(<App refused={refused} />);
    const link = screen.getByRole('link', { name: START });
    expect(link).toHaveAttribute('data-app-link');
    expect(link).toHaveAttribute('href', '/');
    await userEvent.setup().click(link);
    expect(screen.getByRole('heading', { level: 1, name: 'Overview' })).toHaveFocus();
  });
});
