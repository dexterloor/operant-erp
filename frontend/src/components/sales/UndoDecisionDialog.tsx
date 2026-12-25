'use client';

import { useRef, useState, type ReactNode, type RefObject } from 'react';
import { Banner } from '@/components/ui/Banner';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { DateTime } from '@/components/ui/DateTime';
import { Dialog } from '@/components/ui/Dialog';
import { SpokenQuantity } from '@/components/ui/SpokenQuantity';
import { COULD_NOT_REACH, NOT_UNDONE, PERMISSION_NEEDED, REFUSED_WITHOUT_MESSAGE, WENT_WRONG } from '@/copy/headings';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { decisionKindLabel, RETURN_DECISIONS, SALES_FORBIDDEN, SALES_FORBIDDEN_AGAIN, UNDO_DECISION } from '@/copy/sales';
import { formatList } from '@/lib/format/lists';
import type { CreditedReturn, DecisionDialogResult, DecisionRow } from '@/lib/sales/returns';
import styles from './Sales.module.css';

export interface UndoDecisionDialogProps {
  /** The return's number. */
  returnNumber: string;
  /** The decision to undo. */
  row: DecisionRow;
  /** The viewer's zone, for when the decision was recorded. */
  timeZone: string;
  /** The return has an invoice to credit now (`credit_target`): without one, undoing may not help. */
  hasCreditTarget: boolean;
  /** Undoes it, with the ids of the returns ticked. A throw is a lost answer. */
  run: (confirmed: readonly string[]) => Promise<DecisionDialogResult>;
  /** The code the write needs, for the permission's name on a 403. */
  decideCode: string | null;
  /** Called once: `done` after the page said so, otherwise after Keep decision or Escape. */
  onClose: (o: { done: boolean }) => void;
  fallbackFocusRef: RefObject<HTMLElement | null>;
}

interface Notice {
  gen: number;
  heading: string;
  body: ReactNode;
}

/**
 * Undo decision. Focus starts on Keep decision. When other goods on the order line were credited after the credit note, the server
 * refuses once and the dialog lists them, one box each and none ticked: a tick says that return's goods are different units, so
 * nothing asks for every box and only the ticked ones are sent. What the server still needs, it asks for again.
 */
export function UndoDecisionDialog({ returnNumber, row, timeZone, hasCreditTarget, run, decideCode, onClose, fallbackFocusRef }: UndoDecisionDialogProps) {
  const keep = useRef<HTMLButtonElement>(null);
  const bannerRef = useRef<HTMLParagraphElement>(null);
  const gen = useRef(0);
  const [busy, setBusy] = useState(false);
  /** The Undo button is gone: `keep` when the decision stays because the returns couldn't be shown, `close` otherwise. */
  const [final, setFinal] = useState<'keep' | 'close' | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [listed, setListed] = useState<readonly CreditedReturn[]>([]);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const { decision } = row;
  const cn = decision.credit_note.credit_note_number;
  const from = decision.shipped_from === undefined || decision.shipped_from.id === row.location.id ? null : decision.shipped_from.code;

  const show = (heading: string, body: ReactNode) => {
    gen.current += 1;
    setNotice({ gen: gen.current, heading, body });
  };
  const tick = (id: string, on: boolean) => {
    setTicked((cur) => {
      const next = new Set(cur);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const undo = async () => {
    if (busy || final !== null) return;
    setNotice(null);
    setBusy(true);
    let r: DecisionDialogResult;
    try {
      r = await run(listed.filter((x) => ticked.has(x.id)).map((x) => x.id));
    } catch {
      r = { kind: 'lost', cause: 'unreachable', message: UNDO_DECISION.cantTell };
    }
    if (r.kind === 'done') {
      onClose({ done: true });
      return;
    }
    setBusy(false);
    switch (r.kind) {
      case 'confirm': {
        // Asked a second time: a return is still not ticked. Ticks stay for the returns still listed.
        show(NOT_UNDONE, listed.length > 0 ? UNDO_DECISION.stillNeedsConfirming : UNDO_DECISION.checkBelow);
        setListed(r.returns);
        const ids = new Set(r.returns.map((x) => x.id));
        setTicked((cur) => new Set([...cur].filter((id) => ids.has(id))));
        return;
      }
      case 'refused':
        if (r.final) setFinal('close');
        show(NOT_UNDONE, r.message);
        return;
      case 'unlisted':
        setFinal('keep');
        show(NOT_UNDONE, UNDO_DECISION.notAllShown);
        return;
      case 'forbidden': {
        const words = r.unknown ? SALES_FORBIDDEN_AGAIN : SALES_FORBIDDEN;
        show(
          r.unknown ? PERMISSION_NEEDED : NOT_UNDONE,
          <>
            {r.unknown ? UNDO_DECISION.cantTell : null}
            {words.before}
            <em>{(decideCode !== null ? PERMISSION_LABELS[decideCode]?.label : undefined) ?? ''}</em>
            {words.after}
          </>,
        );
        return;
      }
      case 'lost':
        show(r.cause === 'unreachable' ? COULD_NOT_REACH : WENT_WRONG, r.message);
        return;
      case 'over':
      case 'quantity':
        show(NOT_UNDONE, REFUSED_WITHOUT_MESSAGE);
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
      title={UNDO_DECISION.title}
      description={
        <>
          <p>
            {UNDO_DECISION.which(row.lineNumber, returnNumber, row.location.code, cn, from)}
            <strong>{decisionKindLabel(decision.kind)}</strong>
            {decision.quantity !== null ? (
              <>
                {', '}
                <SpokenQuantity served={decision.quantity} unit={row.unit} />
              </>
            ) : null}
            {RETURN_DECISIONS.undidAt}
            <DateTime value={decision.recorded_at} form="date-time" timeZone={timeZone} />
          </p>
          <p>{UNDO_DECISION.always}</p>
          <p>{decision.kind === 'same' ? UNDO_DECISION.same(cn) : UNDO_DECISION.distinct}</p>
          {decision.kind === 'same' && !hasCreditTarget ? <p>{UNDO_DECISION.sameNoTarget}</p> : null}
        </>
      }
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
      {listed.length > 0 && final === null ? (
        <div className={styles.dialogField} data-credited-since="">
          <p>{UNDO_DECISION.creditedSince}</p>
          {listed.map((x) => (
            <Checkbox
              key={x.id}
              checked={ticked.has(x.id)}
              onCheckedChange={(on) => tick(x.id, on)}
              unavailable={busy}
              label={x.own ? UNDO_DECISION.differentOwn(x.number, formatList(x.locations), cn) : UNDO_DECISION.different(x.number, cn)}
            />
          ))}
          <p>{UNDO_DECISION.tickOnlyIfSure}</p>
          {decision.quantity !== null ? (
            <p>
              {UNDO_DECISION.cantConfirmBefore}
              <SpokenQuantity served={decision.quantity} unit={row.unit} />
              {UNDO_DECISION.cantConfirmAfter}
            </p>
          ) : null}
        </div>
      ) : null}
      {busy ? null : (
        <Button ref={keep} onClick={dismiss}>
          {final === 'close' ? UNDO_DECISION.close : UNDO_DECISION.cancel}
        </Button>
      )}
      {final !== null ? null : (
        <Button variant="destructive" loading={busy} onClick={() => void undo()}>
          {UNDO_DECISION.confirm}
        </Button>
      )}
    </Dialog>
  );
}
