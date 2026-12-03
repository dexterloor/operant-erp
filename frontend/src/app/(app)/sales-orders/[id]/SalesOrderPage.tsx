'use client';

import Link from 'next/link';
import { Banner } from '@/components/ui/Banner';
import { Chip } from '@/components/ui/Chip';
import { DateTime } from '@/components/ui/DateTime';
import { LiveRegion, useLiveRegion } from '@/components/ui/LiveRegion';
import { SALES_ORDER_PAGE, salesCustomerRef, salesStatusLabel } from '@/copy/sales';
import type { SalesOrder, SalesOrderLine } from '@/lib/api/sales';
import type { ReadFailure } from '@/lib/bff/reads';
import { renderMoney } from '@/lib/format/money';
import type { ItemUnits } from '@/lib/sales/load';
import { useArrivalMessage } from '../../arrivalMessage';
import { isPlainPrimaryClick, leaveArrivalTarget } from '../../arrivalTarget';
import { useViewerTimeZone } from '../../BffProvider';
import listStyles from '../../Lists.module.css';
import { LinesSection } from './LinesSection';
import styles from './SalesOrder.module.css';

// The read-only order page (sales S-2; s2-ux-copy.md Revision 1 — FINAL §3; b4-architecture.md Revision 14 R14-1, R14-3,
// R14-5). Every total and price goes through `renderMoney` only (R14-5); every quantity is `renderQuantity` then the line
// item's unit (the unit join, in `LinesSection.tsx`). The header link to the fulfil page is the server's ONE decision
// (`fulfilLink`: Ship, Pick list or none; the codes never reach this component); a plain primary click on it leaves the
// arrival target `order`, so the fulfil page offers the way back here (R14-3). A deleted draft shows the ST-9 banner
// (no button until S-6) and the facts, and no note and no lines. S-2 sends no write, so nothing here re-reads the order.

/** The order's lines with each item's unit (the server's first read, or the section's Retry), or the read's failure. */
export type OrderLinesLoad = { readonly kind: 'ok'; readonly lines: SalesOrderLine[]; readonly units: ItemUnits } | { readonly kind: ReadFailure };

export interface SalesOrderPageProps {
  order: SalesOrder;
  /** Null: no lines section (a deleted draft, or a viewer who may not read the lines). */
  lines: OrderLinesLoad | null;
  /** Keys 42 / 42b, decided on the server (status, FULFIL_GATES and the shipping write's gate). */
  fulfilLink: 'ship' | 'pick-list' | null;
  /** The viewer's id, for Raised by's "(you)". */
  viewerId: string;
  canOpenCustomer: boolean;
  canOpenWarehouse: boolean;
}

export function SalesOrderPage({ order, lines, fulfilLink, viewerId, canOpenCustomer, canOpenWarehouse }: SalesOrderPageProps) {
  const timeZone = useViewerTimeZone();
  const { message, announce } = useLiveRegion();
  // Sales S-3 (key 51 `after`): the create page leaves "{number} was created as a draft." for this address; spoken once.
  useArrivalMessage(`/sales-orders/${order.id}`, announce);
  const s = order.status;
  const fulfilHref = `/sales-orders/${order.id}/fulfil`;
  const customerText = salesCustomerRef(order.customer.code, order.customer.name);
  const customer = canOpenCustomer ? <Link href={`/customers/${order.customer.id}`}>{customerText}</Link> : customerText;
  const warehouse = canOpenWarehouse ? <Link href={`/warehouses/${order.warehouse.id}`}>{order.warehouse.name}</Link> : order.warehouse.name;
  const raisedBy = order.created_by === null ? SALES_ORDER_PAGE.raisedByUnknown : order.created_by.id === viewerId ? SALES_ORDER_PAGE.raisedByYou(order.created_by.display_name) : order.created_by.display_name;
  return (
    <section className={listStyles.page}>
      <header className={listStyles.header}>
        <h1 tabIndex={-1}>{SALES_ORDER_PAGE.title(order.order_number, order.customer.code, order.customer.name)}</h1>
        <Chip>{salesStatusLabel(s)}</Chip>
        {fulfilLink !== null ? (
          <Link
            href={fulfilHref}
            onClick={(e) => {
              if (isPlainPrimaryClick(e)) leaveArrivalTarget(fulfilHref, { kind: 'order' });
            }}
          >
            {fulfilLink === 'ship' ? SALES_ORDER_PAGE.ship : SALES_ORDER_PAGE.pickList}
          </Link>
        ) : null}
      </header>
      {/* Mounted from first render, above every branch below, so it never arrives already speaking. */}
      <LiveRegion message={message} visuallyHidden />
      {order.archived_at !== null ? (
        <Banner
          tone="neutral"
          heading={
            <>
              {SALES_ORDER_PAGE.deletedBefore}
              <DateTime value={order.archived_at} form="date" timeZone={timeZone} />
              {SALES_ORDER_PAGE.deletedAfter}
            </>
          }
        />
      ) : null}
      <dl className={styles.fields}>
        <dt>{SALES_ORDER_PAGE.customer}</dt>
        <dd>{customer}</dd>
        <dt>{SALES_ORDER_PAGE.warehouse}</dt>
        <dd>{warehouse}</dd>
        <dt>{SALES_ORDER_PAGE.shipTo}</dt>
        <dd>
          {order.ship_to_line}
          <br />
          {`${order.ship_to_city} ${order.ship_to_postal_code}`}
          <br />
          {order.ship_to_country_code}
        </dd>
        <dt>{SALES_ORDER_PAGE.currency}</dt>
        <dd>{order.currency_code}</dd>
        {order.ordered_at !== null ? (
          <>
            <dt>{SALES_ORDER_PAGE.orderedOn}</dt>
            <dd>
              <DateTime value={order.ordered_at} form="date-time" timeZone={timeZone} />
            </dd>
          </>
        ) : null}
        <dt>{SALES_ORDER_PAGE.raisedBy}</dt>
        <dd>{raisedBy}</dd>
        <dt>{SALES_ORDER_PAGE.total}</dt>
        <dd>{renderMoney(order.total_amount, order.currency_code)}</dd>
      </dl>
      {order.archived_at === null ? (
        <div className={styles.notes}>
          {s === 'draft' ? <p>{SALES_ORDER_PAGE.draftNote}</p> : null}
          {s === 'confirmed' || s === 'partially_fulfilled' ? <p>{SALES_ORDER_PAGE.confirmedNote}</p> : null}
          {s === 'fulfilled' ? <p>{SALES_ORDER_PAGE.closedFulfilled}</p> : null}
          {s === 'cancelled' ? <p>{SALES_ORDER_PAGE.closedCancelled}</p> : null}
        </div>
      ) : null}
      {lines !== null ? <LinesSection orderId={order.id} status={s} currency={order.currency_code} initial={lines} announce={announce} /> : null}
    </section>
  );
}
