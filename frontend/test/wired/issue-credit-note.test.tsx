import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: nav.push, replace: nav.replace, refresh: nav.refresh }), usePathname: () => '/sales-returns/x' }));
import { takeArrivalMessage } from '@/app/(app)/arrivalMessage';
import { ReturnPage } from '@/app/(app)/sales-returns/[id]/ReturnPage';
import { NOT_ISSUED, WENT_WRONG } from '@/copy/headings';
import { ISSUE_CREDIT_NOTE, RETURN_CREDIT_NOTES, SALES_RETURN_PAGE } from '@/copy/sales';
import type { SalesReturn } from '@/lib/api/sales';
import type { ReturnCreditNotesLoad } from '@/lib/sales/returns';
import { held, json, later, problem, refused, renderWired, shownText, stubFetch, type Recorded, type Reply } from './harness';

// Credit family F-3d, Issue credit note on the return page (f3-fe-lead-design.md R-6 as amended by FP-2, FP-5, FP-10, FP-12, BN-2;
// §9 tests 37′, 37b, 41–44, 44b; UX key 100 with R1-1, RF-3, FC-2). Every fixture is servable (R-9) unless named defensive.

afterEach(() => vi.unstubAllGlobals());
beforeEach(() => nav.push.mockReset());

const RETURN = 'a7b2c3d4-0000-4000-8000-000000000001';
const STAMP = 'a1000000-0000-4000-8000-000000000001';
const TARGET = 'a1000000-0000-4000-8000-000000000002';
const CN = 'c9b2c3d4-0000-4000-8000-000000000007';
const OLD_CN = 'c9b2c3d4-0000-4000-8000-000000000001';
const FL1 = 'f1000000-0000-4000-8000-000000000001';
const FL2 = 'f1000000-0000-4000-8000-000000000002';
const ITEM = 'c1b2c3d4-0000-4000-8000-000000000001';

const line = (id: string, fl: string, n: number, creditable: string) => ({
  id,
  fulfilment_line: { id: fl, sales_order_line: { id: `sol-${n}`, line_number: n }, inventory_item: { id: ITEM, sku: 'SKU-1', name: 'Bolt' }, storage_location: { id: 'b1', code: 'A-01' } },
  inventory_item: { id: ITEM, sku: 'SKU-1', name: 'Bolt' },
  quantity: '5.000000',
  storage_location: { id: 'b1', code: 'A-01' },
  quantity_credited: '1.500000',
  unit_of_measure_code: 'KG',
  quantity_creditable: creditable,
  quantity_covered_by_adjustment: '0.000000',
  adjustment_decisions: [],
});
const R: SalesReturn = {
  id: RETURN,
  sales_return_number: 'RET-000004',
  reason: 'defective',
  returned_at: '2026-03-05T00:00:00Z',
  fulfilment: { id: 'e1b2c3d4-0000-4000-8000-000000000003', fulfilment_number: 'FUL-000003' },
  invoice: { id: STAMP, invoice_number: 'INV-000001' },
  credit_target: { id: TARGET, invoice_number: 'INV-000002' },
  deducts: false,
  credit_blocked_by_payment: false,
  adjustment_decision_owed: false,
  recorded_by: { id: 'u', display_name: 'U' },
  created_at: '2026-03-05T00:00:00Z',
  // Line 2: a zero-price line, served remainder 0.000000 (FP-2): never listed, never sent.
  lines: [line('l1', FL1, 1, '3.500000'), line('l2', FL2, 2, '0.000000')],
};
const NOTES: ReturnCreditNotesLoad = { kind: 'ok', items: [{ id: OLD_CN, number: 'CN-000001', reason: 'goods_returned', issuedAt: '2026-03-06T09:00:00Z' }], nextCursor: null, previousCursor: null, tenantHasRows: true };
const NOTE = { id: CN, credit_note_number: 'CN-000007', reason: 'goods_returned', invoice: { id: TARGET, invoice_number: 'INV-000002' }, sales_return: { id: RETURN, sales_return_number: 'RET-000004' }, currency_code: 'XTS', total_amount: '987.6543', issued_at: '2026-03-07T09:00:00Z', issued_by: { id: 'u', display_name: 'U' }, lines: [] };
const OLD_NOTE = { ...NOTE, id: OLD_CN, credit_note_number: 'CN-000001' };
const listed = (...items: unknown[]) => json(200, { items, next_cursor: null, previous_cursor: null, tenant_has_rows: true });

const show = (over: { salesReturn?: SalesReturn; canIssueCredit?: boolean; canOpenCreditNote?: boolean; creditNotes?: ReturnCreditNotesLoad | null; canOpenItem?: boolean } = {}) =>
  renderWired(
    <ReturnPage
      salesReturn={over.salesReturn ?? R}
      canOpenItem={over.canOpenItem ?? true}
      canOpenShipment
      canOpenInvoice
      creditNotes={over.creditNotes === undefined ? NOTES : over.creditNotes}
      canOpenCreditNote={over.canOpenCreditNote ?? true}
      canIssueCredit={over.canIssueCredit ?? true}
    />,
  );
const issueButton = () => screen.queryByRole('button', { name: ISSUE_CREDIT_NOTE.action });
const writes = (calls: Recorded[]) => calls.filter((c) => c.method === 'POST');
const paragraphs = () => [...document.querySelectorAll('p')].map((p) => p.textContent);
/** The Credit notes section (F-3c), found from its heading. */
const notesSection = () => screen.getByRole('heading', { level: 2, name: RETURN_CREDIT_NOTES.heading }).closest('section')!;
/** What a request is, from its path: the press, the return, or this return's credit notes (read together after a Close, FE-R31). */
const keyOf = (c: Recorded): 'press' | 'return' | 'notes' | 'other' => {
  const u = new URL(c.url, 'http://localhost');
  if (c.method === 'POST') return 'press';
  if (u.pathname === `/bff/api/sales-returns/${RETURN}`) return 'return';
  return u.pathname === '/bff/api/credit-notes' && u.searchParams.get('sales_return_id') === RETURN ? 'notes' : 'other';
};
/** Answers each path from its own queue, in order; a request with nothing queued answers 500 and is recorded. */
const serve = (routes: { press: Reply[]; return?: Reply[]; notes?: Reply[] }): Recorded[] => {
  const left = { press: [...routes.press], return: [...(routes.return ?? [])], notes: [...(routes.notes ?? [])], other: [] as Reply[] };
  const answer: Reply = (req) => {
    const next = left[keyOf(req)].shift() ?? json(500, { unexpected: req.url });
    return typeof next === 'function' ? next(req) : next;
  };
  return stubFetch(Array.from({ length: 40 }, () => answer));
};
const count = (calls: Recorded[], key: 'press' | 'return' | 'notes') => calls.filter((c) => keyOf(c) === key).length;
/** Lets every pending effect, microtask and short timer run, so a read or a render that would happen has happened. */
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const openAndConfirm = async () => {
  await userEvent.click(issueButton()!);
  const dialog = await screen.findByRole('dialog');
  await userEvent.click(within(dialog).getByRole('button', { name: ISSUE_CREDIT_NOTE.confirm }));
  return dialog;
};

describe('F-3d tests 37′, 37b, 44b — whether and how Issue shows', () => {
  // 37b plant: omit noteOwedPassive for a seat without canIssueCredit → red. 37′ plant: render Issue without canIssueCredit → red.
  it('Credit owed: noteOwed then Issue for canIssueCredit; noteOwed then noteOwedPassive (no Issue) otherwise', () => {
    const a = show();
    expect(paragraphs()).toContain(SALES_RETURN_PAGE.noteOwed('INV-000002'));
    expect(paragraphs()).not.toContain(SALES_RETURN_PAGE.noteOwedPassive);
    expect(issueButton()).not.toBeNull();
    expect(issueButton()!.getAttribute('aria-disabled')).toBeNull();
    a.unmount();
    show({ canIssueCredit: false });
    expect(paragraphs()).toEqual(expect.arrayContaining([SALES_RETURN_PAGE.noteOwed('INV-000002'), SALES_RETURN_PAGE.noteOwedPassive]));
    expect(issueButton()).toBeNull();
  });

  // Plant: ask canIssueCredit alone → red: neither the button nor the sentence would show.
  it('a return that doesn’t say what is left to credit (invoices can no longer be seen): no Issue, and nothing claimed about it', () => {
    const unsaid = { ...R, lines: R.lines.map((l) => ({ ...l, quantity_creditable: undefined })) } as unknown as SalesReturn;
    show({ salesReturn: unsaid, canIssueCredit: true });
    expect(issueButton()).toBeNull();
    expect(paragraphs()).toEqual(expect.arrayContaining([SALES_RETURN_PAGE.noteOwed('INV-000002'), SALES_RETURN_PAGE.noteOwedPassive]));
    expect(document.body.textContent).not.toContain('Nothing is left to credit');
  });

  // 37′ plant: render Issue on {credit_target: null, credit_blocked_by_payment: true} → red.
  it('a payment-blocked return shows noteBlocked and no Issue', () => {
    show({ salesReturn: { ...R, credit_target: null, credit_blocked_by_payment: true } });
    expect(paragraphs()).toContain(SALES_RETURN_PAGE.noteBlocked);
    expect(issueButton()).toBeNull();
  });

  // 44b plants: render Issue enabled while a decision is owed → red; give it the served 8c sentence → red.
  it('decision owed with a credit target: Issue is aria-disabled and described by decisionOwedReason; a press opens nothing', async () => {
    show({ salesReturn: { ...R, adjustment_decision_owed: true } });
    const b = issueButton()!;
    expect(b.getAttribute('aria-disabled')).toBe('true');
    const describedBy = b.getAttribute('aria-describedby')!.split(' ');
    const reason = describedBy.map((id) => document.getElementById(id)?.textContent).find(Boolean);
    expect(reason).toBe(SALES_RETURN_PAGE.decisionOwedReason('RET-000004'));
    await userEvent.click(b);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('F-3d tests 38, 44 — the confirm and the exact request', () => {
  // 44 plants: send before confirm → red; show an amount → red. 38 plants: post to the stamp → red; send the zero line → red.
  it('the confirm names the return and the target invoice, lists only credited lines as quantity + served unit, shows no amount, sends nothing until confirm', async () => {
    const calls = stubFetch([json(201, NOTE)]);
    show();
    await userEvent.click(issueButton()!);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: ISSUE_CREDIT_NOTE.title('RET-000004') })).toBeTruthy();
    expect(dialog.textContent).toContain(ISSUE_CREDIT_NOTE.summaryInvoice('INV-000002'));
    expect(dialog.textContent).toContain("Once a credit note is issued, INV-000002 can't be voided.");
    const items = dialog.querySelectorAll('[data-credit-line]');
    expect(items).toHaveLength(1);
    expect(shownText(items[0]!)).toBe(`${ISSUE_CREDIT_NOTE.linePrefix(1, 'SKU-1 — Bolt')}3.5 KG`);
    expect(dialog.textContent).not.toMatch(/987|XTS|£|\$/);
    expect(writes(calls)).toHaveLength(0);
    await userEvent.click(within(dialog).getByRole('button', { name: ISSUE_CREDIT_NOTE.confirm }));
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    const w = writes(calls)[0]!;
    expect(w.url).toContain(`/invoices/${TARGET}/credit-notes`);
    expect(JSON.parse(w.body!)).toEqual({ reason: 'goods_returned', sales_return_id: RETURN, lines: [{ fulfilment_line_id: FL1, quantity: '3.500000' }] });
    expect(w.headers.get('idempotency-key')).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('F-3d tests 41–43 — after the press', () => {
  // 41 plant: stay for a CREDIT_NOTE_GATES holder → red.
  it('201 → the new credit note’s page, with the arrival sentence (numbers only)', async () => {
    stubFetch([json(201, NOTE)]);
    show();
    await openAndConfirm();
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith(`/credit-notes/${CN}`));
    expect(takeArrivalMessage(`/credit-notes/${CN}`)).toBe(ISSUE_CREDIT_NOTE.issuedArrival('CN-000007', 'INV-000002'));
  });

  it('201 without CREDIT_NOTE_GATES: stays, says issuedStayed, and re-reads the return', async () => {
    const calls = serve({ press: [json(201, NOTE)], return: [json(200, { ...R, credit_target: null, lines: R.lines.map((l) => ({ ...l, quantity_creditable: '0.000000' })) })], notes: [listed(NOTE, OLD_NOTE)] });
    show({ canOpenCreditNote: false });
    await openAndConfirm();
    await waitFor(() => expect(paragraphs()).toContain(ISSUE_CREDIT_NOTE.issuedStayed('CN-000007')));
    expect(nav.push).not.toHaveBeenCalled();
    await waitFor(() => expect(calls.some((c) => c.method === 'GET' && c.url.includes(`/sales-returns/${RETURN}`))).toBe(true));
    await waitFor(() => expect(issueButton()).toBeNull());
  });

  // 42 plant: the served sentence or a generic sentence for is_not_paid → red. M-1 (commit RED) plant: drop the re-read's
  // `focusWasLost` line → red (the re-read removes the focused Issue button, so focus would fall to <body>).
  it('409 invoice.is_not_paid: paidNoCredit and a link to the target invoice, never the served sentence; final; after Close the re-read moves focus to the h1', async () => {
    // The re-read lands after the dialog has handed focus back to Issue (`later`), as on a real network; landing at once, the
    // Dialog's fallback would hide the defect.
    serve({ press: [refused('invoice.is_not_paid', "This invoice has been paid, so it can't be credited.")], return: [later(60, () => json(200, { ...R, credit_target: null, credit_blocked_by_payment: true }))], notes: [listed(OLD_NOTE)] });
    show();
    const dialog = await openAndConfirm();
    await waitFor(() => expect(within(dialog).getByText(NOT_ISSUED, { selector: 'p' })).toBeTruthy());
    expect(dialog.textContent).toContain(ISSUE_CREDIT_NOTE.paidNoCredit('INV-000002'));
    expect(dialog.textContent).not.toContain('This invoice has been paid');
    expect(within(dialog).getByRole('link', { name: ISSUE_CREDIT_NOTE.goToInvoice('INV-000002') }).getAttribute('href')).toBe(`/invoices/${TARGET}`);
    expect(within(dialog).queryByRole('button', { name: ISSUE_CREDIT_NOTE.confirm })).toBeNull();
    await userEvent.click(within(dialog).getByRole('button', { name: ISSUE_CREDIT_NOTE.close }));
    await waitFor(() => expect(issueButton()).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
  });

  // 42 plant: no re-read after a changed-meanwhile refusal → red.
  it('409 quantity_within_returned: changedSinceLoaded; the return is re-read when the dialog closes', async () => {
    const calls = serve({ press: [refused('credit_note.quantity_within_returned', 'Line 0: 3 …')], return: [json(200, R)], notes: [listed(OLD_NOTE)] });
    show();
    const dialog = await openAndConfirm();
    await waitFor(() => expect(dialog.textContent).toContain(ISSUE_CREDIT_NOTE.changedSinceLoaded('RET-000004')));
    expect(dialog.textContent).not.toContain('Line 0');
    await userEvent.click(within(dialog).getByRole('button', { name: ISSUE_CREDIT_NOTE.close }));
    await waitFor(() => expect(calls.some((c) => c.method === 'GET' && c.url.includes(`/sales-returns/${RETURN}`))).toBe(true));
  });

  // 43 plants: claim a note issued when the re-read shows only an older one → red; read without the permission → red.
  it('a lost answer: a NEW note in the re-read closes as issuedMeanwhile; only the old one → noneYetAfterLoss, Issue kept', async () => {
    const a = stubFetch([new Response(null, { status: 502 }), listed(OLD_NOTE)]);
    const first = show();
    let dialog = await openAndConfirm();
    await waitFor(() => expect(dialog.textContent).toContain(ISSUE_CREDIT_NOTE.noneYetAfterLoss));
    expect(within(dialog).getByRole('button', { name: ISSUE_CREDIT_NOTE.confirm })).toBeTruthy();
    expect(a.some((c) => c.url.includes(`sales_return_id=${RETURN}`))).toBe(true);
    first.unmount();
    vi.unstubAllGlobals();
    stubFetch([new Response(null, { status: 502 }), listed(NOTE, OLD_NOTE), json(200, R)]);
    show();
    dialog = await openAndConfirm();
    await waitFor(() => expect(paragraphs().join(' ')).toContain(ISSUE_CREDIT_NOTE.issuedMeanwhile('CN-000007')));
    // M-2 (commit RED): the Credit notes section below the sentence lists the note too. Plant: drop the setSection call → red.
    expect(within(notesSection()).getByRole('link', { name: 'CN-000007' })).toBeTruthy();
  });

  // D-3 (role confirm) / L-1 (commit RED): a 409 idempotency-key-conflict names only a note the page had not already listed.
  // Plant: restore `x.notes.items[0]` in the earlier-issued arm → red.
  it('409 idempotency-key-conflict: a re-read with only the known note → changedSinceLoaded, never issuedMeanwhile; with a NEW note → closes as issuedMeanwhile', async () => {
    const first = show();
    stubFetch([problem(409, 'idempotency-key-conflict'), listed(OLD_NOTE)]);
    let dialog = await openAndConfirm();
    await waitFor(() => expect(dialog.textContent).toContain(ISSUE_CREDIT_NOTE.changedSinceLoaded('RET-000004')));
    expect(paragraphs().join(' ')).not.toContain(ISSUE_CREDIT_NOTE.issuedMeanwhile('CN-000001'));
    expect(within(dialog).queryByRole('button', { name: ISSUE_CREDIT_NOTE.confirm })).toBeNull();
    first.unmount();
    vi.unstubAllGlobals();
    stubFetch([problem(409, 'idempotency-key-conflict'), listed(NOTE, OLD_NOTE), json(200, R)]);
    show();
    dialog = await openAndConfirm();
    await waitFor(() => expect(paragraphs().join(' ')).toContain(ISSUE_CREDIT_NOTE.issuedMeanwhile('CN-000007')));
    expect(screen.queryByRole('dialog')).toBeNull();
    // The Credit notes section lists the note here too. Plant: drop `earlier-issued` from the setSection condition → red.
    expect(within(notesSection()).getByRole('link', { name: 'CN-000007' })).toBeTruthy();
  });

  // A conflict proves an earlier press from this page went through, so with the section never loaded the newest note is named.
  // Plant: `known.current !== null ? x.notes.items.find((n) => !known.current.has(n.id)) : undefined` in the earlier-issued arm → red.
  it('409 idempotency-key-conflict with the Credit notes section never loaded: names the newest note', async () => {
    stubFetch([problem(409, 'idempotency-key-conflict'), listed(NOTE, OLD_NOTE), json(200, R)]);
    show({ creditNotes: { kind: 'server-error' } });
    await openAndConfirm();
    await waitFor(() => expect(paragraphs().join(' ')).toContain(ISSUE_CREDIT_NOTE.issuedMeanwhile('CN-000007')));
  });

  it('a lost answer without ListCreditNotes reads nothing more and says unknownAfterLoss', async () => {
    const calls = stubFetch([new Response(null, { status: 502 })]);
    show({ creditNotes: null });
    const dialog = await openAndConfirm();
    await waitFor(() => expect(dialog.textContent).toContain(ISSUE_CREDIT_NOTE.unknownAfterLoss));
    expect(calls.filter((c) => c.method === 'GET')).toHaveLength(0);
    expect(within(dialog).getByText(WENT_WRONG, { selector: 'p' })).toBeTruthy();
  });
});

// FE-R31 (invoice-line-unit-design.md COMMIT A2 as amended by invoice-rev2-red.md and
// invoice-fixes-commit-red.md; tests R-1…R-14): the page must not say no credit note exists above a return someone else has just credited, nor take their note for this person's own.
describe('FE-R31 — the return and its credit notes are read again together', () => {
  const EMPTY: ReturnCreditNotesLoad = { kind: 'ok', items: [], nextCursor: null, previousCursor: null, tenantHasRows: true };
  /** As served once someone has credited all of it. */
  const CREDITED: SalesReturn = { ...R, credit_target: null, lines: R.lines.map((l) => ({ ...l, quantity_creditable: '0.000000' })) };
  /** As served once someone has credited part of it: Issue is still offered. */
  const PARTLY: SalesReturn = { ...R, lines: [line('l1', FL1, 1, '2.000000'), line('l2', FL2, 2, '0.000000')] };
  const changed = () => refused('credit_note.quantity_within_returned', 'Line 0: 3 …');
  const lost = () => new Response(null, { status: 502 });
  const press = async (name: string) => {
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name }));
  };
  const closeDialog = async (name: string = ISSUE_CREDIT_NOTE.close) => {
    await waitFor(() => expect(within(screen.getByRole('dialog')).getByRole('button', { name })).toBeInTheDocument());
    await press(name);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  };
  const listsNew = () => within(notesSection()).queryByText('CN-000007') !== null;

  // Mutations: drop `setSection` in `reread` → every row red; drop one result's `rereadOnClose` → that row red
  // (`changed` and `not found` share one line, so both rows go red).
  it.each<[string, () => Reply, Reply[]]>([
    ['changed', changed, []],
    ['paid', () => refused('invoice.is_not_paid', 'x'), []],
    ['not found', () => problem(404, 'not-found'), []],
    ['decision owed', () => refused('credit_note.adjustment_decision_owed', 'x'), []],
    ['an earlier press of this key, whose own notes read failed', () => problem(409, 'idempotency-key-conflict'), [json(503, {})]],
  ])('R-1 %s → Close: the new note is listed, and the empty sentence is gone', async (_name, answer, notesBefore) => {
    serve({ press: [answer()], return: [json(200, CREDITED)], notes: [...notesBefore, listed(NOTE)] });
    show({ creditNotes: EMPTY });
    expect(within(notesSection()).getByText(RETURN_CREDIT_NOTES.empty)).toBeInTheDocument();
    await openAndConfirm();
    await closeDialog();
    await waitFor(() => expect(listsNew()).toBe(true));
    expect(within(notesSection()).queryByText(RETURN_CREDIT_NOTES.empty)).toBeNull();
    expect(issueButton()).toBeNull();
  });

  // Mutation: keep the old list on failure → red.
  it('R-2 the notes read fails: the section says so with Retry, no old row, the new return shown', async () => {
    serve({ press: [changed()], return: [json(200, CREDITED)], notes: [json(503, {})] });
    show();
    await openAndConfirm();
    await closeDialog();
    await waitFor(() => expect(within(notesSection()).getByText(RETURN_CREDIT_NOTES.loadFailed)).toBeInTheDocument());
    expect(within(notesSection()).getByRole('button', { name: /Retry/ })).toBeInTheDocument();
    expect(within(notesSection()).queryByText('CN-000001')).toBeNull();
    expect(issueButton()).toBeNull();
  });

  // Mutation: commit the return first → red.
  it('R-3 the notes still being read: neither the return nor the list changes until both have answered', async () => {
    const notes = held();
    const calls = serve({ press: [changed()], return: [json(200, CREDITED)], notes: [notes.reply] });
    show();
    await openAndConfirm();
    await closeDialog();
    await waitFor(() => expect([count(calls, 'return'), count(calls, 'notes')]).toEqual([1, 1]));
    await settle();
    expect(issueButton()).not.toBeNull();
    expect(listsNew()).toBe(false);
    notes.release(listed(NOTE, OLD_NOTE));
    await waitFor(() => expect(listsNew()).toBe(true));
    expect(issueButton()).toBeNull();
  });

  // Mutation: return early when the return failed → red.
  it('R-4 the return read fails: the new note is listed, and the return stays as it was', async () => {
    serve({ press: [changed()], return: [json(503, {})], notes: [listed(NOTE, OLD_NOTE)] });
    show();
    await openAndConfirm();
    await closeDialog();
    await waitFor(() => expect(listsNew()).toBe(true));
    expect(issueButton()).not.toBeNull();
    expect(paragraphs()).toContain(SALES_RETURN_PAGE.noteOwed('INV-000002'));
  });

  // Mutation: freeze `known` → red (someone else's note is taken for this person's).
  it('R-5 someone else’s partial credit, seen at Close; Issue again, answer lost, the same list → noneYetAfterLoss, never issuedMeanwhile', async () => {
    serve({ press: [changed(), lost()], return: [json(200, PARTLY)], notes: [listed(NOTE, OLD_NOTE), listed(NOTE, OLD_NOTE)] });
    show();
    await openAndConfirm();
    await closeDialog();
    await waitFor(() => expect(listsNew()).toBe(true));
    const dialog = await openAndConfirm();
    await waitFor(() => expect(dialog.textContent).toContain(ISSUE_CREDIT_NOTE.noneYetAfterLoss));
    expect(paragraphs().join(' ')).not.toContain(ISSUE_CREDIT_NOTE.issuedMeanwhile('CN-000007'));
  });

  // Mutation: learn when `known` is null → red on the second press.
  it('R-6 the section never loaded, two lost answers, both reads list one note → unknownAfterLoss both times', async () => {
    const calls = serve({ press: [lost(), lost()], notes: [listed(NOTE), listed(NOTE)] });
    show({ creditNotes: { kind: 'server-error' } });
    const dialog = await openAndConfirm();
    await waitFor(() => expect(dialog.textContent).toContain(ISSUE_CREDIT_NOTE.unknownAfterLoss));
    await press(ISSUE_CREDIT_NOTE.confirm);
    await waitFor(() => expect([count(calls, 'press'), count(calls, 'notes')]).toEqual([2, 2]));
    await settle();
    expect(dialog.textContent).toContain(ISSUE_CREDIT_NOTE.unknownAfterLoss);
    expect(dialog.textContent).not.toContain(ISSUE_CREDIT_NOTE.noneYetAfterLoss);
  });

  // Mutation: remove the lines at the top of `run` that drop the re-read → red (the press's own note is already "known").
  it('R-7 Issue pressed while the Close re-read is out; it lands first, listing the note; the press is lost → issuedMeanwhile', async () => {
    const secondPress = held();
    const again = held();
    const notes = held();
    const calls = serve({ press: [changed(), secondPress.reply], return: [again.reply, json(200, CREDITED)], notes: [notes.reply, listed(NOTE, OLD_NOTE)] });
    show();
    await openAndConfirm();
    await closeDialog();
    await waitFor(() => expect([count(calls, 'return'), count(calls, 'notes')]).toEqual([1, 1]));
    await openAndConfirm();
    await waitFor(() => expect(count(calls, 'press')).toBe(2));
    // The held return still has something to credit, so nothing but the dropped re-read decides what this test sees.
    again.release(json(200, PARTLY));
    notes.release(listed(NOTE, OLD_NOTE));
    await settle();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    // The open dialog hides the page behind it from assistive technology, so the section is looked up with `hidden` here, and only here.
    const behind = screen.getByRole('heading', { level: 2, name: RETURN_CREDIT_NOTES.heading, hidden: true }).closest('section')!;
    expect(within(behind).queryByText('CN-000007')).toBeNull();
    secondPress.release(lost());
    await waitFor(() => expect(paragraphs().join(' ')).toContain(ISSUE_CREDIT_NOTE.issuedMeanwhile('CN-000007')));
  });

  // Mutation: drop `rereadOnClose.current = true` from those lines → red (the dropped re-read is never made up).
  it('R-7b the same start, the press only has to wait → Go back: the return and its notes are read again', async () => {
    const again = held();
    const notes = held();
    const calls = serve({ press: [changed(), refused('transaction.contention', 'Someone else is changing this. Try again.')], return: [again.reply, json(200, CREDITED)], notes: [notes.reply, listed(NOTE, OLD_NOTE)] });
    show();
    await openAndConfirm();
    await closeDialog();
    await waitFor(() => expect([count(calls, 'return'), count(calls, 'notes')]).toEqual([1, 1]));
    const dialog = await openAndConfirm();
    await waitFor(() => expect(dialog.textContent).toContain('Someone else is changing this. Try again.'));
    again.release(json(200, PARTLY));
    notes.release(listed(OLD_NOTE));
    await settle();
    await closeDialog(ISSUE_CREDIT_NOTE.cancel);
    await waitFor(() => expect(listsNew()).toBe(true));
    expect([count(calls, 'return'), count(calls, 'notes')]).toEqual([2, 2]);
    expect(issueButton()).toBeNull();
  });

  // Mutation: `reread(true)` on that path → red (the second, failed read replaces the good list).
  it('R-8 issuedMeanwhile: the notes are read once, and the list stays', async () => {
    const calls = serve({ press: [lost()], return: [json(200, CREDITED)], notes: [listed(NOTE, OLD_NOTE)] });
    show();
    await openAndConfirm();
    await waitFor(() => expect(paragraphs().join(' ')).toContain(ISSUE_CREDIT_NOTE.issuedMeanwhile('CN-000007')));
    await waitFor(() => expect(issueButton()).toBeNull());
    await settle();
    expect([count(calls, 'return'), count(calls, 'notes')]).toEqual([1, 1]);
    expect(listsNew()).toBe(true);
  });

  // Mutation: `reread(false)` on that path → red.
  it('R-9 201 for a viewer who stays: the new note is listed under "Credited as …"', async () => {
    serve({ press: [json(201, NOTE)], return: [json(200, CREDITED)], notes: [listed(NOTE, OLD_NOTE)] });
    show({ canOpenCreditNote: false });
    await openAndConfirm();
    await waitFor(() => expect(paragraphs()).toContain(ISSUE_CREDIT_NOTE.issuedStayed('CN-000007')));
    await waitFor(() => expect(listsNew()).toBe(true));
  });

  // Mutation: drop the `w.creditNotes !== null` check → red.
  it('R-10 without the Credit notes section: the return is read, no notes request is sent', async () => {
    const calls = serve({ press: [changed()], return: [json(200, CREDITED)] });
    show({ creditNotes: null });
    await openAndConfirm();
    await closeDialog();
    await waitFor(() => expect(issueButton()).toBeNull());
    await settle();
    expect([count(calls, 'return'), count(calls, 'notes')]).toEqual([1, 0]);
  });

  // Mutation: drop `rereadOnClose.current = true` in the lost arm → red.
  it('R-11 the answer and the notes read are both lost → Go back: the note is listed, the empty sentence and Issue are gone', async () => {
    serve({ press: [lost()], return: [json(200, CREDITED)], notes: [json(503, {}), listed(NOTE)] });
    show({ creditNotes: EMPTY });
    const dialog = await openAndConfirm();
    await waitFor(() => expect(dialog.textContent).toContain(ISSUE_CREDIT_NOTE.unknownAfterLoss));
    await closeDialog(ISSUE_CREDIT_NOTE.cancel);
    await waitFor(() => expect(listsNew()).toBe(true));
    expect(within(notesSection()).queryByText(RETURN_CREDIT_NOTES.empty)).toBeNull();
    expect(issueButton()).toBeNull();
  });

  // The return was read just before this person's own note landed, so it is unchanged.
  // Mutation: learn whatever `unresolved` says → red (the page would say "none yet" of a note that may be this person's own).
  it('R-12 lost, Go back, the note appears; Issue again, lost, the same list → issuedMeanwhile, never noneYetAfterLoss', async () => {
    serve({ press: [lost(), lost()], return: [json(200, R), json(200, CREDITED)], notes: [json(503, {}), listed(NOTE, OLD_NOTE), listed(NOTE, OLD_NOTE)] });
    show();
    const first = await openAndConfirm();
    await waitFor(() => expect(first.textContent).toContain(ISSUE_CREDIT_NOTE.unknownAfterLoss));
    await closeDialog(ISSUE_CREDIT_NOTE.cancel);
    await waitFor(() => expect(listsNew()).toBe(true));
    await openAndConfirm();
    await waitFor(() => expect(paragraphs().join(' ')).toContain(ISSUE_CREDIT_NOTE.issuedMeanwhile('CN-000007')));
    expect(paragraphs().join(' ')).not.toContain(ISSUE_CREDIT_NOTE.noneYetAfterLoss);
  });

  // This person's own note would have left nothing, so a different amount left means the note is someone else's.
  // Mutation: drop the `didNotLand` line in `reread` → red.
  it('R-13 lost, Go back, a note appears with only PART credited; Issue again, lost, the same list → noneYetAfterLoss, never issuedMeanwhile', async () => {
    serve({ press: [lost(), lost()], return: [json(200, PARTLY)], notes: [json(503, {}), listed(NOTE, OLD_NOTE), listed(NOTE, OLD_NOTE)] });
    show();
    const first = await openAndConfirm();
    await waitFor(() => expect(first.textContent).toContain(ISSUE_CREDIT_NOTE.unknownAfterLoss));
    await closeDialog(ISSUE_CREDIT_NOTE.cancel);
    await waitFor(() => expect(listsNew()).toBe(true));
    const second = await openAndConfirm();
    await waitFor(() => expect(second.textContent).toContain(ISSUE_CREDIT_NOTE.noneYetAfterLoss));
    expect(paragraphs().join(' ')).not.toContain(ISSUE_CREDIT_NOTE.issuedMeanwhile('CN-000007'));
  });

  // Mutations: call `held.consumed()` on a lost answer (wired.ts) → red; send the first body again → red.
  it('R-14 lost, Go back, less is left; Issue again: the new quantity goes out under the SAME key', async () => {
    const calls = serve({ press: [lost(), json(201, NOTE)], return: [json(200, PARTLY)], notes: [json(503, {}), listed(NOTE, OLD_NOTE)] });
    show();
    const first = await openAndConfirm();
    await waitFor(() => expect(first.textContent).toContain(ISSUE_CREDIT_NOTE.unknownAfterLoss));
    await closeDialog(ISSUE_CREDIT_NOTE.cancel);
    await waitFor(() => expect(listsNew()).toBe(true));
    await openAndConfirm();
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith(`/credit-notes/${CN}`));
    const [p1, p2] = writes(calls);
    expect(writes(calls)).toHaveLength(2);
    expect(p1!.headers.get('idempotency-key')).toMatch(/^[0-9a-f-]{36}$/);
    expect(p2!.headers.get('idempotency-key')).toBe(p1!.headers.get('idempotency-key'));
    expect([p1, p2].map((p) => (JSON.parse(p!.body!) as { lines: unknown }).lines)).toEqual([[{ fulfilment_line_id: FL1, quantity: '3.500000' }], [{ fulfilment_line_id: FL1, quantity: '2.000000' }]]);
  });
});

// Revision 27 R27-1: a re-read after Issue replaces each line's quantity and unit together, and looks up no item.
describe('R27-1 — the lines after a re-read', () => {
  // A used item's unit can't change on the server: the new code only shows that the unit came with the re-read line.
  // Mutations: `reread` also requests the item → red; the lines section keeps its first lines in state → red.
  it('finance: refused as changed, Close: the re-read line shows its new quantity with its own unit, and no item is requested', async () => {
    const again: SalesReturn = { ...R, lines: [{ ...line('l1', FL1, 1, '2.000000'), quantity_credited: '3.000000', unit_of_measure_code: 'BOX' }, line('l2', FL2, 2, '0.000000')] };
    const calls = serve({ press: [refused('credit_note.quantity_within_returned', 'Line 0: 3 …')], return: [json(200, again)], notes: [listed(OLD_NOTE)] });
    show({ canOpenItem: false });
    /** The first line's cell under Credited, as a sighted reader sees it. */
    const credited = () => {
      const table = screen.getByRole('heading', { level: 2, name: SALES_RETURN_PAGE.linesHeading }).closest('section')!.querySelector('table')!;
      const at = [...table.querySelectorAll('th')].findIndex((h) => h.textContent === SALES_RETURN_PAGE.credited);
      return shownText(table.querySelector('tbody tr')!.querySelectorAll('td')[at]!);
    };
    expect(credited()).toBe('1.5 KG');
    const dialog = await openAndConfirm();
    await waitFor(() => expect(dialog.textContent).toContain(ISSUE_CREDIT_NOTE.changedSinceLoaded('RET-000004')));
    await userEvent.click(within(dialog).getByRole('button', { name: ISSUE_CREDIT_NOTE.close }));
    await waitFor(() => expect(credited()).toBe('3 BOX'));
    await settle();
    expect(calls.filter((c) => keyOf(c) === 'other')).toEqual([]);
  });
});
