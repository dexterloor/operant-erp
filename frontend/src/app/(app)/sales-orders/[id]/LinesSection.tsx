'use client';

import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import Link from 'next/link';
import { addLineStateOf, AddSalesLineRow, NOTHING_HELD, type NewSalesLineHeld } from '@/components/sales/AddSalesLineRow';
import { EditSalesLineRow } from '@/components/sales/EditSalesLineRow';
import { RegionError } from '@/components/states/PageStates';
import { Banner } from '@/components/ui/Banner';
import { COULD_NOT_REACH, NOT_ADDED, NOT_DELETED, NOT_RESTORED, NOT_SAVED, REFUSED_WITHOUT_MESSAGE, WENT_WRONG } from '@/copy/headings';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { DELETE_SALES_LINE, EDIT_SALES_LINE, RESTORE_SALES_LINE, SALES_FORBIDDEN, SALES_ORDER_LINES, SALES_ORDER_PAGE } from '@/copy/sales';
import { Button } from '@/components/ui/Button';
import { SpokenQuantity } from '@/components/ui/SpokenQuantity';
import { TableScroll } from '@/components/ui/TableScroll';
import type { SalesOrder } from '@/lib/api/sales';
import { ACTION_DEADLINES_MS, startDeadline } from '@/lib/bff/deadline';
import { readOf } from '@/lib/bff/reads';
import { gateCode } from '@/lib/bff/surface';
import { renderMoney } from '@/lib/format/money';
import { loadDeletedSalesOrderLines, loadSalesOrderLines, type DeletedOrderLinesLoad, type OrderLinesLoad, type SalesItemChoicesLoad } from '@/lib/sales/orders';
import type { AddLineState, AddSalesLineAction, SalesLineDeleteAction, SalesLineDeleteResult, SalesLineRestoreAction, SalesLineRestoreResult, SalesLineChange, SaveSalesLineAction } from '@/lib/sales/results';
import { focusWasLost } from '../../ArchivableList';
import { useApiCaller } from '../../BffProvider';
import listStyles from '../../Lists.module.css';
import { ItemChoiceList } from '../ItemChoiceList';

// The order page's lines, read-only (sales S-2; s2-ux-copy.md §3 key 43; sales-plan.md R1-6; the unit comes with each line).
// Line · Item · Ordered · Shipped so far · Still to ship · Unit price ({currency}). Each quantity is `renderQuantity` then
// the line's own unit code, shown and hidden from assistive technology, its spoken word read instead (QR-8 "always"; the
// pick list's form, so the two tables look alike). Still to ship is the SERVED remainder (it reads 0 on a cancelled order);
// nothing is computed, and no line total is shown (none is served). Unit price is `renderMoney` (R14-5). The read is whole
// (no partial sentence). A failed read is the section's own region error with Retry: the Retry re-reads the lines (each
// with its unit) in the browser, with the viewer's own session; it focuses the heading if the Retry button took focus with
// it, then speaks the count (or the empty sentence). A 403 says which permission is missing. The count is never spoken on
// first paint.
// Sales S-4a (s4a-fe-lead-confirms.md F-1 D-2 3, M-2): the section shows the page's COMMITTED lines `{gen, value}` (the first
// render's, a Save's re-read, key 45's Retry). Its own Retry reads through `loadSalesOrderLines` and records the page
// generation it was pressed under: its answer is shown, focused and announced only while that generation is still the
// page's (purchasing's `retried.from === lines.gen`). A page commit always wins.
// Sales S-4b1 (s4b-fe-lead-confirms.md Revision 1 — FINAL F-2 items 1, 2, 5, 7, 8, 12, 14; s4b-ux-copy.md F-3): every viewer
// of a draft sees Line · Item · Quantity · Unit price (D-1), plus Actions only while a line action is shown; a non-draft order
// keeps the six columns. The page passes `add` / `edit` only while its server-decided flag holds and the committed order is
// a live draft; the section adds the third condition, that the lines it shows (its own Retry's answer included) are `ok`.
// Edit rows' typed text is held here keyed by line id (it survives every commit, a failed reading included, and is pruned
// only for a line absent from an OK reading). The table is drawn whenever the Add row is shown, even with no lines. A line
// gone (Save line's `line-gone`) is said above the table under Not saved. Each row's focus falls back to the Lines heading.
// Sales S-4b2 (s4b-fe-lead-confirms.md FINAL F-3; s4b-ux-copy.md F-4): Delete per live row (no dialog), run here through
// `lineWrites`; its outcome is spoken (`after`, `alreadyDeleted`, focus on the Lines heading) or said above the table under
// Not deleted. The section ends with Deleted lines (the page's committed deleted reading, with its own Retry: the deleted
// lines), Line · Item · Quantity · Unit price · Restore; Restore's outcome is spoken or said above the table under Not
// restored. `itemNote` shows only while Add, Edit and Delete are all shown.
// BK-66: a line Save now reads the lines again too, so a failed reading, which removes the table, is more common. The new line
// row's entries are therefore held here as the edit rows' typed text is, and its state for the page's Confirm order and Delete
// order is reported from here while they are kept, row or no row (not under "not allowed": no Retry brings the row back).

/** A quantity with its spoken unit (R15-4). */
const Qty = SpokenQuantity;

export interface LinesSectionProps {
  /** The order on the page: its lines are read after it (`loadSalesOrderLines`); its number, served status and currency are shown. */
  order: SalesOrder;
  lines: { gen: number; value: OrderLinesLoad; asOf: number };
  /**
   * BK-66: the section's own Retry was answered: the answer, and the lines generation it was pressed under. The page uses it only
   * while that generation is the committed one (only then is the answer shown).
   */
  onLinesRead: (answer: OrderLinesLoad, from: number) => void;
  announce: (text: string) => void;
  /**
   * Add line, while LINE_ADD_GATES held on the server and the committed order is a live draft; else null. S-5a: `onStateChange`
   * is the new line's state for the page's Confirm order (`addLineStateOf`), reported after the commit that shows it.
   */
  add?: { action: AddSalesLineAction; readItems: () => Promise<SalesItemChoicesLoad>; addCode: string | null; onStateChange?: (state: AddLineState) => void } | null;
  /**
   * Save line, while LINE_EDIT_GATES held on the server and the committed order is a live draft; else null. S-5a: each row's
   * unsaved-change fact (`onDirtyChange`, passed through) and this section's own, typed text a failed reading hides
   * (`onHiddenDirtyChange`), for the page's Confirm order.
   */
  edit?: { save: SaveSalesLineAction; editCode: string | null; onDirtyChange?: (lineId: string, dirty: boolean) => void; onHiddenDirtyChange?: (hidden: boolean) => void } | null;
  /** One line write at a time in the section (F-2 item 5). */
  lineWrites?: { begin: () => boolean; end: () => void };
  /** A line write whose re-read found the order no longer a live draft: the page's banner, under the action's heading. */
  onRefusedStale?: (message: string, heading: string) => void;
  /** S-4b2 Delete line, while LINE_DELETE_GATES held and the committed order is a live draft; else null. */
  remove?: { action: SalesLineDeleteAction; deleteCode: string | null } | null;
  /** S-4b2 Restore line, while LINE_RESTORE_GATES held and the committed order is a live draft; else null. */
  restore?: { action: SalesLineRestoreAction; restoreCode: string | null } | null;
  /** S-4b2 the committed Deleted lines reading (null: the section is not shown). */
  deleted?: { gen: number; value: DeletedOrderLinesLoad } | null;
}

const NO_WRITES = { begin: () => false, end: () => undefined };
const NOTHING_TYPED: SalesLineChange = {};

export function LinesSection({ order, lines, onLinesRead, announce, add = null, edit = null, lineWrites = NO_WRITES, onRefusedStale, remove = null, restore = null, deleted = null }: LinesSectionProps) {
  const { id: orderId, order_number: orderNumber, status, currency_code: currency } = order;
  const caller = useApiCaller();
  const headingId = useId();
  const choicesHeadingId = useId();
  const deletedHeadingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  // The section's own Retry answer, kept only while it belongs to the page generation it was pressed under (derived: a newer
  // commit from the page simply wins, and a Retry answer arriving after it is not shown).
  const [retried, setRetried] = useState<{ from: number; gen: number; value: OrderLinesLoad } | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [typedById, setTypedById] = useState<ReadonlyMap<string, SalesLineChange>>(() => new Map());
  // The new line row's entries, held here for the same reason; the row empties them once the line is added.
  const [newLine, setNewLine] = useState<NewSalesLineHeld>(NOTHING_HELD);
  const [prunedFor, setPrunedFor] = useState<OrderLinesLoad | null>(null);
  const [gone, setGone] = useState<{ gen: number; from: number; heading: string; body: ReactNode } | null>(null);
  const [busyLine, setBusyLine] = useState<string | null>(null);
  const [deletedRetried, setDeletedRetried] = useState<{ from: number; gen: number; value: DeletedOrderLinesLoad } | null>(null);
  const [deletedRetrying, setDeletedRetrying] = useState(false);
  const goneRef = useRef<HTMLHeadingElement>(null);
  const newLineWarningRef = useRef<HTMLHeadingElement>(null);
  // The page generation on screen, read after the awaited Retry (a Save's re-read may have committed a newer one meanwhile).
  const pageGen = useRef(lines.gen);
  useLayoutEffect(() => {
    pageGen.current = lines.gen;
  }, [lines.gen]);
  const deletedGen = useRef(deleted?.gen ?? 0);
  useLayoutEffect(() => {
    deletedGen.current = deleted?.gen ?? 0;
  }, [deleted?.gen]);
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
      // The new line's warning goes with a newer good reading, but not with the first one after a failure: the entries come
      // back then, and the warning with them.
      if (newLine.warning !== null) setNewLine((cur) => ({ ...cur, warning: prunedFor?.kind === 'ok' || cur.warning === null ? null : { ...cur.warning, message: cur.warning.onceRead } }));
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
    const next = await loadSalesOrderLines(readOf(caller), order, d.signal).catch((): OrderLinesLoad => ({ kind: 'server-error' }));
    d.cancel();
    setRetrying(false);
    if (next.kind === 'session-ended') return;
    // M-2: a page commit made while the Retry was out wins; this answer is not shown, focused or announced.
    if (pageGen.current !== from) return;
    flushSync(() => {
      setRetried((cur) => ({ from, gen: (cur?.gen ?? 0) + 1, value: next }));
      onLinesRead(next, from);
    });
    // FE-D1: focus first (the Retry button is gone from under it, whatever the answer), then speak. A failure's own region
    // error takes focus itself (autoFocus); a 403 announces nothing new.
    if (focusWasLost()) heading.current?.focus();
    if (next.kind !== 'ok') return;
    announce(next.lines.length === 0 ? (draft ? SALES_ORDER_LINES.empty : SALES_ORDER_LINES.emptyNotDraft) : SALES_ORDER_LINES.count(next.lines.length));
  };

  const say = (headingText: string, body: ReactNode) => setGone((cur) => ({ gen: (cur?.gen ?? 0) + 1, from: pageGen.current, heading: headingText, body }));
  const onGone = (message: string) => say(NOT_SAVED, message);
  const forbiddenBody = (code: string | null) => (
    <p>
      {SALES_FORBIDDEN.before}
      <em>{(code !== null ? PERMISSION_LABELS[code]?.label : undefined) ?? ''}</em>
      {SALES_FORBIDDEN.after}
    </p>
  );
  /** After a spoken outcome: focus the Lines heading (the pressed button may be gone), then speak (FE-D1). */
  const speak = (text: string) => {
    heading.current?.focus();
    announce(text);
  };

  /** S-4b2 Delete line (F-3 item 2): one line write at a time; its outcome by kind. */
  const deleteLine = async (n: number, sku: string, lineId: string) => {
    if (remove === null || !lineWrites.begin()) return;
    let r: SalesLineDeleteResult;
    try {
      announce('');
      setBusyLine(lineId);
      try {
        r = await remove.action({ id: lineId });
      } catch {
        r = { kind: 'unreachable' };
      }
    } finally {
      lineWrites.end();
    }
    setBusyLine(null);
    switch (r.kind) {
      case 'deleted':
        speak(r.listStale ? DELETE_SALES_LINE.afterListStale(n, sku) : DELETE_SALES_LINE.after(n, sku, r.restorable));
        return;
      case 'already-deleted':
        speak(r.listStale ? DELETE_SALES_LINE.alreadyDeletedListStale(n, sku) : DELETE_SALES_LINE.alreadyDeleted(n, sku, r.restorable));
        return;
      case 'line-changed':
        say(NOT_DELETED, DELETE_SALES_LINE.lineChanged(n, sku));
        return;
      case 'refused':
        say(NOT_DELETED, r.message ?? REFUSED_WITHOUT_MESSAGE);
        return;
      case 'no-longer-draft':
        onRefusedStale?.(SALES_ORDER_PAGE.noLongerDraft(r.order.order_number, r.order.status), NOT_DELETED);
        return;
      case 'deleted-elsewhere':
        onRefusedStale?.(SALES_ORDER_PAGE.deletedElsewhere(r.order.order_number), NOT_DELETED);
        return;
      case 'changed-since-loaded':
        say(NOT_DELETED, SALES_ORDER_PAGE.changedSinceLoaded(orderNumber));
        return;
      case 'forbidden':
        say(NOT_DELETED, forbiddenBody(remove.deleteCode));
        return;
      case 'unreachable':
        say(COULD_NOT_REACH, DELETE_SALES_LINE.interrupted(n));
        return;
      case 'server-error':
        say(WENT_WRONG, DELETE_SALES_LINE.interrupted(n));
        return;
      case 'session-ended':
        return;
    }
  };

  /** S-4b2 Restore line (F-3 item 4). */
  const restoreLine = async (n: number, sku: string, lineId: string) => {
    if (restore === null || !lineWrites.begin()) return;
    let r: SalesLineRestoreResult;
    try {
      announce('');
      setBusyLine(lineId);
      try {
        r = await restore.action({ id: lineId });
      } catch {
        r = { kind: 'unreachable' };
      }
    } finally {
      lineWrites.end();
    }
    setBusyLine(null);
    switch (r.kind) {
      case 'restored':
        speak(r.listStale ? RESTORE_SALES_LINE.afterListStale(n, sku) : RESTORE_SALES_LINE.after(n, sku));
        return;
      case 'already-restored':
        speak(r.listStale ? RESTORE_SALES_LINE.alreadyRestoredListStale(n, sku) : RESTORE_SALES_LINE.alreadyRestored(n, sku));
        return;
      case 'number-taken':
        say(NOT_RESTORED, RESTORE_SALES_LINE.numberTaken(n, sku));
        return;
      case 'key-taken':
        say(NOT_RESTORED, RESTORE_SALES_LINE.keyTaken(n, sku));
        return;
      case 'total-too-large':
        say(NOT_RESTORED, RESTORE_SALES_LINE.totalTooLarge(n, sku));
        return;
      case 'item-deleted':
        say(NOT_RESTORED, RESTORE_SALES_LINE.itemDeleted(n, sku));
        return;
      case 'refused':
        say(NOT_RESTORED, r.message ?? REFUSED_WITHOUT_MESSAGE);
        return;
      case 'no-longer-draft':
        onRefusedStale?.(SALES_ORDER_PAGE.noLongerDraft(r.order.order_number, r.order.status), NOT_RESTORED);
        return;
      case 'deleted-elsewhere':
        onRefusedStale?.(SALES_ORDER_PAGE.deletedElsewhere(r.order.order_number), NOT_RESTORED);
        return;
      case 'changed-since-loaded':
        say(NOT_RESTORED, SALES_ORDER_PAGE.changedSinceLoaded(orderNumber));
        return;
      case 'forbidden':
        say(NOT_RESTORED, forbiddenBody(restore.restoreCode));
        return;
      case 'unreachable':
        say(COULD_NOT_REACH, RESTORE_SALES_LINE.interrupted(n, sku));
        return;
      case 'server-error':
        say(WENT_WRONG, RESTORE_SALES_LINE.interrupted(n, sku));
        return;
      case 'session-ended':
        return;
    }
  };

  /** Deleted lines' own Retry: the deleted lines; a page commit wins. */
  const retryDeleted = async () => {
    if (deletedRetrying || deleted === null) return;
    announce('');
    setDeletedRetrying(true);
    const from = deleted.gen;
    const d = startDeadline(ACTION_DEADLINES_MS.reread);
    const next = await loadDeletedSalesOrderLines(readOf(caller), orderId, d.signal).catch((): DeletedOrderLinesLoad => ({ kind: 'server-error' }));
    d.cancel();
    setDeletedRetrying(false);
    if (next.kind === 'session-ended' || deletedGen.current !== from) return;
    flushSync(() => setDeletedRetried((cur) => ({ from, gen: (cur?.gen ?? 0) + 1, value: next })));
    if (focusWasLost()) heading.current?.focus();
  };
  const stale = (headingText: string) => (message: string) => onRefusedStale?.(message, headingText);

  const ok = v.kind === 'ok' ? v : null;
  // S-5a (the purchasing S-2 twin): typed text the failed reading hides is still a change not saved (Confirm order's
  // `unsavedLinesHidden`), reported after the commit that shows it.
  const hiddenTyped = edit !== null && ok === null && typedById.size > 0;
  const onHidden = edit?.onHiddenDirtyChange ?? null;
  useLayoutEffect(() => {
    onHidden?.(hiddenTyped);
  }, [hiddenTyped, onHidden]);
  useLayoutEffect(() => () => onHidden?.(false), [onHidden]);
  // S-5a: what the new line holds, for the page's Confirm order and Delete order; 'empty' on unmount.
  const newLineState: AddLineState = add === null || v.kind === 'forbidden' ? 'empty' : addLineStateOf(newLine);
  const onNewLineState = add?.onStateChange ?? null;
  useLayoutEffect(() => {
    onNewLineState?.(newLineState);
  }, [newLineState, onNewLineState]);
  useLayoutEffect(() => () => onNewLineState?.('empty'), [onNewLineState]);
  // F-2 item 1: each control shows only while the lines shown are `ok` (the page already required the flag and a live draft).
  const addRow = ok !== null ? add : null;
  const editRows = ok !== null ? edit : null;
  const removeRows = ok !== null ? remove : null;
  const actions = draft && (addRow !== null || editRows !== null || removeRows !== null);
  const columns = draft ? 4 + (actions ? 1 : 0) : 6;
  const linesAsOf = ownRetry !== null ? 0 : lines.asOf;
  // S-4b2: Deleted lines shows while Restore is offered on a live draft whose live lines are shown ok.
  const ownDeletedRetry = deleted !== null && deletedRetried !== null && deletedRetried.from === deleted.gen ? deletedRetried : null;
  const deletedShown = draft && ok !== null && restore !== null && deleted !== null ? (ownDeletedRetry !== null ? ownDeletedRetry.value : deleted.value) : null;
  const viewCode = gateCode('ListSalesOrderLines');
  const itemLink = (sku: string, name: string, id: string): ReactNode => <Link href={`/items/${id}`}>{SALES_ORDER_LINES.itemCell(sku, name)}</Link>;
  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} ref={heading} tabIndex={-1}>
        {SALES_ORDER_LINES.heading}
      </h2>
      {gone !== null && gone.from === lines.gen ? (
        <Banner key={`gone-${gone.gen}`} tone="danger" live="none" heading={gone.heading} ref={goneRef}>
          {typeof gone.body === 'string' ? <p>{gone.body}</p> : gone.body}
        </Banner>
      ) : null}
      {ok === null && v.kind !== 'forbidden' && add !== null && newLine.warning !== null ? (
        <Banner key={`warning-${newLine.warning.gen}`} tone="danger" heading={newLine.warning.heading} ref={newLineWarningRef}>
          <p>{newLine.warning.message}</p>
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
            <TableScroll labelledBy={headingId}>
              <table className={listStyles.table} aria-labelledby={headingId}>
                <thead>
                  <tr>
                    <th scope="col">{SALES_ORDER_LINES.line}</th>
                    <th scope="col">{SALES_ORDER_LINES.item}</th>
                    {draft ? (
                      <th scope="col" data-number>{SALES_ORDER_LINES.quantity}</th>
                    ) : (
                      <>
                        <th scope="col" data-number>{SALES_ORDER_LINES.ordered}</th>
                        <th scope="col" data-number>{SALES_ORDER_LINES.shippedSoFar}</th>
                        <th scope="col" data-number>{SALES_ORDER_LINES.stillToShip}</th>
                      </>
                    )}
                    <th scope="col" data-number>{SALES_ORDER_LINES.unitPrice(currency)}</th>
                    {actions ? <th scope="col">{SALES_ORDER_LINES.actions}</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {v.lines.map((l) => {
                    const item = itemLink(l.inventory_item.sku, l.inventory_item.name, l.inventory_item.id);
                    if (draft && editRows !== null) {
                      return (
                        <EditSalesLineRow
                          key={l.id}
                          line={l}
                          unit={l.unit_of_measure_code}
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
                          remove={removeRows !== null ? { onPress: () => void deleteLine(l.line_number, l.inventory_item.sku, l.id), busy: busyLine === l.id } : null}
                          onDirtyChange={editRows.onDirtyChange}
                        />
                      );
                    }
                    return (
                      <tr key={l.id}>
                        <td>{l.line_number}</td>
                        <td>{item}</td>
                        {draft ? (
                          <td data-number>
                            <Qty served={l.quantity} unit={l.unit_of_measure_code} />
                          </td>
                        ) : (
                          <>
                            <td data-number>
                              <Qty served={l.quantity} unit={l.unit_of_measure_code} />
                            </td>
                            <td data-number>
                              <Qty served={l.quantity_fulfilled} unit={l.unit_of_measure_code} />
                            </td>
                            <td data-number>
                              <Qty served={l.quantity_outstanding} unit={l.unit_of_measure_code} />
                            </td>
                          </>
                        )}
                        <td data-number>{renderMoney(l.unit_price, currency)}</td>
                        {actions ? <td /> : null}
                      </tr>
                    );
                  })}
                  {draft && addRow !== null ? (
                    <AddSalesLineRow
                      key="new-line"
                      orderNumber={orderNumber}
                      currency={currency}
                      held={newLine}
                      setHeld={setNewLine}
                      warningRef={newLineWarningRef}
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
            </TableScroll>
          ) : null}
          {addRow !== null && editRows !== null && removeRows !== null && v.lines.length > 0 ? <p>{EDIT_SALES_LINE.itemNote}</p> : null}
          {draft && v.lines.length > 0 ? <p>{SALES_ORDER_LINES.totalNote}</p> : null}
          {deletedShown !== null ? (
            <section aria-labelledby={deletedHeadingId}>
              <h3 id={deletedHeadingId}>{SALES_ORDER_LINES.deletedLines}</h3>
              {deletedShown.kind !== 'ok' ? (
                <RegionError key={`deleted-${deleted?.gen ?? 0}-${ownDeletedRetry?.gen ?? 0}`} heading={deletedShown.kind === 'unreachable' ? COULD_NOT_REACH : WENT_WRONG} body={SALES_ORDER_LINES.deletedLinesLoadFailed} retrying={deletedRetrying} onRetry={() => void retryDeleted()} autoFocus={ownDeletedRetry !== null} />
              ) : deletedShown.lines.length === 0 ? (
                <p>{SALES_ORDER_LINES.deletedLinesEmpty}</p>
              ) : (
                <>
                  <p>{SALES_ORDER_LINES.deletedLinesNote}</p>
                  <TableScroll labelledBy={deletedHeadingId}>
                    <table className={listStyles.table} aria-labelledby={deletedHeadingId}>
                      <thead>
                        <tr>
                          <th scope="col">{SALES_ORDER_LINES.line}</th>
                          <th scope="col">{SALES_ORDER_LINES.item}</th>
                          <th scope="col" data-number>{SALES_ORDER_LINES.quantity}</th>
                          <th scope="col" data-number>{SALES_ORDER_LINES.unitPrice(currency)}</th>
                          <th scope="col">{RESTORE_SALES_LINE.action}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {deletedShown.lines.map((l) => (
                          <tr key={l.id}>
                            <td>{l.line_number}</td>
                            <td>{itemLink(l.inventory_item.sku, l.inventory_item.name, l.inventory_item.id)}</td>
                            <td data-number>
                              <Qty served={l.quantity} unit={l.unit_of_measure_code} />
                            </td>
                            <td data-number>{renderMoney(l.unit_price, currency)}</td>
                            <td>
                              <Button type="button" size="sm" aria-label={RESTORE_SALES_LINE.name(l.line_number, l.inventory_item.sku)} loading={busyLine === l.id} onClick={() => void restoreLine(l.line_number, l.inventory_item.sku, l.id)}>
                                {RESTORE_SALES_LINE.action}
                              </Button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </TableScroll>
                </>
              )}
            </section>
          ) : null}
        </>
      )}
    </section>
  );
}
