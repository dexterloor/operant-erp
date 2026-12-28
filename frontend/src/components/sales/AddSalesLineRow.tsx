'use client';

import { useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { Banner } from '@/components/ui/Banner';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { TextField } from '@/components/ui/TextField';
import { COULD_NOT_REACH, MIXED_FIELDS_TOO, NOT_ADDED, REFUSED_WITHOUT_MESSAGE, WENT_WRONG } from '@/copy/headings';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { ADD_SALES_LINE, SALES_FORBIDDEN, SALES_ITEM_CHOICES, SALES_ORDER_PAGE } from '@/copy/sales';
import { unitPerSpoken, unitSuffixSpoken } from '@/copy/units';
import type { SalesItemChoice } from '@/lib/api/sales';
import type { FieldErrors } from '@/lib/results';
import type { SalesItemChoicesLoad } from '@/lib/sales/orders';
import type { AddLineState, AddSalesLineAction, AddSalesLineResult, LineBox, RefusedLineBox } from '@/lib/sales/results';
import styles from './Sales.module.css';

/**
 * What the new line row holds that must outlive it, kept by the lines section (as the edit rows' typed text is): a failed lines
 * reading removes the whole table, and the row comes back with the next good one. `interrupted` (S-5a A-5): the last Add's
 * answer was lost, until the row's next answer or an entry change (never the banner's visibility). `earlierAdded` (S-5a A-4): an
 * earlier-added answer: the entries stay but are on the order, until one changes. `warning`: what must be read before Add line is
 * pressed again, after a lost answer or an earlier-added one whose lines can't be read. It stays with the entries through a
 * failed lines reading and the Retry after it (the section shows it while there is no row); `onceRead` is what it says from then.
 */
export interface NewSalesLineHeld {
  readonly chosen: SalesItemChoice | null;
  readonly quantity: string;
  readonly unitPrice: string;
  readonly interrupted: boolean;
  readonly earlierAdded: boolean;
  readonly warning: { readonly gen: number; readonly heading: string; readonly message: string; readonly onceRead: string } | null;
}
export const NOTHING_HELD: NewSalesLineHeld = { chosen: null, quantity: '', unitPrice: '', interrupted: false, earlierAdded: false, warning: null };
const sameLine = (a: NewSalesLineHeld, b: NewSalesLineHeld) => a.chosen?.id === b.chosen?.id && a.quantity === b.quantity && a.unitPrice === b.unitPrice;
/**
 * What the new line says to the page's Confirm order (S-5a F-3 with A-4, A-5): `'interrupted'` from a lost Add answer until the
 * row's next answer or an entry change; `'entries'` while an item is chosen or a box holds text, except after an earlier-added
 * answer until an entry changes; `'empty'` otherwise.
 */
export const addLineStateOf = (h: NewSalesLineHeld): AddLineState => (h.interrupted ? 'interrupted' : h.earlierAdded ? 'empty' : h.chosen !== null || h.quantity !== '' || h.unitPrice !== '' ? 'entries' : 'empty');

type AddField = 'item' | LineBox;
const BOXES: readonly LineBox[] = ['quantity', 'unit_price'];

export interface AddSalesLineRowProps {
  /** The order's number (key 53's changed-since sentence) and currency (the Unit price label's). */
  orderNumber: string;
  currency: string;
  /** The entries, held by the lines section, and their updater. */
  held: NewSalesLineHeld;
  setHeld: (update: (cur: NewSalesLineHeld) => NewSalesLineHeld) => void;
  /** The held warning's heading, wherever it is drawn: here, or in the section while there is no row. */
  warningRef: RefObject<HTMLHeadingElement | null>;
  add: AddSalesLineAction;
  /** Reads the first page of live items for the choice dialog (the page supplies it, under `reread`). */
  readItems: () => Promise<SalesItemChoicesLoad>;
  /** The paged item list for one read's answer (the section builds `ItemChoiceList`; props-only). Rendered inside the dialog. */
  itemList: (load: SalesItemChoicesLoad, onChoose: (item: SalesItemChoice) => void) => ReactNode;
  /** `gateCode('CreateSalesOrderLine')`, for the lost-permission sentence's label. */
  addCode: string | null;
  /** The table's column count: the row's sentence row spans it. */
  columns: number;
  /** Writes the page's status region. */
  announce: (text: string) => void;
  /** The Lines heading: focus goes there when the row's focus target is gone after an answer (F-2 item 12). */
  fallbackFocusRef: RefObject<HTMLElement | null>;
  /** A refusal whose re-read found the order no longer a live draft (the page's banner, **Not added**). */
  onRefusedStale: (message: string) => void;
  /** The lines generation on screen: a refusal banner goes when a newer reading of the lines is shown. */
  linesGen: number;
  /** One line write at a time in the lines section (F-2 item 5). */
  lineWrites: { begin: () => boolean; end: () => void };
}

interface Notice {
  gen: number;
  from: number;
  heading: string;
  body: ReactNode;
}
type Target = 'banner' | 'choose' | 'change' | 'submit' | LineBox;
/** Where focus goes when the choice dialog opens on an answer: its search box, its Retry, or Go back (the S-3 `focusFor`). */
const focusFor = (l: SalesItemChoicesLoad): 'search' | 'retry' | 'dismiss' => (l.kind === 'ok' ? 'search' : l.kind === 'forbidden' ? 'dismiss' : 'retry');

/** A 422's boxes, in the words of keys 57/58 (never the served text). */
const boxErrors = (fields: readonly RefusedLineBox[]): FieldErrors<AddField> => {
  const out: FieldErrors<AddField> = {};
  for (const f of fields) out[f.field] = f.field === 'quantity' ? ADD_SALES_LINE.quantityInvalid : f.code === 'total' ? ADD_SALES_LINE.totalTooLarge : ADD_SALES_LINE.unitPriceInvalid;
  return out;
};

/**
 * The draft sales order's new line row, the table's last row (sales S-4b1; s4b-fe-lead-confirms.md Revision 1 — FINAL F-2
 * item 12; s4b-ux-copy.md Revision 1 — FINAL F-3 keys 56–59, 59b; the purchasing `AddLineRow` shape; b4-architecture.md
 * R10-6), props-only, named *New line*. Cells: (no number) · **Item** — *Choose an item*, which opens the item dialog; once
 * chosen `{sku} — {name}` and *Change* · **Quantity** (the chosen item's unit code beside it) · **Unit price ({currency})**
 * (`per {code}` beside it) · **Add line**, in the row's `<form method="post">` in the last cell; the boxes join it by `form`.
 * The dialog is rendered in the Item cell, never inside the form (a submit inside its list must not reach Add line).
 *
 * Nothing is sent without an item or with an empty box (their sentences, the first focused); the boxes are sent as typed.
 * The held key is the page's (`add` closes over it): edited entries keep it. After `added` the row empties and its *Choose
 * an item* takes focus (the Lines heading when the row is gone and the focus with it), then the region speaks; entries changed
 * since the press are another line, so they stay, and so does the focus. After `earlier-added` the entries stay,
 * focus stays on Add line (the heading when the row is gone), and the region speaks key 59b. `item-gone` keeps the choice,
 * `itemGone` beside Item, focus on Change. Every other refusal and failure shows under **Not added** in a row below, focused,
 * the entries kept; the order kinds go to the page. A lost answer's warning is held with the entries (`NewSalesLineHeld.warning`). The unit the dialog showed is the suffixes' only (never the page's units).
 */
export function AddSalesLineRow({ orderNumber, currency, held, setHeld, warningRef, add, readItems, itemList, addCode, columns, announce, fallbackFocusRef, onRefusedStale, linesGen, lineWrites }: AddSalesLineRowProps) {
  const base = useId();
  const formId = `${base}-form`;
  const itemErrorId = `${base}-item-error`;
  const { chosen, quantity, unitPrice } = held;
  const [fieldErrors, setFieldErrors] = useState<FieldErrors<AddField>>({});
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState(false);
  const [dialog, setDialog] = useState<{ gen: number; load: SalesItemChoicesLoad } | null>(null);
  const [focusTarget, setFocusTarget] = useState<{ gen: number; to: Target } | null>(null);
  const gen = useRef(0);
  // The dialog's generation guard (F-2 item 13): an open whose read answers after a newer open, a close or a cleared row is dropped.
  const reads = useRef(0);
  const bannerRef = useRef<HTMLHeadingElement>(null);
  const chooseRef = useRef<HTMLButtonElement>(null);
  const changeRef = useRef<HTMLButtonElement>(null);
  const submitRef = useRef<HTMLButtonElement>(null);
  const quantityRef = useRef<HTMLInputElement>(null);
  const priceRef = useRef<HTMLInputElement>(null);
  const choicesRef = useRef<HTMLDivElement>(null);
  const dismissRef = useRef<HTMLButtonElement>(null);
  const firstFocus = useRef<'search' | 'retry' | 'dismiss' | null>(null);
  const initialFocus = useMemo<RefObject<HTMLElement | null>>(
    () => ({
      get current() {
        const to = firstFocus.current;
        if (to === null) return null;
        if (to === 'dismiss') return dismissRef.current;
        return to === 'search' ? (choicesRef.current?.querySelector<HTMLElement>('input[type="search"]') ?? null) : (choicesRef.current?.querySelector<HTMLElement>('button') ?? null);
      },
    }),
    [],
  );
  const shownGen = useRef(linesGen);
  useLayoutEffect(() => {
    shownGen.current = linesGen;
  }, [linesGen]);
  // The entries held now, read after an awaited Add (the person may have changed them since).
  const heldNow = useRef(held);
  useLayoutEffect(() => {
    heldNow.current = held;
  }, [held]);

  useLayoutEffect(() => {
    if (focusTarget === null) return;
    const to = focusTarget.to;
    const ref = to === 'banner' ? bannerRef : to === 'choose' ? chooseRef : to === 'change' ? changeRef : to === 'submit' ? submitRef : to === 'quantity' ? quantityRef : priceRef;
    const target = ref.current;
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

  // A lost answer. The row it was pressed in may be gone, or back again: the warning is held with the entries, and takes the
  // focus wherever it is drawn.
  const warn = (heading: string, message: string) => {
    flushSync(() => {
      setFieldErrors({});
      setNotice(null);
      setHeld((cur) => ({ ...cur, warning: { gen: (cur.warning?.gen ?? 0) + 1, heading, message, onceRead: message } }));
    });
    (warningRef.current ?? fallbackFocusRef.current)?.focus();
  };

  /** Choose an item / Change: read the first page of live items, then open the dialog over whatever answered. */
  const openChoices = async () => {
    if (opening || dialog !== null) return;
    // UX key 56 itemGone (the S-3 key 52b shape): a new choice OR Change drops the item's sentence; the choice itself stays.
    if (chosen !== null)
      setFieldErrors((cur) => {
        const next = { ...cur };
        delete next.item;
        return next;
      });
    setOpening(true);
    const mine = ++reads.current;
    let r: SalesItemChoicesLoad;
    try {
      r = await readItems();
    } catch {
      r = { kind: 'unreachable' };
    }
    if (mine !== reads.current) return;
    setOpening(false);
    if (r.kind === 'session-ended') return;
    firstFocus.current = focusFor(r);
    setDialog({ gen: mine, load: r });
  };
  const closeChoices = () => {
    reads.current += 1;
    setDialog(null);
    focusTo(chosen === null ? 'choose' : 'change');
  };
  // Functional updates only: handed to the list during render, it reads no ref.
  const choose = (item: SalesItemChoice) => {
    setDialog(null);
    setHeld((cur) => ({ ...cur, chosen: item, interrupted: false, earlierAdded: false, warning: null }));
    setNotice(null);
    setFieldErrors((cur) => {
      const next = { ...cur };
      delete next.item;
      return next;
    });
    setFocusTarget((cur) => ({ gen: (cur?.gen ?? 0) + 1, to: 'quantity' }));
  };

  const settle = (r: AddSalesLineResult, sku: string, sent: NewSalesLineHeld) => {
    // S-5a: every answer ends the interrupted state; only a lost one starts it again, only earlier-added sets its own flag.
    setHeld((cur) => ({ ...cur, interrupted: r.kind === 'unreachable' || r.kind === 'server-error', earlierAdded: r.kind === 'earlier-added', warning: null }));
    switch (r.kind) {
      case 'added': {
        // FE-D1: commit the emptied row, focus its Choose an item (else, when the focus went with the row, the Lines heading),
        // then speak once. Entries changed since the press are kept, and the focus stays where the person is working.
        const here = submitRef.current !== null;
        const changed = here && !sameLine(heldNow.current, sent);
        if (!changed) reads.current += 1;
        flushSync(() => {
          setHeld((cur) => (sameLine(cur, sent) ? NOTHING_HELD : cur));
          setFieldErrors({});
          setNotice(null);
          if (changed) return;
          setOpening(false);
          setDialog(null);
        });
        const at = document.activeElement;
        if (here) {
          if (!changed) chooseRef.current?.focus();
        } else if (at === null || at === document.body || !at.isConnected) fallbackFocusRef.current?.focus();
        announce(r.listStale ? ADD_SALES_LINE.afterListStale(r.lineNumber, r.sku) : ADD_SALES_LINE.after(r.lineNumber, r.sku));
        return;
      }
      case 'earlier-added': {
        // Key 59b: the entries stay; focus stays on Add line (the heading when the failed lines removed the row); status region.
        setNotice(null);
        setFieldErrors({});
        const target = submitRef.current;
        (target !== null && target.isConnected ? target : fallbackFocusRef.current)?.focus();
        // The next press would add a second line, so with lines that can't be read the sentence is shown as well as spoken.
        if (r.listStale) setHeld((cur) => ({ ...cur, warning: { gen: (cur.warning?.gen ?? 0) + 1, heading: NOT_ADDED, message: ADD_SALES_LINE.earlierAddedReload, onceRead: ADD_SALES_LINE.earlierAdded } }));
        announce(r.listStale ? ADD_SALES_LINE.earlierAddedReload : ADD_SALES_LINE.earlierAdded);
        return;
      }
      case 'item-gone':
        setNotice(null);
        setFieldErrors({ item: ADD_SALES_LINE.itemGone });
        focusTo('change');
        return;
      case 'invalid': {
        const errors = boxErrors(r.fields);
        if (r.formErrors) {
          show(
            NOT_ADDED,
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
      case 'no-longer-draft':
        onRefusedStale(SALES_ORDER_PAGE.noLongerDraft(r.order.order_number, r.order.status));
        return;
      case 'deleted-elsewhere':
        onRefusedStale(SALES_ORDER_PAGE.deletedElsewhere(r.order.order_number));
        return;
      case 'changed-since-loaded':
        show(NOT_ADDED, SALES_ORDER_PAGE.changedSinceLoaded(orderNumber));
        return;
      case 'refused':
        show(NOT_ADDED, r.message ?? REFUSED_WITHOUT_MESSAGE);
        return;
      case 'forbidden': {
        const label = (addCode !== null ? PERMISSION_LABELS[addCode]?.label : undefined) ?? '';
        show(
          NOT_ADDED,
          <p>
            {SALES_FORBIDDEN.before}
            <em>{label}</em>
            {SALES_FORBIDDEN.after}
          </p>,
        );
        return;
      }
      case 'unreachable':
        warn(COULD_NOT_REACH, ADD_SALES_LINE.interrupted(sku));
        return;
      case 'server-error':
        warn(WENT_WRONG, ADD_SALES_LINE.interrupted(sku));
        return;
      case 'session-ended':
        return;
    }
  };

  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    // Client refusals (no request): with nothing chosen only the item's sentence; else the empty boxes'.
    if (chosen === null) {
      setNotice(null);
      setHeld((cur) => ({ ...cur, warning: null }));
      setFieldErrors({ item: ADD_SALES_LINE.itemRequired });
      focusTo('choose');
      return;
    }
    const missing: FieldErrors<AddField> = {};
    if (quantity === '') missing.quantity = ADD_SALES_LINE.quantityRequired;
    if (unitPrice === '') missing.unit_price = ADD_SALES_LINE.unitPriceRequired;
    const first = BOXES.find((f) => missing[f] !== undefined);
    if (first !== undefined) {
      setNotice(null);
      setHeld((cur) => ({ ...cur, warning: null }));
      setFieldErrors(missing);
      focusTo(first);
      return;
    }
    if (!lineWrites.begin()) return;
    const item = chosen;
    const sent = held;
    let r: AddSalesLineResult;
    try {
      announce('');
      setBusy(true);
      try {
        r = await add({ inventory_item_id: item.id, quantity, unit_price: unitPrice });
      } catch {
        r = { kind: 'unreachable' };
      }
    } finally {
      lineWrites.end();
    }
    setBusy(false);
    settle(r, item.sku, sent);
  };

  const unit = chosen?.unit_of_measure_code ?? null;
  const itemError = fieldErrors.item;
  return (
    <>
      <tr aria-label={ADD_SALES_LINE.rowName}>
        <td />
        <td>
          {chosen === null ? (
            <Button ref={chooseRef} size="sm" loading={opening} aria-label={ADD_SALES_LINE.chooseItemName} aria-describedby={itemError ? itemErrorId : undefined} onClick={() => void openChoices()}>
              {ADD_SALES_LINE.chooseItem}
            </Button>
          ) : (
            <>
              <span>{ADD_SALES_LINE.chosenItem(chosen.sku, chosen.name)}</span>{' '}
              <Button ref={changeRef} size="sm" loading={opening} aria-label={ADD_SALES_LINE.changeName} aria-describedby={itemError ? itemErrorId : undefined} onClick={() => void openChoices()}>
                {ADD_SALES_LINE.change}
              </Button>
            </>
          )}
          {itemError ? (
            <p id={itemErrorId} className={styles.error}>
              {itemError}
            </p>
          ) : null}
          {dialog !== null ? (
            <Dialog
              open
              onOpenChange={(open) => {
                if (!open) closeChoices();
              }}
              title={SALES_ITEM_CHOICES.title}
              description={null}
              initialFocusRef={initialFocus}
              fallbackFocusRef={chosen === null ? chooseRef : changeRef}
            >
              <div ref={choicesRef} className={styles.choices}>
                {itemList(dialog.load, choose)}
              </div>
              <Button ref={dismissRef} onClick={closeChoices}>
                {SALES_ITEM_CHOICES.dismiss}
              </Button>
            </Dialog>
          ) : null}
        </td>
        <td data-number>
          <TextField
            ref={quantityRef}
            id={`${base}-quantity`}
            name="quantity"
            label={ADD_SALES_LINE.quantity}
            aria-label={ADD_SALES_LINE.quantityName}
            form={formId}
            hint={ADD_SALES_LINE.quantityHint}
            error={fieldErrors.quantity}
            value={quantity}
            onChange={(e) => {
              const typed = e.target.value;
              setHeld((cur) => ({ ...cur, quantity: typed, interrupted: false, earlierAdded: false }));
            }}
            inputMode="decimal"
            autoComplete="off"
            spellCheck={false}
            suffix={unit !== null ? { shown: unit, spoken: unitSuffixSpoken(unit) } : { shown: '', spoken: '' }}
          />
        </td>
        <td data-number>
          <TextField
            ref={priceRef}
            id={`${base}-unit-price`}
            name="unit_price"
            label={ADD_SALES_LINE.unitPrice(currency)}
            aria-label={ADD_SALES_LINE.unitPriceName}
            form={formId}
            hint={ADD_SALES_LINE.unitPriceHint}
            error={fieldErrors.unit_price}
            value={unitPrice}
            onChange={(e) => {
              const typed = e.target.value;
              setHeld((cur) => ({ ...cur, unitPrice: typed, interrupted: false, earlierAdded: false }));
            }}
            inputMode="decimal"
            autoComplete="off"
            spellCheck={false}
            suffix={unit !== null ? { shown: ADD_SALES_LINE.perUnit(unit), spoken: `${unitPerSpoken(unit)}.` } : { shown: ' ', spoken: '' }}
          />
        </td>
        <td>
          <form id={formId} method="post" noValidate onSubmit={(e) => void onSubmit(e)}>
            <Button ref={submitRef} type="submit" size="sm" variant="primary" loading={busy}>
              {ADD_SALES_LINE.submit}
            </Button>
          </form>
        </td>
      </tr>
      {held.warning !== null ? (
        <tr>
          <td colSpan={columns}>
            <Banner key={`warning-${held.warning.gen}`} tone="danger" heading={held.warning.heading} ref={warningRef}>
              <p>{held.warning.message}</p>
            </Banner>
          </td>
        </tr>
      ) : null}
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
