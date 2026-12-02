import { PLATFORM_REFUSAL } from '../api/problems';
import { FULFILMENT_REFUSAL, SALES_ORDER_CREATE_REFUSAL, type CreateFulfilmentInput, type CreateSalesOrderInput } from '../api/sales';
import type { ApiCaller } from '../bff/apiCall';
import { ACTION_DEADLINES_MS, startDeadline } from '../bff/deadline';
import { heldKey } from '../bff/heldKey';
import { readOf } from '../bff/reads';
import { loadPickList } from './load';
import { NEW_ORDER_FIELDS, type FulfilAction, type FulfilResult, type NewOrderField, type NewSalesOrderAction, type NewSalesOrderResult, type PickListReread } from './results';

// Sales S-1b: Ship from the pick list (b4-architecture.md Revision 14 R14-6; s1b-ux-copy.md Revision 1 — FINAL §R1-3,
// §R1-6; s1b-sec.md F-1, F-3, F-4). `CreateFulfilment` under ONE held Idempotency-Key per page (R10-7, the GR-2 H-1 rule:
// taken before the send, consumed only after a 201 whose body carries a `fulfilment_number`, or after a 409
// `idempotency-key-conflict`; everything else keeps it, so a retry from the page replays, conflicts or runs once). Every
// re-read is `GetPickList` through `loadPickList` over the browser transport the page passes in (`readOf(caller)`, the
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
