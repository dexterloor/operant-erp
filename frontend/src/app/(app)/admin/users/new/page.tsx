import type { Metadata } from 'next';
import { NEW_PERSON } from '@/copy/people';
import { gateCode, viewerMay } from '@/lib/bff/surface';
import { currentViewer, sessionEndedPath } from '../../../currentViewer';
import { PeopleDenied, PersonCreateDenied } from '../PeopleStates';
import { NewPersonPage } from './NewPersonPage';

// `/admin/users/new`, Add person (add-person-design.md D-1, D-2; the `/customers/new` shape). Two gates, from the
// contract: `GetUser` first (a creator who cannot view people would land on ST-4b right after a successful add), then
// `CreateUser`. 401 → the session-ended notice; 403 → ST-4b. No first read. The create's permission code is read here and
// passed down, so this page and the list page are the only route files that name the operation.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: NEW_PERSON.heading };

export default async function Page() {
  const { viewer } = await currentViewer(sessionEndedPath('/admin/users/new'));
  if (!viewerMay('GetUser', viewer.permissionCodes)) return <PeopleDenied />;
  const createCode = gateCode('CreateUser');
  if (!viewerMay('CreateUser', viewer.permissionCodes)) return <PersonCreateDenied code={createCode} />;
  return <NewPersonPage createCode={createCode} />;
}
