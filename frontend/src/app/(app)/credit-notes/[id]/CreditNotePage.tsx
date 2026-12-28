'use client';

import { useId } from 'react';
import Link from 'next/link';
import { DateTime } from '@/components/ui/DateTime';
import { LiveRegion, useLiveRegion } from '@/components/ui/LiveRegion';
import { SpokenQuantity } from '@/components/ui/SpokenQuantity';
import { TableScroll } from '@/components/ui/TableScroll';
import { CREDIT_NOTE_PAGE, creditReasonLabel, salesCustomerRef } from '@/copy/sales';
import type { CreditNote } from '@/lib/api/sales';
import { renderMoney } from '@/lib/format/money';
import { useArrivalMessage } from '../../arrivalMessage';
import { useViewerTimeZone } from '../../BffProvider';
import { HistorySection, type PageHistory } from '../../HistorySection';
import listStyles from '../../Lists.module.css';
import styles from '../CreditNotes.module.css';

export interface CreditNotePageProps {
  /** GetCreditNote on first render. */
  creditNote: CreditNote;
  /** May use GetItem (computed on the server): the item is a link only then. Quantities show to everyone (R27-1). */
  canOpenItem: boolean;
  /** May use GetCustomer (computed on the server): the customer is a link only then. */
  canOpenCustomer?: boolean;
  /** Passes INVOICE_GATES: the invoice number is a link only then. */
  canOpenInvoice: boolean;
  /** Passes RETURN_GATES: the return number is a link only then (plain text otherwise). */
  canOpenReturn: boolean;
  /** The History, read by the server: only for a credit note made without a return, and a viewer who may read it. Shown last. */
  history?: PageHistory | null;
}

/**
 * The credit-note page (UX key 98; read-only: a credit note is never changed, deleted or undone, which `readOnlyNote` says). The
 * h1 is the credit note number. Facts: Customer (left out when an older API didn't serve it) · Invoice · Return (or `noReturn` for a credit made without a return) · Reason · Issued ·
 * Issued by · Total. Then `noteEffect` (the served total, rendered), `readOnlyNote`, `noteAdjustment` when no goods came back,
 * and the lines. Every amount goes through `renderMoney` in the note's currency (R17-2); `return_decisions` is never rendered
 * (F3-R1), even when served; the shipped quantity is not shown (R-25).
 */
export function CreditNotePage({ creditNote: c, canOpenItem, canOpenCustomer = false, canOpenInvoice, canOpenReturn, history = null }: CreditNotePageProps) {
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
        {c.customer !== undefined ? (
          <>
            <dt>{CREDIT_NOTE_PAGE.customer}</dt>
            <dd>{canOpenCustomer ? <Link href={`/customers/${c.customer.id}`}>{salesCustomerRef(c.customer.code, c.customer.name)}</Link> : salesCustomerRef(c.customer.code, c.customer.name)}</dd>
          </>
        ) : null}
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
      <CreditNoteLinesSection creditNote={c} canOpenItem={canOpenItem} />
      {history !== null ? <HistorySection history={history} recordRead="GetCreditNote" /> : null}
    </section>
  );
}

/**
 * The lines (D-12), drawn from the credit note itself: Order line · Item (`{sku} — {name}`, a link for a GetItem holder, text
 * otherwise) · Credited (the served decimal with the line's own unit, spoken; R27-1) · Amount (`renderMoney`).
 */
function CreditNoteLinesSection({ creditNote, canOpenItem }: { creditNote: CreditNote; canOpenItem: boolean }) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId}>{CREDIT_NOTE_PAGE.linesHeading}</h2>
      <TableScroll labelledBy={headingId}>
        <table className={listStyles.table} aria-labelledby={headingId}>
          <thead>
            <tr>
              <th scope="col">{CREDIT_NOTE_PAGE.orderLine}</th>
              <th scope="col">{CREDIT_NOTE_PAGE.item}</th>
              <th scope="col" data-number>{CREDIT_NOTE_PAGE.credited}</th>
              <th scope="col" data-number>{CREDIT_NOTE_PAGE.lineAmount}</th>
            </tr>
          </thead>
          <tbody>
            {creditNote.lines.map((l) => {
              const item = CREDIT_NOTE_PAGE.itemCell(l.inventory_item.sku, l.inventory_item.name);
              return (
                <tr key={l.id}>
                  <td>{l.fulfilment_line.sales_order_line.line_number}</td>
                  <td>{canOpenItem ? <Link href={`/items/${l.inventory_item.id}`}>{item}</Link> : item}</td>
                  <td data-number>
                    <SpokenQuantity served={l.quantity} unit={l.unit_of_measure_code} />
                  </td>
                  <td data-number>{renderMoney(l.amount, creditNote.currency_code)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableScroll>
    </section>
  );
}
