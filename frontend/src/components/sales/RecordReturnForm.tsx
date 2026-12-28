'use client';

import type { FormEvent, ReactNode, RefObject } from 'react';
import { CircleAlert } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { SelectField } from '@/components/ui/SelectField';
import { SpokenQuantity } from '@/components/ui/SpokenQuantity';
import { TableScroll } from '@/components/ui/TableScroll';
import { TextField } from '@/components/ui/TextField';
import { locationKindLabel } from '@/copy/kinds';
import { RECORD_RETURN, SALES_RETURN_REASON, SALES_RETURN_REASON_HINT } from '@/copy/sales';
import { unitSuffixSpoken } from '@/copy/units';
import type { FulfilmentLine, ReturnBin } from '@/lib/api/sales';
import type { ReturnEntry } from '@/lib/sales/returns';
import styles from './Sales.module.css';

/** One row's field sentences, each tied to its control by `aria-describedby`. */
export interface ReturnRowErrors {
  quantity?: string;
  location?: string;
}

/** The box's id and the select's id for a line, so the page can move focus to them. */
export const returnFieldId = (lineId: string, field: keyof ReturnEntry) => `return-${lineId}-${field}`;
/** The first reason's id, the focus target of `reasonRequired`. */
export const RETURN_REASON_FIRST_ID = 'return-reason-first';

/**
 * What the page knows of an earlier attempt: nothing to say, sent with its answer lost, or found to have been recorded.
 */
export type EarlierAttempt = 'none' | 'unsure' | 'recorded';

export interface RecordReturnFormProps {
  /** The id of the page's heading, which names the table's box. */
  headingId: string;
  /** The shipment's lines, in served order. */
  lines: readonly FulfilmentLine[];
  /** The shipping warehouse's live locations (the select), or null on the fallback (each line's origin shown as a fact). */
  bins: readonly ReturnBin[] | null;
  reason: string;
  reasonError: string | undefined;
  onReason: (reason: string) => void;
  entries: ReadonlyMap<string, ReturnEntry>;
  errors: ReadonlyMap<string, ReturnRowErrors>;
  onType: (lineId: string, field: keyof ReturnEntry, value: string) => void;
  onSubmit: () => void;
  busy: boolean;
  /** The Go back link (to the shipment), from the page. */
  cancel: ReactNode;
  submitRef: RefObject<HTMLButtonElement | null>;
  /** The box is open with this many lines to send, or closed (null). */
  confirming: number | null;
  earlier: EarlierAttempt;
  onConfirm: () => void;
  onDismiss: () => void;
  backRef: RefObject<HTMLButtonElement | null>;
}

/**
 * The Record return form (Credit family F-3b; f3-fe-lead-design.md D-8 as replaced by R-4, R-5, FP-8, AC-8; UX key 96 with
 * RF-2, FC-3, FS-1). Props only (A-6): the page holds the reason and the entries, runs the checks and the `CreateSalesReturn`
 * call (through `lib/sales/wired.ts`, under its held key) and maps every answer; this renders the reason choices with their
 * hints, the location hint once above the table (RF-2), then a table with a **Came back** box (the line's unit as its
 * suffix) and, when the page offers it, a **Put back into** select over the shipping warehouse's live locations (kind word
 * from `copy/kinds.ts`, the origin marked) for EVERY reason (FP-8); on the fallback each line's origin location as a fact.
 * No stock figure, no money, no date field. After the form, never in it: the box that asks before the return is sent, because a
 * return is permanent. It opens on Go back, which sends nothing, and starts with what is known of an earlier attempt.
 */
export function RecordReturnForm({ headingId, lines, bins, reason, reasonError, onReason, entries, errors, onType, onSubmit, busy, cancel, submitRef, confirming, earlier, onConfirm, onDismiss, backRef }: RecordReturnFormProps) {
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    onSubmit();
  };
  const reasons = Object.keys(SALES_RETURN_REASON) as (keyof typeof SALES_RETURN_REASON)[];
  const hint = bins === null ? undefined : reason === 'recorded_in_error' ? `${RECORD_RETURN.lineLocationHint} ${RECORD_RETURN.lineLocationHintInError}` : RECORD_RETURN.lineLocationHint;
  const binById = new Map((bins ?? []).map((b) => [b.id, b]));
  return (
    <>
      <form method="post" noValidate className={styles.form} onSubmit={submit}>
        <fieldset className={styles.choiceField} aria-describedby={reasonError ? 'return-reason-error' : undefined}>
          <legend>{RECORD_RETURN.reasonLegend}</legend>
          {reasons.map((r, i) => (
            <div key={r}>
              <input type="radio" id={i === 0 ? RETURN_REASON_FIRST_ID : `return-reason-${r}`} name="reason" value={r} checked={reason === r} aria-describedby={`return-reason-${r}-hint`} onChange={() => onReason(r)} />
              <label htmlFor={i === 0 ? RETURN_REASON_FIRST_ID : `return-reason-${r}`}>{SALES_RETURN_REASON[r].label}</label>
              <p id={`return-reason-${r}-hint`} className={styles.hint}>
                {SALES_RETURN_REASON_HINT[r]}
              </p>
            </div>
          ))}
          {reasonError ? (
            <span id="return-reason-error" className={styles.error}>
              <CircleAlert aria-hidden="true" width={16} height={16} strokeWidth={1.5} />
              <span>{reasonError}</span>
            </span>
          ) : null}
        </fieldset>
        {hint !== undefined ? (
          <p id="return-location-hint" className={styles.hint}>
            {hint}
          </p>
        ) : null}
        <TableScroll labelledBy={headingId}>
          <table className={styles.table} aria-labelledby={headingId}>
            <thead>
              <tr>
                <th scope="col">{RECORD_RETURN.line}</th>
                <th scope="col">{RECORD_RETURN.item}</th>
                <th scope="col" data-number>{RECORD_RETURN.shipped}</th>
                <th scope="col" data-number>{RECORD_RETURN.cameBack}</th>
                <th scope="col">{RECORD_RETURN.putBackInto}</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => {
                const n = l.sales_order_line.line_number;
                const entry = entries.get(l.id) ?? { quantity: '', location: '' };
                const err = errors.get(l.id) ?? {};
                const code = l.unit_of_measure_code;
                const origin = l.storage_location;
                const originArchived = bins !== null && !binById.has(origin.id);
                return (
                  <tr key={l.id}>
                    <td>{n}</td>
                    <td>{RECORD_RETURN.itemCell(l.inventory_item.sku, l.inventory_item.name)}</td>
                    <td data-number>
                      <SpokenQuantity served={l.quantity} unit={code} />
                    </td>
                    <td data-number>
                      <TextField
                        id={returnFieldId(l.id, 'quantity')}
                        name="quantity"
                        label={RECORD_RETURN.cameBack}
                        aria-label={RECORD_RETURN.lineQuantity(n)}
                        error={err.quantity}
                        value={entry.quantity}
                        onChange={(e) => onType(l.id, 'quantity', e.target.value)}
                        inputMode="decimal"
                        autoComplete="off"
                        spellCheck={false}
                        suffix={{ shown: code, spoken: unitSuffixSpoken(code) }}
                      />
                    </td>
                    <td>
                      {bins === null ? (
                        <>
                          <p>{RECORD_RETURN.goesBackTo(origin.code)}</p>
                          {err.location ? (
                            // commit RED M-1: the id the page's focus move targets, so a refusal on the fallback is focused and read.
                            <span id={returnFieldId(l.id, 'location')} tabIndex={-1} className={styles.error}>
                              <CircleAlert aria-hidden="true" width={16} height={16} strokeWidth={1.5} />
                              <span>{err.location}</span>
                            </span>
                          ) : null}
                        </>
                      ) : (
                        <SelectField
                          id={returnFieldId(l.id, 'location')}
                          name="storage_location_id"
                          label={RECORD_RETURN.putBackInto}
                          accessibleName={RECORD_RETURN.lineLocation(n)}
                          options={bins.map((b) => b.id)}
                          labelOf={(id) => {
                            const b = binById.get(id);
                            if (b === undefined) return id;
                            const kind = locationKindLabel(b.kind);
                            return b.id === origin.id ? RECORD_RETURN.optionOrigin(b.code, kind) : RECORD_RETURN.optionLabel(b.code, kind);
                          }}
                          value={entry.location}
                          onChange={(v) => onType(l.id, 'location', v)}
                          hints={originArchived ? [RECORD_RETURN.lineLocationOriginArchived(origin.code)] : []}
                          error={err.location}
                          prompt={originArchived ? RECORD_RETURN.locationPrompt : undefined}
                        />
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableScroll>
        <div className={styles.actions}>
          <Button ref={submitRef} type="submit" variant="primary" loading={busy}>
            {RECORD_RETURN.submit}
          </Button>
          {cancel}
        </div>
      </form>
      {confirming !== null ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !busy) onDismiss();
          }}
          title={RECORD_RETURN.confirmTitle}
          description={
            <>
              {earlier === 'unsure' ? <p>{RECORD_RETURN.confirmUnsure}</p> : earlier === 'recorded' ? <p>{RECORD_RETURN.confirmEarlier}</p> : null}
              <p>{RECORD_RETURN.confirmBody(confirming)}</p>
            </>
          }
          initialFocusRef={backRef}
          fallbackFocusRef={submitRef}
          busy={busy}
          refusal={null}
        >
          {busy ? null : <Button ref={backRef} onClick={onDismiss}>{RECORD_RETURN.confirmDismiss}</Button>}
          <Button variant="primary" loading={busy} onClick={onConfirm}>
            {RECORD_RETURN.confirmConfirm}
          </Button>
        </Dialog>
      ) : null}
    </>
  );
}
