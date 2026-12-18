import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { SETTINGS } from '@/copy/settings';
import { viewerMay } from '@/lib/bff/surface';
import { currentViewer, sessionEndedPath } from '../../currentViewer';
import { readWorkspaceSettings } from '../../workspaceSettings';
import { SettingsPage } from './SettingsPage';
import { SettingsDenied } from './SettingsStates';

// `/admin/settings` (settings-design.md Revision 1 R1-4). The gate is checked HERE, before the page's one read: `GetSettings`
// (`tenant_settings.view`) → else ST-4b. The read is the request's shared one (the top bar's label uses it too) and is not cut
// short here: this page is the settings. 401 → the session-ended notice; 403 → ST-4b; any other failure → the shared page error.
// The form is offered only with `UpdateSettings`' own permission; the server checks it again on every save.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: SETTINGS.heading };

export default async function Page() {
  const { session, viewer } = await currentViewer(sessionEndedPath('/admin/settings'));
  if (!viewerMay('GetSettings', viewer.permissionCodes)) return <SettingsDenied />;
  const first = await readWorkspaceSettings(session);
  if (first.kind === 'session-ended') redirect(sessionEndedPath('/admin/settings'));
  if (first.kind === 'forbidden') return <SettingsDenied />;
  if (first.kind !== 'ok') throw new Error('The workspace settings could not be read.');
  return <SettingsPage settings={first.settings} canEdit={viewerMay('UpdateSettings', viewer.permissionCodes)} />;
}
