import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }), usePathname: () => '/invoices/x' }));
import { InvoicePage } from '@/app/(app)/invoices/[id]/InvoicePage';
import { COULD_NOT_REACH, NOT_VOIDED, REFUSED_WITHOUT_MESSAGE, WENT_WRONG } from '@/copy/headings';
import { INVOICE_PAGE, VOID_INVOICE } from '@/copy/sales';
import type { Invoice } from '@/lib/api/sales';
import type { InvoiceLinesLoad } from '@/lib/sales/invoices';
import { json, page, problem, refused, renderWired, stubFetch, textsOf, type Recorded, type Reply } from './harness';

// Invoices F-2d — Void invoice on `/invoices/[id]` (f2-fe-lead-design.md D-8 as replaced by Revision 1 R-3; R-5's Void row and
// Focus; FA-2 one flag per operation; §9 tests 47, 48, 49′, 49b, 50 and R-7's 45c; f2-ux-copy.md key 85 as changed by R1-1,
// key 86, §4.1 with UX-2). The page is the real `InvoicePage` with the new `components/sales/VoidInvoiceDialog`; Void goes
// through the REAL `lib/sales/wired.ts` `invoiceVoid`, `loadInvoice` and the browser transport, over a stubbed fetch. The
// rules are `InvoiceVoiding.php`'s: the status guard `invoice.status_transition_is_legal`, 422 `/reason` `required`,
// `invoice.is_not_credited` (V2-R-17), `invoice.is_not_payment_reversed` (B′). Each test names its plant.

afterEach(() => {
  vi.unstubAllGlobals();
});

const ID = 'a7b2c3d4-0000-4000-8000-000000000001';
const VOID_URL = `/bff/api/invoices/${ID}/void`;
const GET_URL = `/bff/api/invoices/${ID}`;
const I: Invoice = {
  id: ID,
  invoice_number: 'INV-000001',
  status: 'issued',
  total_amount: '1234.5000',
  currency_code: 'GBP',
  issued_at: '2026-03-04T11:00:00Z',
  due_at: '2026-04-03T11:00:00Z',
  paid_at: null,
  paid_by: null,
  fulfilment: { id: 'e1b2c3d4-0000-4000-8000-000000000003', fulfilment_number: 'FUL-000003' },
  customer: { id: 'c0b2c3d4-0000-4000-8000-000000000009', code: 'C-001', name: 'Acme Ltd' },
  amount_credited: '0.0000',
  amount_due: '1234.5000',
  credited_in_full: false,
};
const inv = (over: Partial<Invoice> = {}): Invoice => ({ ...I, ...over });
const VOIDED = inv({ status: 'void', amount_due: '0.0000' });
const PAID = inv({ status: 'paid', paid_at: '2026-03-20T09:00:00Z', paid_by: { id: 'u', display_name: 'Fiona Finance' }, amount_due: '0.0000' });
const NO_LINES: InvoiceLinesLoad = { kind: 'ok', lines: [] };

// Key 85 (R1-1), byte for byte.
const TITLE = 'Void INV-000001?';
const BODY = 'INV-000001 will no longer bill C-001 — Acme Ltd, and nothing will be owed on it. FUL-000003 can then be invoiced again, under a new number.';
const BODY_FINAL = "Voiding can't be undone, and INV-000001's number isn't used again.";
const BODY_RECORD = "The app doesn't tell the customer: let them know yourself.";
const HINT = 'Kept with the record of the void.';
const REASON_REQUIRED = 'Enter a reason for voiding the invoice.';
const AFTER = 'INV-000001 was voided. Nothing is owed on it, and FUL-000003 can be invoiced again.';
const ALREADY = 'INV-000001 had already been voided elsewhere, so this press changed nothing.';
const PAID_MEANWHILE = "INV-000001 was marked paid meanwhile, so it can't be voided.";
const CREDITED = 'Credit notes have been issued against INV-000001, so it can no longer be voided. It can be corrected only with a further credit note.';
const ONLY_OWNER = 'A payment on INV-000001 was reversed, so only an owner can void it.';
const INTERRUPTED = "We can't tell whether INV-000001 was voided. Press Void invoice to try again: it won't be voided twice.";
const CHANGED = "INV-000001 changed since this page was loaded, so this wasn't done. Reload the page to see where it stands.";
const NOTE_VOID = "This invoice was voided. It no longer bills anything, and its number isn't used again.";
const STATUS_RULE = 'invoice.status_transition_is_legal';
const DECOY = 'SERVED-DECOY sentence never shown';

const show = (over: { invoice?: Partial<Invoice>; canVoid?: boolean; canPay?: boolean } = {}) =>
  renderWired(<InvoicePage invoice={inv(over.invoice)} lines={NO_LINES} canOpenItem canOpenCustomer canOpenShipment canVoid={over.canVoid ?? true} canPay={over.canPay ?? false} />);
const h1 = () => screen.getByRole('heading', { level: 1 });
const region = () => h1().closest('section')!.querySelector<HTMLElement>(':scope > [role="status"]')!;
const voidButton = () => screen.queryByRole('button', { name: VOID_INVOICE.action });
const dialog = () => screen.getByRole('dialog');
const inDialog = (name: string) => within(dialog()).getByRole('button', { name });
const dialogButtons = () => within(dialog()).getAllByRole('button').map((b) => b.textContent);
const reasonBox = () => within(dialog()).getByRole('textbox', { name: VOID_INVOICE.reason });
const chip = (label: string) => screen.queryByText(label, { selector: 'header span' });
const pathOf = (c: Recorded) => new URL(c.url, 'http://localhost').pathname;
const requests = (calls: Recorded[]) => calls.map((c) => `${c.method} ${pathOf(c)}`);
const lost: Reply = () => {
  throw new TypeError('Failed to fetch');
};

/** Opens the dialog, types the reason, presses its Void invoice. */
async function voidWith(u: ReturnType<typeof userEvent.setup>, reason = 'Raised in error') {
  await u.click(voidButton()!);
  if (reason !== '') await u.type(reasonBox(), reason);
  await u.click(inDialog(VOID_INVOICE.confirm));
}
/** Waits for a refusal inside the dialog: its heading takes focus. */
async function refusedWith(heading: string) {
  await waitFor(() => expect(within(dialog()).getByText(heading)).toHaveFocus());
}

describe('F-2d — where Void invoice is offered (test 47)', () => {
  // Plants: show Void on `paid` → red; show it on a credited-in-full invoice → red; hide it when `amount_credited` is not
  // zero (a copied V2-R-17) → red on the partly credited case; show it without `canVoid` → red.
  it('47 — a VoidInvoice holder sees it on an unpaid or overdue invoice not credited in full, partly credited included; never on paid, void or credited in full; never without canVoid', () => {
    const cases: [Partial<Invoice>, boolean, boolean][] = [
      [{}, true, true],
      [{ status: 'overdue' }, true, true],
      [{ amount_credited: '200.0000', amount_due: '1034.5000' }, true, true],
      [{ status: 'paid', paid_at: '2026-03-20T09:00:00Z', paid_by: { id: 'u', display_name: 'F' } }, true, false],
      [{ status: 'void', amount_due: '0.0000' }, true, false],
      [{ credited_in_full: true, amount_credited: '1234.5000', amount_due: '0.0000' }, true, false],
      [{ status: 'overdue', credited_in_full: true }, true, false],
      [{ status: 'something-new' }, true, false],
      [{}, false, false],
      [{ status: 'overdue' }, false, false],
    ];
    for (const [invoice, canVoid, want] of cases) {
      const { unmount } = show({ invoice, canVoid });
      expect(voidButton() !== null, JSON.stringify({ invoice, canVoid })).toBe(want);
      unmount();
    }
  });
});

describe('F-2d — the dialog and what it sends (test 48)', () => {
  it('48 — "Void {number}?", the three body sentences, Reason with its hint, focus on Keep invoice; never a bare "Cancel"; Keep invoice sends nothing', async () => {
    const calls = stubFetch([]);
    const u = userEvent.setup();
    show();
    await u.click(voidButton()!);
    expect(within(dialog()).getByRole('heading', { name: TITLE })).toBeInTheDocument();
    const paragraphs = [...dialog().querySelectorAll('p')].map((p) => p.textContent);
    expect(paragraphs).toEqual(expect.arrayContaining([BODY, BODY_FINAL, BODY_RECORD]));
    expect(paragraphs.indexOf(BODY)).toBeLessThan(paragraphs.indexOf(BODY_FINAL));
    expect(paragraphs.indexOf(BODY_FINAL)).toBeLessThan(paragraphs.indexOf(BODY_RECORD));
    expect(reasonBox()).toHaveAccessibleDescription(HINT);
    expect(inDialog(VOID_INVOICE.cancel)).toHaveFocus();
    expect(dialogButtons()).toEqual(['Keep invoice', 'Void invoice']);
    // No money in the dialog: the body names the invoice, the customer and the shipment only.
    expect(dialog().textContent).not.toMatch(/1234|1,234/);
    await u.click(inDialog(VOID_INVOICE.cancel));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls).toEqual([]);
  });

  // Plant: send `{}` (or the blank reason) instead of refusing it in the dialog → red (a request is recorded).
  it('48 — a blank or spaces-only reason is refused in the dialog with reasonRequired under the field, and nothing is sent', async () => {
    const calls = stubFetch([]);
    const u = userEvent.setup();
    show();
    await voidWith(u, '');
    expect(reasonBox()).toHaveAccessibleDescription(expect.stringContaining(REASON_REQUIRED));
    expect(reasonBox()).toHaveAttribute('aria-invalid', 'true');
    expect(reasonBox()).toHaveFocus();
    await u.type(reasonBox(), '   ');
    await u.click(inDialog(VOID_INVOICE.confirm));
    expect(within(dialog()).getByText(REASON_REQUIRED)).toBeInTheDocument();
    expect(calls).toEqual([]);
  });

  // Plant: trim or drop the reason, or send an Idempotency-Key → red.
  it('48 — the reason is sent as typed (spaces kept), as `{ reason }`, with no Idempotency-Key', async () => {
    const calls = stubFetch([json(200, VOIDED), json(200, VOIDED)]);
    const u = userEvent.setup();
    show();
    await voidWith(u, '  Raised in error ');
    await waitFor(() => expect(calls.length).toBe(2));
    expect(calls[0]!.method).toBe('POST');
    expect(pathOf(calls[0]!)).toBe(VOID_URL);
    expect(JSON.parse(calls[0]!.body!)).toEqual({ reason: '  Raised in error ' });
    expect(calls[0]!.headers.has('idempotency-key')).toBe(false);
  });
});

describe('F-2d — a 200 (test 50, R-5 Focus)', () => {
  // Plants: commit the 200 body without the re-read → red (requests); keep focus where the button was → red; leave Void shown → red.
  it('50 — the invoice is re-read; the page reads Void with noteVoid; Void invoice is gone; focus on the h1; "after" spoken once', async () => {
    const calls = stubFetch([json(200, VOIDED), json(200, VOIDED)]);
    const u = userEvent.setup();
    show();
    const spoken = textsOf(region());
    await voidWith(u);
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    spoken.stop();
    expect(requests(calls)).toEqual([`POST ${VOID_URL}`, `GET ${GET_URL}`]);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(h1()).toHaveFocus();
    expect(chip('Void')).toBeInTheDocument();
    expect(screen.getByText(NOTE_VOID)).toBeInTheDocument();
    expect(voidButton()).toBeNull();
    // A void invoice shows no Amount due (FA-3); 14b covers a non-zero one.
    expect([...document.querySelectorAll('dt')].map((d) => d.textContent)).not.toContain('Amount due');
    expect(spoken.texts.filter((t) => t !== '')).toEqual([AFTER]);
  });

  // Plant: drop the onRereadFailed call → red (no region error).
  it('50 — the re-read fails: the 200 body is shown, "after" is still spoken, and rereadFailed offers Retry, which reads again', async () => {
    const calls = stubFetch([json(200, VOIDED), problem(503, 'x'), json(200, VOIDED)]);
    const u = userEvent.setup();
    show();
    await voidWith(u);
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    expect(chip('Void')).toBeInTheDocument();
    expect(screen.getByText(INVOICE_PAGE.rereadFailed)).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.queryByText(INVOICE_PAGE.rereadFailed)).toBeNull());
    expect(requests(calls)).toEqual([`POST ${VOID_URL}`, `GET ${GET_URL}`, `GET ${GET_URL}`]);
  });
});

describe('F-2d — refusals by rule code, never the served words (test 49′)', () => {
  const decoyed = (rule: string, message: string) => problem(409, 'business-rule-violated', { rule, message, detail: DECOY });

  // Plant: render `is_not_credited`'s served "Issue a further credit note instead" → red.
  it('49′ — invoice.is_not_credited → credited, final (Close only); the served sentence is never shown; Close re-reads', async () => {
    const calls = stubFetch([decoyed('invoice.is_not_credited', 'Credit notes have been issued against this invoice, so it can no longer be voided. Issue a further credit note instead.'), json(200, inv({ amount_credited: '5.0000' })), json(200, page([]))]);
    const u = userEvent.setup();
    show();
    await voidWith(u);
    await refusedWith(NOT_VOIDED);
    expect(dialog()).toHaveTextContent(CREDITED);
    expect(document.body.textContent).not.toContain('Issue a further credit note instead');
    expect(document.body.textContent).not.toContain(DECOY);
    expect(dialogButtons()).toEqual(['Close']);
    await u.click(inDialog('Close'));
    // FE-R30: the re-read carries a new credited total, so the lines are read again.
    await waitFor(() => expect(requests(calls)).toEqual([`POST ${VOID_URL}`, `GET ${GET_URL}`, `GET ${GET_URL}/lines`]));
  });

  // Plant: render the served B′ sentence → red (the page's sentence carries the number).
  it('49′ — invoice.is_not_payment_reversed (B′) → onlyOwner with the number, final; the served sentence is never shown', async () => {
    stubFetch([decoyed('invoice.is_not_payment_reversed', 'A payment on this invoice was reversed, so only an owner can void it.')]);
    const u = userEvent.setup();
    show();
    await voidWith(u);
    await refusedWith(NOT_VOIDED);
    expect(dialog()).toHaveTextContent(ONLY_OWNER);
    expect(document.body.textContent).not.toContain('on this invoice was reversed');
    expect(dialogButtons()).toEqual(['Close']);
  });

  // Plant: map a paid re-read to alreadyVoided → red. FE-D1 (commit RED L-2 (d)): Close after a final refusal that removed the
  // opener lands focus on the h1, never on the body. Plant: no fallback focus in the dialog and no focusWasLost() move on the
  // page → red.
  it('49 — status 409, re-read paid: paidMeanwhile, final; the page shows the re-read (Paid, no Void); Close puts focus on the h1', async () => {
    stubFetch([refused(STATUS_RULE, DECOY), json(200, PAID), json(200, PAID)]);
    const u = userEvent.setup();
    show();
    await voidWith(u);
    await refusedWith(NOT_VOIDED);
    expect(dialog()).toHaveTextContent(PAID_MEANWHILE);
    expect(dialogButtons()).toEqual(['Close']);
    expect(chip('Paid')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(DECOY);
    await u.click(inDialog('Close'));
    await waitFor(() => expect(h1()).toHaveFocus());
    expect(voidButton()).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
  });

  it('49 — status 409, re-read void, no earlier lost answer: alreadyVoided, final; the page reads Void', async () => {
    stubFetch([refused(STATUS_RULE, DECOY), json(200, VOIDED)]);
    const u = userEvent.setup();
    show();
    await voidWith(u);
    await refusedWith(NOT_VOIDED);
    expect(dialog()).toHaveTextContent(ALREADY);
    expect(dialogButtons()).toEqual(['Close']);
    expect(chip('Void')).toBeInTheDocument();
  });

  it('49 — status 409, re-read still unpaid: refused without a message, NOT final; the typed reason stays', async () => {
    stubFetch([refused(STATUS_RULE, DECOY), json(200, I)]);
    const u = userEvent.setup();
    show();
    await voidWith(u, 'Typo');
    await refusedWith(NOT_VOIDED);
    expect(dialog()).toHaveTextContent(REFUSED_WITHOUT_MESSAGE);
    expect(dialogButtons()).toEqual(['Keep invoice', 'Void invoice']);
    expect(reasonBox()).toHaveValue('Typo');
  });

  // Commit RED L-1: F-2c's rule — no region error behind the dialog; Close re-reads. Plant: raise onRereadFailed on this
  // branch → red (the "null while open" check).
  it('49 — status 409 whose re-read fails: changedSinceLoaded, final; Close re-reads, and its failure shows rereadFailed', async () => {
    const calls = stubFetch([refused(STATUS_RULE, DECOY), problem(503, 'x'), problem(503, 'x')]);
    const u = userEvent.setup();
    show();
    await voidWith(u);
    await refusedWith(NOT_VOIDED);
    expect(dialog()).toHaveTextContent(CHANGED);
    expect(dialogButtons()).toEqual(['Close']);
    expect(screen.queryByText(INVOICE_PAGE.rereadFailed)).toBeNull();
    await u.click(inDialog('Close'));
    await waitFor(() => expect(screen.getByText(INVOICE_PAGE.rereadFailed)).toBeInTheDocument());
    expect(requests(calls)).toEqual([`POST ${VOID_URL}`, `GET ${GET_URL}`, `GET ${GET_URL}`]);
  });

  // Reconcile R-15. Plant: show the served "Say why the invoice is being voided." → red.
  it('49 — a served 422 at /reason shows reasonRequired under the field (no banner); the served sentence never shows', async () => {
    stubFetch([problem(422, 'validation-failed', { errors: [{ pointer: '/reason', code: 'required', message: 'Say why the invoice is being voided.' }] })]);
    const u = userEvent.setup();
    show();
    await voidWith(u);
    await waitFor(() => expect(reasonBox()).toHaveAccessibleDescription(expect.stringContaining(REASON_REQUIRED)));
    expect(document.body.textContent).not.toContain('Say why the invoice is being voided.');
    expect(within(dialog()).queryByText(NOT_VOIDED)).toBeNull();
    expect(dialogButtons()).toEqual(['Keep invoice', 'Void invoice']);
  });

  it('49 — contention shows its served sentence, not final; any other 409 says nothing of its own', async () => {
    stubFetch([refused('transaction.contention', 'Someone else was changing this at the same moment. Try again.'), refused('invoice.something_new', DECOY)]);
    const u = userEvent.setup();
    show();
    await voidWith(u);
    await refusedWith(NOT_VOIDED);
    expect(dialog()).toHaveTextContent('Someone else was changing this at the same moment. Try again.');
    expect(dialogButtons()).toEqual(['Keep invoice', 'Void invoice']);
    await u.click(inDialog(VOID_INVOICE.confirm));
    await waitFor(() => expect(dialog()).toHaveTextContent(REFUSED_WITHOUT_MESSAGE));
    expect(document.body.textContent).not.toContain(DECOY);
  });

  // Commit RED L-2 (c), on its own so nothing earlier is on screen. Plant: answer `reason-required` for every violations
  // answer in invoiceVoid → red.
  it('49 — a 422 not at /reason says nothing of its own: no field error, the action kept', async () => {
    stubFetch([problem(422, 'validation-failed', { errors: [{ pointer: '/other', code: 'x', message: DECOY }] })]);
    const u = userEvent.setup();
    show();
    await voidWith(u);
    await refusedWith(NOT_VOIDED);
    expect(dialog()).toHaveTextContent(REFUSED_WITHOUT_MESSAGE);
    expect(dialogButtons()).toEqual(['Keep invoice', 'Void invoice']);
    expect(reasonBox()).not.toHaveAttribute('aria-invalid');
    expect(document.body.textContent).not.toContain(DECOY);
  });

  it('49 — a 403 names "Void invoices" and keeps Void invoice; a 404 is changedSinceLoaded, final', async () => {
    stubFetch([problem(403, 'permission-denied'), problem(404, 'not-found')]);
    const u = userEvent.setup();
    show();
    await voidWith(u);
    await refusedWith(NOT_VOIDED);
    expect(within(dialog()).getByText('Void invoices', { selector: 'em' })).toBeInTheDocument();
    expect(dialogButtons()).toEqual(['Keep invoice', 'Void invoice']);
    await u.click(inDialog(VOID_INVOICE.confirm));
    await waitFor(() => expect(dialog()).toHaveTextContent(CHANGED));
    expect(dialogButtons()).toEqual(['Close']);
  });
});

describe('F-2d — a lost answer and the repeat press (test 49b, FA-2, R-5)', () => {
  // f2b-amend-red.md lesson: no state change on a signed-out answer. Plant: map session-ended to a refusal (or set the flag) → red.
  it('a signed-out answer changes nothing: no banner, no re-read, the reason kept, Void invoice still pressable', async () => {
    const calls = stubFetch([new Response(JSON.stringify({ type: 'urn:erp:bff:session-ended', title: 'x', status: 401 }), { status: 401, headers: { 'content-type': 'application/problem+json' } })]);
    const u = userEvent.setup();
    show();
    await voidWith(u, 'Typo');
    // Commit RED L-2 (a), (b): `Button` never sets `disabled`, so wait on `aria-busy`; the paragraph list is checked whole.
    await waitFor(() => expect(inDialog(VOID_INVOICE.confirm)).not.toHaveAttribute('aria-busy'));
    expect([...dialog().querySelectorAll('p')].map((p) => p.textContent)).toEqual([BODY, BODY_FINAL, BODY_RECORD]);
    expect(reasonBox()).not.toHaveAttribute('aria-invalid');
    for (const heading of [NOT_VOIDED, COULD_NOT_REACH, WENT_WRONG]) expect(within(dialog()).queryByText(heading)).toBeNull();
    expect(reasonBox()).toHaveValue('Typo');
    expect(requests(calls)).toEqual([`POST ${VOID_URL}`]);
  });

  it('a lost answer: COULD_NOT_REACH + interrupted; a 5xx: WENT_WRONG + interrupted; Void invoice stays, the reason stays, nothing is re-read', async () => {
    const calls = stubFetch([lost, problem(503, 'x')]);
    const u = userEvent.setup();
    show();
    await voidWith(u, 'Typo');
    await refusedWith(COULD_NOT_REACH);
    expect(dialog()).toHaveTextContent(INTERRUPTED);
    expect(reasonBox()).toHaveValue('Typo');
    await u.click(inDialog(VOID_INVOICE.confirm));
    await refusedWith(WENT_WRONG);
    expect(dialog()).toHaveTextContent(INTERRUPTED);
    expect(dialogButtons()).toEqual(['Keep invoice', 'Void invoice']);
    expect(requests(calls)).toEqual([`POST ${VOID_URL}`, `POST ${VOID_URL}`]);
  });

  // Plant: no flag (treat a void re-read as "already voided" always) → red.
  it('49b — interrupted, then a status 409 whose re-read reads void: closes as a success, "after" spoken, focus h1, no banner', async () => {
    const calls = stubFetch([lost, refused(STATUS_RULE, DECOY), json(200, VOIDED)]);
    const u = userEvent.setup();
    show();
    await voidWith(u);
    await refusedWith(COULD_NOT_REACH);
    await u.click(inDialog(VOID_INVOICE.confirm));
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(h1()).toHaveFocus();
    expect(screen.queryByText(ALREADY)).toBeNull();
    expect(chip('Void')).toBeInTheDocument();
    expect(requests(calls)).toEqual([`POST ${VOID_URL}`, `POST ${VOID_URL}`, `GET ${GET_URL}`]);
  });

  // Plant: hold the flag in the dialog (lost with its unmount) → red.
  it('49b — the flag is the page’s: interrupted, Keep invoice whose re-read fails, a reopened dialog; the repeat press still closes as a success', async () => {
    const calls = stubFetch([lost, problem(503, 'x'), refused(STATUS_RULE, DECOY), json(200, VOIDED)]);
    const u = userEvent.setup();
    show();
    await voidWith(u);
    await refusedWith(COULD_NOT_REACH);
    await u.click(inDialog(VOID_INVOICE.cancel));
    await waitFor(() => expect(screen.getByText(INVOICE_PAGE.rereadFailed)).toBeInTheDocument());
    await voidWith(u);
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    expect(requests(calls)).toEqual([`POST ${VOID_URL}`, `GET ${GET_URL}`, `POST ${VOID_URL}`, `GET ${GET_URL}`]);
  });

  // FA-2 / UX §4.1: only a reading whose status is no longer Void's source status (issued / overdue) clears the flag; a
  // re-read still unpaid keeps it. Plant: clear the flag on every later commit (the S-5 rule) → red.
  it('FA-2 — interrupted, Keep invoice whose re-read is still unpaid: the flag stays, so a later void re-read closes as a success', async () => {
    const calls = stubFetch([lost, json(200, I), refused(STATUS_RULE, DECOY), json(200, VOIDED)]);
    const u = userEvent.setup();
    show();
    await voidWith(u);
    await refusedWith(COULD_NOT_REACH);
    await u.click(inDialog(VOID_INVOICE.cancel));
    await waitFor(() => expect(calls).toHaveLength(2));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await voidWith(u);
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    expect(screen.queryByText(ALREADY)).toBeNull();
  });

  // FE-R42: a definite answer is one the server gives after its status check, such as a refused reason; an unknown refusal isn't one.
  // Plant: keep the flag after a definite answer → red (the second refusal would close as a success).
  it('a definite answer clears the flag: interrupted, then a refused reason, then a void re-read says alreadyVoided', async () => {
    stubFetch([lost, problem(422, 'validation-failed', { errors: [{ pointer: '/reason', code: 'required', message: DECOY }] }), refused(STATUS_RULE, DECOY), json(200, VOIDED)]);
    const u = userEvent.setup();
    show();
    await voidWith(u);
    await refusedWith(COULD_NOT_REACH);
    await u.click(inDialog(VOID_INVOICE.confirm));
    await waitFor(() => expect(within(dialog()).getByText(REASON_REQUIRED)).toBeInTheDocument());
    await u.click(inDialog(VOID_INVOICE.confirm));
    await waitFor(() => expect(dialog()).toHaveTextContent(ALREADY));
    expect(dialogButtons()).toEqual(['Close']);
  });
});

// FA-4 test 45d (FA-2: one flag per operation; carried from F-2c, its D-3): Record payment's lost answer sets Record's flag
// only, so a later Void whose status refusal re-reads `void` says alreadyVoided, never Void's success. Plant: read Record's
// flag (or one shared flag) as Void's `prior` → red (the press would close as a success).
describe('45d — Record’s interrupted flag never turns a Void refusal into a success', () => {
  it('45d — Record payment lost, Go back (still unpaid), then Void: a status 409 whose re-read is void says alreadyVoided, final', async () => {
    const calls = stubFetch([json(200, I), lost, json(200, I), refused(STATUS_RULE, DECOY), json(200, VOIDED)]);
    const u = userEvent.setup();
    show({ canPay: true });
    await u.click(screen.getByRole('button', { name: 'Record payment' }));
    await screen.findByRole('dialog');
    await u.click(inDialog('Record payment'));
    await waitFor(() => expect(within(dialog()).getByText(COULD_NOT_REACH)).toHaveFocus());
    await u.click(inDialog('Go back'));
    await waitFor(() => expect(calls).toHaveLength(3));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await voidWith(u);
    await refusedWith(NOT_VOIDED);
    expect(dialog()).toHaveTextContent(ALREADY);
    expect(dialogButtons()).toEqual(['Close']);
    expect(document.body.textContent).not.toContain(AFTER);
    expect(requests(calls)).toEqual([`GET ${GET_URL}`, `POST /bff/api/invoices/${ID}/payment`, `GET ${GET_URL}`, `POST ${VOID_URL}`, `GET ${GET_URL}`]);
  });
});

// R-7 test 45c (R16-5) for Void lives with F-2c's in invoice-payment.test.tsx, whose scan now also reads VoidInvoiceDialog.tsx.

// Key 85 and 86's Void members, the member list exact: a withdrawn key (`creditedReason`, R1-1) coming back is red.
describe('F-2d — the copy keys as UX wrote them', () => {
  it('VOID_INVOICE and NOT_VOIDED', () => {
    expect(Object.keys(VOID_INVOICE).sort()).toEqual(['action', 'after', 'alreadyVoided', 'body', 'bodyFinal', 'bodyRecord', 'cancel', 'cantTell', 'close', 'confirm', 'credited', 'interrupted', 'onlyOwner', 'paidMeanwhile', 'reason', 'reasonHint', 'reasonRequired', 'title']);
    expect([VOID_INVOICE.action, VOID_INVOICE.confirm, VOID_INVOICE.cancel, VOID_INVOICE.close, VOID_INVOICE.reason, VOID_INVOICE.reasonHint, VOID_INVOICE.reasonRequired]).toEqual(['Void invoice', 'Void invoice', 'Keep invoice', 'Close', 'Reason', HINT, REASON_REQUIRED]);
    expect([VOID_INVOICE.title('INV-000001'), VOID_INVOICE.body('INV-000001', 'C-001', 'Acme Ltd', 'FUL-000003'), VOID_INVOICE.bodyFinal('INV-000001'), VOID_INVOICE.bodyRecord]).toEqual([TITLE, BODY, BODY_FINAL, BODY_RECORD]);
    expect([VOID_INVOICE.after('INV-000001', 'FUL-000003'), VOID_INVOICE.alreadyVoided('INV-000001'), VOID_INVOICE.paidMeanwhile('INV-000001'), VOID_INVOICE.credited('INV-000001'), VOID_INVOICE.onlyOwner('INV-000001'), VOID_INVOICE.interrupted('INV-000001')]).toEqual([AFTER, ALREADY, PAID_MEANWHILE, CREDITED, ONLY_OWNER, INTERRUPTED]);
    expect(NOT_VOIDED).toBe('Not voided');
  });
});
