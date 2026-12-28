'use client';

import { useId, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { IssueInvoiceDialog, withLinkedNumber } from '@/components/sales/IssueInvoiceDialog';
import { Button } from '@/components/ui/Button';
import { DateTime } from '@/components/ui/DateTime';
import { LiveRegion, useLiveRegion } from '@/components/ui/LiveRegion';
import { SpokenQuantity } from '@/components/ui/SpokenQuantity';
import { TableScroll } from '@/components/ui/TableScroll';
import { REFUSED_WITHOUT_MESSAGE } from '@/copy/headings';
import { ISSUE_INVOICE, RECORD_RETURN, salesCustomerRef, SHIPMENT_PAGE } from '@/copy/sales';
import type { Fulfilment } from '@/lib/api/sales';
import { gateCode } from '@/lib/bff/surface';
import { liveInvoiceOf, type IssueInvoiceDialogResult, type ShipmentInvoicesLoad } from '@/lib/sales/invoices';
import type { ShipmentReturnsLoad } from '@/lib/sales/returns';
import { invoiceIssue } from '@/lib/sales/wired';
import { leaveArrivalMessage, useArrivalMessage } from '../../arrivalMessage';
import { isPlainPrimaryClick, leaveArrivalTarget } from '../../arrivalTarget';
import { useApiCaller, useViewerTimeZone } from '../../BffProvider';
import listStyles from '../../Lists.module.css';
import styles from '../Shipments.module.css';
import { InvoicesSection } from './InvoicesSection';
import { ReturnsSection } from './ReturnsSection';

export interface ShipmentPageProps {
  /** GetFulfilment on first render. */
  fulfilment: Fulfilment;
  /** Passes ORDER_GATES (computed on the server): the order number is a link only then. */
  canOpenOrder: boolean;
  /** May use GetCustomer (computed on the server): the customer is a link only then. */
  canOpenCustomer?: boolean;
  /** May use GetWarehouse (computed on the server): the warehouse is a link only then. */
  canOpenWarehouse?: boolean;
  /** Cannot open the order but passes FULFIL_GATES (computed on the server, D-5′): the Pick list link shows only then. */
  showPickListLink: boolean;
  /** ListInvoices' first page for this shipment, cut to money-free rows (read on the server), or null when the viewer may not list invoices: the Invoices section shows only then (Invoices F-2b, D-7). */
  invoices: ShipmentInvoicesLoad | null;
  /** May use IssueInvoice (computed on the server): Issue invoice shows only then, and is enabled whatever the section lists (ST-4f). */
  canIssue: boolean;
  /** Passes INVOICE_GATES (computed on the server): invoice numbers are links, and Issue's 201 goes to the new invoice's page, only then. */
  canOpenInvoice: boolean;
  /** ListSalesReturns' first page for this shipment (Credit family F-3a, D-9), cut to money-free rows; null when the viewer may not list returns (not read, not shown). */
  returns?: ShipmentReturnsLoad | null;
  /** Passes RETURN_GATES (decided on the server): each return number is a link only then. */
  canOpenReturn?: boolean;
  /** Passes RECORD_RETURN_GATES (decided on the server, Credit family F-3b D-8/D-9): the Record return link shows only then, with or without the Returns section. */
  canRecordReturn?: boolean;
}

/** What the page says after Issue invoice closes its dialog: the visible twin of the status region's sentence. */
type After = { readonly gen: number; readonly body: ReactNode };
/** What a run that closes the dialog leaves for the close (the FE-D1 order: close, focus, then speak or leave). */
type Closing = { readonly kind: 'issued'; readonly id: string; readonly invoiceNumber: string } | { readonly kind: 'meanwhile'; readonly id: string; readonly invoiceNumber: string };

/**
 * The shipment page (UX key 70; IA L-5a: the shipment itself is read-only — never changed or deleted, which
 * `readOnlyNote` says; its one action, Issue invoice (Invoices F-2b, D-6), makes an invoice, not a change to the shipment). The h1 is the shipment number; the facts are Customer
 * (`{code} — {name}`, a link only with GetCustomer), Sales order (its number, a link only for a viewer passing ORDER_GATES),
 * Warehouse (its name, a link only with GetWarehouse), Shipped (date and time, the viewer's zone) and Shipped by; a customer or warehouse an older API didn't serve is left out. Under them, for a viewer who cannot open
 * the order but can open its pick list (a warehouse operator), the Pick list link: a plain primary click leaves this
 * shipment as the pick page's back-link origin (R14-3 "Leaving", R15-5), so the pick page offers Back to the shipment. The
 * lines, in served order: Order line · Item (`{sku} — {name}`, a link: the page gate already needs the item read) ·
 * Quantity (the served decimal and the line's unit, spoken; R15-4) · Picked from (the location's code, never a link:
 * the Warehouse fact is the way there). No money is served to or shown on this page (R15-3, R16-4).
 */
export function ShipmentPage({ fulfilment, canOpenOrder, canOpenCustomer = false, canOpenWarehouse = false, showPickListLink, invoices, canIssue, canOpenInvoice, returns = null, canOpenReturn = false, canRecordReturn = false }: ShipmentPageProps) {
  const timeZone = useViewerTimeZone();
  const caller = useApiCaller();
  const router = useRouter();
  const linesHeading = useId();
  const h1 = useRef<HTMLHeadingElement>(null);
  const order = fulfilment.sales_order;
  const { customer, warehouse } = fulfilment;
  const number = fulfilment.fulfilment_number;
  const pickHref = `/sales-orders/${order.id}/fulfil`;
  const { message, announce, clear } = useLiveRegion();
  // Credit family F-3b (D-8): the sentence Record return left for this page when the viewer cannot open the new return
  // (`RECORD_RETURN.recordedStayed`, number only), announced once.
  useArrivalMessage(`/fulfilments/${fulfilment.id}`, announce);
  // Issue's re-read runs only for a viewer who may list AND open invoices (FA-1 (b): a number is never shown from a re-read
  // to anyone else). The action is created once per page instance, so its held key outlives each press (D-6, GR-2 H-1).
  const canListInvoices = invoices !== null;
  const [issue] = useState(() => invoiceIssue(caller, fulfilment.id, canListInvoices && canOpenInvoice));
  const [issuing, setIssuing] = useState(false);
  // FA-1 / FA-2: Issue's own repeat-press flag. Set by a lost answer; cleared by any answered press and when a lost answer's
  // re-read closes the dialog as issued meanwhile. Read before each press (the press itself came after the lost answer).
  const issueInterrupted = useRef(false);
  const closing = useRef<Closing | null>(null);
  // The section, the server's first page; replaced (and remounted) only by Issue's own re-read of that first page.
  const [section, setSection] = useState<{ gen: number; load: ShipmentInvoicesLoad | null }>({ gen: 0, load: invoices });
  const [after, setAfter] = useState<After | null>(null);

  const run = async (): Promise<IssueInvoiceDialogResult> => {
    const prior = issueInterrupted.current;
    const r = await issue();
    if (r.kind === 'session-ended') return r;
    if ((r.kind === 'already-invoiced' || r.kind === 'unreachable' || r.kind === 'server-error') && r.reread?.kind === 'ok') {
      const load = r.reread;
      setSection((cur) => ({ gen: cur.gen + 1, load }));
    }
    if (r.kind === 'unreachable' || r.kind === 'server-error') {
      const live = liveInvoiceOf(r.reread);
      if (live !== null) {
        issueInterrupted.current = false;
        closing.current = { kind: 'meanwhile', ...live };
        return { kind: 'done' };
      }
      issueInterrupted.current = true;
      return { kind: 'lost', cause: r.kind, message: r.reread?.kind === 'ok' ? ISSUE_INVOICE.notIssued(number) : ISSUE_INVOICE.unknown(number) };
    }
    issueInterrupted.current = false;
    switch (r.kind) {
      case 'issued':
        closing.current = { kind: 'issued', id: r.id, invoiceNumber: r.invoiceNumber };
        return { kind: 'done' };
      case 'already-invoiced': {
        const live = liveInvoiceOf(r.reread);
        if (prior && live !== null) {
          closing.current = { kind: 'meanwhile', ...live };
          return { kind: 'done' };
        }
        return live !== null
          ? { kind: 'refused', message: ISSUE_INVOICE.alreadyInvoiced(number, live.invoiceNumber), final: true, link: { text: live.invoiceNumber, href: `/invoices/${live.id}` } }
          : { kind: 'refused', message: ISSUE_INVOICE.alreadyInvoicedNoNumber(number), final: true };
      }
      case 'terms-unusable':
        return { kind: 'refused', message: ISSUE_INVOICE.termsUnusable(number), final: true };
      case 'nothing-to-bill':
        return { kind: 'refused', message: ISSUE_INVOICE.nothingToBill(number), final: true };
      case 'negative-total':
        return { kind: 'refused', message: ISSUE_INVOICE.negativeTotal(number), final: true };
      case 'total-too-large':
        return { kind: 'refused', message: ISSUE_INVOICE.totalTooLarge(number), final: true };
      case 'served':
        return { kind: 'refused', message: r.message, final: r.final };
      case 'forbidden':
        return { kind: 'forbidden' };
      case 'not-found':
      case 'refused':
        return { kind: 'refused', message: REFUSED_WITHOUT_MESSAGE, final: false };
    }
  };

  const issueStarted = () => {
    clear();
    setAfter(null);
  };

  // FE-D1: commit the close, then focus, then speak or leave. An INVOICE_GATES holder goes to the new invoice's page, which
  // speaks `after` once (number only: no money leaves this page); anyone else stays and is told the number from this 201
  // alone, as plain text — never a link, an attribute, storage, the title or the address (SEC CONFIRM-SHOW (a)–(d)).
  const closeIssue = ({ done }: { done: boolean }) => {
    flushSync(() => setIssuing(false));
    const c = closing.current;
    closing.current = null;
    if (!done || c === null) return;
    if (c.kind === 'issued' && canOpenInvoice) {
      const href = `/invoices/${c.id}`;
      leaveArrivalMessage(href, ISSUE_INVOICE.after(c.invoiceNumber));
      router.push(href);
      return;
    }
    h1.current?.focus();
    if (c.kind === 'issued') {
      const text = ISSUE_INVOICE.afterNoLink(number, c.invoiceNumber);
      setAfter((cur) => ({ gen: (cur?.gen ?? 0) + 1, body: text }));
      announce(text);
      return;
    }
    // Issued meanwhile: only ever from this page's own re-read, which runs only for an INVOICE_GATES holder (FA-1 (b)).
    const text = ISSUE_INVOICE.issuedMeanwhile(number, c.invoiceNumber);
    setAfter((cur) => ({ gen: (cur?.gen ?? 0) + 1, body: withLinkedNumber(text, { text: c.invoiceNumber, href: `/invoices/${c.id}` }) }));
    announce(text);
  };

  return (
    <section className={listStyles.page}>
      <header className={listStyles.header}>
        <h1 ref={h1} tabIndex={-1}>
          {SHIPMENT_PAGE.title(number)}
        </h1>
        {canIssue ? <Button onClick={() => setIssuing(true)}>{ISSUE_INVOICE.action}</Button> : null}
      </header>
      {/* Mounted from first render, empty, so it never arrives already speaking. */}
      <LiveRegion message={message} visuallyHidden />
      {after !== null ? <p key={after.gen}>{after.body}</p> : null}
      <dl className={styles.fields}>
        {customer !== undefined ? (
          <>
            <dt>{SHIPMENT_PAGE.customer}</dt>
            <dd>{canOpenCustomer ? <Link href={`/customers/${customer.id}`}>{salesCustomerRef(customer.code, customer.name)}</Link> : salesCustomerRef(customer.code, customer.name)}</dd>
          </>
        ) : null}
        <dt>{SHIPMENT_PAGE.salesOrder}</dt>
        <dd>{canOpenOrder ? <Link href={`/sales-orders/${order.id}`}>{order.order_number}</Link> : order.order_number}</dd>
        {warehouse !== undefined ? (
          <>
            <dt>{SHIPMENT_PAGE.warehouse}</dt>
            <dd>{canOpenWarehouse ? <Link href={`/warehouses/${warehouse.id}`}>{warehouse.name}</Link> : warehouse.name}</dd>
          </>
        ) : null}
        <dt>{SHIPMENT_PAGE.shipped}</dt>
        <dd>
          <DateTime value={fulfilment.shipped_at} form="date-time" timeZone={timeZone} />
        </dd>
        <dt>{SHIPMENT_PAGE.shippedBy}</dt>
        <dd>{fulfilment.shipped_by.display_name}</dd>
      </dl>
      {showPickListLink ? (
        <p>
          <Link
            href={pickHref}
            onClick={(e) => {
              if (isPlainPrimaryClick(e)) leaveArrivalTarget(pickHref, { kind: 'shipment', id: fulfilment.id });
            }}
          >
            {SHIPMENT_PAGE.pickListLink(order.order_number)}
          </Link>
        </p>
      ) : null}
      <div className={styles.notes}>
        <p>{SHIPMENT_PAGE.readOnlyNote}</p>
      </div>
      <section aria-labelledby={linesHeading}>
        <h2 id={linesHeading}>{SHIPMENT_PAGE.linesHeading}</h2>
        <TableScroll labelledBy={linesHeading}>
          <table className={listStyles.table} aria-labelledby={linesHeading}>
            <thead>
              <tr>
                <th scope="col">{SHIPMENT_PAGE.orderLine}</th>
                <th scope="col">{SHIPMENT_PAGE.item}</th>
                <th scope="col" data-number>{SHIPMENT_PAGE.quantity}</th>
                <th scope="col">{SHIPMENT_PAGE.pickedFrom}</th>
              </tr>
            </thead>
            <tbody>
              {fulfilment.lines.map((l) => (
                <tr key={l.id}>
                  <td>{l.sales_order_line.line_number}</td>
                  <td>
                    <Link href={`/items/${l.inventory_item.id}`}>{SHIPMENT_PAGE.itemCell(l.inventory_item.sku, l.inventory_item.name)}</Link>
                  </td>
                  <td data-number>
                    <SpokenQuantity served={l.quantity} unit={l.unit_of_measure_code} />
                  </td>
                  <td>{l.storage_location.code}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      </section>
      {section.load !== null ? <InvoicesSection key={section.gen} fulfilmentId={fulfilment.id} fulfilmentNumber={number} initial={section.load} canOpenInvoice={canOpenInvoice} /> : null}
      {canRecordReturn ? (
        <p>
          <Link href={`/fulfilments/${fulfilment.id}/return`}>{RECORD_RETURN.action}</Link>
        </p>
      ) : null}
      {returns !== null ? <ReturnsSection fulfilmentId={fulfilment.id} fulfilmentNumber={number} initial={returns} canOpenReturn={canOpenReturn} /> : null}
      {issuing ? <IssueInvoiceDialog shipmentNumber={number} run={run} issueCode={gateCode('IssueInvoice')} onClose={closeIssue} fallbackFocusRef={h1} onIssueStarted={issueStarted} /> : null}
    </section>
  );
}
