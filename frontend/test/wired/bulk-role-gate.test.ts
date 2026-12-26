import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

// The Users list offers "Give a role" to a holder of the permission to give roles, and to nobody else.

const v = vi.hoisted(() => ({ codes: [] as string[] }));
vi.mock('@/app/(app)/currentViewer', async (actual) => ({
  ...(await actual<typeof import('@/app/(app)/currentViewer')>()),
  currentViewer: async () => ({ session: { sid: 's' }, viewer: { id: 'v', permissionCodes: v.codes } }),
}));
vi.mock('@/lib/bff/server/reads', () => ({ serverRead: () => 'read' }));
vi.mock('@/lib/people/load', () => ({ loadUsers: async () => ({ kind: 'ok', users: [] }) }));

const { default: Page } = await import('@/app/(app)/admin/users/page');

describe('giving a role to several people — who is offered it', () => {
  it('role.assign, and no other code', async () => {
    const offered = async (codes: string[]) => {
      v.codes = ['app_user.view', ...codes];
      return ((await Page({ searchParams: Promise.resolve({}) })) as ReactElement<{ canGiveRoles?: boolean }>).props.canGiveRoles;
    };
    expect(await offered(['role.assign'])).toBe(true);
    expect(await offered(['app_user.create', 'app_user.edit', 'app_user.delete', 'role.view', 'role.create', 'role.edit', 'role.delete', 'tenant_settings.edit'])).toBe(false);
  });
});
