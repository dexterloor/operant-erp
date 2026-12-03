'use client';

import { useCallback, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { NewSalesOrderForm } from '@/components/sales/NewSalesOrderForm';
import { NEW_SALES_ORDER } from '@/copy/sales';
import { ACTION_DEADLINES_MS, startDeadline } from '@/lib/bff/deadline';
import { readOf, type PageRequest } from '@/lib/bff/reads';
import { gateCode } from '@/lib/bff/surface';
import { loadSalesCustomerChoices, loadSalesShippingAddresses, loadSalesWarehouseChoices, type SalesWarehouseChoicesLoad } from '@/lib/sales/orders';
import { salesOrderCreate } from '@/lib/sales/wired';
import { leaveArrivalMessage } from '../../arrivalMessage';
import { useApiCaller } from '../../BffProvider';
import listStyles from '../../Lists.module.css';
import { CustomerChoiceList } from '../CustomerChoiceList';

/** The first page of live customers, no search (every open, and every Change, reads it afresh). */
const FIRST_CUSTOMERS: PageRequest = { q: '', cursor: null };
/** The id of the choice list's heading inside the dialog (the core's focus target after a Retry, FE-R3 H-2). */
const CHOICES_HEADING_ID = 'new-sales-order-customer-choices-heading';

/**
 * The create page (sales S-3; s3-s2c-ux-copy.md Revision 1 — FINAL §2). On `created` it leaves "{number} was created as a
 * draft." for the new order's page and navigates there with `router.push`; that page speaks it after `RouteFocus` has moved
 * focus to its `h1`. It supplies the form's reads over the browser transport (the customer choice's first page, the chosen
 * customer's addresses, the warehouses' Retry), each under the `reread` deadline, and the customer choice list, the paged
 * list core (a component imports nothing from `app/`; shared with the order page's editor from S-4a, `../CustomerChoiceList`).
 * `canAddAddress` is the server's key 48 decision.
 */
export function NewSalesOrderPage({ warehouses, canAddAddress }: { warehouses: SalesWarehouseChoicesLoad; canAddAddress: boolean }) {
  const caller = useApiCaller();
  const router = useRouter();
  const create = useMemo(() => salesOrderCreate(caller), [caller]);
  const readCustomers = useCallback(async () => {
    const d = startDeadline(ACTION_DEADLINES_MS.reread);
    try {
      return await loadSalesCustomerChoices(readOf(caller), FIRST_CUSTOMERS, d.signal);
    } finally {
      d.cancel();
    }
  }, [caller]);
  const readAddresses = useCallback(
    async (customerId: string) => {
      const d = startDeadline(ACTION_DEADLINES_MS.reread);
      try {
        return await loadSalesShippingAddresses(readOf(caller), customerId, d.signal);
      } finally {
        d.cancel();
      }
    },
    [caller],
  );
  const reloadWarehouses = useCallback(async () => {
    const d = startDeadline(ACTION_DEADLINES_MS.reread);
    try {
      return await loadSalesWarehouseChoices(readOf(caller), d.signal);
    } finally {
      d.cancel();
    }
  }, [caller]);
  const onCreated = useCallback(
    (id: string, orderNumber: string) => {
      const href = `/sales-orders/${id}`;
      leaveArrivalMessage(href, NEW_SALES_ORDER.after(orderNumber));
      router.push(href);
    },
    [router],
  );
  return (
    <section className={listStyles.page}>
      <header className={listStyles.header}>
        <h1 tabIndex={-1}>{NEW_SALES_ORDER.heading}</h1>
      </header>
      <NewSalesOrderForm
        create={create}
        createCode={gateCode('CreateSalesOrder')}
        warehouses={warehouses}
        warehousesViewCode={gateCode('ListWarehouses')}
        reloadWarehouses={reloadWarehouses}
        readCustomers={readCustomers}
        customerList={(load, onChoose) => <CustomerChoiceList initial={load} onChoose={onChoose} headingId={CHOICES_HEADING_ID} />}
        readAddresses={readAddresses}
        addressesViewCode={gateCode('ListCustomerAddresses')}
        canAddAddress={canAddAddress}
        onCreated={onCreated}
      />
    </section>
  );
}
