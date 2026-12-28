'use client';

import { useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { RegionError } from '@/components/states/PageStates';
import { Banner } from '@/components/ui/Banner';
import { Button } from '@/components/ui/Button';
import { SelectField } from '@/components/ui/SelectField';
import { TextField } from '@/components/ui/TextField';
import { COULD_NOT_REACH, MIXED_FIELDS_TOO, NOT_ADDED, REFUSED_WITHOUT_MESSAGE, WENT_WRONG } from '@/copy/headings';
import { unitPerSpoken, unitSuffixSpoken } from '@/copy/units';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { ADD_LINE, EDIT_LINE, PURCHASE_ORDER_PAGE, PURCHASING_FORBIDDEN } from '@/copy/purchasing';
import { PAGE_STATES } from '@/copy/shell';
import type { PurchaseOrder } from '@/lib/api/purchasing';
import { marksAnyField } from '@/lib/forms/fieldErrors';
import type { CatalogueChoicesLoad } from '@/lib/purchasing/load';
import { ADD_LINE_FIELDS, type AddLineAction, type AddLineField, type AddLineResult, type NewLineState } from '@/lib/purchasing/results';
import type { FieldErrors } from '@/lib/results';
import styles from './Purchasing.module.css';

/**
 * What the new line row holds that must outlive it, kept by the lines section (as `EditLineRow`'s `typed` is): a failed lines
 * reading removes the whole table, and the row comes back with the next good one. `catalogue` is the list the item was chosen
 * from, or the last list with entries the row read itself; null = the page's own. `lost`: the last Add's answer was lost, so
 * the line may be on the order already. The warning stays with the text through a failed lines reading and the Retry after it
 * (the section shows it while there is no row), so a second press is never made without it. Every unanswered
 * line is named, not the last alone. `unsureOf`: every line such an Add sent, kept after the warning goes: while the row holds one
 * of them, nobody can say it isn't on the order.
 */
export interface NewLineHeld {
  readonly itemId: string;
  readonly quantity: string;
  readonly unitCost: string;
  readonly catalogue: CatalogueChoicesLoad | null;
  readonly lost: { readonly gen: number; readonly heading: string; readonly lines: readonly (TypedLine & { readonly sku: string })[] } | null;
  readonly unsureOf: readonly TypedLine[];
}
type TypedLine = Pick<NewLineHeld, 'itemId' | 'quantity' | 'unitCost'>;
export const NOTHING_HELD: NewLineHeld = { itemId: '', quantity: '', unitCost: '', catalogue: null, lost: null, unsureOf: [] };
const sameLine = (a: TypedLine, b: TypedLine) => a.itemId === b.itemId && a.quantity === b.quantity && a.unitCost === b.unitCost;
const without = <T extends TypedLine>(lines: readonly T[], sent: TypedLine): readonly T[] => lines.filter((l) => !sameLine(l, sent));
/** The lost-answer warning's sentences: one for each item, however many of its Adds went unanswered. */
export const lostSentences = (lost: NonNullable<NewLineHeld['lost']>, linesHidden = false): string[] => [...new Set(lost.lines.map((l) => (linesHidden ? ADD_LINE.interruptedHidden(l.sku) : ADD_LINE.interrupted(l.sku))))];
/** Nothing is typed or chosen in the row. */
export const isEmptied = (held: NewLineHeld): boolean => sameLine(held, NOTHING_HELD);
/** What the Approve dialog says about the row (`NewLineState`). */
export function newLineState(held: NewLineHeld): NewLineState {
  const typed = !isEmptied(held);
  const sentAlready = held.unsureOf.some((l) => sameLine(held, l));
  const unsure = held.lost !== null || (typed && sentAlready);
  const unadded = typed && !sentAlready;
  return unsure ? (unadded ? 'unsure-and-unadded' : 'unsure') : unadded ? 'unadded' : 'empty';
}

export interface AddLineRowProps {
  /** The served order (a live draft): its supplier's name, its currency (the cost's) and its number (D-2's sentence). */
  order: PurchaseOrder;
  /** The order's supplier's catalogue, read on the server for the first render (a failure shows the row's own Retry). */
  catalogue: CatalogueChoicesLoad;
  /** The row's Retry, and its one re-read after L1 / H-2: the catalogue over the browser transport. */
  reloadCatalogue: () => Promise<CatalogueChoicesLoad>;
  /** The typed line, held by the lines section, and its updater. */
  held: NewLineHeld;
  setHeld: (update: (cur: NewLineHeld) => NewLineHeld) => void;
  /** The heading of the lost-answer warning, wherever it is drawn: in this row's sentence row, or in the section while there is no row. */
  lostRef: RefObject<HTMLHeadingElement | null>;
  add: AddLineAction;
  /** `gateCode('CreatePurchaseOrderLine')`, for the lost-permission sentence's label (PURCHASING_FORBIDDEN). */
  addCode: string | null;
  /** `gateCode('ListSupplierProducts')`, for the lost-permission sentence when the row's catalogue read is answered 403. */
  catalogueViewCode: string | null;
  /** *Open {supplier}* for a GetSupplier holder (the page builds the link), else null: shown with `emptyCatalogue` and `everyItemArchived` only. */
  supplierLink: ReactNode | null;
  /** The table's column count: the row's single-cell states and its sentence row span it. */
  columns: number;
  /** Writes the page's status region (`after` / `afterListStale`, once per press, after the re-read). */
  announce: (text: string) => void;
  /** The lines section's heading: focus goes there when the row is gone after an answer (the lines could not be read). */
  fallbackFocusRef: RefObject<HTMLElement | null>;
  /**
   * A refused Add whose re-read found the order no longer an editable draft (deleted elsewhere: P8's sentence; approved or
   * cancelled elsewhere: UX D-2's `noLongerDraft`). The page is read-only by then (this row is gone), so it shows the
   * sentence under **Not added**.
   */
  onRefusedStale: (message: string) => void;
  /** The lines generation on screen: a refusal banner goes when a newer reading of the lines is shown (po-5-red.md L-1). */
  linesGen: number;
  /**
   * One line write at a time across the page (po-5-red.md L-3; po-5-red-2.md D-18 — the rule's ONE home): `begin()` is
   * false while a Delete, a Restore line or a line Save is in flight, and the press then sends nothing; `end()` after the
   * answer.
   */
  lineWrites: { begin: () => boolean; end: () => void };
}

interface Notice {
  gen: number;
  from: number;
  heading: string;
  body: ReactNode;
}
type Target = 'banner' | AddLineField;

/**
 * The lines table's new line row (purchase-orders-plan.md §2.3 "Add", Revision 1 R1-5 PO-5, Revision 1a per-row names;
 * final RED H-2; UX R1-B `ADD_LINE`, R1a-1 row 5; PO D-7), props-only. IA §4.1: an empty row at the bottom of the table,
 * named *New line*: **Item** — a select over the supplier's catalogue entries in served order, less those whose item is archived, `{sku} — {name}`,
 * no preselection; **Quantity** — the chosen entry's unit code beside it (spoken as the unit's plural, the shipped R1-C
 * suffix rule); **Unit** — the chosen entry's code, empty until one is chosen (PO-4b, po-4b-ux-unit.md); **Unit cost ({the
 * order's currency})** — `per {code}` beside it once an entry is chosen (PO-4b, the edit rows' suffix) — prefilled with the entry's served cost, untrimmed, only when the
 * entry's currency is the order's (D-7), otherwise empty and required; **Add line**. The row is a `form`-attribute form
 * (plan M-9): its `<form method="post">` sits in the last cell around Add line, and the three fields join it with the `form`
 * attribute, so Enter in Quantity or Unit cost sends this row and no other (G-F2 holds: the form posts, to its own page).
 *
 * Nothing is sent without an item (only its sentence is shown, Item focused) or with an empty quantity or cost (their
 * sentences, the first focused); the text is sent as typed. After `added` the row empties — unless it holds another line by
 * then, which stays — its Item takes focus, and the page's region says *"Line {n} added: {sku}."* — or, when the re-read failed, the same with *"…may be out of date."*: one
 * sentence, chosen after the re-read, never corrected later. A 422's sentences go beside their fields (the first focused);
 * after H-2's violation (an item archived or not in this workspace) the catalogue is also read again. L1 shows
 * the server's sentence under **Not added** and the catalogue is read again; a choice it no longer lists is cleared. Every
 * other refusal and failure shows under **Not added**, focused, the row kept (until a newer reading of the lines is shown); the
 * stale ones go to the page. What is typed is held by the lines section (`held`), so a failed lines reading, which removes the
 * row, drops none of it. A press while a Delete is in flight sends nothing (one line write at a time). An empty
 * catalogue shows `emptyCatalogue`, or `everyItemArchived` when it has only archived items (and *Open {supplier}*), instead of the fields; a failed read, the row's region error with
 * Retry (an `ok` Retry focuses Item; a 403 says which permission is missing, with no Retry). A 401 renders nothing.
 */
export function AddLineRow({ order, catalogue: firstCatalogue, reloadCatalogue, held, setHeld, lostRef, add, addCode, catalogueViewCode, supplierLink, columns, announce, fallbackFocusRef, onRefusedStale, linesGen, lineWrites }: AddLineRowProps) {
  const base = useId();
  const formId = `${base}-form`;
  const { itemId, quantity, unitCost } = held;
  // The page's list as the row first saw it (a refresh of the page does not change it under a choice).
  const [first] = useState(firstCatalogue);
  // This row's own reads of the list: a region error takes focus only after one.
  const [catalogueReads, setCatalogueReads] = useState(0);
  // This row's own last answer when there is nothing in it to choose from. Not held: a returning row starts from the page's list,
  // which may be a newer, good one.
  const [ownRead, setOwnRead] = useState<CatalogueChoicesLoad | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors<AddLineField>>({});
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  const [focusTarget, setFocusTarget] = useState<{ gen: number; to: Target } | null>(null);
  const gen = useRef(0);
  const bannerRef = useRef<HTMLHeadingElement>(null);
  const itemRef = useRef<HTMLSelectElement>(null);
  const quantityRef = useRef<HTMLInputElement>(null);
  const costRef = useRef<HTMLInputElement>(null);
  // The lines generation on screen, read after an awaited write (its own re-read may have committed a newer one).
  const shownGen = useRef(linesGen);
  useLayoutEffect(() => {
    shownGen.current = linesGen;
  }, [linesGen]);
  // The line held now, read after an awaited Add (the person may have typed another since).
  const heldNow = useRef(held);
  useLayoutEffect(() => {
    heldNow.current = held;
  }, [held]);

  // After the commit that renders the sentence or banner (focus never runs ahead of what it lands on).
  useLayoutEffect(() => {
    if (focusTarget === null) return;
    const to = focusTarget.to;
    (to === 'banner' ? bannerRef : to === 'inventory_item_id' ? itemRef : to === 'quantity' ? quantityRef : costRef).current?.focus();
  }, [focusTarget]);
  const focusTo = (to: Target) => {
    gen.current += 1;
    setFocusTarget({ gen: gen.current, to });
  };
  // Every banner clears the field sentences first, so an earlier 422's sentence never stays under a banner about something else.
  const show = (heading: string, body: ReactNode) => {
    setFieldErrors({});
    gen.current += 1;
    setNotice({ gen: gen.current, from: shownGen.current, heading, body });
    setFocusTarget({ gen: gen.current, to: 'banner' });
  };
  // The answer to an Add was lost. The row it was pressed in may be gone, or back again: the warning is held with the text, and
  // takes focus wherever it is drawn. A later refusal says nothing about that Add, so it shows beside the warning. It goes by
  // the section's rule for a newer good reading of the lines, never because of another answer: the same line added again may be on
  // the order twice.
  const showLost = (heading: string, sku: string, sent: TypedLine) => {
    flushSync(() => {
      setFieldErrors({});
      setNotice(null);
      const line: TypedLine = { itemId: sent.itemId, quantity: sent.quantity, unitCost: sent.unitCost };
      setHeld((cur) => ({ ...cur, lost: { gen: (cur.lost?.gen ?? 0) + 1, heading, lines: [...without(cur.lost?.lines ?? [], line), { ...line, sku }] }, unsureOf: [...without(cur.unsureOf, line), line] }));
    });
    lostRef.current?.focus();
  };

  const c = ownRead ?? held.catalogue ?? first;
  const entries = c.kind === 'ok' ? c.entries : [];
  const chosen = entries.find((e) => e.inventory_item.id === itemId) ?? null;
  const prefilled = chosen !== null && chosen.currency_code === order.currency_code;

  /** Choosing an entry (D-7): the cost starts at the entry's served cost when its currency is the order's, else empty. */
  const choose = (id: string) => {
    const e = entries.find((x) => x.inventory_item.id === id);
    const cost = e !== undefined && e.currency_code === order.currency_code ? e.unit_cost : '';
    setHeld((cur) => ({ ...cur, itemId: id, unitCost: cost, catalogue: c }));
    setFieldErrors((cur) => {
      const next = { ...cur };
      delete next.inventory_item_id;
      delete next.unit_cost;
      return next;
    });
  };

  /** What the row says instead of its fields when the list has nothing to choose from. */
  const nothingToChoose = (r: Extract<CatalogueChoicesLoad, { kind: 'ok' }>) => (r.archivedLeftOut ? ADD_LINE.everyItemArchived(order.supplier.name) : ADD_LINE.emptyCatalogue(order.supplier.name));

  const readCatalogue = async (): Promise<CatalogueChoicesLoad> => {
    try {
      return await reloadCatalogue();
    } catch {
      return { kind: 'unreachable' };
    }
  };

  /**
   * A good list replaces the one shown and clears a choice it no longer lists (its cost with it) — the choice when the answer
   * arrives, never the one Add was pressed with (po-5-red.md L-2). It is held only when it has entries (`ownRead`). With none
   * the fields go: the typed quantity goes with them (nothing on screen could show or add it), the sentence that replaces them is
   * spoken, and a focus that was in them moves to the lines heading.
   */
  const takeCatalogue = (r: Extract<CatalogueChoicesLoad, { kind: 'ok' }>) => {
    const usable = r.entries.length > 0;
    setOwnRead(usable ? null : r);
    setHeld((cur) => ({ ...cur, catalogue: usable ? r : null, ...(r.entries.some((e) => e.inventory_item.id === cur.itemId) ? {} : { itemId: '', unitCost: '' }) }));
    if (usable) return;
    flushSync(() => {
      setHeld((cur) => ({ ...cur, quantity: '' }));
      setFieldErrors({});
    });
    const at = document.activeElement;
    if (at === null || at === document.body || !at.isConnected) fallbackFocusRef.current?.focus();
    announce(nothingToChoose(r));
  };

  const retryCatalogue = async () => {
    setRetrying(true);
    const r = await readCatalogue();
    setRetrying(false);
    if (r.kind === 'session-ended') return;
    setCatalogueReads((n) => n + 1);
    if (r.kind === 'ok') takeCatalogue(r);
    else setOwnRead(r);
    // The pressed Retry leaves with its region; the select that replaces it takes focus (the PO-3 M-2 rule).
    if (r.kind === 'ok' && r.entries.length > 0) focusTo('inventory_item_id');
  };

  /**
   * After L1 or H-2 (plan R1-5 PO-5: "the catalogue re-reads"): one more read (`takeCatalogue`); any answer but `ok`
   * keeps the list shown (nothing on screen becomes false).
   */
  const rereadAfterRefusal = async () => {
    const r = await readCatalogue();
    if (r.kind === 'ok') takeCatalogue(r);
  };

  const settle = (r: AddLineResult, sku: string, sent: NewLineHeld) => {
    switch (r.kind) {
      case 'added': {
        // FE-D1: commit the emptied row, put focus on its Item (else, when the row is gone because the lines could not be
        // read again, on the section's heading), then speak — once, the sentence the re-read decided. Another line typed since
        // the press is kept, and the focus stays where the person is working. The lost Adds' warning stays, also this
        // line's own: this answer says nothing about an earlier press.
        const here = itemRef.current !== null;
        const typedOver = here && !sameLine(heldNow.current, sent);
        flushSync(() => {
          setHeld((cur) => (sameLine(cur, sent) ? { ...cur, itemId: '', quantity: '', unitCost: '', unsureOf: without(cur.unsureOf, sent) } : cur));
          setFieldErrors({});
          setNotice(null);
        });
        const at = document.activeElement;
        if (here) {
          if (!typedOver) itemRef.current?.focus();
        } else if (at === null || at === document.body || !at.isConnected) fallbackFocusRef.current?.focus();
        announce(r.listStale ? ADD_LINE.afterListStale(r.line.line_number, r.line.inventory_item.sku) : ADD_LINE.after(r.line.line_number, r.line.inventory_item.sku));
        return;
      }
      case 'invalid': {
        const errors: FieldErrors<AddLineField> = r.fieldErrors;
        if (r.rereadCatalogue) void rereadAfterRefusal();
        if (r.formErrors.length > 0) {
          show(
            NOT_ADDED,
            <>
              {r.formErrors.map((m, i) => <p key={i}>{m}</p>)}
              {marksAnyField(errors) ? <p key="mixed">{MIXED_FIELDS_TOO}</p> : null}
            </>,
          );
          setFieldErrors(errors);
          return;
        }
        setFieldErrors(errors);
        setNotice(null);
        const first = ADD_LINE_FIELDS.find((f) => errors[f] !== undefined);
        if (first) focusTo(first);
        return;
      }
      case 'not-listed':
        show(NOT_ADDED, r.message !== '' ? r.message : REFUSED_WITHOUT_MESSAGE);
        void rereadAfterRefusal();
        return;
      case 'refused-archived':
        onRefusedStale(r.message !== '' ? r.message : REFUSED_WITHOUT_MESSAGE);
        return;
      case 'no-longer-draft':
        onRefusedStale(PURCHASE_ORDER_PAGE.noLongerDraft(r.order.order_number, r.order.status));
        return;
      case 'changed-since-loaded':
        show(NOT_ADDED, PURCHASE_ORDER_PAGE.changedSinceLoaded(order.order_number));
        return;
      case 'refused':
        show(NOT_ADDED, r.message !== '' ? r.message : REFUSED_WITHOUT_MESSAGE);
        return;
      case 'forbidden': {
        const label = (addCode !== null ? PERMISSION_LABELS[addCode]?.label : undefined) ?? '';
        show(
          NOT_ADDED,
          <p>
            {PURCHASING_FORBIDDEN.before}
            <em>{label}</em>
            {PURCHASING_FORBIDDEN.after}
          </p>,
        );
        return;
      }
      case 'not-found':
        show(NOT_ADDED, PAGE_STATES.notFoundInline);
        return;
      case 'unreachable':
        showLost(COULD_NOT_REACH, sku, sent);
        return;
      case 'server-error':
        showLost(WENT_WRONG, sku, sent);
        return;
      case 'session-ended':
        return;
    }
  };

  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    // po-5-red-2.md D-18 (closed at PO-4b): no `busy` early return here — one line write at a time has ONE home, the page's
    // synchronous `lineWrites.begin()` below, which every line write (Add, Delete, Restore, Save) passes. The Button's
    // `loading` stays as the shared UI rule. A second press while this Add is in flight re-runs the client checks over the
    // same text and is then refused by `begin()`.
    // Client refusals (UX R1-B; no request): with nothing chosen only the item's sentence (the S-5 rule); else the empty ones.
    if (chosen === null) {
      setNotice(null);
      setFieldErrors({ inventory_item_id: ADD_LINE.itemRequired });
      focusTo('inventory_item_id');
      return;
    }
    const missing: FieldErrors<AddLineField> = {};
    if (quantity === '') missing.quantity = ADD_LINE.quantityRequired;
    if (unitCost === '') missing.unit_cost = ADD_LINE.costRequired;
    const first = ADD_LINE_FIELDS.find((f) => missing[f] !== undefined);
    if (first !== undefined) {
      setNotice(null);
      setFieldErrors(missing);
      focusTo(first);
      return;
    }
    if (!lineWrites.begin()) return;
    // 30d2edb: the press empties the page's region, so a second identical sentence is a change and is given again.
    announce('');
    setBusy(true);
    const sent = held;
    let r: AddLineResult;
    try {
      r = await add({ inventory_item_id: chosen.inventory_item.id, quantity, unit_cost: unitCost });
    } catch {
      r = { kind: 'unreachable' };
    }
    setBusy(false);
    lineWrites.end();
    settle(r, chosen.inventory_item.sku, sent);
  };

  if (c.kind === 'session-ended') return null;
  // What stands in for the fields; the banners under them are drawn either way (a refusal or a lost Add stays true without fields).
  let noFields: ReactNode = null;
  if (c.kind !== 'ok' || c.entries.length === 0) {
    noFields = (
      <tr aria-label={ADD_LINE.rowName}>
        <td colSpan={columns}>
          {c.kind === 'ok' ? (
            <>
              <p>{nothingToChoose(c)}</p>
              {supplierLink !== null ? <p>{supplierLink}</p> : null}
            </>
          ) : c.kind === 'forbidden' ? (
            // The read was refused (the catalogue permission lost meanwhile): say so, with no Retry to repeat it.
            <p className={styles.muted}>
              {PURCHASING_FORBIDDEN.before}
              <em>{(catalogueViewCode !== null ? PERMISSION_LABELS[catalogueViewCode]?.label : undefined) ?? ''}</em>
              {PURCHASING_FORBIDDEN.after}
            </p>
          ) : (
            <RegionError key={catalogueReads} heading={c.kind === 'unreachable' ? COULD_NOT_REACH : WENT_WRONG} body={ADD_LINE.catalogueLoadFailed(order.supplier.name)} retrying={retrying} autoFocus={catalogueReads > 0} onRetry={() => void retryCatalogue()} />
          )}
        </td>
      </tr>
    );
  }

  const labels = new Map(entries.map((e) => [e.inventory_item.id, ADD_LINE.itemOption(e.inventory_item.sku, e.inventory_item.name)] as const));
  const unit = chosen?.unit_of_measure_code ?? null;
  return (
    <>
      {noFields ?? (
      <tr aria-label={ADD_LINE.rowName}>
        <td />
        <td>
          <SelectField
            ref={itemRef}
            id={`${base}-item`}
            name="inventory_item_id"
            label={ADD_LINE.item}
            accessibleName={ADD_LINE.itemName}
            form={formId}
            options={entries.map((e) => e.inventory_item.id)}
            labelOf={(id) => labels.get(id) ?? ''}
            prompt={ADD_LINE.itemPlaceholderOption}
            value={itemId}
            onChange={choose}
            hints={c.kind === 'ok' && c.archivedLeftOut ? [ADD_LINE.archivedNote] : []}
            error={fieldErrors.inventory_item_id}
          />
        </td>
        <td data-number>
          <TextField
            ref={quantityRef}
            id={`${base}-quantity`}
            name="quantity"
            label={ADD_LINE.quantity}
            aria-label={ADD_LINE.quantityName}
            form={formId}
            hint={ADD_LINE.quantityHint}
            error={fieldErrors.quantity}
            value={quantity}
            onChange={(e) => {
              const text = e.target.value;
              setHeld((cur) => ({ ...cur, quantity: text }));
            }}
            inputMode="decimal"
            autoComplete="off"
            spellCheck={false}
            suffix={unit !== null ? { shown: unit, spoken: unitSuffixSpoken(unit) } : { shown: '', spoken: '' }}
          />
        </td>
        {/* po-4b-ux-unit.md §2: the chosen entry's unit code, empty until an item is chosen (the Line cell's precedent). */}
        <td>{unit ?? ''}</td>
        <td data-number>
          <TextField
            ref={costRef}
            id={`${base}-unit-cost`}
            name="unit_cost"
            label={ADD_LINE.unitCost(order.currency_code)}
            aria-label={ADD_LINE.unitCostName}
            form={formId}
            hint={ADD_LINE.unitCostHint(prefilled)}
            error={fieldErrors.unit_cost}
            value={unitCost}
            onChange={(e) => {
              const text = e.target.value;
              setHeld((cur) => ({ ...cur, unitCost: text }));
            }}
            inputMode="decimal"
            autoComplete="off"
            spellCheck={false}
            // po-4b-ux-unit.md §2 (UX's recommendation, taken at PO-4b): the edit rows' `per {code}` suffix, from the chosen entry.
            suffix={unit !== null ? { shown: EDIT_LINE.perUnit(unit), spoken: `${unitPerSpoken(unit)}.` } : { shown: ' ', spoken: '' }}
          />
        </td>
        <td>
          <form id={formId} method="post" noValidate onSubmit={(e) => void onSubmit(e)}>
            <Button type="submit" size="sm" variant="primary" loading={busy}>
              {ADD_LINE.submit}
            </Button>
          </form>
        </td>
      </tr>
      )}
      {held.lost !== null ? (
        <tr>
          <td colSpan={columns}>
            <Banner key={`lost-${held.lost.gen}`} tone="danger" heading={held.lost.heading} ref={lostRef}>
              {lostSentences(held.lost).map((m) => <p key={m}>{m}</p>)}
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
