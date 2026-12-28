'use client';

import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { ArchiveRestore } from 'lucide-react';
import { Banner } from '@/components/ui/Banner';
import { Button } from '@/components/ui/Button';
import { DateTime } from '@/components/ui/DateTime';
import { CANT_TELL, COULD_NOT_REACH, NOT_RESTORED, REFUSED_WITHOUT_MESSAGE, WENT_WRONG } from '@/copy/headings';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { PAGE_STATES } from '@/copy/shell';
import type { RestoreFailure, RestoreResult } from '@/lib/results';

/** The family's sentences for the archived banner and its Restore action (e.g. `WAREHOUSE_PAGE` + `RESTORE_WAREHOUSE`). */
export interface RestoreActionsCopy<S> {
  /** The banner heading around the archive date: **{archivedBefore}{date}{archivedAfter}**. */
  archivedBefore: string;
  archivedAfter: string;
  /** The button's label. */
  action: string;
  /** The after-message spoken on `restored` (and on `already-live` when the server sent no sentence). */
  after: (restored: S) => string;
  /**
   * Spoken on `already-live` in place of the server's sentence, when the family's copy has one (items R1-17, the W4
   * treatment: *"{sku} was already restored."*). Absent: the server's sentence as sent (warehouses), as before.
   */
  alreadyLive?: (restored: S) => string;
  /** The interrupted sentence (unreachable / server error). */
  interrupted: string;
  /** B-8's 403 sentence around the permission's label. */
  forbidden: { before: string; after: string };
}

/**
 * b4-architecture.md Revision 13 R13-1c (r13-red §3, Q-1 option A): ONE optional confirm step a family may put in front of
 * a restore answer of its own kind `C`. Code-blind: the predicate, the dialog and the resend all come from the family, and
 * nothing here names a family's rule, kind or copy. `resend` cannot return `C`, so the dialog cannot reopen from a resend.
 */
export interface RestoreConfirm<S, C extends { kind: string }> {
  /** Whether a FIRST answer is the family's confirm kind (no notice; the dialog opens). */
  needs: (r: RestoreResult<S> | C) => r is C;
  /**
   * The family's dialog, as a render function: this component owns `open` and `busy` (while busy the family hides its
   * Cancel and shows its confirm as loading, ui `Dialog`'s contract).
   */
  dialog: (step: { open: boolean; busy: boolean; onConfirm: () => void; onCancel: () => void }) => ReactNode;
  /** The confirmed request, sent once per confirm; its answer goes through the ordinary outcome switch. */
  resend: () => Promise<RestoreResult<S>>;
}

export interface RestoreActionsProps<S, C extends { kind: string } = never> {
  /** The served archive instant (the page renders this only while the record is archived). */
  archivedAt: string;
  copy: RestoreActionsCopy<S>;
  /** Holds the restore operation's codes (from the contract, ST-4c): without it, no button is rendered, never a disabled one. */
  canRestore: boolean;
  /** The restore itself. Caller contract: `restored` resolves after the re-read record is committed. */
  restore: () => Promise<RestoreResult<S> | C>;
  /** A family's one confirm step (the customers' and suppliers' shared-name dialog). Absent: behaviour is unchanged. */
  confirm?: RestoreConfirm<S, C>;
  /** The restore operation's permission code (B-8 reads its label), or null when the contract names none. */
  restoreCode: string | null;
  /** The viewer's IANA zone, from the session. Never read in render from the browser. */
  timeZone: string;
  /** Speaks the after-message in the page's live region. */
  announce: (message: string) => void;
  /** The page's `<h1>`: focus goes there after a restore, because the button that had focus is gone. */
  fallbackFocusRef: RefObject<HTMLElement | null>;
  /** Called once after a restore's message has been committed (the page refreshes its router cache then). */
  onRestored?: () => void;
}

/** Renders the family's confirm dialog with this component's step (a component, so its handlers are props, not render-time calls). */
function ConfirmSlot({ render, ...step }: { render: RestoreConfirm<unknown, { kind: string }>['dialog']; open: boolean; busy: boolean; onConfirm: () => void; onCancel: () => void }) {
  return <>{render(step)}</>;
}

interface Notice {
  id: number;
  heading: string;
  body: ReactNode;
}


/**
 * An archived record page's ST-9b banner and its **Restore** action (warehouses-ux-copy.md B-3 archived page, B-7 restore
 * rows; Revision 7 §2 step 4.2), props only. No dialog of its own: a family may supply one confirm step through `confirm`
 * (Revision 13 R13-1c); without it, behaviour is unchanged. A refusal shows under the banner with heading **Not restored**,
 * body as sent, its heading focused; the button stays, because the record is still archived and P1 asks for another
 * press. Nothing here reads a refusal code.
 *
 * Shared by families (Revision 8 R8-3, items plan I-0a; moved from `components/warehouses/WarehouseRestoreActions.tsx`):
 * the family's copy and result payload `S` come in as props, and nothing here imports a family's `copy/` or `lib/`
 * (architecture.test.ts).
 */
export function RestoreActions<S, C extends { kind: string } = never>({ archivedAt, copy, canRestore, restore, confirm, restoreCode, timeZone, announce, fallbackFocusRef, onRestored }: RestoreActionsProps<S, C>) {
  const [busy, setBusy] = useState(false);
  // R13-1c: the family's confirm step — closed (null), open, or sending its one resend.
  const [step, setStep] = useState<'open' | 'sending' | null>(null);
  const sending = useRef(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const noticeHeading = useRef<HTMLParagraphElement>(null);

  const noticeId = notice?.id ?? null;
  useLayoutEffect(() => {
    if (noticeId !== null) noticeHeading.current?.focus();
  }, [noticeId]);

  const noticeFor = (failure: RestoreFailure, id: number): Notice | null => {
    switch (failure.kind) {
      case 'refused':
        return { id, heading: NOT_RESTORED, body: failure.message !== '' ? failure.message : REFUSED_WITHOUT_MESSAGE };
      case 'not-found':
        return { id, heading: failure.earlierUnknown ? CANT_TELL : NOT_RESTORED, body: PAGE_STATES.notFoundInline };
      case 'forbidden': {
        const label = (restoreCode !== null ? PERMISSION_LABELS[restoreCode]?.label : undefined) ?? '';
        return {
          id,
          heading: failure.earlierUnknown ? CANT_TELL : NOT_RESTORED,
          body: (
            <>
              {copy.forbidden.before}
              <em>{label}</em>
              {copy.forbidden.after}
            </>
          ),
        };
      }
      case 'session-ended':
        return null;
      case 'unreachable':
        return { id, heading: COULD_NOT_REACH, body: copy.interrupted };
      case 'server-error':
        return { id, heading: WENT_WRONG, body: copy.interrupted };
    }
  };

  const run = async () => {
    if (busy) return;
    // An earlier refusal never survives a new press.
    setNotice(null);
    // FE-R9: after the guard, before the request. Emptying the region here, in its own render before the answer, makes
    // the after-sentence a change even when it repeats the last one word for word (a restore whose re-read failed, then
    // an archive made elsewhere learned through Retry, which writes nothing), so it is given again. On the warehouse page
    // `announce` is the page's counted writer, so the clear goes through it, never around it.
    announce('');
    setBusy(true);
    let result: RestoreResult<S> | C;
    try {
      result = await restore();
    } catch {
      result = { kind: 'unreachable' };
    } finally {
      setBusy(false);
    }
    // R13-1c: the family's own kind opens its dialog, with no notice. Without `confirm`, no answer reaches this path.
    if (confirm !== undefined && confirm.needs(result)) {
      setStep('open');
      return;
    }
    // With `C = never` (every family without `confirm`) this is the whole answer; a `C` without `confirm` falls to the
    // `never` branch below and is never shown as a refusal.
    settle(result as RestoreResult<S>);
  };

  const onConfirm = async () => {
    if (confirm === undefined || sending.current) return;
    sending.current = true;
    setStep('sending');
    let result: RestoreResult<S>;
    try {
      result = await confirm.resend();
    } catch {
      result = { kind: 'unreachable' };
    }
    sending.current = false;
    // FE-D1: the close is committed first (flushSync), then the outcome moves focus, then it announces. On `restored` the
    // page has already turned live, so this component (and the dialog) may be gone; the order still holds. The `flushSync`
    // is belt-and-braces: without it the close and the outcome batch into one commit and the layout-effect focus still runs
    // before Radix's close-focus timer, so no plant can tell the two apart (customers-c2b-commit-red.md §3 M12).
    flushSync(() => setStep(null));
    settle(result);
  };

  const settle = (result: RestoreResult<S>) => {
    switch (result.kind) {
      case 'restored':
      case 'already-live':
        // The record is live now (the action committed it): this banner and its button are gone. After a refusal that found
        // it live already, the server's sentence is spoken as sent; it is true at that moment.
        fallbackFocusRef.current?.focus();
        announce(result.kind !== 'already-live' ? copy.after(result) : copy.alreadyLive !== undefined ? copy.alreadyLive(result) : result.message !== '' ? result.message : copy.after(result));
        onRestored?.();
        return;
      case 'refused':
      case 'not-found':
      case 'forbidden':
      case 'session-ended':
      case 'unreachable':
      case 'server-error': {
        const next = noticeFor(result, (notice?.id ?? 0) + 1);
        if (next) setNotice(next);
        return;
      }
      default: {
        // A new kind of answer must be handled above, not routed to a refusal notice by default (RED L-3): the `never`
        // keeps that a compile-time duty. At run time the only way here is a family kind `C` passed without `confirm`
        // (`confirm` is optional whatever `C` is; customers-c2b-commit-red.md L-4). FE-R9 has already emptied the region,
        // so returning silently would look like a dead button: it is shown as a server error instead.
        const unhandled: never = result;
        void unhandled;
        const next = noticeFor({ kind: 'server-error' }, (notice?.id ?? 0) + 1);
        if (next) setNotice(next);
        return;
      }
    }
  };

  return (
    <>
      <Banner
        tone="neutral"
        heading={
          <>
            {copy.archivedBefore}
            <DateTime value={archivedAt} form="date" timeZone={timeZone} />
            {copy.archivedAfter}
          </>
        }
        action={
          canRestore ? (
            <Button icon={<ArchiveRestore aria-hidden="true" width={16} height={16} strokeWidth={1.5} />} loading={busy} onClick={() => void run()}>
              {copy.action}
            </Button>
          ) : undefined
        }
      />
      {notice ? (
        <Banner tone="danger" live="none" heading={notice.heading} ref={noticeHeading}>
          <p>{notice.body}</p>
        </Banner>
      ) : null}
      {confirm !== undefined ? (
        <ConfirmSlot
          render={confirm.dialog}
          open={step !== null}
          busy={step === 'sending'}
          onConfirm={() => void onConfirm()}
          // Cancel sends nothing and shows nothing; the banner and Restore stay, and ui `Dialog` returns focus to the
          // element that opened it.
          onCancel={() => {
            if (!sending.current) setStep(null);
          }}
        />
      ) : null}
    </>
  );
}
