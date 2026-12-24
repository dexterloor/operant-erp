import { isValidElement, type ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Read, ReadAnswer } from '@/lib/bff/reads';
import { ID, PROPOSAL_1, ROLE_A, VIEWER_ID, page, proposal } from './harness';

// `/admin/users/role-proposals`, the server page (role-requests-design.md Revision 1): the viewer's codes and the API's answer are
// the only inputs. The real loader runs over a recording read, so what is below is what the page really asked for.

const v = vi.hoisted(() => ({ codes: [] as string[], reads: [] as [string, string][], answer: null as unknown }));
vi.mock('@/app/(app)/currentViewer', async (actual) => ({
  ...(await actual<typeof import('@/app/(app)/currentViewer')>()),
  currentViewer: async () => ({ session: { sid: 's' }, viewer: { id: VIEWER_ID, permissionCodes: v.codes } }),
}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));
vi.mock('@/lib/bff/server/reads', () => ({
  serverRead: (): Read => async (operation, request) => {
    v.reads.push([operation, String(request?.query ?? '')]);
    return v.answer as ReadAnswer;
  },
}));

const { default: Page, metadata } = await import('@/app/(app)/admin/users/role-proposals/page');
const { RoleProposalsDenied } = await import('@/app/(app)/admin/users/role-proposals/RoleProposalsStates');
const { RoleProposalsList } = await import('@/app/(app)/admin/users/role-proposals/RoleProposalsList');
const { sessionEndedPath } = await import('@/app/(app)/currentViewer');

const MANAGES = 'role.assign';
const MARKER = 'tenant_settings.edit';
const served = page([proposal(PROPOSAL_1, ROLE_A, 'Finance', { user: { id: VIEWER_ID, display_name: 'Me Myself', email: 'me@example.test' }, permission_codes: ['invoice.pay'] })]);

beforeEach(() => {
  v.codes = [MANAGES, 'app_user.view'];
  v.reads = [];
  v.answer = { kind: 'ok', body: served };
});
const open = async () => {
  const el = await Page();
  expect(isValidElement(el)).toBe(true);
  return el as ReactElement<Record<string, unknown>>;
};

describe('/admin/users/role-proposals: who may open it', () => {
  it('its title is Role proposals', () => {
    expect(metadata.title).toBe('Role proposals');
  });

  it.each([[[]], [['app_user.view', 'role.view']], [['app_user.view', 'role.view', MARKER]]])('without role.assign (%j) the page is denied and nothing is read, even with one about the viewer', async (codes) => {
    v.codes = codes;
    expect((await open()).type).toBe(RoleProposalsDenied);
    expect(v.reads).toEqual([]);
  });

  it('with it: one read, of the first open page', async () => {
    const el = await open();
    expect(el.type).toBe(RoleProposalsList);
    expect(v.reads).toEqual([['ListRoleGrantProposals', 'status=pending']]);
  });

  it.each([
    ['an owner', [MANAGES, MARKER, 'app_user.view'], true, true],
    ['someone who manages roles', [MANAGES, 'app_user.view'], false, true],
    ['someone who may not open a person', [MANAGES], false, false],
  ])('%s: the list is given answers, never codes or emails', async (_who, codes, isOwner, canOpenPerson) => {
    v.codes = codes;
    const { props } = await open();
    expect(Object.keys(props).sort()).toEqual(['canOpenPerson', 'initial', 'isOwner', 'viewerId']);
    expect(props).toMatchObject({ isOwner, canOpenPerson, viewerId: VIEWER_ID });
    const sent = JSON.stringify(props);
    for (const hidden of [MANAGES, MARKER, 'app_user.view', 'permission_codes', 'invoice.pay', 'email', '@example.test']) expect(sent).not.toContain(hidden);
  });

  it('a 403 is denied; a 401 goes to sign-in, returning here', async () => {
    v.answer = { kind: 'forbidden' };
    expect((await open()).type).toBe(RoleProposalsDenied);
    v.answer = { kind: 'session-ended' };
    const to = sessionEndedPath('/admin/users/role-proposals');
    expect(decodeURIComponent(to)).toContain('/admin/users/role-proposals');
    await expect(Page()).rejects.toThrow(`redirect ${to}`);
  });

  it('any other failure, or a malformed row, reaches the list, which shows its own error', async () => {
    v.answer = { kind: 'unreachable' };
    expect((await open()).props.initial).toEqual({ kind: 'unreachable' });
    v.answer = { kind: 'ok', body: page([{ ...served.items[0], user: { id: ID } }]) };
    expect((await open()).props.initial).toEqual({ kind: 'server-error' });
  });
});
