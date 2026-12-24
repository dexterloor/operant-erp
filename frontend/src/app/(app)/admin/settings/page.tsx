import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { SETTINGS } from '@/copy/settings';
import { viewerMay } from '@/lib/bff/surface';
import { currentViewer, sessionEndedPath } from '../../currentViewer';
import { recordHistory } from '../../recordHistory';
import { readWorkspaceSettings } from '../../workspaceSettings';
import { SettingsPage } from './SettingsPage';
import { SettingsDenied } from './SettingsStates';

// `/admin/settings` (settings-design.md Revision 1 R1-4). The gate is checked HERE, before the page's reads: `GetSettings`
// (`tenant_settings.view`) → else ST-4b. That read is the request's shared one (the top bar's label uses it too) and is not cut
// short here: this page is the settings. 401 → the session-ended notice; 403 → ST-4b; any other failure → the shared page error.
// The form is offered only with `UpdateSettings`' own permission; the server checks it again on every save.
// The workspace's History is read last, so it is never older than the name shown, and only for a viewer who may read it (absent, not
// asked for, otherwise); 401 → the session-ended notice; any other failure is the section's own state.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: SETTINGS.heading };

export default async function Page() {
  const { session, viewer } = await currentViewer(sessionEndedPath('/admin/settings'));
  if (!viewerMay('GetSettings', viewer.permissionCodes)) return <SettingsDenied />;
  const first = await readWorkspaceSettings(session);
  if (first.kind === 'session-ended') redirect(sessionEndedPath('/admin/settings'));
  if (first.kind === 'forbidden') return <SettingsDenied />;
  if (first.kind !== 'ok') throw new Error('The workspace settings could not be read.');
  const history = await recordHistory(session, viewer.permissionCodes, { tenant_settings: null });
  if (history?.load.kind === 'session-ended') redirect(sessionEndedPath('/admin/settings'));
  return <SettingsPage settings={first.settings} canEdit={viewerMay('UpdateSettings', viewer.permissionCodes)} history={history} viewerId={viewer.id} />;
}
