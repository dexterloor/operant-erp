import { describe, expect, it } from 'vitest';
import type { ApiCaller, ApiResult, CallOptions } from '@/lib/bff/apiCall';
import { invoiceIssue } from '@/lib/sales/wired';

// Invoices F-2b, the Issue invoice action (`lib/sales/wired.ts` `invoiceIssue`; f2-fe-lead-design.md D-6 as replaced by
// Revision 1 R-3 and FA-1; R-7 tests 31′, 31b, 32′, 36b, 40′; b4-architecture.md Revision 16 R16-4). The fake caller answers by
// operation and records every request, in order, with its key and query, so each test pins exactly what follows the write
// (one ListInvoices re-read, first page, `fulfilment_id` only, and only after an already-invoiced refusal or a lost answer,
// and only when the page asked for it). The held key is consumed by a well-formed 201 and by the already-invoiced refusal,
// and kept otherwise. Each test names the plant that turns it red.

const SHIPMENT = 'e1b2c3d4-0000-4000-8000-000000000003';
const INVOICE = 'a7b2c3d4-0000-4000-8000-000000000001';
/** The whole served 201, sentinels included, so a test can prove only the id and number leave the action (SEC (a)). */
const ISSUED = {
  id: INVOICE,
  invoice_number: 'INV-000123',
  status: 'issued',
  total_amount: '987654.3210',
  currency_code: 'GBP',
  issued_at: '2026-03-04T11:00:00Z',
  due_at: '2026-04-03T11:00:00Z',
  paid_at: null,
  paid_by: null,
  fulfilment: { id: SHIPMENT, fulfilment_number: 'FUL-000003' },
  customer: { id: 'c9b2c3d4-0000-4000-8000-000000000001', code: 'C-001', name: 'SENTINEL-CUST' },
  amount_credited: '0.0000',
  amount_due: '987654.3210',
  credited_in_full: false,
};
const listed = (...items: unknown[]): ApiResult => ({ kind: 'ok', status: 200, body: { items, next_cursor: null, previous_cursor: null, tenant_has_rows: true } });

type Answer = ApiResult | 'throw';
const created = (body: unknown): ApiResult => ({ kind: 'ok', status: 201, body });
const refusal = (rule: string, message = 'served sentence'): ApiResult => ({ kind: 'refused', rule, message });

function scripted(script: Record<string, Answer[]>) {
  const ops: string[] = [];
  const keys: (string | undefined)[] = [];
  const queries: (string | undefined)[] = [];
  const bodies: unknown[] = [];
  const queues = new Map(Object.entries(script).map(([k, v]) => [k, [...v]]));
  const caller: ApiCaller = {
    async call(operationId: string, params?: Readonly<Record<string, string>>, body?: unknown, options?: CallOptions) {
      ops.push(operationId);
      if (operationId === 'IssueInvoice') {
        keys.push(options?.idempotencyKey);
        bodies.push(body);
        expect(params).toEqual({ id: SHIPMENT });
      } else {
        queries.push(options?.query?.toString());
      }
      const next = queues.get(operationId)?.shift();
      if (next === undefined) throw new Error(`unscripted ${operationId}`);
      if (next === 'throw') throw new TypeError('Failed to fetch');
      return next;
    },
    operation() {
      throw new Error('not used');
    },
    file() {
      throw new Error('not used');
    },
  };
  return { caller, ops, keys, queries, bodies };
}

let minted = 0;
const counting = () => `00000000-0000-4000-8000-${String(++minted).padStart(12, '0')}`;

describe('F-2b invoiceIssue — the write, its narrowing and its held key', () => {
  // 31′ plant: return the 201 body (or spread it) from the `ok` arm → red (deep equality).
  it('31′ a well-formed 201: IssueInvoice with no body, nothing read after; the result is exactly {kind, id, invoiceNumber}', async () => {
    const s = scripted({ IssueInvoice: [created(ISSUED)] });
    const r = await invoiceIssue(s.caller, SHIPMENT, true, counting)();
    expect(s.ops).toEqual(['IssueInvoice']);
    expect(s.bodies).toEqual([undefined]);
    expect(r).toEqual({ kind: 'issued', id: INVOICE, invoiceNumber: 'INV-000123' });
    expect(JSON.stringify(r)).not.toMatch(/987654|SENTINEL|GBP|2026-04-03/);
  });

  // 31b plant: add `total: r.body.total_amount` to the issued arm → red (the key list grows).
  it('31b the issued arm carries exactly the keys kind, id, invoiceNumber (R16-4, key-pinned)', async () => {
    const s = scripted({ IssueInvoice: [created({ ...ISSUED, extra: 'x' })] });
    const r = await invoiceIssue(s.caller, SHIPMENT, true, counting)();
    expect(Object.keys(r).sort()).toEqual(['id', 'invoiceNumber', 'kind']);
  });

  // 32′ plants: call `held.consumed()` on a lost answer → red (the second key differs); drop it after the 201 → red (the key repeats).
  it('32′ the key: consumed by a 201 and by the already-invoiced refusal; kept on a lost answer, a 5xx, contention and the numbering race', async () => {
    const s = scripted({
      IssueInvoice: ['throw', { kind: 'server-error' }, refusal('transaction.contention'), refusal('invoice.invoice_number_is_unique_per_workspace'), created(ISSUED), refusal('invoice.fulfilment_is_not_already_invoiced'), created(ISSUED)],
      ListInvoices: [listed(), listed(), listed()],
    });
    const issue = invoiceIssue(s.caller, SHIPMENT, true, counting);
    for (let i = 0; i < 7; i++) await issue();
    const [k1, k2, k3, k4, k5, k6, k7] = s.keys;
    expect(k1).toBeDefined();
    expect([k2, k3, k4, k5]).toEqual([k1, k1, k1, k1]);
    expect(k6).not.toBe(k5);
    expect(k7).not.toBe(k6);
  });

  // 36b plants: accept an empty `invoice_number` as well-formed → red; consume the key on a malformed 201 → red.
  it('36b a 201 whose number is empty or missing, or whose id is not a record id, is server-error: the key kept, no number', async () => {
    for (const body of [{ ...ISSUED, invoice_number: '' }, { id: INVOICE }, { ...ISSUED, id: 'not-an-id' }, null]) {
      const s = scripted({ IssueInvoice: [created(body), created(ISSUED)] });
      const issue = invoiceIssue(s.caller, SHIPMENT, false, counting);
      const r = await issue();
      expect(r).toEqual({ kind: 'server-error', reread: null });
      await issue();
      expect(s.keys[1], JSON.stringify(body)).toBe(s.keys[0]);
    }
  });

  // Plant: re-read whatever the page says → red (a ListInvoices is recorded for a seat that may not list or open invoices).
  it('FA-1 (b): without rereadInvoices nothing is read after any answer — a lost answer and an already-invoiced refusal carry reread null', async () => {
    const s = scripted({ IssueInvoice: ['throw', refusal('invoice.fulfilment_is_not_already_invoiced')] });
    const issue = invoiceIssue(s.caller, SHIPMENT, false, counting);
    expect(await issue()).toEqual({ kind: 'unreachable', reread: null });
    expect(await issue()).toEqual({ kind: 'already-invoiced', reread: null });
    expect(s.ops).toEqual(['IssueInvoice', 'IssueInvoice']);
  });

  // 38 plant: skip the re-read on a lost answer → red (no ListInvoices recorded).
  it('38 with rereadInvoices: a lost answer and an already-invoiced refusal each read ListInvoices once, first page, fulfilment_id only, cut to money-free rows', async () => {
    const s = scripted({
      IssueInvoice: [{ kind: 'unreachable' }, refusal('invoice.fulfilment_is_not_already_invoiced')],
      ListInvoices: [listed(ISSUED), listed(ISSUED)],
    });
    const issue = invoiceIssue(s.caller, SHIPMENT, true, counting);
    const lost = await issue();
    const already = await issue();
    expect(s.ops).toEqual(['IssueInvoice', 'ListInvoices', 'IssueInvoice', 'ListInvoices']);
    expect(s.queries).toEqual([`fulfilment_id=${SHIPMENT}`, `fulfilment_id=${SHIPMENT}`]);
    for (const r of [lost, already]) {
      expect(r).toMatchObject({ reread: { kind: 'ok', items: [{ id: INVOICE, invoice_number: 'INV-000123', status: 'issued', credited_in_full: false, issued_at: '2026-03-04T11:00:00Z' }] } });
      expect(JSON.stringify(r)).not.toMatch(/987654|SENTINEL|GBP/);
    }
  });

  // Plant: drop the `.catch` on the re-read → red (the press rejects instead of answering).
  it('a re-read that fails is that failure; one that throws is server-error, never a rejection', async () => {
    const s = scripted({ IssueInvoice: [{ kind: 'server-error' }, { kind: 'unreachable' }], ListInvoices: [{ kind: 'forbidden' }, 'throw'] });
    const issue = invoiceIssue(s.caller, SHIPMENT, true, counting);
    expect(await issue()).toEqual({ kind: 'server-error', reread: { kind: 'forbidden' } });
    expect(await issue()).toEqual({ kind: 'unreachable', reread: { kind: 'server-error' } });
  });

  // 40′ plant: map `invoice.total_is_not_negative` to `served` → red (the served text would reach the dialog).
  it('40′ by rule: the four rules to their own kinds (never the served text); numbers exhausted served and final; the race and contention served and not final; anything else refused', async () => {
    const cases: [ApiResult, unknown][] = [
      [refusal('invoice.payment_terms_are_usable'), { kind: 'terms-unusable' }],
      [refusal('invoice.fulfilment_has_something_to_bill'), { kind: 'nothing-to-bill' }],
      [refusal('invoice.total_is_not_negative', "The lines of this shipment price to less than nothing, so no invoice can be issued for it. A price below zero can't be entered, so this order's data needs checking: ask your workspace administrator to look into it."), { kind: 'negative-total' }],
      [refusal('invoice.total_fits'), { kind: 'total-too-large' }],
      [refusal('invoice.number_series_is_exhausted', 'Every number is used.'), { kind: 'served', message: 'Every number is used.', final: true }],
      [refusal('invoice.invoice_number_is_unique_per_workspace', 'Another invoice was issued at the same moment. Try again.'), { kind: 'served', message: 'Another invoice was issued at the same moment. Try again.', final: false }],
      [refusal('transaction.contention', 'Busy. Try again.'), { kind: 'served', message: 'Busy. Try again.', final: false }],
      [refusal('transaction.contention', ''), { kind: 'refused' }],
      [refusal('invoice.something_new'), { kind: 'refused' }],
      [{ kind: 'refused', rule: '', message: '', violations: [{ pointer: '', code: 'x', message: 'y' }] }, { kind: 'refused' }],
      [{ kind: 'forbidden' }, { kind: 'forbidden' }],
      [{ kind: 'not-found' }, { kind: 'not-found' }],
      [{ kind: 'session-ended' }, { kind: 'session-ended' }],
    ];
    for (const [answer, expected] of cases) {
      const s = scripted({ IssueInvoice: [answer] });
      expect(await invoiceIssue(s.caller, SHIPMENT, true, counting)(), JSON.stringify(answer)).toEqual(expected);
      expect(s.ops, JSON.stringify(answer)).toEqual(['IssueInvoice']);
    }
  });
});
