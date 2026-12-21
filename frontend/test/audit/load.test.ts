import { describe, expect, it } from 'vitest';
import type { AuditLogEntry } from '@/lib/api/audit';
import { EMAIL_LABELLED, loadAuditLog, type AuditRow } from '@/lib/audit/load';
import type { Read, ReadFailure, ReadRequest } from '@/lib/bff/reads';

// Audit log T-4 (audit-log-design.md Revision 1 as changed by audit-log-final-red.md M-1; audit-log-email-sec.md §1; R22-4): what
// the loader lets through, and what stops in it.

const ADA = { id: '0b7c1f9e-3f4a-4c8e-9d2b-5a6e7f8091a2', display_name: 'Ada Lovelace' };
const NOTE = 'planted-note';
const ADDRESS = '203.0.113.9';
const EMAIL = 'ada@example.test';
const entry = (over: Partial<AuditLogEntry> = {}): AuditLogEntry => ({
  id: 'a1b2c3d4-0000-4000-8000-000000000001',
  occurred_at: '2026-12-18T05:30:00Z',
  event_type: 'supplier.updated',
  actor: ADA,
  actor_label: 'Ada Lovelace',
  subject_type: 'supplier',
  subject_id: 'b1b2c3d4-0000-4000-8000-000000000001',
  metadata: { note: NOTE },
  ip_address: ADDRESS,
  ...over,
});
const body = (items: unknown[], over: Record<string, unknown> = {}) => ({ items, next_cursor: null, previous_cursor: null, tenant_has_rows: true, ...over });
const answering = (b: unknown): Read => async () => ({ kind: 'ok', body: b });
const FIRST = { q: '', cursor: null } as const;
const rowFrom = async (over: Partial<AuditLogEntry>): Promise<AuditRow> => {
  const r = await loadAuditLog(answering(body([entry(over)])), FIRST);
  if (r.kind !== 'ok') throw new Error(`expected a page, got ${r.kind}`);
  return r.items[0]!;
};

describe('audit log T-4 — the loader', () => {
  it('a row is exactly these fields: the note and the address never come back', async () => {
    const r = await loadAuditLog(answering(body([entry()], { next_cursor: 'n1', previous_cursor: 'p1' })), FIRST);
    expect(r).toEqual({
      kind: 'ok',
      items: [
        {
          id: 'a1b2c3d4-0000-4000-8000-000000000001',
          occurred_at: '2026-12-18T05:30:00Z',
          event_type: 'supplier.updated',
          actor: ADA,
          who: 'Ada Lovelace',
          account: null,
          recordedAs: null,
          subject_type: 'supplier',
          subject_id: 'b1b2c3d4-0000-4000-8000-000000000001',
        },
      ],
      nextCursor: 'n1',
      previousCursor: 'p1',
      tenantHasRows: true,
    });
    expect(JSON.stringify(r)).not.toContain(NOTE);
    expect(JSON.stringify(r)).not.toContain(ADDRESS);
  });

  it('a field the contract adds to the person doesn’t come back either', async () => {
    expect((await rowFrom({ actor: { ...ADA, phone: '555' } as never })).actor).toEqual(ADA);
  });

  const SEVEN = [
    'auth.login.success',
    'auth.login.failure',
    'auth.login.tenant_inactive',
    'auth.login.credential_mismatch',
    'auth.password_reset.issued',
    'auth.credential.identity_mismatch',
    'auth.password.reset',
  ];
  it('the list of events labelled with an email is these seven', () => {
    expect([...EMAIL_LABELLED].sort()).toEqual([...SEVEN].sort());
  });

  it.each(SEVEN)('%s: the recorded label is the account, never "recorded as"', async (event_type) => {
    expect(await rowFrom({ event_type, actor_label: EMAIL })).toMatchObject({ who: 'Ada Lovelace', account: EMAIL, recordedAs: null });
  });

  it('the account is set even when it equals the name', async () => {
    expect(await rowFrom({ event_type: 'auth.login.success', actor: { ...ADA, display_name: EMAIL }, actor_label: EMAIL })).toMatchObject({ who: EMAIL, account: EMAIL, recordedAs: null });
  });

  it.each(['auth.password.changed', 'supplier.updated', 'authz.permission.denied'])('%s: the label is a name; an old one is "recorded as", never an account', async (event_type) => {
    expect(await rowFrom({ event_type, actor_label: 'Ada Byron' })).toMatchObject({ who: 'Ada Lovelace', account: null, recordedAs: 'Ada Byron' });
    expect(await rowFrom({ event_type, actor_label: 'Ada Lovelace' })).toMatchObject({ who: 'Ada Lovelace', account: null, recordedAs: null });
  });

  it.each(['supplier.updated', 'auth.login.failure'])('%s with nobody on it: the label is the name, once', async (event_type) => {
    expect(await rowFrom({ event_type, actor: null, actor_label: 'system' })).toMatchObject({ actor: null, who: 'system', account: null, recordedAs: null });
  });

  it('a row about no record is fine, and so is an event the app doesn’t know', async () => {
    expect(await rowFrom({ event_type: 'something.new', subject_type: null, subject_id: null })).toMatchObject({ event_type: 'something.new', subject_type: null, subject_id: null });
  });

  it.each([
    ['a null body', null],
    ['no items', { next_cursor: null, previous_cursor: null, tenant_has_rows: true }],
    ['items not a list', body(entry() as never)],
    ['a null row', body([null])],
    ['a bad row after a good one', body([entry(), entry({ id: 1 as never })])],
    ['no time', body([entry({ occurred_at: undefined })])],
    ['no event', body([entry({ event_type: undefined })])],
    ['no person field', body([entry({ actor: undefined })])],
    ['a person without a name', body([entry({ actor: { id: ADA.id } as never })])],
    ['a person without an id', body([entry({ actor: { display_name: 'Ada' } as never })])],
    ['no label', body([entry({ actor_label: null as never })])],
    ['a numeric record type', body([entry({ subject_type: 3 as never })])],
    ['no record id field', body([entry({ subject_id: undefined })])],
    ['a missing next cursor', body([entry()], { next_cursor: undefined })],
    ['a numeric previous cursor', body([entry()], { previous_cursor: 2 })],
    ['no tenant_has_rows', body([entry()], { tenant_has_rows: undefined })],
  ])('%s fails the whole page', async (_, b) => {
    expect(await loadAuditLog(answering(b), FIRST)).toEqual({ kind: 'server-error' });
  });

  it.each<ReadFailure>(['unreachable', 'server-error', 'forbidden', 'not-found', 'session-ended'])('passes a failed read through as it came: %s', async (kind) => {
    expect(await loadAuditLog(async () => ({ kind }), FIRST)).toEqual({ kind });
  });

  it('sends one request, with one cursor and the signal it was given', async () => {
    const calls: [string, ReadRequest | undefined][] = [];
    const { signal } = new AbortController();
    const read: Read = async (operation, request) => {
      calls.push([operation, request]);
      return { kind: 'ok', body: body([]) };
    };
    await loadAuditLog(read, { q: '', cursor: { after: 'n1' } }, signal);
    await loadAuditLog(read, FIRST);
    expect(calls.map(([operation, request]) => [operation, request?.query?.toString()])).toEqual([
      ['ListAuditLogEntries', 'after=n1'],
      ['ListAuditLogEntries', ''],
    ]);
    expect(calls[0]![1]?.signal).toBe(signal);
  });
});
