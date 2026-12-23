'use client';

import { useRef, useState, type ReactNode, type RefObject } from 'react';
import { Banner } from '@/components/ui/Banner';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { COULD_NOT_REACH, NOT_CONFIRMED, WENT_WRONG } from '@/copy/headings';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { CONFIRM_SALES_ORDER, SALES_FORBIDDEN } from '@/copy/sales';
import type { SalesOrder } from '@/lib/api/sales';
import { renderMoney } from '@/lib/format/money';
import type { AddLineState, SalesOrderConfirmDialogResult } from '@/lib/sales/results';

export interface ConfirmSalesOrderDialogProps {
  /** The order as the page shows it when the dialog opens: its number and the four summary lines are taken once, then. */
  order: SalesOrder;
  /** The Add line row's state when the dialog opens (the first note: `unaddedLine`, `unaddedLineInterrupted` or none). */
  addState: AddLineState;
  /** The confirm itself; never throws past here (a throw is `unreachable`). */
  run: () => Promise<SalesOrderConfirmDialogResult>;
  /** `gateCode('ConfirmSalesOrder')`, for the permission label on a 403 (null when the contract names none). */
  confirmCode: string | null;
  /**
   * Called once: `confirmed` after a 200, or after the repeat-press success path (the caller commits the close, moves focus
   * and speaks); otherwise after Go back / Escape. `reread` is true when anything was answered: the caller re-reads, so what is
   * under the dialog is the server's (an interrupted press may have landed).
   */
  onClose: (o: { confirmed: boolean; reread: boolean }) => void;
  fallbackFocusRef: RefObject<HTMLElement | null>;
  /** Called once per Confirm order press that will send a request, just before it: the page empties its status region. */
  onConfirmStarted?: () => void;
}

interface Notice {
  gen: number;
  heading: string;
  body: ReactNode;
}

/**
 * Sales S-5a Confirm order's dialog (s5-ux-copy.md Revision 1 — FINAL F-2, F-3 keys 61, 61b, 61c; s5-fe-lead-design.md Revision
 * 1 — FINAL F-6: the purchasing `PlaceOrderDialog` shape). Default tone (confirming is not destructive), initial focus on **Go
 * back** (the dismiss: an irreversible action is never one key away). The description, taken once when the dialog opens: the
 * Add line row's note first (`unaddedLine` for entries not added, `unaddedLineInterrupted` after a lost Add answer, none when
 * the row is empty; it warns, it never blocks), then *Customer*, *Ship to*, *Warehouse* and *Total*, then `body`, `bodyStock`
 * and `bodyRecord`. No field: the caller's `run` names the version of the order and lines on screen when the dialog opened (BK-66).
 *
 * A refusal renders inside under **Not confirmed** (`stillUnknown` when an earlier press's answer was lost and this one's says
 * nothing about it), its heading takes focus (the shared `Dialog`), and the dialog stays open.
 * `refused` carries its sentence (the page's, chosen by rule code) and whether it is final: a final one removes Confirm order
 * and leaves **Go back**; a not-final one (contention, a refusal that tells nothing, the order still a draft) keeps it. A 403
 * keeps it too; an interrupted request keeps it under its own heading with `interrupted`. Props only; branches on `kind`,
 * never on a code.
 */
export function ConfirmSalesOrderDialog({ order, addState, run, confirmCode, onClose, fallbackFocusRef, onConfirmStarted }: ConfirmSalesOrderDialogProps) {
  const back = useRef<HTMLButtonElement>(null);
  const bannerRef = useRef<HTMLParagraphElement>(null);
  const gen = useRef(0);
  // Taken once, when the dialog opens: a re-read committed under it must not rewrite what the person read.
  const [opened] = useState(() => ({
    number: order.order_number,
    note: addState === 'entries' ? CONFIRM_SALES_ORDER.unaddedLine : addState === 'interrupted' ? CONFIRM_SALES_ORDER.unaddedLineInterrupted : null,
    customer: CONFIRM_SALES_ORDER.summaryCustomer(order.customer.code, order.customer.name),
    shipTo: CONFIRM_SALES_ORDER.summaryShipTo(order.ship_to_line, order.ship_to_city, order.ship_to_postal_code, order.ship_to_country_code),
    warehouse: CONFIRM_SALES_ORDER.summaryWarehouse(order.warehouse.name),
    total: CONFIRM_SALES_ORDER.summaryTotal(renderMoney(order.total_amount, order.currency_code)),
  }));
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [final, setFinal] = useState(false);
  const answered = notice !== null;

  const show = (heading: string, body: ReactNode) => {
    gen.current += 1;
    setNotice({ gen: gen.current, heading, body });
  };

  const confirm = async () => {
    if (busy || final) return;
    onConfirmStarted?.();
    setBusy(true);
    let r: SalesOrderConfirmDialogResult;
    try {
      r = await run();
    } catch {
      r = { kind: 'unreachable' };
    }
    setBusy(false);
    switch (r.kind) {
      case 'confirmed':
        onClose({ confirmed: true, reread: true });
        return;
      case 'refused':
        if (r.final) setFinal(true);
        show(r.unknown === true ? CONFIRM_SALES_ORDER.stillUnknown(opened.number) : NOT_CONFIRMED, r.message);
        return;
      case 'forbidden': {
        const label = (confirmCode !== null ? PERMISSION_LABELS[confirmCode]?.label : undefined) ?? '';
        show(
          r.unknown === true ? CONFIRM_SALES_ORDER.stillUnknown(opened.number) : NOT_CONFIRMED,
          <>
            {SALES_FORBIDDEN.before}
            <em>{label}</em>
            {SALES_FORBIDDEN.after}
          </>,
        );
        return;
      }
      case 'unreachable':
        show(COULD_NOT_REACH, CONFIRM_SALES_ORDER.interrupted(opened.number));
        return;
      case 'server-error':
        show(WENT_WRONG, CONFIRM_SALES_ORDER.interrupted(opened.number));
        return;
      case 'session-ended':
        return;
    }
  };

  const dismiss = () => onClose({ confirmed: false, reread: answered });

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) dismiss();
      }}
      title={CONFIRM_SALES_ORDER.title(opened.number)}
      description={
        <>
          {opened.note !== null ? <p>{opened.note}</p> : null}
          <p>{opened.customer}</p>
          <p>{opened.shipTo}</p>
          <p>{opened.warehouse}</p>
          <p>{opened.total}</p>
          <p>{CONFIRM_SALES_ORDER.body}</p>
          <p>{CONFIRM_SALES_ORDER.bodyStock}</p>
          <p>{CONFIRM_SALES_ORDER.bodyRecord}</p>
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
          {CONFIRM_SALES_ORDER.dismiss}
        </Button>
      )}
      {final ? null : (
        <Button variant="primary" loading={busy} onClick={() => void confirm()}>
          {CONFIRM_SALES_ORDER.confirm}
        </Button>
      )}
    </Dialog>
  );
}
