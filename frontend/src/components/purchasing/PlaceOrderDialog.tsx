'use client';

import { useRef, useState, type ReactNode, type RefObject } from 'react';
import { Banner } from '@/components/ui/Banner';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { COULD_NOT_REACH, NOT_APPROVED, REFUSED_WITHOUT_MESSAGE, WENT_WRONG } from '@/copy/headings';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { APPROVE_ORDER, PURCHASING_FORBIDDEN } from '@/copy/purchasing';
import { PAGE_STATES } from '@/copy/shell';
import type { PurchaseOrder } from '@/lib/api/purchasing';
import { dayOf, formatDay } from '@/lib/format/dates';
import { renderMoney } from '@/lib/format/money';
import type { ApproveDialogResult, NewLineState } from '@/lib/purchasing/results';

export interface PlaceOrderDialogProps {
  /** The order as the page shows it when the dialog opens: its number, supplier and total (the summary) are taken once, then. */
  order: PurchaseOrder;
  /** The new line row's state when the dialog opens (FE-R21: the notes that come first). */
  newLine: NewLineState;
  /** The person may no longer read the lines, so the notes don't send them to the lines or to Add line. */
  linesHidden: boolean;
  /** The person looking raised this order. Read once, when the dialog opens; it adds a note and never stops the press. */
  raisedByViewer: boolean;
  /** The approval itself; never throws past here (a throw is `unreachable`). */
  run: () => Promise<ApproveDialogResult>;
  /** `gateCode('ApprovePurchaseOrder')`, for B-12's permission label on a 403 (null when the contract names none). */
  approveCode: string | null;
  /**
   * Called once: `approved` after a 200, or after a repeat press that found it approved, with the re-read order as the body
   * (FE-R21) (the caller commits the close, moves focus, speaks, refreshes — FE-D1), with the 200
   * body and the RAW served `total_amount`, `warehouse.id`, `supplier.id` and `expected_at` the dialog opened with (M-2: the caller compares them with
   * the body); otherwise after Go back / Escape. `reread` is true when anything was answered: the caller re-reads, so
   * what is under the dialog is the server's (an interrupted press may have committed).
   */
  onClose: (o: { approved: boolean; reread: boolean; outcome?: ApprovedOutcome }) => void;
  fallbackFocusRef: RefObject<HTMLElement | null>;
  /** Called once per Approve press that will send a request, just before it (FE-R9): the page empties its status region. */
  onApproveStarted?: () => void;
}

/** M-2: what was approved (the 200 body, or a repeat press's re-read) beside what the dialog showed (raw served strings, never rendered ones). */
export interface ApprovedOutcome {
  body: PurchaseOrder;
  openedTotal: string;
  openedWarehouseId: string;
  openedSupplierId: string;
  openedExpectedAt: string | null;
  /** False when a repeat press found the order approved (FE-R21): the approval's own answers don't say by whom. */
  byThisPress: boolean;
}

interface Notice {
  gen: number;
  heading: string;
  body: ReactNode;
}

/**
 * UX B-6 Approve's confirm dialog (plan §2.5 "Place order", §4 PO-8; IA L-6 "confirming an irreversible action"). Default
 * tone (approving is not destructive), initial focus on **Go back** (the dismiss: an irreversible action is never one key
 * away). The description starts with a note while a new line was typed and not added, or its Add's answer was lost (FE-R21; it
 * warns, it never blocks: the row can't always be emptied). Then it is Rev 1a's `summary` — *Supplier: {supplier}*, *Deliver to: {warehouse}* (M-1 (a), placeholder), *Expected delivery: {day}* and
 * *Total: {total}* — then B-6's `body` in
 * its PO-8 form (no receive clause), all taken from the order as it was when the dialog opened. No field: the expected date
 * is set on the draft. The caller's `run` names the version of the order and lines on screen when the dialog opened (BK-40).
 *
 * A refusal renders inside under **Not approved**, its heading takes focus (the shared `Dialog`), and the dialog stays open.
 * `refused` (A1 DSoD-1 and A3 as sent; the page's UX D-2 sentences after A2; A6 and an order changed since it was read, as sent) and `not-found` remove Approve and
 * leave **Go back** only (B-6: ST-9b's Close shape); `contention` (P1) and a 403 keep Approve; an interrupted request keeps it
 * under its own heading with `interrupted`. After an earlier press that got no answer, a refusal that doesn't settle it
 * (`earlierUnknown`) is headed *"We can't tell whether {number} was approved."*, never **Not approved**. The person who raised the order is told the rule before the press
 * (`raisedByViewer`), and Approve stays enabled: the server decides (ST-4f). The note goes once a refusal has ended the dialog, which says why itself. Props only; branches on `kind`, never on a code (architecture.test.ts).
 */
export function PlaceOrderDialog({ order, newLine, linesHidden, raisedByViewer, run, approveCode, onClose, fallbackFocusRef, onApproveStarted }: PlaceOrderDialogProps) {
  const back = useRef<HTMLButtonElement>(null);
  const bannerRef = useRef<HTMLParagraphElement>(null);
  const gen = useRef(0);
  // Taken once, when the dialog opens: a re-read committed under it (A2) must not rewrite what the person read.
  const [opened] = useState(() => ({ linesHidden, own: raisedByViewer, unsure: newLine === 'unsure' || newLine === 'unsure-and-unadded', unadded: newLine === 'unadded' || newLine === 'unsure-and-unadded', number: order.order_number, supplier: order.supplier.name, warehouse: order.warehouse.name, total: renderMoney(order.total_amount, order.currency_code), rawTotal: order.total_amount, warehouseId: order.warehouse.id, supplierId: order.supplier.id, expectedAt: order.expected_at }));
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [final, setFinal] = useState(false);
  const answered = notice !== null;

  const show = (heading: string, body: ReactNode) => {
    gen.current += 1;
    setNotice({ gen: gen.current, heading, body });
  };

  const refusedHeading = (earlierUnknown: boolean | undefined) => (earlierUnknown ? APPROVE_ORDER.earlierUnknown(opened.number) : NOT_APPROVED);

  const confirm = async () => {
    if (busy || final) return;
    onApproveStarted?.();
    setBusy(true);
    let r: ApproveDialogResult;
    try {
      r = await run();
    } catch {
      r = { kind: 'unreachable' };
    }
    setBusy(false);
    switch (r.kind) {
      case 'approved':
        onClose({ approved: true, reread: true, outcome: { body: r.order, openedTotal: opened.rawTotal, openedWarehouseId: opened.warehouseId, openedSupplierId: opened.supplierId, openedExpectedAt: opened.expectedAt, byThisPress: r.byThisPress } });
        return;
      case 'contention':
        show(refusedHeading(r.earlierUnknown), r.earlierUnknown ? APPROVE_ORDER.busyThisPress : r.message !== '' ? r.message : REFUSED_WITHOUT_MESSAGE);
        return;
      case 'refused':
        setFinal(true);
        show(NOT_APPROVED, r.message !== '' ? r.message : REFUSED_WITHOUT_MESSAGE);
        return;
      case 'forbidden': {
        const label = (approveCode !== null ? PERMISSION_LABELS[approveCode]?.label : undefined) ?? '';
        show(
          refusedHeading(r.earlierUnknown),
          <>
            {PURCHASING_FORBIDDEN.before}
            <em>{label}</em>
            {PURCHASING_FORBIDDEN.after}
          </>,
        );
        return;
      }
      case 'not-found':
        setFinal(true);
        show(refusedHeading(r.earlierUnknown), PAGE_STATES.notFoundInline);
        return;
      case 'unreachable':
        show(COULD_NOT_REACH, APPROVE_ORDER.interrupted(opened.number));
        return;
      case 'server-error':
        show(WENT_WRONG, APPROVE_ORDER.interrupted(opened.number));
        return;
      case 'session-ended':
        return;
    }
  };

  const dismiss = () => onClose({ approved: false, reread: answered });

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) dismiss();
      }}
      title={APPROVE_ORDER.title(opened.number)}
      description={
        <>
          {opened.unsure && opened.unadded ? <p>{opened.linesHidden ? APPROVE_ORDER.earlierLineUnsureHidden : APPROVE_ORDER.earlierLineUnsure}</p> : null}
          {opened.unsure && !opened.unadded ? <p>{opened.linesHidden ? APPROVE_ORDER.unaddedLineUnsureHidden : APPROVE_ORDER.unaddedLineUnsure}</p> : null}
          {opened.unadded ? <p>{opened.linesHidden ? APPROVE_ORDER.unaddedLineHidden : APPROVE_ORDER.unaddedLine}</p> : null}
          {opened.own && !final ? <p>{APPROVE_ORDER.ownOrder}</p> : null}
          <p>{APPROVE_ORDER.summarySupplier(opened.supplier)}</p>
          <p>{APPROVE_ORDER.summaryWarehouse(opened.warehouse)}</p>
          <p>{APPROVE_ORDER.summaryExpected(opened.expectedAt === null ? null : formatDay(dayOf(opened.expectedAt)))}</p>
          <p>{APPROVE_ORDER.summaryTotal(opened.total)}</p>
          <p>{APPROVE_ORDER.body(opened.supplier)}</p>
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
          {APPROVE_ORDER.dismiss}
        </Button>
      )}
      {final ? null : (
        <Button variant="primary" loading={busy} onClick={() => void confirm()}>
          {APPROVE_ORDER.confirm}
        </Button>
      )}
    </Dialog>
  );
}
