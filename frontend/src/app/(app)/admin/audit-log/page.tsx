import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AUDIT_EVENT_CODES, AUDIT_LOG } from '@/copy/audit';
import { addressedFilter, auditFilterKey, sentFilter } from '@/lib/audit/filter';
import { loadAuditLog } from '@/lib/audit/load';
import { openableBy } from '@/lib/audit/subject';
import { serverRead } from '@/lib/bff/server/reads';
import { viewerMay } from '@/lib/bff/surface';
import { currentViewer, sessionEndedPath } from '../../currentViewer';
import { FilteredView } from '../../FilteredView';
import { AuditLogList } from './AuditLogList';
import { AuditLogDenied, AuditLogUnknownFilter } from './AuditLogStates';

// `/admin/audit-log` (audit-log-design.md Revision 1). The gate is the contract's (`ListAuditLogEntries`), checked HERE before the
// page's one read. 401 → the session-ended notice; 403 → ST-4b; any other failure → the list's own error, with Retry. Which record
// pages the viewer may open is worked out here too and reaches the list as booleans. The address may name one kind of event or one
// person (lib/audit/filter.ts); one it can't use reads nothing and says so. The query survives signing in again.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: AUDIT_LOG.heading };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const { session, viewer } = await currentViewer(sessionEndedPath('/admin/audit-log', query));
  const codes = viewer.permissionCodes;
  if (!viewerMay('ListAuditLogEntries', codes)) return <AuditLogDenied />;
  const filter = addressedFilter(query, AUDIT_EVENT_CODES);
  if (filter.kind === 'invalid') {
    return (
      <FilteredView filterKey={auditFilterKey(filter)}>
        <AuditLogUnknownFilter />
      </FilteredView>
    );
  }
  const first = await loadAuditLog(serverRead(session), { q: '', cursor: null }, undefined, sentFilter(filter));
  if (first.kind === 'session-ended') redirect(sessionEndedPath('/admin/audit-log', query));
  if (first.kind === 'forbidden') return <AuditLogDenied />;
  return (
    <FilteredView filterKey={auditFilterKey(filter)}>
      <AuditLogList initial={first} openable={openableBy((operation) => viewerMay(operation, codes))} filter={filter} />
    </FilteredView>
  );
}
