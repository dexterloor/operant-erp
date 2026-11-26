'use client';

import { useRef, type RefObject } from 'react';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { SHARED_NAME } from '@/copy/customers';

export interface SharedNameDialogProps {
  open: boolean;
  /** The Name as sent (Save, Create: the refused body's `name`) or the stored name (Restore). */
  name: string;
  /** Which confirm label shows: **Save anyway**, **Restore anyway** or, on New customer, **Create anyway** (ST-9a; C-3 U-2). */
  action: 'save' | 'restore' | 'create';
  /** The one resend is in flight: confirm shows its loading state, Cancel is hidden, Escape and outside clicks do nothing. */
  busy: boolean;
  onConfirm: () => void;
  /** Cancel, Escape or an outside click while not busy: sends nothing. */
  onCancel: () => void;
  /** The page's `<h1>`, for when the element that opened the dialog has gone (ui `Dialog`'s rule). */
  fallbackFocusRef: RefObject<HTMLElement | null>;
}

/**
 * The customer screens' shared-name dialog (b4-architecture.md Revision 13 R13-1; `STATES.md` ST-9a, BK-47), props only.
 * Heading **Another customer is already called “{name}”.**, ST-9a's body, then **Cancel** and **Save anyway** /
 * **Restore anyway** / **Create anyway**. Initial focus on Cancel (X-3, UX TO CONFIRM). On close focus returns where it was when the dialog
 * opened (ui `Dialog`; r13-red M-2), else to `fallbackFocusRef`. While `busy` (the resend in flight, r13-red M-3) Cancel
 * is hidden and the dialog cannot be dismissed. Imported only from `components/customers/` and `app/(app)/customers/`
 * (architecture.test.ts).
 */
/** The confirm label per action (C-3 RED L-1: a three-key map, not a ternary). */
const CONFIRM_LABEL = { save: SHARED_NAME.saveAnyway, restore: SHARED_NAME.restoreAnyway, create: SHARED_NAME.createAnyway } as const;

export function SharedNameDialog({ open, name, action, busy, onConfirm, onCancel, fallbackFocusRef }: SharedNameDialogProps) {
  const cancel = useRef<HTMLButtonElement>(null);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) onCancel();
      }}
      title={SHARED_NAME.heading(name)}
      description={<p>{SHARED_NAME.body}</p>}
      initialFocusRef={cancel}
      fallbackFocusRef={fallbackFocusRef}
      busy={busy}
    >
      {busy ? null : (
        <Button ref={cancel} onClick={onCancel}>
          {SHARED_NAME.cancel}
        </Button>
      )}
      <Button variant="primary" loading={busy} onClick={() => (busy ? undefined : onConfirm())}>
        {CONFIRM_LABEL[action]}
      </Button>
    </Dialog>
  );
}
