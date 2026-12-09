import type { Invoice, InvoiceLine, SalesActorReference } from '../api/sales';
import { pageQuery, type PageRequest, type Read, type ReadFailure } from '../bff/reads';
import { loadItemUnits, type ItemUnits } from './load';

// Invoices F-2a (f2-fe-lead-design.md D-3, D-4, D-5, D-13; §5.1): the invoices register's and the invoice page's gate sets,
// reads and the one status decision, pure, over the transport they are given (b4-architecture.md Revision 14 R14-1:
// lib/sales imports nothing under lib/bff/server). Money-free (R16-3): amounts pass through as served strings and are
// rendered only by the invoice pages; this file never reaches the money helper. Nothing is computed from an amount.

/** The register's gate (`invoice.view`), checked in its page file before any read; the nav item's operation already. */
export const INVOICES_LIST_GATE = 'ListInvoices';

/**
 * The invoice page's gate set (D-4), checked in this order before `isRecordId` and before any read: the invoice read, then its
 * lines read (both `invoice.view`; listing both lets ST-4b name the right operation if a composed role ever splits them).
 * `GetItem` is NOT in it (D-5): a viewer without it still opens the page, without quantities. Every link to an invoice page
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

const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object';
const isCursor = (x: unknown): x is string | null => x === null || typeof x === 'string';
const isActor = (x: unknown): x is SalesActorReference => isObject(x) && typeof x.id === 'string' && typeof x.display_name === 'string';
const isItemRef = (x: unknown): boolean => isObject(x) && typeof x.id === 'string' && typeof x.sku === 'string' && typeof x.name === 'string';

/** The served invoice, every member the pages read checked (amounts as strings, QR-1's money twin). */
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
  typeof x.amount_credited === 'string';

/** One page of invoices, structurally a `PagedLoad<Invoice>` (lib imports nothing from app). */
export type InvoicesLoad =
  | { readonly kind: 'ok'; readonly items: Invoice[]; readonly nextCursor: string | null; readonly previousCursor: string | null; readonly tenantHasRows: boolean }
  | { readonly kind: ReadFailure };
export type InvoiceLoad = { readonly kind: 'ok'; readonly invoice: Invoice } | { readonly kind: ReadFailure };

/**
 * `ListInvoices`: one page of one segment for a search and a cursor, its query built only by `pageQuery(false, page, segment)`
 * (an invoice has no Archived view, R10-3). `status` is always sent; never `sort` (the server's order per segment, named by
 * the caption: Unpaid earliest due first, the others lowest invoice number first), never `limit`, at most one cursor, `q`
 * only when not empty.
 */
export async function loadInvoices(read: Read, page: PageRequest, signal: AbortSignal | undefined, segment: InvoiceSegment): Promise<InvoicesLoad> {
  const a = await read('ListInvoices', { query: pageQuery(false, page, segment), signal });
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

/**
 * The invoice page's lines section (D-4, D-5): the lines, then — only when `withUnits` (a `GetItem` holder) — each DISTINCT
 * item's unit (`loadItemUnits`, R14-1's bounded join). `units` is null when the viewer may not read items: the section then
 * shows no quantity at all. `session-ended` from either read is returned as itself; any other failure of either read is the
 * section's own failure (shown with Retry; it never hides the facts). Used by the server page and by the section's Retry.
 */
export type InvoiceLinesWithUnits = { readonly kind: 'ok'; readonly lines: InvoiceLine[]; readonly units: ItemUnits | null } | { readonly kind: ReadFailure };
export async function loadInvoiceLinesWithUnits(read: Read, invoiceId: string, withUnits: boolean, signal?: AbortSignal): Promise<InvoiceLinesWithUnits> {
  const lines = await loadInvoiceLines(read, invoiceId, signal);
  if (lines.kind !== 'ok') return lines;
  if (!withUnits) return { kind: 'ok', lines: lines.lines, units: null };
  const units = await loadItemUnits(read, lines.lines.map((l) => l.inventory_item.id), signal);
  if (units.kind !== 'ok') return units;
  return { kind: 'ok', lines: lines.lines, units: units.units };
}
