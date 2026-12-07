'use client';

import { useId } from 'react';
import Link from 'next/link';
import { DateTime } from '@/components/ui/DateTime';
import { SpokenQuantity } from '@/components/ui/SpokenQuantity';
import { SHIPMENT_PAGE } from '@/copy/sales';
import type { Fulfilment } from '@/lib/api/sales';
import type { ItemUnits } from '@/lib/sales/load';
import { isPlainPrimaryClick, leaveArrivalTarget } from '../../arrivalTarget';
import { useViewerTimeZone } from '../../BffProvider';
import listStyles from '../../Lists.module.css';
import styles from '../Shipments.module.css';

export interface ShipmentPageProps {
  /** GetFulfilment on first render. */
  fulfilment: Fulfilment;
  /** Item id → unit code (GetItem once per distinct item, on the server), and nothing else of the item (SEC C-2a). */
  units: ItemUnits;
  /** Passes ORDER_GATES (computed on the server): the order number is a link only then. */
  canOpenOrder: boolean;
  /** Cannot open the order but passes FULFIL_GATES (computed on the server, D-5′): the Pick list link shows only then. */
  showPickListLink: boolean;
}

/**
 * The shipment page (UX keys 69–70; IA L-5a: read-only, no action — a shipment is never changed or deleted, which
 * `readOnlyNote` says). The h1 is the shipment number; the facts are Sales order (its number, a link only for a viewer
 * passing ORDER_GATES), Shipped (date and time, the viewer's zone) and Shipped by. Under them, for a viewer who cannot open
 * the order but can open its pick list (a warehouse operator), the Pick list link: a plain primary click leaves this
 * shipment as the pick page's back-link origin (R14-3 "Leaving", R15-5), so the pick page offers Back to the shipment. The
 * lines, in served order: Order line · Item (`{sku} — {name}`, a link: the page gate already needs the item read) ·
 * Quantity (the served decimal and the item's unit, spoken; R15-4) · Picked from (the location's code, never a link: the
 * shipment serves no warehouse id). No money is served or shown.
 */
export function ShipmentPage({ fulfilment, units, canOpenOrder, showPickListLink }: ShipmentPageProps) {
  const timeZone = useViewerTimeZone();
  const linesHeading = useId();
  const order = fulfilment.sales_order;
  const pickHref = `/sales-orders/${order.id}/fulfil`;
  return (
    <section className={listStyles.page}>
      <header className={listStyles.header}>
        <h1 tabIndex={-1}>{SHIPMENT_PAGE.title(fulfilment.fulfilment_number)}</h1>
      </header>
      <dl className={styles.fields}>
        <dt>{SHIPMENT_PAGE.salesOrder}</dt>
        <dd>{canOpenOrder ? <Link href={`/sales-orders/${order.id}`}>{order.order_number}</Link> : order.order_number}</dd>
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
        <table className={listStyles.table}>
          <thead>
            <tr>
              <th scope="col">{SHIPMENT_PAGE.orderLine}</th>
              <th scope="col">{SHIPMENT_PAGE.item}</th>
              <th scope="col">{SHIPMENT_PAGE.quantity}</th>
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
                <td>
                  <SpokenQuantity served={l.quantity} unit={units[l.inventory_item.id] ?? ''} />
                </td>
                <td>{l.storage_location.code}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </section>
  );
}
