import Link from 'next/link';
import { PermissionDenied } from '@/components/states/PageStates';
import { AUDIT_LOG, AUDIT_LOG_FILTER } from '@/copy/audit';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { gateCode } from '@/lib/bff/surface';
import listStyles from '../../Lists.module.css';

// `/admin/audit-log`'s ST-4b: "You don't have access to the audit log. This needs the … permission." The permission named is the
// page's one read's gate, read from the contract.

export function AuditLogDenied() {
  const code = gateCode('ListAuditLogEntries');
  return <PermissionDenied resourcePlural={AUDIT_LOG.resourcePlural} permissionName={(code !== null ? PERMISSION_LABELS[code]?.label : undefined) ?? ''} />;
}

/** The address asks for a filter the page can't apply, so nothing was read: the heading, why, and the way back to every event. */
export function AuditLogUnknownFilter() {
  return (
    <section className={listStyles.page}>
      <header className={listStyles.header}>
        <h1 tabIndex={-1}>{AUDIT_LOG.heading}</h1>
      </header>
      <div className={listStyles.empty}>
        <p className={listStyles.emptyHeading}>{AUDIT_LOG_FILTER.unknown}</p>
        <Link href="/admin/audit-log">{AUDIT_LOG_FILTER.clear}</Link>
      </div>
    </section>
  );
}
