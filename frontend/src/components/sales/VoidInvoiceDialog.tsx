'use client';

import { useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Banner } from '@/components/ui/Banner';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { TextField } from '@/components/ui/TextField';
import { COULD_NOT_REACH, NOT_VOIDED, PERMISSION_NEEDED, WENT_WRONG } from '@/copy/headings';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { SALES_FORBIDDEN, SALES_FORBIDDEN_AGAIN, VOID_INVOICE } from '@/copy/sales';
import type { VoidInvoiceDialogResult } from '@/lib/sales/invoices';
import styles from './Sales.module.css';

/** What the dialog says about the invoice, taken by the page when it opens: number, whom it bills, and its shipment. No amount. */
export interface VoidInvoiceSubject {
  readonly invoiceNumber: string;
  readonly customerCode: string;
  readonly customerName: string;
  readonly shipmentNumber: string;
}

export interface VoidInvoiceDialogProps {
  /** The invoice as the page shows it when the dialog opens: taken once, then (a re-read under the dialog never rewrites it). */
  subject: VoidInvoiceSubject;
  /** The void itself, with the Reason box's text as typed (never blank); never throws past here (a throw is `unreachable`). */
  run: (reason: string) => Promise<VoidInvoiceDialogResult>;
  /** `gateCode('VoidInvoice')`, for the permission label on a 403 (null when the contract names none). */
  voidCode: string | null;
  /**
   * Called once: `done` after a 200, or after the repeat-press success path (the caller commits the close, moves focus and
   * speaks); otherwise after Keep invoice / Close / Escape. `reread` is true when anything was answered: the caller re-reads,
   * so what is under the dialog is the server's (an interrupted press may have landed).
   */
  onClose: (o: { done: boolean; reread: boolean }) => void;
  fallbackFocusRef: RefObject<HTMLElement | null>;
  /** Called once per Void invoice press that will send a request, just before it: the page empties its status region. */
  onVoidStarted?: () => void;
}

interface Notice {
  gen: number;
  heading: string;
  body: ReactNode;
}

/**
 * Invoices F-2d: Void invoice's reason dialog (f2-ux-copy.md key 85 as changed by Revision 1 R1-1; f2-fe-lead-design.md
 * D-8 as replaced by R-3: the `CancelSalesOrderDialog` shape). Danger tone, initial focus on **Keep invoice** (the dismiss;
 * never a bare "Cancel"). The body names the invoice, whom it bills and its shipment, taken once when the dialog opens. One
 * **Reason**, required: a blank or spaces-only reason is refused here with `reasonRequired` under the field and no request;
 * a served 422 at `/reason` shows the same sentence (reconcile R-15). No length cap until SEC sets one. There is no form
 * element: Enter in the Reason sends nothing, so the irreversible action is only ever the button.
 *
 * A refusal renders inside under **Not voided**, its heading takes focus (the shared `Dialog`), and the dialog stays open.
 * `refused` carries its sentence (the page's, chosen by rule code) and whether it is final: a final one removes Void invoice
 * and leaves **Close**; a not-final one keeps Void invoice. A 403 keeps it too; an interrupted request keeps it under its own
 * heading with `interrupted`. The typed reason is never cleared. Nothing here reads a person or a role (R16-5): who may void
 * a once-reversed invoice is the server's (B′), said after the click. Props only; branches on `kind`, never on a code.
 */
export function VoidInvoiceDialog({ subject, run, voidCode, onClose, fallbackFocusRef, onVoidStarted }: VoidInvoiceDialogProps) {
  const keep = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const bannerRef = useRef<HTMLParagraphElement>(null);
  const gen = useRef(0);
  const reasonId = useId();
  // Taken once, when the dialog opens: a re-read committed under it must not rewrite what the person read.
  const [opened] = useState(subject);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [final, setFinal] = useState(false);
  const [answered, setAnswered] = useState(false);

  const show = (heading: string, body: ReactNode) => {
    gen.current += 1;
    setNotice({ gen: gen.current, heading, body });
  };
  const refuseReason = () => {
    setReasonError(VOID_INVOICE.reasonRequired);
    field.current?.focus();
  };

  const confirm = async () => {
    if (busy || final) return;
    if (reason.trim() === '') {
      refuseReason();
      return;
    }
    setReasonError('');
    onVoidStarted?.();
    setBusy(true);
    let r: VoidInvoiceDialogResult;
    try {
      r = await run(reason);
    } catch {
      r = { kind: 'unreachable' };
    }
    setBusy(false);
    if (r.kind !== 'session-ended') setAnswered(true);
    switch (r.kind) {
      case 'voided':
        onClose({ done: true, reread: true });
        return;
      case 'reason-required':
        setNotice(null);
        refuseReason();
        return;
      case 'refused':
        if (r.final) setFinal(true);
        show(NOT_VOIDED, r.message);
        return;
      case 'forbidden': {
        const label = (voidCode !== null ? PERMISSION_LABELS[voidCode]?.label : undefined) ?? '';
        const words = r.unknown ? SALES_FORBIDDEN_AGAIN : SALES_FORBIDDEN;
        show(
          r.unknown ? PERMISSION_NEEDED : NOT_VOIDED,
          <>
            {r.unknown ? VOID_INVOICE.cantTell(opened.invoiceNumber) : null}
            {words.before}
            <em>{label}</em>
            {words.after}
          </>,
        );
        return;
      }
      case 'unreachable':
        show(COULD_NOT_REACH, VOID_INVOICE.interrupted(opened.invoiceNumber));
        return;
      case 'server-error':
        show(WENT_WRONG, VOID_INVOICE.interrupted(opened.invoiceNumber));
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
      title={VOID_INVOICE.title(opened.invoiceNumber)}
      description={
        <>
          <p>{VOID_INVOICE.body(opened.invoiceNumber, opened.customerCode, opened.customerName, opened.shipmentNumber)}</p>
          <p>{VOID_INVOICE.bodyFinal(opened.invoiceNumber)}</p>
          <p>{VOID_INVOICE.bodyRecord}</p>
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
        <TextField
          ref={field}
          id={reasonId}
          label={VOID_INVOICE.reason}
          hint={VOID_INVOICE.reasonHint}
          error={reasonError}
          aria-required="true"
          value={reason}
          onChange={(e) => {
            setReason(e.target.value);
            if (reasonError !== '' && e.target.value.trim() !== '') setReasonError('');
          }}
          autoComplete="off"
        />
      </div>
      {busy ? null : (
        <Button ref={keep} onClick={dismiss}>
          {final ? VOID_INVOICE.close : VOID_INVOICE.cancel}
        </Button>
      )}
      {final ? null : (
        <Button variant="destructive" loading={busy} onClick={() => void confirm()}>
          {VOID_INVOICE.confirm}
        </Button>
      )}
    </Dialog>
  );
}
