import { render, screen } from '@testing-library/react';
import axe from 'axe-core';
import { isValidElement, type ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Read, ReadAnswer } from '@/lib/bff/reads';

// Audit log T-7 (audit-log-design.md Revision 1): the server page, with the viewer's codes and the API's answer as the only inputs.
// The REAL loader runs over a recording read, so the list of operations is what the page really asked for. T-12's denied half is here.

const VIEW = 'audit_log.view';
const v = vi.hoisted(() => ({ codes: [] as string[], operations: [] as [string, string | undefined][], answer: undefined as unknown }));
vi.mock('@/app/(app)/currentViewer', async (actual) => ({
  ...(await actual<typeof import('@/app/(app)/currentViewer')>()),
  currentViewer: async () => ({ session: { sid: 's' }, viewer: { id: 'p1', permissionCodes: v.codes } }),
}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
  useRouter: () => ({ refresh: () => {} }),
}));
vi.mock('@/lib/bff/server/reads', () => ({
  serverRead: (): Read => async (operation, request) => {
    v.operations.push([operation, request?.query?.toString()]);
    return v.answer as ReadAnswer;
  },
}));

const { default: Page, metadata } = await import('@/app/(app)/admin/audit-log/page');
const { AuditLogDenied } = await import('@/app/(app)/admin/audit-log/AuditLogStates');
const { AuditLogList } = await import('@/app/(app)/admin/audit-log/AuditLogList');
const { sessionEndedPath } = await import('@/app/(app)/currentViewer');

const EMPTY = { items: [], next_cursor: null, previous_cursor: null, tenant_has_rows: false };
beforeEach(() => {
  v.codes = [VIEW];
  v.operations = [];
  v.answer = { kind: 'ok', body: EMPTY };
});
const open = async () => {
  const el = await Page();
  expect(isValidElement(el)).toBe(true);
  return el as ReactElement<Record<string, unknown>>;
};

describe('/admin/audit-log — the gate and the one read (T-7)', () => {
  it('its title is Audit log', () => {
    expect(metadata.title).toBe('Audit log');
  });

  it.each([[[]], [['audit_log.view_record', 'app_user.view', 'tenant_settings.view']]])('without audit_log.view (%j) the page is denied and nothing is read', async (codes) => {
    v.codes = codes;
    expect((await open()).type).toBe(AuditLogDenied);
    expect(v.operations).toEqual([]);
  });

  it('with it, exactly one read, of the first page; the list gets the page and which records the viewer may open', async () => {
    v.codes = [VIEW, 'app_user.view', 'role.view', 'sales_order.view'];
    const el = await open();
    expect(v.operations).toEqual([['ListAuditLogEntries', '']]);
    expect(el.type).toBe(AuditLogList);
    expect(el.props.initial).toEqual({ kind: 'ok', items: [], nextCursor: null, previousCursor: null, tenantHasRows: false });
    // A sales order's page also reads its items, which this viewer can't.
    expect(el.props.openable).toMatchObject({ app_user: true, role: true, sales_order: false, invoice: false });
  });

  it('a 403 is denied; a 401 goes to sign-in, returning here', async () => {
    v.answer = { kind: 'forbidden' };
    expect((await open()).type).toBe(AuditLogDenied);
    v.answer = { kind: 'session-ended' };
    const to = sessionEndedPath('/admin/audit-log');
    expect(decodeURIComponent(to)).toContain('/admin/audit-log');
    await expect(Page()).rejects.toThrow(`redirect ${to}`);
  });

  it.each(['server-error', 'not-found', 'unreachable'])('%s reaches the list, which shows its own error', async (kind) => {
    v.answer = { kind };
    const el = await open();
    expect(el.type).toBe(AuditLogList);
    expect(el.props.initial).toEqual({ kind });
  });
});

describe('/admin/audit-log — denied (T-7, T-12)', () => {
  it('names the log and the permission, which mentions the emails, with no accessibility violation', async () => {
    const { container } = render(<AuditLogDenied />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent("You don't have access to the audit log");
    expect(screen.getByText("View the whole audit log, including sign-in attempts, people's email addresses, refused actions and IP addresses")).toBeInTheDocument();
    const results = await axe.run(container, { rules: { region: { enabled: false } } });
    expect(results.violations).toEqual([]);
  });
});
