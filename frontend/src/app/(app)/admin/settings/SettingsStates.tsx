import { PermissionDenied } from '@/components/states/PageStates';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { SETTINGS } from '@/copy/settings';
import { gateCode } from '@/lib/bff/surface';

// `/admin/settings`' ST-4b: "You don't have access to workspace settings. This needs the View workspace settings permission. …"
// The permission named is the gate of the page's settings read, read from the contract.

export function SettingsDenied() {
  const code = gateCode('GetSettings');
  return <PermissionDenied resourcePlural={SETTINGS.resourcePlural} permissionName={(code !== null ? PERMISSION_LABELS[code]?.label : undefined) ?? ''} />;
}
