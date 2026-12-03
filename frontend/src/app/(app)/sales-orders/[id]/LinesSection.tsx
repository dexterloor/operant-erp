'use client';

import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import Link from 'next/link';
import { AddSalesLineRow } from '@/components/sales/AddSalesLineRow';
import { EditSalesLineRow } from '@/components/sales/EditSalesLineRow';
import { RegionError } from '@/components/states/PageStates';
import { Banner } from '@/components/ui/Banner';
import { COULD_NOT_REACH, NOT_ADDED, NOT_SAVED, WENT_WRONG } from '@/copy/headings';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { SALES_FORBIDDEN, SALES_ORDER_LINES } from '@/copy/sales';
import { unitSpoken } from '@/copy/units';
import { ACTION_DEADLINES_MS, startDeadline } from '@/lib/bff/deadline';
import { readOf } from '@/lib/bff/reads';
import { gateCode } from '@/lib/bff/surface';
import { renderMoney } from '@/lib/format/money';
import { renderQuantity } from '@/lib/format/quantity';
import { loadSalesOrderLinesWithUnits, type OrderLinesLoad, type SalesItemChoicesLoad } from '@/lib/sales/orders';
import type { AddSalesLineAction, SalesLineChange, SaveSalesLineAction } from '@/lib/sales/results';
import { focusWasLost } from '../../ArchivableList';
import { useApiCaller } from '../../BffProvider';
import listStyles from '../../Lists.module.css';
import { ItemChoiceList } from '../ItemChoiceList';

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
// Sales S-4b1 (s4b-fe-lead-confirms.md Revision 1 — FINAL F-2 items 1, 2, 5, 7, 8, 12, 14; s4b-ux-copy.md F-3): every viewer
// of a draft sees Line · Item · Quantity · Unit price (D-1), plus Actions only while a line action is shown; a non-draft order
// keeps the six columns. The page passes `add` / `edit` only while its server-decided flag holds and the committed order is
// a live draft; the section adds the third condition, that the lines it shows (its own Retry's answer included) are `ok`.
// Edit rows' typed text is held here keyed by line id (it survives every commit, a failed reading included, and is pruned
// only for a line absent from an OK reading). The table is drawn whenever the Add row is shown, even with no lines. A line
// gone (Save line's `line-gone`) is said above the table under Not saved. Each row's focus falls back to the Lines heading.

/** A quantity as the pick list shows it: QR-2's rendering, then the unit code (hidden from AT) and its spoken word. */
function Qty({ served, unit }: { served: string; unit: string }) {
  return (
    <>
      {renderQuantity(served)} <span aria-hidden="true">{unit}</span>
      <span className="visually-hidden">{unitSpoken(unit)}</span>
    </>
  );
}

export interface LinesSectionProps {
  orderId: string;
  orderNumber: string;
  status: string;
  currency: string;
  lines: { gen: number; value: OrderLinesLoad; asOf: number };
  announce: (text: string) => void;
  /** Add line, while LINE_ADD_GATES held on the server and the committed order is a live draft; else null. */
  add?: { action: AddSalesLineAction; readItems: () => Promise<SalesItemChoicesLoad>; addCode: string | null } | null;
  /** Save line, while LINE_EDIT_GATES held on the server and the committed order is a live draft; else null. */
  edit?: { save: SaveSalesLineAction; editCode: string | null } | null;
  /** One line write at a time in the section (F-2 item 5). */
  lineWrites?: { begin: () => boolean; end: () => void };
  /** A line write whose re-read found the order no longer a live draft: the page's banner, under the action's heading. */
  onRefusedStale?: (message: string, heading: string) => void;
}

const NO_WRITES = { begin: () => false, end: () => undefined };
const NOTHING_TYPED: SalesLineChange = {};

export function LinesSection({ orderId, orderNumber, status, currency, lines, announce, add = null, edit = null, lineWrites = NO_WRITES, onRefusedStale }: LinesSectionProps) {
  const caller = useApiCaller();
  const headingId = useId();
  const choicesHeadingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  // The section's own Retry answer, kept only while it belongs to the page generation it was pressed under (derived: a newer
  // commit from the page simply wins, and a Retry answer arriving after it is not shown).
  const [retried, setRetried] = useState<{ from: number; gen: number; value: OrderLinesLoad } | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [typedById, setTypedById] = useState<ReadonlyMap<string, SalesLineChange>>(() => new Map());
  const [prunedFor, setPrunedFor] = useState<OrderLinesLoad | null>(null);
  const [gone, setGone] = useState<{ gen: number; from: number; message: string } | null>(null);
  const goneRef = useRef<HTMLHeadingElement>(null);
  // The page generation on screen, read after the awaited Retry (a Save's re-read may have committed a newer one meanwhile).
  const pageGen = useRef(lines.gen);
  useLayoutEffect(() => {
    pageGen.current = lines.gen;
  }, [lines.gen]);
  const goneGen = gone?.gen ?? null;
  useLayoutEffect(() => {
    if (goneGen !== null) (goneRef.current ?? heading.current)?.focus();
  }, [goneGen]);
  const ownRetry = retried !== null && retried.from === lines.gen ? retried : null;
  const draft = status === 'draft';
  const v = ownRetry !== null ? ownRetry.value : lines.value;

  // F-2 item 7: prune on an OK reading only, once per reading shown, during render (the purchasing rule).
  if (prunedFor !== v) {
    setPrunedFor(v);
    if (v.kind === 'ok') {
      const ids = new Set(v.lines.map((l) => l.id));
      if (![...typedById.keys()].every((k) => ids.has(k))) {
        const next = new Map(typedById);
        for (const k of typedById.keys()) if (!ids.has(k)) next.delete(k);
        setTypedById(next);
      }
    }
  }
  const setTypedFor = (id: string) => (update: (cur: SalesLineChange) => SalesLineChange) =>
    setTypedById((cur) => {
      const next = new Map(cur);
      const t = update(cur.get(id) ?? {});
      if (Object.keys(t).length === 0) next.delete(id);
      else next.set(id, t);
      return next;
    });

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

  const onGone = (message: string) => setGone((cur) => ({ gen: (cur?.gen ?? 0) + 1, from: pageGen.current, message }));
  const stale = (headingText: string) => (message: string) => onRefusedStale?.(message, headingText);

  const ok = v.kind === 'ok' ? v : null;
  // F-2 item 1: each control shows only while the lines shown are `ok` (the page already required the flag and a live draft).
  const addRow = ok !== null ? add : null;
  const editRows = ok !== null ? edit : null;
  const actions = draft && (addRow !== null || editRows !== null);
  const columns = draft ? 4 + (actions ? 1 : 0) : 6;
  const linesAsOf = ownRetry !== null ? 0 : lines.asOf;
  const viewCode = gateCode('ListSalesOrderLines');
  const itemLink = (sku: string, name: string, id: string): ReactNode => <Link href={`/items/${id}`}>{SALES_ORDER_LINES.itemCell(sku, name)}</Link>;
  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} ref={heading} tabIndex={-1}>
        {SALES_ORDER_LINES.heading}
      </h2>
      {gone !== null && gone.from === lines.gen ? (
        <Banner key={`gone-${gone.gen}`} tone="danger" live="none" heading={NOT_SAVED} ref={goneRef}>
          <p>{gone.message}</p>
        </Banner>
      ) : null}
      {v.kind === 'forbidden' ? (
        <p>
          {SALES_FORBIDDEN.before}
          {(viewCode !== null ? PERMISSION_LABELS[viewCode]?.label : undefined) ?? ''}
          {SALES_FORBIDDEN.after}
        </p>
      ) : v.kind !== 'ok' ? (
        <RegionError key={`lines-${lines.gen}-${ownRetry?.gen ?? 0}`} heading={v.kind === 'unreachable' ? COULD_NOT_REACH : WENT_WRONG} body={SALES_ORDER_LINES.loadFailed} retrying={retrying} onRetry={() => void retry()} autoFocus={ownRetry !== null} />
      ) : (
        <>
          {v.lines.length === 0 ? <p>{draft ? SALES_ORDER_LINES.empty : SALES_ORDER_LINES.emptyNotDraft}</p> : null}
          {v.lines.length === 0 && addRow !== null ? <p>{SALES_ORDER_LINES.emptyNote}</p> : null}
          {v.lines.length > 0 || addRow !== null ? (
            <table className={listStyles.table}>
              <thead>
                <tr>
                  <th scope="col">{SALES_ORDER_LINES.line}</th>
                  <th scope="col">{SALES_ORDER_LINES.item}</th>
                  {draft ? (
                    <th scope="col">{SALES_ORDER_LINES.quantity}</th>
                  ) : (
                    <>
                      <th scope="col">{SALES_ORDER_LINES.ordered}</th>
                      <th scope="col">{SALES_ORDER_LINES.shippedSoFar}</th>
                      <th scope="col">{SALES_ORDER_LINES.stillToShip}</th>
                    </>
                  )}
                  <th scope="col">{SALES_ORDER_LINES.unitPrice(currency)}</th>
                  {actions ? <th scope="col">{SALES_ORDER_LINES.actions}</th> : null}
                </tr>
              </thead>
              <tbody>
                {v.lines.map((l) => {
                  const unit = v.units[l.inventory_item.id] ?? '';
                  const item = itemLink(l.inventory_item.sku, l.inventory_item.name, l.inventory_item.id);
                  if (draft && editRows !== null) {
                    return (
                      <EditSalesLineRow
                        key={l.id}
                        line={l}
                        unit={unit}
                        linesAsOf={linesAsOf}
                        linesGen={lines.gen}
                        orderNumber={orderNumber}
                        currency={currency}
                        item={item}
                        save={editRows.save}
                        editCode={editRows.editCode}
                        columns={columns}
                        announce={announce}
                        fallbackFocusRef={heading}
                        onRefusedStale={stale(NOT_SAVED)}
                        onGone={onGone}
                        lineWrites={lineWrites}
                        typed={typedById.get(l.id) ?? NOTHING_TYPED}
                        setTyped={setTypedFor(l.id)}
                      />
                    );
                  }
                  return (
                    <tr key={l.id}>
                      <td>{l.line_number}</td>
                      <td>{item}</td>
                      {draft ? (
                        <td>
                          <Qty served={l.quantity} unit={unit} />
                        </td>
                      ) : (
                        <>
                          <td>
                            <Qty served={l.quantity} unit={unit} />
                          </td>
                          <td>
                            <Qty served={l.quantity_fulfilled} unit={unit} />
                          </td>
                          <td>
                            <Qty served={l.quantity_outstanding} unit={unit} />
                          </td>
                        </>
                      )}
                      <td>{renderMoney(l.unit_price, currency)}</td>
                      {actions ? <td /> : null}
                    </tr>
                  );
                })}
                {draft && addRow !== null ? (
                  <AddSalesLineRow
                    key="new-line"
                    orderNumber={orderNumber}
                    currency={currency}
                    add={addRow.action}
                    readItems={addRow.readItems}
                    itemList={(load, onChoose) => <ItemChoiceList initial={load} onChoose={onChoose} headingId={choicesHeadingId} />}
                    addCode={addRow.addCode}
                    columns={columns}
                    announce={announce}
                    fallbackFocusRef={heading}
                    onRefusedStale={stale(NOT_ADDED)}
                    linesGen={lines.gen}
                    lineWrites={lineWrites}
                  />
                ) : null}
              </tbody>
            </table>
          ) : null}
          {draft && v.lines.length > 0 ? <p>{SALES_ORDER_LINES.totalNote}</p> : null}
        </>
      )}
    </section>
  );
}
