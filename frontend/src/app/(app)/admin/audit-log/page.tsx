import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AUDIT_LOG } from '@/copy/audit';
import { loadAuditLog } from '@/lib/audit/load';
import { openableBy } from '@/lib/audit/subject';
import { serverRead } from '@/lib/bff/server/reads';
import { viewerMay } from '@/lib/bff/surface';
import { currentViewer, sessionEndedPath } from '../../currentViewer';
import { AuditLogList } from './AuditLogList';
import { AuditLogDenied } from './AuditLogStates';

// `/admin/audit-log` (audit-log-design.md Revision 1). The gate is the contract's (`ListAuditLogEntries`), checked HERE before the
// page's one read. 401 → the session-ended notice; 403 → ST-4b; any other failure → the list's own error, with Retry. Which record
// pages the viewer may open is worked out here too and reaches the list as booleans.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: AUDIT_LOG.heading };

export default async function Page() {
  const { session, viewer } = await currentViewer(sessionEndedPath('/admin/audit-log'));
  const codes = viewer.permissionCodes;
  if (!viewerMay('ListAuditLogEntries', codes)) return <AuditLogDenied />;
  const first = await loadAuditLog(serverRead(session), { q: '', cursor: null });
  if (first.kind === 'session-ended') redirect(sessionEndedPath('/admin/audit-log'));
  if (first.kind === 'forbidden') return <AuditLogDenied />;
  return <AuditLogList initial={first} openable={openableBy((operation) => viewerMay(operation, codes))} />;
}
