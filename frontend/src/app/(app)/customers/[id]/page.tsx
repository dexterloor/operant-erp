import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { cache } from 'react';
import { CUSTOMER_PAGE, CUSTOMERS_LIST } from '@/copy/customers';
import { isRecordId } from '@/lib/bff/paths';
import { serverRead } from '@/lib/bff/server/reads';
import { viewerMay } from '@/lib/bff/surface';
import { loadAddresses, loadContacts, loadCustomer } from '@/lib/customers/load';
import { currentViewer, sessionEndedPath } from '../../currentViewer';
import { recordHistory } from '../../recordHistory';
import { CustomersDenied } from '../CustomerStates';
import { CustomerPage } from './CustomerPage';

// `/customers/[id]` (customers-plan.md Revision 1 — FINAL R1-5 C-1, C-2a; the /suppliers/[id] shape; Revision 8 R8-2;
// Revision 7 A-15, A-20). First render: GetCustomer over the server transport, once per request (shared with the title).
// `canEdit` = UpdateCustomer's codes (C-2a: the editor on a live customer). `canAddContact` = CreateCustomerContact's codes
// (C-4a: Add contact on a live customer), `canEditContact` = UpdateCustomerContact's codes (C-4a: each row's Edit), `canRemoveContact` = DeleteCustomerContact's codes (C-4b: each row's Remove), `canAddAddress` = CreateCustomerAddress's codes (C-5a: Add address), `canEditAddress` = UpdateCustomerAddress's codes (C-5a: each address row's Edit), `canRemoveAddress` = DeleteCustomerAddress's codes (C-5b: each address row's Remove), each from its own operation (customers-plan-c4c5.md Revision 0 F-8). `canRestore` = RestoreCustomer's codes (C-2b:
// Restore customer in the archived banner). `canDelete` = DeleteCustomer's codes (C-6: Delete customer on a live customer). The Contacts and Addresses sections are each read and rendered
// only for a viewer holding their read's codes (ListCustomerContacts', ListCustomerAddresses'; A-20): for anyone else the
// section is absent and not fetched. A 401 on either read → the session-ended notice; any other failure is the section's own
// state. The customer's History is read LAST, after both sections, and only for a holder of its own permission (`recordHistory`); its
// failures are treated the same way. `documents` = which registers the viewer may open (each list's own codes): links only, no read. 401 → the session-ended notice; 403 → ST-4b; 404 or a non-record id → ST-5 (`not-found.tsx`); any other failure
// throws to the error page.
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

const customerFor = cache(async (id: string) => {
  const { session } = await currentViewer(sessionEndedPath(`/customers/${encodeURIComponent(id)}`));
  return loadCustomer(serverRead(session), id);
});

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { id } = await params;
  const { viewer } = await currentViewer(sessionEndedPath(`/customers/${encodeURIComponent(id)}`));
  if (!isRecordId(id) || !viewerMay('GetCustomer', viewer.permissionCodes)) return { title: CUSTOMERS_LIST.heading(false) };
  const c = await customerFor(id);
  return { title: c.kind === 'ok' ? CUSTOMER_PAGE.title(c.customer.code, c.customer.name) : CUSTOMERS_LIST.heading(false) };
}

export default async function Page({ params }: Params) {
  const { id } = await params;
  const { viewer } = await currentViewer(sessionEndedPath(`/customers/${encodeURIComponent(id)}`));
  if (!viewerMay('GetCustomer', viewer.permissionCodes)) return <CustomersDenied />;
  if (!isRecordId(id)) notFound();
  const first = await customerFor(id);
  if (first.kind === 'session-ended') redirect(sessionEndedPath(`/customers/${encodeURIComponent(id)}`));
  if (first.kind === 'forbidden') return <CustomersDenied />;
  if (first.kind === 'not-found') notFound();
  if (first.kind !== 'ok') throw new Error('The customer could not be read.');
  const codes = viewer.permissionCodes;
  const back = sessionEndedPath(`/customers/${encodeURIComponent(id)}`);
  let contacts = null;
  if (viewerMay('ListCustomerContacts', codes)) {
    const { session } = await currentViewer(back);
    contacts = await loadContacts(serverRead(session), id);
    if (contacts.kind === 'session-ended') redirect(back);
  }
  let addresses = null;
  if (viewerMay('ListCustomerAddresses', codes)) {
    const { session } = await currentViewer(back);
    addresses = await loadAddresses(serverRead(session), id);
    if (addresses.kind === 'session-ended') redirect(back);
  }
  const { session } = await currentViewer(back);
  const history = await recordHistory(session, viewer, { customer: id });
  if (history?.load.kind === 'session-ended') redirect(back);
  return <CustomerPage customer={first.customer} canEdit={viewerMay('UpdateCustomer', codes)} canAddContact={viewerMay('CreateCustomerContact', codes)} canEditContact={viewerMay('UpdateCustomerContact', codes)} canRemoveContact={viewerMay('DeleteCustomerContact', codes)} canAddAddress={viewerMay('CreateCustomerAddress', codes)} canEditAddress={viewerMay('UpdateCustomerAddress', codes)} canRemoveAddress={viewerMay('DeleteCustomerAddress', codes)} canRestore={viewerMay('RestoreCustomer', codes)} canDelete={viewerMay('DeleteCustomer', codes)} contacts={contacts} addresses={addresses} history={history} documents={{ salesOrders: viewerMay('ListSalesOrders', codes), invoices: viewerMay('ListInvoices', codes), creditNotes: viewerMay('ListCreditNotes', codes) }} />;
}
