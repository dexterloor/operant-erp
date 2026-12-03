'use client';

import type { Ref } from 'react';
import { FULFIL, salesCustomerRef, salesStatusLabel } from '@/copy/sales';
import { unitSpoken } from '@/copy/units';
import type { PickList, PickListLine } from '@/lib/api/sales';
import { renderQuantity } from '@/lib/format/quantity';
import type { ItemUnits } from '@/lib/sales/load';
import { isZeroQuantity, pickListState } from '@/lib/sales/results';
import listStyles from '../../../Lists.module.css';

// The pick list's pieces shared by the read-only page and the Ship page (sales S-1a, S-1b; UX `FULFIL`; b4-architecture.md
// Revision 14 R14-1, R14-4). Owner ruling R1: each location shows its ON-HAND figure, `{code}: {on hand} {unit} on hand`,
// never a figure of what is free to promise. Every quantity is `renderQuantity` then the line item's unit (R14-1's bounded
// unit join, SEC C-2a): the code shown and hidden from assistive technology, its spoken word read instead. Nothing
// is computed.

/** A quantity as the pick list shows it: QR-2's rendering, then the unit code (hidden from AT) and its spoken word. */
export function Qty({ served, unit }: { served: string; unit: string }) {
  return (
    <>
      {renderQuantity(served)} <span aria-hidden="true">{unit}</span>
      <span className="visually-hidden">{unitSpoken(unit)}</span>
    </>
  );
}

/** The line item's unit code (the page's map holds every item it shows; the Ship page treats a miss as a failed re-read). */
export const unitIn = (units: ItemUnits) => (l: PickListLine) => units[l.inventory_item.id] ?? '';

/** S-1a key 15 as the select's option text: `{code}: {on hand} {unit} on hand` (the code visible; a select reads its text). */
export function binOption(line: PickListLine, locationId: string, unit: string): string {
  const b = line.candidate_bins.find((c) => c.storage_location.id === locationId);
  return b === undefined ? '' : `${FULFIL.binBefore(b.storage_location.code)}${renderQuantity(b.qty_on_hand)} ${unit}${FULFIL.binAfter}`;
}

/** The order's header (key 13). `statusText` replaces the status label when the status could not be loaded (key 25). */
export function PickListHeader({ list, statusText }: { list: PickList; statusText?: string }) {
  return (
    <dl>
      <dt>{FULFIL.customer}</dt>
      <dd>{salesCustomerRef(list.customer.code, list.customer.name)}</dd>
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
      <dd>{statusText ?? salesStatusLabel(list.status)}</dd>
    </dl>
  );
}

/** Key 20's status line: fully shipped, cancelled, or nothing pickable; null otherwise. It can take focus (s1b R1-2). */
export function StatusLine({ list, lineRef }: { list: PickList; lineRef?: Ref<HTMLParagraphElement> }) {
  const state = pickListState(list);
  const text =
    state === 'fulfilled' ? FULFIL.closedFulfilled(list.order_number) : state === 'cancelled' ? FULFIL.closedCancelled(list.order_number) : state === 'no-bins' ? FULFIL.noBinsWarehouse(list.order_number, list.warehouse.name) : null;
  return text === null ? null : (
    <p ref={lineRef} tabIndex={-1}>
      {text}
    </p>
  );
}

/** The first five cells of a line's row: Line · Item · Ordered · Shipped so far · Still to ship. */
export function LineCells({ line, unit }: { line: PickListLine; unit: string }) {
  return (
    <>
      <td>{line.sales_order_line.line_number}</td>
      <td>{FULFIL.itemCell(line.inventory_item.sku, line.inventory_item.name)}</td>
      <td>
        <Qty served={line.quantity} unit={unit} />
      </td>
      <td>
        <Qty served={line.quantity_fulfilled} unit={unit} />
      </td>
      <td>
        <Qty served={line.quantity_outstanding} unit={unit} />
      </td>
    </>
  );
}

/** A line with nothing to pick from here: nothing left to ship, or no candidate location (keys 17, 18). */
export function nothingHere(line: PickListLine, closed: boolean): string | null {
  if (closed || isZeroQuantity(line.quantity_outstanding)) return FULFIL.nothingLeftToShip;
  if (line.candidate_bins.length === 0) return FULFIL.nothingToPick;
  return null;
}

function PickFrom({ line, unit, closed }: { line: PickListLine; unit: string; closed: boolean }) {
  const none = nothingHere(line, closed);
  if (none !== null) return <>{none}</>;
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

/** The read-only lines table (S-1a): no inputs, every candidate location with its on-hand figure. */
export function ReadOnlyLines({ list, units }: { list: PickList; units: ItemUnits }) {
  const state = pickListState(list);
  const closed = state === 'fulfilled' || state === 'cancelled';
  const unitOf = unitIn(units);
  return (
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
            <LineCells line={l} unit={unitOf(l)} />
            <td>
              <PickFrom line={l} unit={unitOf(l)} closed={closed} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Key 16, shown only when at least one line lists a location. */
export function OnHandNote({ list }: { list: PickList }) {
  const state = pickListState(list);
  const closed = state === 'fulfilled' || state === 'cancelled';
  const listsBins = !closed && list.lines.some((l) => !isZeroQuantity(l.quantity_outstanding) && l.candidate_bins.length > 0);
  return listsBins ? <p className={listStyles.muted}>{FULFIL.onHandNote(list.warehouse.name)}</p> : null;
}
