import type { ApiCaller, ApiResult } from './apiCall';

// The transport the pure loaders (`lib/<surface>/load.ts`) read through (b3b-design.md §10): the same loader runs over
// the server transport on first render (`lib/bff/server/reads.ts`, apiFetch with the session's token) and over the
// browser one for every re-read (`readOf(caller)`, through `/bff/api`). A read answers its JSON body, or one of the five
// kinds the pages branch on.

export type ReadFailure = 'unreachable' | 'server-error' | 'forbidden' | 'not-found' | 'session-ended';
export type ReadAnswer = { readonly kind: 'ok'; readonly body: unknown } | { readonly kind: ReadFailure };

export interface ReadRequest {
  readonly params?: Readonly<Record<string, string>>;
  readonly query?: URLSearchParams;
  readonly signal?: AbortSignal;
}

export type Read = (operationId: string, request?: ReadRequest) => Promise<ReadAnswer>;

/** Every ApiResult failure as a read kind; the rest (a refusal, an expired key, 429) cannot come from a read: server-error. */
export function readFailureOf(kind: Exclude<ApiResult['kind'], 'ok'>): ReadFailure {
  return kind === 'unreachable' || kind === 'forbidden' || kind === 'not-found' || kind === 'session-ended' ? kind : 'server-error';
}

/** The browser transport: one call through the document's caller (X-ERP-Session, problem.ts, the session hooks). */
export function readOf(caller: ApiCaller): Read {
  return async (operationId, request = {}) => {
    const r = await caller.call(operationId, request.params ?? {}, undefined, { signal: request.signal, query: request.query });
    return r.kind === 'ok' ? { kind: 'ok', body: r.body } : { kind: readFailureOf(r.kind) };
  };
}

/**
 * Where a paged list read starts (b4-architecture.md Revision 8 R8-1): after a row (`after`, the next page), before one
 * (`before`, the previous page), or nowhere (the first page). One cursor at most, by type — the server refuses both. The
 * `?: never` members make that hold for a non-literal object too, not only under excess-property checking (Revision 8
 * amendments, C-2; `test/paging-types.test.ts` is the control).
 */
export type PageCursor = { readonly after: string; readonly before?: never } | { readonly before: string; readonly after?: never } | null;
/** A paged list read: the search text as typed unless the list declares `searchSent` (then as it sends it, R14-2; never otherwise trimmed or folded, TB-5a) and where to start. */
export interface PageRequest {
  readonly q: string;
  readonly cursor: PageCursor;
}

/**
 * The query of a paged list read, the one place it is built (R8-1 item 2): `archived=true` for the Archived view, `q` as
 * the list sends it (as typed unless the list declares `searchSent`, Revision 14 R14-2) when not empty (an empty `q` is no search on the server), and at most one of `after` / `before`. `limit` is never
 * sent: the server's default page size is the page.
 *
 * Revision 10 R10-1: a list with named live segments (purchase orders' Open · Draft · Received · Cancelled) passes the
 * segment, and a live read then sends `status=<segment>`. The Archived view ignores it, so a request never holds
 * `archived` with `status` (the server refuses the pair). A list without segments passes none and sends no `status`.
 *
 * Revision 10 R10-4: a list may carry ONE fixed filter its caller supplies (`{ name, value }`; first use: the order page's
 * Receipts section, `purchase_order_id`). It is sent with every request of that list, whatever the view, search or cursor;
 * a list without it sends none. When the filter came from the address (one customer or supplier), `useSegmentAddress` writes it back
 * unchanged beside the status; nothing else writes it.
 */
export function pageQuery(archived: boolean, page: PageRequest, segment?: string, fixed?: { readonly name: string; readonly value: string }): URLSearchParams {
  const query = new URLSearchParams();
  if (archived) query.set('archived', 'true');
  else if (segment !== undefined) query.set('status', segment);
  if (fixed !== undefined) query.set(fixed.name, fixed.value);
  if (page.q !== '') query.set('q', page.q);
  if (page.cursor !== null) {
    if (page.cursor.after !== undefined) query.set('after', page.cursor.after);
    else query.set('before', page.cursor.before);
  }
  return query;
}
