'use client';

import { useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import { CircleAlert } from 'lucide-react';
import { Banner } from '@/components/ui/Banner';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { SpokenQuantity } from '@/components/ui/SpokenQuantity';
import { TextField } from '@/components/ui/TextField';
import { COULD_NOT_REACH, NOT_RECORDED, PERMISSION_NEEDED, REFUSED_WITHOUT_MESSAGE, WENT_WRONG } from '@/copy/headings';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { creditReasonLabel, RECORD_DECISION, SALES_FORBIDDEN, SALES_FORBIDDEN_AGAIN } from '@/copy/sales';
import { unitSuffixSpoken } from '@/copy/units';
import { renderQuantity } from '@/lib/format/quantity';
import { distinctIsRuledOut, isAllZeros, isBlankQuantity, RETURN_QUANTITY, type DecisionChoice, type DecisionDialogResult, type UndecidedRow } from '@/lib/sales/returns';
import styles from './Sales.module.css';

export interface RecordDecisionDialogProps {
  /** The return's number. */
  returnNumber: string;
  /** What is to be decided, as last read: its most and least may change while the dialog is open. */
  row: UndecidedRow;
  /** Records the choice. A throw is a lost answer. */
  run: (choice: DecisionChoice) => Promise<DecisionDialogResult>;
  /** The code the write needs, for the permission's name on a 403. */
  decideCode: string | null;
  /** Called once: `done` after the page said so, otherwise after Go back, Close or Escape. */
  onClose: (o: { done: boolean }) => void;
  fallbackFocusRef: RefObject<HTMLElement | null>;
}

interface Notice {
  gen: number;
  heading: string;
  body: ReactNode;
}

/** The place the credited units shipped from, when it isn't where the returned goods did; null when it is. */
const creditFrom = (row: UndecidedRow): string | null => (row.entry.shipped_from.id === row.location.id ? null : row.entry.shipped_from.code);

/**
 * Record decision: are the goods that came back units a credit note already credited? Focus starts on Go back, neither choice is
 * chosen and the quantity is empty: a wrong *Already credited* leaves the customer short, a wrong *All different* pays twice.
 * *All different* is open to everyone and says that only an owner can record it; it is switched off only when the served least
 * already rules it out. The typed quantity's shape is checked here, its limit by the server.
 */
export function RecordDecisionDialog({ returnNumber, row, run, decideCode, onClose, fallbackFocusRef }: RecordDecisionDialogProps) {
  const id = useId();
  const back = useRef<HTMLButtonElement>(null);
  const bannerRef = useRef<HTMLParagraphElement>(null);
  const firstChoice = useRef<HTMLInputElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const gen = useRef(0);
  const [busy, setBusy] = useState(false);
  const [final, setFinal] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [picked, setPicked] = useState<DecisionChoice['kind'] | null>(null);
  const [quantity, setQuantity] = useState('');
  const [choiceError, setChoiceError] = useState('');
  const [quantityError, setQuantityError] = useState('');
  const { entry, unit } = row;
  const cn = entry.credit_note.credit_note_number;
  const otherLocation = creditFrom(row);
  const ruledOut = distinctIsRuledOut(entry);
  // A reading while the dialog is open can rule out a choice already made: it is then no choice.
  const choice = picked === 'distinct' && ruledOut ? null : picked;

  const show = (heading: string, body: ReactNode) => {
    gen.current += 1;
    setNotice({ gen: gen.current, heading, body });
  };
  const pick = (kind: DecisionChoice['kind']) => {
    if (busy || (kind === 'distinct' && ruledOut)) return;
    setPicked(kind);
    setChoiceError('');
    setQuantityError('');
  };

  const record = async () => {
    if (busy || final) return;
    if (choice === null) {
      setChoiceError(RECORD_DECISION.choiceRequired);
      firstChoice.current?.focus();
      return;
    }
    const typed = quantity.trim();
    if (choice === 'same' && (isBlankQuantity(typed) || !RETURN_QUANTITY.test(typed) || isAllZeros(typed))) {
      setQuantityError(isBlankQuantity(typed) ? RECORD_DECISION.quantityRequired : RECORD_DECISION.quantityInvalid);
      field.current?.focus();
      return;
    }
    setNotice(null);
    setBusy(true);
    let r: DecisionDialogResult;
    try {
      r = await run(choice === 'same' ? { kind: 'same', quantity: typed } : { kind: 'distinct' });
    } catch {
      r = { kind: 'lost', cause: 'unreachable', message: RECORD_DECISION.cantTell };
    }
    // On `done` the page closes the dialog; busy is kept so no second press lands meanwhile.
    if (r.kind === 'done') {
      onClose({ done: true });
      return;
    }
    setBusy(false);
    switch (r.kind) {
      case 'refused':
        if (r.final) setFinal(true);
        show(NOT_RECORDED, r.message);
        return;
      case 'over':
        show(
          NOT_RECORDED,
          <>
            {RECORD_DECISION.overBefore}
            <SpokenQuantity served={r.atMost} unit={unit} />
            {RECORD_DECISION.overAfter}
          </>,
        );
        return;
      case 'quantity':
        setQuantityError(RECORD_DECISION.quantityInvalid);
        field.current?.focus();
        return;
      case 'forbidden': {
        const words = r.unknown ? SALES_FORBIDDEN_AGAIN : SALES_FORBIDDEN;
        show(
          r.unknown ? PERMISSION_NEEDED : NOT_RECORDED,
          <>
            {r.unknown ? RECORD_DECISION.cantTell : null}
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
      case 'confirm':
      case 'unlisted':
        show(NOT_RECORDED, REFUSED_WITHOUT_MESSAGE);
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
      title={RECORD_DECISION.title(row.lineNumber, returnNumber, row.location.code)}
      description={
        <>
          <p>{RECORD_DECISION.body(cn, creditReasonLabel(entry.reason))}</p>
          {otherLocation !== null ? <p>{RECORD_DECISION.otherLocation(otherLocation)}</p> : null}
          {ruledOut ? (
            <p>
              {RECORD_DECISION.atLeastBefore(cn)}
              <SpokenQuantity served={entry.quantity_at_least} unit={unit} />
              {RECORD_DECISION.atLeastAfter}
            </p>
          ) : null}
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
      {final ? null : (
        <div className={styles.dialogField}>
          <fieldset className={styles.choiceField} aria-describedby={choiceError !== '' ? `${id}-choice-error` : undefined}>
            <legend>{RECORD_DECISION.legend}</legend>
            <div>
              {/* Focus comes here when no choice was made, so the error is read here too. */}
              <input ref={firstChoice} type="radio" id={`${id}-same`} name={`${id}-choice`} value="same" checked={choice === 'same'} aria-describedby={choiceError !== '' ? `${id}-choice-error ${id}-same-hint` : `${id}-same-hint`} onChange={() => pick('same')} />
              <label htmlFor={`${id}-same`}>{RECORD_DECISION.same}</label>
              <p id={`${id}-same-hint`} className={styles.hint}>
                {RECORD_DECISION.sameHint(cn)}
              </p>
            </div>
            {choice === 'same' ? (
              <TextField
                ref={field}
                id={`${id}-quantity`}
                label={RECORD_DECISION.howMany}
                hint={RECORD_DECISION.atMost(renderQuantity(entry.quantity_at_most))}
                error={quantityError}
                aria-required="true"
                value={quantity}
                onChange={(e) => {
                  setQuantity(e.target.value);
                  setQuantityError('');
                }}
                readOnly={busy}
                inputMode="decimal"
                autoComplete="off"
                spellCheck={false}
                suffix={{ shown: unit, spoken: unitSuffixSpoken(unit) }}
              />
            ) : null}
            <div>
              <input type="radio" id={`${id}-distinct`} name={`${id}-choice`} value="distinct" checked={choice === 'distinct'} aria-disabled={ruledOut || undefined} aria-describedby={`${id}-distinct-hint`} onChange={() => pick('distinct')} />
              <label htmlFor={`${id}-distinct`}>{RECORD_DECISION.distinct}</label>
              <div id={`${id}-distinct-hint`} className={styles.hint}>
                <p>{RECORD_DECISION.distinctHint(cn)}</p>
                {ruledOut ? (
                  <p>
                    {RECORD_DECISION.notPossibleBefore}
                    <SpokenQuantity served={entry.quantity_at_least} unit={unit} />
                    {RECORD_DECISION.notPossibleAfter}
                  </p>
                ) : null}
              </div>
            </div>
            {choiceError !== '' ? (
              <span id={`${id}-choice-error`} className={styles.error}>
                <CircleAlert aria-hidden="true" width={16} height={16} strokeWidth={1.5} />
                <span>{choiceError}</span>
              </span>
            ) : null}
          </fieldset>
          <p>{RECORD_DECISION.someOnly}</p>
          <p>{RECORD_DECISION.closing}</p>
        </div>
      )}
      {busy ? null : (
        <Button ref={back} onClick={dismiss}>
          {final ? RECORD_DECISION.close : RECORD_DECISION.cancel}
        </Button>
      )}
      {final ? null : (
        <Button variant="primary" loading={busy} onClick={() => void record()}>
          {RECORD_DECISION.confirm}
        </Button>
      )}
    </Dialog>
  );
}
