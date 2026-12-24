import { screen } from '@testing-library/react';
import { isValidElement, type ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Read } from '@/lib/bff/reads';
import { ID, VIEWER_ID, page, renderWired, user } from './harness';

// Audit log T-18 (audit-log-design.md Revision 1, Commit A-2; audit-log-final-red.md L-4): the person page's one link to what that
// person's account did. The link is its own prop, not one of `gates`, which also decide what the page reads.

const v = vi.hoisted(() => ({ codes: [] as string[], operations: [] as string[] }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => {} }),
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
  notFound: () => {
    throw new Error('not found');
  },
}));
vi.mock('@/app/(app)/currentViewer', async (actual) => ({
  ...(await actual<typeof import('@/app/(app)/currentViewer')>()),
  currentViewer: async () => ({ session: { sid: 's', workspaceTyped: 'acme' }, viewer: { id: VIEWER_ID, permissionCodes: v.codes } }),
}));
vi.mock('@/lib/bff/server/publicOrigin', () => ({ signInAddress: () => null }));
vi.mock('@/lib/bff/server/reads', () => ({
  serverRead: (): Read => async (operation) => {
    v.operations.push(operation);
    return { kind: 'ok', body: operation === 'GetUser' ? user() : page([]) };
  },
}));

const { default: Page } = await import('@/app/(app)/admin/users/[id]/page');
const { PersonPage } = await import('@/app/(app)/admin/users/[id]/PersonPage');

beforeEach(() => {
  v.codes = [];
  v.operations = [];
});
const NO_GATES = { delete: false, assign: false, view: false, confirm: false, edit: false };
const show = (person = user(), showAuditLog = true) =>
  renderWired(<PersonPage initial={{ person, access: null, catalogue: null }} viewerId={VIEWER_ID} gates={NO_GATES} showAuditLog={showAuditLog} workspaceSignInName="acme" signInAddress={null} />);
const link = () => screen.queryByRole('link', { name: /audit log/ });

describe('/admin/users/[id] — the link to the audit log (T-18)', () => {
  it('names the account and goes to its events, right after the header', () => {
    show();
    expect(link()).toHaveAccessibleName("See what Ada Lovelace's account did, in the audit log");
    expect(link()).toHaveAttribute('href', `/admin/audit-log?actor_user_id=${ID}`);
    expect(link()!.closest('p')!.previousElementSibling!.tagName).toBe('HEADER');
  });

  it('is there for a deleted person too', () => {
    show(user({ archived_at: '2026-10-28T10:00:00Z' }));
    expect(link()).not.toBeNull();
  });

  it('is absent without the permission', () => {
    show(user(), false);
    expect(link()).toBeNull();
  });

  it.each([
    [['app_user.view', 'audit_log.view'], true],
    [['app_user.view'], false],
    [['app_user.view', 'audit_log.view_record'], false],
  ])('the server page, for %j, says %s, and reads the person only', async (codes, shown) => {
    v.codes = codes;
    const el = await Page({ params: Promise.resolve({ id: ID }) });
    expect(isValidElement(el)).toBe(true);
    const { showAuditLog, gates } = (el as ReactElement<{ showAuditLog: boolean; gates: object }>).props;
    expect(showAuditLog).toBe(shown);
    expect(Object.keys(gates).sort()).toEqual(['assign', 'confirm', 'delete', 'edit', 'view']);
    expect(v.operations).toEqual(['GetUser']);
  });

  it.each([
    [['app_user.view', 'role.assign', 'tenant_settings.edit'], true],
    [['app_user.view', 'role.assign'], false],
    [['app_user.view', 'tenant_settings.edit'], false],
  ])('the server page, for %j, says the viewer decides proposals as an owner: %s', async (codes, confirm) => {
    v.codes = codes;
    const el = (await Page({ params: Promise.resolve({ id: VIEWER_ID }) })) as ReactElement<{ gates: { confirm: boolean } }>;
    expect(el.props.gates.confirm).toBe(confirm);
  });
});
