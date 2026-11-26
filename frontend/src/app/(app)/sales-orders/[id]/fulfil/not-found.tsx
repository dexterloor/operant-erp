import { viewerMay } from '@/lib/bff/surface';
import { currentViewer, sessionEndedPath } from '../../../currentViewer';
import { FulfilNotFound } from './FulfilStates';

// ST-5 for `/sales-orders/[id]/fulfil` (UX M-2): the link goes to the queue only for a viewer who may use it.
export default async function NotFoundPage() {
  const { viewer } = await currentViewer(sessionEndedPath('/'));
  return <FulfilNotFound canQueue={viewerMay('ListPickQueueEntries', viewer.permissionCodes)} />;
}
