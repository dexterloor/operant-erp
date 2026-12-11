'use client';

import { useRef, useState, type ReactNode, type RefObject } from 'react';
import Link from 'next/link';
import { Banner } from '@/components/ui/Banner';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { COULD_NOT_REACH, NOT_ISSUED, WENT_WRONG } from '@/copy/headings';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { ISSUE_INVOICE, SALES_FORBIDDEN } from '@/copy/sales';
import type { IssueInvoiceDialogResult } from '@/lib/sales/invoices';

export interface IssueInvoiceDialogProps {
  /** The shipment's number (the title's `{shipment}`). */
  shipmentNumber: string;
  /** The page's Issue invoice run; never throws past here (a throw is a lost answer, `unreachable`). */
  run: () => Promise<IssueInvoiceDialogResult>;
  /** `gateCode('IssueInvoice')`, for the permission label on a 403 (null when the contract names none). */
  issueCode: string | null;
  /** Called once: `done` after the page's run said the dialog closes (the page commits the close, moves focus and speaks); otherwise after Go back / Close / Escape. */
  onClose: (o: { done: boolean }) => void;
  fallbackFocusRef: RefObject<HTMLElement | null>;
  /** Called once per Issue invoice press that will send a request, just before it: the page empties what it last said. */
  onIssueStarted?: () => void;
}

interface Notice {
  gen: number;
  heading: string;
  body: ReactNode;
}

/**
 * `sentence` with the one occurrence of `link.text` rendered as a link (the last one: an invoice number sits after the
 * shipment number in every sentence that carries both). The words stay UX's, byte for byte; only the number is a link.
 */
export function withLinkedNumber(sentence: string, link: { readonly text: string; readonly href: string }): ReactNode {
  const at = sentence.lastIndexOf(link.text);
  if (at < 0) return sentence;
  return (
    <>
      {sentence.slice(0, at)}
      <Link href={link.href}>{link.text}</Link>
      {sentence.slice(at + link.text.length)}
    </>
  );
}

/**
 * Invoices F-2b Issue invoice's dialog (f2-ux-copy.md key 82 with R1-1, RF-1…RF-4; f2-fe-lead-design.md D-6 as replaced by
 * Revision 1 R-3 and FA-1; the sales `ConfirmSalesOrderDialog` shape). Default tone, initial focus on **Go back** (issuing
 * can't be undone by the issuer, so it is confirmed: IA L-6). The body is UX's four sentences — what it bills, where the due
 * date comes from, that it can't be changed, that the customer isn't told — and **no amount**: none is served before issuing
 * and the screen does no sums. Nothing is typed; the request carries no body.
 *
 * A refusal renders inside under **Not issued**, its heading takes focus (the shared `Dialog`), and the dialog stays open: a
 * final one (already invoiced, the four rule sentences, numbers exhausted) removes Issue invoice and leaves **Close**; a
 * not-final one keeps both. A 403 names the Issue invoices permission. A lost answer shows the page's sentence (`notIssued`
 * or `unknown`) under COULD_NOT_REACH / WENT_WRONG and keeps Issue invoice. Props only; no money import; branches on `kind`,
 * never on a code.
 */
export function IssueInvoiceDialog({ shipmentNumber, run, issueCode, onClose, fallbackFocusRef, onIssueStarted }: IssueInvoiceDialogProps) {
  const back = useRef<HTMLButtonElement>(null);
  const bannerRef = useRef<HTMLParagraphElement>(null);
  const gen = useRef(0);
  const [opened] = useState(() => shipmentNumber);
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
    let r: IssueInvoiceDialogResult;
    try {
      r = await run();
    } catch {
      r = { kind: 'lost', cause: 'unreachable', message: ISSUE_INVOICE.unknown(opened) };
    }
    setBusy(false);
    switch (r.kind) {
      case 'done':
        onClose({ done: true });
        return;
      case 'refused':
        if (r.final) setFinal(true);
        show(NOT_ISSUED, r.link !== undefined ? withLinkedNumber(r.message, r.link) : r.message);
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
      title={ISSUE_INVOICE.title(opened)}
      description={
        <>
          <p>{ISSUE_INVOICE.bodyAmount}</p>
          <p>{ISSUE_INVOICE.bodyDue}</p>
          <p>{ISSUE_INVOICE.bodyFinal}</p>
          <p>{ISSUE_INVOICE.bodyRecord}</p>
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
          {final ? ISSUE_INVOICE.close : ISSUE_INVOICE.cancel}
        </Button>
      )}
      {final ? null : (
        <Button variant="primary" loading={busy} onClick={() => void issue()}>
          {ISSUE_INVOICE.confirm}
        </Button>
      )}
    </Dialog>
  );
}
