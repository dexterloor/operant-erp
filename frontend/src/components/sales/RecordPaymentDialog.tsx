'use client';

import { useRef, useState, type ReactNode, type RefObject } from 'react';
import { Banner } from '@/components/ui/Banner';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { COULD_NOT_REACH, NOT_RECORDED, REFUSED_WITHOUT_MESSAGE, WENT_WRONG } from '@/copy/headings';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { RECORD_PAYMENT, SALES_FORBIDDEN } from '@/copy/sales';
import type { InvoiceTransitionDialogResult } from '@/lib/sales/invoices';

export interface RecordPaymentDialogProps {
  /** The invoice's number (the title's and the sentences' `{number}`), taken once, when the dialog opens. */
  invoiceNumber: string;
  /** The customer's code and name (`summaryCustomer`). */
  customer: { readonly code: string; readonly name: string };
  /** The served `amount_due`, already rendered by the page (`renderMoney`): this file does no money of its own. */
  amountDue: string;
  /** The page's Record payment run; never throws past here (a throw is a lost answer, `unreachable`). */
  run: () => Promise<InvoiceTransitionDialogResult>;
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
 * **Go back** (recording takes the invoice off the Unpaid list and only someone else can reverse it). The body is UX's: the
 * customer, the amount due (as the page shows it), that it records the amount paid in full, now, and that the viewer's name is
 * kept with it. Nothing is typed: the request carries `{}` (no date field, D-12).
 *
 * A refusal renders inside under **Not recorded**, its heading takes focus (the shared `Dialog`), and the dialog stays open: a
 * final one (already paid, voided meanwhile, credited in full, an uncredited return, changed since loaded) removes Record
 * payment and leaves **Close**; a not-final one keeps both. A 403 names the Record and reverse payments permission. A lost
 * answer shows `interrupted` under COULD_NOT_REACH / WENT_WRONG and keeps Record payment. Props only; no money import;
 * branches on `kind`, never on a code; nothing here knows who the viewer is.
 */
export function RecordPaymentDialog({ invoiceNumber, customer, amountDue, run, payCode, onClose, fallbackFocusRef, onPayStarted }: RecordPaymentDialogProps) {
  const back = useRef<HTMLButtonElement>(null);
  const bannerRef = useRef<HTMLParagraphElement>(null);
  const gen = useRef(0);
  // Taken once, when the dialog opens: a re-read committed under it must not rewrite what the person read.
  const [opened] = useState(() => ({ number: invoiceNumber, code: customer.code, name: customer.name, amount: amountDue }));
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [final, setFinal] = useState(false);
  const answered = notice !== null;

  const show = (heading: string, body: ReactNode) => {
    gen.current += 1;
    setNotice({ gen: gen.current, heading, body });
  };

  const pay = async () => {
    if (busy || final) return;
    onPayStarted?.();
    setBusy(true);
    let r: InvoiceTransitionDialogResult;
    try {
      r = await run();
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
        show(NOT_RECORDED, r.message);
        return;
      case 'reason-required':
        // Record payment has no Reason box, so its page never produces this; were it to, it says nothing of its own.
        show(NOT_RECORDED, REFUSED_WITHOUT_MESSAGE);
        return;
      case 'forbidden': {
        const label = (payCode !== null ? PERMISSION_LABELS[payCode]?.label : undefined) ?? '';
        show(
          NOT_RECORDED,
          <>
            {SALES_FORBIDDEN.before}
            <em>{label}</em>
            {SALES_FORBIDDEN.after}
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
          <p>{RECORD_PAYMENT.body}</p>
          <p>{RECORD_PAYMENT.bodyWhen}</p>
          <p>{RECORD_PAYMENT.bodyRecord}</p>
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
        <Button variant="primary" loading={busy} onClick={() => void pay()}>
          {RECORD_PAYMENT.confirm}
        </Button>
      )}
    </Dialog>
  );
}
