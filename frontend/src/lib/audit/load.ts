import type { AuditLogActor, AuditLogEntry, AuditRecord, ExpectedDateChange } from '../api/audit';
import { pageQuery, type PageRequest, type Read, type ReadFailure } from '../bff/reads';

// The audit log's one read (audit-log-design.md Revision 1), pure and run over the server transport on first render and the
// browser one for every page press. `ListAuditLogEntries` is PAGED (Revision 8 R8-1), served newest first, with no Archived view
// and no search. Every row is rebuilt field by field: `metadata` and `ip_address` never reach the page: on first render they stay
// on the server; on a page press the browser receives the raw answer and this function drops them. `actor_label` leaves only as one
// of the three worded fields below (R22-4). A record's History returns it only for a row with no person: everyone else has
// today's name (SEC, PC-11). A page press still receives the raw answer (G-66).

/**
 * The events whose recorded label is the account's email, not a name (audit-log-email-sec.md §1). Test T-2 holds each to the
 * contract's list. A new sign-in event that is missing here would read *Recorded as {email}*.
 */
export const EMAIL_LABELLED: readonly string[] = [
  'auth.login.success',
  'auth.login.failure',
  'auth.login.tenant_inactive',
  'auth.login.credential_mismatch',
  'auth.password_reset.issued',
  'auth.credential.identity_mismatch',
  'auth.password.reset',
];

/** One row as the page shows it. */
export interface AuditRow {
  readonly id: string;
  readonly occurred_at: string;
  readonly event_type: string;
  readonly actor: AuditLogActor | null;
  /** Today's name; with no person on the row, the recorded label. */
  readonly who: string;
  /** The account's email, on an `EMAIL_LABELLED` event with a person; null everywhere else. */
  readonly account: string | null;
  /** The name recorded at the time, when it differs from today's; never an email. */
  readonly recordedAs: string | null;
  readonly subject_type: string | null;
  readonly subject_id: string | null;
}

/**
 * One row of a record's History. No former name and no email is returned: a colleague isn't told that someone was renamed (SEC,
 * PC-11). An `AuditRow` doesn't fit here, on purpose, and has no `note`: what a person wrote is shown only on that record's own page.
 */
export type HistoryRow = Omit<AuditRow, 'account' | 'recordedAs'> & { readonly account?: never; readonly recordedAs?: never; readonly expected_date_change: ExpectedDateChange | null; readonly note: string | null };

/** One page of the log, structurally a `PagedLoad<AuditRow>` (lib imports nothing from app). */
export type AuditLogLoad =
  | { readonly kind: 'ok'; readonly items: AuditRow[]; readonly nextCursor: string | null; readonly previousCursor: string | null; readonly tenantHasRows: boolean }
  | { readonly kind: ReadFailure };

/** The served fields this file reads; the type leaves out the two it never does. */
type ServedRow = Omit<AuditLogEntry, 'metadata' | 'ip_address'>;

const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object';
const isNullableString = (x: unknown): x is string | null => x === null || typeof x === 'string';

const isServedRow = (x: unknown): x is ServedRow =>
  isObject(x) &&
  typeof x.id === 'string' &&
  typeof x.occurred_at === 'string' &&
  typeof x.event_type === 'string' &&
  (x.actor === null || (isObject(x.actor) && typeof x.actor.id === 'string' && typeof x.actor.display_name === 'string')) &&
  typeof x.actor_label === 'string' &&
  isNullableString(x.subject_type) &&
  isNullableString(x.subject_id);

const isNullableInstant = (x: unknown): x is string | null => x === null || (typeof x === 'string' && !Number.isNaN(Date.parse(x)));

/** Only a History serves this member, on every row: the audit log has none, so `isServedRow` doesn't ask for it. */
const isExpectedDateChange = (x: unknown): x is ExpectedDateChange | null => x === null || (isObject(x) && isNullableInstant(x.old_expected_at) && isNullableInstant(x.new_expected_at));

const isEmailLabelled = (row: ServedRow) => EMAIL_LABELLED.includes(row.event_type);

/** Always set on those events, even when it equals the name: a name may itself look like an email. */
const accountOf = (row: ServedRow): string | null => (row.actor !== null && isEmailLabelled(row) ? row.actor_label : null);

const recordedAsOf = (row: ServedRow): string | null =>
  row.actor === null || isEmailLabelled(row) || row.actor_label === row.actor.display_name ? null : row.actor_label;

const sharedRowOf = (row: ServedRow) => ({
  id: row.id,
  occurred_at: row.occurred_at,
  event_type: row.event_type,
  actor: row.actor === null ? null : { id: row.actor.id, display_name: row.actor.display_name },
  who: row.actor === null ? row.actor_label : row.actor.display_name,
  subject_type: row.subject_type,
  subject_id: row.subject_id,
});

/** Rebuilt field by field, like the rest of the row. */
const historyRowOf = (row: AuditRecord): HistoryRow => ({
  ...sharedRowOf(row),
  expected_date_change: row.expected_date_change === null ? null : { old_expected_at: row.expected_date_change.old_expected_at, new_expected_at: row.expected_date_change.new_expected_at },
  note: row.note,
});

const rowOf = (row: ServedRow): AuditRow => ({ ...sharedRowOf(row), account: accountOf(row), recordedAs: recordedAsOf(row) });

/**
 * `ListAuditLogEntries`: one page for a cursor, its query built only by `pageQuery(false, page)` — at most one cursor, never
 * `archived`, `sort`, `limit` or a search, and `fixed` (lib/audit/filter.ts) on every page of a filtered list. One malformed row fails the whole page: a log that silently drops a row is worse than
 * one that says it couldn't be loaded.
 */
export async function loadAuditLog(read: Read, page: PageRequest, signal?: AbortSignal, fixed?: { readonly name: string; readonly value: string }): Promise<AuditLogLoad> {
  const a = await read('ListAuditLogEntries', { query: pageQuery(false, page, undefined, fixed), signal });
  if (a.kind !== 'ok') return a;
  const body = a.body as { items?: unknown; next_cursor?: unknown; previous_cursor?: unknown; tenant_has_rows?: unknown } | null;
  const items = body?.items;
  if (!Array.isArray(items) || !items.every(isServedRow) || !isNullableString(body?.next_cursor) || !isNullableString(body?.previous_cursor) || typeof body?.tenant_has_rows !== 'boolean') {
    return { kind: 'server-error' };
  }
  return { kind: 'ok', items: items.map(rowOf), nextCursor: body.next_cursor, previousCursor: body.previous_cursor, tenantHasRows: body.tenant_has_rows };
}

/**
 * The kind of record a workspace has at most one of. Nothing serves its id, so its History is asked for by kind alone (G-62).
 * test/contract/workspaceHistory.test.ts holds it to the server's own list.
 */
export const ONE_PER_WORKSPACE = 'tenant_settings';

/**
 * The kinds of record whose History can also hold that of their parts, removed ones included (G-53, G-55). It names the parts;
 * `asksForParts` decides whether they are asked for and accepted. test/contract/historyParts.test.ts holds it to the server's own list.
 */
export const HISTORY_PARTS: Readonly<Record<string, readonly string[]>> = { customer: ['customer_contact', 'customer_address'], supplier: ['supplier_product'] };

/** The kinds whose parts need a permission of their own, and the operation that has it (G-55). The same test holds it to the server's. */
export const PARTS_OPERATION = { supplier: 'ListSupplierProducts' } as const;
type KindWithGatedParts = keyof typeof PARTS_OPERATION;

/** That operation for any kind of record, or null. */
export const partsOperationOf = (type: string): string | null => (Object.hasOwn(PARTS_OPERATION, type) ? PARTS_OPERATION[type as KindWithGatedParts] : null);

/** The record a History is about. Only the workspace's own has no id. `withParts`: the viewer may read its parts too. */
export type HistorySubject<T extends string = string> = T extends typeof ONE_PER_WORKSPACE
  ? { readonly type: T; readonly id: null }
  : T extends KindWithGatedParts
    ? { readonly type: T; readonly id: string; readonly withParts: boolean }
    : { readonly type: T; readonly id: string };

/** Any record's, or the workspace's own. */
export type AnyHistorySubject = HistorySubject | HistorySubject<typeof ONE_PER_WORKSPACE> | HistorySubject<KindWithGatedParts>;

/** Whether this History is asked for with its parts, and may hold their rows. A flag that is missing means no. */
export const asksForParts = (subject: AnyHistorySubject): boolean =>
  (HISTORY_PARTS[subject.type] ?? []).length > 0 && (partsOperationOf(subject.type) === null || ('withParts' in subject && subject.withParts === true));

/** One page of a record's History, structurally a `PagedLoad<HistoryRow>`. It has no `tenantHasRows`: that is about the whole workspace. */
export type RecordHistoryLoad =
  | { readonly kind: 'ok'; readonly items: HistoryRow[]; readonly nextCursor: string | null; readonly previousCursor: string | null }
  | { readonly kind: ReadFailure };

/** A History as it was read for a page. `readId` differs on every read, so a second failure is told from the first. */
export interface RecordHistory<T extends string = string> {
  readonly subject: HistorySubject<T>;
  readonly load: RecordHistoryLoad;
  readonly readId: string;
  /** The signed-in person's id, for "(you)". It keeps this name: the invoice files may not write it (R16-5), and their tests look for it. */
  readonly viewerId: string;
}

/**
 * `ListAuditRecords`: one page of one record's History, newest first as served. The record's kind and id go with every request (the
 * workspace's own has only its kind), and besides them at most one cursor and, only when `asksForParts` says so, `include_parts`: the
 * server refuses it for a kind without parts, and for a viewer who may not read them. As in the log, one malformed row fails the whole page; so does a row about another record. A part's
 * row is accepted with any id: it doesn't say whose part it is, so only the server can tell another customer's contact, or another supplier's entry.
 */
export async function loadRecordHistory(read: Read, subject: AnyHistorySubject, page: PageRequest, signal?: AbortSignal): Promise<RecordHistoryLoad> {
  const query = pageQuery(false, page);
  query.set('subject_type', subject.type);
  if (subject.id !== null) query.set('subject_id', subject.id);
  const parts = asksForParts(subject) ? (HISTORY_PARTS[subject.type] ?? []) : [];
  if (parts.length > 0) query.set('include_parts', 'true');
  const a = await read('ListAuditRecords', { query, signal });
  if (a.kind !== 'ok') return a;
  const body = a.body as { items?: unknown; next_cursor?: unknown; previous_cursor?: unknown } | null;
  const items = body?.items;
  const byKindAlone = subject.type === ONE_PER_WORKSPACE && subject.id === null;
  const isRecord = (x: unknown): x is AuditRecord =>
    isServedRow(x) &&
    typeof x.subject_type === 'string' &&
    typeof x.subject_id === 'string' &&
    isExpectedDateChange((x as { expected_date_change?: unknown }).expected_date_change) &&
    isNullableString((x as { note?: unknown }).note) &&
    (parts.includes(x.subject_type) || (x.subject_type === subject.type && (byKindAlone || x.subject_id === subject.id)));
  if (!Array.isArray(items) || !items.every(isRecord) || !isNullableString(body?.next_cursor) || !isNullableString(body?.previous_cursor)) {
    return { kind: 'server-error' };
  }
  return { kind: 'ok', items: items.map(historyRowOf), nextCursor: body.next_cursor, previousCursor: body.previous_cursor };
}
