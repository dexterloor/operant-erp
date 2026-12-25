import { loadRecordHistory, ONE_PER_WORKSPACE, partsOperationOf, type AnyHistorySubject, type HistorySubject, type RecordHistory } from '@/lib/audit/load';
import { serverRead } from '@/lib/bff/server/reads';
import type { Session } from '@/lib/bff/server/session';
import { viewerMay } from '@/lib/bff/surface';

// A record page's History, read on the server. A page reads it LAST, after its record, so it is never older than the record shown.

/** The signed-in person. */
type Viewer = { readonly id: string; readonly permissionCodes: readonly string[] };
/** One record, as its kind and id. The workspace's own settings are the one kind with no id. */
type RecordOf<T extends string> = { readonly [K in T]: K extends typeof ONE_PER_WORKSPACE ? null : string };

/**
 * The first page of a record's History, given as its kind and id (`{ purchase_order: id }`, or `{ tenant_settings: null }`, the one
 * kind with no id), or null when the viewer may not read it: nothing is asked then, because a refusal would be written to the trail against them. For the same reason parts with a permission of their own (a
 * supplier's catalogue) are asked for only when the viewer has it. Any failure is the section's own to show, but the page redirects on `session-ended`.
 */
export async function recordHistory<T extends string>(session: Session, viewer: Viewer, record: RecordOf<T>): Promise<RecordHistory<T> | null> {
  const records = Object.entries(record) as [T, string | null][];
  const [first] = records;
  if (first === undefined || records.length > 1) throw new Error('A History is about one record.');
  const [type, id] = first;
  if (type === ONE_PER_WORKSPACE ? id !== null : typeof id !== 'string') throw new Error('Only the workspace’s own History has no id.');
  if (!viewerMay('ListAuditRecords', viewer.permissionCodes)) return null;
  // Object.entries loses which kind goes with which id; the line above has just checked it.
  const partsOperation = partsOperationOf(type);
  const subject = { type, id, ...(partsOperation === null ? {} : { withParts: viewerMay(partsOperation, viewer.permissionCodes) }) } as AnyHistorySubject;
  const load = await loadRecordHistory(serverRead(session), subject, { q: '', cursor: null });
  return { subject: subject as HistorySubject<T>, load, readId: crypto.randomUUID(), viewerId: viewer.id };
}
