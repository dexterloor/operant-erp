'use client';

import type { FormEvent, ReactNode, RefObject } from 'react';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { SelectField } from '@/components/ui/SelectField';
import { TableScroll } from '@/components/ui/TableScroll';
import { TextField } from '@/components/ui/TextField';
import { FULFIL } from '@/copy/sales';
import { unitSuffixSpoken } from '@/copy/units';
import type { PickListLine } from '@/lib/api/sales';
import styles from './Sales.module.css';

/** One row's two inputs as typed: the Shipping-now text and the chosen location id ('' = the prompt). */
export interface ShipEntry {
  quantity: string;
  location: string;
}
/** One row's field sentences (key 21, 22, 30), each tied to its control by `aria-describedby`. */
export interface ShipRowErrors {
  quantity?: string;
  location?: string;
}

export interface FulfilFormProps {
  /** The id of the page's heading, which names the table's box. */
  headingId: string;
  /** Every line of the pick list, in served order. */
  lines: readonly PickListLine[];
  /** True for a line the form shows inputs for: something still to ship AND at least one candidate location (R1-1). */
  shippable: (line: PickListLine) => boolean;
  /** The table's first five cells of a row (Line · Item · Ordered · Shipped so far · Still to ship), from the page. */
  cells: (line: PickListLine) => ReactNode;
  /** A line without inputs: its Pick from cell's text (`nothingLeftToShip` or `nothingToPick`), from the page. */
  restOf: (line: PickListLine) => ReactNode;
  /** A location's option text (S-1a key 15: `{code}: {on hand} {unit} on hand`). */
  binLabel: (line: PickListLine, locationId: string) => string;
  entries: ReadonlyMap<string, ShipEntry>;
  errors: ReadonlyMap<string, ShipRowErrors>;
  onType: (lineId: string, field: keyof ShipEntry, value: string) => void;
  onSubmit: () => void;
  /** The dialog is open with this many rows to send, or closed (null). */
  confirming: number | null;
  warehouse: string;
  busy: boolean;
  onConfirm: () => void;
  onDismiss: () => void;
  submitRef: RefObject<HTMLButtonElement | null>;
  backRef: RefObject<HTMLButtonElement | null>;
}

/** The box's id and the select's id for a line, so the page can move focus to them. */
export const shipFieldId = (lineId: string, field: keyof ShipEntry) => `ship-${lineId}-${field}`;

/**
 * The Ship form (sales S-1b; b4-architecture.md Revision 14 R14-6, the receive form's twin; s1b-ux-copy.md Revision 1 —
 * FINAL §R1-1, §R1-4 keys 21b, 23, §R1-5). Props only (A-6): the page holds the entries, runs the checks and the
 * `CreateFulfilment` call (through `lib/sales/wired.ts`, under its held key) and maps every answer; this renders the
 * table with a **Shipping now** box (the line's unit as its suffix, read `unitSuffixSpoken`) and a **Pick from**
 * select over the line's candidate locations (no preselection, R8-5) per shippable line, the notes, Ship and its confirm
 * dialog (initial focus on Go back, which sends nothing). Every box starts empty (sales-plan R1-3 D-3). No money, no
 * figure of what is free to promise (R14-4). On a phone or tablet each line is a labelled block (Revision 24); the two field
 * cells carry no `data-label`, because each field shows its own label.
 */
export function FulfilForm({ headingId, lines, shippable, cells, restOf, binLabel, entries, errors, onType, onSubmit, confirming, warehouse, busy, onConfirm, onDismiss, submitRef, backRef }: FulfilFormProps) {
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    onSubmit();
  };
  return (
    <>
      <form method="post" noValidate className={styles.form} onSubmit={submit}>
        <p className={styles.muted}>{FULFIL.prefillNote}</p>
        <p className={styles.muted}>{FULFIL.splitNote}</p>
        <TableScroll labelledBy={headingId} stack="tablet">
          <table className={styles.table} aria-labelledby={headingId}>
            <thead>
              <tr>
                <th scope="col">{FULFIL.line}</th>
                <th scope="col">{FULFIL.item}</th>
                <th scope="col" data-number>{FULFIL.ordered}</th>
                <th scope="col" data-number>{FULFIL.shippedSoFar}</th>
                <th scope="col" data-number>{FULFIL.stillToShip}</th>
                <th scope="col" data-number>{FULFIL.shippingNow}</th>
                <th scope="col">{FULFIL.pickFrom}</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => {
                const id = l.sales_order_line.id;
                if (!shippable(l))
                  return (
                    <tr key={id}>
                      {cells(l)}
                      <td data-number />
                      <td data-label={FULFIL.pickFrom}>{restOf(l)}</td>
                    </tr>
                  );
                const n = l.sales_order_line.line_number;
                const entry = entries.get(id) ?? { quantity: '', location: '' };
                const err = errors.get(id) ?? {};
                const code = l.unit_of_measure_code;
                return (
                  <tr key={id}>
                    {cells(l)}
                    <td data-number>
                      <TextField
                        id={shipFieldId(id, 'quantity')}
                        name="quantity"
                        label={FULFIL.shippingNow}
                        aria-label={FULFIL.shippingNowName(n)}
                        error={err.quantity}
                        value={entry.quantity}
                        onChange={(e) => onType(id, 'quantity', e.target.value)}
                        inputMode="decimal"
                        autoComplete="off"
                        spellCheck={false}
                        suffix={{ shown: code, spoken: unitSuffixSpoken(code) }}
                      />
                    </td>
                    <td>
                      <SelectField
                        id={shipFieldId(id, 'location')}
                        name="storage_location_id"
                        label={FULFIL.pickFrom}
                        accessibleName={FULFIL.pickFromName(n)}
                        options={l.candidate_bins.map((b) => b.storage_location.id)}
                        labelOf={(locationId) => binLabel(l, locationId)}
                        value={entry.location}
                        onChange={(v) => onType(id, 'location', v)}
                        hints={[]}
                        error={err.location}
                        prompt={FULFIL.locationPrompt}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableScroll>
        <div className={styles.actions}>
          <Button ref={submitRef} type="submit" variant="primary" loading={busy}>
            {FULFIL.submit}
          </Button>
        </div>
      </form>
      {confirming !== null ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !busy) onDismiss();
          }}
          title={FULFIL.confirmTitle(warehouse)}
          description={<p>{FULFIL.confirmBody(confirming)}</p>}
          initialFocusRef={backRef}
          fallbackFocusRef={submitRef}
          busy={busy}
          refusal={null}
        >
          {busy ? null : <Button ref={backRef} onClick={onDismiss}>{FULFIL.confirmDismiss}</Button>}
          <Button variant="primary" loading={busy} onClick={onConfirm}>
            {FULFIL.confirmConfirm}
          </Button>
        </Dialog>
      ) : null}
    </>
  );
}
