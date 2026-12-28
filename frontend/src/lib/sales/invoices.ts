import type { Invoice, InvoiceLine, IssueAdjustmentCreditNoteInput, SalesActorReference } from '../api/sales';
import { pageQuery, type PageRequest, type Read, type ReadFailure } from '../bff/reads';
import type { CustomerFilter } from './orders';

// Invoices F-2a (f2-fe-lead-design.md D-3, D-4, D-5, D-13; §5.1): the invoices register's and the invoice page's gate sets,
// reads and the one status decision, pure, over the transport they are given (b4-architecture.md Revision 14 R14-1:
// lib/sales imports nothing under lib/bff/server). Money-free (R16-3): amounts pass through as served strings and are
// rendered only by the invoice pages; this file never reaches the money helper. Nothing is computed from an amount: two are read as
// text, for a zero test (`isZeroAmount`) and to see whether the credited total moved (`creditMoved`).

/** The register's gate (`invoice.view`), checked in its page file before any read; the nav item's operation already. */
export const INVOICES_LIST_GATE = 'ListInvoices';

/**
 * The invoice page's gate set (D-4), checked in this order before `isRecordId` and before any read: the invoice read, then its
 * lines read (both `invoice.view`; listing both lets ST-4b name the right operation if a composed role ever splits them).
 * `GetItem` is NOT in it (D-5): a viewer without it still opens the page, and sees the item as text. Every link to an invoice page
 * is computed on the server as `INVOICE_GATES.every(viewerMay)`.
 */
export const INVOICE_GATES = ['GetInvoice', 'ListInvoiceLines'] as const;

/** The register's segments (R10-1), in the served `ListInvoices` `status` enum's order (test 4); the first is the default. */
export const INVOICE_SEGMENTS = ['unpaid', 'paid', 'credited', 'void'] as const;
export type InvoiceSegment = (typeof INVOICE_SEGMENTS)[number];
export const isInvoiceSegment = (s: unknown): s is InvoiceSegment => typeof s === 'string' && (INVOICE_SEGMENTS as readonly string[]).includes(s);

/** The segment the register's address names (`?status=`), or the default; an unknown value is never sent. */
export function addressedInvoiceSegment(query: Readonly<Record<string, string | string[] | undefined>>): InvoiceSegment {
  return isInvoiceSegment(query.status) ? query.status : INVOICE_SEGMENTS[0];
}

/** What an invoice's status label says (D-13), keyed for UX's `INVOICE_STATUS`. */
export type InvoiceStatusKey = 'unpaid' | 'overdue' | 'paid' | 'void' | 'credited' | 'unknown';

/**
 * D-13: one status per invoice, from served fields only. Credited in full on an unpaid or overdue invoice says so; otherwise
 * the served status; any other served string is `unknown`, which renders as served (fail visible, never a guess).
 */
export function invoiceStatusKey(invoice: { status: string; credited_in_full: boolean }): InvoiceStatusKey {
  const open = invoice.status === 'issued' || invoice.status === 'overdue';
  if (open && invoice.credited_in_full) return 'credited';
  if (invoice.status === 'issued') return 'unpaid';
  if (invoice.status === 'overdue' || invoice.status === 'paid' || invoice.status === 'void') return invoice.status;
  return 'unknown';
}

/**
 * FA-3: *Amount due* shows only when the derived status is `unpaid` or `overdue` (served `issued`/`overdue` and not credited
 * in full). A condition, never arithmetic: a void, paid or credited-in-full invoice shows none, whatever `amount_due` says.
 */
export const showsAmountDue = (invoice: { status: string; credited_in_full: boolean }): boolean => {
  const key = invoiceStatusKey(invoice);
  return key === 'unpaid' || key === 'overdue';
};

/** A served decimal that is zero (`0`, `0.0000`): the credited amount's zero test. A string test only. */
export const isZeroAmount = (served: string): boolean => /^-?0+(\.0+)?$/.test(served.trim());

/**
 * FE-R32: whether a credit was issued between two readings of one invoice, from its `amount_credited` in each. The served strings
 * are compared, never subtracted: every reading serves them at the same scale, and a credit is never worth nothing. Never used on
 * `amount_due`, which is served as zero once the invoice is paid.
 */
export const creditMoved = (shown: string, now: string): boolean => shown !== now;

const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object';
const isCursor = (x: unknown): x is string | null => x === null || typeof x === 'string';
const isActor = (x: unknown): x is SalesActorReference => isObject(x) && typeof x.id === 'string' && typeof x.display_name === 'string';
const isItemRef = (x: unknown): boolean => isObject(x) && typeof x.id === 'string' && typeof x.sku === 'string' && typeof x.name === 'string';

/** The served invoice, every member the pages read checked (amounts as strings, QR-1's money twin). `version` and `payment_ever_reversed` are not: an older API serves neither. */
export const isInvoice = (x: unknown): x is Invoice =>
  isObject(x) &&
  typeof x.id === 'string' &&
  typeof x.invoice_number === 'string' &&
  typeof x.status === 'string' &&
  typeof x.total_amount === 'string' &&
  typeof x.currency_code === 'string' &&
  typeof x.issued_at === 'string' &&
  typeof x.due_at === 'string' &&
  (x.paid_at === null || typeof x.paid_at === 'string') &&
  (x.paid_by === null || isActor(x.paid_by)) &&
  isObject(x.fulfilment) &&
  typeof x.fulfilment.id === 'string' &&
  typeof x.fulfilment.fulfilment_number === 'string' &&
  isObject(x.customer) &&
  typeof x.customer.id === 'string' &&
  typeof x.customer.code === 'string' &&
  typeof x.customer.name === 'string' &&
  typeof x.amount_credited === 'string' &&
  typeof x.amount_due === 'string' &&
  typeof x.credited_in_full === 'boolean';

const isInvoiceLine = (x: unknown): x is InvoiceLine =>
  isObject(x) &&
  typeof x.id === 'string' &&
  isObject(x.fulfilment_line) &&
  typeof x.fulfilment_line.id === 'string' &&
  isObject(x.fulfilment_line.sales_order_line) &&
  typeof x.fulfilment_line.sales_order_line.id === 'string' &&
  typeof x.fulfilment_line.sales_order_line.line_number === 'number' &&
  Number.isInteger(x.fulfilment_line.sales_order_line.line_number) &&
  isItemRef(x.fulfilment_line.inventory_item) &&
  typeof x.fulfilment_line.quantity === 'string' &&
  isItemRef(x.inventory_item) &&
  typeof x.quantity_billed === 'string' &&
  typeof x.unit_price === 'string' &&
  typeof x.amount_billed === 'string' &&
  typeof x.quantity_credited === 'string' &&
  typeof x.amount_credited === 'string' &&
  typeof x.unit_of_measure_code === 'string';

/** One page of invoices, structurally a `PagedLoad<Invoice>` (lib imports nothing from app). */
export type InvoicesLoad =
  | { readonly kind: 'ok'; readonly items: Invoice[]; readonly nextCursor: string | null; readonly previousCursor: string | null; readonly tenantHasRows: boolean }
  | { readonly kind: ReadFailure };
export type InvoiceLoad = { readonly kind: 'ok'; readonly invoice: Invoice } | { readonly kind: ReadFailure };

/** What `ListInvoices` sends: the one place its query is built, for a page of rows and for the view's file (csv-export-design.md §3). */
export const invoicesQuery = (page: PageRequest, segment: InvoiceSegment, fixed?: CustomerFilter) => pageQuery(false, page, segment, fixed);

/**
 * `ListInvoices`: one page of one segment for a search and a cursor, its query built only by `pageQuery(false, page, segment)`
 * (an invoice has no Archived view, R10-3). `status` is always sent; never `sort` (the server's order per segment, named by
 * the caption: Unpaid earliest due first, the others lowest invoice number first), never `limit`, at most one cursor, `q`
 * only when not empty. `fixed` is the one customer a filtered register is for; the server then sorts by issue date.
 */
export async function loadInvoices(read: Read, page: PageRequest, signal: AbortSignal | undefined, segment: InvoiceSegment, fixed?: CustomerFilter): Promise<InvoicesLoad> {
  const a = await read('ListInvoices', { query: invoicesQuery(page, segment, fixed), signal });
  if (a.kind !== 'ok') return a;
  const body = a.body as { items?: unknown; next_cursor?: unknown; previous_cursor?: unknown; tenant_has_rows?: unknown } | null;
  const items = body?.items;
  if (!Array.isArray(items) || !items.every(isInvoice) || !isCursor(body?.next_cursor) || !isCursor(body?.previous_cursor) || typeof body?.tenant_has_rows !== 'boolean') {
    return { kind: 'server-error' };
  }
  return { kind: 'ok', items, nextCursor: body.next_cursor, previousCursor: body.previous_cursor, tenantHasRows: body.tenant_has_rows };
}

/** `GetInvoice`: the invoice page's one document read. */
export async function loadInvoice(read: Read, id: string, signal?: AbortSignal): Promise<InvoiceLoad> {
  const a = await read('GetInvoice', { params: { id }, signal });
  if (a.kind !== 'ok') return a;
  return isInvoice(a.body) ? { kind: 'ok', invoice: a.body } : { kind: 'server-error' };
}

export type InvoiceLinesLoad = { readonly kind: 'ok'; readonly lines: InvoiceLine[] } | { readonly kind: ReadFailure };

/** `ListInvoiceLines`: every line of one invoice. Bounded: a non-null cursor is a server error, never a second page. */
export async function loadInvoiceLines(read: Read, invoiceId: string, signal?: AbortSignal): Promise<InvoiceLinesLoad> {
  const a = await read('ListInvoiceLines', { params: { id: invoiceId }, signal });
  if (a.kind !== 'ok') return a;
  const body = a.body as { items?: unknown; next_cursor?: unknown; previous_cursor?: unknown } | null;
  const items = body?.items;
  const bounded = (c: unknown) => c === undefined || c === null;
  if (!Array.isArray(items) || !items.every(isInvoiceLine) || !bounded(body?.next_cursor) || !bounded(body?.previous_cursor)) return { kind: 'server-error' };
  return { kind: 'ok', lines: items };
}

// ---- Invoices F-2b: the shipment page's Invoices section and Issue invoice (f2-fe-lead-design.md D-6, D-7 as revised in
// Revision 1 R-3 and the final-pass amendment FA-1; b4-architecture.md Revision 16 R16-4). Money-free, like the rest of this
// file: a row that crosses to the shipment page carries an invoice's number, status and issue date, never an amount (R15-3).

/**
 * An invoice that is not void: the served index's own predicate (`invoice_tenant_fulfilment_not_void … WHERE status <>
 * 'void'`), so a shipment has at most one. Used ONLY to choose the section's information sentence (`liveOne` / `allVoid`)
 * and to name the invoice a re-read found; never to enable, disable or hide Issue invoice (Revision 1 H-1, ST-4f: the
 * list is served to list, not for that verdict).
 */
export const isLiveInvoice = (status: string): boolean => status !== 'void';

/** A row of the shipment page's Invoices section as it crosses to the client: number, status and issue date. No amount. */
export type ShipmentInvoiceRow = {
  readonly id: string;
  readonly invoice_number: string;
  readonly status: string;
  readonly credited_in_full: boolean;
  readonly issued_at: string;
};
export type ShipmentInvoicesLoad =
  | { readonly kind: 'ok'; readonly items: ShipmentInvoiceRow[]; readonly nextCursor: string | null; readonly previousCursor: string | null; readonly tenantHasRows: boolean }
  | { readonly kind: ReadFailure };

/** The section's row: the served invoice cut to what the section shows (R16-4). Nothing else crosses. */
export const toShipmentInvoiceRow = (i: Invoice): ShipmentInvoiceRow => ({ id: i.id, invoice_number: i.invoice_number, status: i.status, credited_in_full: i.credited_in_full, issued_at: i.issued_at });

/**
 * `ListInvoices?fulfilment_id=`: one page of one shipment's invoices (D-7), its query built only by `pageQuery(false, page,
 * undefined, fixed)` with the shipment as the one fixed filter (R10-4): no `status` (void ones are listed too), never `sort`
 * (the server's only order for this filter: newest first), never `limit`, at most one cursor, no search. Every row is cut
 * to a `ShipmentInvoiceRow` here, before anything reaches a shipment surface.
 */
export async function loadShipmentInvoices(read: Read, fulfilmentId: string, page: PageRequest, signal?: AbortSignal): Promise<ShipmentInvoicesLoad> {
  const a = await read('ListInvoices', { query: pageQuery(false, page, undefined, { name: 'fulfilment_id', value: fulfilmentId }), signal });
  if (a.kind !== 'ok') return a;
  const body = a.body as { items?: unknown; next_cursor?: unknown; previous_cursor?: unknown; tenant_has_rows?: unknown } | null;
  const items = body?.items;
  if (!Array.isArray(items) || !items.every(isInvoice) || !isCursor(body?.next_cursor) || !isCursor(body?.previous_cursor) || typeof body?.tenant_has_rows !== 'boolean') {
    return { kind: 'server-error' };
  }
  return { kind: 'ok', items: items.map(toShipmentInvoiceRow), nextCursor: body.next_cursor, previousCursor: body.previous_cursor, tenantHasRows: body.tenant_has_rows };
}

/** The live invoice a first page lists (newest first, so a live one is first), by id and number; null when none is live. */
export function liveInvoiceOf(load: ShipmentInvoicesLoad | null): { readonly id: string; readonly invoiceNumber: string } | null {
  if (load === null || load.kind !== 'ok') return null;
  const live = load.items.find((i) => isLiveInvoice(i.status));
  return live === undefined ? null : { id: live.id, invoiceNumber: live.invoice_number };
}

/**
 * What the Issue invoice action answers (D-6 as replaced by R-3 and FA-1). `issued` carries exactly `kind`, `id` and
 * `invoiceNumber` (R16-4, key-pinned by test 31b): the 201's total, customer and dates never leave `wired.ts`. `reread` is
 * the shipment's first page of invoices read after the answer — only after an already-invoiced refusal or a lost answer,
 * and only when the page asked for it (a viewer who may list them and open them; FA-1 (b)) — else null.
 */
export type InvoiceIssueResult =
  | { readonly kind: 'issued'; readonly id: string; readonly invoiceNumber: string }
  | { readonly kind: 'already-invoiced'; readonly reread: ShipmentInvoicesLoad | null }
  | { readonly kind: 'terms-unusable' | 'nothing-to-bill' | 'negative-total' | 'total-too-large' }
  | { readonly kind: 'served'; readonly message: string; readonly final: boolean }
  | { readonly kind: 'refused' }
  | { readonly kind: 'unreachable' | 'server-error'; readonly reread: ShipmentInvoicesLoad | null }
  | { readonly kind: 'forbidden' }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'session-ended' };
/** The Issue invoice action: one per shipment page instance (created in a `useState` initializer, the Ship factory shape). */
export type InvoiceIssueAction = () => Promise<InvoiceIssueResult>;

/**
 * What the Issue invoice dialog is told by the page (the page decides from the action's result and its `issueInterrupted`
 * flag; the dialog branches on `kind` only, never on a code). `done`: the dialog closes and the page says what happened
 * (issued, or issued meanwhile). `refused`: under NOT_ISSUED, the page's sentence, with the invoice number linked when
 * `link` is given (an already-invoiced refusal read by an INVOICE_GATES holder); `final` removes Issue invoice and leaves
 * Close. `lost`: under COULD_NOT_REACH / WENT_WRONG, `notIssued` or `unknown`; Issue invoice stays.
 */
export type IssueInvoiceDialogResult =
  | { readonly kind: 'done' }
  | { readonly kind: 'refused'; readonly message: string; readonly final: boolean; readonly link?: { readonly text: string; readonly href: string } }
  | { readonly kind: 'forbidden' }
  | { readonly kind: 'lost'; readonly cause: 'unreachable' | 'server-error'; readonly message: string }
  | { readonly kind: 'session-ended' };

// ---- Invoices F-2c: Record payment and Reverse payment on the invoice page (f2-fe-lead-design.md D-8 as replaced by
// Revision 1 R-3, D-11, D-12, R-5, FA-2; b4-architecture.md Revision 16 R16-5). Neither this file nor the page reads the viewer's id:
// who recorded a payment is the server's to compare (the recorder rule answers after the click, ST-4f).

/**
 * Record payment is offered (D-8): served status `issued` or `overdue` and not credited in full — exactly the derived Not
 * due yet / Overdue. A condition on served fields, never arithmetic. A partly credited invoice is offered (the server
 * decides), a credited-in-full one is not.
 */
export const offersRecordPayment = (invoice: { status: string; credited_in_full: boolean }): boolean => showsAmountDue(invoice);

/** Reverse payment is offered (D-8): served status `paid`, for every holder (the recorder rule is the server's). */
export const offersReversePayment = (invoice: { status: string }): boolean => invoice.status === 'paid';

/**
 * Credit family F-3e (f3-fe-lead-design.md §4.14 D-14 as replaced by Revision 1 R-10; test 45): the Record payment dialog reads
 * the shipment's creditable returns only for a viewer passing `viewerMay('PayInvoice')` AND `viewerMay('ListSalesReturns')`
 * (both computed on the server), and only on a pay source status (served `issued` or `overdue`). Anyone else gets F-2c's
 * dialog exactly: no read, and the server's refusal after the click.
 */
export const readsPayPastReturns = (invoice: { status: string }, canPay: boolean, canListReturns: boolean): boolean =>
  canPay && canListReturns && (invoice.status === 'issued' || invoice.status === 'overdue');

/**
 * BK-69: the version a payment or a reversal says was read, taken once when its window opens. `undefined` = send none: an API
 * that serves no version refuses the field.
 */
export const expectedInvoiceVersion = (invoice: Invoice): number | undefined => (typeof invoice.version === 'number' ? invoice.version : undefined);

const isUnpaid = (invoice: Invoice): boolean => invoice.status === 'issued' || invoice.status === 'overdue';
/**
 * FE-R46: two readings of one invoice, both unpaid, at different versions: a payment was recorded and reversed in between. Only a
 * payment, a reversal and a void move the version, and a void is final. If anything else comes to move it, this is wrong. It is
 * compared for equality only (the API's rule). False unless both readings carry one.
 */
export const paidAndReversedBetween = (before: Invoice, now: Invoice): boolean => {
  const was = expectedInvoiceVersion(before);
  const is = expectedInvoiceVersion(now);
  return isUnpaid(before) && isUnpaid(now) && was !== undefined && is !== undefined && was !== is;
};

/** FE-R46: the API says that a payment on this invoice was once reversed. False when it says nothing (an older API). */
export const hadReversedPayment = (invoice: Invoice): boolean => invoice.payment_ever_reversed === true;

/**
 * FE-R46: the payment that stands on the invoice was recorded by someone other than the signed-in person. Only for the words about a
 * payment press whose answer was lost: never to show, hide or refuse an action (R16-5 as amended). False when the viewer isn't known.
 */
export const paidBySomeoneElse = (invoice: Invoice, viewerId: string | undefined): boolean =>
  invoice.status === 'paid' && viewerId !== undefined && viewerId !== '' && invoice.paid_by !== null && invoice.paid_by.id !== viewerId;

/**
 * Changes whenever an event is added to an open invoice's History: a payment, a reversal, a void. A credit note and becoming overdue
 * add none. When the API serves no version, a payment recorded and reversed between two readings is missed.
 */
export const invoiceEventsKey = (invoice: Invoice): string => {
  const version = expectedInvoiceVersion(invoice);
  return version !== undefined ? `version ${version}` : `${isUnpaid(invoice) ? 'unpaid' : invoice.status} ${invoice.paid_at ?? ''}`;
};

/**
 * What Record payment and Reverse payment answer (D-8 as replaced by R-3). `done`: a 200 — the action has re-read
 * `GetInvoice` and committed it, or committed the 200 body and told the page its re-read failed. `status`: the status guard;
 * the action re-read and committed the reading, and `reading` is its served status (`null` when the re-read failed, so the
 * page says `changedSinceLoaded`, or `interrupted` after a lost answer). `amountCredited` (FE-R32) is the credited total that goes
 * with the payment: the 200's own, never the re-read's, which may include a credit issued after a later reversal; or, after the
 * status guard, the re-read's. Reverse payment fills it and its page ignores it. `rule`: one of the rules said in UX's words (the served text never leaves the action).
 * `reason-required`: a served 422 on `/reason` (Reverse only). `contention`: its served sentence. `changed-since-read`
 * (BK-69): the invoice isn't the version sent; its served sentence. It is an answer about this invoice, never `refused`.
 */
export type InvoiceTransitionResult =
  | { readonly kind: 'done'; readonly amountCredited: string }
  | { readonly kind: 'status'; readonly reading: string; readonly amountCredited: string }
  | { readonly kind: 'status'; readonly reading: null; readonly amountCredited: null }
  | { readonly kind: 'rule'; readonly rule: 'has-an-amount-due' | 'uncredited-return' | 'not-the-recorder' }
  | { readonly kind: 'reason-required' }
  | { readonly kind: 'contention'; readonly message: string }
  | { readonly kind: 'changed-since-read'; readonly message: string }
  // Credit family F-3e: `error_return_cannot_be_acknowledged` (a listed return records a shipment that did not happen), with
  // its served sentence, which the page shows only when it cannot name the one listed return recorded in error (key 103).
  | { readonly kind: 'error-return'; readonly message: string }
  // Credit family F-3e: a 422 on `/acknowledged_return_ids` after a ticked press (an id that is not a return of this shipment,
  // or not a uuid). The list the page read is wrong, so the page says it changed since loading (key 103 Revision 0's row).
  | { readonly kind: 'unknown-return' }
  | { readonly kind: 'refused' }
  | { readonly kind: 'forbidden' | 'not-found' | 'session-ended' | 'unreachable' | 'server-error' };

/** FE-R42: the `status` answer for a press that a reading already found done; `amountCredited` is that reading's. */
export const foundInStatus = (invoice: Invoice): InvoiceTransitionResult => ({ kind: 'status', reading: invoice.status, amountCredited: invoice.amount_credited });

/**
 * Record payment: the returns the payer ticked past, or null. Null sends `{}` (D-12, F-2c); a list sends exactly
 * `{acknowledged_return_ids: [...]}` (F-3e, D-14: every listed id, only once the required box is ticked).
 * `version` (`expectedInvoiceVersion`): `undefined` sends none.
 */
export type InvoicePayAction = (acknowledged: readonly string[] | null, version: number | undefined) => Promise<InvoiceTransitionResult>;
/** Reverse payment: the Reason box's text exactly as typed (the dialog refuses a blank one before calling). `version` as for a payment. */
export type InvoiceReverseAction = (reason: string, version: number | undefined) => Promise<InvoiceTransitionResult>;

/**
 * What a Record / Reverse payment dialog is told by the page (the page decides from the action's result and that
 * operation's own lost press; the dialog branches on `kind` only). `done`: close; the page focuses the h1 and speaks.
 * `refused`: under the dialog's refusal heading, the page's sentence; `final` removes the action and leaves Close.
 * `reason-required`: Reverse's field sentence under the Reason box. `lost`: under COULD_NOT_REACH / WENT_WRONG, the
 * `interrupted` sentence; the action stays. `forbidden` with `unknown` (FE-R42): an earlier press may have landed, so the
 * window says it can't tell. `another-payment` (Reverse only): nothing was reversed, the invoice carries another payment; final.
 * `changed-since-read` (BK-69): the served sentence, final; with `unknown` an earlier press may have landed, so the heading
 * doesn't say "Not …".
 */
export type InvoiceTransitionDialogResult =
  | { readonly kind: 'done' }
  // Credit family F-3e: `untick` clears the pay-past box (the list changed, or a listed return was refused; D-14, 49′).
  | { readonly kind: 'refused'; readonly message: string; readonly final: boolean; readonly untick?: boolean }
  | { readonly kind: 'reason-required' }
  | { readonly kind: 'another-payment'; readonly message: string }
  | { readonly kind: 'changed-since-read'; readonly message: string; readonly unknown: boolean }
  | { readonly kind: 'forbidden'; readonly unknown: boolean }
  | { readonly kind: 'lost'; readonly cause: 'unreachable' | 'server-error' }
  | { readonly kind: 'session-ended' };
// ---- Invoices F-2d: Void invoice on the invoice page (f2-fe-lead-design.md D-8 as replaced by Revision 1 R-3; R-5's Void
// row; FA-2 one flag per operation; b4-architecture.md Revision 16 R16-5). Money-free like the rest of this file: the action
// commits the served invoice through the page's callback, and nothing in this section reads an amount.

/**
 * Where Void invoice shows (D-8, UX R1-1's action table): served status `issued` or `overdue` and not credited in full. Two
 * served fields, no arithmetic and no copy of a server rule: a partly credited invoice still shows Void and is refused after
 * the click (`invoice.is_not_credited`), and a payment once reversed (B′) is refused after the click too (not served).
 * Permission is the page's (`canVoid`), never decided here. Exactly the derived Not due yet / Overdue, as Record payment.
 */
export const showsVoid = (invoice: { status: string; credited_in_full: boolean }): boolean => showsAmountDue(invoice);

/**
 * What the Void action answers (D-8). `voided`: a 200 (re-read and committed). After the status guard the cut re-reads,
 * commits and names what it read: `already-void`, `paid-meanwhile`, `source-status` (still unpaid or overdue), or
 * `changed-since-loaded` (it read something not named here), or `status-unread` (the re-read failed). By rule, never by text:
 * `credited` (V2-R-17), `payment-reversed` (B′), `reason-required` (a 422 at `/reason`), `contention` (its served sentence, the only one
 * passed on). Any other refusal says nothing of its own. 403, 404, 401 and a lost answer come back as answered, unread.
 */
type Kind<K extends string> = { readonly kind: K };
export type InvoiceVoidResult =
  | Kind<'voided'>
  | Kind<'already-void'>
  | Kind<'paid-meanwhile'>
  | Kind<'source-status'>
  | Kind<'changed-since-loaded'>
  | Kind<'status-unread'>
  | Kind<'credited'>
  | Kind<'payment-reversed'>
  | Kind<'reason-required'>
  | { readonly kind: 'contention'; readonly message: string }
  | Kind<'refused'>
  | Kind<'forbidden'>
  | Kind<'not-found'>
  | Kind<'session-ended'>
  | Kind<'unreachable'>
  | Kind<'server-error'>;
/** The Void action: the reason exactly as typed (never blank: the dialog refuses a blank one before any request). */
export type InvoiceVoidAction = (reason: string) => Promise<InvoiceVoidResult>;

/**
 * What the Void dialog is told by the page (the page decides from the action's result and its own lost press; the
 * dialog branches on `kind` only, never on a code). `voided`: close, the page focuses its h1 and speaks. `refused`: under
 * NOT_VOIDED, the page's sentence; `final` removes Void invoice and leaves Close. `reason-required`: the field's own error.
 */
export type VoidInvoiceDialogResult =
  | { readonly kind: 'voided' }
  | { readonly kind: 'refused'; readonly message: string; readonly final: boolean }
  | { readonly kind: 'reason-required' }
  | { readonly kind: 'forbidden'; readonly unknown: boolean }
  | { readonly kind: 'session-ended' }
  | { readonly kind: 'unreachable' }
  | { readonly kind: 'server-error' };

// ---- Credit without a return, on its own page under the invoice. Quantities are sent as typed and compared as served text; nothing
// is added up, and no amount is read here.

/** The credit page's gate set, in order: the write, then the two reads it can't do without. The invoice page's link needs the first. */
export const CREDIT_WITHOUT_RETURN_GATES = ['IssueAdjustmentCreditNote', 'GetInvoice', 'ListInvoiceLines'] as const;

/** The two reasons, in the order the page offers them. */
export const ADJUSTMENT_REASONS = ['short_shipped', 'damaged_goods_kept'] as const;
export type AdjustmentReason = (typeof ADJUSTMENT_REASONS)[number];

/**
 * The body: only the lines with a quantity typed, in the invoice's order, each naming its own shipped line, so two parts of one order line
 * stay two lines. `ticked` is left out when no return was confirmed.
 */
export function adjustmentCreditBody(reason: AdjustmentReason, lines: readonly InvoiceLine[], entries: ReadonlyMap<string, string>, ticked: readonly string[]): IssueAdjustmentCreditNoteInput {
  const sent = lines.flatMap((l) => {
    const quantity = (entries.get(l.id) ?? '').trim();
    return quantity === '' ? [] : [{ fulfilment_line_id: l.fulfilment_line.id, quantity }];
  });
  return ticked.length === 0 ? { reason, lines: sent } : { reason, lines: sent, acknowledged_return_ids: [...ticked] };
}

/** The lines whose order line was shipped in several parts, one per location: the only ones a location is needed to tell apart. */
export const linesInParts = (lines: readonly InvoiceLine[]): readonly InvoiceLine[] => {
  const orderLine = (l: InvoiceLine) => l.fulfilment_line.sales_order_line.id;
  return lines.filter((l) => lines.some((x) => x !== l && orderLine(x) === orderLine(l)));
};

/** Whether the invoice was credited between two readings of its lines: some line's served credited quantity is another text now. */
export const creditedBetween = (shown: readonly InvoiceLine[], now: readonly InvoiceLine[]): boolean =>
  shown.length !== now.length || now.some((l) => shown.find((s) => s.id === l.id)?.quantity_credited !== l.quantity_credited);

/**
 * What crediting without a return answers, chosen by rule or pointer, never by the served text. `issued` is the 201 cut to the note's id
 * and number. `earlier-issued`: an earlier press with this key was issued with another body. `quantity`: the sent lines whose quantity was
 * refused, as the text of their place in the request. `pending`: a waiting return needs the line's room. `not-ticked`: a waiting return
 * wasn't confirmed as different goods. `earlierNotIssued`: the server refused only after it had looked for a credit note under this key and
 * found none, so no earlier press with the key was issued.
 */
export type AdjustmentCreditResult = { readonly earlierNotIssued?: true } & (
  | { readonly kind: 'issued'; readonly id: string; readonly creditNoteNumber: string }
  | { readonly kind: 'served'; readonly message: string }
  | { readonly kind: 'quantity'; readonly sentIndexes: readonly string[] }
  | {
      readonly kind:
        | 'earlier-issued'
        | 'paid'
        | 'voided'
        | 'payment-reversed'
        | 'over-billed'
        | 'free-line'
        | 'no-amount'
        | 'pending'
        | 'not-ticked'
        | 'distinct-owner'
        | 'changed'
        | 'refused'
        | 'forbidden'
        | 'session-ended'
        | 'unreachable'
        | 'server-error';
    }
);

/** The action: one per page instance (the page creates it in a `useState` initializer), so one key is held until it is used up. */
export type AdjustmentCreditAction = (body: IssueAdjustmentCreditNoteInput) => Promise<AdjustmentCreditResult>;
