'use client';

import { useCallback, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { NewSalesOrderForm } from '@/components/sales/NewSalesOrderForm';
import { Button } from '@/components/ui/Button';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { CUSTOMER_CHOICES, NEW_SALES_ORDER, SALES_FORBIDDEN } from '@/copy/sales';
import type { SalesCustomerChoice } from '@/lib/api/sales';
import { ACTION_DEADLINES_MS, startDeadline } from '@/lib/bff/deadline';
import { readOf, type PageRequest } from '@/lib/bff/reads';
import { gateCode } from '@/lib/bff/surface';
import { loadSalesCustomerChoices, loadSalesShippingAddresses, loadSalesWarehouseChoices, type SalesCustomerChoicesLoad, type SalesWarehouseChoicesLoad } from '@/lib/sales/orders';
import { salesOrderCreate } from '@/lib/sales/wired';
import { ArchivableList, type Column, type EmptyState, type Paging } from '../../ArchivableList';
import { leaveArrivalMessage } from '../../arrivalMessage';
import { useApiCaller } from '../../BffProvider';
import listStyles from '../../Lists.module.css';

/** The first page of live customers, no search (every open, and every Change, reads it afresh). */
const FIRST_CUSTOMERS: PageRequest = { q: '', cursor: null };
/** The id of the choice list's heading inside the dialog (the core's focus target after a Retry, FE-R3 H-2). */
const CHOICES_HEADING_ID = 'new-sales-order-customer-choices-heading';

/**
 * The create page (sales S-3; s3-s2c-ux-copy.md Revision 1 — FINAL §2). On `created` it leaves "{number} was created as a
 * draft." for the new order's page and navigates there with `router.push`; that page speaks it after `RouteFocus` has moved
 * focus to its `h1`. It supplies the form's reads over the browser transport (the customer choice's first page, the chosen
 * customer's addresses, the warehouses' Retry), each under the `reread` deadline, and the customer choice list, the paged
 * list core (a component imports nothing from `app/`). `canAddAddress` is the server's key 48 decision.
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
        customerList={(load, onChoose) => <CustomerChoiceList initial={load} onChoose={onChoose} />}
        readAddresses={readAddresses}
        addressesViewCode={gateCode('ListCustomerAddresses')}
        canAddAddress={canAddAddress}
        onCreated={onCreated}
      />
    </section>
  );
}

/**
 * The customer choice list inside the dialog (key 47; the purchasing `SupplierChoiceList` shape): the paged list core over
 * `loadSalesCustomerChoices`, LIVE customers only — no Archived control, no view switch, no create (L-5) — under its own
 * heading, columns Code · Name · Currency · **Choose**, the archived note above the rows. Its first page is the open read's
 * answer, whatever its kind; a 403 → the lost-permission sentence naming ListCustomers' permission.
 */
function CustomerChoiceList({ initial, onChoose }: { initial: SalesCustomerChoicesLoad; onChoose: (c: SalesCustomerChoice) => void }) {
  const columns = (): Column<SalesCustomerChoice>[] => [
    { header: CUSTOMER_CHOICES.code, cell: (c) => c.code },
    { header: CUSTOMER_CHOICES.name, cell: (c) => c.name },
    { header: CUSTOMER_CHOICES.currency, cell: (c) => c.currency_code },
    {
      header: CUSTOMER_CHOICES.choose,
      cell: (c) => (
        <Button size="sm" aria-label={CUSTOMER_CHOICES.chooseCustomer(c.code)} onClick={() => onChoose(c)}>
          {CUSTOMER_CHOICES.choose}
        </Button>
      ),
    },
  ];
  const empty: EmptyState = ({ q, tenantHasRows, clearSearch }) =>
    q !== ''
      ? {
          heading: CUSTOMER_CHOICES.noMatch(q),
          actions: (
            <Button size="sm" onClick={clearSearch}>
              {CUSTOMER_CHOICES.clearSearch}
            </Button>
          ),
        }
      : { heading: tenantHasRows === true ? CUSTOMER_CHOICES.allArchived : CUSTOMER_CHOICES.noneYet };
  const paging: Paging<SalesCustomerChoice> = {
    pager: () => CUSTOMER_CHOICES.pager,
    noMore: () => CUSTOMER_CHOICES.noMore,
    pageShown: (rows, q) => {
      const sentence = CUSTOMER_CHOICES.pageShown(rows.length, rows[0]!.name, rows[rows.length - 1]!.name);
      return q !== '' ? `${sentence} ${CUSTOMER_CHOICES.searched(q)}` : sentence;
    },
  };
  const viewCode = gateCode('ListCustomers');
  return (
    <ArchivableList<SalesCustomerChoice>
      paging={paging}
      initial={initial}
      load={(read, _archived, page, signal) => loadSalesCustomerChoices(read, page, signal)}
      columns={columns}
      copy={{ heading: null, archived: '', loadFailed: CUSTOMER_CHOICES.loadFailed, shown: (n, q) => CUSTOMER_CHOICES.shown(n, q) }}
      headingId={CHOICES_HEADING_ID}
      header={() => (
        <h3 id={CHOICES_HEADING_ID} tabIndex={-1}>
          {CUSTOMER_CHOICES.heading}
        </h3>
      )}
      search={{ label: CUSTOMER_CHOICES.search, placeholder: CUSTOMER_CHOICES.placeholder, hint: CUSTOMER_CHOICES.hint }}
      notice={() => <p>{CUSTOMER_CHOICES.archivedNote}</p>}
      empty={empty}
      archivedView={{ order: 'as-served', caption: '', rows: 'plain' }}
      denied={
        <p>
          {SALES_FORBIDDEN.before}
          <em>{(viewCode !== null ? PERMISSION_LABELS[viewCode]?.label : undefined) ?? ''}</em>
          {SALES_FORBIDDEN.after}
        </p>
      }
    />
  );
}
