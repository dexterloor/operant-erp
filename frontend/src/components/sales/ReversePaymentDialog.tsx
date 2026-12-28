'use client';

import { useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Banner } from '@/components/ui/Banner';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { TextField } from '@/components/ui/TextField';
import { ANOTHER_PAYMENT, COULD_NOT_REACH, INVOICE_CHANGED, NOT_REVERSED, PERMISSION_NEEDED, WENT_WRONG } from '@/copy/headings';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { REVERSE_PAYMENT, SALES_FORBIDDEN, SALES_FORBIDDEN_AGAIN } from '@/copy/sales';
import type { InvoiceTransitionDialogResult } from '@/lib/sales/invoices';
import styles from './Sales.module.css';

export interface ReversePaymentDialogProps {
  /** The invoice's number (the title's and the sentences' `{number}`), taken once, when the dialog opens. */
  invoiceNumber: string;
  /** The page's Reverse payment run, with the Reason box's text as typed; never throws past here (a throw is `unreachable`). */
  run: (reason: string) => Promise<InvoiceTransitionDialogResult>;
  /** `gateCode('ReverseInvoicePayment')`, for the permission label on a 403 (null when the contract names none). */
  reverseCode: string | null;
  /**
   * Called once: `done` after the page's run said the dialog closes (the page commits the close, moves focus and speaks);
   * otherwise after Keep payment / Close / Escape. `reread` is true when anything was answered: the page re-reads.
   */
  onClose: (o: { done: boolean; reread: boolean }) => void;
  fallbackFocusRef: RefObject<HTMLElement | null>;
  /** Called once per Reverse payment press that will send a request, just before it: the page empties what it last said. */
  onReverseStarted?: () => void;
}

interface Notice {
  gen: number;
  heading: string;
  body: ReactNode;
}

/**
 * Invoices F-2c Reverse payment's reason dialog (f2-ux-copy.md key 84 with R1-1; f2-fe-lead-design.md D-8 as replaced by
 * Revision 1 R-3; the sales `CancelSalesOrderDialog` shape). Danger tone, initial focus on **Keep payment** (the dismiss;
 * never a bare "Cancel"). The body is UX's: what it is for and that the invoice goes back to unpaid, that a
 * payment that did arrive is recorded again, that afterwards only an owner can void it, who may reverse a payment, and that the customer isn't told. One
 * required **Reason** (`TextField`, single line): empty or spaces only is `reasonRequired` under the box with no request; a
 * served 422 on `/reason` shows the same sentence. It is sent exactly as typed (the server trims); no length cap until SEC
 * sets one. There is no form element: Enter in the Reason sends nothing.
 *
 * Enabled for every holder: who recorded the payment is the server's to compare (`notTheRecorder` answers after the click,
 * ST-4f), so the body states the rule for every reader, until a refusal has ended the dialog and says why itself; nothing here knows who the viewer is. A refusal renders under **Not reversed**, its heading takes focus, and the
 * dialog stays open: a final one removes Reverse payment and leaves **Close**. The typed reason is kept on every answer.
 * Props only; branches on `kind`, never on a code.
 */
export function ReversePaymentDialog({ invoiceNumber, run, reverseCode, onClose, fallbackFocusRef, onReverseStarted }: ReversePaymentDialogProps) {
  const keep = useRef<HTMLButtonElement>(null);
  const bannerRef = useRef<HTMLParagraphElement>(null);
  const reasonRef = useRef<HTMLInputElement>(null);
  const gen = useRef(0);
  const reasonId = useId();
  const [opened] = useState(() => invoiceNumber);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [final, setFinal] = useState(false);
  const [answered, setAnswered] = useState(false);

  const show = (heading: string, body: ReactNode) => {
    gen.current += 1;
    setNotice({ gen: gen.current, heading, body });
  };

  const reverse = async () => {
    if (busy || final) return;
    // The server's own rule (it checks only after the status guard): a blank reason is none. Refused here, no request.
    if (reason.trim() === '') {
      setReasonError(REVERSE_PAYMENT.reasonRequired);
      reasonRef.current?.focus();
      return;
    }
    setReasonError(undefined);
    onReverseStarted?.();
    setBusy(true);
    let r: InvoiceTransitionDialogResult;
    try {
      r = await run(reason);
    } catch {
      r = { kind: 'lost', cause: 'unreachable' };
    }
    setBusy(false);
    if (r.kind !== 'session-ended') setAnswered(true);
    switch (r.kind) {
      case 'done':
        onClose({ done: true, reread: false });
        return;
      case 'refused':
        if (r.final) setFinal(true);
        show(NOT_REVERSED, r.message);
        return;
      case 'changed-since-read':
        setFinal(true);
        show(r.unknown ? INVOICE_CHANGED : NOT_REVERSED, r.message);
        return;
      case 'another-payment':
        setFinal(true);
        show(ANOTHER_PAYMENT, r.message);
        return;
      case 'reason-required':
        setNotice(null);
        setReasonError(REVERSE_PAYMENT.reasonRequired);
        reasonRef.current?.focus();
        return;
      case 'forbidden': {
        const label = (reverseCode !== null ? PERMISSION_LABELS[reverseCode]?.label : undefined) ?? '';
        const words = r.unknown ? SALES_FORBIDDEN_AGAIN : SALES_FORBIDDEN;
        show(
          r.unknown ? PERMISSION_NEEDED : NOT_REVERSED,
          <>
            {r.unknown ? REVERSE_PAYMENT.cantTell(opened) : null}
            {words.before}
            <em>{label}</em>
            {words.after}
          </>,
        );
        return;
      }
      case 'lost':
        show(r.cause === 'unreachable' ? COULD_NOT_REACH : WENT_WRONG, REVERSE_PAYMENT.interrupted(opened));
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
      tone="danger"
      title={REVERSE_PAYMENT.title(opened)}
      description={
        <>
          <p>{REVERSE_PAYMENT.body(opened)}</p>
          <p>{REVERSE_PAYMENT.bodyFinal}</p>
          <p>{REVERSE_PAYMENT.bodyVoid(opened)}</p>
          {final ? null : <p>{REVERSE_PAYMENT.ownPayment}</p>}
          <p>{REVERSE_PAYMENT.bodyRecord}</p>
        </>
      }
      initialFocusRef={keep}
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
      <div className={styles.dialogField}>
        <TextField ref={reasonRef} id={reasonId} label={REVERSE_PAYMENT.reason} hint={REVERSE_PAYMENT.reasonHint} error={reasonError} value={reason} onChange={(e) => setReason(e.target.value)} autoComplete="off" required />
      </div>
      {busy ? null : (
        <Button ref={keep} onClick={dismiss}>
          {final ? REVERSE_PAYMENT.close : REVERSE_PAYMENT.cancel}
        </Button>
      )}
      {final ? null : (
        <Button variant="destructive" loading={busy} onClick={() => void reverse()}>
          {REVERSE_PAYMENT.confirm}
        </Button>
      )}
    </Dialog>
  );
}
