'use client';

import { useId, useLayoutEffect, useRef, useState } from 'react';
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
import { loadSalesOrderLinesWithUnits, type OrderLinesLoad } from '@/lib/sales/orders';
import { focusWasLost } from '../../ArchivableList';
import { useApiCaller } from '../../BffProvider';
import listStyles from '../../Lists.module.css';

// The order page's lines, read-only (sales S-2; s2-ux-copy.md §3 key 43; sales-plan.md R1-6 "the unit join on lines").
// Line · Item · Ordered · Shipped so far · Still to ship · Unit price ({currency}). Each quantity is `renderQuantity` then
// the line item's unit code, shown and hidden from assistive technology, its spoken word read instead (QR-8 "always"; the
// pick list's form, so the two tables look alike). Still to ship is the SERVED remainder (it reads 0 on a cancelled order);
// nothing is computed, and no line total is shown (none is served). Unit price is `renderMoney` (R14-5). The read is whole
// (no partial sentence). A failed read is the section's own region error with Retry: the Retry re-reads the lines and then
// each distinct item's unit (R14-1's bounded join) in the browser, with the viewer's own session; it focuses the heading if
// the Retry button took focus with it, then speaks the count (or the empty sentence). A 403 says which permission is
// missing. The count is never spoken on first paint.
// Sales S-4a (s4a-fe-lead-confirms.md F-1 D-2 3, M-2): the section shows the page's COMMITTED lines `{gen, value}` (the first
// render's, a Save's re-read, key 45's Retry). Its own Retry reads through `loadSalesOrderLinesWithUnits` (the one browser
// copy of the join) and records the page generation it was pressed under: its answer is shown, focused and announced only
// while that generation is still the page's (purchasing's `retried.from === lines.gen`). A page commit always wins.

/** A quantity as the pick list shows it: QR-2's rendering, then the unit code (hidden from AT) and its spoken word. */
function Qty({ served, unit }: { served: string; unit: string }) {
  return (
    <>
      {renderQuantity(served)} <span aria-hidden="true">{unit}</span>
      <span className="visually-hidden">{unitSpoken(unit)}</span>
    </>
  );
}

export function LinesSection({ orderId, status, currency, lines, announce }: { orderId: string; status: string; currency: string; lines: { gen: number; value: OrderLinesLoad }; announce: (text: string) => void }) {
  const caller = useApiCaller();
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  // The section's own Retry answer, kept only while it belongs to the page generation it was pressed under (derived: a newer
  // commit from the page simply wins, and a Retry answer arriving after it is not shown).
  const [retried, setRetried] = useState<{ from: number; gen: number; value: OrderLinesLoad } | null>(null);
  const [retrying, setRetrying] = useState(false);
  // The page generation on screen, read after the awaited Retry (a Save's re-read may have committed a newer one meanwhile).
  const pageGen = useRef(lines.gen);
  useLayoutEffect(() => {
    pageGen.current = lines.gen;
  }, [lines.gen]);
  const ownRetry = retried !== null && retried.from === lines.gen ? retried : null;
  const draft = status === 'draft';
  const v = ownRetry !== null ? ownRetry.value : lines.value;

  const retry = async () => {
    if (retrying) return;
    announce('');
    setRetrying(true);
    const from = lines.gen;
    const d = startDeadline(ACTION_DEADLINES_MS.reread);
    const next = await loadSalesOrderLinesWithUnits(readOf(caller), orderId, d.signal).catch((): OrderLinesLoad => ({ kind: 'server-error' }));
    d.cancel();
    setRetrying(false);
    if (next.kind === 'session-ended') return;
    // M-2: a page commit made while the Retry was out wins; this answer is not shown, focused or announced.
    if (pageGen.current !== from) return;
    flushSync(() => setRetried((cur) => ({ from, gen: (cur?.gen ?? 0) + 1, value: next })));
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
        <RegionError key={`lines-${lines.gen}-${ownRetry?.gen ?? 0}`} heading={v.kind === 'unreachable' ? COULD_NOT_REACH : WENT_WRONG} body={SALES_ORDER_LINES.loadFailed} retrying={retrying} onRetry={() => void retry()} autoFocus={ownRetry !== null} />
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
