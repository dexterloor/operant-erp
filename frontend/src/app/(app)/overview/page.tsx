import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { OVERVIEW } from '@/copy/overview';
import { serverRead } from '@/lib/bff/server/reads';
import { viewerMay } from '@/lib/bff/surface';
import { loadReorderSummary } from '@/lib/overview/load';
import { currentViewer, sessionEndedPath } from '../currentViewer';
import { OverviewDenied } from './OverviewStates';
import { OverviewView } from './OverviewView';

// `/overview` (overview-design.md Revision 1 §3.2): one number, how many items need reordering. The gate is checked HERE, before
// the page's one read: `GetReorderSummary` (`forecast.view`) → else ST-4b. 401 → the session-ended notice; 403 → ST-4b; any
// other failure → the page, with its own region error. The list of those items is not here for anyone yet.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: OVERVIEW.heading };

export default async function Page() {
  const { session, viewer } = await currentViewer(sessionEndedPath('/overview'));
  if (!viewerMay('GetReorderSummary', viewer.permissionCodes)) return <OverviewDenied />;
  const first = await loadReorderSummary(serverRead(session));
  if (first.kind === 'session-ended') redirect(sessionEndedPath('/overview'));
  if (first.kind === 'forbidden') return <OverviewDenied />;
  return <OverviewView initial={first} />;
}
