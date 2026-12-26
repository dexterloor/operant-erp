import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

// Bulk delete and restore on the four reference lists: each page offers them to a holder of that list's own delete
// permission, and to nobody else. The bulk operations' served gate names no code, so the page can't ask it.

const v = vi.hoisted(() => ({ codes: [] as string[] }));
vi.mock('@/app/(app)/currentViewer', async (actual) => ({
  ...(await actual<typeof import('@/app/(app)/currentViewer')>()),
  currentViewer: async () => ({ session: { sid: 's' }, viewer: { id: 'v', permissionCodes: v.codes } }),
}));
vi.mock('@/lib/bff/server/reads', () => ({
  serverRead: () => async () => ({ kind: 'ok', status: 200, body: { items: [], next_cursor: null, previous_cursor: null, tenant_has_rows: false } }),
}));

const PAGES = {
  inventory_item: (await import('@/app/(app)/items/page')).default,
  supplier: (await import('@/app/(app)/suppliers/page')).default,
  customer: (await import('@/app/(app)/customers/page')).default,
  warehouse: (await import('@/app/(app)/warehouses/page')).default,
};
const DELETES = Object.keys(PAGES).map((r) => `${r}.delete`);

describe('bulk on a list — who is offered it', () => {
  for (const [resource, Page] of Object.entries(PAGES)) {
    it(`${resource}: its delete permission, and no other`, async () => {
      const offered = async (codes: string[]) => {
        v.codes = [`${resource}.view`, ...codes];
        return ((await Page({ searchParams: Promise.resolve({}) })) as ReactElement<{ canBulk?: boolean }>).props.canBulk;
      };
      expect(await offered([`${resource}.delete`])).toBe(true);
      expect(await offered([`${resource}.create`, `${resource}.edit`, ...DELETES.filter((d) => d !== `${resource}.delete`)])).toBe(false);
    });
  }
});
