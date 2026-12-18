'use client';

import { useRef } from 'react';
import { SWITCH_PERSON } from '@/copy/people';
import { Banner } from '@/components/ui/Banner';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import type { PersonDialogProps } from './DeletePersonDialog';

/**
 * "Switch off {name}'s account?" / "Switch on {name}'s account?" (person-switch-design.md Revision 1 C2-3), on the Delete
 * and Restore dialogs' contract. Off takes roles away, so it has Delete's danger tone and button, and three paragraphs; on
 * has Restore's two. Every paragraph describes the dialog (R4-4 L-6); initial focus is Cancel; refusals render inside (4b-4).
 */
export function SwitchPersonDialog({ to, open, onOpenChange, name, busy, notice, onConfirm, fallbackFocusRef }: PersonDialogProps & { to: 'off' | 'on' }) {
  const cancel = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLParagraphElement>(null);
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      tone={to === 'off' ? 'danger' : 'default'}
      title={SWITCH_PERSON[to].title(name)}
      description={
        to === 'off' ? (
          <>
            <p>{SWITCH_PERSON.off.body1(name)}</p>
            <p>{SWITCH_PERSON.off.body2}</p>
            <p>{SWITCH_PERSON.off.body3}</p>
          </>
        ) : (
          <>
            <p>{SWITCH_PERSON.on.body1(name)}</p>
            <p>{SWITCH_PERSON.on.body2}</p>
          </>
        )
      }
      initialFocusRef={cancel}
      busy={busy}
      fallbackFocusRef={fallbackFocusRef}
      refusal={
        notice
          ? {
              id: String(notice.id),
              headingRef: heading,
              content: (
                // R1-1: focus moves to the heading and carries the announcement, so the banner takes no live role.
                <Banner tone="danger" live="none" heading={notice.heading} ref={heading}>
                  <p>{notice.body}</p>
                </Banner>
              ),
            }
          : null
      }
    >
      {/* M-1 / R-2, as in the Restore dialog: no Cancel while the request is in flight; it returns with the answer. */}
      {busy ? null : (
        <Button ref={cancel} onClick={() => onOpenChange(false)}>
          {SWITCH_PERSON.cancel}
        </Button>
      )}
      <Button variant={to === 'off' ? 'destructive' : 'primary'} loading={busy} onClick={onConfirm}>
        {SWITCH_PERSON[to].confirm}
      </Button>
    </Dialog>
  );
}
