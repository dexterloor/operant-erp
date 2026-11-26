import type { Metadata } from 'next';
import { NEW_CUSTOMER } from '@/copy/customers';
import { viewerMay } from '@/lib/bff/surface';
import { currentViewer, sessionEndedPath } from '../../currentViewer';
import { CustomerCreateDenied, CustomersDenied } from '../CustomerStates';
import { NewCustomerPage } from './NewCustomerPage';

// `/customers/new` (Customers C-3, customers-c3-design.md D-9; the `/suppliers/new` shape). Two gates, from the contract:
// `GetCustomer` first (a creator who cannot view customers would land on ST-4b right after a successful create), then
// `CreateCustomer`. 401 → the session-ended notice; 403 → ST-4b. No first read.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: NEW_CUSTOMER.heading };

export default async function Page() {
  const { viewer } = await currentViewer(sessionEndedPath('/customers/new'));
  if (!viewerMay('GetCustomer', viewer.permissionCodes)) return <CustomersDenied />;
  if (!viewerMay('CreateCustomer', viewer.permissionCodes)) return <CustomerCreateDenied />;
  return <NewCustomerPage />;
}
