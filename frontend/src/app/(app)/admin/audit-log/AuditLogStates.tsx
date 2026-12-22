import { PermissionDenied } from '@/components/states/PageStates';
import { AUDIT_LOG } from '@/copy/audit';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { gateCode } from '@/lib/bff/surface';

// `/admin/audit-log`'s ST-4b: "You don't have access to the audit log. This needs the … permission." The permission named is the
// page's one read's gate, read from the contract.

export function AuditLogDenied() {
  const code = gateCode('ListAuditLogEntries');
  return <PermissionDenied resourcePlural={AUDIT_LOG.resourcePlural} permissionName={(code !== null ? PERMISSION_LABELS[code]?.label : undefined) ?? ''} />;
}
