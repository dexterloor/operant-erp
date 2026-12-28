import { PLATFORM_REFUSAL } from '../api/problems';
import { ADJUSTMENT_CREDIT_REFUSAL, ADJUSTMENT_DECISION_REFUSAL, CREDIT_NOTE_ISSUE_REFUSAL, FULFILMENT_REFUSAL, INVOICE_ISSUE_REFUSAL, INVOICE_PAYMENT_REFUSAL, INVOICE_VOID_REFUSAL, SALES_ORDER_CREATE_REFUSAL, SALES_ORDER_LINE_REFUSAL, SALES_ORDER_REFUSAL, SALES_ORDER_RESTORE_REFUSAL, SALES_ORDER_TRANSITION_REFUSAL, SALES_RETURN_REFUSAL, type CancelSalesOrderInput, type ConfirmSalesOrderInput, type CreateAdjustmentDecisionInput, type CreateFulfilmentInput, type CreateSalesReturnInput, type CreateSalesOrderInput, type IssueCreditNoteInput, type CreateSalesOrderLineInput, type Invoice, type IssueAdjustmentCreditNoteInput, type PayInvoiceInput, type SalesOrder, type UpdateSalesOrderInput, type UpdateSalesOrderLineInput, type VoidInvoiceInput } from '../api/sales';
import type { ApiCaller } from '../bff/apiCall';
import { ACTION_DEADLINES_MS, startDeadline } from '../bff/deadline';
import { heldKey, type HeldKey } from '../bff/heldKey';
import { isRecordId } from '../bff/paths';
import { readOf, type ReadFailure } from '../bff/reads';
import { fieldErrorsFrom } from '../forms/fieldErrors';
import type { Refused, Violation } from '../results';
import { isInvoice, loadInvoice, loadShipmentInvoices, type AdjustmentCreditAction, type AdjustmentCreditResult, type InvoiceIssueAction, type InvoiceIssueResult, type InvoicePayAction, type InvoiceReverseAction, type InvoiceTransitionResult, type InvoiceVoidAction, type InvoiceVoidResult, type ShipmentInvoicesLoad } from './invoices';
import { loadPickList } from './load';
import { isSalesReturn, loadReturnCreditNotes, loadShipmentReturns, type AdjustmentDecisionAction, type AdjustmentDecisionResult, type CreditNoteIssueAction, type CreditNoteIssueResult, type RecordReturnAction, type RecordReturnResult, type ReturnCreditNotesLoad } from './returns';
import { isSalesOrder, isSalesOrderLine, loadDeletedSalesOrderLines, loadSalesOrder, loadSalesOrderLines, type DeletedOrderLinesLoad, type OrderLinesLoad } from './orders';
import { isConfirmTarget, isZeroQuantity, NEW_ORDER_FIELDS, ORDER_HEADER_FIELDS, type AddSalesLineAction, type SalesOrderCancelAction, type SalesOrderCancelResult, type SalesOrderConfirmAction, type SalesOrderConfirmResult, type SalesOrderRestoreAction, type SalesOrderRestoreOutcome, type SalesOrderDeleteAction, type SalesOrderDeleteOutcome, type AddSalesLineResult, type SalesLineDeleteAction, type SalesLineDeleteResult, type FulfilAction, type FulfilResult, type NewOrderField, type NewSalesOrderAction, type NewSalesOrderResult, type OrderHeaderField, type PickListReread, type RefusedHeaderField, type RefusedLineBox, type SalesLineRestoreAction, type SalesLineRestoreResult, type SalesOrderSaveAction, type SalesOrderSaveResult, type SaveSalesLineAction, type SaveSalesLineResult } from './results';

// Sales S-1b: Ship from the pick list (b4-architecture.md Revision 14 R14-6; s1b-ux-copy.md Revision 1 — FINAL §R1-3,
// §R1-6; s1b-sec.md F-1, F-3, F-4). `CreateFulfilment` under ONE held Idempotency-Key per page (R10-7, the GR-2 H-1 rule:
// taken before the send, consumed only after a 201 whose body carries a `fulfilment_number`, or after a 409
// `idempotency-key-conflict`; everything else keeps it, so a retry from the page replays, conflicts or runs once). Every
// re-read the Ship action makes is `GetPickList` through `loadPickList` over the browser transport the page passes in (`readOf(caller)`, the
// generic proxy, the viewer's own session; SEC C-1b, F-1): never another operation, never a server render, never kept.
// The 201 is cut down to its `fulfilment_number` before it leaves here (SEC F-3). A served F1/F2 sentence is never
// passed on: only the line numbers R1-3's anchored patterns take from it (SEC F-4). One deadline covers the request and
// its re-read.

/** F1's served sentence names one order line: "Order line 3 would reach …". */
const OVER_SHIPPED_LINE = /^Order line (\d+)\b/;
/** F2's served sentence names one or several: "Order line 2 asks …", "Order lines 2, 5 ask …". */
const SHORT_LINES = /^Order lines? ([\d, ]+) ask/;
/** A 422 pointer naming one sent row's field. */
const ROW_POINTER = /^\/lines\/(\d+)\/(quantity|storage_location_id)$/;

const isNumbered = (body: unknown): body is { fulfilment_number: string } =>
  !!body && typeof body === 'object' && typeof (body as { fulfilment_number?: unknown }).fulfilment_number === 'string' && (body as { fulfilment_number: string }).fulfilment_number !== '';

const shortLines = (message: string): string[] | null => {
  const m = SHORT_LINES.exec(message);
  if (m === null) return null;
  const numbers = m[1]!.split(',').map((n) => n.trim()).filter((n) => n !== '');
  return numbers.length > 0 && numbers.every((n) => /^\d+$/.test(n)) ? numbers : null;
};

/** The Ship action: one per page instance (the page creates it in a `useState` initializer). */
export function fulfilmentCreate(caller: ApiCaller, orderId: string, newKey: () => string = () => crypto.randomUUID()): FulfilAction {
  const held = heldKey(newKey);
  return async (lines): Promise<FulfilResult> => {
    const deadline = startDeadline(ACTION_DEADLINES_MS.fulfilmentCreate);
    // A re-read that fails in any way, or throws, is a failed re-read, never a rejection (the key may already be consumed).
    const reread = async (): Promise<PickListReread> => {
      const r = await loadPickList(readOf(caller), orderId, deadline.signal).catch(() => ({ kind: 'server-error' as const }));
      if (r.kind === 'ok') return { kind: 'ok', list: r.list };
      return r.kind === 'not-found' ? { kind: 'not-found' } : { kind: 'failed' };
    };
    try {
      const body: CreateFulfilmentInput = { lines: lines.map((l) => ({ sales_order_line_id: l.sales_order_line_id, quantity: l.quantity, storage_location_id: l.storage_location_id })) };
      let r;
      try {
        r = await caller.call('CreateFulfilment', { id: orderId }, body, { signal: deadline.signal, idempotencyKey: held.key() });
      } catch {
        return { kind: 'unreachable' };
      }
      if (r.kind === 'ok') {
        if (!isNumbered(r.body)) return { kind: 'server-error' };
        held.consumed();
        return { kind: 'recorded', fulfilmentNumber: r.body.fulfilment_number, reread: await reread() };
      }
      switch (r.kind) {
        case 'refused': {
          if (r.problem === 'idempotency-key-conflict') {
            held.consumed();
            return { kind: 'earlier-recorded', reread: await reread() };
          }
          if (r.violations !== undefined && r.violations.length > 0) {
            const location: string[] = [];
            const quantity: string[] = [];
            let nothing = false;
            let tooMany = false;
            for (const v of r.violations) {
              const m = ROW_POINTER.exec(v.pointer);
              if (m !== null && m[2] === 'storage_location_id' && (v.code.startsWith('storage_location.') || v.code === 'unknown_reference')) location.push(m[1]!);
              else if (m !== null && m[2] === 'quantity' && v.code === 'not_a_positive_decimal') quantity.push(m[1]!);
              else if (v.pointer === '/lines' && v.code === 'at_least_one_line') nothing = true;
              else if (v.pointer === '/lines' && v.code === 'too_many_lines') tooMany = true;
            }
            if (location.length > 0) return { kind: 'location-refused', sentIndexes: location, reread: await reread() };
            if (quantity.length > 0) return { kind: 'quantity-invalid', sentIndexes: quantity };
            if (nothing) return { kind: 'nothing-to-ship' };
            if (tooMany) return { kind: 'too-many-lines' };
            return { kind: 'unexplained' };
          }
          switch (r.rule) {
            case FULFILMENT_REFUSAL.orderArchived:
            case FULFILMENT_REFUSAL.numberRace:
            case FULFILMENT_REFUSAL.numbersExhausted:
              return r.message !== '' ? { kind: 'served', message: r.message } : { kind: 'unexplained' };
            case FULFILMENT_REFUSAL.overShipped: {
              const m = OVER_SHIPPED_LINE.exec(r.message);
              return { kind: 'over-shipped', lineNumbers: m === null ? null : [m[1]!], reread: await reread() };
            }
            case FULFILMENT_REFUSAL.shortOnHand:
              return { kind: 'short-on-hand', lineNumbers: shortLines(r.message), reread: await reread() };
            case FULFILMENT_REFUSAL.warehouseArchived:
              return { kind: 'warehouse-archived', reread: await reread() };
            case '':
              return { kind: 'unexplained' };
            default:
              return { kind: 'stale', reread: await reread() };
          }
        }
        case 'forbidden':
        case 'not-found':
        case 'session-ended':
        case 'unreachable':
        case 'server-error':
          return { kind: r.kind };
        default:
          return { kind: 'server-error' };
      }
    } finally {
      deadline.cancel();
    }
  };
}

// ---- Sales S-3: Create sales order (sales-plan.md §1.3 R15/R16; s3-s2c-ux-copy.md Revision 1 — FINAL §2.4, F-3) ----

/** The three choices' pointers, so a 422 is mapped by pointer and never by its served sentence (F-2). */
const NEW_ORDER_POINTERS: Readonly<Record<string, NewOrderField>> = Object.fromEntries(NEW_ORDER_FIELDS.map((f) => [`/${f}`, f]));
/** The banner refusals whose served sentence is shown (F-3), chosen by rule, never by text. Everything else is generic. */
const SHOWN_RULES: readonly string[] = [SALES_ORDER_CREATE_REFUSAL.numberRace, SALES_ORDER_CREATE_REFUSAL.numbersExhausted, PLATFORM_REFUSAL.contention];

const isCreatedOrder = (body: unknown): body is { id: string; order_number: string } =>
  !!body &&
  typeof body === 'object' &&
  typeof (body as { id?: unknown }).id === 'string' &&
  typeof (body as { order_number?: unknown }).order_number === 'string' &&
  (body as { order_number: string }).order_number !== '';

/**
 * The Create sales order action (one per page instance). A FRESH `Idempotency-Key` per press, never held (L-1; the operation
 * stays off the stock-or-money list): a second press after a lost answer is a new create, which `interrupted` warns about.
 * The body is the four chosen values copied by name, never `lines` (lines are added on the order's page). The 201 is cut
 * down to its id and number before it leaves here. A 422 `unknown_reference` at one of the three choices' pointers names
 * that choice; any other violation (a shape 422, `/currency_code`) is not a field's. A refusal shows its served sentence
 * only for the three rules of F-3.
 */
export function salesOrderCreate(caller: ApiCaller, newKey: () => string = () => crypto.randomUUID()): NewSalesOrderAction {
  return async (values): Promise<NewSalesOrderResult> => {
    const deadline = startDeadline(ACTION_DEADLINES_MS.salesOrderCreate);
    try {
      const body: CreateSalesOrderInput = { customer_id: values.customer_id, warehouse_id: values.warehouse_id, ship_to_address_id: values.ship_to_address_id, currency_code: values.currency_code };
      let r;
      try {
        r = await caller.call('CreateSalesOrder', {}, body, { signal: deadline.signal, idempotencyKey: newKey() });
      } catch {
        return { kind: 'unreachable' };
      }
      switch (r.kind) {
        case 'ok':
          return isCreatedOrder(r.body) ? { kind: 'created', id: r.body.id, orderNumber: r.body.order_number } : { kind: 'server-error' };
        case 'refused': {
          if (r.violations !== undefined && r.violations.length > 0) {
            const fields: NewOrderField[] = [];
            let other = false;
            for (const v of r.violations) {
              const field = NEW_ORDER_POINTERS[v.pointer];
              if (field !== undefined && v.code === 'unknown_reference') {
                if (!fields.includes(field)) fields.push(field);
              } else other = true;
            }
            if (fields.length === 0) return { kind: 'refused', message: null };
            return { kind: 'invalid', fields: NEW_ORDER_FIELDS.filter((f) => fields.includes(f)), formErrors: other };
          }
          if (r.problem === 'idempotency-key-conflict') return { kind: 'refused', message: null };
          return { kind: 'refused', message: SHOWN_RULES.includes(r.rule) && r.message !== '' ? r.message : null };
        }
        case 'forbidden':
        case 'not-found':
        case 'session-ended':
        case 'unreachable':
        case 'server-error':
          return { kind: r.kind };
        default:
          return { kind: 'server-error' };
      }
    } finally {
      deadline.cancel();
    }
  };
}

// ---- Sales S-4a: Save, the draft order's header (s4a-fe-lead-confirms.md Revision 1 — FINAL D-2, D-3, D-9; s4a-ux-copy.md
// Revision 1 — FINAL F-D, F-E; the purchasing `orderSave` shape) ----

/**
 * What the page gives Save (purchasing's `OrderWiring` shape, F-1 D-2 2). Every reading Save commits is stamped from
 * `stamp()` immediately before its re-read is sent (items-i3-design.md §0a, the page's rule): the page drops a commit older
 * than what it shows. No operation is named here (the Ship files' source check reads this file outside its two order actions).
 */
export interface SalesOrderWiring {
  readonly caller: ApiCaller;
  readonly id: string;
  /** The page's next stamp: taken when a re-read is sent. */
  readonly stamp: () => number;
  /** The viewer may read the order's lines: only then is a live reading committed with its lines. */
  readonly readLines: boolean;
  /**
   * Commits a reading (with its lines for a live one read with them; `null` = no lines read, so a deleted reading
   * shows none and a viewer without the lines read keeps what is shown) under the stamp of its re-read, and resolves after
   * the commit that shows it.
   */
  readonly setOrder: (order: SalesOrder, lines: OrderLinesLoad | null, asOf: number, deleted?: DeletedOrderLinesLoad) => Promise<void>;
  /**
   * S-4b2: the page shows Deleted lines (`canRestoreLine`, the lines readable): only then is a live draft's deleted-lines
   * reading read with every commit that carries live lines (`deletedFor`; R3-L-1), and handed to `setOrder` as `deleted`.
   */
  readonly readDeleted?: boolean;
  /** A re-read after the write did not answer an order: the page shows key 45's region error (F-F), or swaps. */
  readonly onRereadFailed: (failure: ReadFailure, asOf: number) => void;
}

/**
 * S-4b2: a live draft's deleted lines, read after its live lines, for a page that shows Deleted lines;
 * `undefined` (not read: the page keeps what it shows) for a deleted or non-draft reading, or live lines not read ok.
 */
type DeletedLoader = (read: ReturnType<typeof readOf>, orderId: string, signal: AbortSignal) => Promise<DeletedOrderLinesLoad>;
function deletedFor(w: SalesOrderWiring, order: SalesOrder, lines: OrderLinesLoad | null, signal: AbortSignal, load: DeletedLoader): Promise<DeletedOrderLinesLoad | undefined> {
  if (w.readDeleted !== true || order.archived_at !== null || order.status !== 'draft' || lines === null || lines.kind !== 'ok') return Promise.resolve(undefined);
  return load(readOf(w.caller), order.id, signal).catch((): DeletedOrderLinesLoad => ({ kind: 'server-error' }));
}
/** Whether a committed Deleted lines reading holds the line (`restorable`, F-3 item 2). */
const holds = (deleted: DeletedOrderLinesLoad | undefined, lineId: string): boolean => deleted !== undefined && deleted.kind === 'ok' && deleted.lines.some((l) => l.id === lineId);

/**
 * Save (S-4a). `UpdateSalesOrder`, no Idempotency-Key (a merge patch, `Idem` no). The body holds only the changed members,
 * copied by name from `ORDER_HEADER_FIELDS`, never a spread: the kept ship-to copy is never sent (D-8). One deadline
 * (`salesOrderSave`) covers the request, the GetSalesOrder re-read and, for a ListSalesOrderLines holder, the live lines
 * (`loadSalesOrderLines`), so the Total and the rows always come from one reading (po-4a-red M-2; D-2).
 *
 * - **200:** re-read the order; commit it with its live lines. If the re-read fails, commit the 200 body with its live lines
 *   read again under the same deadline, then `onRereadFailed` (key 45 shows together with `saved`).
 * - **422** (`violations` present, an empty array included — L-3): never re-reads. A violation counts only at a field the
 *   Save SENT, with `unknown_reference`; the one exception is `required` at `/ship_to_address_id` when the body held
 *   `customer_id` (the server's rule, F-D, L-4). A violation at an unsent field is dropped and sets nothing; any other one
 *   sets `formErrors`. None left: `refused` with no message (REFUSED_WITHOUT_MESSAGE), choices kept (D-9).
 * - **409:** re-read the order; the reading decides first, then the rule (D-3, F-E): a live non-draft reading is committed
 *   with its lines → `no-longer-draft`; a deleted reading is committed with none → `deleted-elsewhere`, whatever the rule,
 *   contention included (the banner then offers Restore order, S-6a); a live draft is NOT committed (the choices stay for another press) →
 *   contention's served sentence, else no message. A failed re-read → `onRereadFailed`, then the not-draft or archived rule
 *   → `changed-since-loaded`, contention → served, anything else → no message. Rules are compared by code
 *   (`SALES_ORDER_REFUSAL`, `PLATFORM_REFUSAL.contention`), never by text.
 */

export function salesOrderSave(w: SalesOrderWiring): SalesOrderSaveAction {
  const pointers: Readonly<Record<string, OrderHeaderField>> = Object.fromEntries(ORDER_HEADER_FIELDS.map((f) => [`/${f}`, f]));
  /** A live reading's lines, under the action's deadline; `null` for a deleted reading or a viewer without the lines read. */
  const linesFor = async (order: SalesOrder, signal: AbortSignal): Promise<OrderLinesLoad | null> => {
    if (order.archived_at !== null || !w.readLines) return null;
    return loadSalesOrderLines(readOf(w.caller), order, signal).catch(() => ({ kind: 'server-error' as const }));
  };
  const contentionOrGeneric = (r: Refused): SalesOrderSaveResult => ({ kind: 'refused', message: r.rule === PLATFORM_REFUSAL.contention && r.message !== '' ? r.message : null });
  const fromViolations = (violations: readonly Violation[], sent: UpdateSalesOrderInput): SalesOrderSaveResult => {
    const fields: RefusedHeaderField[] = [];
    let other = false;
    for (const v of violations) {
      const field = pointers[v.pointer];
      if (field === undefined) {
        other = true;
        continue;
      }
      if (field === 'ship_to_address_id' && v.code === 'required' && sent.customer_id !== undefined) {
        if (!fields.some((x) => x.field === field)) fields.push({ field, code: 'required' });
        continue;
      }
      // D-9: a field this Save did not send is not the person's change; its violation is dropped and sets nothing.
      if (sent[field] === undefined) continue;
      if (v.code === 'unknown_reference') {
        if (!fields.some((x) => x.field === field)) fields.push({ field, code: 'unknown_reference' });
      } else other = true;
    }
    if (fields.length === 0) return { kind: 'refused', message: null };
    return { kind: 'invalid', fields: ORDER_HEADER_FIELDS.flatMap((f) => fields.filter((x) => x.field === f)), formErrors: other };
  };

  return async (changes): Promise<SalesOrderSaveResult> => {
    const deadline = startDeadline(ACTION_DEADLINES_MS.salesOrderSave);
    const reread = () => loadSalesOrder(readOf(w.caller), w.id, deadline.signal).catch(() => ({ kind: 'server-error' as const }));
    try {
      const body: UpdateSalesOrderInput = {};
      for (const f of ORDER_HEADER_FIELDS) if (changes[f] !== undefined) body[f] = changes[f];
      let r;
      try {
        r = await w.caller.call('UpdateSalesOrder', { id: w.id }, body, { signal: deadline.signal });
      } catch {
        return { kind: 'unreachable' };
      }
      switch (r.kind) {
        case 'ok': {
          if (!isSalesOrder(r.body)) return { kind: 'server-error' };
          const s = w.stamp();
          const again = await reread();
          if (again.kind === 'ok') {
            const lines = await linesFor(again.order, deadline.signal);
            await w.setOrder(again.order, lines, s, await deletedFor(w, again.order, lines, deadline.signal, loadDeletedSalesOrderLines));
          } else {
            const lines = await linesFor(r.body, deadline.signal);
            await w.setOrder(r.body, lines, s, await deletedFor(w, r.body, lines, deadline.signal, loadDeletedSalesOrderLines));
            w.onRereadFailed(again.kind, s);
          }
          return { kind: 'saved', order: r.body };
        }
        case 'refused': {
          if (r.violations !== undefined) return fromViolations(r.violations, body);
          const s = w.stamp();
          const again = await reread();
          if (again.kind === 'ok') {
            if (again.order.archived_at !== null) {
              await w.setOrder(again.order, null, s);
              return { kind: 'deleted-elsewhere', order: again.order };
            }
            if (again.order.status !== 'draft') {
              await w.setOrder(again.order, await linesFor(again.order, deadline.signal), s);
              return { kind: 'no-longer-draft', order: again.order };
            }
            return contentionOrGeneric(r);
          }
          w.onRereadFailed(again.kind, s);
          if (r.rule === SALES_ORDER_REFUSAL.notDraft || r.rule === SALES_ORDER_REFUSAL.archived) return { kind: 'changed-since-loaded' };
          return contentionOrGeneric(r);
        }
        case 'forbidden':
        case 'not-found':
        case 'session-ended':
        case 'unreachable':
        case 'server-error':
          return { kind: r.kind };
        default:
          return { kind: 'server-error' };
      }
    } finally {
      deadline.cancel();
    }
  };
}

// ---- Sales S-4b1: the draft order's line actions (s4b-fe-lead-confirms.md Revision 1 — FINAL F-2 items 4, 12, 14; the
// purchasing line actions' shape) ----

// The line actions take Save's wiring as it is. They always read the lines (their controls show only while the lines shown
// are `ok`).

/**
 * Add line (S-4b1). `CreateSalesOrderLine` under the page's ONE held Idempotency-Key (`addKey`, made once per page instance;
 * the `fulfilmentCreate` shape), never minted here. The key is consumed only after a well-formed 201 or a 409
 * `idempotency-key-conflict`; every other answer keeps it, so a press after a lost answer replays or conflicts, never adds
 * twice. The body (`CreateSalesOrderLineInput`) is the three members copied by name, the quantity and the unit price as typed.
 * One deadline (`salesLineCreate`) covers the request and its re-read. Every re-read is stamped immediately before it is sent
 * and committed with the lines: after a 201, after a key conflict, and after the order rules or a 404. A 422 is mapped by
 * pointer and never re-reads; `numberRace` and contention render their served sentence; any other refusal says nothing of
 * its own. Rules compared by code (`SALES_ORDER_LINE_REFUSAL`, `SALES_ORDER_REFUSAL`, `PLATFORM_REFUSAL.contention`).
 */
export function salesOrderLineCreate(w: SalesOrderWiring, addKey: HeldKey): AddSalesLineAction {
  const liveDraft = (o: SalesOrder) => o.archived_at === null && o.status === 'draft';
  const stale = (o: SalesOrder): AddSalesLineResult => (o.archived_at !== null ? { kind: 'deleted-elsewhere', order: o } : { kind: 'no-longer-draft', order: o });
  const shown = (lines: OrderLinesLoad | null) => lines !== null && lines.kind === 'ok';
  /** Re-read the order (and, live, its lines), stamped before it is sent, and commit it. */
  const rereadAndCommit = async (signal: AbortSignal): Promise<{ order: SalesOrder; lines: OrderLinesLoad | null } | null> => {
    const s = w.stamp();
    const again = await loadSalesOrder(readOf(w.caller), w.id, signal).catch(() => ({ kind: 'server-error' as const }));
    if (again.kind !== 'ok') {
      w.onRereadFailed(again.kind, s);
      return null;
    }
    const lines = again.order.archived_at !== null ? null : await loadSalesOrderLines(readOf(w.caller), again.order, signal).catch(() => ({ kind: 'server-error' as const }));
    await w.setOrder(again.order, lines, s, await deletedFor(w, again.order, lines, signal, loadDeletedSalesOrderLines));
    return { order: again.order, lines };
  };
  const fromViolations = (violations: readonly Violation[]): AddSalesLineResult => {
    if (violations.some((v) => v.pointer === '/inventory_item_id' && v.code === 'unknown_reference')) return { kind: 'item-gone' };
    const fields: RefusedLineBox[] = [];
    let other = false;
    for (const v of violations) {
      const field = v.pointer === '/quantity' ? 'quantity' : v.pointer === '/unit_price' ? 'unit_price' : null;
      if (field === null) other = true;
      else if (!fields.some((x) => x.field === field)) fields.push({ field, code: field === 'unit_price' && v.code === 'total_out_of_range' ? 'total' : 'invalid' });
    }
    if (fields.length === 0) return { kind: 'refused', message: null };
    return { kind: 'invalid', fields: (['quantity', 'unit_price'] as const).flatMap((f) => fields.filter((x) => x.field === f)), formErrors: other };
  };

  return async (values): Promise<AddSalesLineResult> => {
    const deadline = startDeadline(ACTION_DEADLINES_MS.salesLineCreate);
    try {
      const body: CreateSalesOrderLineInput = { inventory_item_id: values.inventory_item_id, quantity: values.quantity, unit_price: values.unit_price };
      let r;
      try {
        r = await w.caller.call('CreateSalesOrderLine', { id: w.id }, body, { signal: deadline.signal, idempotencyKey: addKey.key() });
      } catch {
        return { kind: 'unreachable' };
      }
      switch (r.kind) {
        case 'ok': {
          if (!isSalesOrderLine(r.body)) return { kind: 'server-error' };
          addKey.consumed();
          const after = await rereadAndCommit(deadline.signal);
          return { kind: 'added', lineNumber: r.body.line_number, sku: r.body.inventory_item.sku, listStale: after === null || !shown(after.lines) };
        }
        case 'refused': {
          if (r.violations !== undefined) return fromViolations(r.violations);
          if (r.problem === 'idempotency-key-conflict') {
            addKey.consumed();
            const after = await rereadAndCommit(deadline.signal);
            if (after !== null && !liveDraft(after.order)) return stale(after.order);
            return { kind: 'earlier-added', listStale: after === null || !shown(after.lines) };
          }
          if (r.rule === SALES_ORDER_LINE_REFUSAL.numberRace || r.rule === PLATFORM_REFUSAL.contention) return { kind: 'refused', message: r.message !== '' ? r.message : null };
          if (r.rule !== SALES_ORDER_REFUSAL.notDraft && r.rule !== SALES_ORDER_REFUSAL.archived) return { kind: 'refused', message: null };
          const after = await rereadAndCommit(deadline.signal);
          if (after === null) return { kind: 'changed-since-loaded' };
          return liveDraft(after.order) ? { kind: 'refused', message: null } : stale(after.order);
        }
        case 'not-found': {
          const after = await rereadAndCommit(deadline.signal);
          if (after === null) return { kind: 'changed-since-loaded' };
          return liveDraft(after.order) ? { kind: 'refused', message: null } : stale(after.order);
        }
        case 'forbidden':
        case 'session-ended':
        case 'unreachable':
        case 'server-error':
          return { kind: r.kind };
        default:
          return { kind: 'server-error' };
      }
    } finally {
      deadline.cancel();
    }
  };
}

/**
 * Save line (S-4b1). `UpdateSalesOrderLine`, no Idempotency-Key (a merge patch). The body (`UpdateSalesOrderLineInput`) holds
 * only the changed boxes, copied by name, as typed. One deadline (`salesLineSave`). A 200 is followed by the stamped re-read of
 * the order, then its live lines and (shown) its deleted lines, one commit (BK-66: a new order over lines read before it would
 * show a total, and a version, that those lines do not match). Other rows keep their typed text (the section holds it by line
 * id). `saved` carries the 200 body and that stamp, so the row shows its own body until a lines reading requested then or
 * later is on screen. A failed lines read is committed as the section's own state. A 422 is mapped by pointer and never re-reads; contention is
 * served. `SALES_ORDER_LINE_REFUSAL.lineArchived` re-reads the order and its lines: live in it → `line-changed`, absent (or
 * the lines not read) → `line-gone`, a failed re-read → `line-gone` with nothing committed (the server's code is the fact).
 * A 404 re-reads too → `line-gone`. The order rules re-read → the S-4a kinds. Any other refusal says nothing of its own.
 */
export function salesOrderLineSave(w: SalesOrderWiring): SaveSalesLineAction {
  const liveDraft = (o: SalesOrder) => o.archived_at === null && o.status === 'draft';
  const stale = (o: SalesOrder): SaveSalesLineResult => (o.archived_at !== null ? { kind: 'deleted-elsewhere', order: o } : { kind: 'no-longer-draft', order: o });
  const linesFor = (o: SalesOrder, signal: AbortSignal): Promise<OrderLinesLoad | null> =>
    o.archived_at !== null ? Promise.resolve(null) : loadSalesOrderLines(readOf(w.caller), o, signal).catch(() => ({ kind: 'server-error' as const }));
  const rereadOrder = (signal: AbortSignal) => loadSalesOrder(readOf(w.caller), w.id, signal).catch(() => ({ kind: 'server-error' as const }));
  /** Re-read the order and its lines, stamped before it is sent, and commit it; `null` when the order did not answer. */
  const rereadAndCommit = async (signal: AbortSignal): Promise<{ order: SalesOrder; lines: OrderLinesLoad | null; deleted: DeletedOrderLinesLoad | undefined } | null> => {
    const s = w.stamp();
    const again = await rereadOrder(signal);
    if (again.kind !== 'ok') {
      w.onRereadFailed(again.kind, s);
      return null;
    }
    const lines = await linesFor(again.order, signal);
    const deleted = await deletedFor(w, again.order, lines, signal, loadDeletedSalesOrderLines);
    await w.setOrder(again.order, lines, s, deleted);
    return { order: again.order, lines, deleted };
  };
  const fromViolations = (violations: readonly Violation[]): SaveSalesLineResult => {
    const fields: RefusedLineBox[] = [];
    let other = false;
    for (const v of violations) {
      const field = v.pointer === '/quantity' ? 'quantity' : v.pointer === '/unit_price' ? 'unit_price' : null;
      if (field === null) other = true;
      else if (!fields.some((x) => x.field === field)) fields.push({ field, code: field === 'unit_price' && v.code === 'total_out_of_range' ? 'total' : 'invalid' });
    }
    if (fields.length === 0) return { kind: 'refused', message: null };
    return { kind: 'invalid', fields: (['quantity', 'unit_price'] as const).flatMap((f) => fields.filter((x) => x.field === f)), formErrors: other };
  };

  return async (line, changes): Promise<SaveSalesLineResult> => {
    const deadline = startDeadline(ACTION_DEADLINES_MS.salesLineSave);
    try {
      const body: UpdateSalesOrderLineInput = {};
      if (changes.quantity !== undefined) body.quantity = changes.quantity;
      if (changes.unit_price !== undefined) body.unit_price = changes.unit_price;
      let r;
      try {
        r = await w.caller.call('UpdateSalesOrderLine', { id: w.id, lineId: line.id }, body, { signal: deadline.signal });
      } catch {
        return { kind: 'unreachable' };
      }
      switch (r.kind) {
        case 'ok': {
          if (!isSalesOrderLine(r.body)) return { kind: 'server-error' };
          const s = w.stamp();
          const again = await rereadOrder(deadline.signal);
          if (again.kind !== 'ok') {
            w.onRereadFailed(again.kind, s);
            return { kind: 'saved', line: r.body, asOf: s, orderStale: true };
          }
          const lines = await linesFor(again.order, deadline.signal);
          await w.setOrder(again.order, lines, s, await deletedFor(w, again.order, lines, deadline.signal, loadDeletedSalesOrderLines));
          return { kind: 'saved', line: r.body, asOf: s, orderStale: false };
        }
        case 'refused': {
          if (r.violations !== undefined) return fromViolations(r.violations);
          if (r.rule === PLATFORM_REFUSAL.contention) return { kind: 'refused', message: r.message !== '' ? r.message : null };
          if (r.rule === SALES_ORDER_LINE_REFUSAL.lineArchived) {
            const after = await rereadAndCommit(deadline.signal);
            // S-4b2 F-3 item 5: restorable only when this re-read is ok and its Deleted lines reading holds the line; a failed
            // re-read, or live lines not read ok (S-4b1 commit RED L-3: no deleted read then), → false.
            if (after === null) return { kind: 'line-gone', restorable: false };
            if (!liveDraft(after.order)) return stale(after.order);
            return after.lines !== null && after.lines.kind === 'ok' && after.lines.lines.some((l) => l.id === line.id) ? { kind: 'line-changed' } : { kind: 'line-gone', restorable: holds(after.deleted, line.id) };
          }
          if (r.rule !== SALES_ORDER_REFUSAL.notDraft && r.rule !== SALES_ORDER_REFUSAL.archived) return { kind: 'refused', message: null };
          const after = await rereadAndCommit(deadline.signal);
          if (after === null) return { kind: 'changed-since-loaded' };
          return liveDraft(after.order) ? { kind: 'refused', message: null } : stale(after.order);
        }
        case 'not-found': {
          const after = await rereadAndCommit(deadline.signal);
          if (after !== null && !liveDraft(after.order)) return stale(after.order);
          // A line 404 stays lineGone(n, false) (UX row q).
          return { kind: 'line-gone', restorable: false };
        }
        case 'forbidden':
        case 'session-ended':
        case 'unreachable':
        case 'server-error':
          return { kind: r.kind };
        default:
          return { kind: 'server-error' };
      }
    } finally {
      deadline.cancel();
    }
  };
}

/**
 * Delete line (S-4b2, F-3 item 2). `DeleteSalesOrderLine`, no body, no Idempotency-Key (a repeat answers `is_archived`). One
 * deadline (`salesLineDelete`). A 204 re-reads the order, its live lines and (shown) its deleted lines and commits them, and the
 * re-read result IS used (unlike purchasing's `lineDelete`): `listStale` when the order or live lines read failed, `restorable`
 * when the deleted reading sent with it holds the line. 409 `lineArchived`: re-read; the line live in it → `line-changed`, else
 * `already-deleted` (a failed re-read → its stale form: the server's code is the fact). Order rules and a 404 re-read → the
 * S-4a kinds; contention is served; any other refusal says nothing of its own. A lost answer: no re-read.
 */
export function salesOrderLineDelete(w: SalesOrderWiring): SalesLineDeleteAction {
  const liveDraft = (o: SalesOrder) => o.archived_at === null && o.status === 'draft';
  const stale = (o: SalesOrder): SalesLineDeleteResult => (o.archived_at !== null ? { kind: 'deleted-elsewhere', order: o } : { kind: 'no-longer-draft', order: o });
  const rereadAndCommit = async (signal: AbortSignal): Promise<{ order: SalesOrder; lines: OrderLinesLoad | null; deleted: DeletedOrderLinesLoad | undefined } | null> => {
    const s = w.stamp();
    const again = await loadSalesOrder(readOf(w.caller), w.id, signal).catch(() => ({ kind: 'server-error' as const }));
    if (again.kind !== 'ok') {
      w.onRereadFailed(again.kind, s);
      return null;
    }
    const lines = again.order.archived_at !== null ? null : await loadSalesOrderLines(readOf(w.caller), again.order, signal).catch((): OrderLinesLoad => ({ kind: 'server-error' }));
    const deleted = await deletedFor(w, again.order, lines, signal, loadDeletedSalesOrderLines);
    await w.setOrder(again.order, lines, s, deleted);
    return { order: again.order, lines, deleted };
  };
  const linesOk = (lines: OrderLinesLoad | null): lines is Extract<OrderLinesLoad, { kind: 'ok' }> => lines !== null && lines.kind === 'ok';

  return async (line): Promise<SalesLineDeleteResult> => {
    const deadline = startDeadline(ACTION_DEADLINES_MS.salesLineDelete);
    try {
      let r;
      try {
        r = await w.caller.call('DeleteSalesOrderLine', { id: w.id, lineId: line.id }, undefined, { signal: deadline.signal });
      } catch {
        return { kind: 'unreachable' };
      }
      switch (r.kind) {
        case 'ok': {
          // The write happened: say so even when the re-read shows the order moved on (commit RED M-1).
          const after = await rereadAndCommit(deadline.signal);
          return { kind: 'deleted', restorable: after !== null && holds(after.deleted, line.id), listStale: after === null || !linesOk(after.lines) };
        }
        case 'refused': {
          if (r.rule === PLATFORM_REFUSAL.contention) return { kind: 'refused', message: r.message !== '' ? r.message : null };
          if (r.rule === SALES_ORDER_LINE_REFUSAL.lineArchived) {
            const after = await rereadAndCommit(deadline.signal);
            if (after !== null && !liveDraft(after.order)) return stale(after.order);
            if (after !== null && linesOk(after.lines) && after.lines.lines.some((l) => l.id === line.id)) return { kind: 'line-changed' };
            return { kind: 'already-deleted', restorable: after !== null && holds(after.deleted, line.id), listStale: after === null || !linesOk(after.lines) };
          }
          if (r.rule !== SALES_ORDER_REFUSAL.notDraft && r.rule !== SALES_ORDER_REFUSAL.archived) return { kind: 'refused', message: null };
          const after = await rereadAndCommit(deadline.signal);
          if (after === null) return { kind: 'changed-since-loaded' };
          return liveDraft(after.order) ? { kind: 'refused', message: null } : stale(after.order);
        }
        case 'not-found': {
          const after = await rereadAndCommit(deadline.signal);
          if (after === null) return { kind: 'changed-since-loaded' };
          return liveDraft(after.order) ? { kind: 'refused', message: null } : stale(after.order);
        }
        case 'forbidden':
        case 'session-ended':
        case 'unreachable':
        case 'server-error':
          return { kind: r.kind };
        default:
          return { kind: 'server-error' };
      }
    } finally {
      deadline.cancel();
    }
  };
}

/**
 * Restore line (S-4b2, F-3 item 4). `RestoreSalesOrderLine`, no body, no Idempotency-Key. One deadline (`salesLineRestore`).
 * A 200 re-reads the order, its live lines and its deleted lines and commits them. 409 `lineNotArchived` → re-read →
 * `already-restored` (its stale form when the order or live lines read failed). R9a / R9b / the restore total / the line's
 * item is deleted (BK-62) → their own kinds, never the served text. Order rules and a 404 re-read → the S-4a kinds;
 * contention is served; any other refusal says nothing of its own. A lost answer: no re-read.
 */
export function salesOrderLineRestore(w: SalesOrderWiring): SalesLineRestoreAction {
  const liveDraft = (o: SalesOrder) => o.archived_at === null && o.status === 'draft';
  const stale = (o: SalesOrder): SalesLineRestoreResult => (o.archived_at !== null ? { kind: 'deleted-elsewhere', order: o } : { kind: 'no-longer-draft', order: o });
  const rereadAndCommit = async (signal: AbortSignal): Promise<{ order: SalesOrder; lines: OrderLinesLoad | null } | null> => {
    const s = w.stamp();
    const again = await loadSalesOrder(readOf(w.caller), w.id, signal).catch(() => ({ kind: 'server-error' as const }));
    if (again.kind !== 'ok') {
      w.onRereadFailed(again.kind, s);
      return null;
    }
    const lines = again.order.archived_at !== null ? null : await loadSalesOrderLines(readOf(w.caller), again.order, signal).catch((): OrderLinesLoad => ({ kind: 'server-error' }));
    await w.setOrder(again.order, lines, s, await deletedFor(w, again.order, lines, signal, loadDeletedSalesOrderLines));
    return { order: again.order, lines };
  };
  const listStale = (after: { lines: OrderLinesLoad | null } | null) => after === null || after.lines === null || after.lines.kind !== 'ok';

  return async (line): Promise<SalesLineRestoreResult> => {
    const deadline = startDeadline(ACTION_DEADLINES_MS.salesLineRestore);
    try {
      let r;
      try {
        r = await w.caller.call('RestoreSalesOrderLine', { id: w.id, lineId: line.id }, undefined, { signal: deadline.signal });
      } catch {
        return { kind: 'unreachable' };
      }
      switch (r.kind) {
        case 'ok': {
          // The write happened: say so even when the re-read shows the order moved on (commit RED M-1).
          const after = await rereadAndCommit(deadline.signal);
          return { kind: 'restored', listStale: listStale(after) };
        }
        case 'refused': {
          if (r.rule === PLATFORM_REFUSAL.contention) return { kind: 'refused', message: r.message !== '' ? r.message : null };
          if (r.rule === SALES_ORDER_LINE_REFUSAL.numberTaken) return { kind: 'number-taken' };
          if (r.rule === SALES_ORDER_LINE_REFUSAL.keyTaken) return { kind: 'key-taken' };
          if (r.rule === SALES_ORDER_LINE_REFUSAL.restoreTotal) return { kind: 'total-too-large' };
          if (r.rule === SALES_ORDER_RESTORE_REFUSAL.itemArchived) return { kind: 'item-deleted' };
          if (r.rule === SALES_ORDER_LINE_REFUSAL.lineNotArchived) {
            const after = await rereadAndCommit(deadline.signal);
            if (after !== null && !liveDraft(after.order)) return stale(after.order);
            return { kind: 'already-restored', listStale: listStale(after) };
          }
          if (r.rule !== SALES_ORDER_REFUSAL.notDraft && r.rule !== SALES_ORDER_REFUSAL.archived) return { kind: 'refused', message: null };
          const after = await rereadAndCommit(deadline.signal);
          if (after === null) return { kind: 'changed-since-loaded' };
          return liveDraft(after.order) ? { kind: 'refused', message: null } : stale(after.order);
        }
        case 'not-found': {
          const after = await rereadAndCommit(deadline.signal);
          if (after === null) return { kind: 'changed-since-loaded' };
          return liveDraft(after.order) ? { kind: 'refused', message: null } : stale(after.order);
        }
        case 'forbidden':
        case 'session-ended':
        case 'unreachable':
        case 'server-error':
          return { kind: r.kind };
        default:
          return { kind: 'server-error' };
      }
    } finally {
      deadline.cancel();
    }
  };
}

// ---- Sales S-5b: Cancel order (s5-fe-lead-design.md Revision 1 — FINAL F-1, F-4, with its "Final-check fixes applied" A-1;
// s5-ux-copy.md Revision 1 — FINAL F-4; the purchasing `orderCancel` shape) ----

// An order transition takes Save's wiring as it is; `readLines` is whether the viewer may read the lines.

/** What committed lines say about shipping: any non-zero shipped quantity → true, none → false, lines not read ok → null. */
export const shippedIn = (lines: OrderLinesLoad | null): boolean | null => (lines !== null && lines.kind === 'ok' ? lines.lines.some((l) => !isZeroQuantity(l.quantity_fulfilled)) : null);

/**
 * Cancel order (S-5b). `CancelSalesOrder`, no Idempotency-Key and off the stock-or-money list (`guard:sales_order.status`: a
 * repeat is refused by the status guard). The body is `{}` for an empty Reason box and `{ reason }` exactly as typed otherwise
 * (spaces kept: the server trims, and a blank reason is none there); `null` is never sent; 500 characters after
 * trimming, and the server refuses more.
 * One deadline (`salesOrderCancel`) covers the request and its re-read. Each re-read is stamped immediately before it is
 * sent; the lines are read only when `readLines`; the deleted lines are never read (no reading after a transition is a draft).
 *
 * - **200:** re-read the order and commit it with its lines. If the order re-read fails, commit the 200 body with a lines read
 *   for it, then `onRereadFailed` (key 45). A lines read that fails is committed as that failure: the lines shown before the
 *   press are never kept across a transition.
 * - **409, the status guard (`SALES_ORDER_TRANSITION_REFUSAL.illegalTransition`) or the archived rule
 *   (`SALES_ORDER_REFUSAL.archived`):** re-read and commit whatever it read, then name it (A-1's Cancel rows): a failed
 *   re-read, the archived rule, a deleted reading or any reading not named here → `changed-since-loaded`; after the status
 *   guard, a live cancelled reading → `already-cancelled`, fully shipped → `shipped-in-full`, still confirmed or partly
 *   shipped → `source-status`.
 * - **409 contention** (`PLATFORM_REFUSAL.contention`): its served sentence. **422 at `/reason`:** its served sentence
 *   (`reason-refused`). No other is passed on: any other refusal or 422 says nothing of its own (`refused`). 403, 404 and a lost answer come back as answered, with no re-read.
 */
export function salesOrderCancel(w: SalesOrderWiring): SalesOrderCancelAction {
  /** A live reading's lines, under the action's deadline; `null` for a deleted reading or a viewer without the lines read. */
  const linesFor = (order: SalesOrder, signal: AbortSignal): Promise<OrderLinesLoad | null> =>
    order.archived_at !== null || !w.readLines ? Promise.resolve(null) : loadSalesOrderLines(readOf(w.caller), order, signal).catch((): OrderLinesLoad => ({ kind: 'server-error' }));

  return async (reason): Promise<SalesOrderCancelResult> => {
    const deadline = startDeadline(ACTION_DEADLINES_MS.salesOrderCancel);
    const reread = () => loadSalesOrder(readOf(w.caller), w.id, deadline.signal).catch(() => ({ kind: 'server-error' as const }));
    try {
      const body: CancelSalesOrderInput = reason === '' ? {} : { reason };
      let r;
      try {
        r = await w.caller.call('CancelSalesOrder', { id: w.id }, body, { signal: deadline.signal });
      } catch {
        return { kind: 'unreachable' };
      }
      switch (r.kind) {
        case 'ok': {
          if (!isSalesOrder(r.body)) return { kind: 'server-error' };
          const s = w.stamp();
          const again = await reread();
          const reading = again.kind === 'ok' ? again.order : r.body;
          const lines = await linesFor(reading, deadline.signal);
          await w.setOrder(reading, lines, s);
          if (again.kind !== 'ok') w.onRereadFailed(again.kind, s);
          return { kind: 'cancelled', shipped: shippedIn(lines) };
        }
        case 'refused': {
          if (r.violations !== undefined) {
            const { reason: wrong } = fieldErrorsFrom(r.violations, ['reason']).fieldErrors;
            return wrong !== undefined && wrong !== '' ? { kind: 'reason-refused', message: wrong } : { kind: 'refused' };
          }
          if (r.rule === PLATFORM_REFUSAL.contention) return { kind: 'contention', message: r.message };
          const statusGuard = r.rule === SALES_ORDER_TRANSITION_REFUSAL.illegalTransition;
          if (!statusGuard && r.rule !== SALES_ORDER_REFUSAL.archived) return { kind: 'refused' };
          const s = w.stamp();
          const again = await reread();
          if (again.kind !== 'ok') {
            w.onRereadFailed(again.kind, s);
            return { kind: 'changed-since-loaded' };
          }
          const lines = await linesFor(again.order, deadline.signal);
          await w.setOrder(again.order, lines, s);
          if (!statusGuard || again.order.archived_at !== null) return { kind: 'changed-since-loaded' };
          const status = again.order.status;
          if (status === 'cancelled') return { kind: 'already-cancelled', shipped: shippedIn(lines) };
          if (status === 'fulfilled') return { kind: 'shipped-in-full' };
          if (status === 'confirmed' || status === 'partially_fulfilled') return { kind: 'source-status' };
          return { kind: 'changed-since-loaded' };
        }
        case 'forbidden':
        case 'not-found':
        case 'session-ended':
        case 'unreachable':
        case 'server-error':
          return { kind: r.kind };
        default:
          return { kind: 'server-error' };
      }
    } finally {
      deadline.cancel();
    }
  };
}

// ---- Sales S-5a: Confirm order (s5-fe-lead-design.md Revision 1 — FINAL F-1, F-4, with its "Final-check fixes applied" A-1;
// s5-ux-copy.md Revision 1 — FINAL F-4; the purchasing `orderApprove` shape) ----

/**
 * Confirm order (S-5a). `ConfirmSalesOrder`, with `expected_version`, the version of the order and lines the person read (BK-66;
 * the page works it out when the dialog opens), or no body when there is none to send (an API that serves no version refuses
 * the field); no Idempotency-Key and off the stock-or-money list
 * (`guard:sales_order.status`: a repeat is refused by the status guard). One deadline (`salesOrderConfirm`) covers the request
 * and its re-read. Each re-read is stamped immediately before it is sent; the lines are read only when `readLines`; the
 * deleted lines are never read by this cut (a reading after a transition is not a draft; a refusal's live-draft reading keeps
 * the Deleted lines shown).
 *
 * - **200:** re-read the order and commit it with its lines; the 200 body is returned (61c compares it, never the re-read). If
 *   the order re-read fails, commit the 200 body with a lines read for it, then `onRereadFailed` (key 45). A lines read that
 *   fails is committed as that failure: the lines shown before the press are never kept across a transition.
 * - **409, the status guard (`SALES_ORDER_TRANSITION_REFUSAL.illegalTransition`) or the archived rule
 *   (`SALES_ORDER_REFUSAL.archived`):** re-read and commit whatever it read, then name it (A-1's Confirm rows): a failed re-read
 *   → `changed-since-loaded`; a deleted reading → `deleted-meanwhile`; the archived rule with a live reading →
 *   `changed-since-loaded`; after the status guard, a live confirmed / partly / fully shipped reading → `already-confirmed`, a
 *   live cancelled one → `cancelled-meanwhile`, a live draft → `source-status`, anything else → `changed-since-loaded`.
 * - **409, Confirm's preconditions** (`noLiveLine`, `customerArchived`): `no-lines` / `customer-deleted`, no re-read here (the
 *   page re-reads on dismiss).
 * - **409, the order or a line changed since the version sent** (`changedSinceRead`): its served sentence, no re-read here (the
 *   page re-reads the order, then its lines, on dismiss, so the next confirmation names the new version).
 * - **409 contention** (`PLATFORM_REFUSAL.contention`): its served sentence. Any other refusal, and a
 *   422, say nothing of their own (`refused`). 403, 404 and a lost answer come back as answered, with no re-read.
 */
export function salesOrderConfirm(w: SalesOrderWiring): SalesOrderConfirmAction {
  /** A live reading's lines, under the action's deadline; `null` for a deleted reading or a viewer without the lines read. */
  const linesFor = (order: SalesOrder, signal: AbortSignal): Promise<OrderLinesLoad | null> =>
    order.archived_at !== null || !w.readLines ? Promise.resolve(null) : loadSalesOrderLines(readOf(w.caller), order, signal).catch((): OrderLinesLoad => ({ kind: 'server-error' }));

  return async (version): Promise<SalesOrderConfirmResult> => {
    const deadline = startDeadline(ACTION_DEADLINES_MS.salesOrderConfirm);
    const reread = () => loadSalesOrder(readOf(w.caller), w.id, deadline.signal).catch(() => ({ kind: 'server-error' as const }));
    try {
      let r;
      try {
        const body: ConfirmSalesOrderInput | undefined = version === undefined ? undefined : { expected_version: version };
        r = await w.caller.call('ConfirmSalesOrder', { id: w.id }, body, { signal: deadline.signal });
      } catch {
        return { kind: 'unreachable' };
      }
      switch (r.kind) {
        case 'ok': {
          if (!isSalesOrder(r.body)) return { kind: 'server-error' };
          const body = r.body;
          const s = w.stamp();
          const again = await reread();
          const reading = again.kind === 'ok' ? again.order : body;
          const lines = await linesFor(reading, deadline.signal);
          await w.setOrder(reading, lines, s);
          if (again.kind !== 'ok') w.onRereadFailed(again.kind, s);
          return { kind: 'confirmed', order: body };
        }
        case 'refused': {
          if (r.violations !== undefined) return { kind: 'refused' };
          if (r.rule === PLATFORM_REFUSAL.contention) return { kind: 'contention', message: r.message };
          if (r.rule === SALES_ORDER_TRANSITION_REFUSAL.changedSinceRead) return { kind: 'changed-since-read', message: r.message };
          if (r.rule === SALES_ORDER_TRANSITION_REFUSAL.noLiveLine) return { kind: 'no-lines' };
          if (r.rule === SALES_ORDER_TRANSITION_REFUSAL.customerArchived) return { kind: 'customer-deleted' };
          const statusGuard = r.rule === SALES_ORDER_TRANSITION_REFUSAL.illegalTransition;
          if (!statusGuard && r.rule !== SALES_ORDER_REFUSAL.archived) return { kind: 'refused' };
          const s = w.stamp();
          const again = await reread();
          if (again.kind !== 'ok') {
            w.onRereadFailed(again.kind, s);
            return { kind: 'changed-since-loaded' };
          }
          const lines = await linesFor(again.order, deadline.signal);
          await w.setOrder(again.order, lines, s);
          if (again.order.archived_at !== null) return { kind: 'deleted-meanwhile' };
          if (!statusGuard) return { kind: 'changed-since-loaded' };
          if (isConfirmTarget(again.order)) return { kind: 'already-confirmed', order: again.order };
          if (again.order.status === 'cancelled') return { kind: 'cancelled-meanwhile', order: again.order };
          if (again.order.status === 'draft') return { kind: 'source-status' };
          return { kind: 'changed-since-loaded' };
        }
        case 'forbidden':
        case 'not-found':
        case 'session-ended':
        case 'unreachable':
        case 'server-error':
          return { kind: r.kind };
        default:
          return { kind: 'server-error' };
      }
    } finally {
      deadline.cancel();
    }
  };
}

/** Restore order's wiring (S-6a): the transition wiring, plus whether an earlier press on this page lost its answer. */
export interface SalesOrderRestoreWiring extends SalesOrderWiring {
  /**
   * Captured by the page before this press (its commit clears the flag): only then does a 409 "not archived" whose re-read
   * reads live say `restored` (R1-4; the S-5 `prior` precedent). It also makes "not archived", contention and a refusal with no rule
   * "can't tell" when the order can't be read again. Every other refusal ignores it (X-3): the server saw the order deleted.
   */
  readonly prior: boolean;
}

/**
 * Restore order (S-6a; s6-fe-lead-design.md Revision 1 — FINAL R1-4, with its final-check fixes). `RestoreSalesOrder`, no
 * body, no Idempotency-Key. One deadline (`salesOrderRestore`) covers the request, the GetSalesOrder re-read and, for a
 * ListSalesOrderLines holder, the live lines and, for a page showing Deleted lines, a live draft's deleted
 * lines (`deletedFor`). The cut imports no copy: the page builds every sentence (D-5).
 *
 * - **200:** re-read under a fresh stamp and commit it with its lines. If the re-read fails, commit the 200 body with a lines
 *   read for it, then `onRereadFailed` (the page passes a `flushSync`'d one, so key 45 mounts before the banner's h1 focus).
 *   `restored`, with the number and, when a Deleted lines reading was committed ok for a live draft, its count (else `null`).
 * - **409, any rule:** re-read under a fresh stamp and commit what it reads. Live: "not archived" with `prior` → `restored`;
 *   any other live answer → `already-live` with no message (the page says `alreadyRestored`), whatever the flag (X-3).
 *   The re-read failed after a press whose answer was lost, and the rule leaves open that it restored the order ("not archived",
 *   contention, or no rule) → `unreachable` or `server-error`, as the re-read failed.
 *   Still deleted, or the re-read failed (`onRereadFailed` first, X-2) → `refused` with no message, except the served
 *   sentences of contention and the deleted-item rule (BK-62), the only two passed on; the page names any other rule by code.
 * - **422:** `refused` with no message. 403, 404, 401 and a lost answer come back as answered, with no re-read.
 */
export function salesOrderRestore(w: SalesOrderRestoreWiring): SalesOrderRestoreAction {
  /** A live reading's lines, under the action's deadline; `null` for a deleted reading or a viewer without the lines read. */
  const linesFor = (order: SalesOrder, signal: AbortSignal): Promise<OrderLinesLoad | null> =>
    order.archived_at !== null || !w.readLines ? Promise.resolve(null) : loadSalesOrderLines(readOf(w.caller), order, signal).catch((): OrderLinesLoad => ({ kind: 'server-error' }));
  /** Commits a reading with its lines (and a live draft's deleted lines); answers the Deleted lines count, or `null`. */
  const commitReading = async (order: SalesOrder, s: number, signal: AbortSignal): Promise<number | null> => {
    const lines = await linesFor(order, signal);
    const deleted = await deletedFor(w, order, lines, signal, loadDeletedSalesOrderLines);
    await w.setOrder(order, lines, s, deleted);
    return deleted !== undefined && deleted.kind === 'ok' ? deleted.lines.length : null;
  };

  return async (): Promise<SalesOrderRestoreOutcome> => {
    const deadline = startDeadline(ACTION_DEADLINES_MS.salesOrderRestore);
    const reread = () => loadSalesOrder(readOf(w.caller), w.id, deadline.signal).catch(() => ({ kind: 'server-error' as const }));
    try {
      let r;
      try {
        r = await w.caller.call('RestoreSalesOrder', { id: w.id }, undefined, { signal: deadline.signal });
      } catch {
        return { kind: 'unreachable' };
      }
      switch (r.kind) {
        case 'ok': {
          if (!isSalesOrder(r.body)) return { kind: 'server-error' };
          const body = r.body;
          const s = w.stamp();
          const again = await reread();
          const reading = again.kind === 'ok' ? again.order : body;
          const deletedLines = await commitReading(reading, s, deadline.signal);
          if (again.kind !== 'ok') w.onRereadFailed(again.kind, s);
          return { kind: 'restored', number: reading.order_number, deletedLines };
        }
        case 'refused': {
          if (r.violations !== undefined) return { kind: 'refused', rule: r.rule, message: '' };
          const message = r.rule === PLATFORM_REFUSAL.contention || r.rule === SALES_ORDER_RESTORE_REFUSAL.itemArchived ? r.message : '';
          const s = w.stamp();
          const again = await reread();
          if (again.kind !== 'ok') {
            w.onRereadFailed(again.kind, s);
            // The notice then has the same heading as the page's reading error.
            const unknown = w.prior && (r.rule === SALES_ORDER_RESTORE_REFUSAL.notArchived || r.rule === PLATFORM_REFUSAL.contention || r.rule === '');
            if (unknown) return { kind: again.kind === 'unreachable' ? 'unreachable' : 'server-error' };
            return { kind: 'refused', rule: r.rule, message };
          }
          const deletedLines = await commitReading(again.order, s, deadline.signal);
          if (again.order.archived_at !== null) return { kind: 'refused', rule: r.rule, message };
          const number = again.order.order_number;
          if (r.rule === SALES_ORDER_RESTORE_REFUSAL.notArchived && w.prior) return { kind: 'restored', number, deletedLines };
          return { kind: 'already-live', message: '', number, deletedLines };
        }
        case 'forbidden':
        case 'not-found':
        case 'session-ended':
        case 'unreachable':
        case 'server-error':
          return { kind: r.kind };
        default:
          return { kind: 'server-error' };
      }
    } finally {
      deadline.cancel();
    }
  };
}

// ---- Sales S-6b: Delete order (s6-fe-lead-design.md Revision 1 — FINAL R1-3, R1-4, with its "Final-check fixes applied"; the
// purchasing `orderDelete` shape over this family's stale rules) ----

/** Delete order's wiring (S-6b): Save's wiring, the earlier lost answer, and the 204 floor. */
export interface SalesOrderDeleteWiring extends SalesOrderWiring {
  /**
   * Captured by the page before this press (its commit clears the flag): only then does a 409 "archived" whose re-read reads
   * deleted, or fails, mean this page's earlier press did it (`deleted`, row 3; final check L-F1).
   */
  readonly prior: boolean;
  /**
   * The 204 floor: raises what the page shows to the stamp of the delete's re-read, before that re-read is sent, so a reading
   * asked for before the delete (a Retry or a Save's re-read still in flight) cannot undo it, even when this re-read fails.
   */
  readonly onDeleted: (asOf: number) => void;
}

/**
 * Delete order (S-6b; s6-fe-lead-design.md Revision 1 — FINAL R1-4). `DeleteSalesOrder`, no body, no Idempotency-Key, off the
 * stock-or-money list (a repeat is refused "archived"). One deadline (`salesOrderDelete`) covers the request and its re-read:
 * the GetSalesOrder reading and, for a live reading, its lines (`readLines`) and a live draft's deleted lines
 * (`deletedFor`). The cut imports no copy: the page builds every sentence.
 *
 * - **204:** `onDeleted` at a fresh stamp, then re-read and commit it (deleted: no lines; a live draft, restored in between: its
 *   lines and deleted lines). A failed re-read is `onRereadFailed` (a 403 or 404 swaps the page). `deleted` either way.
 * - **409 "archived" (`SALES_ORDER_REFUSAL.archived`):** re-read under a fresh stamp and commit what it reads. With `prior`, a
 *   deleted or failed reading means the earlier lost press did it: `onDeleted`, `onRereadFailed` when failed, and `deleted`. A
 *   live draft (flag or not) → `deleted-and-restored`; no flag: deleted → `already-deleted`, failed → `changed-since-loaded`.
 * - **409 "not a draft" (`SALES_ORDER_REFUSAL.notDraft`):** the same re-read. A live order that is not a draft →
 *   `no-longer-draft` with it; deleted → as "archived"; failed → `changed-since-loaded`, whatever the flag; a live draft →
 *   `refused` with no message.
 * - **409 contention** (`PLATFORM_REFUSAL.contention`): its served sentence, the only one passed on. Any other refusal, and a 422,
 *   say nothing of their own (`refused`, no message). 403, 404, 401 and a lost answer come back as answered, with no re-read.
 */
export function salesOrderDelete(w: SalesOrderDeleteWiring): SalesOrderDeleteAction {
  /** A live reading's lines, under the action's deadline; `null` for a deleted reading or a viewer without the lines read. */
  const linesFor = (order: SalesOrder, signal: AbortSignal): Promise<OrderLinesLoad | null> =>
    order.archived_at !== null || !w.readLines ? Promise.resolve(null) : loadSalesOrderLines(readOf(w.caller), order, signal).catch((): OrderLinesLoad => ({ kind: 'server-error' }));
  /** Commits a reading with its lines (and a live draft's deleted lines). */
  const commitReading = async (order: SalesOrder, s: number, signal: AbortSignal): Promise<void> => {
    const lines = await linesFor(order, signal);
    await w.setOrder(order, lines, s, await deletedFor(w, order, lines, signal, loadDeletedSalesOrderLines));
  };

  return async (): Promise<SalesOrderDeleteOutcome> => {
    const deadline = startDeadline(ACTION_DEADLINES_MS.salesOrderDelete);
    const reread = () => loadSalesOrder(readOf(w.caller), w.id, deadline.signal).catch(() => ({ kind: 'server-error' as const }));
    try {
      let r;
      try {
        r = await w.caller.call('DeleteSalesOrder', { id: w.id }, undefined, { signal: deadline.signal });
      } catch {
        return { kind: 'unreachable' };
      }
      switch (r.kind) {
        case 'ok': {
          const s = w.stamp();
          w.onDeleted(s);
          const again = await reread();
          if (again.kind === 'ok') await commitReading(again.order, s, deadline.signal);
          else w.onRereadFailed(again.kind, s);
          return { kind: 'deleted' };
        }
        case 'refused': {
          if (r.violations !== undefined) return { kind: 'refused', rule: r.rule, message: '' };
          if (r.rule === PLATFORM_REFUSAL.contention) return { kind: 'contention', message: r.message };
          const notDraft = r.rule === SALES_ORDER_REFUSAL.notDraft;
          if (!notDraft && r.rule !== SALES_ORDER_REFUSAL.archived) return { kind: 'refused', rule: r.rule, message: '' };
          const s = w.stamp();
          const again = await reread();
          if (again.kind !== 'ok') {
            if (w.prior && !notDraft) {
              w.onDeleted(s);
              w.onRereadFailed(again.kind, s);
              return { kind: 'deleted' };
            }
            w.onRereadFailed(again.kind, s);
            return { kind: 'changed-since-loaded' };
          }
          // The floor goes up before the commit, as after a 204: the commit then clears `deletedHere` over a good reading.
          const deleted = again.order.archived_at !== null;
          if (deleted && w.prior) w.onDeleted(s);
          await commitReading(again.order, s, deadline.signal);
          if (deleted) return w.prior ? { kind: 'deleted' } : { kind: 'already-deleted' };
          if (again.order.status === 'draft') return notDraft ? { kind: 'refused', rule: r.rule, message: '' } : { kind: 'deleted-and-restored' };
          return { kind: 'no-longer-draft', order: again.order };
        }
        case 'forbidden':
        case 'not-found':
        case 'session-ended':
        case 'unreachable':
        case 'server-error':
          return { kind: r.kind };
        default:
          return { kind: 'server-error' };
      }
    } finally {
      deadline.cancel();
    }
  };
}

// ---- Invoices F-2b: Issue invoice on the shipment page (f2-fe-lead-design.md D-6 as replaced by Revision 1 R-3 and FA-1;
// b4-architecture.md Revision 16 R16-4; SEC build/sec-confirms.md "## F-2 R-13" conditions (a)–(d)) ----

const isIssued = (body: unknown): body is { id: string; invoice_number: string } =>
  !!body &&
  typeof body === 'object' &&
  typeof (body as { id?: unknown }).id === 'string' &&
  isRecordId((body as { id: string }).id) &&
  typeof (body as { invoice_number?: unknown }).invoice_number === 'string' &&
  (body as { invoice_number: string }).invoice_number !== '';

/**
 * Issue invoice (Invoices F-2b). `IssueInvoice`, with no body, under ONE held Idempotency-Key per shipment page (R10-7, the
 * GR-2 H-1 rule: it is on the stock-or-money list). The server never replays the key — a repeat is refused (the
 * already-invoiced refusal), never doubled — so the held key serves the guard and the 428, not the recovery of a lost answer:
 * that is the re-read's job. The key is consumed by a well-formed 201 and by the already-invoiced refusal, and kept
 * otherwise. One deadline (`invoiceIssue`) covers the request and its one re-read.
 *
 * - **201:** well-formed only when `id` is a record id and `invoice_number` a non-empty string (FA-1); cut down to `{kind:
 *   'issued', id, invoiceNumber}` here, so the total, customer and dates never reach a shipment surface (R16-4; SEC (a)).
 *   Anything else is `server-error`, the key kept, and handled as a lost answer. Nothing is re-read after a 201.
 * - **409, already invoiced:** re-read the shipment's first page of invoices (when `rereadInvoices`), so the page can name
 *   the live one from its own read, never from the served text (R-14), and commit the section.
 * - **409, the four rules with the page's own sentences** (terms, nothing to bill, a negative total, a total too large):
 *   by rule, never the served text (H-3). **The numbering refusals and contention:** the served sentence. Any other refusal,
 *   and a 422, say nothing of their own (`refused`).
 * - **Lost answer** (unreachable, deadline, 5xx, a malformed 201): re-read the first page (when `rereadInvoices`), so the
 *   page can tell whether an invoice exists now. 403, 404 and 401 come back as answered, with no re-read.
 *
 * `rereadInvoices` is the page's `canListInvoices && canOpenInvoice` (FA-1 (b): a viewer who may not open invoices is never
 * shown a number from a re-read). Every re-read is `ListInvoices` through `loadShipmentInvoices` over the browser transport
 * the page passes in, cut to money-free rows.
 */
export function invoiceIssue(caller: ApiCaller, fulfilmentId: string, rereadInvoices: boolean, newKey: () => string = () => crypto.randomUUID()): InvoiceIssueAction {
  const held = heldKey(newKey);
  return async (): Promise<InvoiceIssueResult> => {
    const deadline = startDeadline(ACTION_DEADLINES_MS.invoiceIssue);
    // A re-read that fails in any way, or throws, is that failure, never a rejection (the key may already be consumed).
    const reread = async (): Promise<ShipmentInvoicesLoad | null> =>
      rereadInvoices ? loadShipmentInvoices(readOf(caller), fulfilmentId, { q: '', cursor: null }, deadline.signal).catch((): ShipmentInvoicesLoad => ({ kind: 'server-error' })) : null;
    try {
      let r;
      try {
        r = await caller.call('IssueInvoice', { id: fulfilmentId }, undefined, { signal: deadline.signal, idempotencyKey: held.key() });
      } catch {
        return { kind: 'unreachable', reread: await reread() };
      }
      switch (r.kind) {
        case 'ok':
          if (!isIssued(r.body)) return { kind: 'server-error', reread: await reread() };
          held.consumed();
          return { kind: 'issued', id: r.body.id, invoiceNumber: r.body.invoice_number };
        case 'refused':
          if (r.violations !== undefined) return { kind: 'refused' };
          switch (r.rule) {
            case INVOICE_ISSUE_REFUSAL.alreadyInvoiced:
              held.consumed();
              return { kind: 'already-invoiced', reread: await reread() };
            case INVOICE_ISSUE_REFUSAL.termsUnusable:
              return { kind: 'terms-unusable' };
            case INVOICE_ISSUE_REFUSAL.nothingToBill:
              return { kind: 'nothing-to-bill' };
            case INVOICE_ISSUE_REFUSAL.negativeTotal:
              return { kind: 'negative-total' };
            case INVOICE_ISSUE_REFUSAL.totalTooLarge:
              return { kind: 'total-too-large' };
            case INVOICE_ISSUE_REFUSAL.numbersExhausted:
              return r.message !== '' ? { kind: 'served', message: r.message, final: true } : { kind: 'refused' };
            case INVOICE_ISSUE_REFUSAL.numberRace:
            case PLATFORM_REFUSAL.contention:
              return r.message !== '' ? { kind: 'served', message: r.message, final: false } : { kind: 'refused' };
            default:
              return { kind: 'refused' };
          }
        case 'unreachable':
        case 'server-error':
          return { kind: r.kind, reread: await reread() };
        case 'forbidden':
          return { kind: 'forbidden' };
        case 'not-found':
          return { kind: 'not-found' };
        case 'session-ended':
          return { kind: 'session-ended' };
        default:
          return { kind: 'server-error', reread: await reread() };
      }
    } finally {
      deadline.cancel();
    }
  };
}


// ---- Invoices F-2c: Record payment and Reverse payment on the invoice page (f2-fe-lead-design.md D-8 as replaced by Revision
// 1 R-3, D-11, D-12, R-5, FA-2; b4-architecture.md Revision 16 R16-5; the sales Cancel order shape) ----

/**
 * What the invoice page gives a payment transition: its transport, the invoice, the page's stamp (taken immediately before a
 * re-read is sent), and how to commit a reading under that stamp or say its re-read failed. No viewer id and no role: the
 * recorder rule is the server's (R16-5). No operation is named here (the Ship files' source check).
 */
export interface InvoiceTransitionWiring {
  readonly caller: ApiCaller;
  readonly id: string;
  readonly stamp: () => number;
  /** Commits a reading of the invoice under the stamp of its re-read (the page drops one older than what it shows). */
  readonly setInvoice: (invoice: Invoice, asOf: number) => void;
  /** The re-read after a 200 did not answer an invoice: the page shows its region error (`rereadFailed`). */
  readonly onRereadFailed: (failure: ReadFailure, asOf: number) => void;
}

/**
 * Record payment (Invoices F-2c). `PayInvoice`, no Idempotency-Key (`guard:invoice.status`: a repeat is refused by the status
 * guard, which is why a retry "won't be recorded twice"). The body is `{}` exactly when `acknowledged` is null (D-12: no date,
 * so the server records the payment at its own time); Credit family F-3e (D-14, R17-6 re-pin) widens it: a list sends exactly
 * `{acknowledged_return_ids: [...]}`, typed as `PayInvoiceInput` (the page passes every listed id, and only once the
 * required box is ticked). One deadline (`invoicePay`) covers the request and its one re-read.
 *
 * - **200:** re-read `GetInvoice` and commit it; if the re-read fails, commit the 200 body and tell the page (`rereadFailed`).
 *   The lines are not re-read here; the page reads them again if the credited amount moved (FE-R30).
 *   The result carries the 200's own credited total (FE-R32), so the page can say that a credit was issued meanwhile.
 * - **409 status guard:** re-read and commit whatever it read; `reading` is its served status (null when the re-read failed).
 *   The page decides with its own flag (FA-2).
 * - **409 by rule** (`has_an_amount_due`, `has_no_uncredited_return`): the rule only — never the served text, which for the
 *   uncredited return carries return ids and an API field name — and no re-read here (the page re-reads on dismiss, and in
 *   F-3e re-reads the returns list itself).
 * - **422 on `/acknowledged_return_ids`** (F-3e; an id that is not a return of this shipment, `unknown_reference`, or not a
 *   uuid): `unknown-return`. The list the page read is wrong, so the page says it changed since loading (final, no re-read).
 * - **409 `error_return_cannot_be_acknowledged`** (F-3e): `error-return` with its served sentence (key 103's fallback).
 * - **409 `changed_since_read`** (BK-69; only when `expected_version` was sent): `changed-since-read` with its served sentence,
 *   no re-read here (the page reads it: at once for a reversal, and on dismiss).
 * - **Contention:** its served sentence. Any other refusal and any other 422: `refused`.
 *   403, 404, 401 and a lost answer come back as answered, with no re-read.
 */
export function invoicePay(w: InvoiceTransitionWiring): InvoicePayAction {
  return async (acknowledged, version): Promise<InvoiceTransitionResult> => {
    const deadline = startDeadline(ACTION_DEADLINES_MS.invoicePay);
    const reread = () => loadInvoice(readOf(w.caller), w.id, deadline.signal).catch(() => ({ kind: 'server-error' as const }));
    try {
      const body: PayInvoiceInput = { ...(acknowledged === null ? {} : { acknowledged_return_ids: [...acknowledged] }), ...(version === undefined ? {} : { expected_version: version }) };
      let r;
      try {
        r = await w.caller.call('PayInvoice', { id: w.id }, body, { signal: deadline.signal });
      } catch {
        return { kind: 'unreachable' };
      }
      switch (r.kind) {
        case 'ok': {
          if (!isInvoice(r.body)) return { kind: 'server-error' };
          const s = w.stamp();
          const again = await reread();
          w.setInvoice(again.kind === 'ok' ? again.invoice : r.body, s);
          if (again.kind !== 'ok') w.onRereadFailed(again.kind, s);
          return { kind: 'done', amountCredited: r.body.amount_credited };
        }
        case 'refused': {
          if (r.violations !== undefined) return acknowledged !== null && r.violations.some((v) => v.pointer.startsWith('/acknowledged_return_ids')) ? { kind: 'unknown-return' } : { kind: 'refused' };
          if (r.rule === PLATFORM_REFUSAL.contention) return { kind: 'contention', message: r.message };
          if (r.rule === INVOICE_PAYMENT_REFUSAL.changedSinceRead) return { kind: 'changed-since-read', message: r.message };
          if (r.rule === INVOICE_PAYMENT_REFUSAL.hasAnAmountDue) return { kind: 'rule', rule: 'has-an-amount-due' };
          if (r.rule === INVOICE_PAYMENT_REFUSAL.uncreditedReturn) return { kind: 'rule', rule: 'uncredited-return' };
          if (r.rule === INVOICE_PAYMENT_REFUSAL.errorReturn) return { kind: 'error-return', message: r.message };
          if (r.rule !== INVOICE_PAYMENT_REFUSAL.illegalTransition) return { kind: 'refused' };
          const s = w.stamp();
          const again = await reread();
          if (again.kind !== 'ok') return { kind: 'status', reading: null, amountCredited: null };
          w.setInvoice(again.invoice, s);
          return { kind: 'status', reading: again.invoice.status, amountCredited: again.invoice.amount_credited };
        }
        case 'forbidden':
        case 'not-found':
        case 'session-ended':
        case 'unreachable':
        case 'server-error':
          return { kind: r.kind };
        default:
          return { kind: 'server-error' };
      }
    } finally {
      deadline.cancel();
    }
  };
}

/**
 * Reverse payment (Invoices F-2c). `ReverseInvoicePayment`, no Idempotency-Key (`guard:invoice.status`). The body is
 * `{ reason }` exactly as typed (spaces kept: the server trims; the dialog has refused a blank one before calling), with
 * `expected_version` when a version is served (BK-69); no client
 * cap until SEC sets one. One deadline (`invoiceReverse`) covers the request and its one re-read. As Record payment, plus:
 *
 * - **409 `reverser_is_not_the_recorder`:** the rule only (UX's `notTheRecorder`); the page never compares who recorded it.
 * - **422 at `/reason`:** `reason-required` (the dialog shows UX's `reasonRequired`); any other 422 is `refused`.
 */
export function invoiceReverse(w: InvoiceTransitionWiring): InvoiceReverseAction {
  return async (reason, version): Promise<InvoiceTransitionResult> => {
    const deadline = startDeadline(ACTION_DEADLINES_MS.invoiceReverse);
    const reread = () => loadInvoice(readOf(w.caller), w.id, deadline.signal).catch(() => ({ kind: 'server-error' as const }));
    try {
      const body: { reason: string; expected_version?: number } = version === undefined ? { reason } : { reason, expected_version: version };
      let r;
      try {
        r = await w.caller.call('ReverseInvoicePayment', { id: w.id }, body, { signal: deadline.signal });
      } catch {
        return { kind: 'unreachable' };
      }
      switch (r.kind) {
        case 'ok': {
          if (!isInvoice(r.body)) return { kind: 'server-error' };
          const s = w.stamp();
          const again = await reread();
          w.setInvoice(again.kind === 'ok' ? again.invoice : r.body, s);
          if (again.kind !== 'ok') w.onRereadFailed(again.kind, s);
          return { kind: 'done', amountCredited: r.body.amount_credited };
        }
        case 'refused': {
          if (r.violations !== undefined) return r.violations.some((v) => v.pointer === '/reason') ? { kind: 'reason-required' } : { kind: 'refused' };
          if (r.rule === PLATFORM_REFUSAL.contention) return { kind: 'contention', message: r.message };
          if (r.rule === INVOICE_PAYMENT_REFUSAL.changedSinceRead) return { kind: 'changed-since-read', message: r.message };
          if (r.rule === INVOICE_PAYMENT_REFUSAL.notTheRecorder) return { kind: 'rule', rule: 'not-the-recorder' };
          if (r.rule !== INVOICE_PAYMENT_REFUSAL.illegalTransition) return { kind: 'refused' };
          const s = w.stamp();
          const again = await reread();
          if (again.kind !== 'ok') return { kind: 'status', reading: null, amountCredited: null };
          w.setInvoice(again.invoice, s);
          return { kind: 'status', reading: again.invoice.status, amountCredited: again.invoice.amount_credited };
        }
        case 'forbidden':
        case 'not-found':
        case 'session-ended':
        case 'unreachable':
        case 'server-error':
          return { kind: r.kind };
        default:
          return { kind: 'server-error' };
      }
    } finally {
      deadline.cancel();
    }
  };
}

// ---- Invoices F-2d: Void invoice (f2-fe-lead-design.md D-8 as replaced by Revision 1 R-3; R-5's Void row; FA-2). It takes
// the payment transitions' wiring (`InvoiceTransitionWiring`): the same page, stamp rule and commit. ----

/**
 * Void invoice (F-2d), the `salesOrderCancel` shape. `VoidInvoice`, no Idempotency-Key and off the stock-or-money list
 * (`guard:invoice.status`: a repeat is refused by the status guard). The body is `{ reason }` exactly as typed (the dialog
 * never sends a blank one; the server trims). One deadline (`invoiceVoid`) covers the request and its re-read; each re-read
 * is `GetInvoice` through `loadInvoice`, stamped immediately before it is sent.
 *
 * - **200:** re-read the invoice and commit it. If the re-read fails, commit the 200 body, then `onRereadFailed`
 *   (`rereadFailed`). A malformed 200 is `server-error` (a lost answer).
 * - **409, the status guard:** re-read, commit, then name it: void → `already-void`, paid → `paid-meanwhile`, issued /
 *   overdue → `source-status`, anything else → `changed-since-loaded`; a failed re-read → `status-unread` (no
 *   region error here: the page re-reads on Close, F-2c's rule).
 * - **409 by rule:** `credited` (V2-R-17), `payment-reversed` (B′), no re-read here (the page re-reads on dismiss);
 *   contention → its served sentence. **422** with a violation at `/reason` → `reason-required`; any other 409 or 422 →
 *   `refused`. 403, 404, 401 and a lost answer come back as answered, with no re-read.
 */
export function invoiceVoid(w: InvoiceTransitionWiring): InvoiceVoidAction {
  return async (reason): Promise<InvoiceVoidResult> => {
    const deadline = startDeadline(ACTION_DEADLINES_MS.invoiceVoid);
    const reread = () => loadInvoice(readOf(w.caller), w.id, deadline.signal).catch(() => ({ kind: 'server-error' as const }));
    try {
      const body: VoidInvoiceInput = { reason };
      let r;
      try {
        r = await w.caller.call('VoidInvoice', { id: w.id }, body, { signal: deadline.signal });
      } catch {
        return { kind: 'unreachable' };
      }
      switch (r.kind) {
        case 'ok': {
          if (!isInvoice(r.body)) return { kind: 'server-error' };
          const s = w.stamp();
          const again = await reread();
          w.setInvoice(again.kind === 'ok' ? again.invoice : r.body, s);
          if (again.kind !== 'ok') w.onRereadFailed(again.kind, s);
          return { kind: 'voided' };
        }
        case 'refused': {
          if (r.violations !== undefined) return r.violations.some((v) => v.pointer === '/reason') ? { kind: 'reason-required' } : { kind: 'refused' };
          if (r.rule === PLATFORM_REFUSAL.contention) return { kind: 'contention', message: r.message };
          if (r.rule === INVOICE_VOID_REFUSAL.credited) return { kind: 'credited' };
          if (r.rule === INVOICE_VOID_REFUSAL.paymentReversed) return { kind: 'payment-reversed' };
          if (r.rule !== INVOICE_VOID_REFUSAL.illegalTransition) return { kind: 'refused' };
          const s = w.stamp();
          const again = await reread();
          if (again.kind !== 'ok') return { kind: 'status-unread' };
          w.setInvoice(again.invoice, s);
          const status = again.invoice.status;
          if (status === 'void') return { kind: 'already-void' };
          if (status === 'paid') return { kind: 'paid-meanwhile' };
          if (status === 'issued' || status === 'overdue') return { kind: 'source-status' };
          return { kind: 'changed-since-loaded' };
        }
        case 'forbidden':
        case 'not-found':
        case 'session-ended':
        case 'unreachable':
        case 'server-error':
          return { kind: r.kind };
        default:
          return { kind: 'server-error' };
      }
    } finally {
      deadline.cancel();
    }
  };
}


// ---- Credit family F-3b: Record a return from a shipment (f3-fe-lead-design.md D-8 as replaced by R-5, FP-8; b4-architecture.md
// Revision 17 R17-5, R17-6; UX key 96 with RF-1 and FC-3) ----

/** A 422 pointer naming one sent row's field. */
const RETURN_ROW_POINTER = /^\/lines\/(\d+)\/(quantity|storage_location_id|fulfilment_line_id)$/;
/** The rules whose served sentence is shown (key 96 *served*), chosen by rule, never by text. */
const RETURN_SERVED_RULES: readonly string[] = [SALES_RETURN_REFUSAL.originBinIsLive, SALES_RETURN_REFUSAL.warehouseIsLive, SALES_RETURN_REFUSAL.onHandFits, SALES_RETURN_REFUSAL.numbersExhausted, SALES_RETURN_REFUSAL.numberRace, PLATFORM_REFUSAL.contention];

const isRecordedReturn = (body: unknown): body is { id: string; sales_return_number: string } =>
  !!body &&
  typeof body === 'object' &&
  typeof (body as { id?: unknown }).id === 'string' &&
  isRecordId((body as { id: string }).id) &&
  typeof (body as { sales_return_number?: unknown }).sales_return_number === 'string' &&
  (body as { sales_return_number: string }).sales_return_number !== '';

/**
 * Record return (Credit family F-3b). `CreateSalesReturn` under ONE held Idempotency-Key per record page (R17-5, the GR-2 H-1
 * rule; the F-1 Ship contract): taken before the send, held across edits, consumed only by a well-formed 201 or a 409
 * `idempotency-key-conflict`. The server replays a same-key, same-body retry with the first return (B-2) and refuses a same-key
 * edited body (B-18), so a press after a lost answer can never record the return twice and the form never freezes. One
 * deadline (`salesReturnCreate`) covers the request and its one re-read.
 *
 * - **201:** well-formed only when `id` is a record id and `sales_return_number` a non-empty string; cut to `{kind:
 *   'recorded', id, number}` here. Anything else is `server-error`, the key kept (a lost answer).
 * - **409 `idempotency-key-conflict`:** an earlier press was recorded. The key is consumed and, when `rereadReturns` (the
 *   page's own list permission), the shipment's first page is re-read through `loadShipmentReturns` and its newest row named;
 *   never "you recorded it" (RF-1 `earlierRecorded`).
 * - **409 by rule:** `quantity_within_shipped`, `recorded_in_error_before_invoice` and `error_returns_to_its_bin` in the page's
 *   own words (never their served sentences: unit-less quantities, a line number counted in the request); the served rules pass their sentence.
 * - **422:** by pointer and code only: a row's location (`storage_location.*`, `unknown_reference`), quantity
 *   (`not_a_positive_decimal`, `stock_level.returned_quantity_fits`), shipment line (`unknown_reference`), `/lines`
 *   (`at_least_one_line`), `/reason`. Indexes are the SENT order's.
 * - 403, 404, 401 and a lost answer come back as answered, with no re-read.
 */
export function salesReturnCreate(caller: ApiCaller, fulfilmentId: string, rereadReturns: boolean, newKey: () => string = () => crypto.randomUUID()): RecordReturnAction {
  const held = heldKey(newKey);
  return async (body: CreateSalesReturnInput): Promise<RecordReturnResult> => {
    const deadline = startDeadline(ACTION_DEADLINES_MS.salesReturnCreate);
    try {
      let r;
      try {
        r = await caller.call('CreateSalesReturn', { id: fulfilmentId }, body, { signal: deadline.signal, idempotencyKey: held.key() });
      } catch {
        return { kind: 'unreachable' };
      }
      switch (r.kind) {
        case 'ok':
          if (!isRecordedReturn(r.body)) return { kind: 'server-error' };
          held.consumed();
          return { kind: 'recorded', id: r.body.id, number: r.body.sales_return_number };
        case 'refused': {
          if (r.problem === 'idempotency-key-conflict') {
            held.consumed();
            if (!rereadReturns) return { kind: 'earlier-recorded', newest: null };
            const page = await loadShipmentReturns(readOf(caller), fulfilmentId, { q: '', cursor: null }, deadline.signal).catch(() => ({ kind: 'server-error' as const }));
            const first = page.kind === 'ok' ? page.items[0] : undefined;
            return { kind: 'earlier-recorded', newest: first === undefined ? null : { id: first.id, number: first.number } };
          }
          if (r.violations !== undefined && r.violations.length > 0) {
            const location: string[] = [];
            const quantity: string[] = [];
            const quantityFits: string[] = [];
            let unknownLine = false;
            let noLines = false;
            let reason = false;
            for (const v of r.violations) {
              const m = RETURN_ROW_POINTER.exec(v.pointer);
              if (m !== null && m[2] === 'storage_location_id' && (v.code.startsWith('storage_location.') || v.code === 'unknown_reference')) location.push(m[1]!);
              else if (m !== null && m[2] === 'quantity' && v.code === 'not_a_positive_decimal') quantity.push(m[1]!);
              else if (m !== null && m[2] === 'quantity' && v.code === SALES_RETURN_REFUSAL.returnedQuantityFits) quantityFits.push(m[1]!);
              else if (m !== null && m[2] === 'fulfilment_line_id' && v.code === 'unknown_reference') unknownLine = true;
              else if (v.pointer === '/lines' && v.code === 'at_least_one_line') noLines = true;
              else if (v.pointer === '/reason') reason = true;
            }
            if (location.length + quantity.length + quantityFits.length === 0 && !unknownLine && !noLines && !reason) return { kind: 'refused' };
            return { kind: 'lines-refused', location, quantity, quantityFits, unknownLine, noLines, reason };
          }
          if (r.rule === SALES_RETURN_REFUSAL.quantityWithinShipped) return { kind: 'quantity-over' };
          if (r.rule === SALES_RETURN_REFUSAL.recordedInErrorInvoiced) return { kind: 'in-error-invoiced' };
          if (r.rule === SALES_RETURN_REFUSAL.errorReturnsToOrigin) return { kind: 'error-returns-to-origin' };
          if (RETURN_SERVED_RULES.includes(r.rule) && r.message !== '') return { kind: 'served', message: r.message };
          return { kind: 'refused' };
        }
        case 'forbidden':
        case 'not-found':
        case 'session-ended':
        case 'unreachable':
        case 'server-error':
          return { kind: r.kind };
        default:
          return { kind: 'server-error' };
      }
    } finally {
      deadline.cancel();
    }
  };
}


// ---- Credit family F-3d: Issue credit note on the return page (f3-fe-lead-design.md R-6 as amended by FP-2, FP-5, FP-12;
// b4-architecture.md Revision 17 R17-4, R17-5, R17-6; UX key 100 with R1-1, RF-3) ----

/** The rules that, for a body built from served remainders, mean the return or its invoice changed since the read (R-29). */
const CREDIT_CHANGED_RULES: readonly string[] = [CREDIT_NOTE_ISSUE_REFUSAL.notVoid, CREDIT_NOTE_ISSUE_REFUSAL.againstThisInvoice, CREDIT_NOTE_ISSUE_REFUSAL.withinReturned, CREDIT_NOTE_ISSUE_REFUSAL.withinBilled, CREDIT_NOTE_ISSUE_REFUSAL.lineIsCreditable, CREDIT_NOTE_ISSUE_REFUSAL.amountIsPositive];
/** The 422 codes the screen cannot cause from served data (it sends only this return's lines and non-zero remainders). */
const CREDIT_CHANGED_CODES: readonly string[] = ['unknown_reference', 'not_on_the_return', 'not_a_positive_decimal'];

const isIssuedNote = (body: unknown): body is { id: string; credit_note_number: string } =>
  !!body &&
  typeof body === 'object' &&
  typeof (body as { id?: unknown }).id === 'string' &&
  isRecordId((body as { id: string }).id) &&
  typeof (body as { credit_note_number?: unknown }).credit_note_number === 'string' &&
  (body as { credit_note_number: string }).credit_note_number !== '';

/**
 * Issue credit note (Credit family F-3d). `IssueCreditNote` to `/invoices/{invoiceId}/credit-notes` (the page passes
 * `credit_target.id`, never the stamp) under ONE held Idempotency-Key per return page (R17-5, the GR-2 H-1 rule): taken before
 * the send, consumed only by a well-formed 201 or a 409 `idempotency-key-conflict`, kept otherwise. The server replays a
 * same-key, same-body retry, so a press after a lost answer can never issue twice. One deadline (`creditNoteIssue`) covers the
 * request and its one re-read.
 *
 * - **201:** well-formed only when `id` is a record id and `credit_note_number` non-empty; cut to `{kind: 'issued', id,
 *   creditNoteNumber}` here, so the total, currency and lines never reach the return page (R17-4). Anything else is a lost
 *   answer (`server-error`), the key kept.
 * - **409 by rule:** `invoice.is_not_paid` → `paid`; the R-29 rules → `changed`; step 8c → `decision-owed`; the numbering
 *   refusals and contention pass their served sentence; anything else `refused`. **422:** the codes the screen cannot cause →
 *   `changed`; anything else `refused`.
 * - **Lost answer and the conflict:** this return's first page of credit notes is re-read through `loadReturnCreditNotes`
 *   (rows cut to `{id, number, reason, issuedAt}`), only when `rereadNotes` (the page may list credit notes).
 */
export function creditNoteIssue(caller: ApiCaller, salesReturnId: string, rereadNotes: boolean, newKey: () => string = () => crypto.randomUUID()): CreditNoteIssueAction {
  const held = heldKey(newKey);
  return async (invoiceId: string, body: IssueCreditNoteInput): Promise<CreditNoteIssueResult> => {
    const deadline = startDeadline(ACTION_DEADLINES_MS.creditNoteIssue);
    const reread = async (): Promise<ReturnCreditNotesLoad | null> =>
      rereadNotes ? loadReturnCreditNotes(readOf(caller), salesReturnId, { q: '', cursor: null }, deadline.signal).catch((): ReturnCreditNotesLoad => ({ kind: 'server-error' })) : null;
    try {
      let r;
      try {
        r = await caller.call('IssueCreditNote', { id: invoiceId }, body, { signal: deadline.signal, idempotencyKey: held.key() });
      } catch {
        return { kind: 'unreachable', notes: await reread() };
      }
      switch (r.kind) {
        case 'ok':
          if (!isIssuedNote(r.body)) return { kind: 'server-error', notes: await reread() };
          held.consumed();
          return { kind: 'issued', id: r.body.id, creditNoteNumber: r.body.credit_note_number };
        case 'refused':
          if (r.problem === 'idempotency-key-conflict') {
            held.consumed();
            return { kind: 'earlier-issued', notes: await reread() };
          }
          if (r.violations !== undefined && r.violations.length > 0) return r.violations.some((v) => CREDIT_CHANGED_CODES.includes(v.code)) ? { kind: 'changed' } : { kind: 'refused' };
          if (r.rule === CREDIT_NOTE_ISSUE_REFUSAL.notPaid) return { kind: 'paid' };
          if (CREDIT_CHANGED_RULES.includes(r.rule)) return { kind: 'changed' };
          if (r.rule === CREDIT_NOTE_ISSUE_REFUSAL.decisionOwed) return { kind: 'decision-owed' };
          if (r.rule === CREDIT_NOTE_ISSUE_REFUSAL.numbersExhausted) return r.message !== '' ? { kind: 'served', message: r.message, final: true } : { kind: 'refused' };
          if (r.rule === CREDIT_NOTE_ISSUE_REFUSAL.numberRace || r.rule === PLATFORM_REFUSAL.contention) return r.message !== '' ? { kind: 'served', message: r.message, final: false } : { kind: 'refused' };
          return { kind: 'refused' };
        case 'unreachable':
        case 'server-error':
          return { kind: r.kind, notes: await reread() };
        case 'forbidden':
        case 'not-found':
        case 'session-ended':
          return { kind: r.kind };
        default:
          return { kind: 'server-error', notes: await reread() };
      }
    } finally {
      deadline.cancel();
    }
  };
}

// ---- Decide and Undo on the return page ----

/** What each refusal rule of a decision means to the return page. */
const DECISION_RULES: Readonly<Record<string, Exclude<AdjustmentDecisionResult['kind'], 'recorded' | 'served'>>> = {
  [ADJUSTMENT_DECISION_REFUSAL.withinReturned]: 'over',
  [ADJUSTMENT_DECISION_REFUSAL.withinAdjusted]: 'over',
  [ADJUSTMENT_DECISION_REFUSAL.distinctNeedsTheOwner]: 'distinct-owner',
  [ADJUSTMENT_DECISION_REFUSAL.distinctIsImpossible]: 'distinct-impossible',
  [ADJUSTMENT_DECISION_REFUSAL.alreadyDecided]: 'already-decided',
  [ADJUSTMENT_DECISION_REFUSAL.nothingToDecide]: 'nothing-to-decide',
  [ADJUSTMENT_DECISION_REFUSAL.againstThisInvoice]: 'not-credited',
  [ADJUSTMENT_DECISION_REFUSAL.invoiceVoided]: 'voided',
  [ADJUSTMENT_DECISION_REFUSAL.reversalNeedsTheOwner]: 'undo-owner',
  [ADJUSTMENT_DECISION_REFUSAL.alreadyReversed]: 'already-undone',
  // The page never offers to undo an undoing, so this means the return changed.
  [ADJUSTMENT_DECISION_REFUSAL.reversesADecision]: 'changed',
  [ADJUSTMENT_DECISION_REFUSAL.unmasksACreditedReturn]: 'credited-since',
};

/**
 * Records or undoes a decision on a return line, under one held Idempotency-Key per action made: the page makes one for each
 * dialog. The key is taken before the send, and used up only by a well-formed 200 or a 409 `idempotency-key-conflict`. The
 * server replays a same-key, same-body press, so pressing again after a lost answer can't record twice. A 200 that isn't this
 * return is a lost answer. The page does the reading again.
 */
export function adjustmentDecisionSend(caller: ApiCaller, salesReturnId: string, newKey: () => string = () => crypto.randomUUID()): AdjustmentDecisionAction {
  const held = heldKey(newKey);
  return async (body: CreateAdjustmentDecisionInput): Promise<AdjustmentDecisionResult> => {
    const deadline = startDeadline(ACTION_DEADLINES_MS.adjustmentDecision);
    try {
      let r;
      try {
        r = await caller.call('CreateAdjustmentDecision', { id: salesReturnId }, body, { signal: deadline.signal, idempotencyKey: held.key() });
      } catch {
        return { kind: 'unreachable' };
      }
      switch (r.kind) {
        case 'ok':
          if (!isSalesReturn(r.body) || r.body.id !== salesReturnId) return { kind: 'server-error' };
          held.consumed();
          return { kind: 'recorded', salesReturn: r.body };
        case 'refused':
          if (r.problem === 'idempotency-key-conflict') {
            held.consumed();
            return { kind: 'earlier-recorded' };
          }
          if (r.violations !== undefined && r.violations.length > 0) return { kind: r.violations.every((v) => v.pointer === '/quantity') ? 'quantity' : 'changed' };
          if (r.rule === PLATFORM_REFUSAL.contention) return r.message !== '' ? { kind: 'served', message: r.message } : { kind: 'refused' };
          return { kind: DECISION_RULES[r.rule] ?? 'refused' };
        case 'not-found':
          return { kind: 'changed' };
        case 'forbidden':
        case 'session-ended':
        case 'unreachable':
        case 'server-error':
          return { kind: r.kind };
        default:
          return { kind: 'server-error' };
      }
    } finally {
      deadline.cancel();
    }
  };
}

// ---- Credit without a return ----

/** What each refusal rule of a credit without a return means to its page. */
const ADJUSTMENT_CREDIT_RULES: Readonly<Record<string, Exclude<AdjustmentCreditResult['kind'], 'issued' | 'served' | 'quantity'>>> = {
  [ADJUSTMENT_CREDIT_REFUSAL.notPaid]: 'paid',
  [ADJUSTMENT_CREDIT_REFUSAL.notVoid]: 'voided',
  [ADJUSTMENT_CREDIT_REFUSAL.notPaymentReversed]: 'payment-reversed',
  [ADJUSTMENT_CREDIT_REFUSAL.withinBilled]: 'over-billed',
  [ADJUSTMENT_CREDIT_REFUSAL.lineIsCreditable]: 'free-line',
  [ADJUSTMENT_CREDIT_REFUSAL.amountIsPositive]: 'no-amount',
  [ADJUSTMENT_CREDIT_REFUSAL.withinPendingReturns]: 'pending',
  [ADJUSTMENT_CREDIT_REFUSAL.noPendingReturn]: 'not-ticked',
  // The page offers no box for such a return, so this means that something changed.
  [ADJUSTMENT_CREDIT_REFUSAL.errorReturnTicked]: 'changed',
  [ADJUSTMENT_CREDIT_REFUSAL.distinctNeedsTheOwner]: 'distinct-owner',
};
/** The refusals whose served sentence is shown. */
const ADJUSTMENT_CREDIT_SERVED: readonly string[] = [ADJUSTMENT_CREDIT_REFUSAL.numbersExhausted, ADJUSTMENT_CREDIT_REFUSAL.numberRace, PLATFORM_REFUSAL.contention];
/** A 422 pointer naming a sent line's quantity. */
const CREDIT_QUANTITY_POINTER = /^\/lines\/(\d+)\/quantity$/;
/** A 422 pointer naming an id the page took from served data: a shipped line, or a ticked return. */
const CREDIT_ID_POINTER = /^\/(?:lines\/\d+\/fulfilment_line_id|acknowledged_return_ids(?:\/\d+)?)$/;
/** The code of an id that the server looked up and didn't find. Every other 422 is about the body's shape. */
const CREDIT_ID_NOT_FOUND = 'unknown_reference';

/**
 * Credits an invoice without a return, under one held Idempotency-Key per page. The key is taken before the send, and used up only by a
 * well-formed 201 or a 409 `idempotency-key-conflict`. The server replays a same-key, same-body press, so pressing again after a lost
 * answer can't credit twice. It looks for that key's credit note after it has checked the body's shape and before its rules, so a refusal
 * by one of its rules, or an id it couldn't find, is marked `earlierNotIssued`. Nothing else is: contention can come before that look, and
 * the number race, a missing invoice and an unknown rule are left unmarked. The 201 is cut to the note's id and number. The page does every
 * reading, before the press and after it.
 */
export function adjustmentCreditIssue(caller: ApiCaller, invoiceId: string, newKey: () => string = () => crypto.randomUUID()): AdjustmentCreditAction {
  const held = heldKey(newKey);
  return async (body: IssueAdjustmentCreditNoteInput): Promise<AdjustmentCreditResult> => {
    const deadline = startDeadline(ACTION_DEADLINES_MS.adjustmentCredit);
    try {
      let r;
      try {
        r = await caller.call('IssueAdjustmentCreditNote', { id: invoiceId }, body, { signal: deadline.signal, idempotencyKey: held.key() });
      } catch {
        return { kind: 'unreachable' };
      }
      switch (r.kind) {
        case 'ok':
          if (!isIssuedNote(r.body)) return { kind: 'server-error' };
          held.consumed();
          return { kind: 'issued', id: r.body.id, creditNoteNumber: r.body.credit_note_number };
        case 'refused': {
          if (r.problem === 'idempotency-key-conflict') {
            held.consumed();
            return { kind: 'earlier-issued' };
          }
          if (r.violations !== undefined && r.violations.length > 0) {
            if (r.violations.some((v) => CREDIT_ID_POINTER.test(v.pointer)))
              return r.violations.every((v) => v.code === CREDIT_ID_NOT_FOUND) ? { kind: 'changed', earlierNotIssued: true } : { kind: 'changed' };
            const sentIndexes = r.violations.flatMap((v) => {
              const m = CREDIT_QUANTITY_POINTER.exec(v.pointer);
              return m === null ? [] : [m[1]!];
            });
            return sentIndexes.length > 0 ? { kind: 'quantity', sentIndexes } : { kind: 'refused' };
          }
          if (ADJUSTMENT_CREDIT_SERVED.includes(r.rule)) {
            const said: AdjustmentCreditResult = r.message !== '' ? { kind: 'served', message: r.message } : { kind: 'refused' };
            return r.rule === ADJUSTMENT_CREDIT_REFUSAL.numbersExhausted ? { ...said, earlierNotIssued: true } : said;
          }
          const kind = ADJUSTMENT_CREDIT_RULES[r.rule];
          return kind === undefined ? { kind: 'refused' } : { kind, earlierNotIssued: true };
        }
        case 'not-found':
          return { kind: 'changed' };
        case 'forbidden':
        case 'session-ended':
        case 'unreachable':
        case 'server-error':
          return { kind: r.kind };
        default:
          return { kind: 'server-error' };
      }
    } finally {
      deadline.cancel();
    }
  };
}
