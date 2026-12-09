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
import { INVOICE_PAGE, invoiceStatusLabel, salesCustomerRef } from '@/copy/sales';
import type { Invoice, InvoiceLine } from '@/lib/api/sales';
import { ACTION_DEADLINES_MS, startDeadline } from '@/lib/bff/deadline';
import { readOf } from '@/lib/bff/reads';
import { formatDate, formatDateTime } from '@/lib/format/dates';
import { renderMoney } from '@/lib/format/money';
import { invoiceStatusKey, isZeroAmount, loadInvoiceLinesWithUnits, showsAmountDue, type InvoiceLinesWithUnits } from '@/lib/sales/invoices';
import type { ItemUnits } from '@/lib/sales/load';
import { useArrivalMessage } from '../../arrivalMessage';
import { focusWasLost } from '../../ArchivableList';
import { useApiCaller, useViewerTimeZone } from '../../BffProvider';
import listStyles from '../../Lists.module.css';
import styles from '../Invoices.module.css';

export interface InvoicePageProps {
  /** GetInvoice on first render. */
  invoice: Invoice;
  /** The lines and, for a GetItem holder, each item's unit (read on the server), or the section's own failure. */
  lines: InvoiceLinesWithUnits;
  /** May use GetItem (computed on the server): quantities show (with their unit) only then, and the item is a link (D-5). */
  canReadUnits: boolean;
  /** May use GetCustomer (computed on the server): the customer is a link only then. */
  canOpenCustomer: boolean;
  /** Passes SHIPMENT_GATES (computed on the server): the shipment number is a link only then. */
  canOpenShipment: boolean;
}

/**
 * The invoice page (UX key 80; IA L-5a: read-only — an invoice is never changed or deleted, which `readOnlyNote` says). The h1
 * is the invoice number, its status label beside it (D-13, text, never colour alone). The facts: Customer (`{code} — {name}`,
 * a link for a GetCustomer holder) · Shipment (its number, a link for a viewer passing SHIPMENT_GATES) · Issued and Due (DT-3,
 * the viewer's zone) · Total · Credited (only when not zero) · Amount due (only when the derived status is Not due yet or
 * Overdue, FA-3) · Paid and Recorded by (only once a payment is recorded). No sales order and no issuer: neither is served.
 * Then the status note (key 80), and the lines. Every amount goes through `renderMoney` in the invoice's currency (R16-3).
 * Invoices F-2b: the page owns a polite status region, mounted empty from first render, which speaks once the message Issue
 * invoice left for this page (`ISSUE_INVOICE.after`, number only) through `useArrivalMessage`, after `RouteFocus` has moved
 * focus to the h1. The region is visually hidden; the page's own facts are the sentence's durable twin.
 */
export function InvoicePage({ invoice, lines: initialLines, canReadUnits, canOpenCustomer, canOpenShipment }: InvoicePageProps) {
  const timeZone = useViewerTimeZone();
  const key = invoiceStatusKey(invoice);
  const credited = !isZeroAmount(invoice.amount_credited);
  const customerText = salesCustomerRef(invoice.customer.code, invoice.customer.name);
  const shipment = invoice.fulfilment;
  const note = statusNote(invoice, key, timeZone);
  const { message, announce } = useLiveRegion();
  useArrivalMessage(`/invoices/${invoice.id}`, announce);
  return (
    <section className={listStyles.page}>
      <header className={listStyles.header}>
        <h1 tabIndex={-1}>{INVOICE_PAGE.title(invoice.invoice_number)}</h1>
        <Chip>{invoiceStatusLabel(key, invoice.status)}</Chip>
      </header>
      {/* Mounted from first render, empty, so it never arrives already speaking. */}
      <LiveRegion message={message} visuallyHidden />
      <dl className={styles.fields}>
        <dt>{INVOICE_PAGE.customer}</dt>
        <dd>{canOpenCustomer ? <Link href={`/customers/${invoice.customer.id}`}>{customerText}</Link> : customerText}</dd>
        <dt>{INVOICE_PAGE.shipment}</dt>
        <dd>{canOpenShipment ? <Link href={`/fulfilments/${shipment.id}`}>{shipment.fulfilment_number}</Link> : shipment.fulfilment_number}</dd>
        <dt>{INVOICE_PAGE.issued}</dt>
        <dd>
          <DateTime value={invoice.issued_at} form="date-time" timeZone={timeZone} />
        </dd>
        <dt>{INVOICE_PAGE.due}</dt>
        <dd>
          <DateTime value={invoice.due_at} form="date-time" timeZone={timeZone} />
        </dd>
        <dt>{INVOICE_PAGE.total}</dt>
        <dd>{renderMoney(invoice.total_amount, invoice.currency_code)}</dd>
        {credited ? (
          <>
            <dt>{INVOICE_PAGE.credited}</dt>
            <dd>{renderMoney(invoice.amount_credited, invoice.currency_code)}</dd>
          </>
        ) : null}
        {showsAmountDue(invoice) ? (
          <>
            <dt>{INVOICE_PAGE.amountDue}</dt>
            <dd>{renderMoney(invoice.amount_due, invoice.currency_code)}</dd>
          </>
        ) : null}
        {invoice.paid_at !== null && invoice.paid_by !== null ? (
          <>
            <dt>{INVOICE_PAGE.paid}</dt>
            <dd>
              <DateTime value={invoice.paid_at} form="date-time" timeZone={timeZone} />
            </dd>
            <dt>{INVOICE_PAGE.recordedBy}</dt>
            <dd>{invoice.paid_by.display_name}</dd>
          </>
        ) : null}
      </dl>
      <div className={styles.notes}>
        <p>{INVOICE_PAGE.readOnlyNote}</p>
        {note.map((sentence) => (
          <p key={sentence}>{sentence}</p>
        ))}
      </div>
      <InvoiceLinesSection invoice={invoice} initial={initialLines} canReadUnits={canReadUnits} creditedColumns={credited} />
    </section>
  );
}

/**
 * Key 80's status note, by derived status: Not due yet → `noteUnpaid`, Overdue → `noteOverdue` (each with DT-3's due date,
 * then `notePartlyCredited` when something has been credited), Credited in full → `noteCredited`, Paid → `notePaid` (DT-1
 * date and who recorded it), Void → `noteVoid`; an unknown served status → none. `notePaidNoVoid` is for a VoidInvoice holder
 * only and arrives with Void (F-2d).
 */
function statusNote(invoice: Invoice, key: ReturnType<typeof invoiceStatusKey>, timeZone: string): string[] {
  const partly = !isZeroAmount(invoice.amount_credited) ? [INVOICE_PAGE.notePartlyCredited(renderMoney(invoice.amount_credited, invoice.currency_code))] : [];
  if (key === 'unpaid') return [INVOICE_PAGE.noteUnpaid(formatDateTime(invoice.due_at, timeZone)), ...partly];
  if (key === 'overdue') return [INVOICE_PAGE.noteOverdue(formatDateTime(invoice.due_at, timeZone)), ...partly];
  if (key === 'credited') return [INVOICE_PAGE.noteCredited];
  if (key === 'paid' && invoice.paid_at !== null && invoice.paid_by !== null) return [INVOICE_PAGE.notePaid(formatDate(invoice.paid_at, timeZone), invoice.paid_by.display_name)];
  if (key === 'void') return [INVOICE_PAGE.noteVoid];
  return [];
}

/**
 * The lines (D-5). For a GetItem holder: Order line · Item (`{sku} — {name}`, a link) · Quantity (the served decimal and the
 * item's unit, spoken; R15-4) · Unit price ({currency}) · Amount, and — only when the invoice has a credit — Credited (a
 * quantity, with its unit) · Credited amount. Without GetItem: no quantity column at all (no quantity without its unit), the
 * item as text, and `noUnitsNote` under the table. A failed read (lines or units) is this section's own region error with
 * Retry: the facts above stay. After Retry, focus moves to the Lines heading if the button took it (FE-D1); a 401 commits
 * nothing.
 */
function InvoiceLinesSection({ invoice, initial, canReadUnits, creditedColumns }: { invoice: Invoice; initial: InvoiceLinesWithUnits; canReadUnits: boolean; creditedColumns: boolean }) {
  const caller = useApiCaller();
  const heading = useId();
  const [load, setLoad] = useState<{ gen: number; value: InvoiceLinesWithUnits }>({ gen: 0, value: initial });
  const [retrying, setRetrying] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const retry = async () => {
    if (retrying) return;
    setRetrying(true);
    const d = startDeadline(ACTION_DEADLINES_MS.reread);
    const r = await loadInvoiceLinesWithUnits(readOf(caller), invoice.id, canReadUnits, d.signal).catch((): InvoiceLinesWithUnits => ({ kind: 'server-error' }));
    d.cancel();
    setRetrying(false);
    // A 401 is the caller's: apiCall has already gone to the session-ended notice; nothing here changes (LinesSection :152).
    if (r.kind === 'session-ended') return;
    flushSync(() => setLoad((cur) => ({ gen: cur.gen + 1, value: r })));
    // FE-D1: the Retry button is gone from under focus whatever the answer; a failure's region error takes focus itself (autoFocus).
    if (focusWasLost()) headingRef.current?.focus();
  };
  const v = load.value;
  return (
    <section aria-labelledby={heading}>
      <h2 id={heading} ref={headingRef} tabIndex={-1}>
        {INVOICE_PAGE.linesHeading}
      </h2>
      {v.kind !== 'ok' ? (
        <RegionError key={`lines-${load.gen}`} heading={v.kind === 'unreachable' ? COULD_NOT_REACH : WENT_WRONG} body={INVOICE_PAGE.linesLoadFailed} retrying={retrying} onRetry={() => void retry()} autoFocus={load.gen > 0} />
      ) : (
        <LinesTable lines={v.lines} units={canReadUnits ? v.units : null} currency={invoice.currency_code} creditedColumns={creditedColumns} />
      )}
    </section>
  );
}

function LinesTable({ lines, units, currency, creditedColumns }: { lines: InvoiceLine[]; units: ItemUnits | null; currency: string; creditedColumns: boolean }) {
  const withUnits = units !== null;
  return (
    <>
      <table className={listStyles.table}>
        <thead>
          <tr>
            <th scope="col">{INVOICE_PAGE.orderLine}</th>
            <th scope="col">{INVOICE_PAGE.item}</th>
            {withUnits ? <th scope="col">{INVOICE_PAGE.quantity}</th> : null}
            <th scope="col">{INVOICE_PAGE.unitPrice(currency)}</th>
            <th scope="col">{INVOICE_PAGE.amount}</th>
            {creditedColumns && withUnits ? <th scope="col">{INVOICE_PAGE.creditedQuantity}</th> : null}
            {creditedColumns ? <th scope="col">{INVOICE_PAGE.creditedAmount}</th> : null}
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => {
            const item = INVOICE_PAGE.itemCell(l.inventory_item.sku, l.inventory_item.name);
            const unit = withUnits ? (units[l.inventory_item.id] ?? '') : '';
            return (
              <tr key={l.id}>
                <td>{l.fulfilment_line.sales_order_line.line_number}</td>
                <td>{withUnits ? <Link href={`/items/${l.inventory_item.id}`}>{item}</Link> : item}</td>
                {withUnits ? (
                  <td>
                    <SpokenQuantity served={l.quantity_billed} unit={unit} />
                  </td>
                ) : null}
                <td>{renderMoney(l.unit_price, currency)}</td>
                <td>{renderMoney(l.amount_billed, currency)}</td>
                {creditedColumns && withUnits ? (
                  <td>
                    <SpokenQuantity served={l.quantity_credited} unit={unit} />
                  </td>
                ) : null}
                {creditedColumns ? <td>{renderMoney(l.amount_credited, currency)}</td> : null}
              </tr>
            );
          })}
        </tbody>
      </table>
      {withUnits ? null : <p className={listStyles.muted}>{INVOICE_PAGE.noUnitsNote}</p>}
    </>
  );
}
