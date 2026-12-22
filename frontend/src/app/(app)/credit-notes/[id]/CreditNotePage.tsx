'use client';

import { useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import Link from 'next/link';
import { RegionError } from '@/components/states/PageStates';
import { DateTime } from '@/components/ui/DateTime';
import { LiveRegion, useLiveRegion } from '@/components/ui/LiveRegion';
import { SpokenQuantity } from '@/components/ui/SpokenQuantity';
import { TableScroll } from '@/components/ui/TableScroll';
import { COULD_NOT_REACH, WENT_WRONG } from '@/copy/headings';
import { CREDIT_NOTE_PAGE, creditReasonLabel } from '@/copy/sales';
import type { CreditNote } from '@/lib/api/sales';
import { ACTION_DEADLINES_MS, startDeadline } from '@/lib/bff/deadline';
import { readOf } from '@/lib/bff/reads';
import { renderMoney } from '@/lib/format/money';
import { loadCreditNoteUnits, type CreditNoteUnitsLoad } from '@/lib/sales/creditNotes';
import type { ItemUnits } from '@/lib/sales/load';
import { focusWasLost } from '../../ArchivableList';
import { useArrivalMessage } from '../../arrivalMessage';
import { useApiCaller, useViewerTimeZone } from '../../BffProvider';
import listStyles from '../../Lists.module.css';
import styles from '../CreditNotes.module.css';

export interface CreditNotePageProps {
  /** GetCreditNote on first render. */
  creditNote: CreditNote;
  /** For a GetItem holder, each item's unit (read on the server), or the lines part's own failure; null units otherwise. */
  units: CreditNoteUnitsLoad;
  /** May use GetItem (computed on the server): quantities show (with their unit) only then, and the item is a link. */
  canReadUnits: boolean;
  /** Passes INVOICE_GATES: the invoice number is a link only then. */
  canOpenInvoice: boolean;
  /** Passes RETURN_GATES: the return number is a link only then (plain text otherwise). */
  canOpenReturn: boolean;
}

/**
 * The credit-note page (UX key 98; read-only: a credit note is never changed, deleted or undone, which `readOnlyNote` says). The
 * h1 is the credit note number. Facts: Invoice · Return (or `noReturn` for a credit made without a return) · Reason · Issued ·
 * Issued by · Total. Then `noteEffect` (the served total, rendered), `readOnlyNote`, `noteAdjustment` when no goods came back,
 * and the lines. Every amount goes through `renderMoney` in the note's currency (R17-2); `return_decisions` is never rendered
 * (F3-R1), even when served; the shipped quantity is not shown (R-25).
 */
export function CreditNotePage({ creditNote: c, units, canReadUnits, canOpenInvoice, canOpenReturn }: CreditNotePageProps) {
  const timeZone = useViewerTimeZone();
  // Credit family F-3d (R-6): the sentence Issue credit note left for this page (`ISSUE_CREDIT_NOTE.issuedArrival`, numbers only),
  // announced once after `RouteFocus` has moved focus to the h1.
  const { message, announce } = useLiveRegion();
  useArrivalMessage(`/credit-notes/${c.id}`, announce);
  const invoice = c.invoice;
  const ret = c.sales_return;
  return (
    <section className={listStyles.page}>
      <header className={listStyles.header}>
        <h1 tabIndex={-1}>{CREDIT_NOTE_PAGE.title(c.credit_note_number)}</h1>
      </header>
      {/* Mounted from first render, empty, so it never arrives already speaking. */}
      <LiveRegion message={message} visuallyHidden />
      <dl className={styles.fields}>
        <dt>{CREDIT_NOTE_PAGE.invoice}</dt>
        <dd>{canOpenInvoice ? <Link href={`/invoices/${invoice.id}`}>{invoice.invoice_number}</Link> : invoice.invoice_number}</dd>
        <dt>{CREDIT_NOTE_PAGE.returnFact}</dt>
        <dd>{ret === null ? CREDIT_NOTE_PAGE.noReturn : canOpenReturn ? <Link href={`/sales-returns/${ret.id}`}>{ret.sales_return_number}</Link> : ret.sales_return_number}</dd>
        <dt>{CREDIT_NOTE_PAGE.reason}</dt>
        <dd>{creditReasonLabel(c.reason)}</dd>
        <dt>{CREDIT_NOTE_PAGE.issued}</dt>
        <dd>
          <DateTime value={c.issued_at} form="date-time" timeZone={timeZone} />
        </dd>
        <dt>{CREDIT_NOTE_PAGE.issuedBy}</dt>
        <dd>{c.issued_by.display_name}</dd>
        <dt>{CREDIT_NOTE_PAGE.total}</dt>
        <dd>{renderMoney(c.total_amount, c.currency_code)}</dd>
      </dl>
      <div className={styles.notes}>
        <p>{CREDIT_NOTE_PAGE.noteEffect(renderMoney(c.total_amount, c.currency_code), invoice.invoice_number)}</p>
        <p>{CREDIT_NOTE_PAGE.readOnlyNote}</p>
        {ret === null ? <p>{CREDIT_NOTE_PAGE.noteAdjustment}</p> : null}
      </div>
      <CreditNoteLinesSection creditNote={c} initial={units} canReadUnits={canReadUnits} />
    </section>
  );
}

/**
 * The lines (D-12). For a GetItem holder: Order line · Item (`{sku} — {name}`, a link) · Credited (the served decimal with the
 * item's unit, spoken) · Amount (`renderMoney`). Without GetItem: no quantity column at all, the item as text, and
 * `noUnitsNote`. A failed units read is this section's own region error with Retry (the facts above stay); after Retry, focus
 * moves to the Lines heading if the button took it (FE-D1).
 */
function CreditNoteLinesSection({ creditNote, initial, canReadUnits }: { creditNote: CreditNote; initial: CreditNoteUnitsLoad; canReadUnits: boolean }) {
  const caller = useApiCaller();
  const heading = useId();
  const [load, setLoad] = useState<{ gen: number; value: CreditNoteUnitsLoad }>({ gen: 0, value: initial });
  const [retrying, setRetrying] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const retry = async () => {
    if (retrying) return;
    setRetrying(true);
    const d = startDeadline(ACTION_DEADLINES_MS.reread);
    const r = await loadCreditNoteUnits(readOf(caller), creditNote, canReadUnits, d.signal).catch((): CreditNoteUnitsLoad => ({ kind: 'server-error' }));
    d.cancel();
    setRetrying(false);
    if (r.kind === 'session-ended') return;
    flushSync(() => setLoad((cur) => ({ gen: cur.gen + 1, value: r })));
    if (focusWasLost()) headingRef.current?.focus();
  };
  const v = load.value;
  return (
    <section aria-labelledby={heading}>
      <h2 id={heading} ref={headingRef} tabIndex={-1}>
        {CREDIT_NOTE_PAGE.linesHeading}
      </h2>
      {v.kind !== 'ok' ? (
        <RegionError key={`lines-${load.gen}`} heading={v.kind === 'unreachable' ? COULD_NOT_REACH : WENT_WRONG} body={CREDIT_NOTE_PAGE.linesLoadFailed} retrying={retrying} onRetry={() => void retry()} autoFocus={load.gen > 0} />
      ) : (
        <LinesTable headingId={heading} creditNote={creditNote} units={canReadUnits ? v.units : null} />
      )}
    </section>
  );
}

function LinesTable({ headingId, creditNote, units }: { headingId: string; creditNote: CreditNote; units: ItemUnits | null }) {
  const withUnits = units !== null;
  return (
    <>
      <TableScroll labelledBy={headingId}>
        <table className={listStyles.table}>
          <thead>
            <tr>
              <th scope="col">{CREDIT_NOTE_PAGE.orderLine}</th>
              <th scope="col">{CREDIT_NOTE_PAGE.item}</th>
              {withUnits ? <th scope="col">{CREDIT_NOTE_PAGE.credited}</th> : null}
              <th scope="col">{CREDIT_NOTE_PAGE.lineAmount}</th>
            </tr>
          </thead>
          <tbody>
            {creditNote.lines.map((l) => {
              const item = CREDIT_NOTE_PAGE.itemCell(l.inventory_item.sku, l.inventory_item.name);
              return (
                <tr key={l.id}>
                  <td>{l.fulfilment_line.sales_order_line.line_number}</td>
                  <td>{withUnits ? <Link href={`/items/${l.inventory_item.id}`}>{item}</Link> : item}</td>
                  {withUnits ? (
                    <td>
                      <SpokenQuantity served={l.quantity} unit={units[l.inventory_item.id] ?? ''} />
                    </td>
                  ) : null}
                  <td>{renderMoney(l.amount, creditNote.currency_code)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableScroll>
      {withUnits ? null : <p className={listStyles.muted}>{CREDIT_NOTE_PAGE.noUnitsNote}</p>}
    </>
  );
}
