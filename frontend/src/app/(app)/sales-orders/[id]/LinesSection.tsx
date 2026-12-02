'use client';

import { useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import Link from 'next/link';
import { RegionError } from '@/components/states/PageStates';
import { COULD_NOT_REACH, WENT_WRONG } from '@/copy/headings';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { SALES_FORBIDDEN, SALES_ORDER_LINES } from '@/copy/sales';
import { unitSpoken } from '@/copy/units';
import { ACTION_DEADLINES_MS, startDeadline } from '@/lib/bff/deadline';
import { readOf } from '@/lib/bff/reads';
import { gateCode } from '@/lib/bff/surface';
import { renderMoney } from '@/lib/format/money';
import { renderQuantity } from '@/lib/format/quantity';
import { loadItemUnits } from '@/lib/sales/load';
import { loadSalesOrderLines } from '@/lib/sales/orders';
import { focusWasLost } from '../../ArchivableList';
import { useApiCaller } from '../../BffProvider';
import listStyles from '../../Lists.module.css';
import type { OrderLinesLoad } from './SalesOrderPage';

// The order page's lines, read-only (sales S-2; s2-ux-copy.md §3 key 43; sales-plan.md R1-6 "the unit join on lines").
// Line · Item · Ordered · Shipped so far · Still to ship · Unit price ({currency}). Each quantity is `renderQuantity` then
// the line item's unit code, shown and hidden from assistive technology, its spoken word read instead (QR-8 "always"; the
// pick list's form, so the two tables look alike). Still to ship is the SERVED remainder (it reads 0 on a cancelled order);
// nothing is computed, and no line total is shown (none is served). Unit price is `renderMoney` (R14-5). The read is whole
// (no partial sentence). A failed read is the section's own region error with Retry: the Retry re-reads the lines and then
// each distinct item's unit (R14-1's bounded join) in the browser, with the viewer's own session; it focuses the heading if
// the Retry button took focus with it, then speaks the count (or the empty sentence). A 403 says which permission is
// missing. The count is never spoken on first paint.

/** A quantity as the pick list shows it: QR-2's rendering, then the unit code (hidden from AT) and its spoken word. */
function Qty({ served, unit }: { served: string; unit: string }) {
  return (
    <>
      {renderQuantity(served)} <span aria-hidden="true">{unit}</span>
      <span className="visually-hidden">{unitSpoken(unit)}</span>
    </>
  );
}

export function LinesSection({ orderId, status, currency, initial, announce }: { orderId: string; status: string; currency: string; initial: OrderLinesLoad; announce: (text: string) => void }) {
  const caller = useApiCaller();
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const [shown, setShown] = useState<{ gen: number; value: OrderLinesLoad }>({ gen: 0, value: initial });
  const [retrying, setRetrying] = useState(false);
  const draft = status === 'draft';
  const v = shown.value;

  const retry = async () => {
    if (retrying) return;
    announce('');
    setRetrying(true);
    const d = startDeadline(ACTION_DEADLINES_MS.reread);
    const l = await loadSalesOrderLines(readOf(caller), orderId, d.signal);
    let next: OrderLinesLoad;
    if (l.kind !== 'ok') next = l;
    else {
      const units = await loadItemUnits(readOf(caller), l.lines.map((line) => line.inventory_item.id), d.signal);
      next = units.kind === 'ok' ? { kind: 'ok', lines: l.lines, units: units.units } : units;
    }
    d.cancel();
    setRetrying(false);
    if (next.kind === 'session-ended') return;
    flushSync(() => setShown((cur) => ({ gen: cur.gen + 1, value: next })));
    // FE-D1: focus first (the Retry button is gone from under it, whatever the answer), then speak. A failure's own region
    // error takes focus itself (autoFocus); a 403 announces nothing new.
    if (focusWasLost()) heading.current?.focus();
    if (next.kind !== 'ok') return;
    announce(next.lines.length === 0 ? (draft ? SALES_ORDER_LINES.empty : SALES_ORDER_LINES.emptyNotDraft) : SALES_ORDER_LINES.count(next.lines.length));
  };

  const viewCode = gateCode('ListSalesOrderLines');
  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} ref={heading} tabIndex={-1}>
        {SALES_ORDER_LINES.heading}
      </h2>
      {v.kind === 'forbidden' ? (
        <p>
          {SALES_FORBIDDEN.before}
          {(viewCode !== null ? PERMISSION_LABELS[viewCode]?.label : undefined) ?? ''}
          {SALES_FORBIDDEN.after}
        </p>
      ) : v.kind !== 'ok' ? (
        <RegionError key={`lines-${shown.gen}`} heading={v.kind === 'unreachable' ? COULD_NOT_REACH : WENT_WRONG} body={SALES_ORDER_LINES.loadFailed} retrying={retrying} onRetry={() => void retry()} autoFocus={shown.gen > 0} />
      ) : v.lines.length === 0 ? (
        <p>{draft ? SALES_ORDER_LINES.empty : SALES_ORDER_LINES.emptyNotDraft}</p>
      ) : (
        <>
          <table className={listStyles.table}>
            <thead>
              <tr>
                <th scope="col">{SALES_ORDER_LINES.line}</th>
                <th scope="col">{SALES_ORDER_LINES.item}</th>
                <th scope="col">{SALES_ORDER_LINES.ordered}</th>
                <th scope="col">{SALES_ORDER_LINES.shippedSoFar}</th>
                <th scope="col">{SALES_ORDER_LINES.stillToShip}</th>
                <th scope="col">{SALES_ORDER_LINES.unitPrice(currency)}</th>
              </tr>
            </thead>
            <tbody>
              {v.lines.map((l) => {
                const unit = v.units[l.inventory_item.id] ?? '';
                return (
                  <tr key={l.id}>
                    <td>{l.line_number}</td>
                    <td>
                      <Link href={`/items/${l.inventory_item.id}`}>{SALES_ORDER_LINES.itemCell(l.inventory_item.sku, l.inventory_item.name)}</Link>
                    </td>
                    <td>
                      <Qty served={l.quantity} unit={unit} />
                    </td>
                    <td>
                      <Qty served={l.quantity_fulfilled} unit={unit} />
                    </td>
                    <td>
                      <Qty served={l.quantity_outstanding} unit={unit} />
                    </td>
                    <td>{renderMoney(l.unit_price, currency)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {draft ? <p>{SALES_ORDER_LINES.totalNote}</p> : null}
        </>
      )}
    </section>
  );
}
