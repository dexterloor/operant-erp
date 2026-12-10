'use client';

import { useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import Link from 'next/link';
import { RegionError } from '@/components/states/PageStates';
import { Chip } from '@/components/ui/Chip';
import { DateTime } from '@/components/ui/DateTime';
import { LiveRegion, useLiveRegion } from '@/components/ui/LiveRegion';
import { SpokenQuantity } from '@/components/ui/SpokenQuantity';
import { COULD_NOT_REACH, WENT_WRONG } from '@/copy/headings';
import { returnCreditLabel, returnReasonLabel, SALES_RETURN_PAGE } from '@/copy/sales';
import type { SalesReturn } from '@/lib/api/sales';
import { ACTION_DEADLINES_MS, startDeadline } from '@/lib/bff/deadline';
import { readOf } from '@/lib/bff/reads';
import type { ItemUnits } from '@/lib/sales/load';
import { loadReturnUnits, returnCreditKey, type ReturnCreditKey, type ReturnCreditNotesLoad, type ReturnUnitsLoad } from '@/lib/sales/returns';
import { focusWasLost } from '../../ArchivableList';
import { useArrivalMessage } from '../../arrivalMessage';
import { useApiCaller, useViewerTimeZone } from '../../BffProvider';
import listStyles from '../../Lists.module.css';
import styles from '../Returns.module.css';
import { ReturnCreditNotesSection } from './ReturnCreditNotesSection';

export interface ReturnPageProps {
  /** GetSalesReturn on first render. */
  salesReturn: SalesReturn;
  /** For a GetItem holder, each item's unit (read on the server), or the lines part's own failure; null units otherwise. */
  units: ReturnUnitsLoad;
  /** May use GetItem (computed on the server): quantities show (with their unit) only then, and the item is a link. */
  canReadUnits: boolean;
  /** Passes SHIPMENT_GATES: the shipment number is a link only then (plain for finance). */
  canOpenShipment: boolean;
  /** Passes INVOICE_GATES: the stamp invoice number is a link only then (plain for the warehouse operator). */
  canOpenInvoice: boolean;
  /**
   * Credit family F-3c (R-7): for a ListCreditNotes holder, the Credit notes section's first page (read on the server, cut to
   * `{id, number, reason, issuedAt}`); null (no section, no read) for anyone else.
   */
  creditNotes?: ReturnCreditNotesLoad | null;
  /** Passes CREDIT_NOTE_GATES: each credit note number in the section is a link only then. */
  canOpenCreditNote?: boolean;
}

/**
 * The return page (UX key 93; read-only: a return is never changed or deleted, which `readOnlyNote` says). The h1 is the return
 * number, its credit label beside it (key 91, text, never colour alone). Facts: Shipment · Invoice (the stamp, or `noInvoice`)
 * · Reason · Came back · Recorded · Recorded by · Credit. Then the credit note (FP-10), the lines, and (Credit family F-3c,
 * for a ListCreditNotes holder) the Credit notes section, number · reason · issued, never a total. No money anywhere (R17-3);
 * `quantity_covered_by_adjustment` and `adjustment_decisions` are never rendered (F3-R1), even when served.
 */
export function ReturnPage({ salesReturn: r, units, canReadUnits, canOpenShipment, canOpenInvoice, creditNotes = null, canOpenCreditNote = false }: ReturnPageProps) {
  const timeZone = useViewerTimeZone();
  // Credit family F-3b (D-8 arrival): the sentence Record return left for this page (`RECORD_RETURN.recordedArrival`, number
  // only), announced once after `RouteFocus` has moved focus to the h1.
  const { message, announce } = useLiveRegion();
  useArrivalMessage(`/sales-returns/${r.id}`, announce);
  const key = returnCreditKey(r);
  const shipment = r.fulfilment;
  return (
    <section className={listStyles.page}>
      <header className={listStyles.header}>
        <h1 tabIndex={-1}>{SALES_RETURN_PAGE.title(r.sales_return_number)}</h1>
        <Chip>{returnCreditLabel(key)}</Chip>
      </header>
      {/* Mounted from first render, empty, so it never arrives already speaking. */}
      <LiveRegion message={message} visuallyHidden />
      <dl className={styles.fields}>
        <dt>{SALES_RETURN_PAGE.shipment}</dt>
        <dd>{canOpenShipment ? <Link href={`/fulfilments/${shipment.id}`}>{shipment.fulfilment_number}</Link> : shipment.fulfilment_number}</dd>
        <dt>{SALES_RETURN_PAGE.invoice}</dt>
        <dd>{r.invoice === null ? SALES_RETURN_PAGE.noInvoice : canOpenInvoice ? <Link href={`/invoices/${r.invoice.id}`}>{r.invoice.invoice_number}</Link> : r.invoice.invoice_number}</dd>
        <dt>{SALES_RETURN_PAGE.reason}</dt>
        <dd>{returnReasonLabel(r.reason)}</dd>
        <dt>{SALES_RETURN_PAGE.cameBack}</dt>
        <dd>
          <DateTime value={r.returned_at} form="date-time" timeZone={timeZone} />
        </dd>
        <dt>{SALES_RETURN_PAGE.recorded}</dt>
        <dd>
          <DateTime value={r.created_at} form="date-time" timeZone={timeZone} />
        </dd>
        <dt>{SALES_RETURN_PAGE.recordedBy}</dt>
        <dd>{r.recorded_by.display_name}</dd>
        <dt>{SALES_RETURN_PAGE.credit}</dt>
        <dd>{returnCreditLabel(key)}</dd>
      </dl>
      <div className={styles.notes}>
        <p>{SALES_RETURN_PAGE.readOnlyNote}</p>
        <CreditNote salesReturn={r} creditKey={key} />
      </div>
      <ReturnLinesSection salesReturn={r} initial={units} canReadUnits={canReadUnits} />
      {creditNotes !== null ? <ReturnCreditNotesSection salesReturnId={r.id} initial={creditNotes} canOpenCreditNote={canOpenCreditNote} /> : null}
    </section>
  );
}

/**
 * The credit-state note (R-3; FP-10; RA-1). Decision owed: `decisionOwedReason`, and `noteBlocked` beneath it when the invoice
 * is also paid. Invoice already paid: `noteBlocked`, which names no invoice and links none (RA-1, RA-2: the stamp need not be
 * the paid live invoice). Credit owed: `noteOwed` on `credit_target`. Set against the bill: `noteDeducts`. Otherwise
 * `noteNone`. (`noteOwedPassive` arrives with Issue credit note in F-3d: naming `IssueCreditNote` here would need its gate
 * wired first.)
 */
function CreditNote({ salesReturn: r, creditKey }: { salesReturn: SalesReturn; creditKey: ReturnCreditKey }) {
  if (creditKey === 'decisionOwed') {
    return (
      <>
        <p data-credit-note="">{SALES_RETURN_PAGE.decisionOwedReason(r.sales_return_number)}</p>
        {r.credit_blocked_by_payment === true ? <p data-credit-note="">{SALES_RETURN_PAGE.noteBlocked}</p> : null}
      </>
    );
  }
  if (creditKey === 'blockedByPayment') return <p data-credit-note="">{SALES_RETURN_PAGE.noteBlocked}</p>;
  if (creditKey === 'toCredit' && r.credit_target !== null) return <p data-credit-note="">{SALES_RETURN_PAGE.noteOwed(r.credit_target.invoice_number)}</p>;
  if (creditKey === 'deducted') return <p data-credit-note="">{SALES_RETURN_PAGE.noteDeducts}</p>;
  return <p data-credit-note="">{SALES_RETURN_PAGE.noteNone}</p>;
}

/**
 * The lines (D-5). For a GetItem holder: Order line · Item (`{sku} — {name}`, a link) · Came back and Credited (each the served
 * decimal with the item's unit, spoken) · Put back into (the bin code, plain text: no bin page exists). Without GetItem: no
 * quantity columns at all, the item as text, and `noUnitsNote`. A failed units read is this section's own region error with
 * Retry (the facts above stay); after Retry, focus moves to the Lines heading if the button took it (FE-D1).
 */
function ReturnLinesSection({ salesReturn, initial, canReadUnits }: { salesReturn: SalesReturn; initial: ReturnUnitsLoad; canReadUnits: boolean }) {
  const caller = useApiCaller();
  const heading = useId();
  const [load, setLoad] = useState<{ gen: number; value: ReturnUnitsLoad }>({ gen: 0, value: initial });
  const [retrying, setRetrying] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const retry = async () => {
    if (retrying) return;
    setRetrying(true);
    const d = startDeadline(ACTION_DEADLINES_MS.reread);
    const r = await loadReturnUnits(readOf(caller), salesReturn, canReadUnits, d.signal).catch((): ReturnUnitsLoad => ({ kind: 'server-error' }));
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
        {SALES_RETURN_PAGE.linesHeading}
      </h2>
      {v.kind !== 'ok' ? (
        <RegionError key={`lines-${load.gen}`} heading={v.kind === 'unreachable' ? COULD_NOT_REACH : WENT_WRONG} body={SALES_RETURN_PAGE.unitsLoadFailed} retrying={retrying} onRetry={() => void retry()} autoFocus={load.gen > 0} />
      ) : (
        <LinesTable salesReturn={salesReturn} units={canReadUnits ? v.units : null} />
      )}
    </section>
  );
}

function LinesTable({ salesReturn, units }: { salesReturn: SalesReturn; units: ItemUnits | null }) {
  const withUnits = units !== null;
  return (
    <>
      <table className={listStyles.table}>
        <thead>
          <tr>
            <th scope="col">{SALES_RETURN_PAGE.orderLine}</th>
            <th scope="col">{SALES_RETURN_PAGE.item}</th>
            {withUnits ? <th scope="col">{SALES_RETURN_PAGE.quantity}</th> : null}
            {withUnits ? <th scope="col">{SALES_RETURN_PAGE.credited}</th> : null}
            <th scope="col">{SALES_RETURN_PAGE.putBackInto}</th>
          </tr>
        </thead>
        <tbody>
          {salesReturn.lines.map((l) => {
            const item = SALES_RETURN_PAGE.itemCell(l.inventory_item.sku, l.inventory_item.name);
            const unit = withUnits ? (units[l.inventory_item.id] ?? '') : '';
            return (
              <tr key={l.id}>
                <td>{l.fulfilment_line.sales_order_line.line_number}</td>
                <td>{withUnits ? <Link href={`/items/${l.inventory_item.id}`}>{item}</Link> : item}</td>
                {withUnits ? (
                  <td>
                    <SpokenQuantity served={l.quantity} unit={unit} />
                  </td>
                ) : null}
                {withUnits ? (
                  <td>
                    <SpokenQuantity served={l.quantity_credited} unit={unit} />
                  </td>
                ) : null}
                <td>{l.storage_location.code}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {withUnits ? null : <p className={listStyles.muted}>{SALES_RETURN_PAGE.noUnitsNote}</p>}
    </>
  );
}
