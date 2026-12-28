'use client';

import { useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { Banner } from '@/components/ui/Banner';
import { Button } from '@/components/ui/Button';
import { TextField } from '@/components/ui/TextField';
import { COULD_NOT_REACH, MIXED_FIELDS_TOO, NOT_SAVED, REFUSED_WITHOUT_MESSAGE, WENT_WRONG } from '@/copy/headings';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { ADD_SALES_LINE, DELETE_SALES_LINE, EDIT_SALES_LINE, SALES_FORBIDDEN, SALES_ORDER_PAGE } from '@/copy/sales';
import { unitPerSpoken, unitSuffixSpoken } from '@/copy/units';
import type { SalesOrderLine } from '@/lib/api/sales';
import { renderQuantity } from '@/lib/format/quantity';
import type { FieldErrors } from '@/lib/results';
import type { LineBox, RefusedLineBox, SalesLineChange, SaveSalesLineAction, SaveSalesLineResult } from '@/lib/sales/results';

const BOXES: readonly LineBox[] = ['quantity', 'unit_price'];

export interface EditSalesLineRowProps {
  /** The line as the committed lines reading serves it (a live line of a live draft). */
  line: SalesOrderLine;
  /** The line's own unit code, as served: the Quantity suffix and Unit price's `per {code}`. */
  unit: string;
  /** The stamp of the committed lines reading (0 for the section's own Retry): the row's own Save answer stands over `line` only while it is newer. The 0 never hides a newer body: own-Retry rows always mount fresh, so they hold no earlier answer (unreachable, the purchasing shape). */
  linesAsOf: number;
  /** The lines generation on screen: the row's refusal goes when a newer reading of the lines is shown. */
  linesGen: number;
  /** The order's number (key 53's changed-since sentence) and currency (the Unit price label's). */
  orderNumber: string;
  currency: string;
  /** The Item cell's content (the section builds it). */
  item: ReactNode;
  save: SaveSalesLineAction;
  /** `gateCode('UpdateSalesOrderLine')`, for the lost-permission sentence's label. */
  editCode: string | null;
  /** The table's column count: the row's sentence row spans it. */
  columns: number;
  /** Writes the page's status region (`saved` / `savedListStale`, once per press, after the re-read). */
  announce: (text: string) => void;
  /** The Lines heading: focus goes there when the row's Save is no longer on the page after an answer. */
  fallbackFocusRef: RefObject<HTMLElement | null>;
  /** A refusal whose re-read found the order no longer a live draft (the page's banner, **Not saved**). */
  onRefusedStale: (message: string) => void;
  /** The line is no longer live (or the re-read after its deleted rule failed): the section says it above the table, under **Not saved**. */
  onGone: (message: string) => void;
  /** One line write at a time in the lines section (F-2 item 5; `begin()` synchronous, `end()` in a `finally`). */
  lineWrites: { begin: () => boolean; end: () => void };
  /** The row's typed text, held by the section keyed by line id (F-2 item 7), and its updater. `{}` = nothing typed. */
  typed: SalesLineChange;
  setTyped: (update: (cur: SalesLineChange) => SalesLineChange) => void;
  /** S-4b2: Delete, while LINE_DELETE_GATES held (no dialog, row p); the section runs it and says its outcome. Absent: no Delete. */
  remove?: { onPress: () => void; busy: boolean } | null;
  /**
   * Sales S-5a (s5-fe-lead-design.md F-3; the purchasing `EditLineRow` H-1 twin): the unsaved-change fact the page's Confirm
   * order reads (`unsavedLines`), after the commit that shows it: a box differs and no Save is in flight; `false` on unmount.
   */
  onDirtyChange?: (lineId: string, dirty: boolean) => void;
}

interface Notice {
  gen: number;
  from: number;
  heading: string;
  body: ReactNode;
}
type Target = 'banner' | LineBox;

/** A 422's boxes, in the words of keys 57/58 (never the served text). */
const boxErrors = (fields: readonly RefusedLineBox[]): FieldErrors<LineBox> => {
  const out: FieldErrors<LineBox> = {};
  for (const f of fields) out[f.field] = f.field === 'quantity' ? ADD_SALES_LINE.quantityInvalid : f.code === 'total' ? ADD_SALES_LINE.totalTooLarge : ADD_SALES_LINE.unitPriceInvalid;
  return out;
};

/**
 * A live line of a live draft sales order, edited in its row (sales S-4b1; s4b-fe-lead-confirms.md Revision 1 — FINAL F-2
 * item 14; s4b-ux-copy.md Revision 1 — FINAL F-3 key 59, 59c; the purchasing `EditLineRow` shape; b4-architecture.md R10-6),
 * props-only. Cells: Line · Item · **Quantity** (starts at `renderQuantity(served)`; the unit code beside it, read
 * `unitSuffixSpoken`) · **Unit price ({currency})** (starts as served; `per {code}` beside it, read `unitPerSpoken` + ".") ·
 * Actions (**Save line**, named *Save line {n}*, in the row's `<form method="post">`). A `form`-attribute row: Enter in either
 * box sends this row and no other.
 *
 * Each box shows what was typed in it, or the newest served value: the row's own Save answer while it is newer than the lines
 * reading on screen, else that reading's line. Save line is `aria-disabled` with `SALES_ORDER_PAGE.saveNothing` while neither
 * box differs (it stays focusable); the body holds only the changed boxes, as typed; an emptied box gets Add's sentence and
 * nothing is sent. One line write at a time. After `saved` the boxes that still hold what was sent show the served values,
 * focus stays on Save line (else the Lines heading), then the region speaks. A 422's sentences go beside their boxes (the
 * first focused). `line-changed` and every other refusal or failure show under **Not saved** in a row below, focused, typed
 * text kept; `line-gone` goes to the section; the order kinds go to the page.
 */
export function EditSalesLineRow({ line, unit, linesAsOf, linesGen, orderNumber, currency, item, save, editCode, columns, announce, fallbackFocusRef, onRefusedStale, onGone, lineWrites, typed, setTyped, remove = null, onDirtyChange }: EditSalesLineRowProps) {
  const base = useId();
  const formId = `${base}-form`;
  const [saved, setSaved] = useState<{ line: SalesOrderLine; asOf: number } | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors<LineBox>>({});
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  const [focusTarget, setFocusTarget] = useState<{ gen: number; to: Target } | null>(null);
  const gen = useRef(0);
  const bannerRef = useRef<HTMLHeadingElement>(null);
  const quantityRef = useRef<HTMLInputElement>(null);
  const priceRef = useRef<HTMLInputElement>(null);
  const saveRef = useRef<HTMLButtonElement>(null);
  const shownGen = useRef(linesGen);
  useLayoutEffect(() => {
    shownGen.current = linesGen;
  }, [linesGen]);

  useLayoutEffect(() => {
    if (focusTarget === null) return;
    const to = focusTarget.to;
    const target = (to === 'banner' ? bannerRef : to === 'quantity' ? quantityRef : priceRef).current;
    (target !== null && target.isConnected ? target : fallbackFocusRef.current)?.focus();
  }, [focusTarget, fallbackFocusRef]);
  const focusTo = (to: Target) => {
    gen.current += 1;
    setFocusTarget({ gen: gen.current, to });
  };
  const show = (heading: string, body: ReactNode) => {
    setFieldErrors({});
    gen.current += 1;
    setNotice({ gen: gen.current, from: shownGen.current, heading, body });
    setFocusTarget({ gen: gen.current, to: 'banner' });
  };

  // The served line the row shows: its own Save's answer while that is newer than the committed lines reading (F-2 item 4).
  const current = saved !== null && saved.asOf > linesAsOf ? saved.line : line;
  const served: Record<LineBox, string> = { quantity: renderQuantity(current.quantity), unit_price: current.unit_price };
  const value = (f: LineBox) => typed[f] ?? served[f];
  const changes: SalesLineChange = {};
  for (const f of BOXES) if (value(f) !== served[f]) changes[f] = value(f);
  const nothing = Object.keys(changes).length === 0;
  const n = current.line_number;
  // S-5a: silent while its Save is in flight (the page's one-write-at-a-time block refuses the Confirm press then).
  const dirty = !nothing && !busy;
  const lineId = line.id;
  useLayoutEffect(() => {
    onDirtyChange?.(lineId, dirty);
  }, [lineId, dirty, onDirtyChange]);
  useLayoutEffect(() => () => onDirtyChange?.(lineId, false), [lineId, onDirtyChange]);

  const type = (f: LineBox, v: string) => {
    setTyped((cur) => ({ ...cur, [f]: v }));
    setFieldErrors((cur) => {
      const next = { ...cur };
      delete next[f];
      return next;
    });
  };

  const settle = (r: SaveSalesLineResult, sent: SalesLineChange) => {
    switch (r.kind) {
      case 'saved': {
        flushSync(() => {
          setSaved({ line: r.line, asOf: r.asOf });
          setTyped((cur) => {
            const next = { ...cur };
            for (const f of BOXES) if (sent[f] !== undefined && next[f] === sent[f]) delete next[f];
            return next;
          });
          setFieldErrors({});
          setNotice(null);
        });
        const target = saveRef.current;
        (target !== null && target.isConnected ? target : fallbackFocusRef.current)?.focus();
        announce(r.orderStale ? EDIT_SALES_LINE.savedListStale(r.line.line_number) : EDIT_SALES_LINE.saved(r.line.line_number));
        return;
      }
      case 'invalid': {
        const errors = boxErrors(r.fields);
        if (r.formErrors) {
          show(
            NOT_SAVED,
            <>
              <p>{REFUSED_WITHOUT_MESSAGE}</p>
              <p key="mixed">{MIXED_FIELDS_TOO}</p>
            </>,
          );
          setFieldErrors(errors);
          return;
        }
        setFieldErrors(errors);
        setNotice(null);
        const first = BOXES.find((f) => errors[f] !== undefined);
        if (first) focusTo(first);
        return;
      }
      case 'line-changed':
        show(NOT_SAVED, EDIT_SALES_LINE.lineChanged(n));
        return;
      case 'line-gone':
        onGone(EDIT_SALES_LINE.lineGone(n, r.restorable));
        return;
      case 'no-longer-draft':
        onRefusedStale(SALES_ORDER_PAGE.noLongerDraft(r.order.order_number, r.order.status));
        return;
      case 'deleted-elsewhere':
        onRefusedStale(SALES_ORDER_PAGE.deletedElsewhere(r.order.order_number));
        return;
      case 'changed-since-loaded':
        show(NOT_SAVED, SALES_ORDER_PAGE.changedSinceLoaded(orderNumber));
        return;
      case 'refused':
        show(NOT_SAVED, r.message ?? REFUSED_WITHOUT_MESSAGE);
        return;
      case 'forbidden': {
        const label = (editCode !== null ? PERMISSION_LABELS[editCode]?.label : undefined) ?? '';
        show(
          NOT_SAVED,
          <p>
            {SALES_FORBIDDEN.before}
            <em>{label}</em>
            {SALES_FORBIDDEN.after}
          </p>,
        );
        return;
      }
      case 'unreachable':
        show(COULD_NOT_REACH, EDIT_SALES_LINE.interrupted(n));
        return;
      case 'server-error':
        show(WENT_WRONG, EDIT_SALES_LINE.interrupted(n));
        return;
      case 'session-ended':
        return;
    }
  };

  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (nothing) return;
    // Client refusals (Add's sentences; no request): an emptied box.
    const missing: FieldErrors<LineBox> = {};
    if (changes.quantity === '') missing.quantity = ADD_SALES_LINE.quantityRequired;
    if (changes.unit_price === '') missing.unit_price = ADD_SALES_LINE.unitPriceRequired;
    const first = BOXES.find((f) => missing[f] !== undefined);
    if (first !== undefined) {
      setNotice(null);
      setFieldErrors(missing);
      focusTo(first);
      return;
    }
    if (!lineWrites.begin()) return;
    const sent = changes;
    let r: SaveSalesLineResult;
    try {
      announce('');
      setBusy(true);
      try {
        r = await save(current, sent);
      } catch {
        r = { kind: 'unreachable' };
      }
    } finally {
      lineWrites.end();
    }
    setBusy(false);
    settle(r, sent);
  };

  return (
    <>
      <tr>
        <td>{n}</td>
        <td>{item}</td>
        <td data-number>
          <TextField
            ref={quantityRef}
            id={`${base}-quantity`}
            name="quantity"
            label={ADD_SALES_LINE.quantity}
            aria-label={EDIT_SALES_LINE.quantityName(n)}
            form={formId}
            hint={ADD_SALES_LINE.quantityHint}
            error={fieldErrors.quantity}
            value={value('quantity')}
            onChange={(e) => type('quantity', e.target.value)}
            inputMode="decimal"
            autoComplete="off"
            spellCheck={false}
            suffix={{ shown: unit, spoken: unitSuffixSpoken(unit) }}
          />
        </td>
        <td data-number>
          <TextField
            ref={priceRef}
            id={`${base}-unit-price`}
            name="unit_price"
            label={ADD_SALES_LINE.unitPrice(currency)}
            aria-label={EDIT_SALES_LINE.unitPriceName(n)}
            form={formId}
            hint={ADD_SALES_LINE.unitPriceHint}
            error={fieldErrors.unit_price}
            value={value('unit_price')}
            onChange={(e) => type('unit_price', e.target.value)}
            inputMode="decimal"
            autoComplete="off"
            spellCheck={false}
            suffix={{ shown: ADD_SALES_LINE.perUnit(unit), spoken: `${unitPerSpoken(unit)}.` }}
          />
        </td>
        <td>
          <form id={formId} method="post" noValidate onSubmit={(e) => void onSubmit(e)}>
            <Button ref={saveRef} type="submit" size="sm" variant="primary" aria-label={EDIT_SALES_LINE.saveName(n)} loading={busy} unavailableReason={nothing && !busy ? SALES_ORDER_PAGE.saveNothing : undefined}>
              {EDIT_SALES_LINE.save}
            </Button>
          </form>
          {remove !== null ? (
            <Button type="button" size="sm" variant="secondary" aria-label={DELETE_SALES_LINE.deleteName(n)} loading={remove.busy} onClick={remove.onPress}>
              {DELETE_SALES_LINE.action}
            </Button>
          ) : null}
        </td>
      </tr>
      {notice !== null && notice.from === linesGen ? (
        <tr>
          <td colSpan={columns}>
            <Banner key={notice.gen} tone="danger" heading={notice.heading} ref={bannerRef}>
              {typeof notice.body === 'string' ? <p>{notice.body}</p> : notice.body}
            </Banner>
          </td>
        </tr>
      ) : null}
    </>
  );
}
