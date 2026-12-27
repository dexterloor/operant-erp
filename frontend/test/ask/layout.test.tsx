import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

// The signed-in layout mounts Ask beside the page, inside the provider that can call the API, and only for a person who may use it.

const v = vi.hoisted(() => ({ codes: [] as string[] }));
vi.mock('next/navigation', () => ({ usePathname: () => '/items', redirect: () => undefined }));
vi.mock('@/app/(app)/currentViewer', async (actual) => ({
  ...(await actual<typeof import('@/app/(app)/currentViewer')>()),
  currentViewer: async () => ({
    session: { sid: 's', tz: 'UTC', workspaceTyped: 'acme' },
    viewer: { id: 'p1', displayName: 'Sample Person', email: 'person@example.com', permissionCodes: v.codes },
  }),
  sessionHasEnded: async () => false,
}));
vi.mock('@/lib/bff/server/session', () => ({ clientSessionView: () => ({ sid: 's', tz: 'UTC' }) }));

const { default: AppLayout } = await import('@/app/(app)/layout');
const { AskHost } = await import('@/app/(app)/AskHost');
const { BffProvider } = await import('@/app/(app)/BffProvider');

const page = <p>the page</p>;
/** What the provider wraps, in order. */
async function inside(codes: string[]) {
  v.codes = codes;
  const shell = (await AppLayout({ children: page })) as ReactElement<{ children: ReactElement<{ children: ReactNode[] }> }>;
  const provider = shell.props.children;
  expect(provider.type).toBe(BffProvider);
  return provider.props.children.filter((c) => c !== null);
}

describe('the layout and Ask', () => {
  // Fault: every person's browser asking for topics it isn't allowed to read.
  it('without the permission the page is all there is', async () => {
    expect(await inside(['inventory_item.view'])).toEqual([page]);
  });

  it('with it, Ask comes before the page and is given nothing', async () => {
    const [ask, rest] = await inside(['ai_assistant.use']);
    expect(isValidElement(ask) && ask.type).toBe(AskHost);
    expect((ask as ReactElement).props).toEqual({});
    expect(rest).toBe(page);
  });
});
