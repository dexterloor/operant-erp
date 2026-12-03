'use client';

import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { OrderHeaderForm } from '@/components/sales/OrderHeaderForm';
import { RegionError } from '@/components/states/PageStates';
import { Banner } from '@/components/ui/Banner';
import { Chip } from '@/components/ui/Chip';
import { DateTime } from '@/components/ui/DateTime';
import { LiveRegion, useLiveRegion } from '@/components/ui/LiveRegion';
import { COULD_NOT_REACH, NOT_SAVED, WENT_WRONG } from '@/copy/headings';
import { SALES_ORDER_PAGE, salesCustomerRef, salesStatusLabel } from '@/copy/sales';
import type { SalesOrder } from '@/lib/api/sales';
import { ACTION_DEADLINES_MS, startDeadline } from '@/lib/bff/deadline';
import { readOf, type PageRequest, type ReadFailure } from '@/lib/bff/reads';
import { gateCode } from '@/lib/bff/surface';
import { renderMoney } from '@/lib/format/money';
import { loadSalesCustomerChoices, loadSalesOrder, loadSalesOrderLinesWithUnits, loadSalesShippingAddresses, loadSalesWarehouseChoices, type OrderLinesLoad, type SalesShippingAddressesLoad, type SalesWarehouseChoicesLoad } from '@/lib/sales/orders';
import type { OrderHeaderChange } from '@/lib/sales/results';
import { salesOrderSave } from '@/lib/sales/wired';
import { useArrivalMessage } from '../../arrivalMessage';
import { isPlainPrimaryClick, leaveArrivalTarget } from '../../arrivalTarget';
import { useApiCaller, useViewerTimeZone } from '../../BffProvider';
import listStyles from '../../Lists.module.css';
import { useCommittedState } from '../../useCommittedState';
import { CustomerChoiceList } from '../CustomerChoiceList';
import { SalesOrderDenied, SalesOrderNotFound } from '../SalesOrderStates';
import { LinesSection } from './LinesSection';
import styles from './SalesOrder.module.css';

// The order page (sales S-2; s2-ux-copy.md Revision 1 — FINAL §3; b4-architecture.md Revision 14 R14-1, R14-3, R14-5).
// Every total and price goes through `renderMoney` only (R14-5); every quantity is `renderQuantity` then the line item's
// unit (the unit join, in `LinesSection.tsx`). The header link to the fulfil page is the server's ONE decision
// (`fulfilLink`: Ship, Pick list or none; the codes never reach this component); a plain primary click on it leaves the
// arrival target `order`, so the fulfil page offers the way back here (R14-3). A deleted draft shows the ST-9 banner
// (no button until S-6) and the facts, and no note and no lines.
//
// Sales S-4a (s4a-fe-lead-confirms.md Revision 1 — FINAL D-2, D-10; s4a-ux-copy.md Revision 1 — FINAL F-A, F-E, F-F): a live
// draft's page is its header editor (`OrderHeaderForm`) for a viewer the server found passing ORDER_EDIT_GATES on the first
// render (`canEdit`, decided there and never because `edit` props arrived). The page holds COMMITTED state
// (`useCommittedState`: later props, from `router.refresh()` after a save, never replace it) under the stamp rule
// (items-i3-design.md §0a: a commit older than the one shown is dropped), with the lines as `{gen, value}`. Every reading
// Save commits arrives with its live lines and units (one reading: the Total and the rows agree, po-4a-red M-2); a deleted
// reading carries none. A re-read that failed is key 45's region error with Retry, below the status region; its Retry
// reads the order and, live, its lines and units, and commits them together. A refused Save whose reading removed the editor
// shows its sentence under Not saved at the page. After `saved` the page refreshes the router once (the `<title>` follows a
// customer change; D-10). No 204 floor: Delete arrives at S-6.

/** The first page of live customers, no search (every Change reads it afresh). */
const FIRST_CUSTOMERS: PageRequest = { q: '', cursor: null };
/** The id of the choice list's heading inside the editor's dialog (the core's focus target after a Retry, FE-R3 H-2). */
const CHOICES_HEADING_ID = 'sales-order-customer-choices-heading';

export interface SalesOrderEdit {
  /** The live warehouses, read on the server for the first render (a failure is the field's own state, F-C). */
  warehouses: SalesWarehouseChoicesLoad;
  /** The order's customer's shipping addresses, read on the server for the first render. */
  addresses: SalesShippingAddressesLoad;
  /** Key 48's tail: the viewer may add an address (`CreateCustomerAddress` and `GetCustomer`). */
  canAddAddress: boolean;
}

export interface SalesOrderPageProps {
  order: SalesOrder;
  /** Null: no lines section (a deleted draft, or a viewer who may not read the lines). */
  lines: OrderLinesLoad | null;
  /** Keys 42 / 42b, decided on the server (status, FULFIL_GATES and the shipping write's gate). */
  fulfilLink: 'ship' | 'pick-list' | null;
  /** The viewer's id, for Raised by's "(you)". */
  viewerId: string;
  canOpenCustomer: boolean;
  canOpenWarehouse: boolean;
  /** The viewer may read the order's lines (ListSalesOrderLines): a re-read then reads them with the order. */
  canReadLines?: boolean;
  /**
   * D-10: computed on the first render as a live draft plus `ORDER_EDIT_GATES.every(viewerMay)`. The editor shows while this
   * holds and the COMMITTED order is a live draft.
   */
  canEdit?: boolean;
  /** The editor's first-render loads; absent when `canEdit` is false. */
  edit?: SalesOrderEdit | null;
}

interface Shown {
  order: SalesOrder;
  lines: { gen: number; value: OrderLinesLoad } | null;
}
type Cause = Exclude<ReadFailure, 'session-ended' | 'forbidden' | 'not-found'>;

export function SalesOrderPage({ order: initial, lines: initialLines, fulfilLink, viewerId, canOpenCustomer, canOpenWarehouse, canReadLines = false, canEdit = false, edit = null }: SalesOrderPageProps) {
  const caller = useApiCaller();
  const router = useRouter();
  const timeZone = useViewerTimeZone();
  const { message, announce, clear } = useLiveRegion();
  // A deleted order never carries lines, from the first render on (the server reads none for it; `commit` keeps the rule).
  const firstLines: Shown['lines'] = initial.archived_at === null && initialLines !== null ? { gen: 0, value: initialLines } : null;
  const [shown, setShown] = useCommittedState<Shown>({ order: initial, lines: firstLines });
  const [swap, setSwap] = useState<'forbidden' | 'not-found' | null>(null);
  const [rereadError, setRereadError] = useState<{ gen: number; cause: Cause } | null>(null);
  const [retrying, setRetrying] = useState(false);
  // A refused Save whose reading removed the editor (F-E rows 1–2): its sentence, under Not saved, while the page shows an
  // order that is not an editable draft.
  const [staleRefusal, setStaleRefusal] = useState<{ gen: number; message: string } | null>(null);
  const staleHeading = useRef<HTMLHeadingElement>(null);
  const h1 = useRef<HTMLHeadingElement>(null);
  const id = initial.id;
  // Sales S-3 (key 51 `after`): the create page leaves "{number} was created as a draft." for this address; spoken once.
  useArrivalMessage(`/sales-orders/${id}`, announce);

  // The stamp rule: every commit is stamped with the moment its reading was requested; one older than what is shown is dropped.
  const stamps = useRef(0);
  const committedAsOf = useRef(0);
  const committedLines = useRef<Shown['lines']>(firstLines);
  const linesReads = useRef(0);
  // Whether the reading last committed is an editable draft, for the stale-refusal rule: decided from what was committed,
  // never from the render the Save was pressed in.
  const committedEditable = useRef(initial.archived_at === null && initial.status === 'draft');
  const stamp = useCallback(() => ++stamps.current, []);

  const failed = useCallback((f: ReadFailure, asOf: number) => {
    if (asOf < committedAsOf.current) return;
    if (f === 'session-ended') return;
    if (f === 'forbidden' || f === 'not-found') {
      setSwap(f);
      return;
    }
    setRereadError((cur) => ({ gen: (cur?.gen ?? 0) + 1, cause: f }));
  }, []);

  /**
   * Commits a reading. A deleted order drops its lines; a live one read with lines shows them under a new generation; a live
   * one read without lines keeps what is shown.
   */
  const commit = useCallback(
    async (order: SalesOrder, lines: OrderLinesLoad | null, asOf: number) => {
      if (asOf < committedAsOf.current) return;
      committedAsOf.current = asOf;
      committedEditable.current = order.archived_at === null && order.status === 'draft';
      setRereadError(null);
      if (committedEditable.current) setStaleRefusal(null);
      const next = order.archived_at !== null ? null : lines !== null ? { gen: ++linesReads.current, value: lines } : committedLines.current;
      committedLines.current = next;
      await setShown({ order, lines: next });
    },
    [setShown],
  );

  // The wiring is built when the action runs, not during render: `commit` writes the stamp refs (react-hooks/refs).
  const save = useCallback((changes: OrderHeaderChange) => salesOrderSave({ caller, id, stamp, readLines: canReadLines, setOrder: commit, onRereadFailed: failed })(changes), [caller, id, stamp, canReadLines, commit, failed]);
  // D-10: once per `saved`, so `generateMetadata` renders the `<title>` from the fresh order (a customer change renames it).
  const onSaved = useCallback(() => router.refresh(), [router]);
  const onRefusedStale = useCallback((text: string) => {
    // A newer reading made the page an editable draft again: the refusal describes nothing on screen and is not kept.
    if (committedEditable.current) return;
    setStaleRefusal((cur) => ({ gen: (cur?.gen ?? 0) + 1, message: text }));
  }, []);
  // The editor's browser reads (the S-3 create page's), each under the `reread` deadline.
  const readCustomers = useCallback(async () => {
    const d = startDeadline(ACTION_DEADLINES_MS.reread);
    try {
      return await loadSalesCustomerChoices(readOf(caller), FIRST_CUSTOMERS, d.signal);
    } finally {
      d.cancel();
    }
  }, [caller]);
  const readAddresses = useCallback(
    async (customerId: string) => {
      const d = startDeadline(ACTION_DEADLINES_MS.reread);
      try {
        return await loadSalesShippingAddresses(readOf(caller), customerId, d.signal);
      } finally {
        d.cancel();
      }
    },
    [caller],
  );
  const reloadWarehouses = useCallback(async () => {
    const d = startDeadline(ACTION_DEADLINES_MS.reread);
    try {
      return await loadSalesWarehouseChoices(readOf(caller), d.signal);
    } finally {
      d.cancel();
    }
  }, [caller]);

  // Key 45's Retry: the order and, live, its lines and units, committed together (D-2).
  const retry = async () => {
    if (retrying) return;
    setRetrying(true);
    const mine = ++stamps.current;
    const d = startDeadline(ACTION_DEADLINES_MS.reread);
    const r = await loadSalesOrder(readOf(caller), id, d.signal).catch(() => ({ kind: 'server-error' as const }));
    const lines = r.kind === 'ok' && r.order.archived_at === null && canReadLines ? await loadSalesOrderLinesWithUnits(readOf(caller), id, d.signal).catch((): OrderLinesLoad => ({ kind: 'server-error' })) : null;
    d.cancel();
    setRetrying(false);
    if (committedAsOf.current > mine) return;
    if (r.kind === 'ok') {
      await commit(r.order, lines, mine);
      h1.current?.focus();
    } else failed(r.kind, mine);
  };

  const order = shown.order;
  const editorShown = canEdit && edit !== null && order.archived_at === null && order.status === 'draft';
  // After the commit that renders the stale banner (focus never runs ahead of what it lands on).
  const staleGen = staleRefusal?.gen ?? null;
  useLayoutEffect(() => {
    if (staleGen !== null) staleHeading.current?.focus();
  }, [staleGen]);

  if (swap === 'forbidden') return <SalesOrderDenied operation="GetSalesOrder" />;
  if (swap === 'not-found') return <SalesOrderNotFound />;

  const s = order.status;
  const fulfilHref = `/sales-orders/${order.id}/fulfil`;
  const customerText = salesCustomerRef(order.customer.code, order.customer.name);
  const customer = canOpenCustomer ? <Link href={`/customers/${order.customer.id}`}>{customerText}</Link> : customerText;
  const warehouse = canOpenWarehouse ? <Link href={`/warehouses/${order.warehouse.id}`}>{order.warehouse.name}</Link> : order.warehouse.name;
  const raisedBy = order.created_by === null ? SALES_ORDER_PAGE.raisedByUnknown : order.created_by.id === viewerId ? SALES_ORDER_PAGE.raisedByYou(order.created_by.display_name) : order.created_by.display_name;
  return (
    <section className={listStyles.page}>
      <header className={listStyles.header}>
        <h1 ref={h1} tabIndex={-1}>
          {SALES_ORDER_PAGE.title(order.order_number, order.customer.code, order.customer.name)}
        </h1>
        <Chip>{salesStatusLabel(s)}</Chip>
        {fulfilLink !== null ? (
          <Link
            href={fulfilHref}
            onClick={(e) => {
              if (isPlainPrimaryClick(e)) leaveArrivalTarget(fulfilHref, { kind: 'order' });
            }}
          >
            {fulfilLink === 'ship' ? SALES_ORDER_PAGE.ship : SALES_ORDER_PAGE.pickList}
          </Link>
        ) : null}
      </header>
      {/* Mounted from first render, above every branch below, so it never arrives already speaking. */}
      <LiveRegion message={message} visuallyHidden />
      {rereadError ? (
        <RegionError key={`reread-${rereadError.gen}`} heading={rereadError.cause === 'unreachable' ? COULD_NOT_REACH : WENT_WRONG} body={SALES_ORDER_PAGE.rereadFailed} retrying={retrying} onRetry={() => void retry()} />
      ) : null}
      {staleRefusal && !editorShown ? (
        <Banner key={`stale-${staleRefusal.gen}`} tone="danger" live="none" heading={NOT_SAVED} ref={staleHeading}>
          <p>{staleRefusal.message}</p>
        </Banner>
      ) : null}
      {order.archived_at !== null ? (
        <Banner
          tone="neutral"
          heading={
            <>
              {SALES_ORDER_PAGE.deletedBefore}
              <DateTime value={order.archived_at} form="date" timeZone={timeZone} />
              {SALES_ORDER_PAGE.deletedAfter}
            </>
          }
        />
      ) : null}
      {editorShown ? (
        <OrderHeaderForm
          order={order}
          customer={customer}
          warehouse={warehouse}
          warehouses={edit.warehouses}
          addresses={edit.addresses}
          canAddAddress={edit.canAddAddress}
          readCustomers={readCustomers}
          customerList={(load, onChoose) => <CustomerChoiceList initial={load} onChoose={onChoose} headingId={CHOICES_HEADING_ID} />}
          readAddresses={readAddresses}
          reloadWarehouses={reloadWarehouses}
          save={save}
          editCode={gateCode('UpdateSalesOrder')}
          warehousesViewCode={gateCode('ListWarehouses')}
          addressesViewCode={gateCode('ListCustomerAddresses')}
          announce={announce}
          fallbackFocusRef={h1}
          onSaved={onSaved}
          onSaveStarted={clear}
          onRefusedStale={onRefusedStale}
        />
      ) : null}
      <dl className={styles.fields}>
        {!editorShown ? (
          <>
            <dt>{SALES_ORDER_PAGE.customer}</dt>
            <dd>{customer}</dd>
            <dt>{SALES_ORDER_PAGE.warehouse}</dt>
            <dd>{warehouse}</dd>
            <dt>{SALES_ORDER_PAGE.shipTo}</dt>
            <dd>
              {order.ship_to_line}
              <br />
              {`${order.ship_to_city} ${order.ship_to_postal_code}`}
              <br />
              {order.ship_to_country_code}
            </dd>
            <dt>{SALES_ORDER_PAGE.currency}</dt>
            <dd>{order.currency_code}</dd>
          </>
        ) : null}
        {order.ordered_at !== null ? (
          <>
            <dt>{SALES_ORDER_PAGE.orderedOn}</dt>
            <dd>
              <DateTime value={order.ordered_at} form="date-time" timeZone={timeZone} />
            </dd>
          </>
        ) : null}
        <dt>{SALES_ORDER_PAGE.raisedBy}</dt>
        <dd>{raisedBy}</dd>
        <dt>{SALES_ORDER_PAGE.total}</dt>
        <dd>{renderMoney(order.total_amount, order.currency_code)}</dd>
      </dl>
      {order.archived_at === null ? (
        <div className={styles.notes}>
          {s === 'draft' ? <p>{SALES_ORDER_PAGE.draftNote}</p> : null}
          {s === 'confirmed' || s === 'partially_fulfilled' ? <p>{SALES_ORDER_PAGE.confirmedNote}</p> : null}
          {s === 'fulfilled' ? <p>{SALES_ORDER_PAGE.closedFulfilled}</p> : null}
          {s === 'cancelled' ? <p>{SALES_ORDER_PAGE.closedCancelled}</p> : null}
        </div>
      ) : null}
      {shown.lines !== null ? <LinesSection orderId={order.id} status={s} currency={order.currency_code} lines={shown.lines} announce={announce} /> : null}
    </section>
  );
}
