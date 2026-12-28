'use client';

import type { FormEvent, ReactNode, RefObject } from 'react';
import Link from 'next/link';
import { CircleAlert } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { SpokenQuantity } from '@/components/ui/SpokenQuantity';
import { TableScroll } from '@/components/ui/TableScroll';
import { TextField } from '@/components/ui/TextField';
import { CREDIT_WITHOUT_RETURN } from '@/copy/sales';
import { unitSuffixSpoken } from '@/copy/units';
import { ADJUSTMENT_REASONS, type AdjustmentReason } from '@/lib/sales/invoices';
import { comesFirst, type PendingReturn } from '@/lib/sales/returns';
import styles from './Sales.module.css';

/** One row of the table: a shipped line of the invoice. `line` names its order line, and which part of it when it was shipped in several. */
export interface CreditRow {
  readonly id: string;
  readonly line: string;
  readonly item: string;
  readonly unit: string;
  /** Already rendered: this form never sees an amount. */
  readonly unitPrice: string;
  readonly shipped: string;
  readonly billed: string;
  readonly credited: string;
}

/** The Credit field's id for a row, so the page can move focus to it. */
export const creditFieldId = (rowId: string) => `credit-${rowId}-quantity`;
/** The first reason's id, the focus target of `reasonRequired`. */
export const CREDIT_REASON_FIRST_ID = 'credit-reason-first';

export interface CreditWithoutReturnFormProps {
  /** The id of the page's heading, which names the table's box. */
  headingId: string;
  currency: string;
  /** Some order line has several rows: the form then says what they are. */
  inParts: boolean;
  rows: readonly CreditRow[];
  reason: AdjustmentReason | null;
  reasonError: string | undefined;
  onReason: (reason: AdjustmentReason) => void;
  entries: ReadonlyMap<string, string>;
  errors: ReadonlyMap<string, string>;
  onType: (rowId: string, quantity: string) => void;
  /** The waiting returns with goods from the order lines a quantity is typed on. */
  returns: readonly PendingReturn[];
  /** False when the shipment's returns couldn't all be read. */
  returnsComplete: boolean;
  ticked: ReadonlySet<string>;
  onTick: (returnId: string, on: boolean) => void;
  /** Passes RETURN_GATES: each return is a link only then. */
  canOpenReturn: boolean;
  onSubmit: () => void;
  /** The Go back link (to the invoice), from the page. */
  cancel: ReactNode;
  submitRef: RefObject<HTMLButtonElement | null>;
}

/**
 * The Credit without a return form. Props only: the page holds the entries, runs the checks and sends. The reason, then a table with a
 * **Credit** box per shipped line, then the returns that may already bring those goods back, each with a box to say that they are other
 * goods. A return recorded by mistake has no box: the server never takes that answer. An unticked box stops nothing here, because the
 * return may be settled; the server says so when it isn't. No amount but the unit price, and no total. On narrow screens the rows stack
 * (`TableScroll`): each plain cell names itself with `data-label`, and the Credit cell carries none, because its field shows its own label.
 */
export function CreditWithoutReturnForm(props: CreditWithoutReturnFormProps) {
  const { headingId, currency, inParts, rows, reason, reasonError, onReason, entries, errors, onType, returns, returnsComplete, ticked, onTick, canOpenReturn, onSubmit, cancel, submitRef } = props;
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    onSubmit();
  };
  return (
    <form method="post" noValidate className={styles.form} onSubmit={submit}>
      <fieldset className={styles.choiceField} aria-describedby={reasonError ? 'credit-reason-error' : undefined}>
        <legend>{CREDIT_WITHOUT_RETURN.reasonLegend}</legend>
        {ADJUSTMENT_REASONS.map((r, i) => (
          <div key={r}>
            <input type="radio" id={i === 0 ? CREDIT_REASON_FIRST_ID : `credit-reason-${r}`} name="reason" value={r} checked={reason === r} aria-describedby={`credit-reason-${r}-hint`} onChange={() => onReason(r)} />
            <label htmlFor={i === 0 ? CREDIT_REASON_FIRST_ID : `credit-reason-${r}`}>{CREDIT_WITHOUT_RETURN.reasons[r].label}</label>
            <p id={`credit-reason-${r}-hint`} className={styles.hint}>
              {CREDIT_WITHOUT_RETURN.reasons[r].hint}
            </p>
          </div>
        ))}
        {reasonError ? (
          <span id="credit-reason-error" className={styles.error}>
            <CircleAlert aria-hidden="true" width={16} height={16} strokeWidth={1.5} />
            <span>{reasonError}</span>
          </span>
        ) : null}
      </fieldset>
      <p className={styles.hint}>{CREDIT_WITHOUT_RETURN.leaveEmpty}</p>
      {inParts ? <p className={styles.hint}>{CREDIT_WITHOUT_RETURN.partsNote}</p> : null}
      <TableScroll labelledBy={headingId} stack="tablet">
        <table className={styles.table} aria-labelledby={headingId}>
          <thead>
            <tr>
              <th scope="col">{CREDIT_WITHOUT_RETURN.orderLine}</th>
              <th scope="col">{CREDIT_WITHOUT_RETURN.item}</th>
              <th scope="col" data-number>{CREDIT_WITHOUT_RETURN.unitPrice(currency)}</th>
              <th scope="col" data-number>{CREDIT_WITHOUT_RETURN.shipped}</th>
              <th scope="col" data-number>{CREDIT_WITHOUT_RETURN.billed}</th>
              <th scope="col" data-number>{CREDIT_WITHOUT_RETURN.credited}</th>
              <th scope="col" data-number>{CREDIT_WITHOUT_RETURN.credit}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td data-label={CREDIT_WITHOUT_RETURN.orderLine}>{r.line}</td>
                <td data-label={CREDIT_WITHOUT_RETURN.item}>{r.item}</td>
                <td data-number data-label={CREDIT_WITHOUT_RETURN.unitPrice(currency)}>{r.unitPrice}</td>
                <td data-number data-label={CREDIT_WITHOUT_RETURN.shipped}>
                  <SpokenQuantity served={r.shipped} unit={r.unit} />
                </td>
                <td data-number data-label={CREDIT_WITHOUT_RETURN.billed}>
                  <SpokenQuantity served={r.billed} unit={r.unit} />
                </td>
                <td data-number data-label={CREDIT_WITHOUT_RETURN.credited}>
                  <SpokenQuantity served={r.credited} unit={r.unit} />
                </td>
                <td data-number>
                  <TextField
                    id={creditFieldId(r.id)}
                    name="quantity"
                    label={CREDIT_WITHOUT_RETURN.credit}
                    aria-label={CREDIT_WITHOUT_RETURN.creditName(r.line, r.item)}
                    error={errors.get(r.id)}
                    value={entries.get(r.id) ?? ''}
                    onChange={(e) => onType(r.id, e.target.value)}
                    inputMode="decimal"
                    autoComplete="off"
                    spellCheck={false}
                    suffix={{ shown: r.unit, spoken: unitSuffixSpoken(r.unit) }}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
      {returns.length > 0 ? (
        <section aria-labelledby="credit-returns-heading">
          <h2 id="credit-returns-heading">{CREDIT_WITHOUT_RETURN.returnsHeading}</h2>
          {returns.map((r) => (
            <div key={r.id} data-waiting-return="">
              <p>{comesFirst(r) ? CREDIT_WITHOUT_RETURN.returnInError(r.number) : CREDIT_WITHOUT_RETURN.returnWaiting(r.number)}</p>
              {r.decisionOwed ? <p>{CREDIT_WITHOUT_RETURN.returnDecide(r.number)}</p> : null}
              {canOpenReturn ? (
                <p>
                  <Link href={`/sales-returns/${r.id}`}>{CREDIT_WITHOUT_RETURN.returnLink(r.number)}</Link>
                </p>
              ) : null}
              {r.inError ? null : <Checkbox checked={ticked.has(r.id)} onCheckedChange={(on) => onTick(r.id, on)} label={CREDIT_WITHOUT_RETURN.different(r.number)} />}
            </div>
          ))}
          {returns.some((r) => !r.inError) ? <p>{CREDIT_WITHOUT_RETURN.tickNote}</p> : null}
        </section>
      ) : null}
      {returnsComplete ? null : <p data-returns-incomplete="">{CREDIT_WITHOUT_RETURN.returnsNotAllShown}</p>}
      <div className={styles.actions}>
        <Button ref={submitRef} type="submit" variant="primary">
          {CREDIT_WITHOUT_RETURN.action}
        </Button>
        {cancel}
      </div>
    </form>
  );
}
