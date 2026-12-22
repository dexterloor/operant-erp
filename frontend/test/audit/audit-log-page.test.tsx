import { render, screen } from '@testing-library/react';
import axe from 'axe-core';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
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
const { AuditLogDenied, AuditLogUnknownFilter } = await import('@/app/(app)/admin/audit-log/AuditLogStates');
const { AuditLogList } = await import('@/app/(app)/admin/audit-log/AuditLogList');
const { AuditLogView } = await import('@/app/(app)/admin/audit-log/AuditLogView');
const { sessionEndedPath } = await import('@/app/(app)/currentViewer');

const EMPTY = { items: [], next_cursor: null, previous_cursor: null, tenant_has_rows: false };
beforeEach(() => {
  v.codes = [VIEW];
  v.operations = [];
  v.answer = { kind: 'ok', body: EMPTY };
});
type Query = Record<string, string | string[] | undefined>;
const page = (query: Query = {}) => Page({ searchParams: Promise.resolve(query) });
type El = ReactElement<Record<string, unknown>>;
const open = async (query: Query = {}) => {
  const el = await page(query);
  expect(isValidElement(el)).toBe(true);
  return el as El;
};
/** What the filter wrapper holds. */
const inside = (el: El) => {
  expect(el.type).toBe(AuditLogView);
  return el.props.children as ReactNode as El;
};
const ADA = '0b7c1f9e-3f4a-4c8e-9d2b-5a6e7f8091a2';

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
    const el = inside(await open());
    expect(v.operations).toEqual([['ListAuditLogEntries', '']]);
    expect(el.type).toBe(AuditLogList);
    expect(el.props.filter).toEqual({ kind: 'all' });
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
    await expect(page()).rejects.toThrow(`redirect ${to}`);
  });

  it.each(['server-error', 'not-found', 'unreachable'])('%s reaches the list, which shows its own error', async (kind) => {
    v.answer = { kind };
    const el = inside(await open());
    expect(el.type).toBe(AuditLogList);
    expect(el.props.initial).toEqual({ kind });
  });
});

describe('/admin/audit-log — the filter in the address (T-13, T-14, T-17)', () => {
  it.each<[string, Query, string, unknown]>([
    ['a kind', { event_type: 'role.deleted' }, 'event_type=role.deleted', { kind: 'event', code: 'role.deleted' }],
    ['a person', { actor_user_id: ADA }, `actor_user_id=${ADA}`, { kind: 'person', id: ADA }],
    ['an empty kind', { event_type: '' }, '', { kind: 'all' }],
  ])('%s: the one read carries it and the list is told', async (_, query, sent, filter) => {
    const el = await open(query);
    expect(v.operations).toEqual([['ListAuditLogEntries', sent]]);
    expect(inside(el).props.filter).toEqual(filter);
  });

  it('the wrapper is told apart one filter from another, and an address it can’t use from all of them', async () => {
    const keys = [];
    for (const query of [{}, { event_type: 'role.deleted' }, { event_type: 'role.updated' }, { actor_user_id: ADA }, { event_type: 'nope' }]) keys.push((await open(query)).props.filterKey);
    expect(new Set(keys).size).toBe(5);
  });

  it.each<[string, Query]>([
    ['an unknown kind', { event_type: 'nope' }],
    ['a person who is not a record id', { actor_user_id: 'ada' }],
    ['a kind twice', { event_type: ['role.deleted', 'role.deleted'] }],
    ['both', { event_type: 'role.deleted', actor_user_id: ADA }],
  ])('%s: says so and reads nothing', async (_, query) => {
    expect(inside(await open(query)).type).toBe(AuditLogUnknownFilter);
    expect(v.operations).toEqual([]);
  });

  it('without the permission a bad address is denied, not explained', async () => {
    v.codes = [];
    expect((await open({ event_type: 'nope' })).type).toBe(AuditLogDenied);
  });

  it('a session that ends while reading returns to the filtered address', async () => {
    v.answer = { kind: 'session-ended' };
    const to = sessionEndedPath('/admin/audit-log', { event_type: 'role.deleted' });
    expect(new URL(to, 'https://x.invalid').searchParams.get('return_to')).toBe('/admin/audit-log?event_type=role.deleted');
    await expect(page({ event_type: 'role.deleted' })).rejects.toThrow(`redirect ${to}`);
  });

  it('the unknown-filter page: the heading, why, and the way back, with no accessibility violation', async () => {
    const { container } = render(<AuditLogUnknownFilter />);
    expect(screen.getByRole('heading', { level: 1, name: 'Audit log' })).toHaveAttribute('tabindex', '-1');
    expect(screen.getByText("This link asks for a filter we don't recognise.")).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Show everything' })).toHaveAttribute('href', '/admin/audit-log');
    const results = await axe.run(container, { rules: { region: { enabled: false } } });
    expect(results.violations).toEqual([]);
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
