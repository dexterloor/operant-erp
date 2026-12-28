'use client';

import { useCallback, useEffect, useEffectEvent, useId, useRef, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import Link from 'next/link';
import { RecordPaymentDialog, type PayPastView } from '@/components/sales/RecordPaymentDialog';
import { ReversePaymentDialog } from '@/components/sales/ReversePaymentDialog';
import { VoidInvoiceDialog } from '@/components/sales/VoidInvoiceDialog';
import { RegionError } from '@/components/states/PageStates';
import { Button } from '@/components/ui/Button';
import { StatusChip } from '@/components/ui/StatusChip';
import { DateTime } from '@/components/ui/DateTime';
import { LiveRegion, useLiveRegion, useWaitStatus } from '@/components/ui/LiveRegion';
import { SpokenQuantity } from '@/components/ui/SpokenQuantity';
import { TableScroll } from '@/components/ui/TableScroll';
import { COULD_NOT_REACH, REFUSED_WITHOUT_MESSAGE, WENT_WRONG } from '@/copy/headings';
import { CREDIT_WITHOUT_RETURN, INVOICE_PAGE, invoiceStatusLabel, RECORD_PAYMENT, REVERSE_PAYMENT, salesCustomerRef, VOID_INVOICE } from '@/copy/sales';
import type { Invoice, InvoiceLine } from '@/lib/api/sales';
import { ACTION_DEADLINES_MS, startDeadline } from '@/lib/bff/deadline';
import { readOf, type ReadFailure } from '@/lib/bff/reads';
import { gateCode } from '@/lib/bff/surface';
import { formatDate, formatDateTime } from '@/lib/format/dates';
import { formatList } from '@/lib/format/lists';
import { renderMoney } from '@/lib/format/money';
import { creditMoved, expectedInvoiceVersion, foundInStatus, hadReversedPayment, invoiceEventsKey, invoiceStatusKey, isZeroAmount, loadInvoice, loadInvoiceLines, offersRecordPayment, offersReversePayment, paidAndReversedBetween, paidBySomeoneElse, readsPayPastReturns, showsAmountDue, showsVoid, type InvoiceLinesLoad, type InvoiceTransitionDialogResult, type InvoiceTransitionResult, type InvoiceVoidResult, type VoidInvoiceDialogResult } from '@/lib/sales/invoices';
import { invoicePay, invoiceReverse, invoiceVoid, type InvoiceTransitionWiring } from '@/lib/sales/wired';
import { loadInvoiceCreditNotes, type InvoiceCreditNotesLoad } from '@/lib/sales/creditNotes';
import { loadPayPastReturns } from '@/lib/sales/returns';
import { statusChip } from '@/styles/tokens';
import { useArrivalMessage } from '../../arrivalMessage';
import { focusWasLost } from '../../ArchivableList';
import { useApiCaller, useViewerTimeZone } from '../../BffProvider';
import { HistorySection, type PageHistory } from '../../HistorySection';
import listStyles from '../../Lists.module.css';
import styles from '../Invoices.module.css';
import { CreditNotesSection } from './CreditNotesSection';

export interface InvoicePageProps {
  /** GetInvoice on first render. */
  invoice: Invoice;
  /** The lines, each with its own unit (read on the server), or the section's own failure. */
  lines: InvoiceLinesLoad;
  /** May use GetItem (computed on the server): the item is a link only then. It decides nothing else (R26-1). */
  canOpenItem: boolean;
  /** May use GetCustomer (computed on the server): the customer is a link only then. */
  canOpenCustomer: boolean;
  /** Passes SHIPMENT_GATES (computed on the server): the shipment number is a link only then. */
  canOpenShipment: boolean;
  /** Invoices F-2c: may use PayInvoice (computed on the server): Record payment shows only then, on a Not due yet / Overdue invoice. */
  canPay?: boolean;
  /** Invoices F-2c: may use ReverseInvoicePayment (computed on the server): Reverse payment shows only then, on a Paid invoice. */
  canReverse?: boolean;
  /**
   * Invoices F-2d: may use VoidInvoice (computed on the server): Void invoice shows only then, on a Not due yet / Overdue
   * invoice not credited in full (`showsVoid`), and `notePaidNoVoid` follows `notePaid` only then (the F-2a D-1 carry).
   */
  canVoid?: boolean;
  /**
   * Credit family F-3c (D-13): the Credit notes section's first page (ListCreditNotes with this invoice's id, read on the server
   * with the page). Every invoice viewer holds `invoice.view`, so the page always passes it; absent only in tests of earlier
   * slices.
   */
  creditNotes?: InvoiceCreditNotesLoad;
  /** Passes CREDIT_NOTE_GATES: each credit note number in the section is a link only then. */
  canOpenCreditNote?: boolean;
  /** Passes RETURN_GATES: each return number in the section is a link only then. */
  canOpenReturn?: boolean;
  /**
   * Credit family F-3e (D-14 as replaced by R-10): may use ListSalesReturns (computed on the server). With `canPay`, the
   * Record payment dialog reads the shipment's creditable returns when it opens, on a pay source status (`readsPayPastReturns`).
   */
  canListReturns?: boolean;
  /** F-3e exit 1: may use IssueCreditNote (computed on the server); with `canOpenReturn`, each listed return offers *Credit {ret} first*. */
  canIssueCredit?: boolean;
  /** May use IssueAdjustmentCreditNote (computed on the server): Credit without a return shows only then, on a Not due yet / Overdue invoice. */
  canCreditWithoutReturn?: boolean;
  /** The invoice's History as the server read it; null for a viewer who may not read it, and the page then says nothing about it. */
  history?: PageHistory | null;
  /** The signed-in person's id, only for the words about a payment press whose answer was lost (`paidBySomeoneElse`; R16-5 as amended). */
  viewerId?: string;
}

type Op = 'pay' | 'reverse' | 'void';
const OPS: readonly Op[] = ['pay', 'reverse', 'void'];
/** The served statuses each action starts from, and those that show it was done. */
const SOURCES: Record<Op, readonly string[]> = { pay: ['issued', 'overdue'], reverse: ['paid'], void: ['issued', 'overdue'] };
const TARGETS: Record<Op, readonly string[]> = { pay: ['paid'], reverse: ['issued', 'overdue'], void: ['void'] };
/** FE-R42: answers that say nothing about an earlier press: the server may not have looked at the invoice's status. */
const SETTLES_NOTHING: readonly string[] = ['forbidden', 'not-found', 'contention', 'refused', 'status-unread'];
/**
 * FA-2, FE-R42: a press of this page whose answer never arrived. `at` is the stamp at that moment. `landed`: the invoice last
 * committed shows it done, and the person hasn't been told yet. `noted`: the page's note says so, behind an open window.
 * For a reversal, `paidAt` is the payment its window opened on, and `paidAgain`: that one was reversed and another stands now.
 * For a payment, `paidAgain`: the payment that stands was recorded by someone else (FE-R46).
 * For a payment, `version` is the one it sent, if any (FE-R46).
 */
type LostPress = { readonly at: number; readonly landed: boolean; readonly noted: boolean; readonly paidAt: string | null; readonly paidAgain: boolean; readonly version: number | undefined };

/**
 * The invoice page (UX key 80; IA L-5a: read-only — an invoice is never changed or deleted, which `readOnlyNote` says). The h1
 * is the invoice number, its status label beside it (D-13, text, never colour alone). The facts: Customer (`{code} — {name}`,
 * a link for a GetCustomer holder) · Shipment (its number, a link for a viewer passing SHIPMENT_GATES) · Issued and Due (DT-3,
 * the viewer's zone) · Total · Credited (only when not zero) · Amount due (only when the derived status is Not due yet or
 * Overdue, FA-3) · Paid and Recorded by (only once a payment is recorded). No sales order and no issuer: neither is served.
 * Then the status note (key 80), and the lines. Every amount goes through `renderMoney` in the invoice's currency (R16-3).
 * Invoices F-2b: the page owns a polite status region, mounted empty from first render, which speaks once the message Issue
 * invoice left for this page (`ISSUE_INVOICE.after`, number only) through `useArrivalMessage`, after `RouteFocus` has moved
 * focus to the h1. The region is visually hidden; the page's own facts are the sentence's durable twin.
 *
 * Invoices F-2c (D-8 as replaced by Revision 1 R-3, D-11, D-12, R-5, FA-2; R16-5; UX keys 83, 84): **Record payment** (a
 * PayInvoice holder; the committed invoice Not due yet / Overdue, not credited in full) and **Reverse payment** (a
 * ReverseInvoicePayment holder; the committed invoice Paid) in the header, each shown by the served state only and opening its
 * dialog. Who recorded a payment never shows, hides or refuses an action here (R16-5): its one use is the words about a lost payment
 * press (FE-R46). The recorder rule answers
 * after the click. The page holds the committed invoice (the props are the first render's only) under the stamp rule — a
 * reading requested earlier than what is shown is dropped — and **one lost press per operation** (`lostPress`, `LostPress`):
 * kept until an answer or a reading settles it. Only the pressed operation's own turns its status refusal into a success. After
 * a success the dialog closes, focus moves to the h1 and the region speaks UX's after-sentences; after a dismiss that followed any answer, the page re-reads the invoice. A re-read
 * after a 200 that fails shows `rereadFailed` with Retry (the 200 body is committed meanwhile). A payment changes no line, but
 * the reading that follows it can carry a credit issued meanwhile: whenever the committed `amount_credited` changes, the lines
 * and the credit notes are read again, and no credit read before is shown (FE-R30, `useCreditedRead`).
 *
 * Invoices F-2d (D-8 as replaced by Revision 1 R-3; R-5's Void row; FA-2; R16-5; UX key 85): **Void invoice** (a VoidInvoice
 * holder; the committed invoice Not due yet / Overdue, not credited in full, `showsVoid`) in the header, through
 * `components/sales/VoidInvoiceDialog` (Reason required; dismiss Keep invoice). It shares the committed invoice, the stamp
 * rule, the re-read after a dismiss and the region error with Record / Reverse, and holds **its own** lost
 * press: only Void's own earlier lost answer turns a status refusal whose re-read is void into a success — Record's never does (45d). V2-R-17 and the owner rule (B′) are said after the click,
 * by rule code: nothing about a void reads the viewer's id, a role or the owner marker (R16-5).
 *
 * Credit family F-3e (§4.14 D-14 as replaced by R-10, 49′; UX key 103 Revision 1): opening Record payment reads the shipment's
 * creditable returns (`ListSalesReturns?fulfilment_id=&creditable=true&limit=200`, through `lib/sales/returns.ts`) for a viewer
 * passing `canPay` and `canListReturns`, on a pay source status (`readsPayPastReturns`); never on page load. The dialog lists
 * them and offers the one required box; the ids sent are served return ids, never a viewer id (R16-5 unchanged).
 *
 * FE-R32 (fe-r32-amount-due-recommendation.md Revision 1 with its final review): the request carries no amount, so the server can't
 * tell that the person was shown an old one. **Record payment reads the invoice again before its dialog opens** (`openPay`); no
 * longer payable, or a failed read, opens none. A credit issued while the dialog is open is said after the payment, on the page
 * and in the region. Nothing speaks or moves focus behind another open dialog.
 *
 * FE-R42: a payment, a reversal or a void whose answer was lost is said to be done by whichever reading first finds it done, its
 * own or another action's (`settleLost`). An answer that says nothing about that press (`SETTLES_NOTHING`) doesn't drop it, and
 * while the page can't tell, it says so (`interrupted`, `cantTell`), never "this wasn't done". A repeated reversal is sent only while
 * the payment its window opened on still stands (`reverseRun`).
 *
 * BK-69: a payment and a reversal carry the version of the invoice their window opened on (`readVersion`), the same on every press
 * until it closes. If the invoice has changed since, the server refuses and its sentence is shown, final (a reversal names another
 * payment if there is one, `reverseRun`); closing reads it again.
 *
 * FE-R46: two readings in a row find the invoice unpaid at different versions (`paidAndReversedBetween`): a payment was recorded and
 * reversed in between. So does a lost payment found recorded, then unpaid again before the person was told. The page says so in
 * its notes, and speaks it once no window is open (`tellReversal`); each Record payment window opened after that says it too. It is
 * forgotten once the invoice is read paid or void, or the page is loaded again. A lost payment press sent at another version than
 * the one now read unpaid can't land any more: once a reading asked for after the press finds that, nothing later is announced as it.
 * Nor is a payment someone else recorded (`paidBySomeoneElse`): the page and the window name them instead.
 * What the page didn't see happen, the API says (`payment_ever_reversed`, `hadReversedPayment`): after a reload, or once an invoice
 * read as paid is unpaid again, the notes and the window say it in other words, never both. That one is never spoken by the page,
 * and it also follows this person's own reversal. With a History, each also says where to see who to ask.
 *
 * The History section reads itself again when a payment, a reversal or a void is seen (`invoiceEventsKey`), also behind an open
 * window. The page never refreshes: a failed refresh would replace it, with an open window and what was typed there.
 */
export function InvoicePage({ invoice: initial, lines: initialLines, canOpenItem, canOpenCustomer, canOpenShipment, canPay = false, canReverse = false, canVoid = false, creditNotes, canOpenCreditNote = false, canOpenReturn = false, canListReturns = false, canIssueCredit = false, canCreditWithoutReturn = false, history = null, viewerId }: InvoicePageProps) {
  const timeZone = useViewerTimeZone();
  const caller = useApiCaller();
  const [invoice, setShown] = useState<Invoice>(initial);
  const h1 = useRef<HTMLHeadingElement>(null);
  const id = initial.id;
  // The stamp rule: every commit carries the moment its reading was requested; one older than what is shown is dropped.
  const stamps = useRef(0);
  const committedAsOf = useRef(0);
  // FA-2: one lost press per operation, or null.
  const lostPress = useRef<Record<Op, LostPress | null>>({ pay: null, reverse: null, void: null });
  const [rereadError, setRereadError] = useState<{ gen: number; cause: 'unreachable' | 'server-error'; focus: boolean } | null>(null);
  const [retrying, setRetrying] = useState(false);
  // What `commit` last kept, for code that runs across an await (a render's `invoice` may be older).
  const committed = useRef<Invoice>(initial);
  // FE-R32: `acting` (below), readable across an await.
  const actingNow = useRef<Op | null>(null);
  // FE-R46: a payment was recorded and reversed between two readings of this page, and whether the person has been told.
  const reversal = useRef<'none' | 'untold' | 'told'>('none');
  const [reversedSince, setReversedSince] = useState(false);
  // FE-R32: the page's one visible sentence about the last action, among its notes. Not a live region; gone at the next action.
  const [actionNote, setActionNote] = useState<string | null>(null);
  const stamp = useCallback(() => ++stamps.current, []);
  const commit = useCallback((next: Invoice, asOf: number) => {
    if (asOf < committedAsOf.current) return;
    committedAsOf.current = asOf;
    if (paidAndReversedBetween(committed.current, next)) reversal.current = 'untold';
    else if (!SOURCES.pay.includes(next.status)) reversal.current = 'none';
    // The page's note may say "it's now paid", and it no longer is. What a reversal says is noted after this.
    const noteUndone = committed.current.status === 'paid' && SOURCES.pay.includes(next.status);
    committed.current = next;
    const version = expectedInvoiceVersion(next);
    for (const op of OPS) {
      const press = lostPress.current[op];
      if (press === null || asOf <= press.at) continue;
      if (op === 'pay' && paidBySomeoneElse(next, viewerId)) lostPress.current.pay = { ...press, landed: false, paidAgain: true };
      else if (TARGETS[op].includes(next.status)) lostPress.current[op] = { ...press, landed: true, paidAgain: false };
      else if (op === 'reverse' && next.status === 'paid' && next.paid_at !== press.paidAt) lostPress.current[op] = { ...press, landed: false, paidAgain: true };
      // Found done and since undone by someone else, or in neither status: nothing is left to say about it.
      else if (press.landed || press.paidAgain || !SOURCES[op].includes(next.status)) {
        // FE-R46: this payment was recorded and is reversed, and the person was told neither. Nothing without versions (an older API).
        if (op === 'pay' && press.version !== undefined && SOURCES.pay.includes(next.status)) reversal.current = 'untold';
        lostPress.current[op] = null;
      }
      // FE-R46: the server refuses that version now, so the press can't land any more. Not under an open Record payment window: its own
      // refusal must still know that an earlier press may have been recorded.
      else if (op === 'pay' && actingNow.current !== 'pay' && press.version !== undefined && version !== undefined && press.version !== version) lostPress.current.pay = null;
    }
    setRereadError(null);
    flushSync(() => {
      setShown(next);
      setReversedSince(reversal.current !== 'none');
      if (noteUndone) setActionNote(null);
    });
  }, [viewerId]);
  const failed = useCallback((f: ReadFailure, asOf: number, focus = false) => {
    if (asOf < committedAsOf.current || f === 'session-ended') return;
    setRereadError((cur) => ({ gen: (cur?.gen ?? 0) + 1, cause: f === 'unreachable' ? 'unreachable' : 'server-error', focus }));
  }, []);
  // The wiring is built when the action runs, not during render (the refs it writes).
  const wiring = useCallback((): InvoiceTransitionWiring => ({ caller, id, stamp, setInvoice: commit, onRereadFailed: (f, asOf) => failed(f, asOf) }), [caller, id, stamp, commit, failed]);
  const key = invoiceStatusKey(invoice);
  const credited = !isZeroAmount(invoice.amount_credited);
  const customerText = salesCustomerRef(invoice.customer.code, invoice.customer.name);
  const shipment = invoice.fulfilment;
  // FE-R30: the credit notes go with the credited total they were read for. While stale, no list shows; if the new read fails,
  // the section shows that failure, never the old list. Without the prop there is no section, and nothing is sent.
  const notes = useCreditedRead<InvoiceCreditNotesLoad | undefined>(invoice.amount_credited, creditNotes, async (signal) =>
    creditNotes === undefined ? undefined : loadInvoiceCreditNotes(readOf(caller), id, { q: '', cursor: null }, signal).catch((): InvoiceCreditNotesLoad => ({ kind: 'server-error' })),
  );
  const notesShown = notes.stale ? (notes.failed ?? undefined) : notes.value;
  const note = statusNote(invoice, key, timeZone, canVoid, !notes.stale && notes.value?.kind === 'ok' && notes.value.items.length > 0);
  const { message, announce } = useLiveRegion();
  useArrivalMessage(`/invoices/${id}`, announce);
  const [acting, setActing] = useState<Op | null>(null);
  // FE-R32: how many dialogs have opened (one may open and close during a read).
  const openings = useRef(0);
  // The after-sentences of the press that succeeded, spoken once the dialog has closed, and the one of them that also shows.
  const said = useRef<string[]>([]);
  const saidNote = useRef<string | null>(null);
  // FE-R32: Record payment is reading the invoice before its dialog opens. Not said while another action's dialog is open.
  const [checking, setChecking] = useState(false);
  const waiting = useWaitStatus(checking && acting === null, RECORD_PAYMENT.checking);
  // The invoice whose amount due a Record payment dialog last showed, and whether that dialog says a credit moved it.
  const shownInDialog = useRef<Invoice | null>(null);
  const [amountChanged, setAmountChanged] = useState(false);
  // Credit family F-3e: the creditable returns read when the Record payment dialog opened, and a generation that drops a read
  // answering after the dialog closed (or after a newer read).
  const [payPast, setPayPast] = useState<PayPastView>({ kind: 'off' });
  const payPastGen = useRef(0);
  /** `ListSalesReturns?fulfilment_id=&creditable=true&limit=200` (D-14): shows what it read, and returns it. */
  const readPayPast = async (): Promise<PayPastView> => {
    const mine = ++payPastGen.current;
    const d = startDeadline(ACTION_DEADLINES_MS.reread);
    const r = await loadPayPastReturns(readOf(caller), initial.fulfilment.id, d.signal).catch(() => ({ kind: 'server-error' as const }));
    d.cancel();
    const view: PayPastView = r.kind === 'ok' ? { kind: 'list', items: r.items } : r.kind === 'too-many' ? { kind: 'too-many' } : { kind: 'failed' };
    if (mine === payPastGen.current) setPayPast(view);
    return view;
  };
  // FE-R42: the payment (`paid_at`) the Reverse payment window opened on.
  const reversing = useRef<string | null>(null);
  // BK-69: the version the open payment window's invoice had when it opened. Every press in that window sends this one: a newer
  // one would carry a colleague's change past the person unseen. `undefined`: none is served, and none is sent.
  const readVersion = useRef<number | undefined>(undefined);
  /** What the page says when the payment the person meant to reverse is gone and another stands. Read from what is committed. */
  const anotherPayment = () => {
    const { paid_at: at, paid_by: by } = committed.current;
    return at !== null && by !== null ? REVERSE_PAYMENT.paidAgain(initial.invoice_number, formatDateTime(at, timeZone), by.display_name) : INVOICE_PAGE.changedSinceLoaded(initial.invoice_number);
  };
  /** FE-R46: what the page says when a payment press lost its answer and the payment that stands is someone else's. */
  const paidByOther = () => {
    const { paid_at: at, paid_by: by } = committed.current;
    return at !== null && by !== null ? RECORD_PAYMENT.paidByOther(initial.invoice_number, formatDateTime(at, timeZone), by.display_name) : INVOICE_PAGE.changedSinceLoaded(initial.invoice_number);
  };
  /** What a reversal and a void say once done. */
  const reversed = [REVERSE_PAYMENT.after(initial.invoice_number), REVERSE_PAYMENT.afterVoid];
  const voided = [VOID_INVOICE.after(initial.invoice_number, initial.fulfilment.fulfilment_number)];
  /** Opens one action's dialog, or closes whichever is open. */
  const act = (next: typeof acting) => {
    actingNow.current = next;
    if (next !== null) openings.current += 1;
    setActing(next);
  };
  /** A reversal by this person isn't reported back to them. The invoice was shown paid before it, so there is no other to report. */
  const ownReversal = () => {
    reversal.current = 'none';
    setReversedSince(false);
  };
  /** Another action pressed (Reverse payment, Void invoice): what the page said about the last one goes. */
  const openOther = (next: 'reverse' | 'void') => {
    setActionNote(null);
    reversing.current = committed.current.paid_at;
    readVersion.current = expectedInvoiceVersion(committed.current);
    act(next);
  };
  /**
   * Says how something ended once a reading has landed: `shown` among the notes, `spoken` in the region. While another action's
   * dialog is open only the note changes, never the region or focus. Focus goes to the h1 only if its control has gone (FE-D1).
   */
  const tell = (shown: string | null, spoken: string) => {
    flushSync(() => setActionNote(shown));
    if (actingNow.current !== null) return;
    if (focusWasLost()) h1.current?.focus();
    announce(spoken);
  };
  /** The page's own sentence about who recorded the payment, for the ear: it may be from another window of this person's. */
  const whoPaid = (): string[] => {
    const { paid_at: at, paid_by: by } = committed.current;
    return at !== null && by !== null ? [INVOICE_PAGE.notePaid(formatDate(at, timeZone), by.display_name)] : [];
  };
  /**
   * FE-R32, FE-R42: says that a press whose answer was lost was done, if the invoice on the page shows it; answers whether it did.
   * Called after a reading and when a window closes. Behind an open window only the note says it, and the press is kept: pressing
   * there is still this person's success, and closing the window speaks it. Which returns a lost payment named is no longer
   * known, so none is named. Who recorded it is spoken too; if that is someone else, it isn't said to be this person's (FE-R46).
   */
  const settleLost = (): boolean => {
    const op = OPS.find((o) => lostPress.current[o]?.landed === true || lostPress.current[o]?.paidAgain === true);
    const press = op === undefined ? null : lostPress.current[op];
    if (op === undefined || press === null) return false;
    const number = initial.invoice_number;
    const behind = actingNow.current !== null;
    lostPress.current[op] = behind ? { ...press, noted: true } : null;
    if (press.paidAgain) {
      const sentence = op === 'pay' ? paidByOther() : anotherPayment();
      tell(sentence, sentence);
      return true;
    }
    if (op === 'reverse') ownReversal();
    if (op !== 'pay') {
      const sentence = (op === 'reverse' ? reversed : voided).join(' ');
      tell(behind || press.noted ? sentence : null, sentence);
      return true;
    }
    const after = RECORD_PAYMENT.after(number);
    const credit = shownInDialog.current !== null && creditMoved(shownInDialog.current.amount_credited, committed.current.amount_credited) ? RECORD_PAYMENT.creditedSince(number) : null;
    const sentences = credit === null ? [after] : [after, credit];
    tell(behind || press.noted ? sentences.join(' ') : credit, [...sentences, RECORD_PAYMENT.afterUnpaidList, ...whoPaid()].join(' '));
    return true;
  };
  /** Where to see who reversed a payment. Not when the History was refused. */
  const seeHistory = history !== null && history.load.kind !== 'forbidden';
  /** FE-R46: what the person hasn't been told yet, now taken as told; nothing if they can't record a payment anyway. */
  const untoldReversal = (): string[] => {
    if (reversal.current !== 'untold' || !canPay || !offersRecordPayment(committed.current)) return [];
    reversal.current = 'told';
    return [RECORD_PAYMENT.reversedSince(initial.invoice_number), ...(seeHistory ? [RECORD_PAYMENT.seeWhoReversed] : [])];
  };
  /** Speaks it after a reading or a close, unless a window is open: closing that one speaks it. */
  const tellReversal = () => {
    if (actingNow.current !== null) return;
    const undone = untoldReversal();
    if (undone.length === 0) return;
    if (focusWasLost()) h1.current?.focus();
    announce(undone.join(' '));
  };
  /** FE-R32: why no Record payment dialog opens on this reading. */
  const notPayable = (now: Invoice): string => {
    const number = initial.invoice_number;
    const status = invoiceStatusKey(now);
    if (status === 'paid') return RECORD_PAYMENT.nothingToRecord(number);
    if (status === 'void') return RECORD_PAYMENT.voidedMeanwhile(number);
    if (status === 'credited') return RECORD_PAYMENT.creditedInFull(number);
    return INVOICE_PAGE.changedSinceLoaded(number);
  };
  /**
   * Record payment pressed (FE-R32): the invoice is read again, committed, and only then does the dialog open, so a screen reader
   * reads the right amount with it. If another dialog was opened during the read, the person has moved on: this one doesn't open.
   */
  const openPay = async () => {
    const before = committed.current;
    const opened = openings.current;
    announce('');
    setActionNote(null);
    setChecking(true);
    const r = await rereadInvoice(true);
    setChecking(false);
    if (r.kind !== 'ok') return;
    const now = r.invoice;
    if (!offersRecordPayment(now)) {
      if (!settleLost()) tell(notPayable(now), notPayable(now));
      return;
    }
    if (openings.current !== opened) {
      tellReversal();
      return;
    }
    // Against the page at the press, and against the last dialog: a reading in between may have moved the page already.
    const last = shownInDialog.current;
    setAmountChanged(creditMoved(before.amount_credited, now.amount_credited) || (last !== null && creditMoved(last.amount_credited, now.amount_credited)));
    shownInDialog.current = now;
    readVersion.current = expectedInvoiceVersion(now);
    if (readsPayPastReturns(now, canPay, canListReturns)) {
      setPayPast({ kind: 'loading' });
      void readPayPast();
    } else {
      payPastGen.current += 1;
      setPayPast({ kind: 'off' });
    }
    // The window says it.
    untoldReversal();
    act('pay');
  };

  /** A press's answer never arrived. */
  const loseAnswer = (op: Op) => {
    lostPress.current[op] = { at: stamps.current, landed: false, noted: false, paidAt: op === 'reverse' ? reversing.current : null, paidAgain: false, version: op === 'pay' ? readVersion.current : undefined };
  };
  const foundDone = (op: Op) => lostPress.current[op]?.landed === true || (op === 'pay' && lostPress.current.pay?.paidAgain === true);
  /** An answer that never arrived, or that settles nothing. */
  const unsettling = (kind: string) => kind === 'unreachable' || kind === 'server-error' || SETTLES_NOTHING.includes(kind);
  /**
   * FE-R42: once a reading of this page has found the lost press done, that is the answer: before sending again (`send` isn't
   * called), and over an answer that settles nothing. So the window never contradicts the page's note behind it.
   */
  const orFoundDone = async (op: 'pay' | 'reverse', send: () => Promise<InvoiceTransitionResult>): Promise<InvoiceTransitionResult> => {
    const r = foundDone(op) ? null : await send();
    if (r !== null && !(foundDone(op) && (unsettling(r.kind) || (r.kind === 'status' && r.reading === null)))) return r;
    return foundInStatus(committed.current);
  };
  /** What a press's result tells its dialog, for one operation (UX keys 83, 84 refusal tables; D-8; R-5). */
  const decide = (op: 'pay' | 'reverse', r: InvoiceTransitionResult, prior: boolean): InvoiceTransitionDialogResult => {
    const number = initial.invoice_number;
    if (r.kind === 'unreachable' || r.kind === 'server-error') {
      loseAnswer(op);
      return { kind: 'lost', cause: r.kind };
    }
    if (r.kind === 'session-ended') return { kind: 'session-ended' };
    // BK-69: before what settles nothing, or a repeat would say "we can't tell" for ever: every press sends the same version. The
    // lost press goes with it, so a payment somebody records later is never announced as this person's.
    if (r.kind === 'changed-since-read') {
      lostPress.current[op] = null;
      setActionNote(null);
      return { kind: 'changed-since-read', message: r.message !== '' ? r.message : INVOICE_PAGE.changedSinceLoaded(number), unknown: prior };
    }
    if (SETTLES_NOTHING.includes(r.kind) || (r.kind === 'status' && r.reading === null)) {
      // FE-R37, FE-R42: an earlier press may have landed, so "not done" could be false. A missing permission is still named.
      if (prior && r.kind !== 'forbidden') return { kind: 'lost', cause: 'server-error' };
    } else lostPress.current[op] = null;
    const success = op === 'pay' ? [RECORD_PAYMENT.after(number), RECORD_PAYMENT.afterUnpaidList] : reversed;
    const changed = { kind: 'refused', message: INVOICE_PAGE.changedSinceLoaded(number), final: true } as const;
    switch (r.kind) {
      case 'done':
        said.current = success;
        if (op === 'reverse') ownReversal();
        return { kind: 'done' };
      case 'status': {
        const reading = r.reading;
        if (reading === null) return changed;
        if (reading === 'void') return { kind: 'refused', message: op === 'pay' ? RECORD_PAYMENT.voidedMeanwhile(number) : REVERSE_PAYMENT.voidedMeanwhile(number), final: true };
        if (TARGETS[op].includes(reading)) {
          // FE-R46: not "Not recorded": the earlier press may have been recorded, and reversed since.
          if (op === 'pay' && prior && paidBySomeoneElse(committed.current, viewerId)) {
            setActionNote(null);
            return { kind: 'changed-since-read', message: paidByOther(), unknown: true };
          }
          if (prior) {
            said.current = success;
            if (op === 'reverse') ownReversal();
            return { kind: 'done' };
          }
          return { kind: 'refused', message: op === 'pay' ? RECORD_PAYMENT.alreadyPaid(number) : REVERSE_PAYMENT.alreadyReversed(number), final: true };
        }
        if (SOURCES[op].includes(reading)) return { kind: 'refused', message: REFUSED_WITHOUT_MESSAGE, final: false };
        return changed;
      }
      case 'rule':
        if (r.rule === 'has-an-amount-due') return { kind: 'refused', message: RECORD_PAYMENT.creditedInFull(number), final: true };
        if (r.rule === 'uncredited-return') return { kind: 'refused', message: RECORD_PAYMENT.uncreditedReturn(number, initial.fulfilment.fulfilment_number), final: true };
        return { kind: 'refused', message: REVERSE_PAYMENT.notTheRecorder, final: true };
      case 'reason-required':
        return op === 'reverse' ? { kind: 'reason-required' } : { kind: 'refused', message: REFUSED_WITHOUT_MESSAGE, final: false };
      case 'contention':
        return { kind: 'refused', message: r.message !== '' ? r.message : REFUSED_WITHOUT_MESSAGE, final: false };
      case 'refused':
      case 'error-return':
        return { kind: 'refused', message: REFUSED_WITHOUT_MESSAGE, final: false };
      case 'not-found':
      case 'unknown-return':
        return changed;
      case 'forbidden':
        return { kind: 'forbidden', unknown: prior };
    }
  };
  /**
   * Record payment. F-3e (D-14 as replaced by R-10; 49′; key 103): with a listed set and the box ticked, every listed id is
   * sent; otherwise `{}`. `has_no_uncredited_return` after a list was read → the list is read again and the box cleared:
   * `returnsChanged` when it holds returns, else F-2c's final sentence (fail closed). `error_return_cannot_be_acknowledged` →
   * box cleared, list kept, UX's `waitingError` naming the one listed return recorded in error, else the served sentence.
   * Nothing here filters the list by reason before the click (R16-5 (a)).
   */
  const payRun = async (ticked: boolean): Promise<InvoiceTransitionDialogResult> => {
    // Read before the action commits its reading: the press itself came after the lost answer.
    const prior = lostPress.current.pay !== null;
    const number = initial.invoice_number;
    const read = payPast.kind === 'list';
    const listed = payPast.kind === 'list' ? payPast.items : [];
    const acknowledged = ticked && listed.length > 0 ? listed.map((r) => r.id) : null;
    const r = await orFoundDone('pay', () => invoicePay(wiring())(acknowledged, readVersion.current));
    if (r.kind === 'rule' && r.rule === 'uncredited-return' && read) {
      lostPress.current.pay = null;
      const again = await readPayPast();
      if (again.kind === 'list' && again.items.length > 0) return { kind: 'refused', message: RECORD_PAYMENT.returnsChanged, final: false, untick: true };
      return { kind: 'refused', message: RECORD_PAYMENT.uncreditedReturn(number, initial.fulfilment.fulfilment_number), final: true, untick: true };
    }
    // Only a ticked list can be refused this way; `{}` can't (F-2c's no-message arm stands for it, test 45′).
    if (r.kind === 'error-return' && acknowledged !== null) {
      lostPress.current.pay = null;
      const inError = listed.filter((x) => x.reason === 'recorded_in_error');
      const message = inError.length === 1 ? RECORD_PAYMENT.waitingError(inError[0]!.number) : r.message !== '' ? r.message : REFUSED_WITHOUT_MESSAGE;
      return { kind: 'refused', message, final: false, untick: true };
    }
    const outcome = decide('pay', r, prior);
    // FE-R32, FE-R36: a credit issued since the dialog opened is said, and then no return is said to stay uncredited: it may be the
    // one that was just credited.
    const paid = outcome.kind === 'done' && (r.kind === 'done' || (r.kind === 'status' && r.reading !== null)) ? r : null;
    if (paid !== null && shownInDialog.current !== null && creditMoved(shownInDialog.current.amount_credited, paid.amountCredited)) {
      const credit = RECORD_PAYMENT.creditedSince(number);
      said.current = [RECORD_PAYMENT.after(number), credit, RECORD_PAYMENT.afterUnpaidList];
      saidNote.current = credit;
    } else if (outcome.kind === 'done' && acknowledged !== null) {
      said.current = [RECORD_PAYMENT.afterAnyway(number, formatList(listed.map((x) => x.number)), listed.length), RECORD_PAYMENT.afterUnpaidList];
    }
    // After a lost answer the payment found may be from another window of this person's.
    if (outcome.kind === 'done' && r.kind === 'status') said.current = [...said.current, ...whoPaid()];
    return outcome;
  };
  /** Reads the invoice for a Reverse payment press and commits it. Answers how the reading went. */
  const readForReversal = async () => {
    const mine = stamp();
    const d = startDeadline(ACTION_DEADLINES_MS.reread);
    const now = await loadInvoice(readOf(caller), id, d.signal).catch(() => ({ kind: 'server-error' as const }));
    d.cancel();
    if (now.kind === 'ok') commit(now.invoice, mine);
    return now.kind;
  };
  /** The answer when the page has read another payment than the one the Reverse payment window opened on; else null. */
  const paidAgainSince = (): InvoiceTransitionDialogResult | null => {
    if (committed.current.status !== 'paid' || committed.current.paid_at === reversing.current) return null;
    lostPress.current.reverse = null;
    setActionNote(null);
    return { kind: 'another-payment', message: `${anotherPayment()} ${REVERSE_PAYMENT.paidAgainNotSent}` };
  };
  /**
   * Reverse payment. BK-69: the request carries the version this window opened on, and the server refuses to reverse anything newer.
   * The invoice is then read once: if another payment stands on it, the window says so and names it, because the served sentence
   * alone would lead the person to reverse that one; otherwise, or if the reading fails, the served sentence.
   * FE-R42, with an API that serves no version: it would reverse whatever payment stands on the invoice, so after a lost answer the
   * invoice is read again first, and nothing is sent unless it still carries the payment this window opened on. A payment recorded
   * between that reading and the request can then still be reversed. Either way, nothing is sent once the page has read another payment.
   */
  const reverseRun = async (reason: string): Promise<InvoiceTransitionDialogResult> => {
    const prior = lostPress.current.reverse !== null;
    if (prior && readVersion.current === undefined && !foundDone('reverse')) {
      const read = await readForReversal();
      if (read === 'session-ended') return { kind: 'session-ended' };
      // Nothing was sent, and the page still can't tell.
      if (read !== 'ok') return { kind: 'lost', cause: read === 'unreachable' ? 'unreachable' : 'server-error' };
    }
    const another = paidAgainSince();
    if (another !== null) return another;
    // `decide` drops the lost press first, so the reading below settles nothing.
    const outcome = decide('reverse', await orFoundDone('reverse', () => invoiceReverse(wiring())(reason, readVersion.current)), prior);
    if (outcome.kind !== 'changed-since-read') return outcome;
    await readForReversal();
    return paidAgainSince() ?? outcome;
  };
  /** Void invoice (F-2d; UX key 85's refusal table; D-8; R-5): what its result tells its dialog, from Void's own lost press only. */
  const voidRun = async (reason: string): Promise<VoidInvoiceDialogResult> => {
    const number = initial.invoice_number;
    // Read before the action commits its reading: the press itself came after the lost answer.
    const prior = lostPress.current.void !== null;
    // As `orFoundDone`.
    const sent = foundDone('void') ? null : await invoiceVoid(wiring())(reason);
    const r: InvoiceVoidResult = sent === null || (foundDone('void') && unsettling(sent.kind)) ? { kind: 'already-void' } : sent;
    if (r.kind === 'unreachable' || r.kind === 'server-error') {
      loseAnswer('void');
      return r;
    }
    if (r.kind === 'session-ended') return r;
    if (SETTLES_NOTHING.includes(r.kind)) {
      // As in `decide`.
      if (prior && r.kind !== 'forbidden') return { kind: 'server-error' };
    } else lostPress.current.void = null;
    switch (r.kind) {
      case 'voided':
        said.current = voided;
        return { kind: 'voided' };
      case 'already-void':
        if (prior) {
          said.current = voided;
          return { kind: 'voided' };
        }
        return { kind: 'refused', message: VOID_INVOICE.alreadyVoided(number), final: true };
      case 'paid-meanwhile':
        return { kind: 'refused', message: VOID_INVOICE.paidMeanwhile(number), final: true };
      case 'credited':
        return { kind: 'refused', message: VOID_INVOICE.credited(number), final: true };
      case 'payment-reversed':
        return { kind: 'refused', message: VOID_INVOICE.onlyOwner(number), final: true };
      case 'changed-since-loaded':
      case 'status-unread':
      case 'not-found':
        return { kind: 'refused', message: INVOICE_PAGE.changedSinceLoaded(number), final: true };
      case 'contention':
        return { kind: 'refused', message: r.message !== '' ? r.message : REFUSED_WITHOUT_MESSAGE, final: false };
      case 'source-status':
      case 'refused':
        return { kind: 'refused', message: REFUSED_WITHOUT_MESSAGE, final: false };
      case 'reason-required':
        return r;
      case 'forbidden':
        return { kind: 'forbidden', unknown: prior };
    }
  };
  /**
   * Re-reads the invoice (after a dismiss that followed an answer, on Retry, or before Record payment opens): commits it, or shows
   * the region error, which takes focus only for Record payment's own press (`pressed`) with no other dialog open. Answers what is
   * now committed: when a newer reading landed first, that one, even if this read failed.
   */
  const rereadInvoice = async (pressed = false): Promise<{ kind: 'ok'; invoice: Invoice } | { kind: 'failed' } | { kind: 'session-ended' }> => {
    const mine = stamp();
    const d = startDeadline(ACTION_DEADLINES_MS.reread);
    const r = await loadInvoice(readOf(caller), id, d.signal).catch(() => ({ kind: 'server-error' as const }));
    d.cancel();
    if (r.kind === 'session-ended') return { kind: 'session-ended' };
    if (r.kind === 'ok') commit(r.invoice, mine);
    else if (mine >= committedAsOf.current) {
      failed(r.kind, mine, pressed && actingNow.current === null);
      return { kind: 'failed' };
    }
    return { kind: 'ok', invoice: committed.current };
  };
  const closeAction = async ({ done, reread }: { done: boolean; reread: boolean }) => {
    payPastGen.current += 1;
    const paying = actingNow.current === 'pay';
    const note = done ? saidNote.current : null;
    saidNote.current = null;
    flushSync(() => {
      act(null);
      setPayPast({ kind: 'off' });
      if (done) setActionNote(note);
    });
    if (done) {
      h1.current?.focus();
      const undone = untoldReversal();
      // The payment just recorded is already reversed: neither "it's now paid" nor the Unpaid list's sentence would be true, and
      // the page's own sentence would sound like a second payment. Asked of the invoice, as `undone` misses some: no version
      // served, credited in full or voided by now, or read as paid in between. The page and the next window then warn as well.
      const ownGone = paying && committed.current.status !== 'paid';
      const again = offersRecordPayment(committed.current);
      if (ownGone && again) {
        reversal.current = 'told';
        setReversedSince(true);
      }
      const own = again ? RECORD_PAYMENT.ownReversed(initial.invoice_number) : RECORD_PAYMENT.ownReversedOnly(initial.invoice_number);
      announce((ownGone ? [own, ...(again && seeHistory ? [RECORD_PAYMENT.seeWhoReversed] : []), ...(note === null ? [] : [note])] : [...said.current, ...undone]).join(' '));
      return;
    }
    // Even a failed reading leaves what an earlier one found. Signed out, nothing is said.
    if ((!reread || (await rereadInvoice()).kind !== 'session-ended') && !settleLost()) tellReversal();
    if (!reread) return;
    // FE-D1: the opener may be gone under the new reading (paid, or unpaid again): focus moves to the h1, never to the body.
    if (focusWasLost()) h1.current?.focus();
  };
  const retryReread = async () => {
    if (retrying) return;
    setRetrying(true);
    const r = await rereadInvoice();
    setRetrying(false);
    if (r.kind !== 'session-ended' && !settleLost()) tellReversal();
    if (focusWasLost()) h1.current?.focus();
  };
  const showPay = canPay && offersRecordPayment(invoice);
  // FE-R46: by what the API says, when the page itself didn't see it happen.
  const reversedBefore = !reversedSince && hadReversedPayment(invoice);
  const showReverse = canReverse && offersReversePayment(invoice);
  const showVoid = canVoid && showsVoid(invoice);
  return (
    <section className={listStyles.page}>
      <header className={listStyles.header}>
        <h1 ref={h1} tabIndex={-1}>
          {INVOICE_PAGE.title(invoice.invoice_number)}
        </h1>
        <StatusChip of={statusChip.invoice} status={key === 'credited' ? 'credited_in_full' : invoice.status}>{invoiceStatusLabel(key, invoice.status)}</StatusChip>
        {showPay ? (
          <Button loading={checking} onClick={() => void openPay()}>
            {RECORD_PAYMENT.action}
          </Button>
        ) : null}
        {showReverse ? <Button onClick={() => openOther('reverse')}>{REVERSE_PAYMENT.action}</Button> : null}
        {showVoid ? (
          <Button variant="destructive" onClick={() => openOther('void')}>
            {VOID_INVOICE.action}
          </Button>
        ) : null}
      </header>
      {/* Mounted from first render, empty, so it never arrives already speaking. */}
      <LiveRegion message={message} visuallyHidden />
      {/* FE-R6: the wait-only region, right after the page's own. */}
      <LiveRegion message={waiting} visuallyHidden />
      {rereadError !== null ? (
        <RegionError key={rereadError.gen} heading={rereadError.cause === 'unreachable' ? COULD_NOT_REACH : WENT_WRONG} body={INVOICE_PAGE.rereadFailed} retrying={retrying} onRetry={() => void retryReread()} autoFocus={rereadError.focus} />
      ) : null}
      {acting === 'pay' ? (
        <RecordPaymentDialog
          invoiceNumber={invoice.invoice_number}
          customer={invoice.customer}
          amountDue={renderMoney(invoice.amount_due, invoice.currency_code)}
          amountChanged={amountChanged}
          reversedSince={reversedSince}
          reversedBefore={reversedBefore}
          seeHistory={seeHistory}
          run={payRun}
          payCode={gateCode('PayInvoice')}
          onClose={(o) => void closeAction(o)}
          fallbackFocusRef={h1}
          onPayStarted={() => announce('')}
          returns={payPast}
          canCreditFirst={canIssueCredit && canOpenReturn}
          canOpenReturn={canOpenReturn}
          timeZone={timeZone}
        />
      ) : null}
      {acting === 'void' ? (
        <VoidInvoiceDialog
          subject={{ invoiceNumber: invoice.invoice_number, customerCode: invoice.customer.code, customerName: invoice.customer.name, shipmentNumber: invoice.fulfilment.fulfilment_number }}
          run={voidRun}
          voidCode={gateCode('VoidInvoice')}
          onClose={(o) => void closeAction(o)}
          fallbackFocusRef={h1}
          onVoidStarted={() => announce('')}
        />
      ) : null}
      {acting === 'reverse' ? <ReversePaymentDialog invoiceNumber={invoice.invoice_number} run={reverseRun} reverseCode={gateCode('ReverseInvoicePayment')} onClose={(o) => void closeAction(o)} fallbackFocusRef={h1} onReverseStarted={() => announce('')} /> : null}
      <dl className={styles.fields}>
        <dt>{INVOICE_PAGE.customer}</dt>
        <dd>{canOpenCustomer ? <Link href={`/customers/${invoice.customer.id}`}>{customerText}</Link> : customerText}</dd>
        <dt>{INVOICE_PAGE.shipment}</dt>
        <dd>{canOpenShipment ? <Link href={`/fulfilments/${shipment.id}`}>{shipment.fulfilment_number}</Link> : shipment.fulfilment_number}</dd>
        <dt>{INVOICE_PAGE.issued}</dt>
        <dd>
          <DateTime value={invoice.issued_at} form="date-time" timeZone={timeZone} />
        </dd>
        <dt>{INVOICE_PAGE.due}</dt>
        <dd>
          <DateTime value={invoice.due_at} form="date-time" timeZone={timeZone} />
        </dd>
        <dt>{INVOICE_PAGE.total}</dt>
        <dd>{renderMoney(invoice.total_amount, invoice.currency_code)}</dd>
        {credited ? (
          <>
            <dt>{INVOICE_PAGE.credited}</dt>
            <dd>{renderMoney(invoice.amount_credited, invoice.currency_code)}</dd>
          </>
        ) : null}
        {showsAmountDue(invoice) ? (
          <>
            <dt>{INVOICE_PAGE.amountDue}</dt>
            <dd>{renderMoney(invoice.amount_due, invoice.currency_code)}</dd>
          </>
        ) : null}
        {invoice.paid_at !== null && invoice.paid_by !== null ? (
          <>
            <dt>{INVOICE_PAGE.paid}</dt>
            <dd>
              <DateTime value={invoice.paid_at} form="date-time" timeZone={timeZone} />
            </dd>
            <dt>{INVOICE_PAGE.recordedBy}</dt>
            <dd>{invoice.paid_by.display_name}</dd>
          </>
        ) : null}
      </dl>
      <div className={styles.notes}>
        <p>{INVOICE_PAGE.readOnlyNote}</p>
        {note.map((sentence) => (
          <p key={sentence}>{sentence}</p>
        ))}
        {reversedSince && showPay ? <p data-payment-reversed="">{RECORD_PAYMENT.reversedSince(invoice.invoice_number)}</p> : null}
        {reversedBefore && showPay ? <p data-payment-reversed-before="">{RECORD_PAYMENT.reversedBefore(invoice.invoice_number)}</p> : null}
        {(reversedSince || reversedBefore) && showPay && seeHistory ? <p>{RECORD_PAYMENT.seeWhoReversed}</p> : null}
        {actionNote !== null ? <p data-action-note="">{actionNote}</p> : null}
      </div>
      {canCreditWithoutReturn && showsAmountDue(invoice) ? (
        <p>
          <Link href={`/invoices/${id}/credit`}>{CREDIT_WITHOUT_RETURN.action}</Link>
        </p>
      ) : null}
      <InvoiceLinesSection invoice={invoice} initial={initialLines} canOpenItem={canOpenItem} creditedColumns={credited} />
      {notesShown !== undefined ? <CreditNotesSection key={notes.gen} invoiceId={id} invoiceNumber={invoice.invoice_number} initial={notesShown} canOpenCreditNote={canOpenCreditNote} canOpenReturn={canOpenReturn} /> : null}
      {history !== null ? <HistorySection history={history} recordRead="GetInvoice" asOf={invoiceEventsKey(invoice)} /> : null}
    </section>
  );
}

/**
 * Key 80's status note, by derived status: Not due yet → `noteUnpaid`, Overdue → `noteOverdue` (each with DT-3's due date,
 * then `notePartlyCredited` when something has been credited), Credited in full → `noteCredited`, Paid → `notePaid` (DT-1
 * date and who recorded it, then `notePaidNoVoid` for a VoidInvoice holder only — F-2d, the F-2a D-1 carry), Void →
 * `noteVoid`; an unknown served status → none. Credit family F-3c (keys 99, 104; UX I-2): `notePartlyCredited` is followed by
 * `notePartlyCreditedSee`, and `noteCredited` by `noteCreditedSee`, only when the Credit notes section's first page holds at
 * least one row; in its error, denied or empty state, or while it is being read again, neither sentence shows, with no
 * replacement.
 */
function statusNote(invoice: Invoice, key: ReturnType<typeof invoiceStatusKey>, timeZone: string, canVoid: boolean, listsCreditNotes: boolean): string[] {
  const partly = !isZeroAmount(invoice.amount_credited) ? [INVOICE_PAGE.notePartlyCredited(renderMoney(invoice.amount_credited, invoice.currency_code)), ...(listsCreditNotes ? [INVOICE_PAGE.notePartlyCreditedSee] : [])] : [];
  if (key === 'unpaid') return [INVOICE_PAGE.noteUnpaid(formatDateTime(invoice.due_at, timeZone)), ...partly];
  if (key === 'overdue') return [INVOICE_PAGE.noteOverdue(formatDateTime(invoice.due_at, timeZone)), ...partly];
  if (key === 'credited') return [INVOICE_PAGE.noteCredited, ...(listsCreditNotes ? [INVOICE_PAGE.noteCreditedSee] : [])];
  if (key === 'paid' && invoice.paid_at !== null && invoice.paid_by !== null) return [INVOICE_PAGE.notePaid(formatDate(invoice.paid_at, timeZone), invoice.paid_by.display_name), ...(canVoid ? [INVOICE_PAGE.notePaidNoVoid] : [])];
  if (key === 'void') return [INVOICE_PAGE.noteVoid];
  return [];
}

/**
 * A reading that shows credits, and the invoice's `amount_credited` it goes with (FE-R30). When the invoice on screen carries
 * another amount the reading is `stale`: the caller shows none of its credits, and it is read again. Only the newest read
 * counts. A failed read keeps the old reading, still stale, and is reported as `failed`. `read` never rejects.
 */
function useCreditedRead<T extends { kind: string } | undefined>(
  amount: string,
  initial: T,
  read: (signal: AbortSignal) => Promise<T>,
  place?: { box: RefObject<HTMLElement | null>; heading: RefObject<HTMLElement | null> },
) {
  const [s, setS] = useState<{ gen: number; amount: string; value: T; failure: { amount: string; value: T } | null; byRetry: boolean }>({ gen: 0, amount, value: initial, failure: null, byRetry: false });
  const [retrying, setRetrying] = useState(false);
  const turn = useRef(0);
  const stale = s.amount !== amount;
  const run = async (byRetry: boolean) => {
    const mine = ++turn.current;
    const d = startDeadline(ACTION_DEADLINES_MS.reread);
    const r = await read(d.signal);
    d.cancel();
    if (mine !== turn.current) return; // Dropped: the newer read owns the Retry button's state.
    if (r?.kind === 'session-ended') {
      // The caller has already gone to the session-ended notice; nothing here changes.
      setRetrying(false);
      return;
    }
    // A read the person didn't ask for moves focus only if it removes what they were on.
    const held = byRetry || (place?.box.current?.contains(document.activeElement) ?? false);
    flushSync(() => {
      setRetrying(false);
      setS((cur) => (r === undefined || r.kind === 'ok' ? { gen: cur.gen + 1, amount, value: r, failure: null, byRetry } : { ...cur, gen: cur.gen + 1, failure: { amount, value: r }, byRetry }));
    });
    // FE-D1: a failure's region error after Retry takes focus itself (autoFocus); otherwise the button is gone from under it.
    if (held && focusWasLost()) place?.heading.current?.focus();
  };
  const readAgain = useEffectEvent(() => void run(false));
  useEffect(() => {
    // The rule can't see that `run` sets state only after its awaited read, never synchronously in this effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (stale) readAgain();
    // Both are plain values: a dependency that is new on every render would read for ever.
  }, [stale, amount]);
  const retry = () => {
    if (retrying) return;
    setRetrying(true);
    void run(true);
  };
  const failed = s.failure !== null && s.failure.amount === amount ? s.failure.value : null;
  return { value: s.value, stale, failed, gen: s.gen, byRetry: s.byRetry, retrying, retry };
}

/**
 * The lines (R26-1): Order line · Item (`{sku} — {name}`, a link only with `canOpenItem`) · Quantity (the served decimal and the
 * line's own served unit, spoken; R15-4) · Unit price ({currency}) · Amount, and — only when the invoice has a credit — Credited
 * (a quantity, with its unit) · Credited amount. Every viewer of the page sees the quantities. A failed read is this section's
 * own region error with Retry: the facts above stay. After Retry, focus moves to the Lines heading if the button took it
 * (FE-D1); a 401 commits nothing. FE-R30: when the credited total changes, the credited columns go until the lines have been
 * read again; the rest of the table can't change, so it stays, and a failure of that read shows under it.
 */
function InvoiceLinesSection({ invoice, initial, canOpenItem, creditedColumns }: { invoice: Invoice; initial: InvoiceLinesLoad; canOpenItem: boolean; creditedColumns: boolean }) {
  const caller = useApiCaller();
  const heading = useId();
  const box = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const { value, stale, failed, gen, byRetry, retrying, retry } = useCreditedRead<InvoiceLinesLoad>(
    invoice.amount_credited,
    initial,
    (signal) => loadInvoiceLines(readOf(caller), invoice.id, signal).catch((): InvoiceLinesLoad => ({ kind: 'server-error' })),
    { box, heading: headingRef },
  );
  const error = failed ?? (value.kind === 'ok' ? null : value);
  return (
    <section ref={box} aria-labelledby={heading}>
      <h2 id={heading} ref={headingRef} tabIndex={-1}>
        {INVOICE_PAGE.linesHeading}
      </h2>
      {/* Two siblings, the table first: it must stay the same element when an error appears under it (focus, and TableScroll's measuring). */}
      {value.kind === 'ok' ? <LinesTable headingId={heading} lines={value.lines} canOpenItem={canOpenItem} currency={invoice.currency_code} creditedColumns={creditedColumns && !stale} /> : null}
      {error !== null ? (
        <RegionError
          key={`lines-${gen}`}
          heading={error.kind === 'unreachable' ? COULD_NOT_REACH : WENT_WRONG}
          body={value.kind === 'ok' ? INVOICE_PAGE.creditedLoadFailed : INVOICE_PAGE.linesLoadFailed}
          retrying={retrying}
          onRetry={retry}
          autoFocus={byRetry}
        />
      ) : null}
    </section>
  );
}

function LinesTable({ headingId, lines, canOpenItem, currency, creditedColumns }: { headingId: string; lines: InvoiceLine[]; canOpenItem: boolean; currency: string; creditedColumns: boolean }) {
  return (
    <TableScroll labelledBy={headingId}>
      <table className={listStyles.table} aria-labelledby={headingId}>
        <thead>
          <tr>
            <th scope="col">{INVOICE_PAGE.orderLine}</th>
            <th scope="col">{INVOICE_PAGE.item}</th>
            <th scope="col" data-number>{INVOICE_PAGE.quantity}</th>
            <th scope="col" data-number>{INVOICE_PAGE.unitPrice(currency)}</th>
            <th scope="col" data-number>{INVOICE_PAGE.amount}</th>
            {creditedColumns ? <th scope="col" data-number>{INVOICE_PAGE.creditedQuantity}</th> : null}
            {creditedColumns ? <th scope="col" data-number>{INVOICE_PAGE.creditedAmount}</th> : null}
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => {
            const item = INVOICE_PAGE.itemCell(l.inventory_item.sku, l.inventory_item.name);
            return (
              <tr key={l.id}>
                <td>{l.fulfilment_line.sales_order_line.line_number}</td>
                <td>{canOpenItem ? <Link href={`/items/${l.inventory_item.id}`}>{item}</Link> : item}</td>
                <td data-number>
                  <SpokenQuantity served={l.quantity_billed} unit={l.unit_of_measure_code} />
                </td>
                <td data-number>{renderMoney(l.unit_price, currency)}</td>
                <td data-number>{renderMoney(l.amount_billed, currency)}</td>
                {creditedColumns ? (
                  <td data-number>
                    <SpokenQuantity served={l.quantity_credited} unit={l.unit_of_measure_code} />
                  </td>
                ) : null}
                {creditedColumns ? <td data-number>{renderMoney(l.amount_credited, currency)}</td> : null}
              </tr>
            );
          })}
        </tbody>
      </table>
    </TableScroll>
  );
}
