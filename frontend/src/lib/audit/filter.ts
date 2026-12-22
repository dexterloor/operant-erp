import { isRecordId } from '../bff/paths';

// What the audit log's address asks for (audit-log-design.md Revision 1, Commit A-2): one kind of event (`?event_type=`) or one
// person (`?actor_user_id=`), under the served names. The server refuses both at once, and any value it doesn't know, so an address
// that asks for either is told apart here and no read is sent for it. The known codes are passed in: lib imports no copy (A-6).

/** A filter the list can show. */
export type ListFilter = { readonly kind: 'all' } | { readonly kind: 'event'; readonly code: string } | { readonly kind: 'person'; readonly id: string };
export type AuditFilter = ListFilter | { readonly kind: 'invalid' };

/**
 * The filter an address names. An empty `event_type` is every kind. A code that isn't known, a person that isn't one record id, a
 * repeated value, and an address naming both (even with one of them empty) are `invalid`.
 */
export function addressedFilter(query: Readonly<Record<string, string | string[] | undefined>>, knownCodes: readonly string[]): AuditFilter {
  const { event_type: code, actor_user_id: id } = query;
  if (code !== undefined && id !== undefined) return { kind: 'invalid' };
  if (id !== undefined) return typeof id === 'string' && isRecordId(id) ? { kind: 'person', id } : { kind: 'invalid' };
  if (code === undefined || code === '') return { kind: 'all' };
  return typeof code === 'string' && knownCodes.includes(code) ? { kind: 'event', code } : { kind: 'invalid' };
}

/** The one filter every read of the list sends (`pageQuery`'s `fixed`), or none. */
export function sentFilter(filter: ListFilter): { readonly name: string; readonly value: string } | undefined {
  if (filter.kind === 'event') return { name: 'event_type', value: filter.code };
  if (filter.kind === 'person') return { name: 'actor_user_id', value: filter.id };
  return undefined;
}

/** Tells one filter from another: the page is a new list when it changes. */
export function auditFilterKey(filter: AuditFilter): string {
  if (filter.kind === 'event') return `event:${filter.code}`;
  if (filter.kind === 'person') return `person:${filter.id}`;
  return filter.kind;
}
