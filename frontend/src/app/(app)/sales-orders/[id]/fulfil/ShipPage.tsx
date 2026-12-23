'use client';

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { FulfilForm, shipFieldId, type ShipEntry, type ShipRowErrors } from '@/components/sales/FulfilForm';
import { Banner } from '@/components/ui/Banner';
import { LiveRegion, useLiveRegion } from '@/components/ui/LiveRegion';
import { COULD_NOT_REACH, NOT_SHIPPED, REFUSED_WITHOUT_MESSAGE, WENT_WRONG } from '@/copy/headings';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { FULFIL, SALES_FORBIDDEN, SALES_STATUS } from '@/copy/sales';
import { PAGE_STATES } from '@/copy/shell';
import type { PickList, PickListLine } from '@/lib/api/sales';
import { gateCode } from '@/lib/bff/surface';
import { formatList } from '@/lib/format/lists';
import { isNotShipped, isShippable, isZeroQuantity, MAXIMUM_FULFILMENT_LINES, SHIP_QUANTITY, type FulfilAction, type FulfilLineValues, type FulfilResult, type PickListReread } from '@/lib/sales/results';
import { fulfilmentCreate } from '@/lib/sales/wired';
import { useApiCaller } from '../../../BffProvider';
import listStyles from '../../../Lists.module.css';
import { binOption, LineCells, nothingHere, OnHandNote, PickListHeader, ReadOnlyLines, StatusLine } from './PickListParts';

// The pick list for a viewer the server lets ship (sales S-1b; s1b-ux-copy.md Revision 1 — FINAL with
// s1b-ux-copy-final-red.md's fixes; s1b-sec.md F-1…F-4; b4-architecture.md Revision 14 R14-6). The Ship action
// (`fulfilmentCreate`) is created ONCE per page instance in a `useState` initializer, so its held key lives exactly as
// long as this page (R10-7; never `useMemo`). The page stays put after a shipment (sales-plan R1-3 D-4): it empties every
// box and location (H-2), stays busy until the browser GetPickList re-read settles, and says the number and the order's
// status from that re-read (B1N-12, key 24), or that the status couldn't be loaded, with the form hidden until a reload
// (M-1, key 25). Every refusal is said in the client's words (§R1-6); only F5, F7a and F7b render as served. The banner
// and the status region live here, above the form, so they survive the form being removed by a re-read. Focus moves
// before a sentence is spoken: to the first invalid field, to the banner's heading, to key 20's status line when a
// re-read removes the form, or to the h1 when the status couldn't be loaded (M-3).

const EMPTY: ShipEntry = { quantity: '', location: '' };
const OUTCOME_ID = 'ship-outcome';

/** A line the form shows inputs for: something still to ship, and at least one candidate location (R1-1). */
const hasRow = (l: PickListLine) => !isZeroQuantity(l.quantity_outstanding) && l.candidate_bins.length > 0;
/** The form renders: a shippable status and at least one line with a row (R1-1; the server boolean is already true here). */
const formRenders = (list: PickList) => isShippable(list.status) && list.lines.some(hasRow);
const spoken = (status: string) => SALES_STATUS[status]?.spoken ?? status;
/** key 24's `afterStatus` is said only for these three (FLOWS F-5 step 6). */
const SAID_AFTER = ['partially_fulfilled', 'fulfilled', 'cancelled'];

interface Notice {
  gen: number;
  heading: string;
  body: ReactNode;
}
type Focus = { gen: number; to: 'banner' | 'h1' | 'status-line' } | { gen: number; to: 'field'; lineId: string; field: keyof ShipEntry };

export function ShipPage({ initial, back }: { initial: PickList; back: ReactNode }) {
  const caller = useApiCaller();
  const [ship] = useState<FulfilAction>(() => fulfilmentCreate(caller, initial.id));
  const [list, setList] = useState(initial);
  const [statusUnknown, setStatusUnknown] = useState(false);
  const [entries, setEntries] = useState<ReadonlyMap<string, ShipEntry>>(new Map());
  const [errors, setErrors] = useState<ReadonlyMap<string, ShipRowErrors>>(new Map());
  const [notice, setNotice] = useState<Notice | null>(null);
  // The polite status region (key 24, key 25): in the DOM from first render, only its text changes (LiveRegion's rule).
  const { message: announced, announce, clear: clearAnnounced } = useLiveRegion();
  const [confirming, setConfirming] = useState<FulfilLineValues[] | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [focus, setFocus] = useState<(Focus & { say?: string }) | null>(null);
  const gen = useRef(0);
  const bannerRef = useRef<HTMLParagraphElement>(null);
  const h1Ref = useRef<HTMLHeadingElement>(null);
  const lineRef = useRef<HTMLParagraphElement>(null);
  const submitRef = useRef<HTMLButtonElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const backRef = useRef<HTMLButtonElement>(null);

  // Focus moves in the commit that renders its target; a success sentence is written after the move (s1b R1-2, M-3).
  useLayoutEffect(() => {
    if (focus === null) return;
    if (focus.to === 'banner') bannerRef.current?.focus();
    else if (focus.to === 'h1') h1Ref.current?.focus();
    else if (focus.to === 'status-line') (lineRef.current ?? h1Ref.current)?.focus();
    else if (focus.to === 'field') {
      const el = document.getElementById(shipFieldId(focus.lineId, focus.field));
      if (el !== null && el.isConnected) el.focus();
    }
    if (focus.say !== undefined) announce(focus.say);
  }, [focus, announce]);

  const focusTo = (f: Omit<Extract<Focus, { to: 'field' }>, 'gen'> | { to: 'banner' | 'h1' | 'status-line' }, say?: string) => {
    gen.current += 1;
    setFocus({ gen: gen.current, ...f, say } as Focus & { say?: string });
  };
  const show = (heading: string, body: ReactNode, to: 'banner' | 'h1' = 'banner') => {
    gen.current += 1;
    setNotice({ gen: gen.current, heading, body });
    focusTo({ to });
  };
  const type = (lineId: string, field: keyof ShipEntry, value: string) => {
    setEntries((cur) => new Map(cur).set(lineId, { ...(cur.get(lineId) ?? EMPTY), [field]: value }));
    setErrors((cur) => {
      const e = cur.get(lineId);
      if (e === undefined) return cur;
      const rest = { ...e };
      delete rest[field];
      return new Map(cur).set(lineId, rest);
    });
  };
  const entryOf = (id: string) => entries.get(id) ?? EMPTY;

  const onSubmit = () => {
    if (busyRef.current) return;
    clearAnnounced();
    const rows = list.lines.filter(hasRow);
    const included = rows.filter((l) => !isNotShipped(entryOf(l.sales_order_line.id).quantity));
    const first = rows[0];
    if (first === undefined) return;
    if (included.length === 0) {
      setNotice(null);
      setErrors(new Map([[first.sales_order_line.id, { quantity: FULFIL.nothingToShip }]]));
      focusTo({ to: 'field', lineId: first.sales_order_line.id, field: 'quantity' });
      return;
    }
    const next = new Map<string, ShipRowErrors>();
    let firstField: { lineId: string; field: keyof ShipEntry } | null = null;
    for (const l of included) {
      const id = l.sales_order_line.id;
      const e = entryOf(id);
      const row: ShipRowErrors = {};
      // Key 21: the server's own pattern on the trimmed text (s1b final RED L-2: the trimmed text is what is sent).
      if (!SHIP_QUANTITY.test(e.quantity.trim())) row.quantity = FULFIL.quantityInvalid;
      if (e.location === '') row.location = FULFIL.locationRequired(l.sales_order_line.line_number);
      if (row.quantity !== undefined || row.location !== undefined) {
        next.set(id, row);
        firstField ??= { lineId: id, field: row.quantity !== undefined ? 'quantity' : 'location' };
      }
    }
    if (firstField !== null) {
      setNotice(null);
      setErrors(next);
      focusTo({ to: 'field', ...firstField });
      return;
    }
    setErrors(new Map());
    if (included.length > MAXIMUM_FULFILMENT_LINES) {
      show(NOT_SHIPPED, FULFIL.tooManyLines(included.length, MAXIMUM_FULFILMENT_LINES));
      return;
    }
    const active = document.activeElement;
    openerRef.current = active instanceof HTMLElement && active !== document.body ? active : null;
    setConfirming(included.map((l) => ({ sales_order_line_id: l.sales_order_line.id, quantity: entryOf(l.sales_order_line.id).quantity.trim(), storage_location_id: entryOf(l.sales_order_line.id).location })));
  };

  /** A re-read the page can show: the same order (20c's fallback). A line without its unit has already failed the read. */
  const usable = (r: PickListReread): PickList | null => (r.kind === 'ok' && r.list.id === list.id ? r.list : null);
  /** SEC F-4 (c): only line numbers on the pick list are named; otherwise the Unnamed form. */
  const named = (on: PickList, numbers: string[] | null): string[] | null =>
    numbers !== null && numbers.length > 0 && numbers.every((n) => on.lines.some((l) => String(l.sales_order_line.line_number) === n)) ? numbers : null;
  /** Rows whose chosen location the re-read no longer offers: the choice goes back to the prompt and says why (key 30). */
  const takeReread = (fresh: PickList, rowErrors: Map<string, ShipRowErrors>) => {
    setList(fresh);
    const offered = (lineId: string) => new Set(fresh.lines.find((l) => l.sales_order_line.id === lineId)?.candidate_bins.map((b) => b.storage_location.id) ?? []);
    setEntries((cur) => new Map([...cur].map(([id, e]) => [id, e.location === '' || offered(id).has(e.location) ? e : { ...e, location: '' }] as const)));
    for (const l of fresh.lines) {
      const e = entryOf(l.sales_order_line.id);
      if (hasRow(l) && e.location !== '' && !offered(l.sales_order_line.id).has(e.location) && rowErrors.get(l.sales_order_line.id)?.location === undefined) {
        rowErrors.set(l.sales_order_line.id, { ...rowErrors.get(l.sales_order_line.id), location: FULFIL.locationReset(l.sales_order_line.line_number) });
      }
    }
    setErrors(rowErrors);
  };
  const joined = (body: string[]) => body.join(' ');

  const settle = (sent: readonly FulfilLineValues[], r: FulfilResult) => {
    const warehouse = list.warehouse.name;
    switch (r.kind) {
      case 'recorded': {
        // H-2: every box and location is emptied after a recorded shipment, whatever the re-read says.
        setEntries(new Map());
        setErrors(new Map());
        setNotice(null);
        const head = FULFIL.after(r.fulfilmentNumber, sent.length, warehouse);
        const fresh = usable(r.reread);
        if (fresh !== null && SAID_AFTER.includes(fresh.status)) {
          const say = `${head} ${FULFIL.afterStatus(spoken(fresh.status))}`;
          if (formRenders(fresh)) {
            // R1-2: focus stays where it was while the form survives. The window's close is committed first and focus put
            // back here without scrolling; otherwise the window does it later, and scrolls the message away again.
            flushSync(() => {
              setConfirming(null);
              setEntries(new Map());
              setErrors(new Map());
              setNotice(null);
              setList(fresh);
            });
            const back = openerRef.current?.isConnected ? openerRef.current : submitRef.current;
            back?.focus({ preventScroll: true });
            flushSync(() => announce(say));
            document.getElementById(OUTCOME_ID)?.scrollIntoView({ block: 'nearest' });
          } else {
            // A re-read that removes the form moves focus to key 20's line.
            setList(fresh);
            focusTo({ to: 'status-line' }, say);
          }
          return;
        }
        // M-1 (key 25): the status couldn't be loaded — never the old status; the form hidden until a reload.
        setStatusUnknown(true);
        focusTo({ to: 'h1' }, `${head} ${FULFIL.afterStatusUnknown}`);
        return;
      }
      case 'earlier-recorded': {
        const fresh = usable(r.reread);
        if (fresh === null) {
          // Final RED M-2: a shipment was recorded and the figures are stale — the M-1 treatment.
          setEntries(new Map());
          setErrors(new Map());
          setStatusUnknown(true);
          show(NOT_SHIPPED, FULFIL.earlierRecordedReload, 'h1');
          return;
        }
        takeReread(fresh, new Map());
        const status = SAID_AFTER.includes(fresh.status) ? FULFIL.afterStatus(spoken(fresh.status)) : null;
        if (formRenders(fresh)) {
          show(NOT_SHIPPED, joined([FULFIL.earlierRecorded, ...(status !== null ? [status] : [])]));
          return;
        }
        // Final RED L-1: afterStatus follows unless key 20 already says the status (fully shipped, cancelled).
        const saysStatus = fresh.status === 'fulfilled' || fresh.status === 'cancelled';
        show(NOT_SHIPPED, joined([FULFIL.earlierRecordedNoForm, ...(status !== null && !saysStatus ? [status] : [])]));
        return;
      }
      case 'over-shipped':
      case 'short-on-hand':
      case 'warehouse-archived':
      case 'location-refused':
      case 'stale': {
        if (r.reread.kind === 'not-found') {
          show(NOT_SHIPPED, PAGE_STATES.notFoundInline);
          return;
        }
        const fresh = usable(r.reread);
        const own = (on: PickList): string | null => {
          if (r.kind === 'over-shipped') {
            const n = named(on, r.lineNumbers);
            return n !== null && n.length === 1 ? FULFIL.overShipped(n[0]!) : FULFIL.overShippedUnnamed;
          }
          if (r.kind === 'short-on-hand') {
            const n = named(on, r.lineNumbers);
            return n !== null ? FULFIL.shortOnHand(n.length, formatList(n)) : FULFIL.shortOnHandUnnamed;
          }
          if (r.kind === 'warehouse-archived') return FULFIL.warehouseArchived(warehouse);
          return null;
        };
        if (fresh === null) {
          // 20b: the refusal's own sentence (or nothingShipped) then reloadFailed.
          show(NOT_SHIPPED, joined([own(list) ?? FULFIL.nothingShipped, FULFIL.reloadFailed]));
          return;
        }
        const rowErrors = new Map<string, ShipRowErrors>();
        const banner: string[] = [];
        if (!isShippable(fresh.status)) {
          // M-2: the order moved — orderChanged from the re-read, in place of the refusal's own sentence.
          takeReread(fresh, rowErrors);
          show(NOT_SHIPPED, FULFIL.orderChanged(fresh.order_number, spoken(fresh.status)));
          return;
        }
        if (r.kind === 'location-refused') {
          // F4: the row SENT at each index (receive M-6), mapped by its line id in the re-read.
          for (const index of r.sentIndexes) {
            const lineId = sent.find((_, i) => String(i) === index)?.sales_order_line_id;
            const l = fresh.lines.find((x) => x.sales_order_line.id === lineId);
            if (l === undefined) continue;
            if (hasRow(l)) rowErrors.set(l.sales_order_line.id, { location: FULFIL.locationReset(l.sales_order_line.line_number) });
            else banner.push(FULFIL.locationGone(l.sales_order_line.line_number, warehouse));
          }
          setEntries((cur) => new Map([...cur].map(([id, e]) => [id, rowErrors.has(id) ? { ...e, location: '' } : e] as const)));
        } else if (r.kind === 'stale') banner.push(REFUSED_WITHOUT_MESSAGE);
        else banner.push(own(fresh)!);
        takeReread(fresh, rowErrors);
        // Final RED M-1: `refreshed` only while the form still renders.
        if ((r.kind === 'over-shipped' || r.kind === 'short-on-hand') && formRenders(fresh)) banner.push(FULFIL.refreshed);
        if (banner.length > 0) {
          show(NOT_SHIPPED, joined(banner));
          return;
        }
        setNotice(null);
        const firstRow = fresh.lines.find((l) => rowErrors.has(l.sales_order_line.id));
        if (firstRow !== undefined) focusTo({ to: 'field', lineId: firstRow.sales_order_line.id, field: 'location' });
        return;
      }
      case 'quantity-invalid': {
        const next = new Map<string, ShipRowErrors>();
        for (const index of r.sentIndexes) {
          const lineId = sent.find((_, i) => String(i) === index)?.sales_order_line_id;
          if (lineId !== undefined) next.set(lineId, { quantity: FULFIL.quantityInvalid });
        }
        const firstRow = list.lines.find((l) => next.has(l.sales_order_line.id));
        if (firstRow === undefined) {
          show(NOT_SHIPPED, REFUSED_WITHOUT_MESSAGE);
          return;
        }
        setNotice(null);
        setErrors(next);
        focusTo({ to: 'field', lineId: firstRow.sales_order_line.id, field: 'quantity' });
        return;
      }
      case 'nothing-to-ship': {
        const firstRow = list.lines.find(hasRow);
        if (firstRow === undefined) return;
        setNotice(null);
        setErrors(new Map([[firstRow.sales_order_line.id, { quantity: FULFIL.nothingToShip }]]));
        focusTo({ to: 'field', lineId: firstRow.sales_order_line.id, field: 'quantity' });
        return;
      }
      case 'too-many-lines':
        show(NOT_SHIPPED, FULFIL.tooManyLines(sent.length, MAXIMUM_FULFILMENT_LINES));
        return;
      case 'served':
        show(NOT_SHIPPED, r.message);
        return;
      case 'unexplained':
        show(NOT_SHIPPED, REFUSED_WITHOUT_MESSAGE);
        return;
      case 'forbidden': {
        const code = gateCode('CreateFulfilment');
        const label = (code !== null ? PERMISSION_LABELS[code]?.label : undefined) ?? '';
        show(
          NOT_SHIPPED,
          <>
            {SALES_FORBIDDEN.before}
            <em>{label}</em>
            {SALES_FORBIDDEN.after}
          </>,
        );
        return;
      }
      case 'not-found':
        show(NOT_SHIPPED, PAGE_STATES.notFoundInline);
        return;
      case 'unreachable':
        show(COULD_NOT_REACH, FULFIL.interrupted);
        return;
      case 'server-error':
        show(WENT_WRONG, FULFIL.interrupted);
        return;
      case 'session-ended':
        return;
    }
  };

  const confirm = async () => {
    if (busyRef.current || confirming === null) return;
    const sent = confirming;
    busyRef.current = true;
    setBusy(true);
    let r: FulfilResult;
    try {
      r = await ship(sent);
    } catch {
      r = { kind: 'unreachable' };
    }
    setConfirming(null);
    settle(sent, r);
    busyRef.current = false;
    setBusy(false);
  };

  const showForm = !statusUnknown && formRenders(list);
  return (
    <section className={listStyles.page}>
      {back}
      <header className={listStyles.header}>
        <h1 id="pick-list-heading" ref={h1Ref} tabIndex={-1}>
          {FULFIL.heading(list.order_number)}
        </h1>
      </header>
      <PickListHeader list={list} statusText={statusUnknown ? FULFIL.statusUnknown : undefined} />
      <LiveRegion id={OUTCOME_ID} message={announced} />
      {notice ? (
        <Banner key={notice.gen} tone="danger" heading={notice.heading} ref={bannerRef}>
          <p>{notice.body}</p>
        </Banner>
      ) : null}
      {statusUnknown ? null : <StatusLine list={list} lineRef={lineRef} />}
      {showForm ? (
        <FulfilForm
          headingId="pick-list-heading"
          lines={list.lines}
          shippable={hasRow}
          cells={(l) => <LineCells line={l} unit={l.unit_of_measure_code} />}
          restOf={(l) => nothingHere(l, false)}
          binLabel={(l, locationId) => binOption(l, locationId, l.unit_of_measure_code)}
          entries={entries}
          errors={errors}
          onType={type}
          onSubmit={onSubmit}
          confirming={confirming === null ? null : confirming.length}
          warehouse={list.warehouse.name}
          busy={busy}
          onConfirm={() => void confirm()}
          onDismiss={() => setConfirming(null)}
          submitRef={submitRef}
          backRef={backRef}
        />
      ) : (
        <ReadOnlyLines list={list} headingId="pick-list-heading" />
      )}
      {/* Key 16 guards itself: shown whenever a line lists a location, the stale table after a failed re-read included. */}
      <OnHandNote list={list} />
    </section>
  );
}
