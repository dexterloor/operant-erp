import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), refresh: nav.refresh, push: vi.fn() }), usePathname: () => '/invoices/x' }));
import type { PageHistory } from '@/app/(app)/HistorySection';
import { InvoicePage, type InvoicePageProps } from '@/app/(app)/invoices/[id]/InvoicePage';
import { RECORD_PAYMENT, REVERSE_PAYMENT, VOID_INVOICE } from '@/copy/sales';
import type { AuditRecord } from '@/lib/api/audit';
import type { Invoice } from '@/lib/api/sales';
import type { HistoryRow, RecordHistoryLoad } from '@/lib/audit/load';
import { formatDateTime } from '@/lib/format/dates';
import { TZ, VIEWER_ID, held, json, page, problem, renderWired, stubFetch, type Recorded, type Reply } from './harness';

// The invoice's History: where it stands, what it says, and that it is read again, by itself, when a payment, a reversal or a void is
// seen. The page never refreshes: a failed refresh would replace it, with an open window and what was typed there. The real page,
// windows, section, loader and transport over a stubbed fetch. Each test names its plant.

afterEach(() => {
  vi.unstubAllGlobals();
  nav.refresh.mockClear();
});

const ID = 'a7b2c3d4-0000-4000-8000-000000000001';
const inv = (over: Partial<Invoice> = {}): Invoice => ({
  id: ID,
  invoice_number: 'INV-000001',
  status: 'issued',
  total_amount: '100.0000',
  currency_code: 'GBP',
  issued_at: '2026-03-04T11:00:00Z',
  due_at: '2026-04-03T11:00:00Z',
  paid_at: null,
  paid_by: null,
  fulfilment: { id: 'e1b2c3d4-0000-4000-8000-000000000003', fulfilment_number: 'FUL-000003' },
  customer: { id: 'c0b2c3d4-0000-4000-8000-000000000009', code: 'C-001', name: 'Acme Ltd' },
  amount_credited: '0.0000',
  amount_due: '100.0000',
  credited_in_full: false,
  ...over,
});
/** Without `version`: an API that serves none. */
const at = (version?: number) => (version === undefined ? {} : { version });
const unpaid = (version?: number) => inv(at(version));
const paid = (version?: number) => inv({ status: 'paid', paid_at: '2026-03-20T09:00:00Z', paid_by: { id: 'd5b2c3d4-0000-4000-8000-000000000006', display_name: 'Cole Colleague' }, amount_due: '0.0000', ...at(version) });
const voided = (version: number) => inv({ status: 'void', amount_due: '0.0000', version });
const credited = inv({ amount_credited: '100.0000', amount_due: '0.0000', credited_in_full: true, version: 5 });

const ADA = { id: '0b7c1f9e-3f4a-4c8e-9d2b-5a6e7f8091a2', display_name: 'Ada Lovelace' };
const ME = { id: VIEWER_ID, display_name: 'Me Myself' };
const when = (n: number) => `2026-03-0${n}T09:00:00Z`;
/** The nth event, oldest first, as the page's first read hands it over, and as the API serves it. */
const row = (n: number, event: string, who = ADA): HistoryRow => ({
  id: `a1b2c3d4-0000-4000-8000-${String(n).padStart(12, '0')}`,
  occurred_at: when(n),
  event_type: `invoice.${event}`,
  actor: who,
  who: who.display_name,
  subject_type: 'invoice',
  subject_id: ID,
  expected_date_change: null,
  note: null,
});
const served = (n: number, event: string, who = ADA): AuditRecord => {
  const { id, occurred_at, event_type } = row(n, event, who);
  return { id, occurred_at, event_type, actor: who, actor_label: who.display_name, subject_type: 'invoice', subject_id: ID, expected_date_change: null, note: null };
};
const ok = (...items: HistoryRow[]): RecordHistoryLoad => ({ kind: 'ok', items, nextCursor: null, previousCursor: null });
const historyOf = (load: RecordHistoryLoad): PageHistory => ({ subject: { type: 'invoice', id: ID }, load, readId: 'read-1', viewerId: VIEWER_ID });
const ISSUED = historyOf(ok(row(1, 'issued')));

type Key = 'pay' | 'reverse' | 'void' | 'invoice' | 'lines' | 'history' | 'other';
const keyOf = (r: Recorded): Key => {
  const path = new URL(r.url, 'http://localhost').pathname;
  const base = `/bff/api/invoices/${ID}`;
  const known: Record<string, Key> = { [`${base}/payment`]: 'pay', [`${base}/payment-reversal`]: 'reverse', [`${base}/void`]: 'void', [base]: 'invoice', [`${base}/lines`]: 'lines', '/bff/api/audit-log/records': 'history' };
  return known[path] ?? 'other';
};
/** Answers each path from its own queue, in order; the lines are always served; anything else unqueued answers 500. */
function serve(routes: Partial<Record<Key, (Reply | Invoice)[]>>): Recorded[] {
  const left = new Map<string, (Reply | Invoice)[]>(Object.entries(routes).map(([k, replies]) => [k, [...(replies ?? [])]] as const));
  const answer: Reply = (req) => {
    const key = keyOf(req);
    const next = left.get(key)?.shift() ?? (key === 'lines' ? json(200, page([])) : json(500, { unexpected: req.url }));
    if (typeof next === 'object' && 'invoice_number' in next) return json(200, next);
    return typeof next === 'function' ? next(req) : next;
  };
  return stubFetch(Array.from({ length: 60 }, () => answer));
}
const historyReads = (calls: Recorded[]) => calls.filter((c) => keyOf(c) === 'history').map((c) => c.url);
const ONE_READ = [`/bff/api/audit-log/records?subject_type=invoice&subject_id=${ID}`];

const show = (invoice: Invoice, over: Partial<InvoicePageProps> = {}) =>
  renderWired(
    <InvoicePage
      invoice={invoice}
      lines={{ kind: 'ok', lines: [] }}
      canOpenItem
      canOpenCustomer
      canOpenShipment
      canPay
      canReverse
      canVoid
      history={ISSUED}
      {...over}
    />,
  );
const h1 = () => screen.getByRole('heading', { level: 1, hidden: true });
const heading = () => screen.getByRole('heading', { level: 2, name: 'History', hidden: true });
const section = () => heading().closest('section')!;
const events = () => within(section()).queryAllByRole('row', { hidden: true }).slice(1).map((r) => within(r).getAllByRole('cell', { hidden: true }).map((c) => c.textContent));
const happened = () => events().map((e) => e[1]);
const dialog = () => screen.getByRole('dialog');
const noDialog = () => expect(screen.queryByRole('dialog')).toBeNull();
const inDialog = (name: string) => within(dialog()).getByRole('button', { name });
const reason = () => within(dialog()).getByRole('textbox', { name: 'Reason' });
/** Everything any status region on the page holds. */
const spoken = () => [...document.querySelectorAll('[role="status"]')].map((r) => r.textContent).filter((t) => t !== '');
/** Long enough for a read or a refresh that shouldn't happen to happen. */
const settle = () => act(() => new Promise((r) => setTimeout(r, 50)));
type U = ReturnType<typeof userEvent.setup>;
const open = async (u: U, name: string) => {
  await u.click(screen.getByRole('button', { name }));
  await screen.findByRole('dialog');
};
const FAILED = "This history couldn't be loaded.";
const COVERS =
  "This shows when this invoice was recorded as issued, paid or voided, when a payment was reversed, and who recorded each. Credit notes and returns aren't listed, and reasons aren't shown.";

describe('/invoices/[id] — the History section', () => {
  // Plants: put it before Credit notes → red, all; hide it on a void invoice → red.
  it.each([
    ['unpaid', unpaid(5)],
    ['overdue', inv({ status: 'overdue', version: 5 })],
    ['paid', paid(6)],
    ['void', voided(6)],
    ['credited in full', credited],
  ])('%s: it is last on the page, after Credit notes', (_, invoice) => {
    show(invoice, { creditNotes: { kind: 'ok', items: [], nextCursor: null, previousCursor: null, tenantHasRows: true } });
    const headings = screen.getAllByRole('heading').map((h) => h.textContent);
    expect(headings.slice(-2)).toEqual(['Credit notes for INV-000001', 'History']);
  });

  it('the four events, newest first, with who recorded each and "(you)" on the viewer’s own; its three notes', () => {
    show(voided(9), { history: historyOf(ok(row(4, 'voided'), row(3, 'payment_reversed'), row(2, 'paid', ME), row(1, 'issued'))) });
    expect(events()).toEqual([
      [formatDateTime(when(4), TZ), 'Voided an invoice', 'Ada Lovelace'],
      [formatDateTime(when(3), TZ), 'Reversed a payment', 'Ada Lovelace'],
      [formatDateTime(when(2), TZ), 'Recorded a payment', 'Me Myself (you)'],
      [formatDateTime(when(1), TZ), 'Issued an invoice', 'Ada Lovelace'],
    ]);
    expect(within(section()).getByText(COVERS)).toBeInTheDocument();
    expect(within(section()).getByText('People are shown by the name they have now.')).toBeInTheDocument();
    expect(within(section()).getByText(/^Most recent first\. Times use the Pacific\/Kiritimati time zone/)).toBeInTheDocument();
  });

  it('nothing recorded: the empty sentence', () => {
    show(unpaid(5), { history: historyOf(ok()) });
    expect(within(section()).getByText('Nothing is recorded here yet.')).toBeInTheDocument();
  });

  it('a first read that failed: the invoice stays usable, and Retry reads the History alone', async () => {
    const calls = serve({ history: [json(200, page([served(1, 'issued')]))] });
    show(unpaid(5), { history: historyOf({ kind: 'server-error' }) });
    expect(screen.getByRole('button', { name: 'Record payment' })).toBeEnabled();
    expect(within(section()).getByText(FAILED)).toBeInTheDocument();
    await userEvent.setup().click(within(section()).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(happened()).toEqual(['Issued an invoice']));
    expect(calls.map((c) => c.url)).toEqual(ONE_READ);
  });

  it('a permission lost since: both permissions it may have been', () => {
    show(unpaid(5), { history: historyOf({ kind: 'forbidden' }) });
    expect(
      screen.getByText(
        'You can\'t see this history any more. It needs the "See the history of records they can view, including deleted ones, and who made each change" and "View invoices and credit notes" permissions.',
      ),
    ).toBeInTheDocument();
  });

  it.each<[string, RecordHistoryLoad]>([
    ['rows', ok(row(2, 'paid', ME), row(1, 'issued'))],
    ['empty', ok()],
    ['failed', { kind: 'server-error' }],
    ['permission lost', { kind: 'forbidden' }],
  ])('%s: no accessibility violation', async (_, load) => {
    const { container } = show(unpaid(5), { history: historyOf(load) });
    const results = await axe.run(container, { rules: { region: { enabled: false } } });
    expect(results.violations).toEqual([]);
  });
});

describe('/invoices/[id] — its History is read again when a payment, a reversal or a void is seen', () => {
  const PAID = `${RECORD_PAYMENT.after('INV-000001')} ${RECORD_PAYMENT.afterUnpaidList}`;
  const REVERSED = `${REVERSE_PAYMENT.after('INV-000001')} ${REVERSE_PAYMENT.afterVoid}`;
  const VOIDED = VOID_INVOICE.after('INV-000001', 'FUL-000003');

  // Plants: pass no `asOf` → red, all; refresh the page as well → red, all.
  it.each<[string, Invoice, string, Partial<Record<Key, (Reply | Invoice)[]>>, string, string, string]>([
    ['a payment', unpaid(5), 'Record payment', { pay: [paid(6)], invoice: [unpaid(5), paid(6)] }, 'paid', 'Recorded a payment', PAID],
    ['a payment whose invoice couldn’t be read again', unpaid(5), 'Record payment', { pay: [paid(6)], invoice: [unpaid(5), json(500, {})] }, 'paid', 'Recorded a payment', PAID],
    ['a reversal', paid(6), 'Reverse payment', { reverse: [unpaid(8)], invoice: [unpaid(8)] }, 'payment_reversed', 'Reversed a payment', REVERSED],
    ['a void', unpaid(5), 'Void invoice', { void: [voided(6)], invoice: [voided(6)] }, 'voided', 'Voided an invoice', VOIDED],
  ])('the person’s own action (%s): one read, the new row, focus on the title and only the page’s own sentence', async (_, before, action, routes, event, sentence, says) => {
    const calls = serve({ ...routes, history: [json(200, page([served(2, event, ME), served(1, 'issued')]))] });
    show(before);
    const u = userEvent.setup();
    await open(u, action);
    if (action !== 'Record payment') await u.type(reason(), 'x');
    await u.click(inDialog(action));
    await waitFor(noDialog);
    await waitFor(() => expect(happened()).toEqual([sentence, 'Issued an invoice']));
    await settle();
    expect(events()[0]![2]).toBe('Me Myself (you)');
    expect(historyReads(calls)).toEqual(ONE_READ);
    expect(h1()).toHaveFocus();
    expect(spoken()).toEqual([says]);
    expect(nav.refresh).not.toHaveBeenCalled();
  });

  // Plants: ask the invoice's status, not its version → red (the first two); ask the credited amount too → red (the credit).
  it.each<[string, Invoice, number]>([
    ['paid and reversed by someone else in between, so unpaid both times', unpaid(7), 1],
    ['overdue by now, at the same version', inv({ status: 'overdue', version: 5 }), 0],
    ['credited in part meanwhile', inv({ amount_credited: '20.0000', amount_due: '80.0000', version: 5 }), 0],
  ])('Record payment’s own reading finds the invoice %s', async (_, now, reads) => {
    const calls = serve({ invoice: [now], history: [json(200, page([served(3, 'payment_reversed'), served(2, 'paid'), served(1, 'issued')]))] });
    show(unpaid(5));
    await open(userEvent.setup(), 'Record payment');
    await settle();
    expect(historyReads(calls)).toHaveLength(reads);
    // Behind the open window, so it is there when the window closes.
    expect(happened()).toHaveLength(reads === 1 ? 3 : 1);
  });

  // Plant: with no version, tell nothing apart → red.
  it('the API serves no version: a payment is still seen', async () => {
    const calls = serve({ pay: [paid()], invoice: [unpaid(), paid()], history: [json(200, page([served(2, 'paid', ME), served(1, 'issued')]))] });
    show(unpaid());
    const u = userEvent.setup();
    await open(u, 'Record payment');
    await u.click(inDialog('Record payment'));
    await waitFor(noDialog);
    await waitFor(() => expect(happened()).toEqual(['Recorded a payment', 'Issued an invoice']));
    expect(historyReads(calls)).toEqual(ONE_READ);
  });

  // Plant: let the section throw when its read fails → red.
  it('the read fails behind an open window: the invoice, the window and the typed reason stay, and only the section shows the error', async () => {
    const retry = held();
    const calls = serve({ void: [problem(403, 'permission-denied')], invoice: [json(500, {}), retry.reply], history: [json(500, {})] });
    show(unpaid(5));
    const u = userEvent.setup();
    await open(u, 'Void invoice');
    await u.type(reason(), 'x');
    await u.click(inDialog('Void invoice'));
    await waitFor(() => expect(within(dialog()).getByText('Not voided')).toHaveFocus());
    await u.click(inDialog('Keep invoice'));
    await waitFor(noDialog);
    await u.click(await screen.findByRole('button', { name: 'Retry' }));
    await open(u, 'Void invoice');
    await u.type(reason(), 'Raised twice');
    retry.release(json(200, unpaid(7)));
    await waitFor(() => expect(within(section()).getByText(FAILED)).toBeInTheDocument());
    expect(historyReads(calls)).toEqual(ONE_READ);
    expect(reason()).toHaveValue('Raised twice');
    expect(reason()).toHaveFocus();
    expect(h1()).toHaveTextContent('INV-000001');
    expect(nav.refresh).not.toHaveBeenCalled();
  });

  // Plant: show an empty section instead of none → red.
  it('a viewer who may not read it: no section, and nothing is asked through a payment and a reversal', async () => {
    const calls = serve({ pay: [paid(6)], reverse: [unpaid(8)], invoice: [unpaid(5), paid(6), unpaid(8)] });
    show(unpaid(5), { history: null });
    const u = userEvent.setup();
    await open(u, 'Record payment');
    await u.click(inDialog('Record payment'));
    await waitFor(noDialog);
    await open(u, 'Reverse payment');
    await u.type(reason(), 'x');
    await u.click(inDialog('Reverse payment'));
    await waitFor(noDialog);
    await settle();
    expect(screen.queryByRole('heading', { name: 'History' })).toBeNull();
    expect(historyReads(calls)).toEqual([]);
  });
});
