import { describe, expect, it } from 'vitest';
// @ts-expect-error — plain ESM script without type declarations
import { readInputs } from '../../scripts/api-surface-lib.mjs';
import { AUDIT_EVENT_GROUPS, HISTORY_COVERS } from '@/copy/audit';
import { EMAIL_LABELLED, HISTORY_PARTS } from '@/lib/audit/load';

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

/**
 * The events of each kind of record that has a History, and of those that need none: they can only ever have one. A customer's contacts
 * and addresses, and a supplier's catalogue entries, are in its History and have no sentence of their own: the customer's or the
 * supplier's covers them, so it is the one to read again.
 */
const EVENTS_OF: Readonly<Record<string, readonly string[]>> = {
  invoice: ['issued', 'paid', 'payment_reversed', 'voided'],
  credit_note: ['issued', 'return_decided'],
  customer: ['created', 'deleted', 'restored', 'updated'],
  customer_address: ['created', 'deleted', 'updated'],
  customer_contact: ['created', 'deleted', 'updated'],
  supplier: ['created', 'deleted', 'restored', 'updated'],
  supplier_product: ['created', 'deleted', 'updated'],
  purchase_order: ['cancelled', 'deleted', 'expected_date_changed', 'placed', 'restored'],
  sales_order: ['cancelled', 'confirmed', 'deleted', 'restored'],
  stock_movement: ['adjusted'],
  tenant_settings: ['updated'],
  fulfilment: ['created'],
  sales_return: ['created'],
  goods_receipt: ['created'],
};
const ONE_EVENT = ['fulfilment', 'sales_return', 'goods_receipt'];
/** One line for each kind whose events aren't the ones written above. A code's first part is the kind of record for these fourteen. */
const movedKinds = (codes: readonly string[]): string[] =>
  Object.entries(EVENTS_OF).flatMap(([kind, events]) => {
    const now = codes.filter((code) => code.startsWith(`${kind}.`)).map((code) => code.slice(kind.length + 1)).sort();
    const ask = ONE_EVENT.includes(kind)
      ? 'This record can now have more than one event. Its page needs a History (history-slice3-design.md section 1).'
      : "Read this kind's sentence in HISTORY_COVERS again.";
    return now.join() === events.join() ? [] : [`${kind}: ${now.join(', ')}. ${ask}`];
  });

describe('what each record’s History can hold', () => {
  // Plants (the contract): add `fulfilment.cancelled`, `invoice.reissued`, `goods_receipt.corrected`, `customer_contact.restored` or `supplier_product.restored` → red, one each.
  it('is what its sentence, or its missing section, was written for', () => {
    const moved = movedKinds(served);
    expect(moved, moved.join('\n')).toEqual([]);
  });

  // Plant (`EVENTS_OF`): drop `supplier_product` → red.
  it('every kind with a sentence, and every part a History can hold, is watched here', () => {
    expect([...Object.keys(HISTORY_COVERS), ...Object.values(HISTORY_PARTS).flat()].filter((kind) => !(kind in EVENTS_OF))).toEqual([]);
  });

  it('planted controls: a new event asks for the sentence again, or for a History; a removed one is seen too', () => {
    expect(movedKinds([...served, 'invoice.reissued'])).toEqual([expect.stringMatching(/^invoice: .*reissued.*HISTORY_COVERS/)]);
    expect(movedKinds([...served, 'customer_contact.restored'])).toEqual([expect.stringMatching(/^customer_contact: .*restored.*HISTORY_COVERS/)]);
    expect(movedKinds([...served, 'supplier_product.restored'])).toEqual([expect.stringMatching(/^supplier_product: .*restored.*HISTORY_COVERS/)]);
    for (const code of ['fulfilment.cancelled', 'sales_return.cancelled', 'goods_receipt.corrected']) {
      expect(movedKinds([...served, code])).toEqual([expect.stringMatching(/more than one event/)]);
    }
    expect(movedKinds(served.filter((code) => code !== 'invoice.voided'))).toHaveLength(1);
  });
});
