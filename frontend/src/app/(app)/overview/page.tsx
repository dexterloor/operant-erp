import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { OVERVIEW } from '@/copy/overview';
import { serverRead } from '@/lib/bff/server/reads';
import { viewerMay } from '@/lib/bff/surface';
import { loadOverview, SLOW_LIST_MS } from '@/lib/overview/load';
import { currentViewer, sessionEndedPath } from '../currentViewer';
import { OverviewDenied } from './OverviewStates';
import { OverviewView } from './OverviewView';

// `/overview` (overview-design.md Revision 1 §3.2; overview-o2-build-brief.md §6): how many items need reordering and, for a
// holder of every code the list needs, those items. The gate is checked HERE, before any read: `GetReorderSummary`
// (`forecast.view`) → else ST-4b. The list is asked for only from a viewer who may have it (R20-4), so nobody else's page
// holds a supplier or a cost. 401 → the session-ended notice; the number refused → ST-4b; any other failure → the page, with
// its own region error. The view gets booleans, never codes.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: OVERVIEW.heading };

export default async function Page() {
  const { session, viewer } = await currentViewer(sessionEndedPath('/overview'));
  const may = (operationId: string) => viewerMay(operationId, viewer.permissionCodes);
  if (!may('GetReorderSummary')) return <OverviewDenied />;
  const mayList = may('ListReorderSuggestions');
  const first = await loadOverview(serverRead(session), { list: mayList, giveUpAfterMs: SLOW_LIST_MS });
  if (first.kind === 'session-ended') redirect(sessionEndedPath('/overview'));
  if (first.kind === 'forbidden') return <OverviewDenied />;
  return <OverviewView initial={first} wantsList={mayList} canOpenItem={may('GetItem')} canOpenSupplier={may('GetSupplier')} canOpenItems={may('ListItems')} canEditItem={may('UpdateItem')} />;
}
