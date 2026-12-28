import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }), usePathname: () => '/invoices/x' }));
import { InvoicePage } from '@/app/(app)/invoices/[id]/InvoicePage';
import { INVOICE_CHANGED, NOT_RECORDED, NOT_REVERSED, NOT_VOIDED, WENT_WRONG } from '@/copy/headings';
import { formatDate, formatDateTime } from '@/lib/format/dates';
import type { Invoice } from '@/lib/api/sales';
import { paidBySomeoneElse } from '@/lib/sales/invoices';
import { held, json, page, problem, refused, renderWired, stubFetch, type Recorded, type Reply } from './harness';

// FE-R42 (fe-r32-amount-due-commit-red.md L-2 to L-5): a payment, a reversal or a void whose answer never arrived is said to be
// done once any reading of this page finds it done, and never said to be "not done" while the page can't tell. The real page,
// windows, actions and transport over a stubbed fetch that answers each path from its own queue. Each test names its plant.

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
const UNPAID = inv();
const paid = (credited = '0.0000') => inv({ status: 'paid', paid_at: '2026-03-20T09:00:00Z', paid_by: { id: 'd5b2c3d4-0000-4000-8000-000000000005', display_name: 'Fran Finance' }, amount_credited: credited, amount_due: '0.0000' });
/** The same invoice after its first payment was reversed and a colleague recorded another. */
const PAID_AGAIN = inv({ ...paid(), paid_at: '2026-03-21T10:30:00Z', paid_by: { id: 'd5b2c3d4-0000-4000-8000-000000000006', display_name: 'Cole Colleague' } });
const VOIDED = inv({ status: 'void', amount_due: '0.0000' });

// UX's words, byte for byte.
const CHANGED = "INV-000001 changed since this page was loaded, so this wasn't done. Reload the page to see where it stands.";
const REREAD_FAILED = "We couldn't load this invoice again, so what's shown may be out of date.";
const RECORDED = "Payment recorded for INV-000001: it's now paid.";
const OFF_LIST = "It's no longer in the Unpaid list.";
const CREDIT = 'A credit was issued on INV-000001 after you were shown the amount due, so less was due than that. If the customer paid the amount you were shown, they paid too much. See Credited above.';
const PAID_MEANWHILE = "INV-000001 was marked paid meanwhile, so it can't be voided.";

const MARKED = `Marked paid on ${formatDate('2026-03-20T09:00:00Z', 'Pacific/Kiritimati')} by Fran Finance.`;
const REVERSED_THEN_PAID = `The payment on INV-000001 that you meant to reverse has already been reversed. Another payment was recorded on ${formatDateTime('2026-03-21T10:30:00Z', 'Pacific/Kiritimati')} by Cole Colleague.`;
const NOT_SENT = "This press didn't reverse that one. If it should be reversed too, close this window and press Reverse payment again.";

type Op = 'pay' | 'reverse' | 'void';
/** Each action: its button, its dismiss, the invoice it starts from and ends in, what a success says, and what a lost answer says. */
const ACTIONS: Record<Op, { button: string; dismiss: string; from: Invoice; to: Invoice; after: string; unknown: string; forbidden: string }> = {
  pay: {
    button: 'Record payment',
    dismiss: 'Go back',
    from: UNPAID,
    to: paid(),
    after: `${RECORDED} ${OFF_LIST} ${MARKED}`,
    unknown: "We can't tell whether the payment for INV-000001 was recorded. Press Record payment to try again: it won't be recorded twice.",
    forbidden: "We can't tell whether the payment for INV-000001 was recorded. Trying again needs the Record and reverse payments permission, which you no longer have. Your workspace administrator can grant it.",
  },
  reverse: {
    button: 'Reverse payment',
    dismiss: 'Keep payment',
    from: paid(),
    to: UNPAID,
    after: "The payment on INV-000001 was reversed: it's unpaid again. Only an owner can now void it.",
    unknown: "We can't tell whether the payment on INV-000001 was reversed. Press Reverse payment to try again: it won't be reversed twice.",
    forbidden: "We can't tell whether the payment on INV-000001 was reversed. Trying again needs the Record and reverse payments permission, which you no longer have. Your workspace administrator can grant it.",
  },
  void: {
    button: 'Void invoice',
    dismiss: 'Keep invoice',
    from: UNPAID,
    to: VOIDED,
    after: 'INV-000001 was voided. Nothing is owed on it, and FUL-000003 can be invoiced again.',
    unknown: "We can't tell whether INV-000001 was voided. Press Void invoice to try again: it won't be voided twice.",
    forbidden: "We can't tell whether INV-000001 was voided. Trying again needs the Void invoices permission, which you no longer have. Your workspace administrator can grant it.",
  },
};
const OPS: Op[] = ['pay', 'reverse', 'void'];

type Key = Op | 'invoice' | 'lines' | 'other';
const keyOf = (r: Recorded): Key => {
  const path = new URL(r.url, 'http://localhost').pathname;
  const base = `/bff/api/invoices/${ID}`;
  const known: Record<string, Key> = { [`${base}/payment`]: 'pay', [`${base}/payment-reversal`]: 'reverse', [`${base}/void`]: 'void', [base]: 'invoice', [`${base}/lines`]: 'lines' };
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
/** A second Reverse payment press after a lost answer reads the invoice before it sends anything. */
const beforeRepeat = (op: Op): Reply[] => (op === 'reverse' ? [json(200, paid())] : []);
/** The invoice readings after the page opened: Record payment reads once more, before its window opens. */
const readings = (op: Op, ...then: Reply[]): Reply[] => (op === 'pay' ? [json(200, ACTIONS.pay.from), ...then] : then);
const lost: Reply = () => {
  throw new TypeError('Failed to fetch');
};
const statusRefusal = () => refused('invoice.status_transition_is_legal', 'SERVED');
const signedOut = () => new Response(JSON.stringify({ type: 'urn:erp:bff:session-ended', title: 'x', status: 401 }), { status: 401, headers: { 'content-type': 'application/problem+json' } });

const show = (invoice: Invoice, viewerId?: string) => renderWired(<InvoicePage invoice={invoice} lines={{ kind: 'ok', lines: [] }} canOpenItem canOpenCustomer canOpenShipment canPay canReverse canVoid viewerId={viewerId} />);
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
/** Opens the action's window, types a reason if it asks for one, and presses. */
const press = async (u: U, op: Op) => {
  const a = ACTIONS[op];
  await u.click(header(a.button));
  await screen.findByRole('dialog');
  const reason = within(dialog()).queryByRole('textbox', { name: 'Reason' });
  if (reason !== null) await u.type(reason, 'x');
  await u.click(inDialog(a.button));
};
const pressLost = async (u: U, op: Op) => {
  await press(u, op);
  await waitFor(() => expect(paragraphs()).toContain(ACTIONS[op].unknown));
};
const dismiss = async (u: U, name: string) => {
  await u.click(inDialog(name));
  await waitFor(noDialog);
};

describe('An action whose answer was lost, then found done', () => {
  // Plant: settle Record payment only → red for the other two (silence).
  it.each(OPS)('%s: closing the window finds it done: the success sentences, focus on the h1', async (op) => {
    const a = ACTIONS[op];
    serve({ [op]: [lost], invoice: readings(op, json(200, a.to)) });
    show(a.from);
    const u = userEvent.setup();
    await pressLost(u, op);
    await dismiss(u, a.dismiss);
    await waitFor(() => expect(spoken()).toBe(a.after));
    expect(noteText()).toBeNull();
    expect(h1()).toHaveFocus();
  });

  it.each(OPS)('%s: that reading fails, and Retry finds it done: the success sentences', async (op) => {
    const a = ACTIONS[op];
    serve({ [op]: [lost], invoice: readings(op, json(500, {}), json(200, a.to)) });
    show(a.from);
    const u = userEvent.setup();
    await pressLost(u, op);
    await dismiss(u, a.dismiss);
    await screen.findByText(REREAD_FAILED);
    expect(spoken()).toBe('');
    await u.click(header('Retry'));
    await waitFor(() => expect(spoken()).toBe(a.after));
  });

  // L-2. Plants: drop the lost press on this answer → red (silence); say "Not recorded" as for a first press → red.
  it.each(OPS)('%s: a second press is refused for a missing permission, which settles nothing; closing finds it done', async (op) => {
    const a = ACTIONS[op];
    serve({ [op]: [lost, problem(403, 'permission-denied')], invoice: readings(op, ...beforeRepeat(op), json(200, a.to)) });
    show(a.from);
    const u = userEvent.setup();
    await pressLost(u, op);
    await u.click(inDialog(a.button));
    await waitFor(() => expect(within(dialog()).getByText('Permission needed')).toHaveFocus());
    expect(paragraphs()).toContain(a.forbidden);
    for (const wrong of [NOT_RECORDED, NOT_REVERSED, NOT_VOIDED]) expect(within(dialog()).queryByText(wrong)).toBeNull();
    await dismiss(u, a.dismiss);
    await waitFor(() => expect(spoken()).toBe(a.after));
  });
});

describe('While the page can’t tell, it never says "this wasn’t done"', () => {
  // L-5, L-2. Plants: answer as for a first press → red; drop the lost press → red (silence on closing).
  const unsettling: [string, () => Response, () => Reply[]][] = [
    ['refused by the status, and the reading fails', statusRefusal, () => [json(500, {})]],
    ['not found', () => problem(404, 'not-found'), () => []],
    ['told that someone else was changing it', () => refused('transaction.contention', 'SERVED'), () => []],
    ['refused for a reason the page does not know', () => refused('invoice.something_new', 'SERVED'), () => []],
  ];
  it.each(OPS.flatMap((op) => unsettling.map(([name, answer, failing]) => [op, name, answer, failing] as const)))('%s: a second press is %s: still "we can’t tell"; closing finds it done', async (op, _, answer, failing) => {
    const a = ACTIONS[op];
    serve({ [op]: [lost, answer()], invoice: readings(op, ...beforeRepeat(op), ...failing(), json(200, a.to)) });
    show(a.from);
    const u = userEvent.setup();
    await pressLost(u, op);
    await u.click(inDialog(a.button));
    await waitFor(() => expect(within(dialog()).getByText(WENT_WRONG)).toHaveFocus());
    expect(paragraphs()).toContain(a.unknown);
    for (const wrong of [CHANGED, NOT_RECORDED, NOT_REVERSED, NOT_VOIDED, 'SERVED']) expect(dialog().textContent).not.toContain(wrong);
    expect(inDialog(a.button)).toBeInTheDocument();
    await dismiss(u, a.dismiss);
    await waitFor(() => expect(spoken()).toBe(a.after));
  });
});

describe('Another action’s reading finds the lost payment', () => {
  /** Lost → Go back, whose reading fails → Record payment and Retry together: the window opens, then Retry finds it paid. */
  const retryBehindTheWindow = async (u: U, credited: string, ...then: Reply[]) => {
    const opening = held();
    const retry = held();
    serve({ pay: [lost, statusRefusal()], invoice: readings('pay', json(500, {}), opening.reply, retry.reply, ...then) });
    show(UNPAID);
    await pressLost(u, 'pay');
    await dismiss(u, 'Go back');
    await screen.findByText(REREAD_FAILED);
    await u.click(header('Record payment'));
    await u.click(header('Retry'));
    opening.release(json(200, UNPAID));
    await screen.findByRole('dialog');
    retry.release(json(200, paid(credited)));
    await waitFor(() => expect(noteText()).toContain(RECORDED));
    expect(spoken()).toBe('');
  };

  // L-3. Plant: drop the lost press once its note is written → red ("already been marked paid elsewhere").
  it.each<[string, string, string]>([
    ['no credit', '0.0000', `${RECORDED} ${OFF_LIST} ${MARKED}`],
    ['a credit meanwhile', '20.0000', `${RECORDED} ${CREDIT} ${OFF_LIST} ${MARKED}`],
  ])('Retry finds it paid behind the payment window (%s); pressing there is a success', async (_, credited, after) => {
    const u = userEvent.setup();
    await retryBehindTheWindow(u, credited, json(200, paid(credited)));
    await u.click(inDialog('Record payment'));
    await waitFor(() => expect(spoken()).toBe(after));
    noDialog();
    expect(document.body.textContent).not.toContain('elsewhere');
  });

  // Plant: return before settling when nothing was answered in the window → red (never spoken).
  it('the same, and the person goes back without pressing: it is spoken once, and the note stays', async () => {
    const u = userEvent.setup();
    await retryBehindTheWindow(u, '0.0000');
    await dismiss(u, 'Go back');
    await waitFor(() => expect(spoken()).toBe(`${RECORDED} ${OFF_LIST} ${MARKED}`));
    expect(noteText()).toBe(RECORDED);
    expect(h1()).toHaveFocus();
    // Said: closing another window doesn't say it again.
    await u.click(header('Reverse payment'));
    await dismiss(u, 'Keep payment');
    await pause();
    expect(noteText()).toBeNull();
  });

  // L-4. Plants: drop the lost press on a paid reading → red (silence); settle only on a good reading → red for the failed one.
  it.each<[string, string, () => Response, string]>([
    ['its reading agrees', '0.0000', () => json(200, paid()), `${RECORDED} ${OFF_LIST} ${MARKED}`],
    ['with a credit meanwhile', '20.0000', () => json(200, paid('20.0000')), `${RECORDED} ${CREDIT} ${OFF_LIST} ${MARKED}`],
    ['its reading fails', '0.0000', () => json(500, {}), `${RECORDED} ${OFF_LIST} ${MARKED}`],
  ])('Void invoice is refused because it is paid; Close (%s) says the payment was recorded', async (_, credited, closing, after) => {
    serve({ pay: [lost], void: [statusRefusal()], invoice: readings('pay', json(200, UNPAID), json(200, paid(credited)), closing()) });
    show(UNPAID);
    const u = userEvent.setup();
    await pressLost(u, 'pay');
    await dismiss(u, 'Go back');
    await press(u, 'void');
    await waitFor(() => expect(paragraphs()).toContain(PAID_MEANWHILE));
    expect(spoken()).toBe('');
    await dismiss(u, 'Close');
    await waitFor(() => expect(spoken()).toBe(after));
    expect(noteText()).toBe(credited === '0.0000' ? null : CREDIT);
    expect(h1()).toHaveFocus();
  });
});

// FE-R46 item 4. The signed-in person is Fran (`paid()` is theirs); Cole recorded PAID_AGAIN.
describe('The invoice is found paid after a lost payment: whose payment is it?', () => {
  const FRAN = paid().paid_by!.id;
  const BY_COLE = `INV-000001 is paid, but not by your press: Cole Colleague recorded the payment on ${formatDateTime('2026-03-21T10:30:00Z', 'Pacific/Kiritimati')}.`;
  const nothingClaimed = () => expect(document.body.textContent).not.toContain(RECORDED);

  // Plant: never compare → red.
  it('a colleague’s, found on closing: shown and spoken as theirs, once', async () => {
    serve({ pay: [lost], invoice: readings('pay', json(200, PAID_AGAIN)) });
    show(UNPAID, FRAN);
    const u = userEvent.setup();
    await pressLost(u, 'pay');
    await dismiss(u, 'Go back');
    await waitFor(() => expect([noteText(), spoken()]).toEqual([BY_COLE, BY_COLE]));
    expect(h1()).toHaveFocus();
    nothingClaimed();
    await u.click(header('Reverse payment'));
    await dismiss(u, 'Keep payment');
    await pause();
    expect(noteText()).toBeNull();
  });

  // Plant: compare the wrong way round → red.
  it('their own: still a success', async () => {
    serve({ pay: [lost], invoice: readings('pay', json(200, paid())) });
    show(UNPAID, FRAN);
    const u = userEvent.setup();
    await pressLost(u, 'pay');
    await dismiss(u, 'Go back');
    await waitFor(() => expect(spoken()).toBe(ACTIONS.pay.after));
  });

  // Plant: "Not recorded" there (the first press may have been recorded, and reversed) → red; treat it as a success → red.
  it('a second press is refused because a colleague’s payment stands: the window names them, final', async () => {
    serve({ pay: [lost, statusRefusal()], invoice: readings('pay', json(200, PAID_AGAIN), json(200, PAID_AGAIN)) });
    show(UNPAID, FRAN);
    const u = userEvent.setup();
    await pressLost(u, 'pay');
    await u.click(inDialog('Record payment'));
    await waitFor(() => expect(paragraphs()).toContain(BY_COLE));
    expect(within(dialog()).getByText(INVOICE_CHANGED)).toHaveFocus();
    expect(within(dialog()).queryByText(NOT_RECORDED)).toBeNull();
    expect(within(dialog()).queryByRole('button', { name: 'Record payment' })).toBeNull();
    await dismiss(u, 'Close');
    nothingClaimed();
    expect(screen.getByText(/^Marked paid on .* by Cole Colleague\.$/)).toBeInTheDocument();
  });

  // The case of the register: the reading on Go back failed, and a colleague's payment is found behind the next window.
  // Plant: send again though a reading has found it → red.
  it('found behind the next Record payment window: noted, not spoken; pressing there sends nothing and names them', async () => {
    const opening = held();
    const retry = held();
    const calls = serve({ pay: [lost], invoice: readings('pay', json(500, {}), opening.reply, retry.reply) });
    show(UNPAID, FRAN);
    const u = userEvent.setup();
    await pressLost(u, 'pay');
    await dismiss(u, 'Go back');
    await screen.findByText(REREAD_FAILED);
    await u.click(header('Record payment'));
    await u.click(header('Retry'));
    opening.release(json(200, UNPAID));
    await screen.findByRole('dialog');
    retry.release(json(200, PAID_AGAIN));
    await waitFor(() => expect(noteText()).toBe(BY_COLE));
    expect(spoken()).toBe('');
    await u.click(inDialog('Record payment'));
    await waitFor(() => expect(paragraphs()).toContain(BY_COLE));
    expect(calls.filter((c) => keyOf(c) === 'pay')).toHaveLength(1);
    // The window has said it: not again on the page or in the region. Plant: keep the note → red.
    expect(noteText()).toBeNull();
    await dismiss(u, 'Close');
    await pause();
    expect([noteText(), spoken()]).toEqual([null, '']);
    nothingClaimed();
  });

  // Plant: an empty id counts as known → red (everybody's payment is "someone else's").
  it.each([[undefined], ['']])('the viewer isn’t known (%j): as before', (id) => {
    expect(paidBySomeoneElse(PAID_AGAIN, id)).toBe(false);
  });

  // Plant: use it without a lost press → red: this press was a first one, and it changed nothing.
  it('no press was lost: a refused first press says "already been marked paid elsewhere", as before', async () => {
    serve({ pay: [statusRefusal()], invoice: readings('pay', json(200, PAID_AGAIN)) });
    show(UNPAID, FRAN);
    const u = userEvent.setup();
    await press(u, 'pay');
    await waitFor(() => expect(paragraphs()).toContain('INV-000001 had already been marked paid elsewhere, so this press changed nothing.'));
    expect(within(dialog()).getByText(NOT_RECORDED)).toBeInTheDocument();
  });

  // R16-5: the comparison never hides or disables an action. Plant: offer Reverse payment only for another's payment → red.
  it.each([['their own', paid()], ['a colleague’s', PAID_AGAIN]] as const)('Reverse payment is offered on %s', (_, invoice) => {
    serve({});
    show(invoice, FRAN);
    expect(header('Reverse payment')).toBeEnabled();
  });
});

describe('It never says an action was done when it was not', () => {
  // Plant: set the note on closing only when there is one → red (a void invoice says "it's now paid").
  it('the note says a lost payment was recorded, behind Void invoice; it is reversed elsewhere and the void succeeds: the note goes', async () => {
    const reading = held();
    serve({ pay: [lost], void: [json(200, VOIDED)], invoice: readings('pay', reading.reply, json(200, VOIDED)) });
    show(UNPAID);
    const u = userEvent.setup();
    await pressLost(u, 'pay');
    await dismiss(u, 'Go back');
    await u.click(header('Void invoice'));
    await u.type(within(dialog()).getByRole('textbox', { name: 'Reason' }), 'x');
    reading.release(json(200, paid()));
    await waitFor(() => expect(noteText()).toBe(RECORDED));
    await u.click(inDialog('Void invoice'));
    await waitFor(() => expect(spoken()).toBe(ACTIONS.void.after));
    expect(noteText()).toBeNull();
  });

  // Plant: settle on the status the page started from → red.
  it.each(OPS)('%s: closing the window reads it not done: nothing is said, and the action is still offered', async (op) => {
    const a = ACTIONS[op];
    const calls = serve({ [op]: [lost], invoice: readings(op, json(200, a.from)) });
    show(a.from);
    const u = userEvent.setup();
    await pressLost(u, op);
    await dismiss(u, a.dismiss);
    await waitFor(() => expect(calls.filter((c) => keyOf(c) === 'invoice')).toHaveLength(op === 'pay' ? 2 : 1));
    await pause();
    expect([spoken(), noteText()]).toEqual(['', null]);
    expect(header(a.button)).toBeInTheDocument();
  });

  // Plant: keep it once found, whatever a later reading says → red ("it's now paid" on an unpaid invoice).
  it('a lost payment is found, then reversed by someone before Close reads again: nothing says it is paid', async () => {
    const calls = serve({ pay: [lost], void: [statusRefusal()], invoice: readings('pay', json(200, UNPAID), json(200, paid()), json(200, UNPAID)) });
    show(UNPAID);
    const u = userEvent.setup();
    await pressLost(u, 'pay');
    await dismiss(u, 'Go back');
    await press(u, 'void');
    await waitFor(() => expect(paragraphs()).toContain(PAID_MEANWHILE));
    await dismiss(u, 'Close');
    await waitFor(() => expect(calls.filter((c) => keyOf(c) === 'invoice')).toHaveLength(4));
    await waitFor(() => expect(header('Record payment')).toBeInTheDocument());
    await pause();
    expect([spoken(), noteText()]).toEqual(['', null]);
  });

  // Plant: settle whatever the closing read answered → red.
  it('signed out while Close reads: nothing is said', async () => {
    const calls = serve({ pay: [lost], void: [statusRefusal()], invoice: readings('pay', json(200, UNPAID), json(200, paid()), signedOut()) });
    show(UNPAID);
    const u = userEvent.setup();
    await pressLost(u, 'pay');
    await dismiss(u, 'Go back');
    await press(u, 'void');
    await waitFor(() => expect(paragraphs()).toContain(PAID_MEANWHILE));
    await dismiss(u, 'Close');
    await waitFor(() => expect(calls.filter((c) => keyOf(c) === 'invoice')).toHaveLength(4));
    await pause();
    expect([spoken(), noteText()]).toEqual(['', null]);
  });

  // A refusal the server gives only to an invoice still in the starting status proves the first press did nothing.
  // Plant: keep the lost press on every refusal → red (the reversal someone else made is said as this person's).
  it('a lost reversal, then "you recorded this payment": it wasn’t reversed; a later unpaid reading says nothing', async () => {
    const calls = serve({ reverse: [lost, refused('invoice.reverser_is_not_the_recorder', 'SERVED')], invoice: [json(200, paid()), json(200, UNPAID)] });
    show(paid());
    const u = userEvent.setup();
    await pressLost(u, 'reverse');
    await u.click(inDialog('Reverse payment'));
    await within(dialog()).findByRole('button', { name: 'Close' });
    await dismiss(u, 'Close');
    await waitFor(() => expect(calls.filter((c) => keyOf(c) === 'invoice')).toHaveLength(2));
    await waitFor(() => expect(header('Record payment')).toBeInTheDocument());
    await pause();
    expect(spoken()).toBe('');
  });
});

describe('A repeated reversal never reverses a payment recorded in between', () => {
  const sent = (calls: Recorded[]) => calls.filter((c) => keyOf(c) === 'reverse');
  const unanswered = async (u: U) => {
    show(paid());
    await pressLost(u, 'reverse');
  };

  // Plants: send without reading → red (a second request); compare nothing → red.
  it('the first press landed and a colleague recorded another payment: nothing is sent; the window says so and the page shows that payment', async () => {
    const calls = serve({ reverse: [lost, json(200, UNPAID)], invoice: [json(200, PAID_AGAIN), json(200, PAID_AGAIN), json(200, UNPAID)] });
    const u = userEvent.setup();
    await unanswered(u);
    await u.click(inDialog('Reverse payment'));
    await waitFor(() => expect(within(dialog()).getByText('Another payment was recorded')).toHaveFocus());
    expect(sent(calls)).toHaveLength(1);
    expect(paragraphs()).toContain(`${REVERSED_THEN_PAID} ${NOT_SENT}`);
    expect(within(dialog()).queryByText(NOT_REVERSED)).toBeNull();
    expect(within(dialog()).queryByRole('button', { name: 'Reverse payment' })).toBeNull();
    expect(screen.getByText('Cole Colleague')).toBeInTheDocument();
    await dismiss(u, 'Close');
    await waitFor(() => expect(calls.filter((c) => keyOf(c) === 'invoice')).toHaveLength(2));
    await pause();
    // Said in the window; not said again.
    expect([spoken(), noteText()]).toEqual(['', null]);
    // Reversing that payment on purpose, from a new window, is still possible.
    await press(u, 'reverse');
    await waitFor(() => expect(sent(calls)).toHaveLength(2));
  });

  // Plant: keep the lost press on any paid reading → red (silence).
  it('Keep payment instead: the closing reading finds the other payment, shown and spoken', async () => {
    serve({ reverse: [lost], invoice: [json(200, PAID_AGAIN)] });
    const u = userEvent.setup();
    await unanswered(u);
    await dismiss(u, 'Keep payment');
    await waitFor(() => expect(spoken()).toBe(REVERSED_THEN_PAID));
    expect(noteText()).toBe(REVERSED_THEN_PAID);
  });

  it('the same payment is still there: the reversal is sent again, once', async () => {
    const calls = serve({ reverse: [lost, json(200, UNPAID)], invoice: [json(200, paid()), json(200, UNPAID)] });
    const u = userEvent.setup();
    await unanswered(u);
    await u.click(inDialog('Reverse payment'));
    await waitFor(() => expect(spoken()).toBe(ACTIONS.reverse.after));
    expect(calls.map(keyOf)).toEqual(['reverse', 'invoice', 'reverse', 'invoice']);
  });

  it('the reading finds it unpaid: a success, and nothing is sent', async () => {
    const calls = serve({ reverse: [lost], invoice: [json(200, UNPAID)] });
    const u = userEvent.setup();
    await unanswered(u);
    await u.click(inDialog('Reverse payment'));
    await waitFor(() => expect(spoken()).toBe(ACTIONS.reverse.after));
    noDialog();
    expect(sent(calls)).toHaveLength(1);
  });

  // Plant: send anyway when the reading fails → red.
  it.each<[string, Reply]>([['fails', () => json(500, {})], ['never arrives', lost]])('the reading %s: nothing is sent, and it still can’t tell; no error behind the window', async (_, answer) => {
    const calls = serve({ reverse: [lost], invoice: [answer] });
    const u = userEvent.setup();
    await unanswered(u);
    await u.click(inDialog('Reverse payment'));
    await waitFor(() => expect(calls.filter((c) => keyOf(c) === 'invoice')).toHaveLength(1));
    await waitFor(() => expect(inDialog('Reverse payment')).not.toHaveAttribute('aria-busy'));
    expect(paragraphs()).toContain(ACTIONS.reverse.unknown);
    expect(sent(calls)).toHaveLength(1);
    expect(screen.queryByText(REREAD_FAILED)).toBeNull();
  });

  // Plant: check only after a lost answer → red (a first press reverses a payment the window wasn't opened for).
  it('Retry finds another payment behind the open window: even a first press there sends nothing', async () => {
    const retry = held();
    const calls = serve({ void: [], reverse: [refused('invoice.reverser_is_not_the_recorder', 'SERVED')], invoice: [json(500, {}), retry.reply] });
    show(paid());
    const u = userEvent.setup();
    await press(u, 'reverse');
    await u.click(await within(dialog()).findByRole('button', { name: 'Close' }));
    await screen.findByText(REREAD_FAILED);
    await u.click(header('Retry'));
    await u.click(header('Reverse payment'));
    await u.type(within(dialog()).getByRole('textbox', { name: 'Reason' }), 'x');
    retry.release(json(200, PAID_AGAIN));
    await screen.findByText('Cole Colleague');
    await u.click(inDialog('Reverse payment'));
    await waitFor(() => expect(paragraphs()).toContain(`${REVERSED_THEN_PAID} ${NOT_SENT}`));
    expect(sent(calls)).toHaveLength(1);
  });
});

describe('The open window doesn’t contradict what the page has already found', () => {
  const foundBehind = async (u: U, second: Reply, during: boolean) => {
    const opening = held();
    const retry = held();
    const calls = serve({ pay: [lost, second], invoice: readings('pay', json(500, {}), opening.reply, retry.reply) });
    show(UNPAID);
    await pressLost(u, 'pay');
    await dismiss(u, 'Go back');
    await screen.findByText(REREAD_FAILED);
    await u.click(header('Record payment'));
    await u.click(header('Retry'));
    opening.release(json(200, UNPAID));
    await screen.findByRole('dialog');
    if (during) await u.click(inDialog('Record payment'));
    retry.release(json(200, paid()));
    await waitFor(() => expect(noteText()).toBe(RECORDED));
    if (!during) await u.click(inDialog('Record payment'));
    return calls;
  };

  // Plant: send although the page has read it paid → red (a second request).
  it('found paid before the press: it is a success, and nothing is sent', async () => {
    const calls = await foundBehind(userEvent.setup(), problem(403, 'permission-denied'), false);
    await waitFor(() => expect(spoken()).toBe(ACTIONS.pay.after));
    noDialog();
    expect(calls.filter((c) => keyOf(c) === 'pay')).toHaveLength(1);
  });

  // Plant: answer from the refusal → red.
  it.each<[string, () => Response | 'lost']>([
    ['a missing permission', () => problem(403, 'permission-denied')],
    ['contention', () => refused('transaction.contention', 'SERVED')],
    ['no answer', () => 'lost'],
  ])('found paid while the press waits, which then gets %s: a success', async (_, answer) => {
    const second = held();
    await foundBehind(userEvent.setup(), second.reply, true);
    const a = answer();
    second.release(a === 'lost' ? json(503, {}) : a);
    await waitFor(() => expect(spoken()).toBe(ACTIONS.pay.after));
    noDialog();
  });

  // Plants: send the void although it was read as void → red; answer from the refusal → red.
  it.each<[string, boolean]>([['before the press: nothing is sent', false], ['while the press waits, which is then refused for a missing permission', true]])('Void invoice, found void %s: a success', async (_, during) => {
    const second = held();
    const retry = held();
    const calls = serve({ void: [lost, second.reply], invoice: [json(500, {}), retry.reply] });
    show(UNPAID);
    const u = userEvent.setup();
    await pressLost(u, 'void');
    await dismiss(u, ACTIONS.void.dismiss);
    await screen.findByText(REREAD_FAILED);
    await u.click(header('Retry'));
    await u.click(header('Void invoice'));
    await u.type(within(dialog()).getByRole('textbox', { name: 'Reason' }), 'x');
    if (during) await u.click(inDialog('Void invoice'));
    retry.release(json(200, VOIDED));
    await waitFor(() => expect(noteText()).toBe(ACTIONS.void.after));
    if (during) second.release(problem(403, 'permission-denied'));
    else await u.click(inDialog('Void invoice'));
    await waitFor(() => expect(spoken()).toBe(ACTIONS.void.after));
    noDialog();
    expect(calls.filter((c) => keyOf(c) === 'void')).toHaveLength(during ? 2 : 1);
  });
});
