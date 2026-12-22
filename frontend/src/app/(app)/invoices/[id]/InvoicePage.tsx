'use client';

import { useCallback, useEffect, useEffectEvent, useId, useRef, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import Link from 'next/link';
import { RecordPaymentDialog, type PayPastView } from '@/components/sales/RecordPaymentDialog';
import { ReversePaymentDialog } from '@/components/sales/ReversePaymentDialog';
import { VoidInvoiceDialog } from '@/components/sales/VoidInvoiceDialog';
import { RegionError } from '@/components/states/PageStates';
import { Button } from '@/components/ui/Button';
import { Chip } from '@/components/ui/Chip';
import { DateTime } from '@/components/ui/DateTime';
import { LiveRegion, useLiveRegion } from '@/components/ui/LiveRegion';
import { SpokenQuantity } from '@/components/ui/SpokenQuantity';
import { TableScroll } from '@/components/ui/TableScroll';
import { COULD_NOT_REACH, REFUSED_WITHOUT_MESSAGE, WENT_WRONG } from '@/copy/headings';
import { INVOICE_PAGE, invoiceStatusLabel, RECORD_PAYMENT, REVERSE_PAYMENT, salesCustomerRef, VOID_INVOICE } from '@/copy/sales';
import type { Invoice, InvoiceLine } from '@/lib/api/sales';
import { ACTION_DEADLINES_MS, startDeadline } from '@/lib/bff/deadline';
import { readOf, type ReadFailure } from '@/lib/bff/reads';
import { gateCode } from '@/lib/bff/surface';
import { formatDate, formatDateTime } from '@/lib/format/dates';
import { formatList } from '@/lib/format/lists';
import { renderMoney } from '@/lib/format/money';
import { invoiceStatusKey, isZeroAmount, loadInvoice, loadInvoiceLinesWithUnits, offersRecordPayment, offersReversePayment, readsPayPastReturns, showsAmountDue, showsVoid, type InvoiceLinesWithUnits, type InvoiceTransitionDialogResult, type InvoiceTransitionResult, type VoidInvoiceDialogResult } from '@/lib/sales/invoices';
import { invoicePay, invoiceReverse, invoiceVoid, type InvoiceTransitionWiring } from '@/lib/sales/wired';
import { loadInvoiceCreditNotes, type InvoiceCreditNotesLoad } from '@/lib/sales/creditNotes';
import { loadPayPastReturns } from '@/lib/sales/returns';
import type { ItemUnits } from '@/lib/sales/load';
import { useArrivalMessage } from '../../arrivalMessage';
import { focusWasLost } from '../../ArchivableList';
import { useApiCaller, useViewerTimeZone } from '../../BffProvider';
import listStyles from '../../Lists.module.css';
import styles from '../Invoices.module.css';
import { CreditNotesSection } from './CreditNotesSection';

export interface InvoicePageProps {
  /** GetInvoice on first render. */
  invoice: Invoice;
  /** The lines and, for a GetItem holder, each item's unit (read on the server), or the section's own failure. */
  lines: InvoiceLinesWithUnits;
  /** May use GetItem (computed on the server): quantities show (with their unit) only then, and the item is a link (D-5). */
  canReadUnits: boolean;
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
}

/** A source status of each transition: a committed reading in another status clears that operation's flag (FA-2). */
const PAY_SOURCES: readonly string[] = ['issued', 'overdue'];
const REVERSE_SOURCES: readonly string[] = ['paid'];
const VOID_SOURCES: readonly string[] = ['issued', 'overdue'];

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
 * dialog. Who recorded a payment is never compared here: no viewer id reaches this page (R16-5); the recorder rule answers
 * after the click. The page holds the committed invoice (the props are the first render's only) under the stamp rule — a
 * reading requested earlier than what is shown is dropped — and **one interrupted flag per operation** (`payInterrupted`,
 * `reverseInterrupted`): the stamp at the lost answer, captured before each press, cleared by any definite answer to that
 * operation and by any later committed reading whose status is no longer that operation's source status. Only the pressed
 * operation's own flag turns its status refusal into a success. After a success the dialog closes, focus moves to the h1 and
 * the region speaks UX's after-sentences; after a dismiss that followed any answer, the page re-reads the invoice. A re-read
 * after a 200 that fails shows `rereadFailed` with Retry (the 200 body is committed meanwhile). A payment changes no line, but
 * the reading that follows it can carry a credit issued meanwhile: whenever the committed `amount_credited` changes, the lines
 * and the credit notes are read again, and no credit read before is shown (FE-R30, `useCreditedRead`).
 *
 * Invoices F-2d (D-8 as replaced by Revision 1 R-3; R-5's Void row; FA-2; R16-5; UX key 85): **Void invoice** (a VoidInvoice
 * holder; the committed invoice Not due yet / Overdue, not credited in full, `showsVoid`) in the header, through
 * `components/sales/VoidInvoiceDialog` (Reason required; dismiss Keep invoice). It shares the committed invoice, the stamp
 * rule, the re-read after a dismiss and the region error with Record / Reverse, and holds **its own** flag
 * (`voidInterrupted`, source statuses `issued` / `overdue`): only Void's own earlier lost answer turns a status refusal whose
 * re-read is void into a success — Record's flag never does (45d). V2-R-17 and the owner rule (B′) are said after the click,
 * by rule code: nothing here reads the viewer's id, a role or the owner marker (R16-5).
 *
 * Credit family F-3e (§4.14 D-14 as replaced by R-10, 49′; UX key 103 Revision 1): opening Record payment reads the shipment's
 * creditable returns (`ListSalesReturns?fulfilment_id=&creditable=true&limit=200`, through `lib/sales/returns.ts`) for a viewer
 * passing `canPay` and `canListReturns`, on a pay source status (`readsPayPastReturns`); never on page load. The dialog lists
 * them and offers the one required box; the ids sent are served return ids, never a viewer id (R16-5 unchanged).
 */
export function InvoicePage({ invoice: initial, lines: initialLines, canReadUnits, canOpenCustomer, canOpenShipment, canPay = false, canReverse = false, canVoid = false, creditNotes, canOpenCreditNote = false, canOpenReturn = false, canListReturns = false, canIssueCredit = false }: InvoicePageProps) {
  const timeZone = useViewerTimeZone();
  const caller = useApiCaller();
  const [invoice, setShown] = useState<Invoice>(initial);
  const h1 = useRef<HTMLHeadingElement>(null);
  const id = initial.id;
  // The stamp rule: every commit carries the moment its reading was requested; one older than what is shown is dropped.
  const stamps = useRef(0);
  const committedAsOf = useRef(0);
  // FA-2: one flag per operation, the stamp at its lost answer, or null.
  const payInterrupted = useRef<number | null>(null);
  const reverseInterrupted = useRef<number | null>(null);
  const voidInterrupted = useRef<number | null>(null);
  const [rereadError, setRereadError] = useState<{ gen: number; cause: 'unreachable' | 'server-error' } | null>(null);
  const [retrying, setRetrying] = useState(false);
  const stamp = useCallback(() => ++stamps.current, []);
  const commit = useCallback((next: Invoice, asOf: number) => {
    if (asOf < committedAsOf.current) return;
    committedAsOf.current = asOf;
    if (payInterrupted.current !== null && asOf > payInterrupted.current && !PAY_SOURCES.includes(next.status)) payInterrupted.current = null;
    if (reverseInterrupted.current !== null && asOf > reverseInterrupted.current && !REVERSE_SOURCES.includes(next.status)) reverseInterrupted.current = null;
    if (voidInterrupted.current !== null && asOf > voidInterrupted.current && !VOID_SOURCES.includes(next.status)) voidInterrupted.current = null;
    setRereadError(null);
    flushSync(() => setShown(next));
  }, []);
  const failed = useCallback((f: ReadFailure, asOf: number) => {
    if (asOf < committedAsOf.current || f === 'session-ended') return;
    setRereadError((cur) => ({ gen: (cur?.gen ?? 0) + 1, cause: f === 'unreachable' ? 'unreachable' : 'server-error' }));
  }, []);
  // The wiring is built when the action runs, not during render (the refs it writes).
  const wiring = useCallback((): InvoiceTransitionWiring => ({ caller, id, stamp, setInvoice: commit, onRereadFailed: failed }), [caller, id, stamp, commit, failed]);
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
  const [acting, setActing] = useState<'pay' | 'reverse' | 'void' | null>(null);
  // The after-sentences of the press that succeeded, spoken once the dialog has closed.
  const said = useRef<string[]>([]);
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
  const openPay = () => {
    if (readsPayPastReturns(invoice, canPay, canListReturns)) {
      setPayPast({ kind: 'loading' });
      void readPayPast();
    } else {
      payPastGen.current += 1;
      setPayPast({ kind: 'off' });
    }
    setActing('pay');
  };

  /** What a press's result tells its dialog, for one operation (UX keys 83, 84 refusal tables; D-8; R-5). */
  const decide = (op: 'pay' | 'reverse', r: InvoiceTransitionResult, prior: boolean, flag: { current: number | null }): InvoiceTransitionDialogResult => {
    const number = initial.invoice_number;
    if (r.kind === 'unreachable' || r.kind === 'server-error') {
      flag.current = stamps.current;
      return { kind: 'lost', cause: r.kind };
    }
    if (r.kind === 'session-ended') return { kind: 'session-ended' };
    flag.current = null;
    const success = op === 'pay' ? [RECORD_PAYMENT.after(number), RECORD_PAYMENT.afterUnpaidList] : [REVERSE_PAYMENT.after(number), REVERSE_PAYMENT.afterVoid];
    const changed = { kind: 'refused', message: INVOICE_PAGE.changedSinceLoaded(number), final: true } as const;
    switch (r.kind) {
      case 'done':
        said.current = success;
        return { kind: 'done' };
      case 'status': {
        const reading = r.reading;
        if (reading === null) return changed;
        if (reading === 'void') return { kind: 'refused', message: op === 'pay' ? RECORD_PAYMENT.voidedMeanwhile(number) : REVERSE_PAYMENT.voidedMeanwhile(number), final: true };
        const target = op === 'pay' ? REVERSE_SOURCES : PAY_SOURCES;
        if (target.includes(reading)) {
          if (prior) {
            said.current = success;
            return { kind: 'done' };
          }
          return { kind: 'refused', message: op === 'pay' ? RECORD_PAYMENT.alreadyPaid(number) : REVERSE_PAYMENT.alreadyReversed(number), final: true };
        }
        if ((op === 'pay' ? PAY_SOURCES : REVERSE_SOURCES).includes(reading)) return { kind: 'refused', message: REFUSED_WITHOUT_MESSAGE, final: false };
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
        return { kind: 'forbidden' };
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
    // Read before the action commits its reading (which may clear the flag): the press itself came after the lost answer.
    const prior = payInterrupted.current !== null;
    const number = initial.invoice_number;
    const read = payPast.kind === 'list';
    const listed = payPast.kind === 'list' ? payPast.items : [];
    const acknowledged = ticked && listed.length > 0 ? listed.map((r) => r.id) : null;
    const r = await invoicePay(wiring())(acknowledged);
    if (r.kind === 'rule' && r.rule === 'uncredited-return' && read) {
      payInterrupted.current = null;
      const again = await readPayPast();
      if (again.kind === 'list' && again.items.length > 0) return { kind: 'refused', message: RECORD_PAYMENT.returnsChanged, final: false, untick: true };
      return { kind: 'refused', message: RECORD_PAYMENT.uncreditedReturn(number, initial.fulfilment.fulfilment_number), final: true, untick: true };
    }
    // Only a ticked list can be refused this way; `{}` can't (F-2c's no-message arm stands for it, test 45′).
    if (r.kind === 'error-return' && acknowledged !== null) {
      payInterrupted.current = null;
      const inError = listed.filter((x) => x.reason === 'recorded_in_error');
      const message = inError.length === 1 ? RECORD_PAYMENT.waitingError(inError[0]!.number) : r.message !== '' ? r.message : REFUSED_WITHOUT_MESSAGE;
      return { kind: 'refused', message, final: false, untick: true };
    }
    const outcome = decide('pay', r, prior, payInterrupted);
    if (outcome.kind === 'done' && acknowledged !== null) {
      said.current = [RECORD_PAYMENT.afterAnyway(number, formatList(listed.map((x) => x.number)), listed.length), RECORD_PAYMENT.afterUnpaidList];
    }
    return outcome;
  };
  const reverseRun = async (reason: string): Promise<InvoiceTransitionDialogResult> => {
    const prior = reverseInterrupted.current !== null;
    return decide('reverse', await invoiceReverse(wiring())(reason), prior, reverseInterrupted);
  };
  /** Void invoice (F-2d; UX key 85's refusal table; D-8; R-5): what its result tells its dialog, from Void's own flag only. */
  const voidRun = async (reason: string): Promise<VoidInvoiceDialogResult> => {
    const number = initial.invoice_number;
    // Read before the action commits its reading (which may clear the flag): the press itself came after the lost answer.
    const prior = voidInterrupted.current !== null;
    const r = await invoiceVoid(wiring())(reason);
    if (r.kind === 'unreachable' || r.kind === 'server-error') {
      voidInterrupted.current = stamps.current;
      return r;
    }
    if (r.kind === 'session-ended') return r;
    voidInterrupted.current = null;
    const success = [VOID_INVOICE.after(number, initial.fulfilment.fulfilment_number)];
    switch (r.kind) {
      case 'voided':
        said.current = success;
        return { kind: 'voided' };
      case 'already-void':
        if (prior) {
          said.current = success;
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
      case 'not-found':
        return { kind: 'refused', message: INVOICE_PAGE.changedSinceLoaded(number), final: true };
      case 'contention':
        return { kind: 'refused', message: r.message !== '' ? r.message : REFUSED_WITHOUT_MESSAGE, final: false };
      case 'source-status':
      case 'refused':
        return { kind: 'refused', message: REFUSED_WITHOUT_MESSAGE, final: false };
      case 'reason-required':
      case 'forbidden':
        return r;
    }
  };
  /** Re-reads the invoice (after a dismiss that followed an answer, or Retry): commits it, or shows the region error. */
  const rereadInvoice = async () => {
    const mine = stamp();
    const d = startDeadline(ACTION_DEADLINES_MS.reread);
    const r = await loadInvoice(readOf(caller), id, d.signal).catch(() => ({ kind: 'server-error' as const }));
    d.cancel();
    if (r.kind === 'ok') commit(r.invoice, mine);
    else failed(r.kind, mine);
  };
  const closeAction = async ({ done, reread }: { done: boolean; reread: boolean }) => {
    payPastGen.current += 1;
    flushSync(() => {
      setActing(null);
      setPayPast({ kind: 'off' });
    });
    if (done) {
      h1.current?.focus();
      announce(said.current.join(' '));
      return;
    }
    if (!reread) return;
    await rereadInvoice();
    // FE-D1: the opener may be gone under the new reading (paid, or unpaid again): focus moves to the h1, never to the body.
    if (focusWasLost()) h1.current?.focus();
  };
  const retryReread = async () => {
    if (retrying) return;
    setRetrying(true);
    await rereadInvoice();
    setRetrying(false);
    if (focusWasLost()) h1.current?.focus();
  };
  const showPay = canPay && offersRecordPayment(invoice);
  const showReverse = canReverse && offersReversePayment(invoice);
  const showVoid = canVoid && showsVoid(invoice);
  return (
    <section className={listStyles.page}>
      <header className={listStyles.header}>
        <h1 ref={h1} tabIndex={-1}>
          {INVOICE_PAGE.title(invoice.invoice_number)}
        </h1>
        <Chip>{invoiceStatusLabel(key, invoice.status)}</Chip>
        {showPay ? <Button onClick={openPay}>{RECORD_PAYMENT.action}</Button> : null}
        {showReverse ? <Button onClick={() => setActing('reverse')}>{REVERSE_PAYMENT.action}</Button> : null}
        {showVoid ? (
          <Button variant="destructive" onClick={() => setActing('void')}>
            {VOID_INVOICE.action}
          </Button>
        ) : null}
      </header>
      {/* Mounted from first render, empty, so it never arrives already speaking. */}
      <LiveRegion message={message} visuallyHidden />
      {rereadError !== null ? (
        <RegionError key={rereadError.gen} heading={rereadError.cause === 'unreachable' ? COULD_NOT_REACH : WENT_WRONG} body={INVOICE_PAGE.rereadFailed} retrying={retrying} onRetry={() => void retryReread()} autoFocus={false} />
      ) : null}
      {acting === 'pay' ? (
        <RecordPaymentDialog
          invoiceNumber={invoice.invoice_number}
          customer={invoice.customer}
          amountDue={renderMoney(invoice.amount_due, invoice.currency_code)}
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
      </div>
      <InvoiceLinesSection invoice={invoice} initial={initialLines} canReadUnits={canReadUnits} creditedColumns={credited} />
      {notesShown !== undefined ? <CreditNotesSection key={notes.gen} invoiceId={id} invoiceNumber={invoice.invoice_number} initial={notesShown} canOpenCreditNote={canOpenCreditNote} canOpenReturn={canOpenReturn} /> : null}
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
 * The lines (D-5). For a GetItem holder: Order line · Item (`{sku} — {name}`, a link) · Quantity (the served decimal and the
 * item's unit, spoken; R15-4) · Unit price ({currency}) · Amount, and — only when the invoice has a credit — Credited (a
 * quantity, with its unit) · Credited amount. Without GetItem: no quantity column at all (no quantity without its unit), the
 * item as text, and `noUnitsNote` under the table. A failed read (lines or units) is this section's own region error with
 * Retry: the facts above stay. After Retry, focus moves to the Lines heading if the button took it (FE-D1); a 401 commits
 * nothing. FE-R30: when the credited total changes, the credited columns go until the lines have been read again; the rest of
 * the table can't change, so it stays, and a failure of that read shows under it.
 */
function InvoiceLinesSection({ invoice, initial, canReadUnits, creditedColumns }: { invoice: Invoice; initial: InvoiceLinesWithUnits; canReadUnits: boolean; creditedColumns: boolean }) {
  const caller = useApiCaller();
  const heading = useId();
  const box = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const { value, stale, failed, gen, byRetry, retrying, retry } = useCreditedRead<InvoiceLinesWithUnits>(
    invoice.amount_credited,
    initial,
    (signal) => loadInvoiceLinesWithUnits(readOf(caller), invoice.id, canReadUnits, signal).catch((): InvoiceLinesWithUnits => ({ kind: 'server-error' })),
    { box, heading: headingRef },
  );
  const error = failed ?? (value.kind === 'ok' ? null : value);
  return (
    <section ref={box} aria-labelledby={heading}>
      <h2 id={heading} ref={headingRef} tabIndex={-1}>
        {INVOICE_PAGE.linesHeading}
      </h2>
      {/* Two siblings, the table first: it must stay the same element when an error appears under it (focus, and TableScroll's measuring). */}
      {value.kind === 'ok' ? <LinesTable headingId={heading} lines={value.lines} units={canReadUnits ? value.units : null} currency={invoice.currency_code} creditedColumns={creditedColumns && !stale} /> : null}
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

function LinesTable({ headingId, lines, units, currency, creditedColumns }: { headingId: string; lines: InvoiceLine[]; units: ItemUnits | null; currency: string; creditedColumns: boolean }) {
  const withUnits = units !== null;
  return (
    <>
      <TableScroll labelledBy={headingId}>
        <table className={listStyles.table}>
          <thead>
            <tr>
              <th scope="col">{INVOICE_PAGE.orderLine}</th>
              <th scope="col">{INVOICE_PAGE.item}</th>
              {withUnits ? <th scope="col">{INVOICE_PAGE.quantity}</th> : null}
              <th scope="col">{INVOICE_PAGE.unitPrice(currency)}</th>
              <th scope="col">{INVOICE_PAGE.amount}</th>
              {creditedColumns && withUnits ? <th scope="col">{INVOICE_PAGE.creditedQuantity}</th> : null}
              {creditedColumns ? <th scope="col">{INVOICE_PAGE.creditedAmount}</th> : null}
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => {
              const item = INVOICE_PAGE.itemCell(l.inventory_item.sku, l.inventory_item.name);
              const unit = withUnits ? (units[l.inventory_item.id] ?? '') : '';
              return (
                <tr key={l.id}>
                  <td>{l.fulfilment_line.sales_order_line.line_number}</td>
                  <td>{withUnits ? <Link href={`/items/${l.inventory_item.id}`}>{item}</Link> : item}</td>
                  {withUnits ? (
                    <td>
                      <SpokenQuantity served={l.quantity_billed} unit={unit} />
                    </td>
                  ) : null}
                  <td>{renderMoney(l.unit_price, currency)}</td>
                  <td>{renderMoney(l.amount_billed, currency)}</td>
                  {creditedColumns && withUnits ? (
                    <td>
                      <SpokenQuantity served={l.quantity_credited} unit={unit} />
                    </td>
                  ) : null}
                  {creditedColumns ? <td>{renderMoney(l.amount_credited, currency)}</td> : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableScroll>
      {withUnits ? null : <p className={listStyles.muted}>{INVOICE_PAGE.noUnitsNote}</p>}
    </>
  );
}
