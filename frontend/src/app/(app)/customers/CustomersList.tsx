'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import { ExportButton } from '@/components/exports/ExportButton';
import { Button } from '@/components/ui/Button';
import { DateTime } from '@/components/ui/DateTime';
import { CUSTOMERS_BULK, CUSTOMERS_LIST, CUSTOMERS_PAGING } from '@/copy/customers';
import type { Customer } from '@/lib/api/customers';
import type { PageRequest, Read } from '@/lib/bff/reads';
import { bulkMaxIds } from '@/lib/bff/surface';
import { bulkRun } from '@/lib/bulk/wired';
import { formatDate } from '@/lib/format/dates';
import { customersQuery, loadCustomers, type CustomersLoad } from '@/lib/customers/load';
import { useApiCaller, useViewerTimeZone } from '../BffProvider';
import { ArchivableList, ArchivedToggle, type Column, type EmptyState, type HeaderView, type PagedLoad, type Paging } from '../ArchivableList';
import { useArchivedAddress } from '../useArchivedAddress';
import listStyles from '../Lists.module.css';
import { CustomersDenied } from './CustomerStates';

const asPaged = (r: CustomersLoad): PagedLoad<Customer> => r;
const load = async (read: Read, archived: boolean, page: PageRequest, signal: AbortSignal) => asPaged(await loadCustomers(read, archived, page, signal));
/** The server's one Archived order, newest archived first, named by the caption; archived rows struck through (ST-9a). */
const ARCHIVED_VIEW = { order: 'as-served', caption: CUSTOMERS_LIST.archivedCaption, rows: 'struck' } as const;
const SEARCH = { label: CUSTOMERS_LIST.searchFor, placeholder: CUSTOMERS_LIST.searchPlaceholder, hint: CUSTOMERS_LIST.searchHint };

/** C-3's **Create customer** empty-state action: a link to `/customers/new`, shown only with `CreateCustomer`'s codes (D-8). */
const createAction = (canCreate: boolean) => (canCreate ? <Link href="/customers/new">{CUSTOMERS_LIST.createCustomer}</Link> : null);

/**
 * ST-9a's five rows. From C-3, **Create customer** joins the two live, unsearched rows (`noneYet`, `allArchived`) for a
 * viewer holding `CreateCustomer`'s codes only; never on a search with no match or in the Archived view (D-8; the
 * `SuppliersList` shape).
 */
export const emptyFor = (canCreate: boolean): EmptyState => ({ archived, q, tenantHasRows, clearSearch, switchTo }) => {
  if (q !== '') {
    const clear = (
      <Button size="sm" onClick={clearSearch}>
        {CUSTOMERS_LIST.clearSearch}
      </Button>
    );
    return { heading: archived ? CUSTOMERS_LIST.noArchivedMatch(q) : CUSTOMERS_LIST.noMatch(q), actions: clear };
  }
  if (archived) return { heading: CUSTOMERS_LIST.noneArchived };
  if (tenantHasRows === true) {
    return {
      heading: CUSTOMERS_LIST.allArchived,
      actions: (
        <>
          {createAction(canCreate)}
          <Button size="sm" onClick={() => switchTo(true)}>
            {CUSTOMERS_LIST.viewArchived}
          </Button>
        </>
      ),
    };
  }
  const create = createAction(canCreate);
  return create !== null ? { heading: CUSTOMERS_LIST.noneYet, actions: create } : { heading: CUSTOMERS_LIST.noneYet };
};

/**
 * **New customer** (with `CreateCustomer`'s codes, from C-3) then **Archived** in the live view; **Back to customers**
 * replaces both in the Archived view, and only once a view has loaded (R3-1).
 */
export const headerFor = (canCreate: boolean) =>
  function header({ archived, busy, loaded, switchTo, viewControlRef }: HeaderView) {
    if (!archived) {
      const toggle = <ArchivedToggle ref={viewControlRef} archived={false} busy={busy} onClick={() => switchTo(true)} label={CUSTOMERS_LIST.archived} />;
      return canCreate ? (
        <>
          <Link href="/customers/new">{CUSTOMERS_LIST.newCustomer}</Link>
          {toggle}
        </>
      ) : (
        toggle
      );
    }
    if (!loaded) return null;
    return (
      <Button ref={viewControlRef} loading={busy} onClick={() => switchTo(false)}>
        {CUSTOMERS_LIST.backToList}
      </Button>
    );
  };

/**
 * The paged list's words (R8-1). The page sentence's position cue is per view: the live view (ordered by name, the served
 * default) names its first and last names; the Archived view (ordered by date) names its archive dates, DT-1, in the
 * viewer's zone, and its first name as an identifier.
 */
export function pagingFor(timeZone: string): Paging<Customer> {
  return {
    pager: CUSTOMERS_PAGING.pager,
    noMore: CUSTOMERS_PAGING.noMore,
    pageShown: (rows, q, archived) => {
      const first = rows[0]!;
      const last = rows[rows.length - 1]!;
      let sentence: string;
      if (!archived) sentence = CUSTOMERS_PAGING.liveRange(rows.length, first.name, last.name);
      else {
        const newest = formatDate(first.archived_at ?? '', timeZone);
        const oldest = formatDate(last.archived_at ?? '', timeZone);
        sentence = rows.length === 1 ? CUSTOMERS_PAGING.archivedOne(first.name, newest) : newest === oldest ? CUSTOMERS_PAGING.archivedOneDate(rows.length, newest, first.name) : CUSTOMERS_PAGING.archivedRange(rows.length, newest, oldest, first.name);
      }
      return q !== '' ? `${sentence} ${CUSTOMERS_PAGING.searched(q)}` : sentence;
    },
  };
}

/**
 * `/customers` (customers-plan.md Revision 1 R1-5 C-1; ST-9a): Name · Code · Country · Currency · Payment terms live;
 * Name · Code · Archived on archived. The name is the row's link. Paged and searched by the server (R8-1): the box sends
 * `q` as typed (a name prefix ignoring capitals, or a code prefix as stored, TB-5a). No sort control: the order is the
 * served default.
 */
export function CustomersList({ initial, initialArchived = false, canCreate = false, canBulk = false }: { initial: CustomersLoad; initialArchived?: boolean; canCreate?: boolean; canBulk?: boolean }) {
  const header = useMemo(() => headerFor(canCreate), [canCreate]);
  const empty = useMemo(() => emptyFor(canCreate), [canCreate]);
  const timeZone = useViewerTimeZone();
  const caller = useApiCaller();
  const onViewLoaded = useArchivedAddress();
  const name: Column<Customer> = { header: CUSTOMERS_LIST.name, cell: (c) => <Link href={`/customers/${c.id}`}>{c.name}</Link> };
  const code: Column<Customer> = { header: CUSTOMERS_LIST.code, cell: (c) => c.code };
  const columns = (archived: boolean): Column<Customer>[] =>
    archived
      ? [name, code, { header: CUSTOMERS_LIST.archivedOn, cell: (c) => (c.archived_at !== null ? <DateTime value={c.archived_at} form="date" timeZone={timeZone} /> : null) }]
      : [
          name,
          code,
          { header: CUSTOMERS_LIST.country, cell: (c) => c.country_code },
          { header: CUSTOMERS_LIST.currency, cell: (c) => c.currency_code },
          { header: CUSTOMERS_LIST.paymentTerms, number: true, cell: (c) => CUSTOMERS_LIST.days(c.payment_terms_days) },
        ];
  return (
    <ArchivableList
      paging={pagingFor(timeZone)}
      initial={asPaged(initial)}
      initialArchived={initialArchived}
      onViewLoaded={onViewLoaded}
      load={load}
      search={SEARCH}
      columns={columns}
      copy={CUSTOMERS_LIST}
      header={header}
      tools={({ ready, archived, q }) => <ExportButton caller={caller} list="ListCustomers" query={customersQuery(archived, { q, cursor: null })} ready={ready} />}
      empty={empty}
      archivedView={ARCHIVED_VIEW}
      footer={(rows) => (rows.length > 0 ? <p className={listStyles.footer}>{CUSTOMERS_LIST.footer(rows.length)}</p> : null)}
      bulk={{ ...CUSTOMERS_BULK, offered: canBulk, maxMembers: bulkMaxIds(), run: (mode) => bulkRun(caller, mode, 'ListCustomers'), firstColumn: (c) => `${c.code} — ${c.name}` }}
      denied={<CustomersDenied />}
    />
  );
}
