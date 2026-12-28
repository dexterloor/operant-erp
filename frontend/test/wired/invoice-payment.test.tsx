import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }), usePathname: () => '/invoices/x' }));
import { InvoicePage } from '@/app/(app)/invoices/[id]/InvoicePage';
import { COULD_NOT_REACH, NOT_RECORDED, NOT_REVERSED, REFUSED_WITHOUT_MESSAGE, WENT_WRONG } from '@/copy/headings';
import { INVOICE_PAGE, RECORD_PAYMENT, REVERSE_PAYMENT, SALES_FORBIDDEN } from '@/copy/sales';
import type { Invoice } from '@/lib/api/sales';
import { formatDate } from '@/lib/format/dates';
import { renderMoney } from '@/lib/format/money';
import type { InvoiceLinesLoad } from '@/lib/sales/invoices';
import { readSourceTree } from '../sourceTree';
import { json, problem, refused, renderWired, stubFetch, type Recorded, type Reply } from './harness';

// Invoices F-2c, Record payment and Reverse payment on the invoice page (f2-fe-lead-design.md D-8 as replaced by Revision 1
// R-3, D-11, D-12, R-5, FA-2; R-7 tests 42, 43, 44, 45′, 45b, 45c; f2-ux-copy.md keys 80, 83, 84, 86 with R1-1 and UX-2;
// b4-architecture.md Revision 16 R16-5). The page is the real `InvoicePage` with the real dialogs; each press goes through the
// REAL `lib/sales/wired.ts` `invoicePay` / `invoiceReverse`, `lib/sales/invoices.ts` and the browser transport, over a stubbed
// fetch that records every request. The rules are `InvoicePayment.php`'s and `InvoicePaymentReversal.php`'s. Each test names
// its plant. Text is checked per sentence (a paragraph, the region or the field's error), never as one run-together body.

afterEach(() => {
  vi.unstubAllGlobals();
});

const INVOICE = 'a7b2c3d4-0000-4000-8000-000000000001';
const SHIPMENT = { id: 'e1b2c3d4-0000-4000-8000-000000000003', fulfilment_number: 'FUL-000003' };
const RETURN_ID = 'f9b2c3d4-0000-4000-8000-000000000077';
const RECORDER = { id: 'd5b2c3d4-0000-4000-8000-000000000005', display_name: 'Fran Finance' };
const UNPAID: Invoice = {
  id: INVOICE,
  invoice_number: 'INV-000001',
  status: 'issued',
  total_amount: '1234.5000',
  currency_code: 'GBP',
  issued_at: '2026-03-04T11:00:00Z',
  due_at: '2026-04-03T11:00:00Z',
  paid_at: null,
  paid_by: null,
  fulfilment: SHIPMENT,
  customer: { id: 'c0b2c3d4-0000-4000-8000-000000000009', code: 'C-001', name: 'Acme Ltd' },
  amount_credited: '0.0000',
  amount_due: '1234.5000',
  credited_in_full: false,
};
const PAID: Invoice = { ...UNPAID, status: 'paid', paid_at: '2026-03-10T09:00:00Z', paid_by: RECORDER, amount_due: '0.0000' };
const VOIDED: Invoice = { ...UNPAID, status: 'void', amount_due: '0.0000' };
const LINES: InvoiceLinesLoad = { kind: 'ok', lines: [] };

const PAY_URL = `/bff/api/invoices/${INVOICE}/payment`;
const REVERSE_URL = `/bff/api/invoices/${INVOICE}/payment-reversal`;
const isRead = (r: Recorded) => r.method === 'GET' && r.url === `/bff/api/invoices/${INVOICE}`;
const lost: Reply = () => {
  throw new TypeError('Failed to fetch');
};

// UX keys 83, 84 (R1-1), byte for byte.
const PAY_BODY = ['Customer: C-001 — Acme Ltd', `Amount due: ${renderMoney('1234.5000', 'GBP')}`, "This records that the amount due was paid in full. A part payment can't be recorded.", "It's recorded as paid now.", "Your name is kept with this payment. If it's wrong, someone else who records payments can reverse it. An owner can also reverse a payment they recorded themselves."];
const PAY_AFTER = "Payment recorded for INV-000001: it's now paid. It's no longer in the Unpaid list.";
const ALREADY_PAID = 'INV-000001 had already been marked paid elsewhere, so this press changed nothing.';
const PAY_VOIDED = 'INV-000001 was voided meanwhile, so no payment can be recorded on it.';
const CREDITED = 'INV-000001 has been credited in full, so nothing is owed on it and no payment can be recorded.';
const UNCREDITED = "FUL-000003 has a return that hasn't been credited yet, so a payment on INV-000001 can't be recorded here. It can be recorded once that return is settled.";
const PAY_INTERRUPTED = "We can't tell whether the payment for INV-000001 was recorded. Press Record payment to try again: it won't be recorded twice.";
const REV_BODY = ['Use this when a payment was recorded by mistake. INV-000001 goes back to unpaid, and to the Unpaid list.', 'If the payment did arrive after all, record it again. This reversal stays on record.', 'After this, only an owner can void INV-000001.', "If you recorded this payment, someone else has to reverse it, unless you're an owner.", "The app doesn't tell the customer: let them know yourself."];
const REV_AFTER = "The payment on INV-000001 was reversed: it's unpaid again. Only an owner can now void it.";
const ALREADY_REVERSED = 'The payment on INV-000001 had already been reversed elsewhere, so this press changed nothing.';
const NOT_THE_RECORDER = 'You recorded this payment, so someone else needs to reverse it.';
const REV_VOIDED = "INV-000001 has been voided, so there's no payment to reverse.";
const REV_INTERRUPTED = "We can't tell whether the payment on INV-000001 was reversed. Press Reverse payment to try again: it won't be reversed twice.";
const REASON_REQUIRED = 'Enter a reason for reversing the payment.';
const CHANGED = "INV-000001 changed since this page was loaded, so this wasn't done. Reload the page to see where it stands.";
const REREAD_FAILED = "We couldn't load this invoice again, so what's shown may be out of date.";

type Seat = { canPay?: boolean; canReverse?: boolean };
const show = (invoice: Invoice, seat: Seat = { canPay: true, canReverse: true }) =>
  renderWired(<InvoicePage invoice={invoice} lines={LINES} canOpenItem canOpenCustomer canOpenShipment canPay={seat.canPay} canReverse={seat.canReverse} />);
const region = () => document.querySelector('[role="status"]')!;
const dialog = () => screen.getByRole('dialog');
const bannerText = () => within(dialog()).getAllByRole('paragraph').map((p) => p.textContent);
const bannerHeading = (name: string) => within(dialog()).getByText(name, { selector: 'p' });
const h1 = () => screen.getByRole('heading', { level: 1 });
const chip = () => h1().parentElement!.textContent!;
const button = (name: string) => screen.queryByRole('button', { name });
/** FE-R32: Record payment reads the invoice again before its dialog opens; each Record test queues that reading first. */
const opening = () => json(200, UNPAID);
const openRecord = async () => {
  await userEvent.click(screen.getByRole('button', { name: 'Record payment' }));
  await screen.findByRole('dialog', { name: 'Record payment for INV-000001?' });
};
const pressRecord = async () => {
  await openRecord();
  await userEvent.click(within(dialog()).getByRole('button', { name: 'Record payment' }));
};
const openReverse = async (reason: string) => {
  await userEvent.click(screen.getByRole('button', { name: 'Reverse payment' }));
  if (reason !== '') await userEvent.type(within(dialog()).getByRole('textbox', { name: 'Reason' }), reason);
};
const pressReverse = () => userEvent.click(within(dialog()).getByRole('button', { name: 'Reverse payment' }));

describe('F-2c test 42 — where each action shows (D-8; UX key 80 R1-1)', () => {
  // Plants: offer Record on a credited-in-full invoice (drop the `credited_in_full` condition) → red; offer Reverse on `issued` → red.
  it('Record payment: a PayInvoice holder, on Not due yet / Overdue not credited in full; never on credited in full, paid or void', () => {
    for (const invoice of [UNPAID, { ...UNPAID, status: 'overdue' }, { ...UNPAID, amount_credited: '10.0000', amount_due: '1224.5000' }]) {
      const { unmount } = show(invoice, { canPay: true });
      expect(button('Record payment'), invoice.status).toBeInTheDocument();
      expect(button('Reverse payment')).toBeNull();
      unmount();
    }
    for (const invoice of [{ ...UNPAID, credited_in_full: true, amount_due: '0.0000' }, { ...UNPAID, status: 'overdue', credited_in_full: true }, PAID, VOIDED]) {
      const { unmount } = show(invoice, { canPay: true, canReverse: false });
      expect(button('Record payment'), `${invoice.status} ${invoice.credited_in_full}`).toBeNull();
      unmount();
    }
    show(UNPAID, { canPay: false, canReverse: true });
    expect(button('Record payment')).toBeNull();
  });

  it('Reverse payment: a ReverseInvoicePayment holder, on Paid only, enabled for every holder (the recorder rule is the server\'s)', () => {
    const { unmount } = show(PAID, { canReverse: true });
    expect(button('Reverse payment')).toBeEnabled();
    expect(button('Reverse payment')).not.toHaveAttribute('aria-disabled');
    expect(button('Record payment')).toBeNull();
    unmount();
    for (const invoice of [UNPAID, { ...UNPAID, status: 'overdue' }, VOIDED, { ...UNPAID, credited_in_full: true }]) {
      const { unmount: u } = show(invoice, { canPay: false, canReverse: true });
      expect(button('Reverse payment'), invoice.status).toBeNull();
      u();
    }
    show(PAID, { canPay: true, canReverse: false });
    expect(button('Reverse payment')).toBeNull();
  });
});

// The page never decides from the reader's id who may reverse, so the rule about reversing is worded to be true for everyone.
describe('Reverse payment says who may reverse, before the press', () => {
  // Plant: show it only when the reader recorded the payment → red.
  it.each([['who recorded the payment', RECORDER.id], ['who did not', 'd5b2c3d4-0000-4000-8000-0000000000aa'], ['the page does not know', undefined]] as const)('the same words to a reader %s, and the button stays usable', async (_, viewerId) => {
    const calls = stubFetch([]);
    renderWired(<InvoicePage invoice={PAID} lines={LINES} canOpenItem canOpenCustomer canOpenShipment canPay canReverse viewerId={viewerId} />);
    await openReverse('');
    expect(bannerText().slice(0, REV_BODY.length)).toEqual(REV_BODY);
    expect(dialog()).toHaveAccessibleDescription(expect.stringContaining(REV_BODY[3]!));
    expect(within(dialog()).getByRole('button', { name: 'Reverse payment' })).toBeEnabled();
    expect(calls).toEqual([]);
  });
});

describe('F-2c test 43 — what is sent (D-8, D-12)', () => {
  // Plant: send `{ paid_at: null }` (or any member) → red on the exact body.
  it('Record payment: the confirm dialog, focus on Go back, UX\'s body; the press POSTs `{}` exactly, with no key', async () => {
    const calls = stubFetch([opening(), json(200, PAID), json(200, PAID)]);
    show(UNPAID);
    await openRecord();
    expect(within(dialog()).getByRole('heading', { name: 'Record payment for INV-000001?' })).toBeInTheDocument();
    expect(bannerText()).toEqual(PAY_BODY);
    expect(within(dialog()).getByRole('button', { name: 'Go back' })).toHaveFocus();
    expect(calls.map(isRead)).toEqual([true]);
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Record payment' }));
    await waitFor(() => expect(calls.length).toBe(3));
    expect(calls[1]!.method).toBe('POST');
    expect(calls[1]!.url).toBe(PAY_URL);
    expect(calls[1]!.body).toBe('{}');
    expect(calls[1]!.headers.get('Idempotency-Key')).toBeNull();
  });

  // Plant: drop the dialog's blank check → red (a request goes, with `"   "`).
  it('Reverse payment: a blank or spaces-only reason is refused in the dialog with no request; a typed one is sent exactly as typed', async () => {
    const calls = stubFetch([json(200, UNPAID), json(200, UNPAID)]);
    show(PAID);
    await userEvent.click(screen.getByRole('button', { name: 'Reverse payment' }));
    expect(within(dialog()).getByRole('heading', { name: 'Reverse the payment on INV-000001?' })).toBeInTheDocument();
    expect(within(dialog()).getByRole('button', { name: 'Keep payment' })).toHaveFocus();
    expect(within(dialog()).getAllByRole('paragraph').map((p) => p.textContent).slice(0, REV_BODY.length)).toEqual(REV_BODY);
    await pressReverse();
    const box = within(dialog()).getByRole('textbox', { name: 'Reason' });
    expect(box).toHaveAccessibleDescription(expect.stringContaining(REASON_REQUIRED));
    expect(box).toHaveFocus();
    await userEvent.type(box, '   ');
    await pressReverse();
    expect(calls).toEqual([]);
    await userEvent.clear(box);
    await userEvent.type(box, '  Paid twice ');
    await pressReverse();
    await waitFor(() => expect(calls.length).toBe(2));
    expect(calls[0]!.url).toBe(REVERSE_URL);
    expect(calls[0]!.body).toBe(JSON.stringify({ reason: '  Paid twice ' }));
  });
});

describe('F-2c test 44 — a 200 (D-8)', () => {
  // Plant: commit the 200 body when the re-read succeeded → red (the page would show "From the 200").
  it('Record payment 200: re-reads GetInvoice and commits that reading; closes; focus on the h1; the region says UX\'s two sentences', async () => {
    const fromPost = { ...PAID, paid_by: { id: RECORDER.id, display_name: 'From the 200' } };
    const calls = stubFetch([opening(), json(200, fromPost), json(200, PAID)]);
    show(UNPAID);
    await pressRecord();
    await waitFor(() => expect(region().textContent).toBe(PAY_AFTER));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(h1());
    expect(calls.filter(isRead).length).toBe(2);
    expect(chip()).toContain('Paid');
    expect(screen.getByText('Fran Finance')).toBeInTheDocument();
    expect(screen.queryByText('From the 200')).toBeNull();
    expect(button('Record payment')).toBeNull();
    expect(button('Reverse payment')).toBeInTheDocument();
  });

  it('Reverse payment 200: re-reads, commits, the region says UX\'s two sentences; Record payment is back', async () => {
    stubFetch([json(200, UNPAID), json(200, UNPAID)]);
    show(PAID);
    await openReverse('Recorded on the wrong invoice');
    await pressReverse();
    await waitFor(() => expect(region().textContent).toBe(REV_AFTER));
    expect(document.activeElement).toBe(h1());
    expect(chip()).toContain('Not due yet');
    expect(button('Record payment')).toBeInTheDocument();
  });

  // Plant: drop `onRereadFailed` from the action → red (no region error).
  it('a 200 whose re-read fails: the 200 body is committed and `rereadFailed` shows with Retry; Retry re-reads and clears it, focus to the h1', async () => {
    const calls = stubFetch([opening(), json(200, PAID), json(500, {}), json(200, PAID)]);
    show(UNPAID);
    await pressRecord();
    await waitFor(() => expect(screen.getByText(REREAD_FAILED)).toBeInTheDocument());
    expect(screen.getByRole('heading', { level: 2, name: WENT_WRONG })).toBeInTheDocument();
    expect(chip()).toContain('Paid');
    expect(region().textContent).toBe(PAY_AFTER);
    await userEvent.click(screen.getByRole('button', { name: /try again|retry|load/i }));
    await waitFor(() => expect(screen.queryByText(REREAD_FAILED)).toBeNull());
    expect(calls.filter(isRead).length).toBe(3);
    expect(document.activeElement).toBe(h1());
  });
});

describe('F-2c test 45 — refusals and lost answers (D-8 as replaced by R-3; UX keys 83, 84 refusal tables)', () => {
  it('status guard, no prior interrupted: re-read paid → alreadyPaid, final (Close only), the reading committed; Close re-reads; focus to the h1', async () => {
    const calls = stubFetch([opening(), refused('invoice.status_transition_is_legal', 'SERVED'), json(200, PAID), json(200, PAID)]);
    show(UNPAID);
    await pressRecord();
    await waitFor(() => expect(bannerText()).toContain(ALREADY_PAID));
    expect(bannerHeading(NOT_RECORDED)).toHaveFocus();
    expect(within(dialog()).queryByRole('button', { name: 'Record payment' })).toBeNull();
    expect(dialog().textContent).not.toContain('SERVED');
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(calls.filter(isRead).length).toBe(3));
    expect(button('Record payment')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(h1()));
  });

  it('status guard: re-read void → voidedMeanwhile (each operation\'s own); re-read failed → changedSinceLoaded; re-read in its own source status → no message, not final', async () => {
    const cases: [Invoice, Reply[], string, boolean][] = [
      [UNPAID, [refused('invoice.status_transition_is_legal', 'x'), json(200, VOIDED)], PAY_VOIDED, true],
      [UNPAID, [refused('invoice.status_transition_is_legal', 'x'), json(500, {})], CHANGED, true],
      [UNPAID, [refused('invoice.status_transition_is_legal', 'x'), json(200, UNPAID)], REFUSED_WITHOUT_MESSAGE, false],
      [PAID, [refused('invoice.status_transition_is_legal', 'x'), json(200, VOIDED)], REV_VOIDED, true],
      [PAID, [refused('invoice.status_transition_is_legal', 'x'), json(200, UNPAID)], ALREADY_REVERSED, true],
      [PAID, [refused('invoice.status_transition_is_legal', 'x'), json(200, PAID)], REFUSED_WITHOUT_MESSAGE, false],
    ];
    for (const [invoice, replies, sentence, final] of cases) {
      stubFetch(invoice.status === 'paid' ? replies : [opening(), ...replies]);
      const { unmount } = show(invoice);
      if (invoice.status === 'paid') {
        await openReverse('why');
        await pressReverse();
      } else await pressRecord();
      await waitFor(() => expect(bannerText(), sentence).toContain(sentence));
      const action = invoice.status === 'paid' ? 'Reverse payment' : 'Record payment';
      expect(within(dialog()).queryByRole('button', { name: action }) === null, sentence).toBe(final);
      unmount();
      vi.unstubAllGlobals();
    }
  });

  // Plants: render the served detail of `has_no_uncredited_return` → red (a uuid and `acknowledged_return_ids` in the DOM);
  // re-read on a rule refusal before the dismiss → red (a GET before Close).
  it('45′ Record by rule: an uncredited return and credited in full in UX\'s words, final; nothing of the served detail; a re-read only on dismiss', async () => {
    const detail = `Goods came back. To record the payment anyway, name each of these returns in acknowledged_return_ids: ${RETURN_ID}`;
    const calls = stubFetch([opening(), refused('invoice.has_no_uncredited_return', detail), json(200, UNPAID)]);
    show(UNPAID);
    await pressRecord();
    await waitFor(() => expect(bannerText()).toContain(UNCREDITED));
    expect(document.body.innerHTML).not.toContain(RETURN_ID);
    expect(document.body.innerHTML).not.toContain('acknowledged_return_ids');
    expect(within(dialog()).queryByRole('button', { name: 'Record payment' })).toBeNull();
    expect(calls.filter(isRead).length).toBe(1);
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(calls.filter(isRead).length).toBe(2));
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
    stubFetch([opening(), refused('invoice.has_an_amount_due', 'Nothing is owed on this invoice.')]);
    show(UNPAID);
    await pressRecord();
    await waitFor(() => expect(bannerText()).toContain(CREDITED));
    expect(dialog().textContent).not.toContain('Nothing is owed on this invoice.');
  });

  // Plants: render the served `reverser_is_not_the_recorder` sentence instead of `notTheRecorder` → red; show a served 422 as a
  // banner instead of `reasonRequired` under the box → red.
  it('45′ Reverse by rule: not the recorder in UX\'s words (final); a served 422 on /reason shows `reasonRequired` under the box, the reason kept', async () => {
    stubFetch([refused('invoice.reverser_is_not_the_recorder', 'SERVED: someone else must reverse it.')]);
    const { unmount } = show(PAID);
    await openReverse('Wrong invoice');
    await pressReverse();
    await waitFor(() => expect(bannerText()).toContain(NOT_THE_RECORDER));
    expect(bannerHeading(NOT_REVERSED)).toHaveFocus();
    expect(dialog().textContent).not.toContain('SERVED');
    // The rule stated beforehand goes once the refusal has said it.
    expect(dialog().textContent).not.toContain(REV_BODY[3]!);
    expect(within(dialog()).queryByRole('button', { name: 'Reverse payment' })).toBeNull();
    unmount();
    vi.unstubAllGlobals();
    stubFetch([problem(422, 'validation-failed', { errors: [{ pointer: '/reason', code: 'required', message: 'Say why the payment is being reversed.' }] })]);
    show(PAID);
    await openReverse('x');
    await pressReverse();
    const box = within(dialog()).getByRole('textbox', { name: 'Reason' });
    await waitFor(() => expect(box).toHaveAccessibleDescription(expect.stringContaining(REASON_REQUIRED)));
    expect(box).toHaveValue('x');
    expect(dialog().textContent).not.toContain('Say why');
    expect(within(dialog()).getByRole('button', { name: 'Reverse payment' })).toBeInTheDocument();
  });

  it('45′ the others: contention as served (not final); 403 names the permission; 404 → changedSinceLoaded (final); paid_after_issue → no message', async () => {
    const cases: [Response, string, boolean][] = [
      [refused('transaction.contention', 'Some of the same records were being changed at the same moment.'), 'Some of the same records were being changed at the same moment.', false],
      [problem(403, 'permission-denied'), `${SALES_FORBIDDEN.before}Record and reverse payments${SALES_FORBIDDEN.after}`, false],
      [problem(404, 'not-found'), CHANGED, true],
      [refused('invoice.paid_after_issue', 'SERVED'), REFUSED_WITHOUT_MESSAGE, false],
      [refused('invoice.error_return_cannot_be_acknowledged', 'SERVED'), REFUSED_WITHOUT_MESSAGE, false],
    ];
    for (const [reply, sentence, final] of cases) {
      const calls = stubFetch([opening(), reply]);
      const { unmount } = show(UNPAID);
      await pressRecord();
      await waitFor(() => expect(bannerText(), sentence).toContain(sentence));
      expect(within(dialog()).queryByRole('button', { name: 'Record payment' }) === null, sentence).toBe(final);
      expect(calls.filter(isRead).length, sentence).toBe(1);
      unmount();
      vi.unstubAllGlobals();
    }
  });

  // Commit RED L-2: Reverse payment's own arms (its switch in `invoiceReverse`, its own 403 label through `reverseCode`).
  // Plants: return `refused` for contention in invoiceReverse → red; map its not-found to `refused` → red; pass a wrong
  // reverseCode (empty label) → red.
  it('45′ the others, Reverse: contention as served (not final); 403 names the permission under Not reversed; 404 → changedSinceLoaded (final); an unmapped rule → no message; the reason kept, nothing re-read', async () => {
    const cases: [Response, string, boolean][] = [
      [refused('transaction.contention', 'Some of the same records were being changed at the same moment.'), 'Some of the same records were being changed at the same moment.', false],
      [problem(403, 'permission-denied'), `${SALES_FORBIDDEN.before}Record and reverse payments${SALES_FORBIDDEN.after}`, false],
      [problem(404, 'not-found'), CHANGED, true],
      [refused('invoice.has_an_amount_due', 'SERVED'), REFUSED_WITHOUT_MESSAGE, false],
    ];
    for (const [reply, sentence, final] of cases) {
      const calls = stubFetch([reply]);
      const { unmount } = show(PAID);
      await openReverse('Recorded twice');
      await pressReverse();
      await waitFor(() => expect(bannerText(), sentence).toContain(sentence));
      expect(bannerHeading(NOT_REVERSED), sentence).toHaveFocus();
      expect(within(dialog()).queryByRole('button', { name: 'Reverse payment' }) === null, sentence).toBe(final);
      expect(within(dialog()).getByRole('textbox', { name: 'Reason' }), sentence).toHaveValue('Recorded twice');
      expect(calls.filter(isRead), sentence).toEqual([]);
      unmount();
      vi.unstubAllGlobals();
    }
  });

  it('a lost answer: `interrupted` under COULD_NOT_REACH (Record) / WENT_WRONG on a 5xx (Reverse); the action stays; nothing is re-read', async () => {
    const calls = stubFetch([opening(), lost]);
    const { unmount } = show(UNPAID);
    await pressRecord();
    await waitFor(() => expect(bannerText()).toContain(PAY_INTERRUPTED));
    expect(bannerHeading(COULD_NOT_REACH)).toHaveFocus();
    expect(within(dialog()).getByRole('button', { name: 'Record payment' })).toBeInTheDocument();
    expect(calls.filter(isRead).length).toBe(1);
    unmount();
    vi.unstubAllGlobals();
    stubFetch([json(503, {})]);
    show(PAID);
    await openReverse('why');
    await pressReverse();
    await waitFor(() => expect(bannerText()).toContain(REV_INTERRUPTED));
    expect(bannerHeading(WENT_WRONG)).toBeInTheDocument();
    expect(within(dialog()).getByRole('textbox', { name: 'Reason' })).toHaveValue('why');
    // The button is still there, so who may reverse is still said.
    expect(within(dialog()).getByRole('button', { name: 'Reverse payment' })).toBeInTheDocument();
    expect(dialog().textContent).toContain(REV_BODY[3]!);
  });

  it('a signed-out answer changes nothing on the page: no banner, no sentence, no re-read (the caller takes over)', async () => {
    const calls = stubFetch([opening(), new Response(JSON.stringify({ type: 'urn:erp:bff:session-ended', title: 'x', status: 401 }), { status: 401, headers: { 'content-type': 'application/problem+json' } })]);
    show(UNPAID);
    await pressRecord();
    await waitFor(() => expect(within(dialog()).getByRole('button', { name: 'Record payment' })).toBeEnabled());
    expect(bannerText()).toEqual(PAY_BODY);
    expect(region().textContent).toBe('');
    expect(calls.filter(isRead).length).toBe(1);
  });

  // Commit RED L-2. Plant: commit a session-ended answer in the Reverse dialog (show a refusal) → red.
  it('a signed-out answer to Reverse payment changes nothing: no banner, the region empty, no re-read, the reason kept', async () => {
    const calls = stubFetch([new Response(JSON.stringify({ type: 'urn:erp:bff:session-ended', title: 'x', status: 401 }), { status: 401, headers: { 'content-type': 'application/problem+json' } })]);
    show(PAID);
    await openReverse('Recorded twice');
    await pressReverse();
    await waitFor(() => expect(within(dialog()).getByRole('button', { name: 'Reverse payment' })).toBeEnabled());
    expect(bannerText()).toEqual(REV_BODY);
    expect(within(dialog()).queryByText(NOT_REVERSED, { selector: 'p' })).toBeNull();
    expect(region().textContent).toBe('');
    expect(calls.filter(isRead)).toEqual([]);
    expect(within(dialog()).getByRole('textbox', { name: 'Reason' })).toHaveValue('Recorded twice');
  });
});

/** FE-R42: after a lost answer, who recorded the payment found is spoken too. */
const PAY_MARKED = `Marked paid on ${formatDate('2026-03-10T09:00:00Z', 'Pacific/Kiritimati')} by Fran Finance.`;

describe('F-2c test 45b — the repeat press after a lost answer (R-5, FA-2, UX §4.1 + UX-2)', () => {
  // Plant: ignore the flag (no prior) → red ("already" banner instead of the success).
  it('Record: interrupted, then a status refusal whose re-read is paid → closes as a success, UX\'s two sentences, no banner', async () => {
    stubFetch([opening(), lost, refused('invoice.status_transition_is_legal', 'x'), json(200, PAID)]);
    show(UNPAID);
    await pressRecord();
    await waitFor(() => expect(bannerText()).toContain(PAY_INTERRUPTED));
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Record payment' }));
    await waitFor(() => expect(region().textContent).toBe(`${PAY_AFTER} ${PAY_MARKED}`));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(h1());
  });

  // FE-R42: the second press reads the invoice first, and sends because the same payment still stands.
  it('Reverse: interrupted, then a status refusal whose re-read is unpaid → closes as a success', async () => {
    stubFetch([lost, json(200, PAID), refused('invoice.status_transition_is_legal', 'x'), json(200, UNPAID)]);
    show(PAID);
    await openReverse('why');
    await pressReverse();
    await waitFor(() => expect(bannerText()).toContain(REV_INTERRUPTED));
    await pressReverse();
    await waitFor(() => expect(region().textContent).toBe(REV_AFTER));
  });

  // Plant: clear Record's flag on any later reading (not only one leaving its source status) → red (the Go back re-read reads
  // unpaid, and the second press would say `alreadyPaid`). FA-2's 45d (Record's flag never turns a Void refusal into a success)
  // is in invoice-void.test.tsx (F-2d).
  it('45b with a dismiss between: Record interrupted, Go back re-reads still unpaid (the flag kept), a second press\'s status refusal reading paid is a success; Reverse after it has no flag of its own → `alreadyReversed`', async () => {
    stubFetch([opening(), lost, json(200, UNPAID), opening(), refused('invoice.status_transition_is_legal', 'x'), json(200, PAID), refused('invoice.status_transition_is_legal', 'x'), json(200, UNPAID)]);
    show(UNPAID);
    await pressRecord();
    await waitFor(() => expect(bannerText()).toContain(PAY_INTERRUPTED));
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Go back' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // A second Record press: the status refusal's re-read reads paid; Record's flag was set, so it closes as a success.
    await pressRecord();
    await waitFor(() => expect(region().textContent).toBe(`${PAY_AFTER} ${PAY_MARKED}`));
    // Now paid: Reverse is offered; its status refusal (re-read unpaid) has no flag of its own.
    await openReverse('why');
    await pressReverse();
    await waitFor(() => expect(bannerText()).toContain(ALREADY_REVERSED));
  });
});

// 45c (R16-5): no viewer id reaches the invoice page, its dialogs or lib/sales/invoices.ts, and the owner marker code is named
// nowhere outside src/generated/ and copy/permissionLabels.ts. Name-shaped, like every source scan here: a viewer id smuggled
// under another name is not seen (the server-side test 6 pins the page's exact prop list, which is the stronger half).
// The roles home exports the marker as `OWNER_MARKER`, so the alias is scanned too (commit RED L-1): no invoice file names it
// or imports from api/roles.
/** Every file under src/, read once while this file loads (FE-R41). */
const ALL_SOURCES = readSourceTree();
const VIEWER_ID = /\bviewerId\b|\bviewer\.id\b|\bpaid_by\??\.id\b|\brecorded_by\??\.id\b|\bVIEWER_ID\b/;
/**
 * R16-5 as amended (FE-R46): the page may hold the signed-in person's id for the words about a lost payment press, and nothing else.
 * These are all the lines that may name it, each as often as given; any other line is red.
 */
const VIEWER_ID_LINES: Readonly<Record<string, readonly (readonly [string, number])[]>> = {
  'app/(app)/invoices/[id]/page.tsx': [['      viewerId={viewer.id}', 1], ['// FE-R46: `viewerId` crosses for one use, the words about a lost payment press (R16-5 as amended), never to show or hide an action.', 1]],
  'app/(app)/invoices/[id]/InvoicePage.tsx': [
    ['  viewerId?: string;', 1],
    ['canCreditWithoutReturn = false, history = null, viewerId }: InvoicePageProps) {', 1],
    ["      if (op === 'pay' && paidBySomeoneElse(next, viewerId)) lostPress.current.pay =", 1],
    ['  }, [viewerId]);', 1],
    ["          if (op === 'pay' && prior && paidBySomeoneElse(committed.current, viewerId)) {", 1],
  ],
  'lib/sales/invoices.ts': [
    ['export const paidBySomeoneElse = (invoice: Invoice, viewerId: string | undefined): boolean =>', 1],
    ["  invoice.status === 'paid' && viewerId !== undefined && viewerId !== '' && invoice.paid_by !== null && invoice.paid_by.id !== viewerId;", 1],
  ],
};
const withoutAllowed = (f: { file: string; source: string }) => (VIEWER_ID_LINES[f.file] ?? []).reduce((s, [line, times]) => Array.from({ length: times }).reduce<string>((t) => t.replace(line, () => ''), s), f.source);
const viewerIdFiles = (files: { file: string; source: string }[]) => files.filter((f) => VIEWER_ID.test(withoutAllowed(f))).map((f) => f.file);
const OWNER_MARKER = 'tenant_settings' + '.edit';
// The homes R16-5 names, plus the three that already named the marker before F-2c (measured at the base): the roles family's
// shipped `OWNER_MARKER` constant (lib/api/roles.ts, the role editor's "only an owner" rule) and the two preview fixtures. R16-5's
// sentence ("named nowhere outside src/generated/ and copy/permissionLabels.ts") was false at the base for those three; the scan
// pins them exactly so a fourth site, the invoice page above all, is red. Recorded deviation; the R16-5 text is owed a correction.
const MARKER_HOMES: readonly string[] = ['copy/permissionLabels.ts', 'lib/api/roles.ts', 'components/preview/fixtures/permissions.ts', 'components/preview/fixtures/roles.ts'];
const ROLES_ALIAS = /\bOWNER_MARKER\b|api\/roles['"]/;
const aliasFiles = (files: { file: string; source: string }[]) => files.filter((f) => ROLES_ALIAS.test(f.source)).map((f) => f.file);
const markerFiles = (files: { file: string; source: string }[]) =>
  files.filter((f) => !f.file.startsWith('generated/') && !MARKER_HOMES.includes(f.file) && f.source.includes(OWNER_MARKER)).map((f) => f.file);
const invoiceSurface = () =>
  ALL_SOURCES.filter(
    (f) =>
      f.file.startsWith('app/(app)/invoices/') ||
      ['lib/sales/invoices.ts', 'components/sales/RecordPaymentDialog.tsx', 'components/sales/ReversePaymentDialog.tsx', 'components/sales/VoidInvoiceDialog.tsx', 'components/sales/CreditWithoutReturnForm.tsx', 'components/sales/CreditWithoutReturnDialog.tsx'].includes(f.file),
  );

describe('F-2c test 45c — no viewer id, no owner marker (R16-5)', () => {
  // Plant: a `viewerId` prop on the invoice page → red.
  it('no viewer id in invoices/**, lib/sales/invoices.ts, the four dialogs or the credit form; the owner marker code only in generated/ and its measured homes', () => {
    const files = invoiceSurface();
    // The invoices route dir's 7 files (its stylesheet included) + lib/sales/invoices.ts + the two dialogs. Invoices F-2d adds
    // components/sales/VoidInvoiceDialog.tsx (R16-5 covers Void too: its owner rule, B′, is said after the click).
    // Credit family F-3c: invoices/[id]/CreditNotesSection.tsx joins the route dir (→ 12). Credit without a return:
    // invoices/[id]/credit/{page,CreditWithoutReturnPage,not-found}.tsx, its form and its dialog, whose owner rules are said in words (→ 17).
    expect(files.length).toBe(17);
    expect(viewerIdFiles(files)).toEqual([]);
    // Every allowed line is really there: a stale one is red.
    for (const [file, lines] of Object.entries(VIEWER_ID_LINES)) for (const [line, times] of lines) expect(files.find((f) => f.file === file)!.source.split(line).length - 1, line).toBe(times);
    expect(aliasFiles(files)).toEqual([]);
    expect(markerFiles([...ALL_SOURCES])).toEqual([]);
    // Not vacuous, and the homes exact: every listed home still names the marker (a stale entry is red).
    for (const home of MARKER_HOMES) expect(ALL_SOURCES.some((f) => f.file === home && f.source.includes(OWNER_MARKER)), home).toBe(true);
  });
  // Plant: compare the History value's id in the page → red (the test above).
  it('planted controls: a viewerId prop, the History value’s id, a paid_by.id comparison, the marker and an OWNER_MARKER import in a page are each caught', () => {
    const page = invoiceSurface().find((f) => f.file === 'app/(app)/invoices/[id]/InvoicePage.tsx')!;
    expect(viewerIdFiles([{ ...page, source: `${page.source}\nexport const p = { viewerId: 'x' };` }])).toEqual([page.file]);
    expect(viewerIdFiles([{ ...page, source: `${page.source}\nconst me = (history: PageHistory) => history.viewerId;` }])).toEqual([page.file]);
    expect(viewerIdFiles([{ ...page, source: `${page.source}\nconst mine = (i: Invoice, me: string) => i.paid_by?.id === me;` }])).toEqual([page.file]);
    expect(viewerIdFiles([{ ...page, source: `${page.source}\nconst mine = (r: SalesReturn, me: string) => r.recorded_by?.id === me;` }])).toEqual([page.file]);
    expect(markerFiles([{ ...page, source: `${page.source}\nconst owner = '${OWNER_MARKER}';` }])).toEqual([page.file]);
    expect(aliasFiles([{ ...page, source: `${page.source}\nimport { OWNER_MARKER } from '@/lib/api/roles';` }])).toEqual([page.file]);
    expect(aliasFiles([{ ...page, source: `${page.source}\nimport * as roles from "../../../lib/api/roles";` }])).toEqual([page.file]);
  });
});

// The copy keys 83, 84 and the F-2c members of 80 and 86, byte for byte, and the member lists exact (a withdrawn key —
// `ownRecordReason`, `paidOn`, `paidOnHint`, `paidBeforeIssue`, `paidInFuture`, `dismiss` — coming back is red).
describe('F-2c — the copy keys as UX wrote them', () => {
  it('RECORD_PAYMENT, REVERSE_PAYMENT, NOT_REVERSED and the page\'s two members', () => {
    // Credit family F-3e moved it (key 103 Revision 1, D-14's one box): the pay-past members joined; their bytes are pinned in
    // test/wired/invoice-pay-past.test.tsx. Key 103's parked member (`waitingAnyway`) stays out. FE-R32's four (`amountChanged`, `checking`,
    // `creditedSince`, `nothingToRecord`) are pinned in invoice-amount-due.test.tsx. FE-R46's (`ownReversed`, `reversedBefore`, `reversedSince`, `seeWhoReversed…`) in
    // invoice-reversed-since.test.tsx.
    expect(Object.keys(RECORD_PAYMENT).sort()).toEqual(['action', 'after', 'afterAnyway', 'afterUnpaidList', 'alreadyPaid', 'amountChanged', 'body', 'bodyRecord', 'bodyWhen', 'cancel', 'cantTell', 'checking', 'close', 'confirm', 'confirmAnyway', 'creditFirst', 'creditedInFull', 'creditedSince', 'decideFirst', 'interrupted', 'nothingToRecord', 'ownReversed', 'ownReversedOnly', 'paidByOther', 'payPastLabel', 'returnsChanged', 'returnsLoadFailed', 'returnsWaiting', 'returnsWaitingRoute', 'returnsWaitingRoutePassive', 'reversedBefore', 'reversedSince', 'seeWhoReversed', 'seeWhoReversedFromWindow', 'summaryAmount', 'summaryCustomer', 'tickRequired', 'title', 'tooMany', 'uncreditedReturn', 'voidedMeanwhile', 'waitingAnywayIntro', 'waitingConsequence', 'waitingDecision', 'waitingError', 'waitingHeading']);
    expect(Object.keys(REVERSE_PAYMENT).sort()).toEqual(['action', 'after', 'afterVoid', 'alreadyReversed', 'body', 'bodyFinal', 'bodyRecord', 'bodyVoid', 'cancel', 'cantTell', 'close', 'confirm', 'interrupted', 'notTheRecorder', 'ownPayment', 'paidAgain', 'paidAgainNotSent', 'reason', 'reasonHint', 'reasonRequired', 'title', 'voidedMeanwhile']);
    expect([RECORD_PAYMENT.summaryCustomer('C-001', 'Acme Ltd'), RECORD_PAYMENT.summaryAmount(renderMoney('1234.5000', 'GBP')), RECORD_PAYMENT.body, RECORD_PAYMENT.bodyWhen, RECORD_PAYMENT.bodyRecord]).toEqual(PAY_BODY);
    expect(`${RECORD_PAYMENT.after('INV-000001')} ${RECORD_PAYMENT.afterUnpaidList}`).toBe(PAY_AFTER);
    expect([RECORD_PAYMENT.alreadyPaid('INV-000001'), RECORD_PAYMENT.voidedMeanwhile('INV-000001'), RECORD_PAYMENT.creditedInFull('INV-000001'), RECORD_PAYMENT.uncreditedReturn('INV-000001', 'FUL-000003'), RECORD_PAYMENT.interrupted('INV-000001')]).toEqual([ALREADY_PAID, PAY_VOIDED, CREDITED, UNCREDITED, PAY_INTERRUPTED]);
    expect([RECORD_PAYMENT.action, RECORD_PAYMENT.confirm, RECORD_PAYMENT.cancel, RECORD_PAYMENT.close, RECORD_PAYMENT.title('INV-000001')]).toEqual(['Record payment', 'Record payment', 'Go back', 'Close', 'Record payment for INV-000001?']);
    expect([REVERSE_PAYMENT.body('INV-000001'), REVERSE_PAYMENT.bodyFinal, REVERSE_PAYMENT.bodyVoid('INV-000001'), REVERSE_PAYMENT.ownPayment, REVERSE_PAYMENT.bodyRecord]).toEqual(REV_BODY);
    expect(`${REVERSE_PAYMENT.after('INV-000001')} ${REVERSE_PAYMENT.afterVoid}`).toBe(REV_AFTER);
    expect([REVERSE_PAYMENT.alreadyReversed('INV-000001'), REVERSE_PAYMENT.notTheRecorder, REVERSE_PAYMENT.voidedMeanwhile('INV-000001'), REVERSE_PAYMENT.interrupted('INV-000001'), REVERSE_PAYMENT.reasonRequired]).toEqual([ALREADY_REVERSED, NOT_THE_RECORDER, REV_VOIDED, REV_INTERRUPTED, REASON_REQUIRED]);
    expect([REVERSE_PAYMENT.action, REVERSE_PAYMENT.confirm, REVERSE_PAYMENT.cancel, REVERSE_PAYMENT.close, REVERSE_PAYMENT.title('INV-000001'), REVERSE_PAYMENT.reason, REVERSE_PAYMENT.reasonHint]).toEqual(['Reverse payment', 'Reverse payment', 'Keep payment', 'Close', 'Reverse the payment on INV-000001?', 'Reason', 'Kept with the record of the reversal.']);
    expect([NOT_RECORDED, NOT_REVERSED]).toEqual(['Not recorded', 'Not reversed']);
    expect([INVOICE_PAGE.rereadFailed, INVOICE_PAGE.changedSinceLoaded('INV-000001')]).toEqual([REREAD_FAILED, CHANGED]);
  });
});
