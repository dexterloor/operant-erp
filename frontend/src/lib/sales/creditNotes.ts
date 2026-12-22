import type { CreditNote, CreditNoteLine } from '../api/sales';
import { pageQuery, type PageRequest, type Read, type ReadFailure } from '../bff/reads';
import { loadItemUnits, type ItemUnits } from './load';

// Credit family F-3c (f3-fe-lead-design.md D-11, D-12, D-13, D-16; §5.1): the credit-note register's and the credit-note page's
// gate sets, reads and the reason key, and the invoice page's Credit notes section read, pure, over the transport they are
// given (b4-architecture.md Revision 14 R14-1). Money-free (R17-2): amounts pass through as the served strings and are rendered
// only in `app/(app)/credit-notes/**` and the invoice page; this file never reaches the money helper.

/** The register's gate (`invoice.view`), checked in its page file before any read; the nav item's operation already. */
export const CREDIT_NOTES_LIST_GATE = 'ListCreditNotes';

/**
 * The credit-note page's gate set (D-12), checked before `isRecordId` and before any read. `GetItem` is NOT in it: a viewer
 * without it opens the page without quantities. Every link to a credit-note page is computed on the server as
 * `CREDIT_NOTE_GATES.every(viewerMay)`.
 */
export const CREDIT_NOTE_GATES = ['GetCreditNote'] as const;

/**
 * The served reasons (D-16): `IssueCreditNoteInput.reason`'s enum, then `IssueAdjustmentCreditNoteInput.reason`'s, in order
 * (test 31a). The response serves the same list as an enum (BK-59); a value added later is `unknown` until this list has it.
 */
export const CREDIT_REASONS = ['goods_returned', 'damaged_goods_kept', 'short_shipped'] as const;
export type CreditReason = (typeof CREDIT_REASONS)[number];
export type CreditReasonKey = CreditReason | 'unknown';

/** D-16: a served reason's label key; any other served string is `unknown`, which renders as served (fail visible). */
export const creditReasonKey = (reason: string): CreditReasonKey => ((CREDIT_REASONS as readonly string[]).includes(reason) ? (reason as CreditReason) : 'unknown');

const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object';
const isCursor = (x: unknown): x is string | null => x === null || typeof x === 'string';
const isRef = (x: unknown, key: string): boolean => isObject(x) && typeof x.id === 'string' && typeof x[key] === 'string';
const isItemRef = (x: unknown): boolean => isObject(x) && typeof x.id === 'string' && typeof x.sku === 'string' && typeof x.name === 'string';

const isCreditNoteLine = (x: unknown): x is CreditNoteLine =>
  isObject(x) &&
  typeof x.id === 'string' &&
  isObject(x.fulfilment_line) &&
  typeof x.fulfilment_line.id === 'string' &&
  isObject(x.fulfilment_line.sales_order_line) &&
  typeof x.fulfilment_line.sales_order_line.id === 'string' &&
  Number.isInteger(x.fulfilment_line.sales_order_line.line_number) &&
  isItemRef(x.inventory_item) &&
  typeof x.quantity === 'string' &&
  typeof x.amount === 'string';

/** The served credit note, every member the pages read checked (amounts and quantities as strings, QR-1). */
export const isCreditNote = (x: unknown): x is CreditNote =>
  isObject(x) &&
  typeof x.id === 'string' &&
  typeof x.credit_note_number === 'string' &&
  typeof x.reason === 'string' &&
  isRef(x.invoice, 'invoice_number') &&
  (x.sales_return === null || isRef(x.sales_return, 'sales_return_number')) &&
  typeof x.currency_code === 'string' &&
  typeof x.total_amount === 'string' &&
  typeof x.issued_at === 'string' &&
  isRef(x.issued_by, 'display_name') &&
  Array.isArray(x.lines) &&
  x.lines.every(isCreditNoteLine);

export type CreditNotesLoad =
  | { readonly kind: 'ok'; readonly items: CreditNote[]; readonly nextCursor: string | null; readonly previousCursor: string | null; readonly tenantHasRows: boolean }
  | { readonly kind: ReadFailure };
export type CreditNoteLoad = { readonly kind: 'ok'; readonly creditNote: CreditNote } | { readonly kind: ReadFailure };

/** One `ListCreditNotes` page over a built query: every row checked, else the whole page is a server error. */
export async function readCreditNotesPage(read: Read, query: URLSearchParams, signal: AbortSignal | undefined): Promise<CreditNotesLoad> {
  const a = await read('ListCreditNotes', { query, signal });
  if (a.kind !== 'ok') return a;
  const body = a.body as { items?: unknown; next_cursor?: unknown; previous_cursor?: unknown; tenant_has_rows?: unknown } | null;
  const items = body?.items;
  if (!Array.isArray(items) || !items.every(isCreditNote) || !isCursor(body?.next_cursor) || !isCursor(body?.previous_cursor) || typeof body?.tenant_has_rows !== 'boolean') {
    return { kind: 'server-error' };
  }
  return { kind: 'ok', items, nextCursor: body.next_cursor, previousCursor: body.previous_cursor, tenantHasRows: body.tenant_has_rows };
}

/**
 * `ListCreditNotes`: one page of the register for a search and a cursor, its query built only by `pageQuery(false, page)`. No
 * filter (one view, D-11), never `sort` (the server's one order: newest number first), never `limit`, at most one cursor, `q`
 * only when not empty.
 */
export async function loadCreditNotes(read: Read, page: PageRequest, signal: AbortSignal | undefined): Promise<CreditNotesLoad> {
  return readCreditNotesPage(read, pageQuery(false, page), signal);
}

/** `GetCreditNote`: the credit-note page's one document read. */
export async function loadCreditNote(read: Read, id: string, signal?: AbortSignal): Promise<CreditNoteLoad> {
  const a = await read('GetCreditNote', { params: { id }, signal });
  if (a.kind !== 'ok') return a;
  return isCreditNote(a.body) ? { kind: 'ok', creditNote: a.body } : { kind: 'server-error' };
}

// ---- The credit-note page's units (D-12): one `GetItem` per DISTINCT item, only for a `GetItem` holder (R14-1's bounded join).

export type CreditNoteUnitsLoad = { readonly kind: 'ok'; readonly units: ItemUnits | null } | { readonly kind: ReadFailure };

/**
 * The credit-note page's quantity units: null without `GetItem` (no read; the page shows no quantity at all, only UX's note),
 * else each distinct item's unit. A failure is the lines part's own (the facts still render); `session-ended` is returned as
 * itself.
 */
export async function loadCreditNoteUnits(read: Read, creditNote: CreditNote, withUnits: boolean, signal?: AbortSignal): Promise<CreditNoteUnitsLoad> {
  if (!withUnits) return { kind: 'ok', units: null };
  const units = await loadItemUnits(read, creditNote.lines.map((l) => l.inventory_item.id), signal);
  return units.kind === 'ok' ? { kind: 'ok', units: units.units } : units;
}

// ---- The invoice page's Credit notes section (D-13): the invoice page is a money surface (R16-3), so a row keeps the served
// total and currency, under their served names (R16-3's name-shaped scan reads them there); the lines never cross.

/** A row of the invoice page's Credit notes section as it crosses to the client: the served members it shows, no lines. */
export type InvoiceCreditNoteRow = Pick<CreditNote, 'id' | 'credit_note_number' | 'reason' | 'sales_return' | 'issued_at' | 'total_amount' | 'currency_code'>;
export type InvoiceCreditNotesLoad =
  | { readonly kind: 'ok'; readonly items: InvoiceCreditNoteRow[]; readonly nextCursor: string | null; readonly previousCursor: string | null; readonly tenantHasRows: boolean }
  | { readonly kind: ReadFailure };

/** The section's row: the served credit note without its lines. */
export const toInvoiceCreditNoteRow = (c: CreditNote): InvoiceCreditNoteRow => ({
  id: c.id,
  credit_note_number: c.credit_note_number,
  reason: c.reason,
  sales_return: c.sales_return,
  issued_at: c.issued_at,
  total_amount: c.total_amount,
  currency_code: c.currency_code,
});

/**
 * `ListCreditNotes?invoice_id=`: one page of one invoice's credit notes, the invoice as the one fixed filter (no search, never
 * `sort` or `limit`, at most one cursor). Each row is cut to an `InvoiceCreditNoteRow` here.
 */
export async function loadInvoiceCreditNotes(read: Read, invoiceId: string, page: PageRequest, signal?: AbortSignal): Promise<InvoiceCreditNotesLoad> {
  const a = await readCreditNotesPage(read, pageQuery(false, { q: '', cursor: page.cursor }, undefined, { name: 'invoice_id', value: invoiceId }), signal);
  if (a.kind !== 'ok') return a;
  return { ...a, items: a.items.map(toInvoiceCreditNoteRow) };
}
