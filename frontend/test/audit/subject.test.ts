// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { AUDIT_RECORDS, auditPersonHref, auditRecordOf, openableBy, type AuditRecordType, type Openable } from '@/lib/audit/subject';
import { CREDIT_NOTE_GATES } from '@/lib/sales/creditNotes';
import { INVOICE_GATES } from '@/lib/sales/invoices';
import { ORDER_GATES, SHIPMENT_GATES } from '@/lib/sales/results';
import { RETURN_GATES } from '@/lib/sales/returns';

// Audit log T-5 and T-6 (audit-log-design.md Revision 1; audit-log-final-red.md M-4; R22-3).

const APP = path.resolve(__dirname, '../../src/app/(app)');
const ID = '0b7c1f9e-3f4a-4c8e-9d2b-5a6e7f8091a2';
const pageOf = (segment: string) => path.join(APP, segment, '[id]', 'page.tsx');

/** The types whose page exports its gate list: the table must hold the same list. */
const EXPORTED: Partial<Record<AuditRecordType, readonly string[]>> = {
  sales_order: ORDER_GATES,
  fulfilment: SHIPMENT_GATES,
  invoice: INVOICE_GATES,
  sales_return: RETURN_GATES,
  credit_note: CREDIT_NOTE_GATES,
};
/**
 * The types whose page checks its gates in its own source: written out here, and each also looked for in that source. Limit: a gate
 * ADDED to one of these pages later isn't caught, so the log could then link to a page that refuses the viewer.
 */
const WRITTEN: Partial<Record<AuditRecordType, readonly string[]>> = {
  app_user: ['GetUser'],
  role: ['GetRole', 'ListPermissions'],
  purchase_order: ['GetPurchaseOrder'],
  goods_receipt: ['GetGoodsReceipt'],
  customer: ['GetCustomer'],
  supplier: ['GetSupplier'],
  inventory_item: ['GetItem'],
  warehouse: ['GetWarehouse'],
  stock_movement: ['GetStockMovement'],
};

describe('audit log T-5 — every linked type has a page, and asks for what that page asks for', () => {
  it('the two tables here cover every linked type, once', () => {
    expect([...Object.keys(EXPORTED), ...Object.keys(WRITTEN)].sort()).toEqual(Object.keys(AUDIT_RECORDS).sort());
  });

  it.each(Object.entries(AUDIT_RECORDS))('%s', (type, { segment, operations }) => {
    const file = pageOf(segment);
    expect(existsSync(file), file).toBe(true);
    const exported = EXPORTED[type as AuditRecordType];
    if (exported !== undefined) {
      expect([...operations]).toEqual([...exported]);
      return;
    }
    expect([...operations]).toEqual(WRITTEN[type as AuditRecordType]);
    const source = readFileSync(file, 'utf8');
    for (const operation of operations) expect(source, `${file} checks ${operation}`).toContain(`viewerMay('${operation}'`);
  });

  it('a page is open only to a viewer who may do everything it asks for', () => {
    const without = (missing: string) => openableBy((operation) => operation !== missing);
    expect(without('none').role).toBe(true);
    expect(without('ListPermissions').role).toBe(false);
    expect(without('GetRole').role).toBe(false);
    expect(without('GetItem')).toMatchObject({ sales_order: false, fulfilment: false, inventory_item: false, invoice: true });
    expect(Object.values(openableBy(() => false)).some(Boolean)).toBe(false);
  });
});

describe('audit log T-6 — what a row is about', () => {
  const ALL = openableBy(() => true);
  const row = (event_type: string, subject_type: string | null, subject_id: string | null) => ({ event_type, subject_type, subject_id });

  it('a record the viewer can open is a link', () => {
    expect(auditRecordOf(row('invoice.paid', 'invoice', ID), ALL)).toEqual({ kind: 'link', href: `/invoices/${ID}`, type: 'invoice' });
  });

  it('a role proposal is about the person', () => {
    expect(auditRecordOf(row('role.assignment_proposed', 'app_user', ID), ALL)).toEqual({ kind: 'link', href: `/admin/users/${ID}`, type: 'app_user' });
  });

  it.each<[string, ReturnType<typeof row>, Openable]>([
    ['one the viewer can’t open', row('invoice.paid', 'invoice', ID), { ...ALL, invoice: false }],
    ['a refused action, whose id was never checked', row('authz.permission.denied', 'invoice', ID), ALL],
    ['an id that isn’t a record id', row('invoice.paid', 'invoice', '../admin'), ALL],
    ['no id', row('invoice.paid', 'invoice', null), ALL],
  ])('%s is only a word', (_, r, openable) => {
    expect(auditRecordOf(r, openable)).toEqual({ kind: 'text', type: 'invoice' });
  });

  it.each(['storage_location', 'zzz_internal', 'constructor'])('%s has no page, so it is only a word', (type) => {
    expect(auditRecordOf(row('storage_location.updated', type, ID), ALL)).toEqual({ kind: 'text', type });
  });

  it('a row about nothing is none', () => {
    expect(auditRecordOf(row('auth.password.changed', null, null), ALL)).toEqual({ kind: 'none' });
  });

  it('the person who did it links to their page under the same rules', () => {
    const ada = { id: ID, display_name: 'Ada' };
    expect(auditPersonHref(ada, ALL)).toBe(`/admin/users/${ID}`);
    expect(auditPersonHref(ada, { ...ALL, app_user: false })).toBeNull();
    expect(auditPersonHref({ ...ada, id: 'x' }, ALL)).toBeNull();
    expect(auditPersonHref(null, ALL)).toBeNull();
  });
});
