import { describe, expect, it } from 'vitest';
import { AUDIT_EVENT_CODES, AUDIT_EVENT_GROUPS, AUDIT_LOG, AUDIT_LOG_FILTER, auditEventOption, auditEventSentence, auditRecordWord } from '@/copy/audit';

// Audit log T-3 (audit-log-design.md Revision 1, as changed by audit-log-final-red.md M-2, M-3, L-3).

const FALLBACK = 'Something this page has no description for yet';

describe('audit log T-3 — the sentences', () => {
  const all = AUDIT_EVENT_GROUPS.flatMap((g) => Object.entries(g.events));

  it('each is non-empty, differs from every other, and is what its code is read as', () => {
    expect(all.length).toBeGreaterThan(0);
    for (const [code, sentence] of all) {
      expect(sentence.trim(), code).not.toBe('');
      expect(auditEventSentence(code)).toEqual({ sentence, unknownCode: null });
    }
    expect(new Set(all.map(([, sentence]) => sentence)).size).toBe(all.length);
  });

  it.each(['something.new', 'constructor', 'toString', ''])('a code with no sentence (%j) gives the fallback and the code', (code) => {
    expect(auditEventSentence(code)).toEqual({ sentence: FALLBACK, unknownCode: code });
  });

  it('a failed sign-in doesn’t say why, and a return doesn’t claim to undo anything', () => {
    expect(auditEventSentence('auth.login.failure').sentence).not.toMatch(/password/i);
    expect(auditEventSentence('sales_return.created').sentence).not.toMatch(/undid/i);
  });

  it('an unknown kind of record has a word of its own, never its raw type', () => {
    expect(auditRecordWord('fulfilment')).toBe('Shipment');
    expect(auditRecordWord('role_grant_proposal')).toBe('Role proposal');
    expect(auditRecordWord('zzz_internal')).toBe('Another kind of record');
    expect(auditRecordWord('constructor')).toBe('Another kind of record');
  });

  it('every code is one option, in group order, each labelled by its group and sentence (T-15)', () => {
    expect(AUDIT_EVENT_CODES).toEqual(all.map(([code]) => code));
    expect(auditEventOption('role.deleted')).toBe('People and roles: Deleted a role');
    expect(auditEventOption('auth.login.failure')).toBe('Sign-in and passwords: Sign-in failed');
    expect(new Set(AUDIT_EVENT_CODES.map(auditEventOption)).size).toBe(all.length);
  });

  it.each([
    ['Ada Lovelace', "Showing only Ada Lovelace's account."],
    ['Ada L.', "Showing only Ada L.'s account."],
    ['Ada!', "Showing only Ada!'s account."],
    ['James Ross', "Showing only James Ross's account."],
  ])('the filter line for %s names the account and ends with one stop (T-17)', (name, line) => {
    expect(AUDIT_LOG_FILTER.onlyPerson(name)).toBe(line);
  });

  it('the notice names the zone with spaces for underscores', () => {
    expect(AUDIT_LOG.notice('America/Argentina/Buenos_Aires')[0]).toBe('Most recent first. Times use the America/Argentina/Buenos Aires time zone, set when you signed in.');
  });
});
