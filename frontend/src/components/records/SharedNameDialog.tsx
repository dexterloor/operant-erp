'use client';

import { useRef, type RefObject } from 'react';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';

/** The family's words (`copy/customers.ts`, `copy/suppliers.ts` `SHARED_NAME`). */
export interface SharedNameCopy {
  heading: (name: string) => string;
  body: string;
  saveAnyway: string;
  restoreAnyway: string;
  createAnyway: string;
  cancel: string;
}

export interface SharedNameDialogProps {
  open: boolean;
  copy: SharedNameCopy;
  /** The Name as sent (Save, Create: the refused body's `name`) or the stored name (Restore). */
  name: string;
  /** Which confirm label shows: **Save anyway**, **Restore anyway** or, on a create page, **Create anyway**. */
  action: 'save' | 'restore' | 'create';
  /** The one resend is in flight: confirm shows its loading state, Cancel is hidden, Escape and outside clicks do nothing. */
  busy: boolean;
  onConfirm: () => void;
  /** Cancel, Escape or an outside click while not busy: sends nothing. */
  onCancel: () => void;
  /** The page's `<h1>`, for when the element that opened the dialog has gone (ui `Dialog`'s rule). */
  fallbackFocusRef: RefObject<HTMLElement | null>;
}

/** The confirm label per action. */
const CONFIRM_LABEL = { save: 'saveAnyway', restore: 'restoreAnyway', create: 'createAnyway' } as const satisfies Record<SharedNameDialogProps['action'], keyof SharedNameCopy>;

/**
 * The shared-name dialog, props only: the customer and supplier
 * screens show it when a name is refused because another record has it, each with its own words. Heading, body, then
 * **Cancel** and **Save anyway** / **Restore anyway** / **Create anyway**. Initial focus on Cancel. On close focus
 * returns where it was when the dialog opened (ui `Dialog`), else to `fallbackFocusRef`. While `busy` (the
 * resend in flight) Cancel is hidden and the dialog cannot be dismissed. Imported only by the customer and
 * supplier components and routes (architecture.test.ts).
 */
export function SharedNameDialog({ open, copy, name, action, busy, onConfirm, onCancel, fallbackFocusRef }: SharedNameDialogProps) {
  const cancel = useRef<HTMLButtonElement>(null);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) onCancel();
      }}
      title={copy.heading(name)}
      description={<p>{copy.body}</p>}
      initialFocusRef={cancel}
      fallbackFocusRef={fallbackFocusRef}
      busy={busy}
    >
      {busy ? null : (
        <Button ref={cancel} onClick={onCancel}>
          {copy.cancel}
        </Button>
      )}
      <Button variant="primary" loading={busy} onClick={() => (busy ? undefined : onConfirm())}>
        {copy[CONFIRM_LABEL[action]]}
      </Button>
    </Dialog>
  );
}
