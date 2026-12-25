'use client';

import { useRef, useState, type ReactNode, type RefObject } from 'react';
import Link from 'next/link';
import { Banner } from '@/components/ui/Banner';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { SpokenQuantity } from '@/components/ui/SpokenQuantity';
import { COULD_NOT_REACH, NOT_ISSUED, WENT_WRONG } from '@/copy/headings';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { ISSUE_CREDIT_NOTE, SALES_FORBIDDEN, SALES_RETURN_PAGE } from '@/copy/sales';
import type { CreditLine, IssueCreditDialogResult } from '@/lib/sales/returns';

export interface IssueCreditNoteDialogProps {
  /** The return's number (the title's `{ret}`). */
  returnNumber: string;
  /** The invoice it credits (`credit_target`'s number). */
  invoiceNumber: string;
  /** Each credited line, with the served remainder and the served line unit (FP-5). */
  lines: readonly CreditLine[];
  /** The page's Issue run; never throws past here (a throw is a lost answer). */
  run: () => Promise<IssueCreditDialogResult>;
  /** `gateCode('IssueCreditNote')`, for the permission label on a 403. */
  issueCode: string | null;
  /** Called once: `done` after the page's run said the dialog closes; otherwise after Go back / Close / Escape. */
  onClose: (o: { done: boolean }) => void;
  fallbackFocusRef: RefObject<HTMLElement | null>;
  /** Called once per press that will send a request, just before it. */
  onIssueStarted?: () => void;
}

interface Notice {
  gen: number;
  heading: string;
  body: ReactNode;
}

/**
 * Credit family F-3d Issue credit note's confirm (UX key 100 with R1-1, RF-3, FC-2; f3-fe-lead-design.md R-6, FP-5; the F-2b
 * IssueInvoiceDialog shape). Initial focus on **Go back** (money-moving, irreversible: IA L-6). Names the return and the invoice,
 * lists each credited line as "Order line {line}: {item}, {qty}" with the served unit, and shows **no amount**. Nothing is typed.
 * A refusal renders inside under **Not issued**; a final one leaves Close. Props only; no money import; branches on `kind`.
 */
export function IssueCreditNoteDialog({ returnNumber, invoiceNumber, lines, run, issueCode, onClose, fallbackFocusRef, onIssueStarted }: IssueCreditNoteDialogProps) {
  const back = useRef<HTMLButtonElement>(null);
  const bannerRef = useRef<HTMLParagraphElement>(null);
  const gen = useRef(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [final, setFinal] = useState(false);

  const show = (heading: string, body: ReactNode) => {
    gen.current += 1;
    setNotice({ gen: gen.current, heading, body });
  };

  const issue = async () => {
    if (busy || final) return;
    onIssueStarted?.();
    setBusy(true);
    let r: IssueCreditDialogResult;
    try {
      r = await run();
    } catch {
      r = { kind: 'lost', cause: 'unreachable', message: ISSUE_CREDIT_NOTE.unknownAfterLoss };
    }
    // F-3b H-1: on `done` the page closes the dialog (and may navigate); busy is kept so no second press lands meanwhile.
    if (r.kind === 'done') {
      onClose({ done: true });
      return;
    }
    setBusy(false);
    switch (r.kind) {
      case 'refused':
        if (r.final) setFinal(true);
        show(
          NOT_ISSUED,
          r.link !== undefined ? (
            <>
              {r.message} <Link href={r.link.href}>{r.link.text}</Link>
            </>
          ) : (
            r.message
          ),
        );
        return;
      case 'forbidden': {
        const label = (issueCode !== null ? PERMISSION_LABELS[issueCode]?.label : undefined) ?? '';
        show(
          NOT_ISSUED,
          <>
            {SALES_FORBIDDEN.before}
            <em>{label}</em>
            {SALES_FORBIDDEN.after}
          </>,
        );
        return;
      }
      case 'lost':
        show(r.cause === 'unreachable' ? COULD_NOT_REACH : WENT_WRONG, r.message);
        return;
      case 'session-ended':
        return;
    }
  };

  const dismiss = () => onClose({ done: false });

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) dismiss();
      }}
      title={ISSUE_CREDIT_NOTE.title(returnNumber)}
      description={
        <>
          <p>{ISSUE_CREDIT_NOTE.summaryInvoice(invoiceNumber)}</p>
          <p>{ISSUE_CREDIT_NOTE.body(returnNumber, invoiceNumber)}</p>
          <h3>{ISSUE_CREDIT_NOTE.linesHeading}</h3>
          <ul>
            {lines.map((l) => (
              <li key={l.id} data-credit-line="">
                {ISSUE_CREDIT_NOTE.linePrefix(l.lineNumber, SALES_RETURN_PAGE.itemCell(l.sku, l.name))}
                <SpokenQuantity served={l.quantity} unit={l.unit} />
              </li>
            ))}
          </ul>
          <p>{ISSUE_CREDIT_NOTE.bodyFinal}</p>
          <p>{ISSUE_CREDIT_NOTE.noVoid(invoiceNumber)}</p>
          <p>{ISSUE_CREDIT_NOTE.bodyRecord}</p>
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
          {final ? ISSUE_CREDIT_NOTE.close : ISSUE_CREDIT_NOTE.cancel}
        </Button>
      )}
      {final ? null : (
        <Button variant="primary" loading={busy} onClick={() => void issue()}>
          {ISSUE_CREDIT_NOTE.confirm}
        </Button>
      )}
    </Dialog>
  );
}
