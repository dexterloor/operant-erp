import { isValidElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

// ST-4c: the role page offers Delete role only to a `DeleteRole` holder. The page tests inject `canDelete`; this one reads
// it off the server page, with the viewer's codes as the only input.

const v = vi.hoisted(() => ({ codes: [] as string[] }));
vi.mock('@/app/(app)/currentViewer', async (actual) => ({
  ...(await actual<typeof import('@/app/(app)/currentViewer')>()),
  currentViewer: async () => ({ session: { sid: 's' }, viewer: { id: 'v', permissionCodes: v.codes } }),
}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
  notFound: () => {
    throw new Error('not found');
  },
}));
vi.mock('@/lib/bff/server/reads', () => ({ serverRead: () => 'read' }));
const ID = '6a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
vi.mock('@/lib/permissions/load', () => ({
  loadRolePage: async () => ({ kind: 'ok', role: { id: ID, name: 'Buyer', description: '', permission_codes: [], is_system: false, holder_count: 0, margin_exposure: false, archived_at: null }, permissions: [] }),
}));

const { default: Page } = await import('@/app/(app)/admin/roles/[id]/page');

const canDelete = async (codes: string[]) => {
  v.codes = codes;
  const el = await Page({ params: Promise.resolve({ id: ID }) });
  expect(isValidElement(el)).toBe(true);
  return ((el as ReactElement).props as { canDelete?: boolean }).canDelete;
};

describe('/admin/roles/[id] — the delete gate is DeleteRole’s (ST-4c)', () => {
  it('neighbouring codes alone get no Delete role', async () => {
    expect(await canDelete(['role.view', 'role.create', 'role.edit', 'role.assign'])).toBe(false);
  });

  it('a holder of role.delete gets Delete role', async () => {
    expect(await canDelete(['role.view', 'role.delete'])).toBe(true);
  });
});
