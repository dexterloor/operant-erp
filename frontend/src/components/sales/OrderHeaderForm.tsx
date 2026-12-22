'use client';

import { useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react';
import Link from 'next/link';
import { CircleAlert } from 'lucide-react';
import { RegionError } from '@/components/states/PageStates';
import { Banner } from '@/components/ui/Banner';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { SelectField } from '@/components/ui/SelectField';
import { COULD_NOT_REACH, MIXED_FIELDS_TOO, NOT_SAVED, REFUSED_WITHOUT_MESSAGE, WENT_WRONG } from '@/copy/headings';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { CUSTOMER_CHOICES, NEW_SALES_ORDER, SALES_FORBIDDEN, SALES_ORDER_HEADER, SALES_ORDER_PAGE } from '@/copy/sales';
import { PAGE_STATES } from '@/copy/shell';
import type { SalesCustomerChoice, SalesOrder, UpdateSalesOrderInput } from '@/lib/api/sales';
import { changedFields } from '@/lib/forms/fieldErrors';
import type { SalesCustomerChoicesLoad, SalesShippingAddressesLoad, SalesWarehouseChoicesLoad } from '@/lib/sales/orders';
import { ORDER_HEADER_FIELDS, type OrderHeaderChange, type OrderHeaderField, type SalesOrderSaveAction, type SalesOrderSaveResult } from '@/lib/sales/results';
import type { FieldErrors } from '@/lib/results';
import styles from './Sales.module.css';

export interface OrderHeaderFormProps {
  /** The order as last committed on the page (`GetSalesOrder`), a live draft. A new one resets the editor to it. */
  order: SalesOrder;
  /** The order's customer as the page shows it (`salesCustomerRef(code, name)`; a link for a GetCustomer holder). */
  customer: ReactNode;
  /**
   * The order's warehouse as the read-only page shows it (a link for a GetWarehouse holder): text above the field's own state
   * whenever the warehouses could not be read, so where the order ships from is never hidden (the purchasing `deliverTo` rule).
   */
  warehouse: ReactNode;
  /** The live warehouses, read on the server for the first render; held in state, so refreshed props never replace them (D-10). */
  warehouses: SalesWarehouseChoicesLoad;
  /** The order's customer's shipping addresses, read on the server for the first render (the first `lastOwnAddresses`). */
  addresses: SalesShippingAddressesLoad;
  /** Key 48's tail: the server's decision whether the viewer may add an address on the customer's page (the link). */
  canAddAddress: boolean;
  /** Reads the first page of live customers for the choice dialog (the page supplies it). */
  readCustomers: () => Promise<SalesCustomerChoicesLoad>;
  /**
   * The paged customer list for one read's answer, supplied by the page (props-only). Rendered inside the dialog, a sibling
   * AFTER the form, never inside it, so neither Enter in its search nor any submit event of the list can reach Save.
   */
  customerList: (load: SalesCustomerChoicesLoad, onChoose: (c: SalesCustomerChoice) => void) => ReactNode;
  /** Reads one customer's shipping addresses (browser transport, under the `reread` deadline). */
  readAddresses: (customerId: string) => Promise<SalesShippingAddressesLoad>;
  /** The warehouse field's Retry, and its one re-read after a refusal at `/warehouse_id`. */
  reloadWarehouses: () => Promise<SalesWarehouseChoicesLoad>;
  save: SalesOrderSaveAction;
  /** `gateCode('UpdateSalesOrder')`, for the lost-permission sentence's label (SALES_FORBIDDEN). */
  editCode: string | null;
  /** `gateCode('ListWarehouses')`, for the lost-permission sentence when the warehouses read is answered 403. */
  warehousesViewCode: string | null;
  /** `gateCode('ListCustomerAddresses')`, for the lost-permission sentence when an addresses read is answered 403. */
  addressesViewCode: string | null;
  /** Writes the page's status region (`saved`). */
  announce: (text: string) => void;
  /** The page's `<h1>`: focus goes there after a save. */
  fallbackFocusRef: RefObject<HTMLElement | null>;
  /** Called once per Save answered `saved`, after the message is written. Optional; the order page passes none (S-4b1: no router refresh, the tab title follows the committed order). */
  onSaved?: () => void;
  /** Called once per Save press that will send a request, just before it (the page empties its region). */
  onSaveStarted?: () => void;
  /** A refused Save whose reading removed the editor (F-E rows 1–2): the page shows the sentence under Not saved. */
  onRefusedStale: (message: string) => void;
  /**
   * Sales S-5a (s5-fe-lead-design.md F-3): the unsaved-change fact the page's Confirm order reads (`unsavedHeader`), reported
   * after the commit that shows it: something differs from the served order and no Save is in flight; `false` on unmount.
   */
  onDirtyChange?: (dirty: boolean) => void;
}

interface Notice {
  gen: number;
  heading: string;
  body: ReactNode;
}
/** Where a focus move goes: the banner, the h1, Change, Ship to or Warehouse. */
type Target = 'banner' | 'h1' | OrderHeaderField;
/** Where focus goes when the choice dialog opens on an answer: its search box, its Retry, or Go back (S-3 `focusFor`). */
const focusFor = (l: SalesCustomerChoicesLoad): 'search' | 'retry' | 'dismiss' => (l.kind === 'ok' ? 'search' : l.kind === 'forbidden' ? 'dismiss' : 'retry');
type AddressLoad = { readonly kind: 'loading' } | SalesShippingAddressesLoad;
/** One customer's addresses as held by the form: `lastOwnAddresses` (the committed customer's) or `chosenAddresses`. */
interface HeldAddresses {
  gen: number;
  customerId: string;
  load: AddressLoad;
}

const dropping =
  (...fields: OrderHeaderField[]) =>
  (cur: FieldErrors<OrderHeaderField>): FieldErrors<OrderHeaderField> => {
    const next = { ...cur };
    for (const f of fields) delete next[f];
    return next;
  };

/**
 * A live draft sales order's header editor (sales S-4a; s4a-ux-copy.md Revision 1 — FINAL F-A…F-H; s4a-fe-lead-confirms.md
 * Revision 1 — FINAL D-5…D-10), props-only, the purchasing header editor's sales twin with S-3's fields. Screen order:
 * **Customer** · **Currency** · **Ship to** · **Warehouse**, then **Save** · **Undo changes**.
 *
 * **Customer** is the order's (as the page shows it) with **Change**, which opens the S-3 choice dialog without clearing
 * anything; Go back changes nothing. Choosing the order's own customer restores it (Ship to keeps the copy, the own address
 * list as last held). Choosing another shows `{code} — {name}`, clears Ship to, reads that customer's addresses
 * (`chosenAddresses`) and moves focus to Ship to; while that customer's served currency differs from the order's, the currency
 * warning shows under Customer, tied to Change and Save (D-5). **Currency** is read-only. **Ship to**'s first option keeps the
 * order's copy (`shipToKeep`, value `''`, never sent; D-8) while the customer is unchanged; with a changed customer `''` means
 * not chosen and Save refuses on the client (key 54). **Warehouse** holds the order's own over the live warehouses, no prompt.
 *
 * Address lists (D-7, final check M-1): `lastOwnAddresses` is written only with a load for the committed order's customer;
 * a chosen customer's read is held as `chosenAddresses`. On a commit that changes the committed customer: the held own list
 * is kept when it is that customer's; else a chosen list for that customer is promoted with no read; else that customer's
 * addresses are read in the browser (customer unchanged, addresses loading: `shipToNow`, then `addressesLoading`,
 * `shipToKeep` only, aria-disabled); `chosenAddresses` is then cleared. A commit that leaves the committed customer unchanged
 * keeps the choice, `chosenAddresses` and its read in flight (s4a-deviations-red.md D-C). Own reads (`lastOwnAddresses`) are
 * numbered apart from chosen reads: the own number moves on with each own read and with every commit that changes the
 * committed customer; the chosen number moves on with each new choice, own-customer-back, Undo, a `saved` reset and every
 * commit that changes the committed customer (D-B, D-B-1). Undo and own-customer-back restore `lastOwnAddresses` only.
 *
 * **Save** is aria-disabled with *Nothing to save.* while nothing differs; the body holds only the changed members
 * (`changedFields`). **Undo changes** (`type="button"`) is rendered only while something differs and no Save is in flight
 * (D-6). Answers: a 200 resets the editor to the committed order, says `saved` once and focuses the h1; a 422 names its
 * fields by pointer (the action keeps only sent fields, D-9); a refused Save whose reading removed the editor goes to the page
 * (`onRefusedStale`); every other refusal is a banner here, choices kept. A 401 renders nothing.
 */
export function OrderHeaderForm({ order, customer, warehouse, warehouses: firstWarehouses, addresses: firstAddresses, canAddAddress, readCustomers, customerList, readAddresses, reloadWarehouses, save, editCode, warehousesViewCode, addressesViewCode, announce, fallbackFocusRef, onSaved, onSaveStarted, onRefusedStale, onDirtyChange }: OrderHeaderFormProps) {
  const [loadedKey, setLoadedKey] = useState(order);
  // The chosen customer, null while the order's own customer stands (unchanged).
  const [chosen, setChosen] = useState<SalesCustomerChoice | null>(null);
  const [shipToId, setShipToId] = useState('');
  const [warehouseId, setWarehouseId] = useState(order.warehouse.id);
  const [warehouses, setWarehouses] = useState<{ gen: number; value: SalesWarehouseChoicesLoad }>({ gen: 0, value: firstWarehouses });
  const [own, setOwn] = useState<HeldAddresses>({ gen: 0, customerId: order.customer.id, load: firstAddresses });
  const [chosenAddresses, setChosenAddresses] = useState<HeldAddresses | null>(null);
  // A read the render asked for (a new choice, a commit naming a customer in neither list); the effects below start it once.
  // A null customer only moves the own counter on (a commit that changes the committed customer by promotion, D-B-1).
  const [ownFor, setOwnFor] = useState<{ gen: number; customerId: string | null } | null>(null);
  const [chosenFor, setChosenFor] = useState<{ gen: number; customerId: string | null } | null>(null);
  const [retryingWarehouses, setRetryingWarehouses] = useState(false);
  const [retryingAddresses, setRetryingAddresses] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors<OrderHeaderField>>({});
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  const [focusTarget, setFocusTarget] = useState<{ gen: number; to: Target } | null>(null);
  const [opening, setOpening] = useState(false);
  const [dialog, setDialog] = useState<{ gen: number; load: SalesCustomerChoicesLoad } | null>(null);
  const reads = useRef(0);
  // Each chosen-customer read takes a number; Undo, own-customer-back and every new choice or commit move it on, so an answer
  // for a choice no longer shown is dropped (S-3's mechanism). Own reads have their own number.
  const chosenReads = useRef(0);
  const ownReads = useRef(0);
  // Which question Ship to is asking: moved on by each Save press and by each change to Ship to or to the customer, so a
  // refusal that waited for its addresses re-read says nothing once something else has been asked (FE-R20).
  const shipToTurn = useRef(0);
  const gen = useRef(0);
  const bannerRef = useRef<HTMLHeadingElement>(null);
  const changeRef = useRef<HTMLButtonElement>(null);
  const shipToRef = useRef<HTMLSelectElement>(null);
  const shipToErrorRef = useRef<HTMLParagraphElement>(null);
  const warehouseRef = useRef<HTMLSelectElement>(null);
  const warehouseErrorRef = useRef<HTMLParagraphElement>(null);
  const choicesRef = useRef<HTMLDivElement>(null);
  const dismissRef = useRef<HTMLButtonElement>(null);
  const customerHintId = useId();
  const customerErrorId = useId();
  const currencyWarningId = useId();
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

  // A commit (a new `order` from the page; s4a-deviations-red.md D-C, the purchasing rule of po-5-red M-1): a choice follows
  // the committed order only when the served value it was made against changed. The committed customer changed: Customer
  // back to unchanged, Ship to cleared, their sentences dropped; the own list follows D-7 (kept for the same customer, else a
  // chosen list for that customer promoted with no read and the own counter moved on, D-B-1, else read in the browser), and
  // `chosenAddresses` is cleared with the chosen counter moved on. The committed customer unchanged: the choice, its list and
  // its read in flight are kept. The served warehouse changed: the warehouse follows it, its sentence dropped. The editor's
  // banner is not touched (it is about the refused Save). The form's own `saved` resets everything (settle, below).
  if (loadedKey !== order) {
    const customerChanged = order.customer.id !== loadedKey.customer.id;
    const warehouseChanged = order.warehouse.id !== loadedKey.warehouse.id;
    setLoadedKey(order);
    if (customerChanged) {
      setChosen(null);
      setShipToId('');
      setFieldErrors(dropping('customer_id', 'ship_to_address_id'));
      const id = order.customer.id;
      if (id !== own.customerId) {
        if (chosenAddresses !== null && chosenAddresses.customerId === id && chosenAddresses.load.kind !== 'loading') {
          setOwn({ gen: own.gen + 1, customerId: id, load: chosenAddresses.load });
          setOwnFor((cur) => ({ gen: (cur?.gen ?? 0) + 1, customerId: null }));
        } else {
          setOwn({ gen: own.gen + 1, customerId: id, load: { kind: 'loading' } });
          setOwnFor((cur) => ({ gen: (cur?.gen ?? 0) + 1, customerId: id }));
        }
      }
      setChosenAddresses(null);
      setChosenFor((cur) => ({ gen: (cur?.gen ?? 0) + 1, customerId: null }));
    }
    if (warehouseChanged) {
      setWarehouseId(order.warehouse.id);
      setFieldErrors(dropping('warehouse_id'));
    }
  }
  // The latest committed order, for `saved`'s explicit reset (the Save's `setOrder` resolves after the commit that shows it,
  // and this layout effect runs in that commit; read in an event handler only).
  const committed = useRef(order);
  useLayoutEffect(() => {
    committed.current = order;
  }, [order]);
  // What Ship to shows now (whose addresses, which pick), for a refusal or a re-read that answers after something changed.
  const shownShipTo = useRef({ customerId: order.customer.id, pick: '' });
  useLayoutEffect(() => {
    shownShipTo.current = { customerId: chosen?.id ?? order.customer.id, pick: shipToId };
  }, [chosen, order, shipToId]);

  // Field focus moves only after the commit that renders what it lands on (the `LocationForm` rule).
  useLayoutEffect(() => {
    if (focusTarget === null) return;
    const to = focusTarget.to;
    if (to === 'banner') bannerRef.current?.focus();
    else if (to === 'h1') fallbackFocusRef.current?.focus();
    else if (to === 'customer_id') changeRef.current?.focus();
    else if (to === 'ship_to_address_id') (shipToRef.current ?? shipToErrorRef.current)?.focus();
    else (warehouseRef.current ?? warehouseErrorRef.current)?.focus();
    // Once per target generation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusTarget]);
  const focusTo = (to: Target) => {
    gen.current += 1;
    setFocusTarget({ gen: gen.current, to });
  };
  // Every banner clears the field sentences first.
  const show = (heading: string, body: ReactNode) => {
    setFieldErrors({});
    gen.current += 1;
    setNotice({ gen: gen.current, heading, body });
    setFocusTarget({ gen: gen.current, to: 'banner' });
  };

  /**
   * Reads the committed customer's addresses into `lastOwnAddresses`. `keepShown` = the one re-read after a refusal (only an
   * `ok` answer replaces what is shown); `showLoading` false keeps the failed region while a Retry runs.
   */
  const readOwn = async (customerId: string, keepShown: boolean, showLoading: boolean): Promise<SalesShippingAddressesLoad | null> => {
    const mine = ++ownReads.current;
    if (showLoading) setOwn((cur) => (cur.customerId === customerId ? { ...cur, gen: cur.gen + 1, load: { kind: 'loading' } } : cur));
    let r: SalesShippingAddressesLoad;
    try {
      r = await readAddresses(customerId);
    } catch {
      r = { kind: 'unreachable' };
    }
    if (mine !== ownReads.current || r.kind === 'session-ended') return null;
    if (keepShown && r.kind !== 'ok') return null;
    setOwn((cur) => (cur.customerId === customerId ? { gen: cur.gen + 1, customerId, load: r } : cur));
    return r;
  };
  /** The same for the chosen customer, into `chosenAddresses`. */
  const readChosen = async (customerId: string, keepShown: boolean, showLoading: boolean): Promise<SalesShippingAddressesLoad | null> => {
    const mine = ++chosenReads.current;
    if (showLoading) setChosenAddresses((cur) => (cur !== null && cur.customerId === customerId ? { ...cur, gen: cur.gen + 1, load: { kind: 'loading' } } : cur));
    let r: SalesShippingAddressesLoad;
    try {
      r = await readAddresses(customerId);
    } catch {
      r = { kind: 'unreachable' };
    }
    if (mine !== chosenReads.current || r.kind === 'session-ended') return null;
    if (keepShown && r.kind !== 'ok') return null;
    setChosenAddresses((cur) => (cur !== null && cur.customerId === customerId ? { gen: cur.gen + 1, customerId, load: r } : cur));
    return r;
  };

  // Starts each requested read once per request: the refs keep a re-run of an effect with the same request (Fast Refresh,
  // StrictMode's mount pass) from reading twice. A chosen request with no customer starts no read: it moves the chosen counter
  // on (own-customer-back, a commit), so any chosen read in flight is dropped. Every chosen request also moves `shipToTurn` on.
  const ownStarted = useRef(0);
  const chosenStarted = useRef(0);
  const startOwn = useEffectEvent((customerId: string | null) => {
    if (customerId === null) ownReads.current += 1;
    else void readOwn(customerId, false, false);
  });
  const startChosen = useEffectEvent((customerId: string | null) => {
    shipToTurn.current += 1;
    if (customerId === null) chosenReads.current += 1;
    else void readChosen(customerId, false, false);
  });
  useEffect(() => {
    if (ownFor === null || ownStarted.current === ownFor.gen) return;
    ownStarted.current = ownFor.gen;
    startOwn(ownFor.customerId);
  }, [ownFor]);
  useEffect(() => {
    if (chosenFor === null || chosenStarted.current === chosenFor.gen) return;
    chosenStarted.current = chosenFor.gen;
    startChosen(chosenFor.customerId);
  }, [chosenFor]);

  /** Change: read the first page of customers, then open the dialog over whatever answered. Clears nothing (C-1). */
  const openChoices = async () => {
    if (opening || dialog !== null) return;
    setOpening(true);
    const mine = ++reads.current;
    let r: SalesCustomerChoicesLoad;
    try {
      r = await readCustomers();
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
    focusTo('customer_id');
  };
  // Choose. Functional updates only: this handler is handed to the list during render, so it reads no ref (the purchasing
  // rule); the reads start in the effects above. The order's own customer: back to unchanged, focus Change. Another: shown,
  // Ship to cleared and loading, focus Ship to. Either drops the customer's and the ship-to's sentences and the editor banner.
  const choose = (c: SalesCustomerChoice) => {
    setDialog(null);
    setShipToId('');
    setNotice(null);
    setFieldErrors(dropping('customer_id', 'ship_to_address_id'));
    if (c.id === order.customer.id) {
      setChosen(null);
      setChosenAddresses(null);
      setChosenFor((cur) => ({ gen: (cur?.gen ?? 0) + 1, customerId: null }));
      setFocusTarget((cur) => ({ gen: (cur?.gen ?? 0) + 1, to: 'customer_id' }));
      return;
    }
    setChosen(c);
    setChosenAddresses((cur) => ({ gen: (cur?.gen ?? 0) + 1, customerId: c.id, load: { kind: 'loading' } }));
    setChosenFor((cur) => ({ gen: (cur?.gen ?? 0) + 1, customerId: c.id }));
    setFocusTarget((cur) => ({ gen: (cur?.gen ?? 0) + 1, to: 'ship_to_address_id' }));
  };

  // Undo changes (D-6): every field back to the order as last committed; any chosen read in flight dropped (D-7); field
  // sentences, the warning and the editor banner gone; focus Change.
  const undo = () => {
    chosenReads.current += 1;
    shipToTurn.current += 1;
    setChosen(null);
    setChosenAddresses(null);
    setShipToId('');
    setWarehouseId(order.warehouse.id);
    setFieldErrors({});
    setNotice(null);
    focusTo('customer_id');
  };

  // The addresses field's Retry: the region stays with its spinner while the read runs; the select that replaces it takes focus.
  const retryAddresses = async () => {
    setRetryingAddresses(true);
    const r = chosen !== null ? await readChosen(chosen.id, false, false) : await readOwn(order.customer.id, false, false);
    setRetryingAddresses(false);
    if (r?.kind === 'ok') focusTo('ship_to_address_id');
  };
  /**
   * After a refusal at `/ship_to_address_id`: one re-read of the refused customer's addresses, or none when another customer
   * has been chosen since the press (it would drop that customer's own read). Only `ok` replaces the list. Resolves whether
   * that answer still lists `sentId` (S-4b1 key 54c: false for any failed re-read), and whether it took the shown pick away.
   */
  const rereadAddressesAfterRefusal = async (sentId: string | undefined): Promise<{ listed: boolean; dropped: boolean }> => {
    const customerId = chosen?.id ?? order.customer.id;
    if (shownShipTo.current.customerId !== customerId) return { listed: false, dropped: false };
    const r = chosen !== null ? await readChosen(customerId, true, false) : await readOwn(customerId, true, false);
    if (r?.kind !== 'ok') return { listed: false, dropped: false };
    const has = (id: string) => r.addresses.some((a) => a.id === id);
    const now = shownShipTo.current;
    const dropped = now.customerId === customerId && now.pick !== '' && !has(now.pick);
    if (dropped) setShipToId('');
    return { listed: sentId !== undefined && has(sentId), dropped };
  };

  const retryWarehouses = async () => {
    setRetryingWarehouses(true);
    let r: SalesWarehouseChoicesLoad;
    try {
      r = await reloadWarehouses();
    } catch {
      r = { kind: 'unreachable' };
    }
    setRetryingWarehouses(false);
    if (r.kind === 'session-ended') return;
    setWarehouses((cur) => ({ gen: cur.gen + 1, value: r }));
    if (r.kind === 'ok') focusTo('warehouse_id');
  };
  /** After a refusal at `/warehouse_id`: one re-read; `ok` replaces the list and puts the order's own back unless the chosen one is listed. */
  const rereadWarehousesAfterRefusal = async () => {
    let r: SalesWarehouseChoicesLoad;
    try {
      r = await reloadWarehouses();
    } catch {
      return;
    }
    if (r.kind !== 'ok') return;
    setWarehouses((cur) => ({ gen: cur.gen + 1, value: r }));
    setWarehouseId((cur) => (r.warehouses.some((x) => x.id === cur) ? cur : order.warehouse.id));
  };

  const changes = changedFields<UpdateSalesOrderInput, OrderHeaderField>(
    ORDER_HEADER_FIELDS,
    { customer_id: order.customer.id, ship_to_address_id: '', warehouse_id: order.warehouse.id },
    { customer_id: chosen?.id ?? order.customer.id, ship_to_address_id: shipToId, warehouse_id: warehouseId },
  );
  const nothing = Object.keys(changes).length === 0;
  // S-5a (the purchasing PO-8 M-1 (b) twin): the unsaved-change fact the page's Confirm order reads, after the commit that shows it.
  const dirty = !nothing && !busy;
  useLayoutEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  useLayoutEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
  const currencyDiffers = chosen !== null && chosen.currency_code !== order.currency_code;

  /** A 422's sentences beside the refused fields (the first focused), `shipToGone` for a ship-to `unknown_reference`. */
  const settleInvalid = (r: Extract<SalesOrderSaveResult, { kind: 'invalid' }>, shipToGone: string) => {
    const errors: FieldErrors<OrderHeaderField> = {};
    for (const f of r.fields) {
      if (f.field === 'customer_id') errors.customer_id = SALES_ORDER_HEADER.customerGone;
      else if (f.field === 'warehouse_id') errors.warehouse_id = SALES_ORDER_HEADER.warehouseGone;
      else errors.ship_to_address_id = f.code === 'required' ? SALES_ORDER_HEADER.shipToRequiredNewCustomer : shipToGone;
    }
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
    const first = ORDER_HEADER_FIELDS.find((f) => errors[f] !== undefined);
    if (first) focusTo(first);
  };

  /** `turn`: the `shipToTurn` the press took. */
  const settle = (r: SalesOrderSaveResult, number: string, sent: OrderHeaderChange, turn: number) => {
    switch (r.kind) {
      case 'saved': {
        // F-E 200 row, L-9: everything back to the committed order, explicitly (the ship-to id is never served back, so a
        // per-field rule alone would leave a ship-to-only Save showing a difference after its 200).
        const c = committed.current;
        chosenReads.current += 1;
        setChosen(null);
        setChosenAddresses(null);
        setShipToId('');
        setWarehouseId(c.warehouse.id);
        setFieldErrors({});
        setNotice(null);
        announce(SALES_ORDER_PAGE.saved(r.order.order_number));
        focusTo('h1');
        onSaved?.();
        return;
      }
      case 'invalid': {
        // S-4b1 key 54c (FE-R20 (c)): a ship-to `unknown_reference` waits for the one addresses re-read, then ONE sentence:
        // `addressChangedElsewhere` only when this Save sent no customer and the re-read still lists the sent address;
        // `addressGone` otherwise (a failed re-read included). No sentence is shown before and swapped after.
        const shipToGone = r.fields.some((f) => f.field === 'ship_to_address_id' && f.code === 'unknown_reference');
        if (r.fields.some((f) => f.field === 'warehouse_id')) void rereadWarehousesAfterRefusal();
        if (!shipToGone) {
          settleInvalid(r, SALES_ORDER_HEADER.addressGone);
          return;
        }
        // The sentence (with the banner it clears and the focus it moves) lands only while nothing at Ship to has changed
        // since this press and Save has not been pressed again. The list is taken either way, unless a newer read or choice
        // has replaced it; when it takes away a newer pick, that is said beside the field, with no focus move and no banner
        // change.
        void rereadAddressesAfterRefusal(sent.ship_to_address_id).then(({ listed, dropped }) => {
          if (turn !== shipToTurn.current) {
            if (dropped) setFieldErrors((cur) => ({ ...cur, ship_to_address_id: SALES_ORDER_HEADER.addressGone }));
            return;
          }
          settleInvalid(r, sent.customer_id === undefined && listed ? SALES_ORDER_HEADER.addressChangedElsewhere : SALES_ORDER_HEADER.addressGone);
        });
        return;
      }
      case 'no-longer-draft':
        onRefusedStale(SALES_ORDER_PAGE.noLongerDraft(r.order.order_number, r.order.status));
        return;
      case 'deleted-elsewhere':
        onRefusedStale(SALES_ORDER_PAGE.deletedElsewhere(r.order.order_number));
        return;
      case 'changed-since-loaded':
        show(NOT_SAVED, SALES_ORDER_PAGE.changedSinceLoaded(number));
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
      case 'not-found':
        show(NOT_SAVED, PAGE_STATES.notFoundInline);
        return;
      case 'unreachable':
        show(COULD_NOT_REACH, SALES_ORDER_PAGE.interrupted(number));
        return;
      case 'server-error':
        show(WENT_WRONG, SALES_ORDER_PAGE.interrupted(number));
        return;
      case 'session-ended':
        return;
    }
  };

  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy || nothing) return;
    const turn = ++shipToTurn.current;
    // Key 54: a changed customer needs one of its shipping addresses; nothing is sent.
    if (chosen !== null && shipToId === '') {
      setNotice(null);
      setFieldErrors({ ship_to_address_id: SALES_ORDER_HEADER.shipToRequiredNewCustomer });
      focusTo('ship_to_address_id');
      return;
    }
    onSaveStarted?.();
    setBusy(true);
    const sent = changes;
    let r: SalesOrderSaveResult;
    try {
      r = await save(sent);
    } catch {
      r = { kind: 'unreachable' };
    }
    setBusy(false);
    settle(r, order.order_number, sent, turn);
  };

  const customerError = fieldErrors.customer_id;
  const changeDescribedBy = [customerHintId, currencyDiffers ? currencyWarningId : null, customerError ? customerErrorId : null].filter(Boolean).join(' ');
  const w = warehouses.value;
  const warehouseLabels = new Map(w.kind === 'ok' ? w.warehouses.map((x) => [x.id, NEW_SALES_ORDER.warehouseOption(x.code, x.name)] as const) : []);
  const warehouseLabelOf = (id: string) => warehouseLabels.get(id) ?? (id === order.warehouse.id ? order.warehouse.name : '');
  const listedWarehouses = w.kind === 'ok' ? w.warehouses.map((x) => x.id) : [];
  const warehouseOptions = listedWarehouses.includes(order.warehouse.id) ? listedWarehouses : [order.warehouse.id, ...listedWarehouses];
  const forbiddenLine = (code: string | null) => (
    <p className={styles.muted}>
      {SALES_FORBIDDEN.before}
      <em>{(code !== null ? PERMISSION_LABELS[code]?.label : undefined) ?? ''}</em>
      {SALES_FORBIDDEN.after}
    </p>
  );
  const fieldError = (error: string | undefined, ref: RefObject<HTMLParagraphElement | null>) =>
    error ? (
      <p ref={ref} tabIndex={-1} className={styles.error}>
        {error}
      </p>
    ) : null;
  const shipToNow = SALES_ORDER_HEADER.shipToNow(order.ship_to_line, order.ship_to_city, order.ship_to_postal_code, order.ship_to_country_code);
  const keyTail = (customerId: string) => (canAddAddress ? <Link href={`/customers/${customerId}`}>{NEW_SALES_ORDER.addShippingAddress}</Link> : null);

  // Ship to: the customer unchanged reads the own list (`lastOwnAddresses`), a changed one the chosen list. Every branch that
  // renders a select keeps the same `<div>` shape (select, then the key 48 link slot), so React keeps the focused <select>.
  const unchanged = chosen === null;
  const a: AddressLoad = unchanged ? own.load : (chosenAddresses?.load ?? { kind: 'loading' });
  const addressLabels = new Map(a.kind === 'ok' ? a.addresses.map((x) => [x.id, NEW_SALES_ORDER.shipToOption(x.line, x.city, x.postal_code, x.country_code)] as const) : []);
  const shipToSelect = (options: string[], hints: string[], unavailable: boolean, tail: ReactNode) => (
    <div>
      <SelectField
        ref={shipToRef}
        id="sales-order-ship-to"
        name="ship_to_address_id"
        label={NEW_SALES_ORDER.shipTo}
        options={options}
        labelOf={(id) => addressLabels.get(id) ?? ''}
        value={unavailable ? '' : shipToId}
        onChange={(v) => {
          shipToTurn.current += 1;
          setShipToId(v);
          setFieldErrors(dropping('ship_to_address_id'));
        }}
        hints={hints}
        error={fieldErrors.ship_to_address_id}
        prompt={unchanged ? SALES_ORDER_HEADER.shipToKeep : NEW_SALES_ORDER.shipToPrompt}
        unavailable={unavailable || undefined}
      />
      {tail}
    </div>
  );
  let shipTo: ReactNode;
  if (a.kind === 'loading') {
    shipTo = shipToSelect([], unchanged ? [shipToNow, NEW_SALES_ORDER.addressesLoading] : [NEW_SALES_ORDER.addressesLoading], true, null);
  } else if (a.kind === 'ok') {
    const none = a.addresses.length === 0;
    const where = canAddAddress ? [] : [NEW_SALES_ORDER.shippingAddressesWhere];
    const hints = unchanged ? (none ? [shipToNow, SALES_ORDER_HEADER.noOtherShippingAddress, ...where] : [shipToNow, SALES_ORDER_HEADER.shipToChangeHint]) : none ? [SALES_ORDER_HEADER.shipToCleared, NEW_SALES_ORDER.noShippingAddress, ...where] : [SALES_ORDER_HEADER.shipToCleared, NEW_SALES_ORDER.shipToHint];
    shipTo = shipToSelect(
      a.addresses.map((x) => x.id),
      hints,
      false,
      none ? keyTail(chosen?.id ?? order.customer.id) : null,
    );
  } else if (a.kind === 'session-ended') {
    shipTo = null;
  } else if (a.kind === 'forbidden') {
    shipTo = (
      <div>
        {unchanged ? <p>{shipToNow}</p> : null}
        {forbiddenLine(addressesViewCode)}
        {fieldError(fieldErrors.ship_to_address_id, shipToErrorRef)}
      </div>
    );
  } else {
    shipTo = (
      <div>
        {unchanged ? <p>{shipToNow}</p> : null}
        <RegionError key={unchanged ? `own-${own.gen}` : `chosen-${chosenAddresses?.gen ?? 0}`} heading={a.kind === 'unreachable' ? COULD_NOT_REACH : WENT_WRONG} body={NEW_SALES_ORDER.addressesLoadFailed} retrying={retryingAddresses} onRetry={() => void retryAddresses()} />
        {fieldError(fieldErrors.ship_to_address_id, shipToErrorRef)}
      </div>
    );
  }

  return (
    <>
      <form method="post" noValidate className={styles.form} onSubmit={(e) => void onSubmit(e)}>
        {notice ? (
          <Banner key={notice.gen} tone="danger" heading={notice.heading} ref={bannerRef}>
            {typeof notice.body === 'string' ? <p>{notice.body}</p> : notice.body}
          </Banner>
        ) : null}
        <fieldset className={styles.choiceField}>
          <legend>{NEW_SALES_ORDER.customer}</legend>
          <p>{chosen !== null ? CUSTOMER_CHOICES.chosen(chosen.code, chosen.name) : customer}</p>
          <Button ref={changeRef} size="sm" loading={opening} aria-label={CUSTOMER_CHOICES.changeName} aria-describedby={changeDescribedBy} onClick={() => void openChoices()}>
            {CUSTOMER_CHOICES.change}
          </Button>
          <span id={customerHintId} className={styles.hint}>
            {`${NEW_SALES_ORDER.customerHint} ${SALES_ORDER_HEADER.customerChangeHint}`}
          </span>
          {currencyDiffers ? (
            <span id={currencyWarningId} className={styles.hint}>
              <CircleAlert aria-hidden="true" width={16} height={16} strokeWidth={1.5} />
              <span>{SALES_ORDER_HEADER.currencyDiffers(chosen.currency_code, order.currency_code)}</span>
            </span>
          ) : null}
          {customerError ? (
            <span id={customerErrorId} className={styles.error}>
              <CircleAlert aria-hidden="true" width={16} height={16} strokeWidth={1.5} />
              <span>{customerError}</span>
            </span>
          ) : null}
        </fieldset>
        <div className={styles.choiceField}>
          <p>{NEW_SALES_ORDER.currency}</p>
          <p>{order.currency_code}</p>
          <p className={styles.hint}>{SALES_ORDER_HEADER.currencyFixed}</p>
        </div>
        {shipTo}
        {w.kind === 'ok' ? (
          <SelectField
            ref={warehouseRef}
            id="sales-order-warehouse"
            name="warehouse_id"
            label={NEW_SALES_ORDER.warehouse}
            options={warehouseOptions}
            labelOf={warehouseLabelOf}
            value={warehouseId}
            onChange={(v) => {
              setWarehouseId(v);
              setFieldErrors(dropping('warehouse_id'));
            }}
            hints={[NEW_SALES_ORDER.warehouseHint]}
            error={fieldErrors.warehouse_id}
          />
        ) : w.kind === 'session-ended' ? null : w.kind === 'forbidden' ? (
          <div>
            <p>{NEW_SALES_ORDER.warehouse}</p>
            <p>{warehouse}</p>
            {forbiddenLine(warehousesViewCode)}
            {fieldError(fieldErrors.warehouse_id, warehouseErrorRef)}
          </div>
        ) : (
          <div>
            <p>{NEW_SALES_ORDER.warehouse}</p>
            <p>{warehouse}</p>
            <RegionError key={warehouses.gen} heading={w.kind === 'unreachable' ? COULD_NOT_REACH : WENT_WRONG} body={NEW_SALES_ORDER.warehousesLoadFailed} retrying={retryingWarehouses} autoFocus={warehouses.gen > 0} onRetry={() => void retryWarehouses()} />
            {fieldError(fieldErrors.warehouse_id, warehouseErrorRef)}
          </div>
        )}
        <div className={styles.actions}>
          <Button type="submit" variant="primary" loading={busy} aria-describedby={currencyDiffers ? currencyWarningId : undefined} unavailableReason={nothing ? SALES_ORDER_PAGE.saveNothing : undefined}>
            {SALES_ORDER_PAGE.save}
          </Button>
          {!busy && !nothing ? (
            <Button type="button" onClick={undo}>
              {SALES_ORDER_HEADER.undo}
            </Button>
          ) : null}
        </div>
      </form>
      {/* A sibling AFTER the form (never inside it): a submit event inside the dialog's list bubbles through React's tree,
          so inside the form it would reach Save. */}
      {dialog !== null ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) closeChoices();
          }}
          title={CUSTOMER_CHOICES.title}
          description={null}
          initialFocusRef={initialFocus}
          fallbackFocusRef={changeRef}
        >
          <div ref={choicesRef} className={styles.choices}>
            {customerList(dialog.load, choose)}
          </div>
          <Button ref={dismissRef} onClick={closeChoices}>
            {CUSTOMER_CHOICES.dismiss}
          </Button>
        </Dialog>
      ) : null}
    </>
  );
}
