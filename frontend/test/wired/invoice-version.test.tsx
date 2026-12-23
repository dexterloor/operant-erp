import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }), usePathname: () => '/invoices/x' }));
import { InvoicePage } from '@/app/(app)/invoices/[id]/InvoicePage';
import { ANOTHER_PAYMENT, INVOICE_CHANGED, NOT_RECORDED, NOT_REVERSED, WENT_WRONG } from '@/copy/headings';
import { RECORD_PAYMENT, REVERSE_PAYMENT } from '@/copy/sales';
import type { Invoice } from '@/lib/api/sales';
import { expectedInvoiceVersion, isInvoice } from '@/lib/sales/invoices';
import { invoicePay, type InvoiceTransitionWiring } from '@/lib/sales/wired';
import { held, json, page, refused, renderWired, stubFetch, type Recorded, type Reply } from './harness';

// BK-69: a payment and a reversal carry the version of the invoice their window opened on (`expected_version`), so the server
// refuses one made on anything newer. The real page, windows, actions and transport over a stubbed fetch. The API's part is
// stubbed: `version` on the invoice and the 409 `invoice.changed_since_read`. Each test names its plant.

afterEach(() => {
  vi.unstubAllGlobals();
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
const FRAN = { id: 'd5b2c3d4-0000-4000-8000-000000000005', display_name: 'Fran Finance' };
const COLE = { id: 'd5b2c3d4-0000-4000-8000-000000000006', display_name: 'Cole Colleague' };
const unpaidAt = (version: number) => inv({ version });
const paidAt = (version: number) => inv({ status: 'paid', paid_at: '2026-03-20T09:00:00Z', paid_by: FRAN, amount_due: '0.0000', version });
/** The same invoice after that payment was reversed and a colleague recorded another. */
const paidAgainAt = (version: number) => inv({ status: 'paid', paid_at: '2026-03-21T10:30:00Z', paid_by: COLE, amount_due: '0.0000', version });

// The server's sentences (bk69-design.md §6), shown as served.
const SERVED = {
  pay: "This invoice has changed since you last checked it, so this request didn't record a payment. Check the invoice before you record one.",
  reverse: "This invoice has changed since you last checked it, so this request didn't reverse a payment. Check the invoice before you reverse one.",
};
/** What Reverse payment says when `paidAgainAt` stands on the invoice (the suite's viewer is in Pacific/Kiritimati). */
const COLES = `${REVERSE_PAYMENT.paidAgain('INV-000001', '22 Mar 2026, 00:30', 'Cole Colleague')} ${REVERSE_PAYMENT.paidAgainNotSent}`;
const REREAD_FAILED = "We couldn't load this invoice again, so what's shown may be out of date.";

type Op = 'pay' | 'reverse';
const OPS: Op[] = ['pay', 'reverse'];
const ACTIONS = {
  pay: { button: 'Record payment', dismiss: 'Go back', close: RECORD_PAYMENT.close, notDone: NOT_RECORDED, at: unpaidAt, unknown: RECORD_PAYMENT.interrupted('INV-000001') },
  reverse: { button: 'Reverse payment', dismiss: 'Keep payment', close: REVERSE_PAYMENT.close, notDone: NOT_REVERSED, at: paidAt, unknown: REVERSE_PAYMENT.interrupted('INV-000001') },
} as const;
/** The body each press sends at this version. */
const bodyAt = (op: Op, version: number) => (op === 'pay' ? { expected_version: version } : { reason: 'x', expected_version: version });

type Key = Op | 'invoice' | 'lines' | 'other';
const keyOf = (r: Recorded): Key => {
  const path = new URL(r.url, 'http://localhost').pathname;
  const base = `/bff/api/invoices/${ID}`;
  const known: Record<string, Key> = { [`${base}/payment`]: 'pay', [`${base}/payment-reversal`]: 'reverse', [base]: 'invoice', [`${base}/lines`]: 'lines' };
  return known[path] ?? 'other';
};
/** Answers each path from its own queue, in order; the lines are always served; anything else unqueued answers 500. */
function serve(routes: Partial<Record<Key, Reply[]>>): Recorded[] {
  const left = new Map<string, Reply[]>(Object.entries(routes).map(([k, replies]) => [k, [...(replies ?? [])]] as const));
  const answer: Reply = (req) => {
    const key = keyOf(req);
    const next = left.get(key)?.shift() ?? (key === 'lines' ? json(200, page([])) : json(500, { unexpected: req.url }));
    return typeof next === 'function' ? next(req) : next;
  };
  return stubFetch(Array.from({ length: 60 }, () => answer));
}
const lost: Reply = () => {
  throw new TypeError('Failed to fetch');
};
const changed = (op: Op) => refused('invoice.changed_since_read', SERVED[op]);
const bodies = (calls: Recorded[], op: Op) => calls.filter((c) => keyOf(c) === op).map((c) => JSON.parse(String(c.body)) as unknown);
/** Record payment reads the invoice before its window opens; Reverse payment uses the page's. */
const opening = (op: Op, version: number): Reply[] => (op === 'pay' ? [json(200, unpaidAt(version))] : []);
/** Reverse payment reads the invoice once after the refusal, before its window answers. */
const afterRefusal = (op: Op, now: Invoice): Reply[] => (op === 'reverse' ? [json(200, now)] : []);

const show = (invoice: Invoice) => renderWired(<InvoicePage invoice={invoice} lines={{ kind: 'ok', lines: [] }} canOpenItem canOpenCustomer canOpenShipment canPay canReverse />);
const h1 = () => screen.getByRole('heading', { level: 1, hidden: true });
const spoken = () => h1().closest('section')!.querySelector<HTMLElement>(':scope > [role="status"]')!.textContent;
const noteText = () => document.querySelector('[data-action-note]')?.textContent ?? null;
const dialog = () => screen.getByRole('dialog');
const noDialog = () => expect(screen.queryByRole('dialog')).toBeNull();
const paragraphs = () => within(dialog()).getAllByRole('paragraph').map((p) => p.textContent);
const header = (name: string) => screen.getByRole('button', { name });
const inDialog = (name: string) => within(dialog()).getByRole('button', { name });
const pause = (ms = 20) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
type U = ReturnType<typeof userEvent.setup>;
/** Opens the action's window and types a reason if it asks for one. */
const open = async (u: U, op: Op) => {
  await u.click(header(ACTIONS[op].button));
  await screen.findByRole('dialog');
  const reason = within(dialog()).queryByRole('textbox', { name: 'Reason' });
  if (reason !== null) await u.type(reason, 'x');
};
const pressLost = async (u: U, op: Op) => {
  await u.click(inDialog(ACTIONS[op].button));
  await waitFor(() => expect(paragraphs()).toContain(ACTIONS[op].unknown));
};
const dismiss = async (u: U, name: string) => {
  await u.click(inDialog(name));
  await waitFor(noDialog);
};

describe('The version sent is the one the window opened with', () => {
  // Plant: Record payment sends the version from before its opening reading → red.
  it('Record payment: the one its opening reading served, not the one the page had', async () => {
    const calls = serve({ pay: [json(200, paidAt(6))], invoice: [json(200, unpaidAt(5)), json(200, paidAt(6))] });
    show(unpaidAt(3));
    const u = userEvent.setup();
    await open(u, 'pay');
    await u.click(inDialog('Record payment'));
    await waitFor(noDialog);
    expect(bodies(calls, 'pay')).toEqual([{ expected_version: 5 }]);
  });

  // Plant: send the page's current version at each press → red (7 on both presses).
  it.each(OPS)('%s: every press sends it, though a reading behind the window has brought a newer one', async (op) => {
    const a = ACTIONS[op];
    const reading = held();
    const retry = held();
    // In the order asked for: Retry before Reverse payment opens; Record payment's own reading before Retry.
    const behind = op === 'pay' ? [reading.reply, retry.reply] : [retry.reply];
    const calls = serve({ [op]: [lost, lost, lost], invoice: [...opening(op, 5), json(500, {}), ...behind] });
    show(a.at(5));
    const u = userEvent.setup();
    await open(u, op);
    await pressLost(u, op);
    await dismiss(u, a.dismiss);
    await screen.findByText(REREAD_FAILED);
    if (op === 'pay') {
      await u.click(header('Record payment'));
      await u.click(header('Retry'));
      reading.release(json(200, unpaidAt(5)));
      await screen.findByRole('dialog');
    } else {
      await u.click(header('Retry'));
      await open(u, op);
    }
    retry.release(json(200, a.at(7)));
    await pause();
    await pressLost(u, op);
    await u.click(inDialog(a.button));
    await waitFor(() => expect(bodies(calls, op)).toHaveLength(3));
    expect(bodies(calls, op)).toEqual([bodyAt(op, 5), bodyAt(op, 5), bodyAt(op, 5)]);
  });

  // Plant: take the version once per page → red.
  it('Reverse payment: a window opened after the page has moved on sends the new one', async () => {
    const calls = serve({ reverse: [changed('reverse'), json(200, unpaidAt(9))], invoice: [json(200, paidAgainAt(8)), json(200, paidAgainAt(8)), json(200, unpaidAt(9))] });
    show(paidAt(5));
    const u = userEvent.setup();
    await open(u, 'reverse');
    await u.click(inDialog('Reverse payment'));
    await waitFor(() => expect(paragraphs()).toContain(COLES));
    await dismiss(u, ACTIONS.reverse.close);
    await screen.findByText('Cole Colleague');
    await open(u, 'reverse');
    await u.click(inDialog('Reverse payment'));
    await waitFor(noDialog);
    expect(bodies(calls, 'reverse')).toEqual([bodyAt('reverse', 5), bodyAt('reverse', 8)]);
  });

  // Plant: send the ids alone → red.
  it('Record payment past waiting returns sends the ids and the version', async () => {
    const call = vi.fn(async () => ({ kind: 'forbidden' as const }));
    const wiring = { caller: { call }, id: ID, stamp: () => 1, setInvoice: vi.fn(), onRereadFailed: vi.fn() } as unknown as InvoiceTransitionWiring;
    await invoicePay(wiring)(['r-1'], 5);
    expect(call).toHaveBeenCalledWith('PayInvoice', { id: ID }, { acknowledged_return_ids: ['r-1'], expected_version: 5 }, expect.anything());
  });
});

describe('The invoice changed since the window opened', () => {
  // The reversal's own reading finds the invoice unpaid here, so the served sentence stands.
  // Plants: no result of its own (falls to the general refusal) → red; not final → red.
  it.each(OPS)('%s, a first press: the served sentence under the usual heading, no second press; closing shows the invoice as it is now', async (op) => {
    const a = ACTIONS[op];
    const calls = serve({ [op]: [changed(op)], invoice: [...opening(op, 5), ...afterRefusal(op, unpaidAt(8)), json(200, paidAgainAt(9))] });
    show(a.at(5));
    const u = userEvent.setup();
    await open(u, op);
    await u.click(inDialog(a.button));
    await waitFor(() => expect(within(dialog()).getByText(a.notDone)).toHaveFocus());
    expect(paragraphs()).toContain(SERVED[op]);
    expect(within(dialog()).queryByRole('button', { name: a.button })).toBeNull();
    await dismiss(u, a.close);
    await screen.findByText('Cole Colleague');
    await pause();
    expect([spoken(), noteText()]).toEqual(['', null]);
    expect(bodies(calls, op)).toHaveLength(1);
  });

  // Plants: handle it after "settles nothing" as an unknown refusal → red ("we can't tell", with the button, for ever); say
  // "Not recorded" / "Not reversed" → red; read the invoice before a repeated reversal although a version is sent → red.
  it.each(OPS)('%s, after a lost press: the served sentence, not "we can’t tell" and not "Not …"; no second press', async (op) => {
    const a = ACTIONS[op];
    const calls = serve({ [op]: [lost, changed(op)], invoice: [...opening(op, 5), ...afterRefusal(op, a.at(8)), json(200, a.at(8))] });
    show(a.at(5));
    const u = userEvent.setup();
    await open(u, op);
    await pressLost(u, op);
    await u.click(inDialog(a.button));
    await waitFor(() => expect(within(dialog()).getByText(INVOICE_CHANGED)).toHaveFocus());
    expect(paragraphs()).toContain(SERVED[op]);
    for (const wrong of [a.unknown, a.notDone, WENT_WRONG]) expect(dialog().textContent).not.toContain(wrong);
    expect(within(dialog()).queryByRole('button', { name: a.button })).toBeNull();
    expect(calls.filter((c) => keyOf(c) !== 'lines').map(keyOf)).toEqual(op === 'pay' ? ['invoice', 'pay', 'pay'] : ['reverse', 'reverse', 'invoice']);
    await dismiss(u, a.close);
  });

  // Plant: keep the lost press → red ("Payment recorded for INV-000001 …").
  it('pay: a payment a colleague records after that is not announced as this person’s', async () => {
    serve({ pay: [lost, changed('pay')], invoice: [json(200, unpaidAt(5)), json(200, unpaidAt(7)), json(200, paidAgainAt(8))] });
    show(unpaidAt(5));
    const u = userEvent.setup();
    await open(u, 'pay');
    await pressLost(u, 'pay');
    await u.click(inDialog('Record payment'));
    await waitFor(() => expect(paragraphs()).toContain(SERVED.pay));
    await dismiss(u, ACTIONS.pay.close);
    await pause();
    expect(spoken()).toBe('');
    await u.click(header('Record payment'));
    await waitFor(() => expect(spoken()).toBe(RECORD_PAYMENT.nothingToRecord('INV-000001')));
  });

  // Plant: the window's answer isn't what the reading found → red.
  it('reverse: a reversal a colleague makes after that is not announced as this person’s', async () => {
    serve({ reverse: [lost, changed('reverse'), refused('invoice.status_transition_is_legal', 'x')], invoice: [json(200, paidAgainAt(8)), json(200, paidAgainAt(8)), json(200, unpaidAt(9))] });
    show(paidAt(5));
    const u = userEvent.setup();
    await open(u, 'reverse');
    await pressLost(u, 'reverse');
    await u.click(inDialog('Reverse payment'));
    await waitFor(() => expect(paragraphs()).toContain(COLES));
    await dismiss(u, ACTIONS.reverse.close);
    await screen.findByText('Cole Colleague');
    await pause();
    expect([spoken(), noteText()]).toEqual(['', null]);
    await open(u, 'reverse');
    await u.click(inDialog('Reverse payment'));
    await waitFor(() => expect(paragraphs()).toContain(REVERSE_PAYMENT.alreadyReversed('INV-000001')));
  });
});

describe('Reverse payment is refused because the invoice changed: the page reads it once', () => {
  // The first press may have landed, and a colleague then recorded another payment. "The invoice changed" alone would lead the
  // person to reverse the colleague's payment from a new window.
  // Plants: drop the reading → red; read only after a lost press → red (first press); don't commit the reading → red.
  it.each([['a first press', false], ['after a lost press', true]] as const)('%s: another payment stands, so the window names it and sends nothing more', async (_, afterLost) => {
    const calls = serve({ reverse: [...(afterLost ? [lost] : []), changed('reverse')], invoice: [json(200, paidAgainAt(8)), json(200, paidAgainAt(8))] });
    show(paidAt(5));
    const u = userEvent.setup();
    await open(u, 'reverse');
    if (afterLost) await pressLost(u, 'reverse');
    await u.click(inDialog('Reverse payment'));
    await waitFor(() => expect(within(dialog()).getByText(ANOTHER_PAYMENT)).toHaveFocus());
    expect(paragraphs()).toContain(COLES);
    for (const wrong of [SERVED.reverse, INVOICE_CHANGED, NOT_REVERSED]) expect(dialog().textContent).not.toContain(wrong);
    expect(within(dialog()).queryByRole('button', { name: 'Reverse payment' })).toBeNull();
    const sent = afterLost ? 2 : 1;
    expect(calls.filter((c) => keyOf(c) !== 'lines').map(keyOf)).toEqual([...Array<Key>(sent).fill('reverse'), 'invoice']);
    await dismiss(u, ACTIONS.reverse.close);
    await pause();
    expect(bodies(calls, 'reverse')).toEqual(Array.from({ length: sent }, () => bodyAt('reverse', 5)));
    expect([spoken(), noteText()]).toEqual(['', null]);
  });

  // Plants: a failed reading answers "we can't tell" → red; keep the lost press → red (closing speaks about it).
  it.each([['fails', json(500, {})], ['gets no answer', lost]] as const)('that reading %s: the served sentence, final; closing reads again', async (_, reading) => {
    const calls = serve({ reverse: [lost, changed('reverse')], invoice: [reading, json(200, paidAgainAt(8))] });
    show(paidAt(5));
    const u = userEvent.setup();
    await open(u, 'reverse');
    await pressLost(u, 'reverse');
    await u.click(inDialog('Reverse payment'));
    await waitFor(() => expect(within(dialog()).getByText(INVOICE_CHANGED)).toHaveFocus());
    expect(paragraphs()).toContain(SERVED.reverse);
    expect(within(dialog()).queryByRole('button', { name: 'Reverse payment' })).toBeNull();
    await dismiss(u, ACTIONS.reverse.close);
    await screen.findByText('Cole Colleague');
    await pause();
    expect([spoken(), noteText()]).toEqual(['', null]);
    expect(calls.filter((c) => keyOf(c) !== 'lines').map(keyOf)).toEqual(['reverse', 'reverse', 'invoice', 'invoice']);
  });

  // Plant: guess a newer number (count one up after a refusal) → red.
  it('closing couldn’t read it either: a new window sends the old number, and is refused again', async () => {
    const calls = serve({ reverse: [changed('reverse'), changed('reverse')], invoice: [json(500, {}), json(500, {}), json(500, {})] });
    show(paidAt(5));
    const u = userEvent.setup();
    await open(u, 'reverse');
    await u.click(inDialog('Reverse payment'));
    await waitFor(() => expect(paragraphs()).toContain(SERVED.reverse));
    await dismiss(u, ACTIONS.reverse.close);
    await screen.findByText(REREAD_FAILED);
    await open(u, 'reverse');
    await u.click(inDialog('Reverse payment'));
    await waitFor(() => expect(paragraphs()).toContain(SERVED.reverse));
    expect(bodies(calls, 'reverse')).toEqual([bodyAt('reverse', 5), bodyAt('reverse', 5)]);
  });
});

describe('Known gap (FE-R46): only the window that is open is protected', () => {
  // Today's behaviour, not the wanted one. When the page says that a payment was recorded and reversed in between, change this.
  it('a payment lands unanswered, a colleague reverses it, Go back, Record payment again: a second payment is recorded and nothing is said', async () => {
    const calls = serve({ pay: [lost, json(200, paidAt(8))], invoice: [json(200, unpaidAt(5)), json(200, unpaidAt(7)), json(200, unpaidAt(7)), json(200, paidAt(8))] });
    show(unpaidAt(5));
    const u = userEvent.setup();
    await open(u, 'pay');
    await pressLost(u, 'pay');
    await dismiss(u, ACTIONS.pay.dismiss);
    await pause();
    expect([spoken(), noteText()]).toEqual(['', null]);
    await open(u, 'pay');
    expect(noteText()).toBeNull();
    await u.click(inDialog('Record payment'));
    await waitFor(noDialog);
    expect(bodies(calls, 'pay')).toEqual([{ expected_version: 5 }, { expected_version: 7 }]);
  });
});

describe('An API that serves no version', () => {
  // Plant: require it in `isInvoice` → red.
  it('its invoices are still invoices, and there is nothing to send', () => {
    expect(isInvoice(inv())).toBe(true);
    expect(expectedInvoiceVersion(inv())).toBeUndefined();
    expect(expectedInvoiceVersion(unpaidAt(5))).toBe(5);
  });

  // Plants: send `null` → red; drop the reading before a repeated reversal → red.
  it.each(OPS)('%s: nothing is sent for it, and a repeated reversal still reads the invoice first', async (op) => {
    const a = ACTIONS[op];
    const now = op === 'pay' ? inv() : inv({ status: 'paid', paid_at: '2026-03-20T09:00:00Z', paid_by: FRAN, amount_due: '0.0000' });
    const calls = serve({ [op]: [lost, lost], invoice: [json(200, now), json(200, now)] });
    show(now);
    const u = userEvent.setup();
    await open(u, op);
    await pressLost(u, op);
    await u.click(inDialog(a.button));
    await waitFor(() => expect(bodies(calls, op)).toHaveLength(2));
    const body = op === 'pay' ? {} : { reason: 'x' };
    expect(bodies(calls, op)).toEqual([body, body]);
    expect(calls.filter((c) => keyOf(c) !== 'lines').map(keyOf)).toEqual(op === 'pay' ? ['invoice', 'pay', 'pay'] : ['reverse', 'invoice', 'reverse']);
  });
});
