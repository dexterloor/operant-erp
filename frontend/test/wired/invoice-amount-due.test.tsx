import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }), usePathname: () => '/invoices/x' }));
import { leaveArrivalMessage, takeArrivalMessage } from '@/app/(app)/arrivalMessage';
import { InvoicePage } from '@/app/(app)/invoices/[id]/InvoicePage';
import { COULD_NOT_REACH, WENT_WRONG } from '@/copy/headings';
import { RECORD_PAYMENT } from '@/copy/sales';
import type { Invoice } from '@/lib/api/sales';
import { formatDate } from '@/lib/format/dates';
import { renderMoney } from '@/lib/format/money';
import { creditMoved } from '@/lib/sales/invoices';
import { held, json, page, refused, renderWired, stubFetch, type Recorded, type Reply } from './harness';

// FE-R32, FE-R36, FE-R37 (fe-r32-amount-due-recommendation.md Revision 1 FINAL as corrected by fe-r32-amount-due-final-red.md;
// words from fe-r32-amount-due-ux.md; tests T-1…T-21). Record payment reads the invoice again before its window opens, so the
// amount due is the server's at that moment. A credit that moved it is said: in the window, or after the payment. The real page,
// window, action and transport over a stubbed fetch that answers each path from its own queue. Each test names its plant.

afterEach(() => {
  vi.unstubAllGlobals();
});

const ID = 'a7b2c3d4-0000-4000-8000-000000000001';
const RET = 'f9b2c3d4-0000-4000-8000-000000000004';
const SHIPMENT = { id: 'e1b2c3d4-0000-4000-8000-000000000003', fulfilment_number: 'FUL-000003' };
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
  fulfilment: SHIPMENT,
  customer: { id: 'c0b2c3d4-0000-4000-8000-000000000009', code: 'C-001', name: 'Acme Ltd' },
  amount_credited: '0.0000',
  amount_due: '100.0000',
  credited_in_full: false,
  ...over,
});
const UNPAID = inv();
const LESS = inv({ amount_credited: '20.0000', amount_due: '80.0000' });
const LEAST = inv({ amount_credited: '50.0000', amount_due: '50.0000' });
const paid = (credited = '0.0000') => inv({ status: 'paid', paid_at: '2026-03-20T09:00:00Z', paid_by: { id: 'd5b2c3d4-0000-4000-8000-000000000005', display_name: 'Fran Finance' }, amount_credited: credited, amount_due: '0.0000' });
const VOIDED = inv({ status: 'void', amount_due: '0.0000' });
const CREDITED_IN_FULL = inv({ amount_credited: '100.0000', amount_due: '0.0000', credited_in_full: true });
const waitingReturn = {
  id: RET,
  sales_return_number: 'RET-000004',
  reason: 'damaged_in_transit',
  returned_at: '2026-03-05T10:00:00Z',
  fulfilment: SHIPMENT,
  invoice: { id: ID, invoice_number: 'INV-000001' },
  credit_target: { id: ID, invoice_number: 'INV-000001' },
  deducts: false,
  credit_blocked_by_payment: false,
  adjustment_decision_owed: false,
  recorded_by: { id: 'b1b2c3d4-0000-4000-8000-000000000001', display_name: 'Wes Warehouse' },
  created_at: '2026-03-05T10:00:00Z',
  lines: [],
};

// UX's words, byte for byte.
const CHECKING = 'Checking the amount due…';
const IN_WINDOW = 'A credit was issued since this page was loaded. This is the amount due now.';
const CREDIT = 'A credit was issued on INV-000001 after you were shown the amount due, so less was due than that. If the customer paid the amount you were shown, they paid too much. See Credited above.';
const PAID_ALREADY = "INV-000001 has already been marked paid, so there's no payment to record.";
const VOID_ALREADY = 'INV-000001 was voided meanwhile, so no payment can be recorded on it.';
const CREDITED_ALREADY = 'INV-000001 has been credited in full, so nothing is owed on it and no payment can be recorded.';
const CHANGED = "INV-000001 changed since this page was loaded, so this wasn't done. Reload the page to see where it stands.";
const REREAD_FAILED = "We couldn't load this invoice again, so what's shown may be out of date.";
const INTERRUPTED = "We can't tell whether the payment for INV-000001 was recorded. Press Record payment to try again: it won't be recorded twice.";
const RECORDED = "Payment recorded for INV-000001: it's now paid.";
const OFF_LIST = "It's no longer in the Unpaid list.";
/** After a lost answer, who recorded the payment is spoken too: the page can't tell whether it was this person. */
const MARKED = `Marked paid on ${formatDate('2026-03-20T09:00:00Z', 'Pacific/Kiritimati')} by Fran Finance.`;
const AFTER = `${RECORDED} ${OFF_LIST}`;
const FOUND = `${AFTER} ${MARKED}`;
const AFTER_CREDIT = `${RECORDED} ${CREDIT} ${OFF_LIST}`;
const FOUND_CREDIT = `${AFTER_CREDIT} ${MARKED}`;

type Key = 'pay' | 'reverse' | 'void' | 'invoice' | 'returns' | 'lines' | 'notes' | 'other';
const keyOf = (r: Recorded): Key => {
  const path = new URL(r.url, 'http://localhost').pathname;
  if (path === `/bff/api/invoices/${ID}/payment`) return 'pay';
  if (path === `/bff/api/invoices/${ID}/payment-reversal`) return 'reverse';
  if (path === `/bff/api/invoices/${ID}/void`) return 'void';
  if (path === `/bff/api/invoices/${ID}`) return 'invoice';
  if (path === `/bff/api/invoices/${ID}/lines`) return 'lines';
  if (path === '/bff/api/sales-returns') return 'returns';
  return path === '/bff/api/credit-notes' ? 'notes' : 'other';
};
/** Answers each path from its own queue, in order; the lines are always served; anything else unqueued answers 500 and is recorded. */
function serve(routes: Partial<Record<Key, Reply[]>>): Recorded[] {
  const left = new Map<string, Reply[]>(Object.entries(routes).map(([k, replies]) => [k, [...(replies ?? [])]] as const));
  const answer: Reply = (req) => {
    const key = keyOf(req);
    const next = left.get(key)?.shift() ?? (key === 'lines' ? json(200, page([])) : json(500, { unexpected: req.url }));
    return typeof next === 'function' ? next(req) : next;
  };
  return stubFetch(Array.from({ length: 60 }, () => answer));
}
const count = (calls: Recorded[], key: Key) => calls.filter((c) => keyOf(c) === key).length;
const lost: Reply = () => {
  throw new TypeError('Failed to fetch');
};
const statusRefusal = () => refused('invoice.status_transition_is_legal', 'SERVED');
const signedOut = () => new Response(JSON.stringify({ type: 'urn:erp:bff:session-ended', title: 'x', status: 401 }), { status: 401, headers: { 'content-type': 'application/problem+json' } });

const show = (over: Partial<Parameters<typeof InvoicePage>[0]> = {}) =>
  renderWired(<InvoicePage invoice={UNPAID} lines={{ kind: 'ok', lines: [] }} canOpenItem canOpenCustomer canOpenShipment canPay canReverse canVoid {...over} />);
const h1 = () => screen.getByRole('heading', { level: 1, hidden: true });
const regions = () => [...h1().closest('section')!.querySelectorAll<HTMLElement>(':scope > [role="status"]')];
const spoken = () => regions()[0]!.textContent;
/** The page's one action note, among its notes, or null. */
const noteText = () => document.querySelector('[data-action-note]')?.textContent ?? null;
const dialog = () => screen.getByRole('dialog');
const noDialog = () => expect(screen.queryByRole('dialog')).toBeNull();
const paragraphs = () => within(dialog()).getAllByRole('paragraph').map((p) => p.textContent);
const fact = (label: string) => [...document.querySelectorAll('dt')].find((d) => d.textContent === label)?.nextElementSibling?.textContent ?? null;
const gbp = (served: string) => renderMoney(served, 'GBP');
const header = (name: string) => screen.getByRole('button', { name });
const inDialog = (name: string | RegExp) => within(dialog()).getByRole('button', { name });
const pause = (ms = 20) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
type U = ReturnType<typeof userEvent.setup>;
const openPay = async (u: U) => {
  await u.click(header('Record payment'));
  await screen.findByRole('dialog', { name: 'Record payment for INV-000001?' });
};
const pay = async (u: U) => {
  await openPay(u);
  await u.click(inDialog('Record payment'));
};
/** A press whose answer never arrives: the window says so. */
const payLost = async (u: U) => {
  await pay(u);
  await waitFor(() => expect(paragraphs()).toContain(INTERRUPTED));
};
const goBack = async (u: U) => {
  await u.click(inDialog('Go back'));
  await waitFor(noDialog);
};
/** Void refused for a credit, then Close, whose reading of the invoice fails: the page shows Retry. */
const failedReading = async (u: U) => {
  await u.click(header('Void invoice'));
  await u.type(within(dialog()).getByRole('textbox', { name: 'Reason' }), 'x');
  await u.click(inDialog('Void invoice'));
  await u.click(await within(dialog()).findByRole('button', { name: 'Close' }));
  await screen.findByText(REREAD_FAILED);
};

describe('Record payment reads the invoice before its window opens', () => {
  // Plants: open before the read returns → red; put the sentence anywhere but under the amount → red.
  it('T-1 a credit since the page loaded: the window shows the new amount and says so under it; the page shows Credited', async () => {
    const reading = held();
    serve({ invoice: [reading.reply] });
    show();
    const u = userEvent.setup();
    await u.click(header('Record payment'));
    await pause();
    noDialog();
    expect(header('Record payment')).toHaveAttribute('aria-busy', 'true');
    reading.release(json(200, LESS));
    await screen.findByRole('dialog');
    expect(paragraphs().slice(0, 4)).toEqual(['Customer: C-001 — Acme Ltd', `Amount due: ${gbp('80.0000')}`, IN_WINDOW, RECORD_PAYMENT.body]);
    expect(inDialog('Go back')).toHaveFocus();
    expect(fact('Credited')).toBe(gbp('20.0000'));
  });

  // Plant: always show the sentence → red.
  it('T-2 nothing changed: one reading, and the window says exactly what it did before', async () => {
    const calls = serve({ invoice: [json(200, UNPAID)] });
    show();
    await openPay(userEvent.setup());
    expect(paragraphs()).toEqual(['Customer: C-001 — Acme Ltd', `Amount due: ${gbp('100.0000')}`, RECORD_PAYMENT.body, RECORD_PAYMENT.bodyWhen, RECORD_PAYMENT.bodyRecord]);
    expect(calls.map(keyOf)).toEqual(['invoice']);
    expect(noteText()).toBeNull();
  });

  // Plants: drop the payable check → red (a window); speak the reason only → red (no note).
  it.each<[string, Invoice, string]>([
    ['paid', paid(), PAID_ALREADY],
    ['void', VOIDED, VOID_ALREADY],
    ['credited in full', CREDITED_IN_FULL, CREDITED_ALREADY],
    ['a status the page does not know', inv({ status: 'archived' }), CHANGED],
  ])('T-3 the reading says %s: no window and no payment; the reason is shown and spoken, focus on the h1', async (_, reading, reason) => {
    const calls = serve({ invoice: [json(200, reading)] });
    show();
    await userEvent.setup().click(header('Record payment'));
    await waitFor(() => expect(noteText()).toBe(reason));
    noDialog();
    expect(spoken()).toBe(reason);
    expect(h1()).toHaveFocus();
    expect(count(calls, 'pay')).toBe(0);
    expect(screen.queryByRole('button', { name: 'Record payment' })).toBeNull();
  });

  // Plants: open anyway on a failed reading → red; leave focus where it was → red.
  it('T-4 the reading fails: no window, the error takes focus; pressing again reads again; Retry works', async () => {
    const calls = serve({ invoice: [json(500, {}), lost, json(200, LESS)] });
    show();
    const u = userEvent.setup();
    await u.click(header('Record payment'));
    await waitFor(() => expect(screen.getByRole('heading', { name: WENT_WRONG })).toHaveFocus());
    expect(screen.getByText(REREAD_FAILED)).toBeInTheDocument();
    noDialog();
    expect(header('Record payment')).not.toHaveAttribute('aria-busy');
    await u.click(header('Record payment'));
    await waitFor(() => expect(screen.getByRole('heading', { name: COULD_NOT_REACH })).toHaveFocus());
    noDialog();
    await u.click(header('Retry'));
    await waitFor(() => expect(fact('Amount due')).toBe(gbp('80.0000')));
    expect(screen.queryByText(REREAD_FAILED)).toBeNull();
    noDialog();
    expect(count(calls, 'invoice')).toBe(3);
  });

  // Plant: drop the button's loading state → red.
  it('T-5 two quick presses: one reading, one window', async () => {
    const reading = held();
    const calls = serve({ invoice: [reading.reply, json(200, UNPAID)] });
    show();
    const u = userEvent.setup();
    await u.dblClick(header('Record payment'));
    await pause();
    expect(count(calls, 'invoice')).toBe(1);
    reading.release(json(200, UNPAID));
    await screen.findByRole('dialog');
    await pause();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(count(calls, 'invoice')).toBe(1);
  });

  // Plant: leave the button loading → red.
  it('T-10 signed out during the reading: no window, no error, nothing said, and the button is no longer loading', async () => {
    serve({ invoice: [signedOut()] });
    show();
    await userEvent.setup().click(header('Record payment'));
    await waitFor(() => expect(header('Record payment')).not.toHaveAttribute('aria-busy'));
    noDialog();
    expect(screen.queryByText(REREAD_FAILED)).toBeNull();
    expect([spoken(), noteText()]).toEqual(['', null]);
  });

  // Plants: drop only the opening (still move focus and speak) → red; give the error focus whatever is open → red.
  it.each<[string, () => Response, () => void]>([
    ['paid', () => json(200, paid()), () => expect(noteText()).toBe(PAID_ALREADY)],
    ['failed', () => json(500, {}), () => expect(screen.getByText(REREAD_FAILED)).toBeInTheDocument()],
    ['still unpaid', () => json(200, LESS), () => expect(fact('Amount due')).toBe(gbp('80.0000'))],
  ])('T-15 Void invoice is opened during the reading (%s): only Void stays open, with its focus, and nothing is spoken', async (_, answer, landed) => {
    const reading = held();
    serve({ invoice: [reading.reply] });
    show();
    const u = userEvent.setup();
    await u.click(header('Record payment'));
    await u.click(header('Void invoice'));
    const keep = inDialog('Keep invoice');
    expect(keep).toHaveFocus();
    const moved = vi.fn();
    keep.addEventListener('blur', moved);
    reading.release(answer());
    await waitFor(landed);
    await pause();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(dialog()).toHaveAccessibleName('Void INV-000001?');
    expect(keep).toHaveFocus();
    expect(moved).not.toHaveBeenCalled();
    expect(spoken()).toBe('');
  });

  // Plant: compare `acting` alone instead of counting openings → red (the payment window opens after the person moved on).
  it('L-6.3 Void invoice opened and closed again during the reading: no payment window; a reason is still shown and spoken', async () => {
    for (const [answer, reason] of [[UNPAID, null], [paid(), PAID_ALREADY]] as const) {
      const reading = held();
      serve({ invoice: [reading.reply] });
      const { unmount } = show();
      const u = userEvent.setup();
      await u.click(header('Record payment'));
      await u.click(header('Void invoice'));
      await u.click(inDialog('Keep invoice'));
      await waitFor(noDialog);
      reading.release(json(200, answer));
      await waitFor(() => expect(document.querySelector('header [aria-busy]')).toBeNull());
      await pause();
      noDialog();
      expect([spoken(), noteText()]).toEqual([reason ?? '', reason]);
      unmount();
      vi.unstubAllGlobals();
    }
  });

  // Plants: drop `useWaitStatus` → red; keep the region's old message during the reading → red.
  it('T-16 a slow reading says so in its own region; a message already spoken goes as soon as Record payment is pressed', async () => {
    takeArrivalMessage('');
    leaveArrivalMessage(`/invoices/${ID}`, 'INV-000001 was issued.');
    const reading = held();
    serve({ invoice: [reading.reply] });
    show();
    await waitFor(() => expect(spoken()).toBe('INV-000001 was issued.'));
    await userEvent.setup().click(header('Record payment'));
    expect(regions().map((r) => r.textContent)).toEqual(['', '']);
    await waitFor(() => expect(regions().map((r) => r.textContent)).toEqual(['', CHECKING]), { timeout: 3000 });
    reading.release(json(200, UNPAID));
    await screen.findByRole('dialog');
    expect(regions().map((r) => r.textContent)).toEqual(['', '']);
  });

  // Plant: say it whatever is open → red.
  it('T-16 a slow reading is not said behind another open window', async () => {
    serve({ invoice: ['hang'] });
    show();
    const u = userEvent.setup();
    await u.click(header('Record payment'));
    await u.click(header('Void invoice'));
    await pause(1700);
    expect(regions().map((r) => r.textContent)).toEqual(['', '']);
  });

  // Plant: decide from this reading's own answer → red (a window on the older one; an error for the failed one).
  it.each<[string, () => Response]>([
    ['answers unpaid', () => json(200, UNPAID)],
    ['fails', () => json(500, {})],
  ])('T-17 a newer reading lands first, then this one %s: the newer one decides', async (_, older) => {
    const mine = held();
    const newer = held();
    serve({ void: [refused('invoice.is_not_credited', 'x')], invoice: [json(500, {}), mine.reply, newer.reply] });
    show();
    const u = userEvent.setup();
    await failedReading(u);
    await u.click(header('Record payment'));
    await u.click(header('Retry'));
    newer.release(json(200, paid()));
    await waitFor(() => expect(fact('Recorded by')).toBe('Fran Finance'));
    mine.release(older());
    await waitFor(() => expect(noteText()).toBe(PAID_ALREADY));
    noDialog();
    expect(screen.queryByText(REREAD_FAILED)).toBeNull();
  });

  // Plant: don't clear the note on a press → red.
  it('the note goes when another action is pressed', async () => {
    serve({ invoice: [json(200, paid())] });
    show();
    const u = userEvent.setup();
    await u.click(header('Record payment'));
    await waitFor(() => expect(noteText()).toBe(PAID_ALREADY));
    await u.click(header('Reverse payment'));
    expect(noteText()).toBeNull();
  });
});

describe('A credit issued while the window is open is said after the payment', () => {
  // Plant: speak it only → red (no note); T-7's: compare only the later reading → red (it failed).
  it.each<[string, Reply]>([
    ['T-6', json(200, paid('20.0000'))],
    ['T-7 (the reading after the payment fails)', json(500, {})],
  ])('%s: the credit sentence is shown and spoken, between the two sentences', async (_, after) => {
    const calls = serve({ invoice: [json(200, UNPAID), after], pay: [json(200, paid('20.0000'))] });
    show();
    await pay(userEvent.setup());
    await waitFor(() => expect(spoken()).toBe(AFTER_CREDIT));
    expect(noteText()).toBe(CREDIT);
    expect(h1()).toHaveFocus();
    expect(fact('Credited')).toBe(gbp('20.0000'));
    expect(calls.find((c) => keyOf(c) === 'pay')!.body).toBe('{}');
  });

  // Plants: compare `amount_due` (0 once paid) → red; T-12's: compare the reading after the payment → red.
  it.each<[string, Invoice, string]>([
    ['T-8 no credit', paid(), AFTER],
    ['T-12 the payment was reversed and a credit issued before the page read again', LESS, 'The payment you recorded for INV-000001 has since been reversed. Check why before you record another one.'],
  ])('%s: no credit sentence', async (_, after, sentence) => {
    serve({ invoice: [json(200, UNPAID), json(200, after)], pay: [json(200, paid())] });
    show();
    await pay(userEvent.setup());
    await waitFor(() => expect(spoken()).toBe(sentence));
    expect(noteText()).toBeNull();
  });

  // Plant: handle only a direct 200 → red.
  it('T-9 a lost answer, then a second press finds it paid, with a credit: the sentence shows', async () => {
    serve({ invoice: [json(200, UNPAID), json(200, paid('20.0000'))], pay: [lost, statusRefusal()] });
    show();
    const u = userEvent.setup();
    await payLost(u);
    await u.click(inDialog('Record payment'));
    await waitFor(() => expect(spoken()).toBe(FOUND_CREDIT));
    expect(noteText()).toBe(CREDIT);
  });

  // FE-R36. Plant: keep `afterAnyway` → red.
  it.each<[string, string, string]>([
    ['the credited total moved: "stays uncredited" is said nowhere', '20.0000', AFTER_CREDIT],
    ['it did not: the return is still named', '0.0000', `${RECORDED} RET-000004 stays uncredited. ${OFF_LIST}`],
  ])('T-11 paid past a waiting return, and %s', async (_, credited, sentence) => {
    const calls = serve({
      invoice: [json(200, UNPAID), json(200, paid(credited))],
      returns: [json(200, { items: [waitingReturn], next_cursor: null, previous_cursor: null, tenant_has_rows: true })],
      pay: [json(200, paid(credited))],
    });
    show({ canListReturns: true });
    const u = userEvent.setup();
    await openPay(u);
    await u.click(await within(dialog()).findByRole('checkbox'));
    await u.click(inDialog('Record payment anyway'));
    await waitFor(() => expect(spoken()).toBe(sentence));
    expect(calls.find((c) => keyOf(c) === 'pay')!.body).toBe(JSON.stringify({ acknowledged_return_ids: [RET] }));
    if (credited !== '0.0000') expect(document.body.textContent).not.toContain('uncredited');
  });
});

describe('A payment whose answer was lost is settled by whichever reading finds it', () => {
  // Plant: read the flag after the commit has cleared it → red ("already been marked paid").
  it.each<[string, string, string | null]>([
    ['no credit', '0.0000', null],
    ['a credit meanwhile', '20.0000', CREDIT],
  ])('T-13 Go back reads unpaid; pressing again finds it paid (%s): it is this person’s success', async (_, credited, note) => {
    serve({ invoice: [json(200, UNPAID), json(200, UNPAID), json(200, paid(credited))], pay: [lost] });
    show();
    const u = userEvent.setup();
    await payLost(u);
    await goBack(u);
    await u.click(header('Record payment'));
    await waitFor(() => expect(spoken()).toBe(note === null ? FOUND : FOUND_CREDIT));
    expect(noteText()).toBe(note);
    noDialog();
    expect(h1()).toHaveFocus();
    expect(document.body.textContent).not.toContain(PAID_ALREADY);
  });

  // Plant: leave `closeAction` as it was → red (silence).
  it.each<[string, string, string | null]>([
    ['no credit', '0.0000', null],
    ['a credit meanwhile', '20.0000', CREDIT],
  ])('T-14 Go back finds it paid (%s): the success sentences, focus on the h1', async (_, credited, note) => {
    serve({ invoice: [json(200, UNPAID), json(200, paid(credited))], pay: [lost] });
    show();
    const u = userEvent.setup();
    await payLost(u);
    await goBack(u);
    await waitFor(() => expect(spoken()).toBe(note === null ? FOUND : FOUND_CREDIT));
    expect(noteText()).toBe(note);
    expect(h1()).toHaveFocus();
  });

  // Plants: leave `retryReread` as it was → red (silence); give the error focus for every caller → red.
  it('T-18 Go back’s reading fails too; Retry finds it paid, with a credit: the success sentences and the credit', async () => {
    const reading = held();
    serve({ invoice: [json(200, UNPAID), reading.reply, json(200, paid('20.0000'))], pay: [lost] });
    show();
    const u = userEvent.setup();
    await payLost(u);
    await goBack(u);
    await waitFor(() => expect(header('Record payment')).toHaveFocus());
    reading.release(json(500, {}));
    await screen.findByText(REREAD_FAILED);
    await pause();
    // Only Record payment's own press gives this error focus.
    expect(header('Record payment')).toHaveFocus();
    await u.click(header('Retry'));
    await waitFor(() => expect(spoken()).toBe(FOUND_CREDIT));
    expect(noteText()).toBe(CREDIT);
    expect(h1()).toHaveFocus();
  });

  // Plant: no guard for an open window when the reading lands → red (spoken, and no visible sentence).
  it.each<[string, string, string]>([
    ['no credit', '0.0000', RECORDED],
    ['a credit meanwhile', '20.0000', `${RECORDED} ${CREDIT}`],
  ])('T-19 Void invoice is open when Go back’s reading finds it paid (%s): focus stays in Void, nothing spoken, the note says it', async (_, credited, note) => {
    const reading = held();
    serve({ invoice: [json(200, UNPAID), reading.reply], pay: [lost] });
    show();
    const u = userEvent.setup();
    await payLost(u);
    await goBack(u);
    await u.click(header('Void invoice'));
    const keep = inDialog('Keep invoice');
    const moved = vi.fn();
    keep.addEventListener('blur', moved);
    reading.release(json(200, paid(credited)));
    await waitFor(() => expect(noteText()).toBe(note));
    await pause();
    expect(keep).toHaveFocus();
    expect(moved).not.toHaveBeenCalled();
    expect(spoken()).toBe('');
  });

  // FE-R42: said once. Plant: note the lost press before each read instead of keeping one record → red (the late reading writes
  // the note again, behind Reverse payment). The note that must go when another action succeeds: invoice-lost-answer.test.tsx.
  it('Record payment’s own reading has already said it was recorded: a slow Go back reading says nothing more', async () => {
    const reading = held();
    serve({ invoice: [json(200, UNPAID), reading.reply, json(200, paid()), json(200, UNPAID)], pay: [lost], reverse: [json(200, UNPAID)] });
    show();
    const u = userEvent.setup();
    await payLost(u);
    await goBack(u);
    await u.click(header('Record payment'));
    await waitFor(() => expect(spoken()).toBe(FOUND));
    await u.click(header('Reverse payment'));
    await u.type(within(dialog()).getByRole('textbox', { name: 'Reason' }), 'x');
    reading.release(json(200, paid()));
    await pause();
    expect(noteText()).toBeNull();
    await u.click(inDialog('Reverse payment'));
    await waitFor(noDialog);
    expect(spoken()).toContain("The payment on INV-000001 was reversed: it's unpaid again.");
    expect(header('Record payment')).toBeInTheDocument();
    expect(noteText()).toBeNull();
  });

  // The person moved on: focus is theirs. Plant: always focus the h1 → red.
  it('Go back’s reading finds it paid while the person is on a link: it is said, and focus stays on the link', async () => {
    const reading = held();
    serve({ invoice: [json(200, UNPAID), reading.reply], pay: [lost] });
    show();
    const u = userEvent.setup();
    await payLost(u);
    await goBack(u);
    const link = screen.getByRole('link', { name: 'FUL-000003' });
    act(() => link.focus());
    reading.release(json(200, paid()));
    await waitFor(() => expect(spoken()).toBe(FOUND));
    expect(link).toHaveFocus();
  });

  // FE-R37. Plant: clear the flag as before → red ("this wasn't done", then silence).
  it('T-20 the second press is refused as already paid and its reading fails: still "we can’t tell"; Go back finds it paid', async () => {
    serve({ invoice: [json(200, UNPAID), json(500, {}), json(200, paid())], pay: [lost, statusRefusal()] });
    show();
    const u = userEvent.setup();
    await payLost(u);
    await u.click(inDialog('Record payment'));
    await waitFor(() => expect(within(dialog()).getByText(WENT_WRONG)).toHaveFocus());
    expect(paragraphs()).toContain(INTERRUPTED);
    expect(dialog().textContent).not.toContain(CHANGED);
    expect(inDialog('Record payment')).toBeInTheDocument();
    await goBack(u);
    await waitFor(() => expect(spoken()).toBe(FOUND));
    expect(h1()).toHaveFocus();
  });

  // Plant: compare only with what the page showed at the press → red (the page already shows 80.00).
  it('T-21 Go back’s reading already lowered the amount: the next window still says a credit was issued; the one after does not', async () => {
    serve({ invoice: [json(200, UNPAID), json(200, LESS), json(200, LESS), json(200, LESS)], pay: [lost] });
    show();
    const u = userEvent.setup();
    await payLost(u);
    await goBack(u);
    await waitFor(() => expect(fact('Amount due')).toBe(gbp('80.0000')));
    await openPay(u);
    expect(paragraphs()).toContain(`Amount due: ${gbp('80.0000')}`);
    expect(paragraphs()).toContain(IN_WINDOW);
    await goBack(u);
    await openPay(u);
    expect(paragraphs()).not.toContain(IN_WINDOW);
  });

  // Plant: keep the first window's amount → red (the sentence shows although nothing moved since the second window).
  it('the comparison is with the last window opened, not the first', async () => {
    serve({ invoice: [json(200, LESS), json(200, LEAST), json(200, paid('50.0000'))], pay: [json(200, paid('50.0000'))] });
    show();
    const u = userEvent.setup();
    await openPay(u);
    await goBack(u);
    await pay(u);
    await waitFor(() => expect(spoken()).toBe(AFTER));
    expect(noteText()).toBeNull();
  });
});

describe('The words and the comparison', () => {
  it('UX’s four sentences, byte for byte', () => {
    expect([RECORD_PAYMENT.checking, RECORD_PAYMENT.amountChanged, RECORD_PAYMENT.creditedSince('INV-000001'), RECORD_PAYMENT.nothingToRecord('INV-000001')]).toEqual([CHECKING, IN_WINDOW, CREDIT, PAID_ALREADY]);
  });
  it('creditMoved compares the two served strings', () => {
    expect([creditMoved('0.0000', '0.0000'), creditMoved('0.0000', '20.0000')]).toEqual([false, true]);
  });
});
