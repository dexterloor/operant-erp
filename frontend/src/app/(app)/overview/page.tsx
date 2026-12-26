import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { OVERVIEW } from '@/copy/overview';
import { serverRead } from '@/lib/bff/server/reads';
import { viewerMay } from '@/lib/bff/surface';
import { loadOverview, SLOW_LIST_MS } from '@/lib/overview/load';
import { NEW_ORDER_GATES, REORDER_ORDER_GATES } from '@/lib/purchasing/gates';
import { ownerProposalsWaiting } from '@/lib/roles/owner';
import { currentViewer, sessionEndedPath } from '../currentViewer';
import { OverviewDenied } from './OverviewStates';
import { OverviewView } from './OverviewView';

// `/overview` (overview-design.md Revision 1 §3.2; overview-o2-build-brief.md §6): how many items need reordering and, for a
// holder of every code the list needs, those items. The gate is checked HERE, before any read: `GetReorderSummary`
// (`forecast.view`) → else ST-4b. The list is asked for only from a viewer who may have it (R20-4), so nobody else's page
// holds a supplier or a cost. 401 → the session-ended notice; the number refused → ST-4b; any other failure → the page, with
// its own region error. The view gets booleans, never codes.
// The line about role proposals is asked for beside the main read, only for an owner who manages roles, and can't fail, redirect or
// deny the page.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: OVERVIEW.heading };

/** The line about role proposals never holds the page longer than this, counted from when it was asked for. */
const LINE_WAIT_MS = 2_000;

/** The answer, or no when it is late or fails. The catch is attached here, at once: the page may leave without waiting for it. */
function withinLimit(asked: Promise<boolean>): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), LINE_WAIT_MS);
  });
  return Promise.race([asked, late])
    .catch(() => false)
    .finally(() => clearTimeout(timer));
}

export default async function Page() {
  const { session, viewer } = await currentViewer(sessionEndedPath('/overview'));
  const may = (operationId: string) => viewerMay(operationId, viewer.permissionCodes);
  if (!may('GetReorderSummary')) return <OverviewDenied />;
  const mayList = may('ListReorderSuggestions');
  // Everything the page behind the links asks for, so a link never leads to ST-4b.
  const canOrder = may('GetPurchaseOrder') && [...NEW_ORDER_GATES, ...REORDER_ORDER_GATES].every(may);
  const read = serverRead(session);
  const line = withinLimit(ownerProposalsWaiting(read, viewer));
  const first = await loadOverview(read, { list: mayList, giveUpAfterMs: SLOW_LIST_MS });
  if (first.kind === 'session-ended') redirect(sessionEndedPath('/overview'));
  if (first.kind === 'forbidden') return <OverviewDenied />;
  return <OverviewView initial={first} wantsList={mayList} canOpenItem={may('GetItem')} canOpenSupplier={may('GetSupplier')} canOpenItems={may('ListItems')} canEditItem={may('UpdateItem')} canOrder={canOrder} proposalsWaiting={await line} />;
}
