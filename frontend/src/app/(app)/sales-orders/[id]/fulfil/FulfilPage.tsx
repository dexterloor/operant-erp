'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { FULFIL, salesStatusLabel } from '@/copy/sales';
import { unitSpoken } from '@/copy/units';
import type { PickList, PickListLine } from '@/lib/api/sales';
import { isRecordId } from '@/lib/bff/paths';
import { renderQuantity } from '@/lib/format/quantity';
import type { ItemUnits } from '@/lib/sales/load';
import { isZeroQuantity, pickListState } from '@/lib/sales/results';
import { peekArrivalTarget, takeArrivalTarget, type ArrivalTarget } from '../../../arrivalTarget';
import listStyles from '../../../Lists.module.css';

// The pick list, read-only (sales-plan.md Revision 1c §1c-5 item 5; UX `FULFIL`; b4-architecture.md Revision 14 R14-1,
// R14-3, R14-4). Owner ruling R1: each location shows its ON-HAND figure, `{code}: {on hand} {unit} on hand`, never a
// figure of what is free to promise. Every quantity is `renderQuantity` then the line item's unit (the bounded `GetItem`
// join, SEC C-2a): the code shown and hidden from assistive technology, its spoken word read instead. Nothing is
// computed. No form and no Ship action (S-1b).
//
// The back link (R14-3): the page captures its arrival target ONCE, in a lazy state initializer that only peeks
// (idempotent under StrictMode and a discarded render), and takes it in a ref-guarded effect. The page builds every href
// and label itself from the target's KIND and the server's booleans; a target is used only if its page is built and the
// viewer passes its gate set (each `can…`). Otherwise D-5's fallback, in order: the order → the queue → the fulfilments
// list → none. A hard load has no carrier on either side, so the server and the client both render the fallback.

/** A quantity as the pick list shows it: QR-2's rendering, then the unit code (hidden from AT) and its spoken word. */
function Qty({ served, unit }: { served: string; unit: string }) {
  return (
    <>
      {renderQuantity(served)} <span aria-hidden="true">{unit}</span>
      <span className="visually-hidden">{unitSpoken(unit)}</span>
    </>
  );
}

interface BackProps {
  canOrder: boolean;
  canQueue: boolean;
  canFulfilments: boolean;
  canShipment: boolean;
}

/** The back link's href and label for a target, or null when that target may not render (R14-3 "Built and allowed"). */
function linkFor(target: ArrivalTarget, orderId: string, orderNumber: string, p: BackProps): { href: string; label: string } | null {
  if (target.kind === 'queue') {
    if (!p.canQueue) return null;
    const w = target.warehouseId;
    return { href: w !== undefined && isRecordId(w) ? `/pick-queue?warehouse_id=${w}` : '/pick-queue', label: FULFIL.backToQueue };
  }
  if (target.kind === 'order') return p.canOrder ? { href: `/sales-orders/${orderId}`, label: FULFIL.backToOrder(orderNumber) } : null;
  if (target.kind === 'fulfilments') return p.canFulfilments ? { href: '/fulfilments', label: FULFIL.backToFulfilments } : null;
  return p.canShipment && isRecordId(target.id) ? { href: `/fulfilments/${target.id}`, label: FULFIL.backToShipment } : null;
}

/** D-5's fallback, every step built and allowed: the order → the queue → the fulfilments list → none. */
const FALLBACK: readonly ArrivalTarget[] = [{ kind: 'order' }, { kind: 'queue' }, { kind: 'fulfilments' }];

export function backLinkFor(target: ArrivalTarget | null, orderId: string, orderNumber: string, p: BackProps): { href: string; label: string } | null {
  if (target !== null) {
    const own = linkFor(target, orderId, orderNumber, p);
    if (own !== null) return own;
  }
  for (const step of FALLBACK) {
    const l = linkFor(step, orderId, orderNumber, p);
    if (l !== null) return l;
  }
  return null;
}

function PickFrom({ line, unit, closed }: { line: PickListLine; unit: string; closed: boolean }) {
  if (closed || isZeroQuantity(line.quantity_outstanding)) return <>{FULFIL.nothingLeftToShip}</>;
  if (line.candidate_bins.length === 0) return <>{FULFIL.nothingToPick}</>;
  return (
    <ul>
      {line.candidate_bins.map((b) => (
        <li key={b.storage_location.id}>
          {FULFIL.binBefore(b.storage_location.code)}
          <Qty served={b.qty_on_hand} unit={unit} />
          {FULFIL.binAfter}
        </li>
      ))}
    </ul>
  );
}

export function FulfilPage({ list, units, canOrder, canQueue, canFulfilments, canShipment }: { list: PickList; units: ItemUnits } & BackProps) {
  const href = `/sales-orders/${list.id}/fulfil`;
  const [target] = useState(() => peekArrivalTarget(href));
  const consumed = useRef(false);
  useEffect(() => {
    if (!consumed.current) {
      consumed.current = true;
      takeArrivalTarget(href);
    }
  }, [href]);
  const back = backLinkFor(target, list.id, list.order_number, { canOrder, canQueue, canFulfilments, canShipment });
  const state = pickListState(list);
  const closed = state === 'fulfilled' || state === 'cancelled';
  const listsBins = !closed && list.lines.some((l) => !isZeroQuantity(l.quantity_outstanding) && l.candidate_bins.length > 0);
  const unitOf = (l: PickListLine) => units[l.inventory_item.id] ?? '';
  return (
    <section className={listStyles.page}>
      {back !== null ? (
        <p>
          <Link href={back.href}>{back.label}</Link>
        </p>
      ) : null}
      <header className={listStyles.header}>
        <h1 tabIndex={-1}>{FULFIL.heading(list.order_number)}</h1>
      </header>
      <dl>
        <dt>{FULFIL.customer}</dt>
        <dd>{list.customer.name}</dd>
        <dt>{FULFIL.warehouse}</dt>
        <dd>{list.warehouse.name}</dd>
        <dt>{FULFIL.shipTo}</dt>
        <dd>
          {list.ship_to_line}
          <br />
          {`${list.ship_to_city} ${list.ship_to_postal_code}`}
          <br />
          {list.ship_to_country_code}
        </dd>
        <dt>{FULFIL.status}</dt>
        <dd>{salesStatusLabel(list.status)}</dd>
      </dl>
      <p className={listStyles.muted}>{FULFIL.readOnlyNote}</p>
      {state === 'fulfilled' ? <p>{FULFIL.closedFulfilled(list.order_number)}</p> : null}
      {state === 'cancelled' ? <p>{FULFIL.closedCancelled(list.order_number)}</p> : null}
      {state === 'no-bins' ? <p>{FULFIL.noBinsWarehouse(list.order_number, list.warehouse.name)}</p> : null}
      <table className={listStyles.table}>
        <thead>
          <tr>
            <th scope="col">{FULFIL.line}</th>
            <th scope="col">{FULFIL.item}</th>
            <th scope="col">{FULFIL.ordered}</th>
            <th scope="col">{FULFIL.shippedSoFar}</th>
            <th scope="col">{FULFIL.stillToShip}</th>
            <th scope="col">{FULFIL.pickFrom}</th>
          </tr>
        </thead>
        <tbody>
          {list.lines.map((l) => (
            <tr key={l.sales_order_line.id}>
              <td>{l.sales_order_line.line_number}</td>
              <td>{FULFIL.itemCell(l.inventory_item.sku, l.inventory_item.name)}</td>
              <td>
                <Qty served={l.quantity} unit={unitOf(l)} />
              </td>
              <td>
                <Qty served={l.quantity_fulfilled} unit={unitOf(l)} />
              </td>
              <td>
                <Qty served={l.quantity_outstanding} unit={unitOf(l)} />
              </td>
              <td>
                <PickFrom line={l} unit={unitOf(l)} closed={closed} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {listsBins ? <p className={listStyles.muted}>{FULFIL.onHandNote(list.warehouse.name)}</p> : null}
    </section>
  );
}
