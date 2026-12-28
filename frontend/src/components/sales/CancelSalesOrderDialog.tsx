'use client';

import { useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Banner } from '@/components/ui/Banner';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { TextField } from '@/components/ui/TextField';
import { CANT_TELL, COULD_NOT_REACH, NOT_CANCELLED, WENT_WRONG } from '@/copy/headings';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { CANCEL_SALES_ORDER, SALES_FORBIDDEN } from '@/copy/sales';
import type { SalesOrder } from '@/lib/api/sales';
import type { SalesOrderCancelDialogResult } from '@/lib/sales/results';
import styles from './Sales.module.css';

export interface CancelSalesOrderDialogProps {
  /** The order as the page shows it when the dialog opens: its number and status (the body) are taken once, then. */
  order: SalesOrder;
  /** The cancel itself, with the Reason box's text as typed (`''` = none); never throws past here (a throw is `unreachable`). */
  run: (reason: string) => Promise<SalesOrderCancelDialogResult>;
  /** `gateCode('CancelSalesOrder')`, for the permission label on a 403 (null when the contract names none). */
  cancelCode: string | null;
  /**
   * Called once: `cancelled` after a 200, or after the repeat-press success path (the caller commits the close, moves
   * focus and speaks); otherwise after Keep order / Close / Escape. `reread` is true when anything was answered: the caller
   * re-reads, so what is under the dialog is the server's (an interrupted press may have landed).
   */
  onClose: (o: { cancelled: boolean; reread: boolean }) => void;
  fallbackFocusRef: RefObject<HTMLElement | null>;
  /** Called once per Cancel order press that will send a request, just before it: the page empties its status region. */
  onCancelStarted?: () => void;
}

interface Notice {
  gen: number;
  heading: string;
  body: ReactNode;
}

/**
 * Sales S-5b Cancel order's reason dialog (s5-ux-copy.md Revision 1 — FINAL F-2, F-3 keys 62 and 62b; s5-fe-lead-design.md
 * Revision 1 — FINAL F-6: the purchasing `CancelOrderDialog` shape). Danger tone, initial focus on **Keep order** (the
 * dismiss; never a bare "Cancel"). The body is chosen once, from the status the page shows when the dialog opens (confirmed
 * or partly shipped), and stays while the dialog is open, whatever a re-read commits under it. One optional **Reason**
 * (`TextField`, single line; its hint says who can read it): 500 characters after trimming; the server refuses more, the box
 * doesn't cut the text off, and the server's sentence is shown at the box with the text kept. There is no form element: Enter in
 * the Reason sends nothing, so the irreversible action is only ever the button.
 *
 * A refusal renders inside under **Not cancelled**, its heading takes focus (the shared `Dialog`), and the dialog stays
 * open. `refused` carries its sentence (the page's, chosen by rule code) and whether it is final: a final one removes
 * Cancel order and leaves **Close**; a not-final one (contention, a refusal that tells nothing, the order still cancellable)
 * keeps Cancel order. A 403 keeps it too; an interrupted request keeps it under its own heading with `interrupted`. The
 * typed reason is never cleared. The person who raised the order may cancel it (ADR-008 §2): nothing here reads
 * `created_by`. Props only; branches on `kind`, never on a code.
 */
export function CancelSalesOrderDialog({ order, run, cancelCode, onClose, fallbackFocusRef, onCancelStarted }: CancelSalesOrderDialogProps) {
  const keep = useRef<HTMLButtonElement>(null);
  const bannerRef = useRef<HTMLParagraphElement>(null);
  const reasonRef = useRef<HTMLInputElement>(null);
  /** Whether the notice shown says that a press got no answer. */
  const lost = useRef(false);
  const gen = useRef(0);
  const reasonId = useId();
  // Taken once, when the dialog opens: a re-read committed under it must not rewrite what the person read (T-25).
  const [opened] = useState(() => ({ number: order.order_number, partly: order.status === 'partially_fulfilled' }));
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [final, setFinal] = useState(false);
  const answered = notice !== null;

  const show = (heading: string, body: ReactNode) => {
    gen.current += 1;
    lost.current = heading === COULD_NOT_REACH || heading === WENT_WRONG;
    setNotice({ gen: gen.current, heading, body });
  };

  const confirm = async () => {
    if (busy || final) return;
    onCancelStarted?.();
    setReasonError(undefined);
    setBusy(true);
    let r: SalesOrderCancelDialogResult;
    try {
      r = await run(reason);
    } catch {
      r = { kind: 'unreachable' };
    }
    setBusy(false);
    switch (r.kind) {
      case 'cancelled':
        onClose({ cancelled: true, reread: true });
        return;
      case 'reason-refused':
        // It says nothing about an earlier press that got no answer, so that notice stays; any other goes.
        if (!lost.current) setNotice(null);
        setReasonError(r.message);
        reasonRef.current?.focus();
        return;
      case 'refused':
        if (r.final) setFinal(true);
        show(r.earlierUnknown ? CANT_TELL : NOT_CANCELLED, r.message);
        return;
      case 'forbidden': {
        const label = (cancelCode !== null ? PERMISSION_LABELS[cancelCode]?.label : undefined) ?? '';
        show(
          r.earlierUnknown ? CANT_TELL : NOT_CANCELLED,
          <>
            {SALES_FORBIDDEN.before}
            <em>{label}</em>
            {SALES_FORBIDDEN.after}
          </>,
        );
        return;
      }
      case 'unreachable':
        show(COULD_NOT_REACH, CANCEL_SALES_ORDER.interrupted(opened.number));
        return;
      case 'server-error':
        show(WENT_WRONG, CANCEL_SALES_ORDER.interrupted(opened.number));
        return;
      case 'session-ended':
        return;
    }
  };

  const dismiss = () => onClose({ cancelled: false, reread: answered });

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) dismiss();
      }}
      tone="danger"
      title={CANCEL_SALES_ORDER.title(opened.number)}
      description={<p>{opened.partly ? CANCEL_SALES_ORDER.bodyPartly : CANCEL_SALES_ORDER.bodyConfirmed}</p>}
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
        <TextField ref={reasonRef} id={reasonId} label={CANCEL_SALES_ORDER.reason} hint={CANCEL_SALES_ORDER.reasonHint} error={reasonError} value={reason} onChange={(e) => setReason(e.target.value)} autoComplete="off" />
      </div>
      {busy ? null : (
        <Button ref={keep} onClick={dismiss}>
          {final ? CANCEL_SALES_ORDER.close : CANCEL_SALES_ORDER.dismiss}
        </Button>
      )}
      {final ? null : (
        <Button variant="destructive" loading={busy} onClick={() => void confirm()}>
          {CANCEL_SALES_ORDER.confirm}
        </Button>
      )}
    </Dialog>
  );
}
