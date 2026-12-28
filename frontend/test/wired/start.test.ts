import { isValidElement, type ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ROLES } from '@/components/preview/fixtures/roles';
import { gateCode } from '@/lib/bff/surface';
import { NAVIGATION, deriveNavigation } from '@/lib/navigation';
import { BUILT_PAGE_HREFS, startDestination } from '@/lib/routes';
import { stockRowsVisible } from '@/lib/stock/visibility';

// Where `/` sends a signed-in person (owner, 2026-12-23): Overview for everyone who may open it; otherwise the first page of
// their own work; otherwise the start page. `/` is where sign-in, "Go to your start page" and a refused return address all
// end up, so a page chosen here that refuses the person would send them round in a circle.

const v = vi.hoisted(() => ({ codes: [] as readonly string[] }));
vi.mock('@/app/(app)/currentViewer', async (actual) => ({
  ...(await actual<typeof import('@/app/(app)/currentViewer')>()),
  currentViewer: async () => ({ session: { sid: 's' }, viewer: { id: 'viewer-id-from-the-server', permissionCodes: v.codes } }),
}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));

const { default: Page } = await import('@/app/(app)/page');
const { StartPage } = await import('@/components/shell/StartPage');

beforeEach(() => {
  v.codes = [];
});

const DEFAULTS = ROLES.filter((r) => r.is_system);

describe('/ — everyone who may open Overview lands on it', () => {
  it('there are eight default roles, and each may open Overview', () => {
    expect(DEFAULTS).toHaveLength(8);
    expect(DEFAULTS.filter((r) => !r.permission_codes.includes('forecast.view'))).toEqual([]);
  });

  it.each(DEFAULTS.map((r) => [r.name, r.permission_codes] as const))('%s → /overview', async (_, codes) => {
    v.codes = codes;
    await expect(Page()).rejects.toThrow(/^redirect \/overview$/);
  });

  it('Overview is also the first entry in the menu, so the page people land on is the one marked at the top', () => {
    expect(NAVIGATION[0]!.items.map((i) => i.href)).toEqual(['/overview']);
    for (const r of DEFAULTS) expect(deriveNavigation(r.permission_codes, NAVIGATION, BUILT_PAGE_HREFS)[0]!.items[0]!.href, r.name).toBe('/overview');
  });
});

describe('/ — a person who may not open Overview', () => {
  it('goes to the first page of their own work', async () => {
    v.codes = ['invoice.view', 'customer.view'];
    await expect(Page()).rejects.toThrow(/^redirect \/invoices$/);
  });

  it.each([[[]], [['ai_assistant.use']]])('with no page to open (%j) stays on the start page, with no redirect', async (codes) => {
    v.codes = codes;
    const el = await Page();
    expect(isValidElement(el)).toBe(true);
    expect((el as ReactElement).type).toBe(StartPage);
    expect((el as ReactElement<{ permissionCodes: readonly string[] }>).props.permissionCodes).toEqual(codes);
  });
});

describe('/ — Stock on hand waits behind any other page while it has nothing to start from', () => {
  it('with another page to open, that page', async () => {
    v.codes = ['stock_level.view', 'customer.view'];
    await expect(Page()).rejects.toThrow(/^redirect \/customers$/);
  });

  it('with no other page, Stock on hand, which names the missing permission', async () => {
    v.codes = ['stock_level.view'];
    await expect(Page()).rejects.toThrow(/^redirect \/stock$/);
  });

  it('without the items, / chooses /stock exactly when it starts from a warehouse', () => {
    const [L, W] = ['storage_location.view', 'warehouse.view'] as const;
    for (const held of [[], [L], [W], [L, W]]) {
      const codes = ['stock_level.view', 'customer.view', ...held];
      expect(startDestination(codes) === '/stock', codes.join(' ')).toBe(stockRowsVisible(codes));
    }
  });

  it('a person who may see items has the Items page first, whatever else they hold', () => {
    expect(gateCode('ListItems')).toBe('inventory_item.view');
    for (const more of [[], ['storage_location.view', 'warehouse.view']]) expect(startDestination(['stock_level.view', 'inventory_item.view', ...more])).toBe('/items');
  });

  it('only a person with no page to open gets the start page', () => {
    for (const { permission } of NAVIGATION.flatMap((g) => g.items)) expect(startDestination([permission]), permission).not.toBeNull();
  });
});
