import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }), usePathname: () => '/invoices/x' }));
import type { PageHistory } from '@/app/(app)/HistorySection';
import { InvoicePage } from '@/app/(app)/invoices/[id]/InvoicePage';
import { INVOICE_CHANGED, NOT_RECORDED } from '@/copy/headings';
import { RECORD_PAYMENT, REVERSE_PAYMENT, VOID_INVOICE } from '@/copy/sales';
import type { Invoice } from '@/lib/api/sales';
import { hadReversedPayment, paidAndReversedBetween } from '@/lib/sales/invoices';
import { held, json, later, page, problem, refused, renderWired, stubFetch, type Recorded, type Reply } from './harness';

// FE-R46: an invoice read unpaid twice, at different versions, was paid and that payment reversed in between. The page and each
// Record payment window opened after that say so before the person records it again. The real page, windows, actions and
// transport over a stubbed fetch. Each test names its plant.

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
const unpaid = (version?: number) => inv(version === undefined ? {} : { version });
const paid = (version: number) => inv({ status: 'paid', paid_at: '2026-03-20T09:00:00Z', paid_by: { id: 'd5b2c3d4-0000-4000-8000-000000000006', display_name: 'Cole Colleague' }, amount_due: '0.0000', version });
const voided = (version: number) => inv({ status: 'void', amount_due: '0.0000', version });
const credited = (version: number) => inv({ amount_credited: '100.0000', amount_due: '0.0000', credited_in_full: true, version });

// UX's words, byte for byte.
const SINCE = 'A payment on INV-000001 was recorded and then reversed since this page was loaded. Check why before you record another one.';
const OWN = 'The payment you recorded for INV-000001 has since been reversed. Check why before you record another one.';
const SERVED = "This invoice has changed since you last checked it, so this request didn't record a payment. Check the invoice before you record one.";
const REREAD_FAILED = "We couldn't load this invoice again, so what's shown may be out of date.";
const UNKNOWN = RECORD_PAYMENT.interrupted('INV-000001');
const ALREADY_MARKED = RECORD_PAYMENT.nothingToRecord('INV-000001');

type Key = 'pay' | 'reverse' | 'void' | 'invoice' | 'lines' | 'other';
const keyOf = (r: Recorded): Key => {
  const path = new URL(r.url, 'http://localhost').pathname;
  const base = `/bff/api/invoices/${ID}`;
  const known: Record<string, Key> = { [`${base}/payment`]: 'pay', [`${base}/payment-reversal`]: 'reverse', [`${base}/void`]: 'void', [base]: 'invoice', [`${base}/lines`]: 'lines' };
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
const lost: Reply = () => {
  throw new TypeError('Failed to fetch');
};
const changed = () => refused('invoice.changed_since_read', SERVED);
const statusRefusal = () => refused('invoice.status_transition_is_legal', 'SERVED');
const signedOut = () => new Response(JSON.stringify({ type: 'urn:erp:bff:session-ended', title: 'x', status: 401 }), { status: 401, headers: { 'content-type': 'application/problem+json' } });
const payBodies = (calls: Recorded[]) => calls.filter((c) => keyOf(c) === 'pay').map((c) => JSON.parse(String(c.body)) as unknown);

const show = (invoice: Invoice, may: { canPay?: boolean; history?: PageHistory | null; viewerId?: string } = {}) => renderWired(<InvoicePage invoice={invoice} lines={{ kind: 'ok', lines: [] }} canOpenItem canOpenCustomer canOpenShipment canPay canReverse canVoid {...may} />);
const h1 = () => screen.getByRole('heading', { level: 1, hidden: true });
const spoken = () => h1().closest('section')!.querySelector<HTMLElement>(':scope > [role="status"]')!.textContent;
const since = () => document.querySelector('[data-payment-reversed]')?.textContent ?? null;
const noteText = () => document.querySelector('[data-action-note]')?.textContent ?? null;
const dialog = () => screen.getByRole('dialog');
const noDialog = () => expect(screen.queryByRole('dialog')).toBeNull();
const paragraphs = () => within(dialog()).getAllByRole('paragraph').map((p) => p.textContent);
const header = (name: string) => screen.getByRole('button', { name });
const inDialog = (name: string) => within(dialog()).getByRole('button', { name });
const pause = (ms = 20) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
type U = ReturnType<typeof userEvent.setup>;
const openPay = async (u: U) => {
  await u.click(header('Record payment'));
  await screen.findByRole('dialog');
};
const pressPay = (u: U) => u.click(inDialog('Record payment'));
const pressLost = async (u: U) => {
  await pressPay(u);
  await waitFor(() => expect(paragraphs()).toContain(UNKNOWN));
};
const openOther = async (u: U, name: 'Reverse payment' | 'Void invoice') => {
  await u.click(header(name));
  await screen.findByRole('dialog');
  await u.type(within(dialog()).getByRole('textbox', { name: 'Reason' }), 'x');
};
const dismiss = async (u: U, name: string) => {
  await u.click(inDialog(name));
  await waitFor(noDialog);
  await pause();
};
/** A press whose answer is lost, then Go back, which reads the invoice again. */
const lostThenBack = async (u: U) => {
  await openPay(u);
  await pressLost(u);
  await dismiss(u, 'Go back');
};
/** After a failed reading: Record payment, then Retry, which stays unanswered behind the window that opens on `at`. */
const openWithRetryBehind = async (u: U, opening: ReturnType<typeof held>, at: number | Invoice) => {
  await screen.findByText(REREAD_FAILED);
  await u.click(header('Record payment'));
  await u.click(header('Retry'));
  opening.release(json(200, typeof at === 'number' ? unpaid(at) : at));
  await screen.findByRole('dialog');
};

describe('paidAndReversedBetween', () => {
  // Plants: drop either status check; `>` for `!==`; a missing version counts as 0.
  it.each<[string, Invoice, Invoice, boolean]>([
    ['unpaid, then unpaid at a higher version', unpaid(5), unpaid(7), true],
    ['and overdue by then', unpaid(5), inv({ status: 'overdue', version: 7 }), true],
    ['a different version is enough: it is only compared for equality', unpaid(7), unpaid(5), true],
    ['the same version', unpaid(5), unpaid(5), false],
    ['becoming overdue moves no version', unpaid(5), inv({ status: 'overdue', version: 5 }), false],
    ['paid, then unpaid', paid(6), unpaid(8), false],
    ['unpaid, then paid', unpaid(5), paid(6), false],
    ['unpaid, then void', unpaid(5), voided(6), false],
    ['no version before', unpaid(), unpaid(5), false],
    ['no version now', unpaid(5), unpaid(), false],
  ])('%s', (_, before, now, expected) => {
    expect(paidAndReversedBetween(before, now)).toBe(expected);
  });
});

describe('A payment press, then the invoice is found unpaid at another version', () => {
  // Plants: never raise it; don't say it on closing; don't pass it to the window; say it again when the window opens; don't forget it once paid.
  it('lost press, Go back: shown, spoken once, focus stays on Record payment; the next window says it; recording ends it', async () => {
    // The reading takes a moment, as a real one does: the closing window returns focus on a timer of its own.
    const calls = serve({ pay: [lost, json(200, paid(8))], invoice: [unpaid(5), later(30, () => json(200, unpaid(7))), unpaid(7), paid(8)] });
    show(unpaid(5));
    const u = userEvent.setup();
    await lostThenBack(u);
    await waitFor(() => expect(since()).toBe(SINCE));
    expect([spoken(), noteText()]).toEqual([SINCE, null]);
    expect(header('Record payment')).toHaveFocus();
    await openPay(u);
    expect(paragraphs()).toContain(SINCE);
    expect(dialog()).toHaveAccessibleDescription(expect.stringContaining(SINCE));
    expect(inDialog('Go back')).toHaveFocus();
    expect(spoken()).toBe('');
    await pressPay(u);
    await waitFor(noDialog);
    expect(payBodies(calls)).toEqual([{ expected_version: 5 }, { expected_version: 7 }]);
    expect(spoken()).toBe(`${RECORD_PAYMENT.after('INV-000001')} ${RECORD_PAYMENT.afterUnpaidList}`);
    expect(since()).toBeNull();
  });

  // Plant: raise it only for a lost press → red (first press).
  it.each([['a first press', false], ['after a lost press', true]] as const)('refused because the invoice changed, %s; Close', async (_, afterLost) => {
    serve({ pay: [...(afterLost ? [lost] : []), changed()], invoice: [unpaid(5), unpaid(7), unpaid(7)] });
    show(unpaid(5));
    const u = userEvent.setup();
    await openPay(u);
    if (afterLost) await pressLost(u);
    await pressPay(u);
    await waitFor(() => expect(within(dialog()).getByText(afterLost ? INVOICE_CHANGED : NOT_RECORDED)).toHaveFocus());
    expect(paragraphs()).toContain(SERVED);
    expect(paragraphs()).not.toContain(SINCE);
    await dismiss(u, 'Close');
    expect([since(), spoken()]).toEqual([SINCE, SINCE]);
    await openPay(u);
    expect(paragraphs()).toContain(SINCE);
  });

  // Plant: Retry doesn't say it → red.
  it('the reading on Go back fails; Retry finds it', async () => {
    serve({ pay: [lost], invoice: [unpaid(5), json(500, {}), unpaid(7)] });
    show(unpaid(5));
    const u = userEvent.setup();
    await lostThenBack(u);
    expect([since(), spoken()]).toEqual([null, '']);
    await u.click(await screen.findByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(spoken()).toBe(SINCE));
    expect(since()).toBe(SINCE);
  });

  it('the reading on Go back fails; Record payment finds it, and its window says it', async () => {
    serve({ pay: [lost], invoice: [unpaid(5), json(500, {}), unpaid(7)] });
    show(unpaid(5));
    const u = userEvent.setup();
    await lostThenBack(u);
    await openPay(u);
    expect(paragraphs()).toContain(SINCE);
    expect([since(), spoken()]).toEqual([SINCE, '']);
  });

  // Plant: raise it on any unpaid reading after a lost press → red.
  it('the same version: nothing is said, on the page or in the next window', async () => {
    serve({ pay: [lost], invoice: [unpaid(5), unpaid(5), unpaid(5)] });
    show(unpaid(5));
    const u = userEvent.setup();
    await lostThenBack(u);
    expect([since(), spoken()]).toEqual([null, '']);
    await openPay(u);
    expect(paragraphs()).not.toContain(SINCE);
  });
});

describe('No payment press: a page left open, or shown again by the browser’s Back', () => {
  // Plants: raise it only after a press → red; opening the window doesn't count as saying it → red (spoken on Go back); forget it
  // when a window closes → red.
  it('Record payment’s own reading finds it: only the window says it, every time it opens', async () => {
    serve({ invoice: [unpaid(8), unpaid(8)] });
    show(unpaid(5));
    const u = userEvent.setup();
    await openPay(u);
    expect(paragraphs()).toContain(SINCE);
    await dismiss(u, 'Go back');
    expect([since(), spoken()]).toEqual([SINCE, '']);
    await openPay(u);
    expect(paragraphs()).toContain(SINCE);
    await dismiss(u, 'Go back');
    expect([since(), spoken()]).toEqual([SINCE, '']);
  });

  // Plant: don't say it when no window opens → red.
  it('another window was opened and closed during that reading, so none opens: the page says it', async () => {
    const reading = held();
    serve({ invoice: [reading.reply] });
    show(unpaid(5));
    const u = userEvent.setup();
    await u.click(header('Record payment'));
    await openOther(u, 'Void invoice');
    await dismiss(u, 'Keep invoice');
    reading.release(json(200, unpaid(8)));
    await waitFor(() => expect(spoken()).toBe(SINCE));
    expect(since()).toBe(SINCE);
    noDialog();
  });
});

describe('What is not somebody undoing a payment unseen', () => {
  // Plant: drop "the reading before it was unpaid" → red.
  it('the person’s own reversal: only its own sentences, and the next payment window says nothing', async () => {
    serve({ reverse: [json(200, unpaid(8))], invoice: [unpaid(8), unpaid(8)] });
    show(paid(6));
    const u = userEvent.setup();
    await openOther(u, 'Reverse payment');
    await u.click(inDialog('Reverse payment'));
    await waitFor(noDialog);
    expect(spoken()).toBe(`${REVERSE_PAYMENT.after('INV-000001')} ${REVERSE_PAYMENT.afterVoid}`);
    expect(since()).toBeNull();
    await openPay(u);
    expect(paragraphs()).not.toContain(SINCE);
  });

  // Plant: don't forget the warning once the invoice is read paid → red.
  it('warned, then paid and reversed on this page by the same person: the old warning doesn’t come back', async () => {
    serve({ pay: [json(200, paid(8))], reverse: [json(200, unpaid(10))], invoice: [unpaid(7), paid(8), unpaid(10), unpaid(10)] });
    show(unpaid(5));
    const u = userEvent.setup();
    await openPay(u);
    expect(paragraphs()).toContain(SINCE);
    await pressPay(u);
    await waitFor(noDialog);
    await openOther(u, 'Reverse payment');
    await u.click(inDialog('Reverse payment'));
    await waitFor(noDialog);
    expect(since()).toBeNull();
    await openPay(u);
    expect(paragraphs()).not.toContain(SINCE);
  });

  // Plants: drop `ownReversal()` after a 200, after a repeat found done, or in `settleLost` → red, one each (s97-merge-red.md L-1,
  // history-slice3-red.md M-2).
  it.each([['answered', 'press'], ['its answer lost, pressed again', 'again'], ['its answer lost, Keep payment', 'keep']] as const)('a lost payment, found only behind Reverse payment’s window, then reversed there by the same person (%s): only its own sentences', async (_, how) => {
    const [opening, early, second] = [held(), held(), held()];
    // Read: Record payment (fails, so Retry shows), Record payment again (opens the window), Retry (paid, asked for before the
    // press), Go back (fails), Retry again (paid, behind the Reverse window), the reversal's own, the next window's.
    serve({ pay: [lost], reverse: how === 'press' ? [json(200, unpaid(7))] : [lost, statusRefusal()], invoice: [json(500, {}), opening.reply, early.reply, json(500, {}), second.reply, unpaid(7), unpaid(7)] });
    show(unpaid(5));
    const u = userEvent.setup();
    await u.click(header('Record payment'));
    await openWithRetryBehind(u, opening, 5);
    await pressLost(u);
    early.release(json(200, paid(6)));
    await pause();
    await dismiss(u, 'Go back');
    await u.click(await screen.findByRole('button', { name: 'Retry' }));
    await openOther(u, 'Reverse payment');
    second.release(json(200, paid(6)));
    await waitFor(() => expect(noteText()).toContain(RECORD_PAYMENT.after('INV-000001')));
    await u.click(inDialog('Reverse payment'));
    if (how !== 'press') {
      await waitFor(() => expect(paragraphs()).toContain(REVERSE_PAYMENT.interrupted('INV-000001')));
      await u.click(inDialog(how === 'again' ? 'Reverse payment' : REVERSE_PAYMENT.cancel));
    }
    await waitFor(noDialog);
    await pause();
    expect(spoken()).toBe(`${REVERSE_PAYMENT.after('INV-000001')} ${REVERSE_PAYMENT.afterVoid}`);
    expect(since()).toBeNull();
    await openPay(u);
    expect(paragraphs()).not.toContain(SINCE);
  });

  // Plant: take a missing version for 0 → red (the mixed ones).
  it.each<[string, Invoice, Invoice]>([
    ['at all', unpaid(), unpaid()],
    ['at first', unpaid(), unpaid(5)],
    ['any more', unpaid(5), unpaid()],
  ])('the API serves no version %s: nothing is said', async (_, first, then) => {
    serve({ pay: [lost], invoice: [first, then, then] });
    show(first);
    const u = userEvent.setup();
    await lostThenBack(u);
    expect([since(), spoken()]).toEqual([null, '']);
    await openPay(u);
    expect(paragraphs()).not.toContain(SINCE);
  });

  // Plant: commit a reading asked for before the one on the page → red.
  it('a reading asked for earlier answers last: it is dropped', async () => {
    const early = held();
    serve({ pay: [lost], invoice: [unpaid(5), json(500, {}), early.reply, unpaid(5)] });
    show(unpaid(5));
    const u = userEvent.setup();
    await lostThenBack(u);
    await u.click(await screen.findByRole('button', { name: 'Retry' }));
    await openPay(u);
    early.release(json(200, unpaid(8)));
    await pause();
    await dismiss(u, 'Go back');
    expect([since(), spoken()]).toEqual([null, '']);
  });
});

describe('The lost press after that', () => {
  // Plant: keep the lost press → red ("Payment recorded for INV-000001 …" for a colleague's payment).
  it('a colleague’s payment read later ends the warning and is not announced as this person’s', async () => {
    serve({ pay: [lost], invoice: [unpaid(5), unpaid(7), paid(8)] });
    show(unpaid(5));
    const u = userEvent.setup();
    await lostThenBack(u);
    expect(since()).toBe(SINCE);
    await u.click(header('Record payment'));
    await waitFor(() => expect(spoken()).toBe(ALREADY_MARKED));
    expect([since(), noteText()]).toEqual([null, ALREADY_MARKED]);
  });

  // RED M-1. Plant: drop the lost press only in the reading that raises the fact → red.
  it('found behind the window by a reading asked for before the press: closing still drops it', async () => {
    const opening = held();
    const retry = held();
    serve({ pay: [lost, lost], invoice: [unpaid(5), json(500, {}), opening.reply, retry.reply, unpaid(8), paid(9)] });
    show(unpaid(5));
    const u = userEvent.setup();
    await lostThenBack(u);
    await openWithRetryBehind(u, opening, 5);
    await pressLost(u);
    retry.release(json(200, unpaid(8)));
    await waitFor(() => expect(since()).toBe(SINCE));
    expect(spoken()).toBe('');
    await dismiss(u, 'Go back');
    expect(spoken()).toBe(SINCE);
    await u.click(header('Record payment'));
    await waitFor(() => expect(spoken()).toBe(ALREADY_MARKED));
  });

  // Plant: keep the lost press → red for both.
  it.each<[string, () => Reply, Invoice[], string]>([
    ['refused because a colleague has paid it: not a success', statusRefusal, [paid(8)], RECORD_PAYMENT.alreadyPaid('INV-000001')],
    ['refused for a missing permission: "Not recorded", not "we can’t tell"', () => problem(403, 'permission-denied'), [], 'permission'],
  ])('a press in the next window is %s', async (_, answer, readings, words) => {
    serve({ pay: [lost, answer()], invoice: [unpaid(5), unpaid(7), unpaid(7), ...readings] });
    show(unpaid(5));
    const u = userEvent.setup();
    await lostThenBack(u);
    await openPay(u);
    await pressPay(u);
    await waitFor(() => expect(within(dialog()).getByText(NOT_RECORDED)).toHaveFocus());
    expect(dialog().textContent).toContain(words);
    expect(dialog().textContent).not.toContain(RECORD_PAYMENT.cantTell('INV-000001'));
  });
});

describe('Found behind an open window', () => {
  // Plants: speak with a window open; the open window takes the new sentence; drop the lost press while the window is open
  // ("Not recorded" over a payment that may have been recorded) → red.
  it('Record payment: the window stays as it was opened, its refusal still says "Invoice changed", and closing says it', async () => {
    const opening = held();
    const retry = held();
    serve({ pay: [lost, changed()], invoice: [unpaid(5), json(500, {}), opening.reply, retry.reply, unpaid(8)] });
    show(unpaid(5));
    const u = userEvent.setup();
    await lostThenBack(u);
    await openWithRetryBehind(u, opening, 5);
    retry.release(json(200, unpaid(8)));
    await waitFor(() => expect(since()).toBe(SINCE));
    await pause();
    expect(spoken()).toBe('');
    expect(paragraphs()).not.toContain(SINCE);
    await pressPay(u);
    await waitFor(() => expect(within(dialog()).getByText(INVOICE_CHANGED)).toHaveFocus());
    await dismiss(u, 'Close');
    expect(spoken()).toBe(SINCE);
  });

  // Plant: say it although the reading ended the session → red.
  it('the session has ended by the time the window closes: nothing is spoken', async () => {
    const opening = held();
    const retry = held();
    serve({ pay: [lost, changed()], invoice: [unpaid(5), json(500, {}), opening.reply, retry.reply, signedOut()] });
    show(unpaid(5));
    const u = userEvent.setup();
    await lostThenBack(u);
    await openWithRetryBehind(u, opening, 5);
    retry.release(json(200, unpaid(8)));
    await waitFor(() => expect(since()).toBe(SINCE));
    await pressPay(u);
    await waitFor(() => expect(paragraphs()).toContain(SERVED));
    await dismiss(u, 'Close');
    expect(spoken()).toBe('');
  });

  // Plants: speak with a window open → red; say it only once per page → red (the second time).
  it('Void invoice’s reading finds it, twice: spoken each time its window closes', async () => {
    serve({ void: [statusRefusal(), statusRefusal()], invoice: [unpaid(7), unpaid(7), unpaid(9), unpaid(9)] });
    show(unpaid(5));
    const u = userEvent.setup();
    for (let i = 0; i < 2; i += 1) {
      await openOther(u, 'Void invoice');
      await u.click(inDialog('Void invoice'));
      await waitFor(() => expect(within(dialog()).getByText('Not voided')).toHaveFocus());
      expect([since(), spoken()]).toEqual([SINCE, '']);
      await dismiss(u, 'Keep invoice');
      expect(spoken()).toBe(SINCE);
    }
  });
});

describe('After a payment, a void or a credit', () => {
  // Plants: leave it out of the announcement → red; keep "it's now paid" and the Unpaid list, both false here → red; say the page's
  // sentence as well, which sounds like a second payment → red.
  it('the person’s own payment is already reversed when it is read back', async () => {
    serve({ pay: [json(200, paid(6))], invoice: [unpaid(5), unpaid(8)] });
    show(unpaid(5));
    const u = userEvent.setup();
    await openPay(u);
    await pressPay(u);
    await waitFor(noDialog);
    expect(spoken()).toBe(OWN);
    expect(since()).toBe(SINCE);
    expect(h1()).toHaveFocus();
  });

  // Plant: leave the credit out → red.
  it('the same, with a credit issued meanwhile: the credit is said too', async () => {
    serve({ pay: [json(200, { ...paid(6), amount_credited: '20.0000' })], invoice: [unpaid(5), { ...unpaid(8), amount_credited: '20.0000', amount_due: '80.0000' }] });
    show(unpaid(5));
    const u = userEvent.setup();
    await openPay(u);
    await pressPay(u);
    await waitFor(noDialog);
    const credit = RECORD_PAYMENT.creditedSince('INV-000001');
    expect([spoken(), noteText(), since()]).toEqual([`${OWN} ${credit}`, credit, SINCE]);
  });

  // Plants: ask whether a reversal is still untold, not the invoice → red, all; take only an unpaid invoice for reversed → red, the
  // void; say "record another one" always → red, the last two; don't warn on the page too → red, the first.
  it.each<[string, Invoice, Invoice, boolean]>([
    ['the API serves no version', unpaid(), unpaid(), true],
    ['it is credited in full by then', unpaid(5), credited(8), false],
    ['it is void by then', unpaid(5), voided(9), false],
  ])('the person’s own payment is read back reversed, and %s: "it’s now paid" is not said', async (_, before, after, again) => {
    serve({ pay: [json(200, { ...paid(6), amount_credited: after.amount_credited })], invoice: [before, after, after] });
    show(before);
    const u = userEvent.setup();
    await openPay(u);
    await pressPay(u);
    await waitFor(noDialog);
    // A credit issued meanwhile is still said (FE-R32).
    const credit = after.credited_in_full ? ` ${RECORD_PAYMENT.creditedSince('INV-000001')}` : '';
    expect(spoken()).toBe(`${again ? OWN : 'The payment you recorded for INV-000001 has since been reversed.'}${credit}`);
    expect(since()).toBe(again ? SINCE : null);
    if (!again) return;
    await openPay(u);
    expect(paragraphs()).toContain(SINCE);
  });

  // Plant (`invoicePay`): commit nothing when the read after a payment fails → red.
  it('the read after the person’s own payment fails: it is still paid, and nothing says it was reversed', async () => {
    serve({ pay: [json(200, paid(6))], invoice: [unpaid(5), json(500, {})] });
    show(unpaid(5));
    const u = userEvent.setup();
    await openPay(u);
    await pressPay(u);
    await waitFor(noDialog);
    expect(spoken()).toBe(`${RECORD_PAYMENT.after('INV-000001')} ${RECORD_PAYMENT.afterUnpaidList}`);
  });

  // Plant: show it whatever the invoice's status → red.
  it('voided: the warning goes', async () => {
    serve({ pay: [lost], void: [json(200, voided(8))], invoice: [unpaid(5), unpaid(7), voided(8)] });
    show(unpaid(5));
    const u = userEvent.setup();
    await lostThenBack(u);
    await openOther(u, 'Void invoice');
    await u.click(inDialog('Void invoice'));
    await waitFor(noDialog);
    expect(spoken()).toBe(VOID_INVOICE.after('INV-000001', 'FUL-000003'));
    expect(since()).toBeNull();
  });

  // Plants: show it although no payment can be recorded → red; speak it then → red.
  it('credited in full: no payment can be recorded, so nothing is said', async () => {
    serve({ pay: [lost], invoice: [unpaid(5), credited(7)] });
    show(unpaid(5));
    const u = userEvent.setup();
    await lostThenBack(u);
    expect([since(), spoken()]).toEqual([null, '']);
  });

  // Plants: as above, for someone who can't record payments.
  it('someone who may only void invoices is told nothing', async () => {
    serve({ void: [statusRefusal()], invoice: [unpaid(7), unpaid(7)] });
    show(unpaid(5), { canPay: false });
    const u = userEvent.setup();
    await openOther(u, 'Void invoice');
    await u.click(inDialog('Void invoice'));
    await waitFor(() => expect(within(dialog()).getByText('Not voided')).toHaveFocus());
    await dismiss(u, 'Keep invoice');
    expect([since(), spoken()]).toEqual([null, '']);
  });

  /** A lost press, a failed reading, then Void invoice opened and refused (403) while Retry is unanswered. */
  const noteBehindVoid = async (u: U, retry: ReturnType<typeof held>, says = RECORD_PAYMENT.after('INV-000001')) => {
    await lostThenBack(u);
    await u.click(await screen.findByRole('button', { name: 'Retry' }));
    await openOther(u, 'Void invoice');
    await u.click(inDialog('Void invoice'));
    await waitFor(() => expect(within(dialog()).getByText('Not voided')).toHaveFocus());
    retry.release(json(200, paid(6)));
    await waitFor(() => expect(noteText()).toContain(says));
    expect(spoken()).toBe('');
  };
  /** Who is looking: unknown, or known and not the one who recorded the payment (`paid()` is Cole's). The warning is the same. */
  const VIEWERS: [string, string | undefined, string][] = [
    ['the viewer isn’t known', undefined, RECORD_PAYMENT.after('INV-000001')],
    ['it was a colleague’s', 'd5b2c3d4-0000-4000-8000-000000000005', 'is paid, but not by your press: Cole Colleague recorded'],
  ];

  // Plants: leave the note → red ("it's now paid" beside an unpaid invoice); say nothing in its place → red.
  it.each(VIEWERS)('%s: the lost payment, noted only behind a window, is read unpaid again: the note goes and the warning takes its place', async (_, viewerId, says) => {
    const retry = held();
    serve({ pay: [lost], void: [problem(403, 'permission-denied')], invoice: [unpaid(5), json(500, {}), retry.reply, unpaid(8), unpaid(8)] });
    show(unpaid(5), { viewerId });
    const u = userEvent.setup();
    await noteBehindVoid(u, retry, says);
    await dismiss(u, 'Keep invoice');
    expect([noteText(), since(), spoken()]).toEqual([null, SINCE, SINCE]);
    await openPay(u);
    expect(paragraphs()).toContain(SINCE);
  });

  // Plants: say it only if the payment was noted; forget a colleague's payment without a word (`press.paidAgain` in `commit`) → red.
  it.each(VIEWERS)('%s: the lost payment, read only by Void invoice’s refusal, is read unpaid on closing: the page says it', async (_, viewerId) => {
    serve({ pay: [lost], void: [statusRefusal()], invoice: [unpaid(5), unpaid(5), paid(6), unpaid(8)] });
    show(unpaid(5), { viewerId });
    const u = userEvent.setup();
    await lostThenBack(u);
    await openOther(u, 'Void invoice');
    await u.click(inDialog('Void invoice'));
    await waitFor(() => expect(paragraphs()).toContain(VOID_INVOICE.paidMeanwhile('INV-000001')));
    await dismiss(u, 'Close');
    expect([noteText(), since(), spoken()]).toEqual([null, SINCE, SINCE]);
  });

  // Plant: clear the note only while the lost press is still kept → red.
  it('"Payment recorded", noted and then spoken, goes once Retry reads the invoice unpaid', async () => {
    const retry = held();
    serve({ pay: [lost], void: [problem(403, 'permission-denied')], invoice: [unpaid(5), json(500, {}), retry.reply, json(500, {}), unpaid(8)] });
    show(unpaid(5));
    const u = userEvent.setup();
    await noteBehindVoid(u, retry);
    await dismiss(u, 'Keep invoice');
    expect(spoken()).toContain(RECORD_PAYMENT.after('INV-000001'));
    expect(noteText()).toContain(RECORD_PAYMENT.after('INV-000001'));
    await u.click(await screen.findByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(header('Record payment')).toBeInTheDocument());
    expect(noteText()).toBeNull();
  });

  // Plant: clear the note on every unpaid reading → red.
  it('a note that isn’t about a payment stays when the invoice is read unpaid again', async () => {
    const opening = held();
    const retry = held();
    serve({ pay: [lost], invoice: [unpaid(5), json(500, {}), opening.reply, retry.reply] });
    show(unpaid(5));
    const u = userEvent.setup();
    await lostThenBack(u);
    await screen.findByText(REREAD_FAILED);
    await u.click(header('Record payment'));
    await u.click(header('Retry'));
    opening.release(json(200, credited(5)));
    await waitFor(() => expect(noteText()).toBe(RECORD_PAYMENT.creditedInFull('INV-000001')));
    retry.release(json(200, credited(5)));
    await pause();
    expect(noteText()).toBe(RECORD_PAYMENT.creditedInFull('INV-000001'));
  });
});

describe('With a History on the page, the warning also says where to see who to ask', () => {
  const WHO = 'To see who to ask, go to History at the end of this page.';
  const WHO_FROM_WINDOW = 'To see who to ask, close this window, then go to History at the end of the page.';
  const history = (kind: 'ok' | 'server-error' | 'forbidden'): PageHistory => ({
    subject: { type: 'invoice', id: ID },
    load: kind === 'ok' ? { kind, items: [], nextCursor: null, previousCursor: null } : { kind },
    readId: 'read-1',
    viewerId: 'me',
  });
  /** How many paragraphs say exactly this, on the page and in a window. */
  const times = (text: string) => [...document.querySelectorAll('p')].filter((p) => p.textContent === text).length;

  // Plants: speak only the first sentence → red; use the page's sentence in the window → red.
  it.each(['ok', 'server-error'] as const)('a lost press, Go back (History %s): on the page, spoken and in the next window, once each', async (kind) => {
    serve({ pay: [lost], invoice: [unpaid(5), unpaid(7), unpaid(7)] });
    show(unpaid(5), { history: history(kind) });
    const u = userEvent.setup();
    await lostThenBack(u);
    expect([since(), spoken()]).toEqual([SINCE, `${SINCE} ${WHO}`]);
    expect(times(WHO)).toBe(1);
    await openPay(u);
    expect(paragraphs().filter((p) => p === WHO_FROM_WINDOW)).toHaveLength(1);
    expect(paragraphs()).not.toContain(WHO);
    expect(paragraphs().indexOf(WHO_FROM_WINDOW)).toBe(paragraphs().indexOf(SINCE) + 1);
  });

  // Plant: use the page's sentence in the window → red. The window's own names neither Go back nor Close, so it fits both.
  it('refused for good in that window, so its button is Close: the sentence still fits', async () => {
    serve({ pay: [changed()], invoice: [unpaid(7), unpaid(9)] });
    show(unpaid(5), { history: history('ok') });
    const u = userEvent.setup();
    await openPay(u);
    await pressPay(u);
    await waitFor(() => expect(inDialog('Close')).toBeInTheDocument());
    expect(within(dialog()).queryByRole('button', { name: 'Go back' })).toBeNull();
    expect(paragraphs()).toContain(WHO_FROM_WINDOW);
  });

  // Plant: leave it out after the person's own payment → red.
  it('the person’s own payment, already reversed: said once', async () => {
    serve({ pay: [json(200, paid(6))], invoice: [unpaid(5), unpaid(8)] });
    show(unpaid(5), { history: history('ok') });
    const u = userEvent.setup();
    await openPay(u);
    await pressPay(u);
    await waitFor(noDialog);
    expect(spoken()).toBe(`${OWN} ${WHO}`);
    expect([since(), times(WHO)]).toEqual([SINCE, 1]);
  });

  // Plant: say it whether or not another payment can be recorded → red.
  it('and voided since: nothing is left to ask before, so it isn’t said', async () => {
    serve({ pay: [json(200, paid(6))], invoice: [unpaid(5), voided(9)] });
    show(unpaid(5), { history: history('ok') });
    const u = userEvent.setup();
    await openPay(u);
    await pressPay(u);
    await waitFor(noDialog);
    expect(spoken()).toBe(RECORD_PAYMENT.ownReversedOnly('INV-000001'));
    expect(times(WHO)).toBe(0);
  });

  // Plants: say it with no History → red (none); say it when the History was refused → red (refused).
  it.each([['none', null], ['refused', history('forbidden')]] as const)('a History the person can’t see (%s): today’s sentences, and no pointer', async (_, value) => {
    serve({ pay: [lost], invoice: [unpaid(5), unpaid(7), unpaid(7)] });
    show(unpaid(5), { history: value });
    const u = userEvent.setup();
    await lostThenBack(u);
    expect([since(), spoken()]).toEqual([SINCE, SINCE]);
    await openPay(u);
    expect(paragraphs()).toContain(SINCE);
    expect([times(WHO), times(WHO_FROM_WINDOW)]).toEqual([0, 0]);
  });
});

describe('The API says that a payment was once reversed, and the page didn’t see it happen', () => {
  const BEFORE = 'A payment on INV-000001 was recorded and then reversed. Check why before you record another one.';
  const WHO = 'To see who to ask, go to History at the end of this page.';
  const WHO_FROM_WINDOW = 'To see who to ask, close this window, then go to History at the end of the page.';
  const ever = (invoice: Invoice): Invoice => ({ ...invoice, payment_ever_reversed: true });
  const before = () => document.querySelector('[data-payment-reversed-before]')?.textContent ?? null;
  /** Which of the two sentences the page shows, then which the open window does: never both. */
  const onPage = () => [since(), before()].filter((s) => s !== null);
  const inWindow = () => paragraphs().filter((p) => p === SINCE || p === BEFORE);
  const history: PageHistory = { subject: { type: 'invoice', id: ID }, load: { kind: 'ok', items: [], nextCursor: null, previousCursor: null }, readId: 'read-1', viewerId: 'me' };

  // Plant: any truthy value counts → red.
  it.each<[string, unknown, boolean]>([['true', true, true], ['false', false, false], ['absent', undefined, false], ['null', null, false], ['a string', 'false', false]])('hadReversedPayment: %s', (_, value, expected) => {
    expect(hadReversedPayment({ ...unpaid(7), payment_ever_reversed: value } as Invoice)).toBe(expected);
  });

  // Plants: speak it on loading; don't pass it to the window; render it outside the description; use the page's pointer in the window; speak it.
  it('loaded after it happened: on the page and in the window, with who to ask, and nothing is spoken', async () => {
    serve({ invoice: [ever(unpaid(7))] });
    show(ever(unpaid(7)), { history });
    const u = userEvent.setup();
    await pause();
    // Before the window: opening it empties the region.
    expect([onPage(), spoken()]).toEqual([[BEFORE], '']);
    expect(screen.getAllByText(WHO)).toHaveLength(1);
    await openPay(u);
    expect(inWindow()).toEqual([BEFORE]);
    expect(paragraphs().indexOf(WHO_FROM_WINDOW)).toBe(paragraphs().indexOf(BEFORE) + 1);
    expect(dialog()).toHaveAccessibleDescription(expect.stringContaining(`${BEFORE} ${WHO_FROM_WINDOW}`));
    expect(spoken()).toBe('');
  });

  it.each([['none', null], ['refused', { ...history, load: { kind: 'forbidden' } } as PageHistory]] as const)('a History the person can’t see (%s): the warning without the pointer', async (_, value) => {
    serve({ invoice: [ever(unpaid(7))] });
    show(ever(unpaid(7)), { history: value });
    await openPay(userEvent.setup());
    expect([onPage(), inWindow()]).toEqual([[BEFORE], [BEFORE]]);
    expect([screen.queryByText(WHO), screen.queryByText(WHO_FROM_WINDOW)]).toEqual([null, null]);
  });

  it.each([['false', false], ['absent', undefined]] as const)('%s: nothing, on the page or in the window', async (_, value) => {
    const invoice = { ...unpaid(7), ...(value === undefined ? {} : { payment_ever_reversed: value }) };
    serve({ invoice: [invoice] });
    show(invoice, { history });
    await openPay(userEvent.setup());
    expect([onPage(), inWindow(), screen.queryByText(WHO)]).toEqual([[], [], null]);
  });

  // Plant: show it without asking whether a payment can be recorded → red.
  it.each<[string, Invoice, { canPay?: boolean }]>([
    ['paid again', paid(8), {}],
    ['void', voided(8), {}],
    ['credited in full', credited(8), {}],
    ['for someone who can’t record payments', unpaid(8), { canPay: false }],
  ])('%s: nothing', (_, invoice, may) => {
    show(ever(invoice), { ...may, history });
    expect([onPage(), screen.queryByText(WHO)]).toEqual([[], null]);
  });

  // Plant: show both → red.
  it('seen to happen on this page: only the "since this page was loaded" words, on the page and in the window', async () => {
    serve({ pay: [lost], invoice: [unpaid(5), ever(unpaid(7)), ever(unpaid(7))] });
    show(unpaid(5), { history });
    const u = userEvent.setup();
    await lostThenBack(u);
    expect([onPage(), spoken()]).toEqual([[SINCE], `${SINCE} ${WHO}`]);
    expect(screen.getAllByText(WHO)).toHaveLength(1);
    await openPay(u);
    expect(inWindow()).toEqual([SINCE]);
  });

  it('warned on loading, then it happens again: the "since" words take over', async () => {
    serve({ pay: [lost], invoice: [ever(unpaid(5)), ever(unpaid(7)), ever(unpaid(7))] });
    show(ever(unpaid(5)));
    const u = userEvent.setup();
    expect(onPage()).toEqual([BEFORE]);
    await lostThenBack(u);
    expect(onPage()).toEqual([SINCE]);
    await openPay(u);
    expect(inWindow()).toEqual([SINCE]);
  });

  // FE-R46 item 2. Nothing is spoken: the page can't tell this from a person's own reversal in another tab.
  it('shown as paid, then found unpaid: the page and the window say it, silently', async () => {
    serve({ void: [], reverse: [statusRefusal()], invoice: [ever(unpaid(8)), ever(unpaid(8)), ever(unpaid(8))] });
    show(paid(6));
    const u = userEvent.setup();
    expect(onPage()).toEqual([]);
    await openOther(u, 'Reverse payment');
    await u.click(inDialog('Reverse payment'));
    await waitFor(() => expect(inDialog('Close')).toBeInTheDocument());
    await dismiss(u, 'Close');
    expect([onPage(), spoken()]).toEqual([[BEFORE], '']);
    await openPay(u);
    expect(inWindow()).toEqual([BEFORE]);
  });

  // FE-R46 item 5: read as paid only behind the window that lost the press, by a reading asked for before it.
  it('a lost payment, read as paid only behind its own window, then found reversed: the page and the next window say it, silently', async () => {
    const opening = held();
    const retry = held();
    serve({ pay: [lost, lost], invoice: [unpaid(5), json(500, {}), opening.reply, retry.reply, ever(unpaid(7)), ever(unpaid(7))] });
    show(unpaid(5));
    const u = userEvent.setup();
    await lostThenBack(u);
    await openWithRetryBehind(u, opening, 5);
    await pressLost(u);
    retry.release(json(200, paid(6)));
    await waitFor(() => expect(document.body.textContent).toContain('Cole Colleague'));
    await dismiss(u, 'Go back');
    expect([onPage(), spoken()]).toEqual([[BEFORE], '']);
    await openPay(u);
    expect(inWindow()).toEqual([BEFORE]);
  });

  // Plant: the window follows the page instead of what it opened with → red.
  it('it happens again behind an open window: the window keeps the words it opened with, the page takes the "since" ones', async () => {
    const opening = held();
    const retry = held();
    serve({ pay: [lost], invoice: [ever(unpaid(5)), json(500, {}), opening.reply, retry.reply] });
    show(ever(unpaid(5)));
    const u = userEvent.setup();
    await lostThenBack(u);
    await openWithRetryBehind(u, opening, ever(unpaid(5)));
    expect(inWindow()).toEqual([BEFORE]);
    retry.release(json(200, ever(unpaid(8))));
    await waitFor(() => expect(since()).toBe(SINCE));
    expect(before()).toBeNull();
    expect(inWindow()).toEqual([BEFORE]);
  });

  // On purpose: it is what anyone opening the page sees. Only its own sentences are spoken (FE-R46 item 6).
  it('the person’s own reversal: shown, and only its own sentences are spoken', async () => {
    serve({ reverse: [json(200, ever(unpaid(8)))], invoice: [ever(unpaid(8)), ever(unpaid(8))] });
    show(paid(6));
    const u = userEvent.setup();
    await openOther(u, 'Reverse payment');
    await u.click(inDialog('Reverse payment'));
    await waitFor(noDialog);
    expect(spoken()).toBe(`${REVERSE_PAYMENT.after('INV-000001')} ${REVERSE_PAYMENT.afterVoid}`);
    expect(onPage()).toEqual([BEFORE]);
    await openPay(u);
    expect(inWindow()).toEqual([BEFORE]);
  });

  it('paid from that window: the warning goes', async () => {
    serve({ pay: [json(200, ever(paid(8)))], invoice: [ever(unpaid(7)), ever(paid(8))] });
    show(ever(unpaid(7)));
    const u = userEvent.setup();
    await openPay(u);
    await pressPay(u);
    await waitFor(noDialog);
    expect(onPage()).toEqual([]);
  });
});

describe('The words', () => {
  it('as UX wrote them; the page’s own names nobody', () => {
    expect(RECORD_PAYMENT.reversedSince('INV-000001')).toBe(SINCE);
    // Said only after this person's own payment, so it can say "you".
    expect(RECORD_PAYMENT.ownReversed('INV-000001')).toBe(OWN);
    expect(SINCE).not.toMatch(/you recorded|someone else|colleague/);
  });
});
