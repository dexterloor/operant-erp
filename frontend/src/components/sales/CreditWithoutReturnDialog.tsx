'use client';

import { useRef, type RefObject } from 'react';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { SpokenQuantity } from '@/components/ui/SpokenQuantity';
import { CREDIT_WITHOUT_RETURN } from '@/copy/sales';
import { renderEnteredQuantity } from '@/lib/format/quantity';

/** One line the dialog repeats. `line` is its order line as the table names it; `unitPrice` is already rendered. */
export interface CreditedLine {
  readonly id: string;
  readonly line: string;
  readonly item: string;
  readonly quantity: string;
  readonly unit: string;
  readonly unitPrice: string;
}

export interface CreditWithoutReturnDialogProps {
  invoiceNumber: string;
  customer: string;
  reason: string;
  lines: readonly CreditedLine[];
  /** The numbers of the returns ticked as different goods. */
  different: readonly string[];
  /** While the page checks for newer credits and sends: nothing closes the dialog. */
  busy: boolean;
  onIssue: () => void;
  onClose: () => void;
  fallbackFocusRef: RefObject<HTMLElement | null>;
}

/**
 * The confirm before a credit without a return is issued. It opens on **Go back**: money moves, and nothing undoes it. It repeats what
 * the form holds, each line with its unit price, and shows no total. The page sends, closes it, and says what happened. Props only.
 */
export function CreditWithoutReturnDialog({ invoiceNumber, customer, reason, lines, different, busy, onIssue, onClose, fallbackFocusRef }: CreditWithoutReturnDialogProps) {
  const back = useRef<HTMLButtonElement>(null);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
      title={CREDIT_WITHOUT_RETURN.dialogTitle(invoiceNumber)}
      description={
        <>
          <p>{CREDIT_WITHOUT_RETURN.dialogCustomer(customer)}</p>
          <p>{CREDIT_WITHOUT_RETURN.dialogReason(reason)}</p>
          <h3>{CREDIT_WITHOUT_RETURN.dialogLines}</h3>
          <ul>
            {lines.map((l) => (
              <li key={l.id} data-credit-line="">
                {CREDIT_WITHOUT_RETURN.dialogLineBefore(l.line, l.item)}
                <SpokenQuantity served={renderEnteredQuantity(l.quantity)} unit={l.unit} />
                {CREDIT_WITHOUT_RETURN.dialogLineAfter(l.unitPrice)}
              </li>
            ))}
          </ul>
          {different.map((ret) => (
            <p key={ret}>{CREDIT_WITHOUT_RETURN.dialogDifferent(ret)}</p>
          ))}
          {different.length > 0 ? <p>{CREDIT_WITHOUT_RETURN.dialogTwice}</p> : null}
          <p>{CREDIT_WITHOUT_RETURN.dialogFinal}</p>
          <p>{CREDIT_WITHOUT_RETURN.dialogNoVoid(invoiceNumber)}</p>
          <p>{CREDIT_WITHOUT_RETURN.dialogTell}</p>
        </>
      }
      initialFocusRef={back}
      fallbackFocusRef={fallbackFocusRef}
      busy={busy}
    >
      {busy ? null : (
        <Button ref={back} onClick={onClose}>
          {CREDIT_WITHOUT_RETURN.cancel}
        </Button>
      )}
      <Button variant="primary" loading={busy} onClick={onIssue}>
        {CREDIT_WITHOUT_RETURN.confirm}
      </Button>
    </Dialog>
  );
}
