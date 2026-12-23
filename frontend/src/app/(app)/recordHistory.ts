import { loadRecordHistory, type RecordHistory } from '@/lib/audit/load';
import { serverRead } from '@/lib/bff/server/reads';
import type { Session } from '@/lib/bff/server/session';
import { viewerMay } from '@/lib/bff/surface';

// A record page's History, read on the server. A page reads it LAST, after its record, so it is never older than the record shown.

/**
 * The first page of a record's History, given as its kind and id (`{ purchase_order: id }`), or null when the viewer may not read
 * it: nothing is asked then, because a refusal would be written to the trail against them. Any failure is the section's own to show, but the page redirects on `session-ended`.
 */
export async function recordHistory<T extends string>(session: Session, codes: readonly string[], record: Readonly<Record<T, string>>): Promise<RecordHistory<T> | null> {
  const records = Object.entries(record) as [T, string][];
  const [first] = records;
  if (first === undefined || records.length > 1) throw new Error('A History is about one record.');
  if (!viewerMay('ListAuditRecords', codes)) return null;
  const [type, id] = first;
  const subject = { type, id };
  return { subject, load: await loadRecordHistory(serverRead(session), subject, { q: '', cursor: null }), readId: crypto.randomUUID() };
}
