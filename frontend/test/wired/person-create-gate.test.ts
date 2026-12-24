import { isValidElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

// T-C6 (add-person-design.md D-2): `/admin/users/new` checks GetUser's codes FIRST (a creator who cannot view people
// would land on ST-4b right after the 201), then CreateUser's; the list offers Add person only with CreateUser's codes.
// The viewer's codes are the only input; codes, never role names.

const v = vi.hoisted(() => ({ codes: [] as string[] }));
vi.mock('@/app/(app)/currentViewer', async (actual) => ({
  ...(await actual<typeof import('@/app/(app)/currentViewer')>()),
  currentViewer: async () => ({ session: { sid: 's', workspaceTyped: 'acme' }, viewer: { id: 'v', permissionCodes: v.codes } }),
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
vi.mock('@/lib/people/load', () => ({ loadUsers: async () => ({ kind: 'ok', users: [] }) }));

const { default: NewPage } = await import('@/app/(app)/admin/users/new/page');
const { default: ListPage } = await import('@/app/(app)/admin/users/page');
const { PeopleDenied, PersonCreateDenied } = await import('@/app/(app)/admin/users/PeopleStates');
const { NewPersonPage } = await import('@/app/(app)/admin/users/new/NewPersonPage');

async function newPage(codes: string[]): Promise<ReactElement> {
  v.codes = codes;
  const el = await NewPage();
  expect(isValidElement(el)).toBe(true);
  return el as ReactElement;
}

describe('/admin/users/new — the gates (T-C6)', () => {
  it('without GetUser\u2019s codes: the people ST-4b, even with CreateUser\u2019s', async () => {
    expect((await newPage(['app_user.create'])).type).toBe(PeopleDenied);
    expect((await newPage([])).type).toBe(PeopleDenied);
  });

  it('with GetUser\u2019s codes but not CreateUser\u2019s: the create ST-4b, naming the create\u2019s code', async () => {
    const el = await newPage(['app_user.view', 'app_user.edit', 'app_user.delete', 'role.assign']);
    expect(el.type).toBe(PersonCreateDenied);
    expect((el.props as { code: string | null }).code).toBe('app_user.create');
  });

  it('with both: the form, handed the create\u2019s code for its lost-permission sentence', async () => {
    const el = await newPage(['app_user.view', 'app_user.create']);
    expect(el.type).toBe(NewPersonPage);
    expect((el.props as { createCode: string | null }).createCode).toBe('app_user.create');
  });

  it('the create ST-4b reads "You don\u2019t have access to adding people." and names Add people', async () => {
    const { render, screen } = await import('@testing-library/react');
    render(PersonCreateDenied({ code: 'app_user.create' }));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toMatch(/access to adding people\./);
    expect(document.body.textContent).toContain('Add people');
  });
});

describe('/admin/users — Add person is offered only with CreateUser\u2019s codes (T-C6)', () => {
  const canCreate = async (codes: string[]) => {
    v.codes = codes;
    const el = (await ListPage({ searchParams: Promise.resolve({}) })) as ReactElement;
    return (el.props as { canCreate: boolean }).canCreate;
  };

  it('neighbouring codes alone: no Add person', async () => {
    expect(await canCreate(['app_user.view', 'app_user.edit', 'app_user.delete', 'role.assign'])).toBe(false);
  });

  it('a holder of app_user.create: Add person', async () => {
    expect(await canCreate(['app_user.view', 'app_user.create'])).toBe(true);
  });
});

// role-requests-sec.md: the link is offered only to those who may read the list, whoever a proposal is about.
describe('/admin/users: Role proposals is offered only with role.assign', () => {
  const canSeeProposals = async (codes: string[]) => {
    v.codes = codes;
    const el = (await ListPage({ searchParams: Promise.resolve({}) })) as ReactElement;
    return (el.props as { canSeeProposals: boolean }).canSeeProposals;
  };

  it('neighbouring codes alone: no link', async () => {
    expect(await canSeeProposals(['app_user.view', 'app_user.create', 'role.view', 'tenant_settings.edit'])).toBe(false);
  });

  it('a holder of role.assign: the link', async () => {
    expect(await canSeeProposals(['app_user.view', 'role.assign'])).toBe(true);
  });
});
