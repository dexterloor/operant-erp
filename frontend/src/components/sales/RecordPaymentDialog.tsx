'use client';

import { useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import Link from 'next/link';
import { Banner } from '@/components/ui/Banner';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { DateTime } from '@/components/ui/DateTime';
import { Dialog } from '@/components/ui/Dialog';
import { COULD_NOT_REACH, INVOICE_CHANGED, NOT_RECORDED, REFUSED_WITHOUT_MESSAGE, PERMISSION_NEEDED, WENT_WRONG } from '@/copy/headings';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { RECORD_PAYMENT, returnReasonLabel, SALES_FORBIDDEN, SALES_FORBIDDEN_AGAIN } from '@/copy/sales';
import { formatList } from '@/lib/format/lists';
import type { InvoiceTransitionDialogResult } from '@/lib/sales/invoices';
import type { PayPastReturn } from '@/lib/sales/returns';

/**
 * Credit family F-3e (D-14 as replaced by R-10): what the page read when the dialog opened. `off`: no read (the viewer may not
 * list returns, or the status is not a pay source) — F-2c's dialog exactly. `loading`: the read is in flight (the confirm
 * shows its pending state). `list`: the creditable returns, possibly none. `too-many` / `failed`: no box, the sentence only.
 */
export type PayPastView = { readonly kind: 'off' | 'loading' | 'too-many' | 'failed' } | { readonly kind: 'list'; readonly items: readonly PayPastReturn[] };

export interface RecordPaymentDialogProps {
  /** The invoice's number (the title's and the sentences' `{number}`), taken once, when the dialog opens. */
  invoiceNumber: string;
  /** The customer's code and name (`summaryCustomer`). */
  customer: { readonly code: string; readonly name: string };
  /** The served `amount_due`, already rendered by the page (`renderMoney`): this file does no money of its own. */
  amountDue: string;
  /** FE-R32: a credit was issued since the person was last shown the amount due; said directly under it. */
  amountChanged?: boolean;
  /** FE-R46: a payment was recorded and reversed since the page was loaded; said under the amount. */
  reversedSince?: boolean;
  /** FE-R46: a payment was once reversed, by what the API says; said in the same place, and only when `reversedSince` isn't. */
  reversedBefore?: boolean;
  /** The page has a History: after either of the two, where to see who to ask. */
  seeHistory?: boolean;
  /**
   * The page's Record payment run, told whether the pay-past box is ticked (the page sends the ids of the list it holds, or
   * `{}`); never throws past here (a throw is a lost answer, `unreachable`).
   */
  run: (ticked: boolean) => Promise<InvoiceTransitionDialogResult>;
  /** Credit family F-3e: the creditable returns the page read on open (`off` when it read none). */
  returns?: PayPastView;
  /** F-3e exit 1: `viewerMay('IssueCreditNote')` and RETURN_GATES (computed on the server): each return gets *Credit {ret} first*. */
  canCreditFirst?: boolean;
  /** RETURN_GATES (computed on the server): each listed return number is a link only then. */
  canOpenReturn?: boolean;
  /** The viewer's zone, for each listed return's date (DT-3). */
  timeZone?: string;
  /** `gateCode('PayInvoice')`, for the permission label on a 403 (null when the contract names none). */
  payCode: string | null;
  /**
   * Called once: `done` after the page's run said the dialog closes (the page commits the close, moves focus and speaks);
   * otherwise after Go back / Close / Escape. `reread` is true when anything was answered: the page re-reads, so what is under
   * the dialog is the server's (an interrupted press may have landed).
   */
  onClose: (o: { done: boolean; reread: boolean }) => void;
  fallbackFocusRef: RefObject<HTMLElement | null>;
  /** Called once per Record payment press that will send a request, just before it: the page empties what it last said. */
  onPayStarted?: () => void;
}

interface Notice {
  gen: number;
  heading: string;
  body: ReactNode;
}

/**
 * Invoices F-2c Record payment's confirm dialog (f2-ux-copy.md key 83 with R1-1; f2-fe-lead-design.md D-8 as replaced by
 * Revision 1 R-3, D-12; the sales `ConfirmSalesOrderDialog` / `IssueInvoiceDialog` shape). Default tone, initial focus on
 * **Go back** (recording takes the invoice off the Unpaid list and only someone else, or an owner, can reverse it). The body is UX's: the
 * customer, the amount due (as the page shows it), that it records the amount paid in full, now, and that the viewer's name is
 * kept with it, with who can reverse it. Nothing is typed: the request carries `{}` (no date field, D-12).
 *
 * A refusal renders inside under **Not recorded**, its heading takes focus (the shared `Dialog`), and the dialog stays open: a
 * final one (already paid, voided meanwhile, credited in full, an uncredited return, changed since loaded) removes Record
 * payment and leaves **Close**; a not-final one keeps both. A 403 names the Record and reverse payments permission. A lost
 * answer shows `interrupted` under COULD_NOT_REACH / WENT_WRONG and keeps Record payment. Props only; no money import;
 * branches on `kind`, never on a code; nothing here knows who the viewer is.
 *
 * Credit family F-3e (f3-fe-lead-design.md §4.14 D-14 as replaced by R-10, 49′; UX key 103 Revision 1; RECONCILE R-16): when
 * the page read creditable returns on open, a block follows the body: the heading, how many are waiting, the ordinary route
 * (*credit each first*; the passive form without exit 1), each return (its number, a link only with RETURN_GATES; its date; its
 * reason, never filtered: R16-5 (a)) and, when a decision is owed on it, UX's `waitingDecision`, with exit 1 *Credit {ret} first* (*Record a decision on {ret} first* while that decision is owed) for an IssueCreditNote holder, then exit 2: the lead-in,
 * ONE required box whose label names every listed return, and the consequence. Until the box is ticked the confirm is
 * aria-disabled with `tickRequired` as its visible reason; ticked, it reads *Record payment anyway* and the page sends every
 * listed id. An incomplete list (`too-many`) or a failed read shows its sentence and no box, and the confirm sends `{}`;
 * only `too-many` carries the heading (a failed read knows nothing about the shipment's returns: commit RED L-3). A
 * refusal the page marks `untick` clears the box. While the read is in flight the confirm shows its pending state.
 *
 * FE-R46: `reversedSince`, or else `reversedBefore`, adds one sentence to the body, before what recording does, and `seeHistory` a second. It warns; it asks for nothing more.
 */
export function RecordPaymentDialog({ invoiceNumber, customer, amountDue, amountChanged = false, reversedSince = false, reversedBefore = false, seeHistory = false, run, payCode, onClose, fallbackFocusRef, onPayStarted, returns = { kind: 'off' }, canCreditFirst = false, canOpenReturn = false, timeZone = 'UTC' }: RecordPaymentDialogProps) {
  const back = useRef<HTMLButtonElement>(null);
  const bannerRef = useRef<HTMLParagraphElement>(null);
  const gen = useRef(0);
  // Taken once, when the dialog opens: a re-read committed under it must not rewrite what the person read.
  const [opened] = useState(() => ({ number: invoiceNumber, code: customer.code, name: customer.name, amount: amountDue, changed: amountChanged, reversed: reversedSince, before: reversedBefore && !reversedSince, seeHistory }));
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [final, setFinal] = useState(false);
  // F-3e: the one required box (D-14, RECONCILE R-16). Cleared whenever the page says the list changed or was refused.
  const [ticked, setTicked] = useState(false);
  const tickReason = useId();
  const answered = notice !== null;
  const listed = returns.kind === 'list' && returns.items.length > 0 ? returns.items : null;
  const mustTick = listed !== null && !ticked;

  const show = (heading: string, body: ReactNode) => {
    gen.current += 1;
    setNotice({ gen: gen.current, heading, body });
  };

  const pay = async () => {
    if (busy || final || returns.kind === 'loading' || mustTick) return;
    onPayStarted?.();
    setBusy(true);
    let r: InvoiceTransitionDialogResult;
    try {
      r = await run(listed !== null && ticked);
    } catch {
      r = { kind: 'lost', cause: 'unreachable' };
    }
    setBusy(false);
    switch (r.kind) {
      case 'done':
        onClose({ done: true, reread: false });
        return;
      case 'refused':
        if (r.final) setFinal(true);
        if (r.untick === true) setTicked(false);
        show(NOT_RECORDED, r.message);
        return;
      case 'changed-since-read':
        setFinal(true);
        show(r.unknown ? INVOICE_CHANGED : NOT_RECORDED, r.message);
        return;
      case 'reason-required':
      case 'another-payment':
        // Record payment has no Reason box and reverses nothing, so its page never produces these; were it to, it says nothing of its own.
        show(NOT_RECORDED, REFUSED_WITHOUT_MESSAGE);
        return;
      case 'forbidden': {
        const label = (payCode !== null ? PERMISSION_LABELS[payCode]?.label : undefined) ?? '';
        const words = r.unknown ? SALES_FORBIDDEN_AGAIN : SALES_FORBIDDEN;
        show(
          r.unknown ? PERMISSION_NEEDED : NOT_RECORDED,
          <>
            {r.unknown ? RECORD_PAYMENT.cantTell(opened.number) : null}
            {words.before}
            <em>{label}</em>
            {words.after}
          </>,
        );
        return;
      }
      case 'lost':
        show(r.cause === 'unreachable' ? COULD_NOT_REACH : WENT_WRONG, RECORD_PAYMENT.interrupted(opened.number));
        return;
      case 'session-ended':
        return;
    }
  };

  const dismiss = () => onClose({ done: false, reread: answered });

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) dismiss();
      }}
      title={RECORD_PAYMENT.title(opened.number)}
      description={
        <>
          <p>{RECORD_PAYMENT.summaryCustomer(opened.code, opened.name)}</p>
          <p>{RECORD_PAYMENT.summaryAmount(opened.amount)}</p>
          {opened.changed ? <p>{RECORD_PAYMENT.amountChanged}</p> : null}
          {opened.reversed ? <p>{RECORD_PAYMENT.reversedSince(opened.number)}</p> : null}
          {opened.before ? <p>{RECORD_PAYMENT.reversedBefore(opened.number)}</p> : null}
          {(opened.reversed || opened.before) && opened.seeHistory ? <p>{RECORD_PAYMENT.seeWhoReversedFromWindow}</p> : null}
          <p>{RECORD_PAYMENT.body}</p>
          <p>{RECORD_PAYMENT.bodyWhen}</p>
          <p>{RECORD_PAYMENT.bodyRecord}</p>
          {returns.kind === 'too-many' || returns.kind === 'failed' ? (
            <div data-pay-past="">
              {returns.kind === 'too-many' ? <h3>{RECORD_PAYMENT.waitingHeading}</h3> : null}
              <p>{returns.kind === 'too-many' ? RECORD_PAYMENT.tooMany : RECORD_PAYMENT.returnsLoadFailed}</p>
            </div>
          ) : null}
          {listed !== null ? (
            <div data-pay-past="">
              <h3>{RECORD_PAYMENT.waitingHeading}</h3>
              <p>{RECORD_PAYMENT.returnsWaiting(listed.length, opened.number)}</p>
              <p>{canCreditFirst ? RECORD_PAYMENT.returnsWaitingRoute : RECORD_PAYMENT.returnsWaitingRoutePassive}</p>
              <ul>
                {listed.map((r) => (
                  <li key={r.id}>
                    {canOpenReturn ? <Link href={`/sales-returns/${r.id}`}>{r.number}</Link> : r.number} · <DateTime value={r.returnedAt} form="date" timeZone={timeZone} /> · {returnReasonLabel(r.reason)}
                    {canCreditFirst ? (
                      <>
                        {' '}
                        <Link href={`/sales-returns/${r.id}`}>{r.decisionOwed ? RECORD_PAYMENT.decideFirst(r.number) : RECORD_PAYMENT.creditFirst(r.number)}</Link>
                      </>
                    ) : null}
                    {r.decisionOwed ? <p>{RECORD_PAYMENT.waitingDecision(r.number)}</p> : null}
                  </li>
                ))}
              </ul>
              <p>{RECORD_PAYMENT.waitingAnywayIntro}</p>
              <Checkbox checked={ticked} onCheckedChange={setTicked} unavailable={busy} label={RECORD_PAYMENT.payPastLabel(formatList(listed.map((r) => r.number)))} />
              <p>{RECORD_PAYMENT.waitingConsequence(opened.number)}</p>
            </div>
          ) : null}
        </>
      }
      initialFocusRef={back}
      fallbackFocusRef={fallbackFocusRef}
      busy={busy}
      refusal={
        notice
          ? {
              id: String(notice.gen),
              headingRef: bannerRef,
              content: (
                <Banner tone="danger" live="none" heading={notice.heading} ref={bannerRef}>
                  <p>{notice.body}</p>
                </Banner>
              ),
            }
          : null
      }
    >
      {busy ? null : (
        <Button ref={back} onClick={dismiss}>
          {final ? RECORD_PAYMENT.close : RECORD_PAYMENT.cancel}
        </Button>
      )}
      {final ? null : (
        <Button variant="primary" loading={busy || returns.kind === 'loading'} unavailableReasonId={mustTick ? tickReason : undefined} onClick={() => void pay()}>
          {listed !== null && ticked ? RECORD_PAYMENT.confirmAnyway : RECORD_PAYMENT.confirm}
        </Button>
      )}
      {!final && mustTick ? (
        <p id={tickReason} data-tick-required="">
          {RECORD_PAYMENT.tickRequired}
        </p>
      ) : null}
    </Dialog>
  );
}
