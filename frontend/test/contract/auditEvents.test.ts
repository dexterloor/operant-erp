import { describe, expect, it } from 'vitest';
// @ts-expect-error — plain ESM script without type declarations
import { readInputs } from '../../scripts/api-surface-lib.mjs';
import { AUDIT_EVENT_GROUPS } from '@/copy/audit';
import { EMAIL_LABELLED } from '@/lib/audit/load';

// Audit log T-2 (audit-log-design.md Revision 1; R22-2): every kind of event the API can serve has a sentence, and no sentence is
// for a code it can't serve. The list is read from the contract by operation and parameter name; its length is not pinned.

interface Operation {
  readonly operationId?: string;
  readonly parameters?: readonly { readonly name: string; readonly in: string; readonly schema?: { readonly enum?: readonly string[] } }[];
}
const { openapi } = readInputs() as { openapi: { paths: Record<string, Record<string, Operation>> } };
const operation = Object.values(openapi.paths)
  .flatMap((methods) => Object.values(methods))
  .find((o) => o.operationId === 'ListAuditLogEntries');
const served = operation?.parameters?.find((p) => p.name === 'event_type' && p.in === 'query')?.schema?.enum ?? [];
const worded = AUDIT_EVENT_GROUPS.flatMap((g) => Object.keys(g.events));

const ADD = 'Add a sentence to copy/audit.ts; UX confirms it.';

describe('audit log T-2 — the event sentences and the contract hold the same codes', () => {
  it('the contract’s list was found and is the real one', () => {
    expect(served.length).toBeGreaterThan(0);
    expect(served).toContain('auth.login.success');
    expect(new Set(served).size).toBe(served.length);
  });

  it('every served code has a sentence', () => {
    expect(served.filter((code) => !worded.includes(code)), ADD).toEqual([]);
  });

  it('every sentence is for a served code, and no code is in two groups', () => {
    expect(worded.filter((code) => !served.includes(code)), 'copy/audit.ts has a sentence for a code the API never serves.').toEqual([]);
    expect(new Set(worded).size).toBe(worded.length);
  });

  it('the events whose label is an email are served codes, each once', () => {
    expect(EMAIL_LABELLED.filter((code) => !served.includes(code))).toEqual([]);
    expect(new Set(EMAIL_LABELLED).size).toBe(EMAIL_LABELLED.length);
  });
});
