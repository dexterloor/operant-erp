import { describe, expect, it } from 'vitest';
import { AUDIT_EVENT_CODES } from '@/copy/audit';
import { addressedFilter, auditFilterKey, sentFilter } from '@/lib/audit/filter';

// Audit log T-13 (audit-log-design.md Revision 1, Commit A-2): what the address asks for. The page half, that an invalid address
// sends no read, is in test/audit/audit-log-page.test.tsx.

const ADA = '0b7c1f9e-3f4a-4c8e-9d2b-5a6e7f8091a2';
const BOB = '1c8d2a0f-4b5a-4d9f-8e3c-6b7f80912a3b';
const KIND = 'role.deleted';
const all = { kind: 'all' };
const invalid = { kind: 'invalid' };

describe('audit log T-13 — the filter the address names', () => {
  it.each<[string, Record<string, string | string[] | undefined>, unknown]>([
    ['nothing', {}, all],
    ['an unrelated key', { page: '2' }, all],
    ['an empty kind', { event_type: '' }, all],
    ['a known kind', { event_type: KIND }, { kind: 'event', code: KIND }],
    ['an unknown kind', { event_type: 'role.exploded' }, invalid],
    ['a name every object has', { event_type: 'constructor' }, invalid],
    ['a kind twice', { event_type: [KIND, KIND] }, invalid],
    ['a person', { actor_user_id: ADA }, { kind: 'person', id: ADA }],
    ['a person who is not a record id', { actor_user_id: 'ada' }, invalid],
    ['an empty person', { actor_user_id: '' }, invalid],
    ['a person twice', { actor_user_id: [ADA, ADA] }, invalid],
    ['both', { event_type: KIND, actor_user_id: ADA }, invalid],
    ['both, the kind empty', { event_type: '', actor_user_id: ADA }, invalid],
  ])('%s', (_, query, expected) => {
    expect(addressedFilter(query, AUDIT_EVENT_CODES)).toEqual(expected);
  });

  it('sends one served name, or nothing', () => {
    expect(sentFilter({ kind: 'all' })).toBeUndefined();
    expect(sentFilter({ kind: 'event', code: KIND })).toEqual({ name: 'event_type', value: KIND });
    expect(sentFilter({ kind: 'person', id: ADA })).toEqual({ name: 'actor_user_id', value: ADA });
  });

  it('two different filters never share a key', () => {
    const keys = [auditFilterKey({ kind: 'all' }), auditFilterKey({ kind: 'invalid' }), auditFilterKey({ kind: 'event', code: KIND }), auditFilterKey({ kind: 'event', code: 'role.updated' }), auditFilterKey({ kind: 'person', id: ADA }), auditFilterKey({ kind: 'person', id: BOB })];
    expect(new Set(keys).size).toBe(keys.length);
  });
});
