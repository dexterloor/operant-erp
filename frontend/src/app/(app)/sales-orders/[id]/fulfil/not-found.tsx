import { viewerMay } from '@/lib/bff/surface';
import { BUILT_PAGE_HREFS } from '@/lib/routes';
import { currentViewer, sessionEndedPath } from '../../../currentViewer';
import { FulfilNotFound } from './FulfilStates';

// ST-5 for `/sales-orders/[id]/fulfil` (UX M-2; s2-ux-copy.md Revision 1 — FINAL F-4 B-1): the link follows D-5's list
// order — the sales orders list for a viewer who may use it, else the queue for a viewer who may use it, else the start page.
export default async function NotFoundPage() {
  const { viewer } = await currentViewer(sessionEndedPath('/'));
  const codes = viewer.permissionCodes;
  return <FulfilNotFound canSalesOrders={BUILT_PAGE_HREFS.includes('/sales-orders') && viewerMay('ListSalesOrders', codes)} canQueue={viewerMay('ListPickQueueEntries', codes)} />;
}
