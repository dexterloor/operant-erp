import { isValidElement, type ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReadFailure } from '@/lib/bff/reads';

// `/admin/roles/new` checks the roles' read gates first (GetRole, ListPermissions), then CreateRole's; then it loads the
// catalogue. The list offers New role only with CreateRole's codes. Codes, never role names.

const v = vi.hoisted(() => ({ codes: [] as string[], permissions: { kind: 'ok', permissions: [] } as { kind: string; permissions?: unknown[] } }));
vi.mock('@/app/(app)/currentViewer', async (actual) => ({
  ...(await actual<typeof import('@/app/(app)/currentViewer')>()),
  currentViewer: async () => ({ session: { sid: 's', workspaceTyped: 'acme' }, viewer: { id: 'v', permissionCodes: v.codes } }),
}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));
vi.mock('@/lib/bff/server/reads', () => ({ serverRead: () => 'read' }));
vi.mock('@/lib/permissions/load', () => ({ loadRoles: async () => ({ kind: 'ok', roles: [] }), loadPermissions: async () => v.permissions }));

const { default: NewPage } = await import('@/app/(app)/admin/roles/new/page');
const { default: ListPage } = await import('@/app/(app)/admin/roles/page');
const { RolesDenied, RoleCreateDenied } = await import('@/app/(app)/admin/roles/RoleStates');
const { NewRolePage } = await import('@/app/(app)/admin/roles/new/NewRolePage');
const { sessionEndedPath } = await import('@/app/(app)/currentViewer');

beforeEach(() => {
  v.permissions = { kind: 'ok', permissions: [] };
});

async function newPage(codes: string[]): Promise<ReactElement> {
  v.codes = codes;
  const el = await NewPage();
  expect(isValidElement(el)).toBe(true);
  return el as ReactElement;
}

describe('/admin/roles/new — the gates', () => {
  it('without role.view: the roles no-access page, even with role.create', async () => {
    expect((await newPage(['role.create'])).type).toBe(RolesDenied);
    expect((await newPage([])).type).toBe(RolesDenied);
  });

  it('with role.view but not role.create: the create no-access page, which names Create roles', async () => {
    const el = await newPage(['role.view', 'role.edit', 'role.delete', 'role.assign']);
    expect(el.type).toBe(RoleCreateDenied);
    const { render, screen } = await import('@testing-library/react');
    render(el);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toMatch(/access to creating roles\./);
    expect(document.body.textContent).toContain('Create roles');
  });

  it('with both: the form, with the catalogue and the create\'s code', async () => {
    v.permissions = { kind: 'ok', permissions: [{ code: 'a.b' }] };
    const el = await newPage(['role.view', 'role.create']);
    expect(el.type).toBe(NewRolePage);
    expect(el.props).toEqual({ permissions: [{ code: 'a.b' }], createCode: 'role.create' });
  });

  it('the catalogue read: 401 → the session-ended path; 403 → the roles no-access page; anything else → the error page', async () => {
    const both = ['role.view', 'role.create'];
    v.permissions = { kind: 'session-ended' };
    await expect(newPage(both)).rejects.toThrow(`redirect ${sessionEndedPath('/admin/roles/new')}`);
    v.permissions = { kind: 'forbidden' };
    expect((await newPage(both)).type).toBe(RolesDenied);
    for (const kind of ['unreachable', 'server-error', 'not-found'] satisfies ReadFailure[]) {
      v.permissions = { kind };
      await expect(newPage(both)).rejects.toThrow('The permissions could not be read.');
    }
  });
});

describe('/admin/roles — New role is offered only with CreateRole\'s codes', () => {
  const canCreate = async (codes: string[]) => {
    v.codes = codes;
    return ((await ListPage({ searchParams: Promise.resolve({}) })) as ReactElement<{ canCreate: boolean }>).props.canCreate;
  };

  it('neighbouring codes alone: no; role.create: yes', async () => {
    expect(await canCreate(['role.view', 'role.edit', 'role.delete', 'role.assign'])).toBe(false);
    expect(await canCreate(['role.view', 'role.create'])).toBe(true);
  });
});
