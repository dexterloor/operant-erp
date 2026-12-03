'use client';

import { useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import Link from 'next/link';
import { CircleAlert } from 'lucide-react';
import { RegionError } from '@/components/states/PageStates';
import { Banner } from '@/components/ui/Banner';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { SelectField } from '@/components/ui/SelectField';
import { COULD_NOT_REACH, MIXED_FIELDS_TOO, NOT_CREATED, REFUSED_WITHOUT_MESSAGE, WENT_WRONG } from '@/copy/headings';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { CUSTOMER_CHOICES, NEW_SALES_ORDER, SALES_FORBIDDEN } from '@/copy/sales';
import { PAGE_STATES } from '@/copy/shell';
import type { SalesCustomerChoice } from '@/lib/api/sales';
import type { SalesCustomerChoicesLoad, SalesShippingAddressesLoad, SalesWarehouseChoicesLoad } from '@/lib/sales/orders';
import { NEW_ORDER_FIELDS, type NewOrderField, type NewSalesOrderAction, type NewSalesOrderResult } from '@/lib/sales/results';
import type { FieldErrors } from '@/lib/results';
import styles from './Sales.module.css';

export interface NewSalesOrderFormProps {
  create: NewSalesOrderAction;
  /** `gateCode('CreateSalesOrder')`, for the lost-permission sentence's label (SALES_FORBIDDEN). */
  createCode: string | null;
  /** The live warehouses, read on the server for the first render (a failure shows the field's own Retry). */
  warehouses: SalesWarehouseChoicesLoad;
  /** `gateCode('ListWarehouses')`, for the lost-permission sentence when the field's Retry is answered 403. */
  warehousesViewCode: string | null;
  /** The warehouse field's Retry, and its one re-read after a refusal at `/warehouse_id` (browser transport). */
  reloadWarehouses: () => Promise<SalesWarehouseChoicesLoad>;
  /** Reads the first page of live customers for the choice dialog (the page supplies it). */
  readCustomers: () => Promise<SalesCustomerChoicesLoad>;
  /**
   * The paged customer list for one read's answer, supplied by the page (props-only). Rendered inside the dialog, a sibling
   * AFTER the form, never inside it, so neither Enter in its search nor any submit event of the list can reach Create.
   */
  customerList: (load: SalesCustomerChoicesLoad, onChoose: (c: SalesCustomerChoice) => void) => ReactNode;
  /** Reads the chosen customer's shipping addresses (after a choice, Retry, and once after a refusal at `/ship_to_address_id`). */
  readAddresses: (customerId: string) => Promise<SalesShippingAddressesLoad>;
  /** `gateCode('ListCustomerAddresses')`, for the lost-permission sentence when the addresses read is answered 403. */
  addressesViewCode: string | null;
  /**
   * Key 48 (F-1): the server's decision whether the viewer may add an address on the customer's page (the link), else the
   * passive line. The codes never reach this component.
   */
  canAddAddress: boolean;
  /** Called once per submit answered `created` (the page leaves the arrival sentence and navigates). */
  onCreated: (id: string, orderNumber: string) => void;
}

interface Notice {
  gen: number;
  heading: string;
  body: ReactNode;
}
/** Where a focus move goes: the banner, a choice (its first sentence), or — after Choose — Ship to (else Change). */
type Target = 'banner' | 'chosen' | NewOrderField;
/** Where focus goes when the choice dialog opens on an answer: its search box, its Retry, or Go back. */
const focusFor = (l: SalesCustomerChoicesLoad): 'search' | 'retry' | 'dismiss' => (l.kind === 'ok' ? 'search' : l.kind === 'forbidden' ? 'dismiss' : 'retry');
/** The ship-to field's addresses: none while no customer is chosen, `loading` while the chosen customer's are read. */
type Addresses = { readonly kind: 'none' } | { readonly kind: 'loading' } | SalesShippingAddressesLoad;

const dropping =
  (...fields: NewOrderField[]) =>
  (cur: FieldErrors<NewOrderField>): FieldErrors<NewOrderField> => {
    const next = { ...cur };
    for (const f of fields) delete next[f];
    return next;
  };

/**
 * `/sales-orders/new`'s form (sales-plan.md §1.3 R15/R16; s3-s2c-ux-copy.md Revision 1 — FINAL §2, F-1…F-3; PO D-6),
 * props-only, the purchasing create form's twin. It creates a DRAFT, header first: no lines (they are added on the order's
 * page). Screen order: **Customer** · **Currency** · **Ship to** · **Warehouse**.
 *
 * **Customer** is chosen in a dialog over a paged list of live customers (no create in it, L-5): **Choose a customer** reads
 * the first page, then opens the dialog on whatever answered. **Choose** shows `{code} — {name}` with **Change**, reads that
 * customer's shipping addresses, and moves focus to Ship to; **Change** clears the customer and its ship-to at once and
 * reads afresh. **Currency** is the chosen row's served code, stated and sent (PO D-6), never the workspace's: before a
 * choice it says `currencyBeforeCustomer`. **Ship to** is `aria-disabled` with "Choose a customer first." until a customer
 * is chosen, then offers only that customer's shipping addresses, no preselection; none → key 48's sentence with the link
 * (only if `canAddAddress`) or the passive line. **Warehouse** is a select over the live warehouses, no preselection.
 *
 * **Create sales order** with something missing shows its sentence (key 50) and sends nothing; Ship to's is shown only once
 * a customer is chosen. Every press is a new request with a new key (the action mints it). A 422 names its choices by
 * pointer and the sentences are this page's (key 52/52b), never served: the customer's is shown beside the kept choice and
 * focus goes to Change; Ship to and Warehouse each re-read their list once. Focus goes to the first refused in screen order.
 * A banner refusal shows the served sentence only for the three rules the action keeps (F-3), else the generic one. A 201
 * keeps the form busy (the page is navigating). A 401 renders nothing.
 */
export function NewSalesOrderForm({ create, createCode, warehouses: firstWarehouses, warehousesViewCode, reloadWarehouses, readCustomers, customerList, readAddresses, addressesViewCode, canAddAddress, onCreated }: NewSalesOrderFormProps) {
  const [chosen, setChosen] = useState<SalesCustomerChoice | null>(null);
  const [addresses, setAddresses] = useState<{ gen: number; value: Addresses }>({ gen: 0, value: { kind: 'none' } });
  const [shipToId, setShipToId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [warehouses, setWarehouses] = useState<{ gen: number; value: SalesWarehouseChoicesLoad }>({ gen: 0, value: firstWarehouses });
  const [retryingWarehouses, setRetryingWarehouses] = useState(false);
  const [retryingAddresses, setRetryingAddresses] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors<NewOrderField>>({});
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  const [focusTarget, setFocusTarget] = useState<{ gen: number; to: Target } | null>(null);
  const [opening, setOpening] = useState(false);
  const [dialog, setDialog] = useState<{ gen: number; load: SalesCustomerChoicesLoad } | null>(null);
  // The chosen customer whose addresses Choose asked for; the effect below starts that read once per choice.
  const [addressFor, setAddressFor] = useState<{ gen: number; customerId: string } | null>(null);
  const reads = useRef(0);
  // Each addresses read takes a number; an answer for an older choice (Change, a new choice) is dropped.
  const addressReads = useRef(0);
  const gen = useRef(0);
  const bannerRef = useRef<HTMLHeadingElement>(null);
  const chooseRef = useRef<HTMLButtonElement>(null);
  const changeRef = useRef<HTMLButtonElement>(null);
  const shipToRef = useRef<HTMLSelectElement>(null);
  const shipToErrorRef = useRef<HTMLParagraphElement>(null);
  const warehouseRef = useRef<HTMLSelectElement>(null);
  const warehouseErrorRef = useRef<HTMLParagraphElement>(null);
  const choicesRef = useRef<HTMLDivElement>(null);
  const dismissRef = useRef<HTMLButtonElement>(null);
  const customerHintId = useId();
  const customerErrorId = useId();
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

  // Field focus moves only after the commit that renders the field's sentence and links it (the `LocationForm` rule).
  useLayoutEffect(() => {
    if (focusTarget === null) return;
    const to = focusTarget.to;
    if (to === 'banner') bannerRef.current?.focus();
    else if (to === 'chosen') (shipToRef.current ?? changeRef.current)?.focus();
    else if (to === 'customer_id') (changeRef.current ?? chooseRef.current)?.focus();
    else if (to === 'ship_to_address_id') (shipToRef.current ?? shipToErrorRef.current)?.focus();
    else (warehouseRef.current ?? warehouseErrorRef.current)?.focus();
  }, [focusTarget]);
  const focusTo = (to: Target) => {
    gen.current += 1;
    setFocusTarget({ gen: gen.current, to });
  };
  // Every banner clears the field sentences first (step 4.1 RED L-3).
  const show = (heading: string, body: ReactNode) => {
    setFieldErrors({});
    gen.current += 1;
    setNotice({ gen: gen.current, heading, body });
    setFocusTarget({ gen: gen.current, to: 'banner' });
  };

  /**
   * Reads the chosen customer's shipping addresses and returns the answer it committed (null when dropped). `keepChoice` =
   * the one re-read after a refusal (key 52); `showLoading` false keeps what is shown while the read runs (Retry: the
   * pressed region stays, with its spinner, as the warehouse field's Retry does).
   */
  const loadAddresses = async (customerId: string, keepChoice: boolean, showLoading = true): Promise<SalesShippingAddressesLoad | null> => {
    const mine = ++addressReads.current;
    if (!keepChoice && showLoading) setAddresses((cur) => ({ gen: cur.gen + 1, value: { kind: 'loading' } }));
    let r: SalesShippingAddressesLoad;
    try {
      r = await readAddresses(customerId);
    } catch {
      r = { kind: 'unreachable' };
    }
    if (mine !== addressReads.current || r.kind === 'session-ended') return null;
    // Key 52: after a refusal, only an `ok` answer replaces what is shown (any other keeps it; nothing shown becomes false).
    if (keepChoice && r.kind !== 'ok') return null;
    setAddresses((cur) => ({ gen: cur.gen + 1, value: r }));
    if (r.kind === 'ok') setShipToId((cur) => (r.addresses.some((a) => a.id === cur) ? cur : ''));
    return r;
  };

  /** Choose a customer: read the first page, then open the dialog over whatever answered. */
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
  };
  // Choose: close the dialog, show the choice, read its addresses; focus moves to Ship to (else Change). A new choice drops
  // the customer's sentence (key 52b) and the ship-to's, whose addresses were another customer's. Functional updates
  // only: this handler is handed to the list during render, so it reads no ref (the purchasing rule) — Ship to shows
  // its loading state here, and the read itself starts in the effect below.
  const choose = (c: SalesCustomerChoice) => {
    setDialog(null);
    setChosen(c);
    setShipToId('');
    setFieldErrors(dropping('customer_id', 'ship_to_address_id'));
    setFocusTarget((cur) => ({ gen: (cur?.gen ?? 0) + 1, to: 'chosen' }));
    setAddresses((cur) => ({ gen: cur.gen + 1, value: { kind: 'loading' } }));
    setAddressFor((cur) => ({ gen: (cur?.gen ?? 0) + 1, customerId: c.id }));
  };
  // Starts the read Choose asked for, once per choice: the ref keeps a re-run of this effect with the same choice (Fast Refresh, a revealed <Activity>, StrictMode's mount pass) from reading twice.
  const startedFor = useRef(0);
  const startAddresses = useEffectEvent((customerId: string) => {
    void loadAddresses(customerId, false, false);
  });
  useEffect(() => {
    if (addressFor === null || startedFor.current === addressFor.gen) return;
    startedFor.current = addressFor.gen;
    startAddresses(addressFor.customerId);
  }, [addressFor]);
  // Change: clear the customer and with it the ship-to (which shows "Choose a customer first." again), then read afresh.
  const change = () => {
    flushSync(() => {
      addressReads.current += 1;
      setChosen(null);
      setShipToId('');
      setAddresses((cur) => ({ gen: cur.gen + 1, value: { kind: 'none' } }));
      setNotice(null);
      setFieldErrors(dropping('customer_id', 'ship_to_address_id'));
    });
    chooseRef.current?.focus();
    void openChoices();
  };

  // The field's Retry (the warehouse Retry's shape): the region stays with its spinner while the read runs; the select that
  // replaces it takes focus; a region that answers the Retry again takes focus itself (it mounts with autoFocus).
  const retryAddresses = async () => {
    if (chosen === null) return;
    setRetryingAddresses(true);
    const r = await loadAddresses(chosen.id, false, false);
    setRetryingAddresses(false);
    if (r?.kind === 'ok') focusTo('ship_to_address_id');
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

  /** Key 52b: after a refusal at `/warehouse_id`, the field reads the live list once; only an `ok` answer replaces it. */
  const rereadWarehousesAfterRefusal = async () => {
    let r: SalesWarehouseChoicesLoad;
    try {
      r = await reloadWarehouses();
    } catch {
      return;
    }
    if (r.kind !== 'ok') return;
    setWarehouses((cur) => ({ gen: cur.gen + 1, value: r }));
    setWarehouseId((cur) => (r.warehouses.some((x) => x.id === cur) ? cur : ''));
  };

  const settle = (r: NewSalesOrderResult) => {
    switch (r.kind) {
      case 'created':
        setFieldErrors({});
        setNotice(null);
        onCreated(r.id, r.orderNumber);
        return;
      case 'invalid': {
        const errors: FieldErrors<NewOrderField> = {};
        if (r.fields.includes('customer_id')) errors.customer_id = NEW_SALES_ORDER.customerGone;
        if (r.fields.includes('ship_to_address_id')) errors.ship_to_address_id = NEW_SALES_ORDER.addressGone;
        if (r.fields.includes('warehouse_id')) errors.warehouse_id = NEW_SALES_ORDER.warehouseGone;
        if (errors.ship_to_address_id !== undefined && chosen !== null) void loadAddresses(chosen.id, true);
        if (errors.warehouse_id !== undefined) void rereadWarehousesAfterRefusal();
        if (r.formErrors) {
          show(
            NOT_CREATED,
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
        const first = NEW_ORDER_FIELDS.find((f) => errors[f] !== undefined);
        if (first) focusTo(first);
        return;
      }
      case 'refused':
        show(NOT_CREATED, r.message ?? REFUSED_WITHOUT_MESSAGE);
        return;
      case 'forbidden': {
        const label = (createCode !== null ? PERMISSION_LABELS[createCode]?.label : undefined) ?? '';
        show(
          NOT_CREATED,
          <p>
            {SALES_FORBIDDEN.before}
            <em>{label}</em>
            {SALES_FORBIDDEN.after}
          </p>,
        );
        return;
      }
      case 'not-found':
        show(NOT_CREATED, PAGE_STATES.notFoundInline);
        return;
      case 'unreachable':
        show(COULD_NOT_REACH, NEW_SALES_ORDER.interrupted);
        return;
      case 'server-error':
        show(WENT_WRONG, NEW_SALES_ORDER.interrupted);
        return;
      case 'session-ended':
        return;
    }
  };

  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    // The person's own unfinished input, caught on every press. Nothing is sent. Ship to's sentence only once a customer
    // is chosen: until then the field keeps "Choose a customer first." (key 50).
    const missing: FieldErrors<NewOrderField> = {};
    if (chosen === null) missing.customer_id = NEW_SALES_ORDER.customerRequired;
    else if (shipToId === '') missing.ship_to_address_id = NEW_SALES_ORDER.shipToRequired;
    if (warehouseId === '') missing.warehouse_id = NEW_SALES_ORDER.warehouseRequired;
    const first = NEW_ORDER_FIELDS.find((f) => missing[f] !== undefined);
    if (chosen === null || first !== undefined) {
      setNotice(null);
      setFieldErrors(missing);
      focusTo(first ?? 'customer_id');
      return;
    }
    setBusy(true);
    let r: NewSalesOrderResult;
    try {
      // `CUSTOMER_PAGE.currencyHint` (copy/customers.ts) tells people new orders use the customer's currency: change that hint
      // in the same commit if this stops sending `chosen.currency_code`.
      r = await create({ customer_id: chosen.id, ship_to_address_id: shipToId, warehouse_id: warehouseId, currency_code: chosen.currency_code });
    } catch {
      r = { kind: 'unreachable' };
    }
    // A 201 keeps the form busy: the page is already navigating, and a press before it lands would create a second draft.
    if (r.kind !== 'created') setBusy(false);
    settle(r);
  };

  const customerError = fieldErrors.customer_id;
  const describedBy = [customerHintId, customerError ? customerErrorId : null].filter(Boolean).join(' ');
  const w = warehouses.value;
  const warehouseLabels = new Map(w.kind === 'ok' ? w.warehouses.map((x) => [x.id, NEW_SALES_ORDER.warehouseOption(x.code, x.name)] as const) : []);
  const a = addresses.value;
  const addressLabels = new Map(a.kind === 'ok' ? a.addresses.map((x) => [x.id, NEW_SALES_ORDER.shipToOption(x.line, x.city, x.postal_code, x.country_code)] as const) : []);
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

  let shipTo: ReactNode;
  if (chosen === null || a.kind === 'none' || a.kind === 'loading') {
    // ST-4f: aria-disabled with its visible reason; no options to choose from yet. Wrapped in the same <div> as the `ok`
    // branch, so the slot keeps its element type and React keeps the focused <select> when the addresses arrive.
    shipTo = (
      <div>
        <SelectField
          ref={shipToRef}
          id="sales-order-ship-to"
          name="ship_to_address_id"
          label={NEW_SALES_ORDER.shipTo}
          options={[]}
          labelOf={() => ''}
          value=""
          onChange={() => undefined}
          hints={chosen === null ? [NEW_SALES_ORDER.chooseCustomerFirst] : [NEW_SALES_ORDER.addressesLoading]}
          error={fieldErrors.ship_to_address_id}
          prompt={NEW_SALES_ORDER.shipToPrompt}
          unavailable
        />
        {/* The `ok` branch's second child (the key 48 link), so both branches have the same children shape. */}
        {null}
      </div>
    );
  } else if (a.kind === 'ok') {
    const none = a.addresses.length === 0;
    shipTo = (
      <div>
        <SelectField
          ref={shipToRef}
          id="sales-order-ship-to"
          name="ship_to_address_id"
          label={NEW_SALES_ORDER.shipTo}
          options={a.addresses.map((x) => x.id)}
          labelOf={(id) => addressLabels.get(id) ?? ''}
          value={shipToId}
          onChange={(v) => {
            setShipToId(v);
            setFieldErrors(dropping('ship_to_address_id'));
          }}
          hints={none ? (canAddAddress ? [NEW_SALES_ORDER.noShippingAddress] : [NEW_SALES_ORDER.noShippingAddress, NEW_SALES_ORDER.shippingAddressesWhere]) : [NEW_SALES_ORDER.shipToHint]}
          error={fieldErrors.ship_to_address_id}
          prompt={NEW_SALES_ORDER.shipToPrompt}
        />
        {none && canAddAddress ? <Link href={`/customers/${chosen.id}`}>{NEW_SALES_ORDER.addShippingAddress}</Link> : null}
      </div>
    );
  } else if (a.kind === 'session-ended') {
    shipTo = null;
  } else if (a.kind === 'forbidden') {
    shipTo = (
      <div>
        {forbiddenLine(addressesViewCode)}
        {fieldError(fieldErrors.ship_to_address_id, shipToErrorRef)}
      </div>
    );
  } else {
    shipTo = (
      <div>
        <RegionError key={addresses.gen} heading={a.kind === 'unreachable' ? COULD_NOT_REACH : WENT_WRONG} body={NEW_SALES_ORDER.addressesLoadFailed} retrying={retryingAddresses} onRetry={() => void retryAddresses()} />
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
          {chosen !== null ? (
            <>
              <p>{CUSTOMER_CHOICES.chosen(chosen.code, chosen.name)}</p>
              <Button ref={changeRef} size="sm" aria-label={CUSTOMER_CHOICES.changeName} aria-describedby={describedBy} onClick={change}>
                {CUSTOMER_CHOICES.change}
              </Button>
            </>
          ) : (
            <Button ref={chooseRef} size="sm" loading={opening} aria-describedby={describedBy} onClick={() => void openChoices()}>
              {CUSTOMER_CHOICES.open}
            </Button>
          )}
          <span id={customerHintId} className={styles.hint}>
            {NEW_SALES_ORDER.customerHint}
          </span>
          {customerError ? (
            <span id={customerErrorId} className={styles.error}>
              <CircleAlert aria-hidden="true" width={16} height={16} strokeWidth={1.5} />
              <span>{customerError}</span>
            </span>
          ) : null}
        </fieldset>
        <div className={styles.choiceField}>
          <p>{NEW_SALES_ORDER.currency}</p>
          {chosen !== null ? (
            <>
              <p>{chosen.currency_code}</p>
              <p className={styles.hint}>{NEW_SALES_ORDER.currencyNote(chosen.currency_code)}</p>
            </>
          ) : (
            <p className={styles.muted}>{NEW_SALES_ORDER.currencyBeforeCustomer}</p>
          )}
        </div>
        {shipTo}
        {w.kind === 'ok' ? (
          <SelectField
            ref={warehouseRef}
            id="sales-order-warehouse"
            name="warehouse_id"
            label={NEW_SALES_ORDER.warehouse}
            options={w.warehouses.map((x) => x.id)}
            labelOf={(id) => warehouseLabels.get(id) ?? ''}
            value={warehouseId}
            onChange={(v) => {
              setWarehouseId(v);
              setFieldErrors(dropping('warehouse_id'));
            }}
            hints={w.warehouses.length > 0 ? [NEW_SALES_ORDER.warehouseHint] : [NEW_SALES_ORDER.warehouseHint, NEW_SALES_ORDER.noWarehouses]}
            error={fieldErrors.warehouse_id}
            prompt={NEW_SALES_ORDER.warehousePrompt}
          />
        ) : w.kind === 'session-ended' ? null : w.kind === 'forbidden' ? (
          <div>
            {forbiddenLine(warehousesViewCode)}
            {fieldError(fieldErrors.warehouse_id, warehouseErrorRef)}
          </div>
        ) : (
          <div>
            <RegionError key={warehouses.gen} heading={w.kind === 'unreachable' ? COULD_NOT_REACH : WENT_WRONG} body={NEW_SALES_ORDER.warehousesLoadFailed} retrying={retryingWarehouses} autoFocus={warehouses.gen > 0} onRetry={() => void retryWarehouses()} />
            {fieldError(fieldErrors.warehouse_id, warehouseErrorRef)}
          </div>
        )}
        <div className={styles.actions}>
          <Button type="submit" variant="primary" loading={busy}>
            {NEW_SALES_ORDER.submit}
          </Button>
          <Link href="/sales-orders">{NEW_SALES_ORDER.cancel}</Link>
        </div>
      </form>
      {/* A sibling AFTER the form (never inside it): a submit event inside the dialog's list bubbles through React's tree,
          so inside the form it would reach Create. The dialog holds no create action (L-5). */}
      {dialog !== null ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) closeChoices();
          }}
          title={CUSTOMER_CHOICES.title}
          description={null}
          initialFocusRef={initialFocus}
          fallbackFocusRef={chooseRef}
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
