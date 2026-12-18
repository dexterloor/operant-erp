import { PermissionDenied } from '@/components/states/PageStates';
import { OVERVIEW } from '@/copy/overview';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { gateCode } from '@/lib/bff/surface';

// `/overview`'s ST-4b: "You don't have access to the overview. This needs the View the reorder forecast permission. …" The
// permission named is the summary read's gate, read from the contract.

export function OverviewDenied() {
  const code = gateCode('GetReorderSummary');
  return <PermissionDenied resourcePlural={OVERVIEW.resourcePlural} permissionName={(code !== null ? PERMISSION_LABELS[code]?.label : undefined) ?? ''} />;
}
