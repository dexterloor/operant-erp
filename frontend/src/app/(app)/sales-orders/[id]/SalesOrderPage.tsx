'use client';

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CancelSalesOrderDialog } from '@/components/sales/CancelSalesOrderDialog';
import { ConfirmSalesOrderDialog } from '@/components/sales/ConfirmSalesOrderDialog';
import { DeleteDialog } from '@/components/records/DeleteDialog';
import { RestoreActions } from '@/components/records/RestoreActions';
import { OrderHeaderForm } from '@/components/sales/OrderHeaderForm';
import { RegionError } from '@/components/states/PageStates';
import { Banner } from '@/components/ui/Banner';
import { Button } from '@/components/ui/Button';
import { StatusChip } from '@/components/ui/StatusChip';
import { DateTime } from '@/components/ui/DateTime';
import { LiveRegion, useLiveRegion } from '@/components/ui/LiveRegion';
import { COULD_NOT_REACH, NOT_SAVED, REFUSED_WITHOUT_MESSAGE, WENT_WRONG } from '@/copy/headings';
import { CANCEL_SALES_ORDER, CONFIRM_SALES_ORDER, DELETE_SALES_ORDER, RESTORE_SALES_ORDER, SALES_FORBIDDEN, SALES_ORDER_PAGE, SALES_STATUS, salesCustomerRef, salesStatusLabel } from '@/copy/sales';
import { PAGE_STATES, pageTitle } from '@/copy/shell';
import { SALES_ORDER_RESTORE_REFUSAL, SALES_ORDER_TRANSITION_REFUSAL, type SalesOrder, type SalesOrderLine } from '@/lib/api/sales';
import { ACTION_DEADLINES_MS, startDeadline } from '@/lib/bff/deadline';
import { heldKey } from '@/lib/bff/heldKey';
import { readOf, type PageRequest, type ReadFailure } from '@/lib/bff/reads';
import { gateCode } from '@/lib/bff/surface';
import { renderMoney } from '@/lib/format/money';
import type { DeleteResult } from '@/lib/results';
import { loadDeletedSalesOrderLines, loadSalesCustomerChoices, loadSalesItemChoices, loadSalesOrder, loadSalesOrderLines, loadSalesShippingAddresses, loadSalesWarehouseChoices, type DeletedOrderLinesLoad, type OrderLinesLoad, type SalesShippingAddressesLoad, type SalesWarehouseChoicesLoad } from '@/lib/sales/orders';
import type { ShipmentsLoad } from '@/lib/sales/shipments';
import { expectedVersion, isCancellable, isShippable, type AddLineState, type AddSalesLineValues, type SalesOrderCancelDialogResult, type SalesOrderConfirmDialogResult, type SalesOrderRestoreOutcome, type OrderHeaderChange, type SalesLineChange } from '@/lib/sales/results';
import { salesOrderCancel, salesOrderConfirm, salesOrderDelete, salesOrderRestore, salesOrderLineCreate, salesOrderLineDelete, salesOrderLineRestore, salesOrderLineSave, salesOrderSave, shippedIn, type SalesOrderWiring } from '@/lib/sales/wired';
import { statusChip } from '@/styles/tokens';
import { useArrivalMessage } from '../../arrivalMessage';
import { isPlainPrimaryClick, leaveArrivalTarget } from '../../arrivalTarget';
import { useApiCaller, useViewerTimeZone } from '../../BffProvider';
import { HistorySection, type PageHistory } from '../../HistorySection';
import listStyles from '../../Lists.module.css';
import { useCommittedState } from '../../useCommittedState';
import { CustomerChoiceList } from '../CustomerChoiceList';
import { SalesOrderDenied, SalesOrderNotFound } from '../SalesOrderStates';
import { LinesSection } from './LinesSection';
import { ShipmentsSection } from './ShipmentsSection';
import styles from './SalesOrder.module.css';

// The order page (sales S-2; s2-ux-copy.md Revision 1 — FINAL §3; b4-architecture.md Revision 14 R14-1, R14-3, R14-5).
// Every total and price goes through `renderMoney` only (R14-5); every quantity is `renderQuantity` then the line's own
// unit, as served. The header link to the fulfil page: the server decides its kind from
// permissions alone (`fulfilAccess`: Ship, Pick list or none; the codes never reach this component) and this page shows it
// only while the COMMITTED order is live and confirmed or partly shipped (S-5b D-4: a cancel hides it with no server render);
// a plain primary click on it leaves the arrival target `order`, so the fulfil page offers the way back here (R14-3). A deleted draft shows the ST-9 banner
// (with Restore order since S-6a, below) and the facts, and no note and no lines.
//
// Sales S-4a (s4a-fe-lead-confirms.md Revision 1 — FINAL D-2, D-10; s4a-ux-copy.md Revision 1 — FINAL F-A, F-E, F-F): a live
// draft's page is its header editor (`OrderHeaderForm`) for a viewer the server found passing ORDER_EDIT_GATES on the first
// render (`canEdit`, decided there and never because `edit` props arrived). The page holds COMMITTED state
// (`useCommittedState`: the props are the first render's only; nothing refreshes the router except Delete's close (R10-8's shape; S-6 D-1), and later props never replace it) under the stamp rule
// (items-i3-design.md §0a: a commit older than the one shown is dropped), with the lines as `{gen, value}`. Every reading
// Save commits arrives with its live lines (one reading: the Total and the rows agree, po-4a-red M-2); a deleted reading
// carries none. A re-read that failed is key 45's region error with Retry, below the status region; its Retry reads the
// order and, live, its lines, and commits them together. A refused Save whose reading removed the editor shows its sentence
// under Not saved at the page.
//
// Sales S-4b1 (s4b-fe-lead-confirms.md Revision 1 — FINAL F-2 items 3–5, 8–10, 12): the lines are `{gen, value, asOf}`,
// each with its own unit. Every write's re-read is stamped immediately before it is sent; a reading requested later wins,
// an older one is dropped; a line row's own 200 body carries the stamp of its header re-read. Add line and Save line run
// one at a time (`lineWrites`, `begin()` synchronous, `end()` in a `finally`); the header Save and key 45's Retry run
// outside it. Add line's ONE Idempotency-Key holder is made once per page instance here and passed into every per-call
// wiring. The tab title follows every commit: `document.title` is written from the committed order whenever its
// `pageTitle(…)` string changes (no router refresh: D-13 reversed, FE-R20 (a)).
//
// Sales S-5b (s5-fe-lead-design.md Revision 1 — FINAL F-2, F-4, F-6, with its "Final-check fixes applied" A-1, A-3): a live
// confirmed or partly shipped order offers **Cancel order** in the header for a viewer the server found passing CANCEL_GATES
// (`canCancel`, permission-only), through `components/sales/CancelSalesOrderDialog` (one optional Reason, dismiss Keep
// order). The press opens nothing while a line write is in flight. `salesOrderCancel` commits its re-read (never the lines
// shown before the press); after a 200 the dialog closes, the h1 takes focus and the after-sentence is spoken (`afterPartly`
// when the committed lines show anything shipped, `after` when they show nothing; with no lines read, the status held
// before the press decides). The repeat-press flag (`cancelInterrupted`) is held HERE, never by the dialog: set when the
// dialog shows `interrupted`, cleared only by a reading committed after the lost answer (an answer that settles the question
// commits one, unless its re-read fails; "busy", a 403 or a refusal with no known rule says nothing about that press), so a
// status refusal whose re-read is cancelled closes as a success only when an earlier press lost its answer. A dismiss after
// any answer re-reads the order (no router refresh).
//
// Sales S-5a (s5-fe-lead-design.md Revision 1 — FINAL F-2…F-4, F-6, with its "Final-check fixes applied" A-1…A-6, A-13): a
// live draft offers **Confirm order** first in the header for a viewer the server found passing CONFIRM_GATES (`canConfirm`,
// permission-only), through `components/sales/ConfirmSalesOrderDialog`. It is unavailable with a visible reason, the first
// that holds: the header editor holds a change not saved (`headerDirty`), typed line text is hidden by a failed lines read
// (`linesHiddenDirty`), a line row holds a change not saved (`dirtyLines`). The Add line row never blocks: its state
// (`addState`) only chooses the dialog's first note. Confirm order and Cancel order open nothing while a line write or a
// header Save is in flight (`lineBusy`, `headerSaving`). `salesOrderConfirm` commits its re-read; after a 200 the dialog
// closes, the h1 takes focus and the region speaks `after` with the warehouse of the 200 body, then every key-61c note that
// holds, comparing the 200 body's identities (customer id, the four ship-to strings, total, warehouse id) with the order as
// the dialog opened. The repeat-press flag (`confirmInterrupted`) is held HERE, like Cancel's: a status refusal whose re-read
// shows the order confirmed, further on, or cancelled since closes only when an earlier press lost its answer: the region says it
// is confirmed and never by whom, and whether the order or its lines had changed since the dialog opened.
//
// BK-66: a confirmation names the version of the order and lines the person read, so the server refuses it when either changed
// since. The page keeps `linesVersion`, the version of the order the lines it last showed were read after, and sends the lower of
// that and the order's own (`expectedVersion`), worked out when the dialog opens. A lines read that fails changes nothing: what
// was read is still what was read, but Confirm order is unavailable, with a reason after the unsaved-change ones, while the lines
// area shows it. Refused as changed, the dialog shows the server's sentence and Go back, which re-reads both and says so
// (`readAgain`, beside the button and spoken, until the next commit or the next opening).
//
// Sales S-6a (s6-fe-lead-design.md Revision 1 — FINAL R1-3, R1-4, D-2, with its "Final-check fixes applied"; s6-ux-copy.md
// Revision 1 — FINAL F-4): a deleted draft's key-44 banner is the shared `RestoreActions`, with **Restore order** for a viewer
// the server found passing RESTORE_GATES (`canRestore`, permission-only), no dialog. `salesOrderRestore` commits its re-read
// (the order, its lines, a live draft's deleted lines); the banner then focuses the h1 and speaks the
// after-sentence. Its wiring's `onRereadFailed` is `flushSync`'d, so key 45 mounts before that focus (M-F1). The refusal
// sentences are chosen here by rule code from the committed order (D-5); only the served sentences of contention and
// the deleted-item rule (BK-62) pass. The repeat-press flag (`restoreInterrupted`) is held HERE, like Cancel's and Confirm's,
// and captured before the press. D-2: `canEdit` is permission-only; the editor's two loads are page state (`editLoads`,
// the props' on the first render only),
// read again after a restore (`onRestored`) under `editGen`, which only a Restore press moves. Restore refreshes no router.
//
// Sales S-6b (s6-fe-lead-design.md Revision 1 — FINAL R1-3, R1-4, R1-6, with its "Final-check fixes applied"; s6-ux-copy.md
// Revision 1 — FINAL F-3, F-4): a live draft offers **Delete order** in the header after Confirm order for a viewer the server
// found passing DELETE_GATES (`canDelete`, permission-only), through the shared `components/records/DeleteDialog` (dismiss Go
// back). The press opens nothing while a line write or a header Save is in flight; Delete is never unavailable for unsaved work:
// the dialog warns instead, from a snapshot taken at open, and its body says what moves from the lines shown. A 204 raises the
// page's floor to the delete's re-read stamp (`onDeleted`, no `editGen` move), and `salesOrderDelete` commits that re-read.
// The close (R10-8's shape): the dialog closes, the h1 takes focus, the region says "… was deleted." (or "…and has since
// been restored." when the committed reading is live), and the router cache is refreshed once. A 204 whose re-read failed
// (`deletedHere`) hides every action, the editor, the line actions, the Deleted lines and the note until a commit that is not
// dropped clears it. Every refusal is final and named here from the cut's re-read (the order number never changes); only
// contention's served sentence passes. The repeat-press flag (`deleteInterrupted`) is held HERE, captured before the press.
// Any other close after an answer re-reads the order; a reading that is not a live draft moves focus to the h1.
//
// Shipments F-1b (f1-fe-lead-design.md D-6, D-7; f1-ux-copy.md Revision 1 — FINAL key 71; b4-architecture.md Revision 15
// R15-1): after Lines, the order's Shipments section (`ShipmentsSection`), from the server's first page (`shipments`, read only
// for a live, non-draft order and a ListFulfilments holder). It shows while the committed order is live, not a draft and not
// deleted here, and only when the server gave it a load, so a draft confirmed on this page shows none until the page is next
// loaded (F1-R3). Its empty sentence follows the committed status: a Cancel on the page switches it, with no server render.
//
// Last, the order's History, from the server's first page. It reads itself again when the committed order's status or deleted time
// changes, because Cancel, Confirm and Restore refresh no router.

/** The first page of live customers, no search (every Change reads it afresh). */
const FIRST_CUSTOMERS: PageRequest = { q: '', cursor: null };
/** The id of the choice list's heading inside the editor's dialog (the core's focus target after a Retry, FE-R3 H-2). */
const CHOICES_HEADING_ID = 'sales-order-customer-choices-heading';
/** The first page of live items, no search (every Choose an item / Change reads it afresh). */
const FIRST_ITEMS: PageRequest = { q: '', cursor: null };

/**
 * Key 61c (A-13: identities, never display text): every note that holds, in order, comparing what was confirmed (`got`) with
 * the order as the dialog opened: the customer and the ship-to together (`customerAndShipToChanged`), else each alone; then
 * the total (served string); then the warehouse. Each note shows the compared reading's own display fields.
 */
function confirmNotes(opened: SalesOrder, got: SalesOrder): string[] {
  const out: string[] = [];
  const customer = opened.customer.id !== got.customer.id;
  const shipTo = opened.ship_to_line !== got.ship_to_line || opened.ship_to_city !== got.ship_to_city || opened.ship_to_postal_code !== got.ship_to_postal_code || opened.ship_to_country_code !== got.ship_to_country_code;
  if (customer && shipTo) out.push(CONFIRM_SALES_ORDER.customerAndShipToChanged(got.customer.code, got.customer.name, got.ship_to_line, got.ship_to_city, got.ship_to_postal_code, got.ship_to_country_code));
  else if (customer) out.push(CONFIRM_SALES_ORDER.customerChanged(got.customer.code, got.customer.name));
  else if (shipTo) out.push(CONFIRM_SALES_ORDER.shipToChanged(got.ship_to_line, got.ship_to_city, got.ship_to_postal_code, got.ship_to_country_code));
  if (opened.total_amount !== got.total_amount) out.push(CONFIRM_SALES_ORDER.totalChanged(renderMoney(got.total_amount, got.currency_code)));
  if (opened.warehouse.id !== got.warehouse.id) out.push(CONFIRM_SALES_ORDER.warehouseChanged(got.warehouse.name));
  return out;
}

/** Whether these are the same lines as they were read: same ids, items, quantities and prices (raw served strings). */
function sameLines(read: readonly SalesOrderLine[], now: readonly SalesOrderLine[]): boolean {
  const byId = new Map(read.map((l) => [l.id, l]));
  return (
    read.length === now.length &&
    now.every((l) => {
      const was = byId.get(l.id);
      return was !== undefined && was.inventory_item.id === l.inventory_item.id && was.quantity === l.quantity && was.unit_price === l.unit_price;
    })
  );
}

export interface SalesOrderEdit {
  /** The live warehouses, read on the server for the first render (a failure is the field's own state, F-C). */
  warehouses: SalesWarehouseChoicesLoad;
  /** The order's customer's shipping addresses, read on the server for the first render. */
  addresses: SalesShippingAddressesLoad;
}

export interface SalesOrderPageProps {
  order: SalesOrder;
  /** Null: no lines section (a deleted draft, or a viewer who may not read the lines). */
  lines: OrderLinesLoad | null;
  /**
   * Keys 42 / 42b: the link's kind, decided on the server from permissions alone (FULFIL_GATES, then the shipping write's
   * gate); shown only while the committed order is live and confirmed or partly shipped.
   */
  fulfilAccess: 'ship' | 'pick-list' | null;
  /** The viewer's id, for Raised by's "(you)". */
  viewerId: string;
  canOpenCustomer: boolean;
  canOpenWarehouse: boolean;
  /** The viewer may read the order's lines (ListSalesOrderLines): a re-read then reads them with the order. */
  canReadLines?: boolean;
  /**
   * S-6a D-2: `ORDER_EDIT_GATES.every(viewerMay)` alone, decided on the server. The editor shows while this holds, its loads
   * are held (`edit` on the first render, or read after a restore) and the COMMITTED order is a live draft.
   */
  canEdit?: boolean;
  /** Key 48's tail, permission-only (S-6a D-2): the viewer may add an address (`CreateCustomerAddress` and `GetCustomer`). */
  canAddAddress?: boolean;
  /** S-4b1: `LINE_ADD_GATES.every(viewerMay)`, decided on the server only. Add line shows while it holds, the committed order is a live draft and the lines shown are ok. */
  canAddLine?: boolean;
  /** S-4b1: `LINE_EDIT_GATES.every(viewerMay)`, decided on the server only (the same three conditions for the edit rows). */
  canEditLine?: boolean;
  /** The editor's first-render loads, read on the server only for a live draft and `canEdit`; else null (read after a restore). */
  edit?: SalesOrderEdit | null;
  /** S-4b2: `LINE_DELETE_GATES.every(viewerMay)`, decided on the server only (the edit rows' three conditions). */
  canDeleteLine?: boolean;
  /** S-4b2: `LINE_RESTORE_GATES.every(viewerMay)`, decided on the server only: Restore and the Deleted lines section. */
  canRestoreLine?: boolean;
  /** S-4b2: the live draft's deleted lines, read on the server while `canRestoreLine` and the lines are read; else null. */
  deletedLines?: DeletedOrderLinesLoad | null;
  /** S-5b: `CANCEL_GATES.every(viewerMay)`, decided on the server only; Cancel order shows while the committed order is cancellable. */
  canCancel?: boolean;
  /** S-5a: `CONFIRM_GATES.every(viewerMay)`, decided on the server only; Confirm order shows while the committed order is a live draft. */
  canConfirm?: boolean;
  /** S-6a: `RESTORE_GATES.every(viewerMay)`, decided on the server only; Restore order shows in a deleted draft's banner. */
  canRestore?: boolean;
  /** S-6b: `DELETE_GATES.every(viewerMay)`, decided on the server only; Delete order shows while the committed order is a live draft not deleted here. */
  canDelete?: boolean;
  /**
   * Shipments F-1b (UX key 71; D-7): the Shipments section's first page (ListFulfilments with this order's id as its fixed
   * filter, R10-4), read on the server only when the first reading is live and not a draft and the viewer may use
   * ListFulfilments (A-20: absent, not fetched, otherwise); else null. Shown while the order on the page is live, not a draft
   * and not deleted here (the current status; `shipments !== null` stays in the condition, so a draft confirmed on this page
   * shows no section until the page is next loaded, F1-R3).
   */
  shipments?: ShipmentsLoad | null;
  /** Shipments F-1b: `SHIPMENT_GATES.every(viewerMay)`, decided on the server; each shipment number links to its page only then. */
  canOpenShipment?: boolean;
  /** The order's History, read by the server after the order, or null for a viewer who may not read it. Shown last, at every status. */
  history?: PageHistory | null;
}

type LinesRead = Extract<OrderLinesLoad, { kind: 'ok' }>;
interface Shown {
  order: SalesOrder;
  lines: { gen: number; value: OrderLinesLoad; asOf: number } | null;
  /** S-4b2: the committed Deleted lines reading, or null (not read, or not a live draft). */
  deleted: { gen: number; value: DeletedOrderLinesLoad } | null;
}
type Cause = Exclude<ReadFailure, 'session-ended' | 'forbidden' | 'not-found'>;

export function SalesOrderPage({ order: initial, lines: initialLines, fulfilAccess, viewerId, canOpenCustomer, canOpenWarehouse, canReadLines = false, canEdit = false, canAddAddress = false, canAddLine = false, canEditLine = false, edit = null, canDeleteLine = false, canRestoreLine = false, deletedLines = null, canCancel = false, canConfirm = false, canRestore = false, canDelete = false, shipments = null, canOpenShipment = false, history = null }: SalesOrderPageProps) {
  const caller = useApiCaller();
  const router = useRouter();
  const timeZone = useViewerTimeZone();
  const { message, announce, clear } = useLiveRegion();
  // A deleted order never carries lines, from the first render on (the server reads none for it; `commit` keeps the rule).
  const firstLines: Shown['lines'] = initial.archived_at === null && initialLines !== null ? { gen: 0, value: initialLines, asOf: 0 } : null;
  const firstDeleted: Shown['deleted'] = firstLines !== null && deletedLines !== null ? { gen: 0, value: deletedLines } : null;
  const [shown, setShown] = useCommittedState<Shown>({ order: initial, lines: firstLines, deleted: firstDeleted });
  // S-4b2: the deleted lines are read with every commit that carries live lines, only while the page can show them.
  const readDeleted = canRestoreLine && canReadLines;
  const [swap, setSwap] = useState<'forbidden' | 'not-found' | null>(null);
  const [rereadError, setRereadError] = useState<{ gen: number; cause: Cause } | null>(null);
  const [retrying, setRetrying] = useState(false);
  // A refused Save whose reading removed the editor (F-E rows 1–2): its sentence, under Not saved, while the page shows an
  // order that is not an editable draft.
  const [staleRefusal, setStaleRefusal] = useState<{ gen: number; message: string; heading: string } | null>(null);
  const staleHeading = useRef<HTMLHeadingElement>(null);
  const h1 = useRef<HTMLHeadingElement>(null);
  const id = initial.id;
  // Sales S-3 (key 51 `after`): the create page leaves "{number} was created as a draft." for this address; spoken once.
  useArrivalMessage(`/sales-orders/${id}`, announce);

  // The stamp rule: every commit is stamped with the moment its reading was requested; one older than what is shown is dropped.
  const stamps = useRef(0);
  const committedAsOf = useRef(0);
  const committedLines = useRef<Shown['lines']>(firstLines);
  const committedDeleted = useRef<Shown['deleted']>(firstDeleted);
  const deletedReads = useRef(0);
  const linesReads = useRef(0);
  // Whether the reading last committed is an editable draft, for the stale-refusal rule: decided from what was committed,
  // never from the render the Save was pressed in.
  const committedEditable = useRef(initial.archived_at === null && initial.status === 'draft');
  const stamp = useCallback(() => ++stamps.current, []);
  // S-5b A-3: Cancel order's repeat-press flag, held by the page (a reopened dialog keeps it): the stamp at the moment the
  // dialog showed `interrupted`, or null. Any reading committed with a later stamp clears it.
  const cancelInterrupted = useRef<number | null>(null);
  // S-5a A-3: Confirm order's repeat-press flag, held the same way (one per operation).
  const confirmInterrupted = useRef<number | null>(null);
  // The status of the reading last committed, read at each Cancel order press (D-12: "the status before the press").
  const committedStatus = useRef(initial.status);
  // S-6a: the reading last committed (the refusal sentences' names, `onRestored`'s customer), and whether it is deleted.
  const committedOrder = useRef(initial);
  const committedArchived = useRef(initial.archived_at !== null);
  // S-6a: Restore order's repeat-press flag, held like Cancel's and Confirm's (the stamp at the lost answer, or null).
  const restoreInterrupted = useRef<number | null>(null);
  // S-6a D-2: the editor's loads, the props' on the first render only; set again only by `onRestored`'s reads.
  const [editLoads, setEditLoads] = useState<SalesOrderEdit | null>(edit);
  // S-6a H-1: moved only by a Restore press, so the reads of an older restore never land over a newer one's.
  const editGen = useRef(0);
  // S-6b: Delete order's repeat-press flag, held like the others (the stamp at the lost answer, or null).
  const deleteInterrupted = useRef<number | null>(null);
  // BK-66: the lines last shown here, with the version of the order they were read after; null while none were. Set by every OK reading
  // of the live lines the page shows (the first, each commit's, the section's Retry); never changed or cleared by a failed one or
  // by a deleted order.
  const [linesRead, setLinesRead] = useState<LinesRead | null>(firstLines !== null && firstLines.value.kind === 'ok' ? firstLines.value : null);
  const linesVersion = linesRead?.orderVersion ?? null;
  // BK-66: the lines generation whose failed read the section's own Retry replaced, by the lines or by "not allowed" (the page's
  // own value stays the failed one): Confirm order asks for no Retry then.
  const [answeredGen, setAnsweredGen] = useState<number | null>(null);
  const linesFailedId = useId();
  // FE-R44: what Go back says once it has read again an order that was refused as changed; the next commit clears it.
  const [readAgain, setReadAgain] = useState<string | null>(null);
  // S-6b: a 204 seen here whose re-read has not been committed (it failed): every action and the note are hidden until a
  // commit that is not dropped, which is newer than the 204, clears it.
  const [deletedHere, setDeletedHere] = useState(false);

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
    async (order: SalesOrder, lines: OrderLinesLoad | null, asOf: number, deletedRead?: DeletedOrderLinesLoad) => {
      if (asOf < committedAsOf.current) return;
      committedAsOf.current = asOf;
      committedStatus.current = order.status;
      committedOrder.current = order;
      committedArchived.current = order.archived_at !== null;
      if (cancelInterrupted.current !== null && asOf > cancelInterrupted.current) cancelInterrupted.current = null;
      if (confirmInterrupted.current !== null && asOf > confirmInterrupted.current) confirmInterrupted.current = null;
      if (restoreInterrupted.current !== null && asOf > restoreInterrupted.current) restoreInterrupted.current = null;
      if (deleteInterrupted.current !== null && asOf > deleteInterrupted.current) deleteInterrupted.current = null;
      // S-6b (L-F2): a commit that is not dropped is newer than a 204 seen here: it clears that fact (a restore then turns the page live).
      setDeletedHere(false);
      committedEditable.current = order.archived_at === null && order.status === 'draft';
      setRereadError(null);
      setReadAgain(null);
      if (committedEditable.current) setStaleRefusal(null);
      const next = order.archived_at !== null ? null : lines !== null ? { gen: ++linesReads.current, value: lines, asOf } : committedLines.current;
      committedLines.current = next;
      if (next !== null && lines !== null && lines.kind === 'ok') setLinesRead(lines);
      // A reading that is not a live draft shows no Deleted lines; a live draft read with them replaces them; else kept.
      const liveDraftRead = order.archived_at === null && order.status === 'draft';
      const nextDeleted = !liveDraftRead ? null : deletedRead !== undefined ? { gen: ++deletedReads.current, value: deletedRead } : committedDeleted.current;
      committedDeleted.current = nextDeleted;
      await setShown({ order, lines: next, deleted: nextDeleted });
    },
    [setShown],
  );
  // BK-66: the lines section's own Retry. An answer to a press under an older generation is not shown, so it is not kept.
  const onLinesRead = useCallback((answer: OrderLinesLoad, from: number) => {
    if (committedLines.current?.gen !== from) return;
    if (answer.kind === 'ok') setLinesRead(answer);
    if (answer.kind === 'ok' || answer.kind === 'forbidden') setAnsweredGen(from);
  }, []);

  // S-5a F-3 (the purchasing PO-8 H-1 twin): a header Save is in flight from its press until its answer has been handled (its
  // re-read included). Confirm order and Cancel order open nothing meanwhile.
  const headerSaving = useRef(false);
  // The wiring is built when the action runs, not during render: `commit` writes the stamp refs (react-hooks/refs).
  const save = useCallback(
    async (changes: OrderHeaderChange) => {
      headerSaving.current = true;
      try {
        return await salesOrderSave({ caller, id, stamp, readLines: canReadLines, readDeleted, setOrder: commit, onRereadFailed: failed })(changes);
      } finally {
        headerSaving.current = false;
      }
    },
    [caller, id, stamp, canReadLines, readDeleted, commit, failed],
  );
  // S-5a F-3: what makes Confirm order unavailable (each reported by its component after the commit that shows it), and the
  // Add line row's state (the dialog's first note; never a block).
  const [headerDirty, setHeaderDirty] = useState(false);
  const [dirtyLines, setDirtyLines] = useState<ReadonlySet<string>>(() => new Set());
  const [linesHiddenDirty, setLinesHiddenDirty] = useState(false);
  const [addState, setAddState] = useState<AddLineState>('empty');
  const onLineDirty = useCallback((lineId: string, dirty: boolean) => {
    setDirtyLines((cur) => {
      if (cur.has(lineId) === dirty) return cur;
      const next = new Set(cur);
      if (dirty) next.add(lineId);
      else next.delete(lineId);
      return next;
    });
  }, []);
  const onRefusedStale = useCallback((text: string, heading: string = NOT_SAVED) => {
    // A newer reading made the page an editable draft again: the refusal describes nothing on screen and is not kept.
    if (committedEditable.current) return;
    setStaleRefusal((cur) => ({ gen: (cur?.gen ?? 0) + 1, message: text, heading }));
  }, []);

  // S-4b1 F-2 item 12: Add line's ONE held key, made once per page instance (an Add row remount keeps it).
  const [addKey] = useState(() => heldKey(() => crypto.randomUUID()));
  // F-2 item 5: one line write at a time in the lines section; `begin()` is synchronous (no commit window).
  const lineBusy = useRef(false);
  const [lineWrites] = useState(() => ({
    begin: () => {
      if (lineBusy.current) return false;
      lineBusy.current = true;
      return true;
    },
    end: () => {
      lineBusy.current = false;
    },
  }));
  // The line actions' wiring, built when the action runs (react-hooks/refs).
  const lineWiring = useCallback((): SalesOrderWiring => ({ caller, id, stamp, readLines: true, readDeleted, setOrder: commit, onRereadFailed: failed }), [caller, id, stamp, readDeleted, commit, failed]);
  const addLine = useCallback((values: AddSalesLineValues) => salesOrderLineCreate(lineWiring(), addKey)(values), [lineWiring, addKey]);
  const saveLine = useCallback((line: { id: string }, changes: SalesLineChange) => salesOrderLineSave(lineWiring())(line, changes), [lineWiring]);
  const deleteLine = useCallback((line: { id: string }) => salesOrderLineDelete(lineWiring())(line), [lineWiring]);
  const restoreLine = useCallback((line: { id: string }) => salesOrderLineRestore(lineWiring())(line), [lineWiring]);

  // S-5b: Cancel order. The dialog renders on `cancelling` alone, never on what the page shows under it.
  const [cancelling, setCancelling] = useState(false);
  // The status the page held at the press, for the after-sentence when no lines were read (D-12; commit RED L-1: taken at
  // each press, not at open, since a refused press may commit a newer reading under the dialog).
  const cancelFrom = useRef<string>(initial.status);
  // Whether the after-sentence says something was shipped, decided by the cut's committed lines (null: decide by `cancelFrom`).
  const cancelShipped = useRef<boolean | null>(null);
  const cancelRun = useCallback(
    async (reason: string): Promise<SalesOrderCancelDialogResult> => {
      const number = initial.order_number;
      cancelFrom.current = committedStatus.current;
      // Read before the cut commits its reading (which clears the flag): the press itself came after the lost answer.
      const prior = cancelInterrupted.current !== null;
      const r = await salesOrderCancel({ caller, id, stamp, readLines: canReadLines, setOrder: commit, onRereadFailed: failed })(reason);
      if (r.kind === 'unreachable' || r.kind === 'server-error') {
        cancelInterrupted.current = stamps.current;
        return r;
      }
      if (r.kind === 'session-ended') return r;
      // Whether the earlier press cancelled it is still not known: this answer doesn't say, and no newer reading has been shown (one
      // would have cleared the mark).
      if (prior && cancelInterrupted.current !== null && (r.kind === 'contention' || r.kind === 'refused' || r.kind === 'changed-since-loaded')) return { kind: 'server-error' };
      switch (r.kind) {
        case 'cancelled':
          cancelShipped.current = r.shipped;
          return { kind: 'cancelled' };
        case 'already-cancelled':
          if (prior) {
            cancelShipped.current = r.shipped;
            return { kind: 'cancelled' };
          }
          return { kind: 'refused', message: CANCEL_SALES_ORDER.alreadyCancelled(number), final: true };
        case 'shipped-in-full':
          return { kind: 'refused', message: CANCEL_SALES_ORDER.shippedInFull(number), final: true };
        case 'source-status':
          return { kind: 'refused', message: REFUSED_WITHOUT_MESSAGE, final: false };
        case 'not-found':
          // Neither this nor a 403 says what became of the earlier press.
          if (prior) return { kind: 'refused', message: PAGE_STATES.notFoundInline, final: true, earlierUnknown: true };
          return { kind: 'refused', message: SALES_ORDER_PAGE.changedSinceLoaded(number), final: true };
        case 'changed-since-loaded':
          return { kind: 'refused', message: SALES_ORDER_PAGE.changedSinceLoaded(number), final: true };
        case 'contention':
          return { kind: 'refused', message: r.message !== '' ? r.message : REFUSED_WITHOUT_MESSAGE, final: false };
        case 'refused':
          return { kind: 'refused', message: REFUSED_WITHOUT_MESSAGE, final: false };
        case 'reason-refused':
          return r;
        case 'forbidden':
          return { ...r, earlierUnknown: prior };
      }
    },
    [caller, id, stamp, canReadLines, commit, failed, initial.order_number],
  );
  const openCancel = () => {
    // One write at a time: while a line write or a header Save is in flight the press opens nothing (F-3; s5b-commit-red.md L-2).
    if (lineBusy.current || headerSaving.current) return;
    cancelShipped.current = null;
    setCancelling(true);
  };
  // What a cancellation or a delete says. Nobody is named, whoever did it.
  const cancelledText = (shipped: boolean): string => (shipped ? CANCEL_SALES_ORDER.afterPartly(initial.order_number) : CANCEL_SALES_ORDER.after(initial.order_number));
  const deletedText = (stillDeleted: boolean): string => (stillDeleted ? DELETE_SALES_ORDER.after(initial.order_number) : DELETE_SALES_ORDER.afterRestored(initial.order_number));
  // A Cancel or Delete lost its answer and the person backed out, or pressed Retry: when this reading shows it done, what a repeated
  // press would say; else null. Ask before the reading is committed (which clears the marks), and say it after the focus has moved.
  // `asOf` is the reading's stamp: one asked for before the last lost press doesn't settle it, as in `commit`.
  const foundAfterLost = (o: SalesOrder, lines: OrderLinesLoad | null, asOf: number): string | null => {
    if (lines?.kind === 'session-ended') return null;
    // By the lines just read; when they weren't, by the status before the press.
    if (cancelInterrupted.current !== null && asOf > cancelInterrupted.current && o.status === 'cancelled') return cancelledText(shippedIn(lines) ?? cancelFrom.current === 'partially_fulfilled');
    if (deleteInterrupted.current !== null && asOf > deleteInterrupted.current && o.archived_at !== null) return deletedText(true);
    return null;
  };
  /** Says it. A delete also refreshes the router cache once, as after a 204; a cancellation refreshes nothing, as after a 200. */
  const sayFound = (said: string | null, o: SalesOrder) => {
    if (said === null) return;
    announce(said);
    if (o.archived_at !== null) router.refresh();
  };
  // After a 200 (or the repeat-press success path): close, focus the h1, speak. After a dismiss that followed any answer, re-read
  // the order (and, live, its lines), so what is under the dialog is the server's: an interrupted press may have landed. After a
  // lost answer, an order it finds cancelled is said to be so, as a repeated press would.
  const closeCancel = async ({ cancelled, reread }: { cancelled: boolean; reread: boolean }) => {
    flushSync(() => setCancelling(false));
    if (cancelled) {
      h1.current?.focus();
      announce(cancelledText(cancelShipped.current ?? cancelFrom.current === 'partially_fulfilled'));
      return;
    }
    if (!reread) return;
    const mine = ++stamps.current;
    const d = startDeadline(ACTION_DEADLINES_MS.reread);
    const r = await loadSalesOrder(readOf(caller), id, d.signal).catch(() => ({ kind: 'server-error' as const }));
    const lines = r.kind === 'ok' && r.order.archived_at === null && canReadLines ? await loadSalesOrderLines(readOf(caller), r.order, d.signal).catch((): OrderLinesLoad => ({ kind: 'server-error' })) : null;
    d.cancel();
    if (committedAsOf.current > mine) return;
    if (r.kind !== 'ok') {
      failed(r.kind, mine);
      return;
    }
    const said = foundAfterLost(r.order, lines, mine);
    await commit(r.order, lines, mine);
    if (!isCancellable(r.order)) h1.current?.focus();
    sayFound(said, r.order);
  };
  // S-5a: Confirm order. The dialog renders on `confirming` alone, never on what the page shows under it, with the version of what
  // was on screen when it opened (BK-66: a reading committed under it was not read by the person confirming).
  const [confirming, setConfirming] = useState<{ version: number | undefined } | null>(null);
  // Whether the last press was refused because the order or a line had changed since that version (FE-R44).
  const confirmChanged = useRef(false);
  // The order as the dialog opened (61c compares its identities; set at each open).
  const confirmOpened = useRef<SalesOrder>(initial);
  // The lines on screen then (null while none were read).
  const confirmOpenedLines = useRef<LinesRead | null>(null);
  // What the region says after a 200 or the repeat-press success path (set by `confirmRun`, spoken by `closeConfirm`).
  const confirmSpoken = useRef('');
  // After a lost answer: the order is (or was) confirmed, by that press or by someone else; the server doesn't say which, so
  // neither do we. It confirms only the version a press names, so when one was named and the order is not as it was read, the
  // earlier press confirmed nothing and isn't offered as the reason. It compares the lines last committed, so commit `o` first.
  const foundConfirmed = useCallback((o: SalesOrder, version: number | undefined): string => {
    const number = initial.order_number;
    const now = committedLines.current?.value;
    const read = confirmOpenedLines.current;
    const linesChanged = read !== null && now !== undefined && now.kind === 'ok' && !sameLines(read.lines, now.lines);
    const changed = linesChanged || confirmNotes(confirmOpened.current, o).length > 0;
    const cancelled = o.status === 'cancelled';
    const said = [cancelled ? CONFIRM_SALES_ORDER.confirmedCancelled(number) : o.status === 'confirmed' ? CONFIRM_SALES_ORDER.confirmedNow(number) : CONFIRM_SALES_ORDER.confirmedMovedOn(number, SALES_STATUS[o.status]?.spoken ?? o.status)];
    // Lines that can't be read again may have been changed: neither "changed" nor the earlier press can be said.
    const linesUnread = !changed && canReadLines && read !== null && (now === undefined || now.kind !== 'ok');
    if (linesUnread) said.push(CONFIRM_SALES_ORDER.linesUnread);
    else if (!changed || version === undefined) said.push(cancelled ? CONFIRM_SALES_ORDER.confirmedByEither : CONFIRM_SALES_ORDER.byEither);
    if (changed) said.push(CONFIRM_SALES_ORDER.changedSinceRead);
    return said.join(' ');
  }, [canReadLines, initial.order_number]);
  const confirmRun = useCallback(async (version: number | undefined): Promise<SalesOrderConfirmDialogResult> => {
    const number = initial.order_number;
    // Read before the cut commits its reading (which clears the flag): the press itself came after the lost answer.
    const prior = confirmInterrupted.current !== null;
    const r = await salesOrderConfirm({ caller, id, stamp, readLines: canReadLines, setOrder: commit, onRereadFailed: failed })(version);
    confirmChanged.current = r.kind === 'changed-since-read';
    if (r.kind === 'unreachable' || r.kind === 'server-error') {
      confirmInterrupted.current = stamps.current;
      return r;
    }
    if (r.kind === 'session-ended') return r;
    // These say nothing about the earlier press, so it stays unknown.
    if (r.kind === 'contention') return { kind: 'refused', message: prior ? CONFIRM_SALES_ORDER.busyUnknown : r.message !== '' ? r.message : REFUSED_WITHOUT_MESSAGE, final: false, unknown: prior };
    if (r.kind === 'refused') return { kind: 'refused', message: prior ? CONFIRM_SALES_ORDER.refusedUnknown : REFUSED_WITHOUT_MESSAGE, final: false, unknown: prior };
    if (r.kind === 'forbidden') return { ...r, unknown: prior };
    // No longer a draft, and the order couldn't be read: whether the earlier press confirmed it is still not known.
    if (r.kind === 'changed-since-loaded' && prior) return { kind: 'server-error' };
    confirmInterrupted.current = null;
    const found = (o: SalesOrder): SalesOrderConfirmDialogResult => {
      confirmSpoken.current = foundConfirmed(o, version);
      return { kind: 'confirmed' };
    };
    switch (r.kind) {
      case 'confirmed':
        confirmSpoken.current = [CONFIRM_SALES_ORDER.after(number, r.order.warehouse.name), ...confirmNotes(confirmOpened.current, r.order)].join(' ');
        return { kind: 'confirmed' };
      case 'already-confirmed':
        return prior ? found(r.order) : { kind: 'refused', message: CONFIRM_SALES_ORDER.alreadyConfirmed(number), final: true };
      case 'cancelled-meanwhile':
        // Cancelled after it was confirmed keeps `ordered_at`; cancelled as a draft has none.
        if (prior && r.order.ordered_at !== null) return found(r.order);
        return { kind: 'refused', message: CONFIRM_SALES_ORDER.cancelledMeanwhile(number), final: true };
      case 'deleted-meanwhile':
        return { kind: 'refused', message: CONFIRM_SALES_ORDER.deletedMeanwhile(number), final: true };
      case 'source-status':
        return { kind: 'refused', message: REFUSED_WITHOUT_MESSAGE, final: false };
      case 'changed-since-loaded':
      case 'not-found':
        return { kind: 'refused', message: SALES_ORDER_PAGE.changedSinceLoaded(number), final: true };
      case 'no-lines': {
        // Key 61b: the active form only while the Add row is shown (the flag, a live draft, the lines shown ok).
        const v = committedLines.current?.value;
        const addShown = canAddLine && committedEditable.current && v !== undefined && v.kind === 'ok';
        return { kind: 'refused', message: addShown ? CONFIRM_SALES_ORDER.noLines(number) : CONFIRM_SALES_ORDER.noLinesPassive(number), final: true };
      }
      case 'customer-deleted':
        return { kind: 'refused', message: CONFIRM_SALES_ORDER.customerDeleted(number), final: true };
      case 'changed-since-read':
        return { kind: 'refused', message: r.message !== '' ? r.message : REFUSED_WITHOUT_MESSAGE, final: true };
    }
  }, [caller, id, stamp, canReadLines, commit, failed, canAddLine, foundConfirmed, initial.order_number]);
  const openConfirm = () => {
    // One write at a time: while a line write or a header Save is in flight the press opens nothing (F-3).
    if (lineBusy.current || headerSaving.current) return;
    confirmOpened.current = shown.order;
    confirmOpenedLines.current = linesRead;
    confirmChanged.current = false;
    setReadAgain(null);
    // The rendered order and lines, never a ref: what the person can see at the press.
    setConfirming({ version: expectedVersion(shown.order, linesVersion) });
  };
  // After a 200 (or the repeat-press success path): close, focus the h1, speak. After a dismiss that followed any answer, re-read
  // the order (and, live, its lines; a live draft's Deleted lines too, as key 45's Retry), so what is under the dialog is the
  // server's: an interrupted press may have landed. While it is still a draft the person can act on, what changed on screen is
  // said: the lines that can't be read (Confirm order turned unavailable under the focus, and a description may not be read
  // again), else that an order refused as changed has been read again (FE-R44). After a lost answer, an order it finds confirmed is
  // said to be so, as a repeat press would (FE-R50).
  const closeConfirm = async ({ confirmed, reread }: { confirmed: boolean; reread: boolean }) => {
    flushSync(() => setConfirming(null));
    if (confirmed) {
      h1.current?.focus();
      announce(confirmSpoken.current);
      return;
    }
    if (!reread) return;
    const mine = ++stamps.current;
    const d = startDeadline(ACTION_DEADLINES_MS.reread);
    const r = await loadSalesOrder(readOf(caller), id, d.signal).catch(() => ({ kind: 'server-error' as const }));
    const lines = r.kind === 'ok' && r.order.archived_at === null && canReadLines ? await loadSalesOrderLines(readOf(caller), r.order, d.signal).catch((): OrderLinesLoad => ({ kind: 'server-error' })) : null;
    const deletedRead =
      readDeleted && r.kind === 'ok' && r.order.archived_at === null && r.order.status === 'draft' && lines !== null && lines.kind === 'ok'
        ? await loadDeletedSalesOrderLines(readOf(caller), id, d.signal).catch((): DeletedOrderLinesLoad => ({ kind: 'server-error' }))
        : undefined;
    d.cancel();
    if (committedAsOf.current > mine) return;
    if (r.kind !== 'ok') {
      failed(r.kind, mine);
      return;
    }
    // Taken before this reading is committed (which clears it).
    const lost = confirmInterrupted.current !== null;
    await commit(r.order, lines, mine, deletedRead);
    if (r.order.archived_at !== null || r.order.status !== 'draft') {
      h1.current?.focus();
      // One deleted, or cancelled as a draft, was not confirmed. After the focus, as after a success (FE-D1).
      if (lost && r.order.archived_at === null && r.order.ordered_at !== null && lines?.kind !== 'session-ended') announce(foundConfirmed(r.order, confirming?.version));
    } else if (lines !== null && lines.kind === 'session-ended') return;
    else if (lines !== null && lines.kind !== 'ok' && lines.kind !== 'forbidden') announce(CONFIRM_SALES_ORDER.linesFailed);
    else if (confirmChanged.current) {
      const said = CONFIRM_SALES_ORDER.readAgain(lines !== null && lines.kind === 'ok');
      setReadAgain(said);
      announce(said);
    }
  };
  const readItems = useCallback(async () => {
    const d = startDeadline(ACTION_DEADLINES_MS.reread);
    try {
      return await loadSalesItemChoices(readOf(caller), FIRST_ITEMS, d.signal);
    } finally {
      d.cancel();
    }
  }, [caller]);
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

  // Key 45's Retry: the order and, live, its lines, committed together (D-2). It says something only when it settles a lost Cancel
  // or Delete (`foundAfterLost`).
  const retry = async () => {
    if (retrying) return;
    setRetrying(true);
    const mine = ++stamps.current;
    const d = startDeadline(ACTION_DEADLINES_MS.reread);
    const r = await loadSalesOrder(readOf(caller), id, d.signal).catch(() => ({ kind: 'server-error' as const }));
    const lines = r.kind === 'ok' && r.order.archived_at === null && canReadLines ? await loadSalesOrderLines(readOf(caller), r.order, d.signal).catch((): OrderLinesLoad => ({ kind: 'server-error' })) : null;
    // S-4b2 (R3-L-1): key 45's Retry carries the deleted lines too, while they can be shown.
    const deletedRead =
      readDeleted && r.kind === 'ok' && r.order.archived_at === null && r.order.status === 'draft' && lines !== null && lines.kind === 'ok'
        ? await loadDeletedSalesOrderLines(readOf(caller), id, d.signal).catch((): DeletedOrderLinesLoad => ({ kind: 'server-error' }))
        : undefined;
    d.cancel();
    setRetrying(false);
    if (committedAsOf.current > mine) return;
    if (r.kind === 'ok') {
      const said = foundAfterLost(r.order, lines, mine);
      await commit(r.order, lines, mine, deletedRead);
      h1.current?.focus();
      sayFound(said, r.order);
    } else failed(r.kind, mine);
  };

  // S-6a: Restore order (R1-4, the page's wrapper). The flag is read before the cut commits (which clears it); the cut's
  // re-read failure mounts key 45 synchronously (M-F1). A refusal's sentence is chosen by rule from the committed order;
  // the cut passes on only the served sentences of contention and the deleted-item rule (BK-62), kept as they are.
  // Returns at once: the banner speaks and focuses.
  const restore = useCallback(async (): Promise<SalesOrderRestoreOutcome> => {
    editGen.current += 1;
    // A Restore press drops the editor's loads held so far (a page that loaded live keeps its first render's otherwise, which
    // the header form would mount with); `onRestored` refills them for this press.
    if (canEdit) setEditLoads(null);
    const prior = restoreInterrupted.current !== null;
    const r = await salesOrderRestore({ caller, id, stamp, readLines: canReadLines, readDeleted, setOrder: commit, onRereadFailed: (f, s) => flushSync(() => failed(f, s)), prior })();
    if (r.kind === 'unreachable' || r.kind === 'server-error') {
      restoreInterrupted.current = stamps.current;
      return r;
    }
    // Neither says what became of the earlier press.
    if (r.kind === 'forbidden' || r.kind === 'not-found') return { ...r, earlierUnknown: prior };
    if (r.kind !== 'refused') return r;
    const o = committedOrder.current;
    const n = o.order_number;
    if (r.rule === SALES_ORDER_RESTORE_REFUSAL.warehouseArchived) return { ...r, message: RESTORE_SALES_ORDER.warehouseDeleted(n, o.warehouse.name) };
    if (r.rule === SALES_ORDER_TRANSITION_REFUSAL.customerArchived) return { ...r, message: RESTORE_SALES_ORDER.customerDeleted(n, o.customer.code, o.customer.name) };
    if (r.rule === SALES_ORDER_RESTORE_REFUSAL.orderKeyHeld || r.rule === SALES_ORDER_RESTORE_REFUSAL.lineKeyHeld || r.rule === SALES_ORDER_RESTORE_REFUSAL.lineNumberTaken) return { ...r, message: RESTORE_SALES_ORDER.clashes(n) };
    return r;
  }, [caller, id, stamp, canReadLines, readDeleted, commit, failed, canEdit]);
  // S-6a D-2 (H-1, L-F3): after a restore, for an editor holder, the editor's two loads are read again in the browser and
  // set only while no newer Restore press, a reading that is no longer an editable draft, or another customer intervened.
  // Each failure is that field's own load; nothing throws; never a router refresh.
  const onRestored = useCallback(() => {
    if (!canEdit) return;
    const g = editGen.current;
    const customerId = committedOrder.current.customer.id;
    void (async () => {
      const d = startDeadline(ACTION_DEADLINES_MS.reread);
      try {
        const warehouses = await loadSalesWarehouseChoices(readOf(caller), d.signal).catch((): SalesWarehouseChoicesLoad => ({ kind: 'server-error' }));
        const addresses = await loadSalesShippingAddresses(readOf(caller), customerId, d.signal).catch((): SalesShippingAddressesLoad => ({ kind: 'server-error' }));
        if (editGen.current === g && committedEditable.current && committedOrder.current.customer.id === customerId) setEditLoads({ warehouses, addresses });
      } finally {
        d.cancel();
      }
    })();
  }, [canEdit, caller]);

  // S-6b: Delete order. The dialog renders on `deleting` alone, with the warning and body taken at open (R1-6).
  const [deleting, setDeleting] = useState(false);
  const [deleteText, setDeleteText] = useState<{ warning: string; body: string }>({ warning: '', body: DELETE_SALES_ORDER.bodyUnknown });
  // S-6b (R1-4): the 204 floor, raised before the delete's re-read is sent, so a reading requested earlier is dropped even when
  // that re-read fails. No `editGen` move (M-F2): only a Restore press moves it.
  const onDeleted = useCallback((s: number) => {
    // Not `Math.max`: this route dir is in the quantity scan (QR-2 backstop), which reads the token, not its meaning.
    if (s > committedAsOf.current) committedAsOf.current = s;
    committedArchived.current = true;
    setDeletedHere(true);
    // The draft is deleted by the person's own act: a stale Save refusal describes an edit they can no longer make.
    setStaleRefusal(null);
  }, []);
  // S-6b (R1-4): Delete order. The flag is read before the cut commits (which clears it). Every refusal the dialog gets is final
  // and is named here from the cut's re-read; only contention's served sentence passes, and it keeps Delete order.
  const remove = useCallback(async (): Promise<DeleteResult> => {
    const n = initial.order_number;
    const prior = deleteInterrupted.current !== null;
    const r = await salesOrderDelete({ caller, id, stamp, readLines: canReadLines, readDeleted, setOrder: commit, onRereadFailed: failed, prior, onDeleted })();
    if (r.kind === 'unreachable' || r.kind === 'server-error') {
      deleteInterrupted.current = stamps.current;
      return r;
    }
    // Whether the earlier press deleted it is still not known, as for Cancel. Not so for `changed-since-loaded`: after a lost answer
    // it follows only "not a draft", so the server saw the order live.
    if (prior && deleteInterrupted.current !== null && (r.kind === 'contention' || r.kind === 'refused')) return { kind: 'server-error' };
    // Settled and about to be said, also when the order couldn't be read again: a later Retry has nothing to add.
    if (r.kind === 'deleted' || r.kind === 'already-deleted') deleteInterrupted.current = null;
    switch (r.kind) {
      case 'already-deleted':
        return { kind: 'refused', rule: '', message: DELETE_SALES_ORDER.alreadyDeleted(n) };
      case 'deleted-and-restored':
        return { kind: 'refused', rule: '', message: DELETE_SALES_ORDER.restoredMeanwhile(n) };
      case 'no-longer-draft': {
        const status = r.order.status;
        // An unknown status as served: `noLongerDraft` with the status as it is (the `salesStatusLabel` fallback rule).
        const known = Object.hasOwn(SALES_STATUS, status) ? SALES_STATUS[status]! : null;
        if (status === 'confirmed' && known !== null) return { kind: 'refused', rule: '', message: DELETE_SALES_ORDER.noLongerDraftCancellable(n, known.spoken) };
        if (status === 'partially_fulfilled') return { kind: 'refused', rule: '', message: DELETE_SALES_ORDER.noLongerDraftPartly(n) };
        if (status === 'cancelled') return { kind: 'refused', rule: '', message: DELETE_SALES_ORDER.cancelledMeanwhile(n) };
        return { kind: 'refused', rule: '', message: DELETE_SALES_ORDER.noLongerDraft(n, known !== null ? known.spoken : status) };
      }
      case 'changed-since-loaded':
        return { kind: 'refused', rule: '', message: SALES_ORDER_PAGE.changedSinceLoaded(n) };
      case 'refused':
        return { ...r, message: '' };
      case 'forbidden':
      case 'not-found':
        return { ...r, earlierUnknown: prior };
      default:
        return r;
    }
  }, [caller, id, stamp, canReadLines, readDeleted, commit, failed, onDeleted, initial.order_number]);
  // After a 204 (or the repeat-press success path): close, focus the h1, speak, refresh the router cache once (R10-8; S-6 D-1).
  // After a Go back / Close that followed any answer, re-read the order (and, live, its lines; a live draft's Deleted lines),
  // so what is under the dialog is the server's. A reading that is not a live draft removed the Delete order button the dialog
  // returns focus to, so the h1 takes it (X-1); a live draft keeps it. Nothing is said, unless an answer was lost and the order is
  // found deleted: then what a repeated press would say.
  const closeDelete = async ({ deleted, reread }: { deleted: boolean; reread: boolean }) => {
    flushSync(() => setDeleting(false));
    if (deleted) {
      h1.current?.focus();
      announce(deletedText(committedArchived.current));
      router.refresh();
      return;
    }
    if (!reread) return;
    const mine = ++stamps.current;
    const d = startDeadline(ACTION_DEADLINES_MS.reread);
    const r = await loadSalesOrder(readOf(caller), id, d.signal).catch(() => ({ kind: 'server-error' as const }));
    const lines = r.kind === 'ok' && r.order.archived_at === null && canReadLines ? await loadSalesOrderLines(readOf(caller), r.order, d.signal).catch((): OrderLinesLoad => ({ kind: 'server-error' })) : null;
    const deletedRead =
      readDeleted && r.kind === 'ok' && r.order.archived_at === null && r.order.status === 'draft' && lines !== null && lines.kind === 'ok'
        ? await loadDeletedSalesOrderLines(readOf(caller), id, d.signal).catch((): DeletedOrderLinesLoad => ({ kind: 'server-error' }))
        : undefined;
    d.cancel();
    if (committedAsOf.current > mine) return;
    if (r.kind !== 'ok') {
      failed(r.kind, mine);
      return;
    }
    const said = foundAfterLost(r.order, lines, mine);
    await commit(r.order, lines, mine, deletedRead);
    if (r.order.archived_at !== null || r.order.status !== 'draft') h1.current?.focus();
    sayFound(said, r.order);
  };

  const order = shown.order;
  const liveDraft = order.archived_at === null && order.status === 'draft';
  // S-6b (L-F2): a live draft that may be acted on: not after a 204 seen here whose re-read failed (`deletedHere`).
  const actionable = liveDraft && !deletedHere;
  const editorShown = canEdit && editLoads !== null && actionable;
  // S-5a F-3: the line rows are editable (the lines section adds that the lines shown are ok, and reports only then).
  const lineEditShown = canEditLine && actionable;
  const addShown = canAddLine && actionable;
  const confirmReason = headerDirty && editorShown ? CONFIRM_SALES_ORDER.unsavedHeader : linesHiddenDirty && lineEditShown ? CONFIRM_SALES_ORDER.unsavedLinesHidden : dirtyLines.size > 0 && lineEditShown ? CONFIRM_SALES_ORDER.unsavedLines : undefined;
  // BK-66: the lines area shows a failed read, so the person can't check what they would confirm. Not when they may not read the
  // lines: there is no Retry to press. An unsaved change's reason wins (`unsavedLinesHidden` says the same and more).
  const linesFailed = confirmReason === undefined && shown.lines !== null && shown.lines.value.kind !== 'ok' && shown.lines.value.kind !== 'forbidden' && answeredGen !== shown.lines.gen;
  // S-6b (R1-6): one write at a time, as Confirm and Cancel; the warning and the body are a snapshot at open. Delete order is
  // never unavailable for unsaved work: what would be lost is said in the dialog instead.
  const openDelete = () => {
    if (lineBusy.current || headerSaving.current) return;
    const unsaved = (headerDirty && editorShown) || (linesHiddenDirty && lineEditShown) || (dirtyLines.size > 0 && lineEditShown) || (addShown && addState === 'entries');
    const addLost = addShown && addState === 'interrupted';
    const warning = [unsaved ? DELETE_SALES_ORDER.unsavedLost : '', addLost ? DELETE_SALES_ORDER.addInterruptedLost : ''].filter((w) => w !== '').join(' ');
    const v = shown.lines?.value;
    const body = v === undefined || v.kind !== 'ok' ? DELETE_SALES_ORDER.bodyUnknown : v.lines.length > 0 ? DELETE_SALES_ORDER.bodyLines : DELETE_SALES_ORDER.bodyEmpty;
    setDeleteText({ warning, body });
    setDeleting(true);
  };
  // F-2 item 10: the tab follows every commit, written only when the `pageTitle(…)` string changes (initially the first render's).
  const title = pageTitle(SALES_ORDER_PAGE.title(order.order_number, order.customer.code, order.customer.name));
  const lastTitle = useRef(title);
  useEffect(() => {
    if (title === lastTitle.current) return;
    lastTitle.current = title;
    document.title = title;
  }, [title]);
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
        <StatusChip of={statusChip.sales_order} status={s}>{salesStatusLabel(s)}</StatusChip>
        {canConfirm && actionable ? (
          <Button variant="primary" unavailableReason={confirmReason} unavailableReasonId={linesFailed ? linesFailedId : undefined} onClick={openConfirm}>
            {CONFIRM_SALES_ORDER.action}
          </Button>
        ) : null}
        {canDelete && actionable ? (
          <Button variant="destructive" onClick={openDelete}>
            {DELETE_SALES_ORDER.action}
          </Button>
        ) : null}
        {fulfilAccess !== null && order.archived_at === null && !deletedHere && isShippable(s) ? (
          <Link
            href={fulfilHref}
            onClick={(e) => {
              if (isPlainPrimaryClick(e)) leaveArrivalTarget(fulfilHref, { kind: 'order' });
            }}
          >
            {fulfilAccess === 'ship' ? SALES_ORDER_PAGE.ship : SALES_ORDER_PAGE.pickList}
          </Link>
        ) : null}
        {canCancel && !deletedHere && isCancellable(order) ? (
          <Button variant="destructive" onClick={openCancel}>
            {CANCEL_SALES_ORDER.action}
          </Button>
        ) : null}
        {/* Last, on their own row: they come after Go back, so they never move the buttons. Not around Confirm order: it keeps its node, and the focus. */}
        {canConfirm && actionable && linesFailed ? (
          <p id={linesFailedId} className={listStyles.subtitle}>
            {CONFIRM_SALES_ORDER.linesFailed}
          </p>
        ) : null}
        {canConfirm && actionable && readAgain !== null ? <p className={listStyles.subtitle}>{readAgain}</p> : null}
      </header>
      {/* Mounted from first render, above every branch below, so it never arrives already speaking. */}
      <LiveRegion message={message} visuallyHidden />
      {rereadError ? (
        <RegionError key={`reread-${rereadError.gen}`} heading={rereadError.cause === 'unreachable' ? COULD_NOT_REACH : WENT_WRONG} body={SALES_ORDER_PAGE.rereadFailed} retrying={retrying} onRetry={() => void retry()} />
      ) : null}
      {staleRefusal && !editorShown ? (
        <Banner key={`stale-${staleRefusal.gen}`} tone="danger" live="none" heading={staleRefusal.heading} ref={staleHeading}>
          <p>{staleRefusal.message}</p>
        </Banner>
      ) : null}
      {order.archived_at !== null ? (
        <RestoreActions
          archivedAt={order.archived_at}
          copy={{
            archivedBefore: SALES_ORDER_PAGE.deletedBefore,
            archivedAfter: SALES_ORDER_PAGE.deletedAfter,
            action: RESTORE_SALES_ORDER.action,
            after: (r) => RESTORE_SALES_ORDER.after(r.number, r.deletedLines),
            alreadyLive: (r) => RESTORE_SALES_ORDER.alreadyRestored(r.number),
            interrupted: RESTORE_SALES_ORDER.interrupted(order.order_number),
            forbidden: SALES_FORBIDDEN,
          }}
          canRestore={canRestore}
          restore={restore}
          restoreCode={gateCode('RestoreSalesOrder')}
          timeZone={timeZone}
          announce={announce}
          fallbackFocusRef={h1}
          onRestored={onRestored}
        />
      ) : null}
      {editorShown ? (
        <OrderHeaderForm
          order={order}
          customer={customer}
          warehouse={warehouse}
          warehouses={editLoads.warehouses}
          addresses={editLoads.addresses}
          canAddAddress={canAddAddress}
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
          onSaveStarted={clear}
          onRefusedStale={onRefusedStale}
          onDirtyChange={setHeaderDirty}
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
      {order.archived_at === null && !deletedHere ? (
        <div className={styles.notes}>
          {s === 'draft' ? <p>{SALES_ORDER_PAGE.draftNote}</p> : null}
          {s === 'confirmed' ? <p>{SALES_ORDER_PAGE.confirmedNote}</p> : null}
          {s === 'partially_fulfilled' ? <p>{SALES_ORDER_PAGE.partlyShippedNote}</p> : null}
          {s === 'fulfilled' ? <p>{SALES_ORDER_PAGE.closedFulfilled}</p> : null}
          {s === 'cancelled' ? <p>{SALES_ORDER_PAGE.closedCancelled}</p> : null}
        </div>
      ) : null}
      {shown.lines !== null ? (
        <LinesSection
          order={order}
          lines={shown.lines}
          onLinesRead={onLinesRead}
          announce={announce}
          add={addShown ? { action: addLine, readItems, addCode: gateCode('CreateSalesOrderLine'), onStateChange: setAddState } : null}
          edit={lineEditShown ? { save: saveLine, editCode: gateCode('UpdateSalesOrderLine'), onDirtyChange: onLineDirty, onHiddenDirtyChange: setLinesHiddenDirty } : null}
          lineWrites={lineWrites}
          onRefusedStale={onRefusedStale}
          remove={canDeleteLine && actionable ? { action: deleteLine, deleteCode: gateCode('DeleteSalesOrderLine') } : null}
          restore={canRestoreLine && actionable ? { action: restoreLine, restoreCode: gateCode('RestoreSalesOrderLine') } : null}
          deleted={deletedHere ? null : shown.deleted}
        />
      ) : null}
      {/* Shipments F-1b (UX key 71): after Lines; its empty sentence follows the committed status. */}
      {shipments !== null && s !== 'draft' && order.archived_at === null && !deletedHere ? <ShipmentsSection orderId={order.id} orderNumber={order.order_number} initial={shipments} canOpenShipment={canOpenShipment} cancelled={s === 'cancelled'} /> : null}
      {/* A confirmation, a cancellation, a deletion and a restore are what the History records, and each changes one of these two. */}
      {history !== null ? <HistorySection history={history} recordRead="GetSalesOrder" asOf={`${s} ${order.archived_at}`} /> : null}
      {confirming !== null ? <ConfirmSalesOrderDialog order={order} addState={addShown ? addState : 'empty'} run={() => confirmRun(confirming.version)} confirmCode={gateCode('ConfirmSalesOrder')} onConfirmStarted={clear} onClose={(o) => void closeConfirm(o)} fallbackFocusRef={h1} /> : null}
      {deleting ? (
        <DeleteDialog
          copy={{
            title: DELETE_SALES_ORDER.title(order.order_number),
            body: deleteText.body,
            warning: deleteText.warning,
            confirm: DELETE_SALES_ORDER.confirm,
            cancel: DELETE_SALES_ORDER.dismiss,
            close: DELETE_SALES_ORDER.close,
            interrupted: DELETE_SALES_ORDER.interrupted(order.order_number),
            forbidden: SALES_FORBIDDEN,
          }}
          run={remove}
          onDeleteStarted={clear}
          deleteCode={gateCode('DeleteSalesOrder')}
          onClose={(o) => void closeDelete(o)}
          fallbackFocusRef={h1}
        />
      ) : null}
      {cancelling ? <CancelSalesOrderDialog order={order} run={cancelRun} cancelCode={gateCode('CancelSalesOrder')} onCancelStarted={clear} onClose={(o) => void closeCancel(o)} fallbackFocusRef={h1} /> : null}
    </section>
  );
}
