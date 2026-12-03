'use client';

import { Button } from '@/components/ui/Button';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { CUSTOMER_CHOICES, SALES_FORBIDDEN } from '@/copy/sales';
import type { SalesCustomerChoice } from '@/lib/api/sales';
import { gateCode } from '@/lib/bff/surface';
import { loadSalesCustomerChoices, type SalesCustomerChoicesLoad } from '@/lib/sales/orders';
import { ArchivableList, type Column, type EmptyState, type Paging } from '../ArchivableList';

// Sales S-3's customer choice list, moved here at S-4a (s4a-fe-lead-confirms.md F-2 G-8; F-6 Files: from
// `new/NewSalesOrderPage.tsx`) so the create page and the order page's header editor share one copy. It lives in the
// sales-orders folder root, beside SalesOrderStates.tsx (a component imports nothing from `app/`, so it cannot live in
// components/sales). Each page passes its own heading id.

/**
 * The customer choice list inside the dialog (key 47; the purchasing `SupplierChoiceList` shape): the paged list core over
 * `loadSalesCustomerChoices`, LIVE customers only — no Archived control, no view switch, no create (L-5) — under its own
 * heading (its id from the page: `headingId`, the core's focus target after a Retry, FE-R3 H-2), columns Code · Name ·
 * Currency · **Choose**, the archived note above the rows. Its first page is the open read's
 * answer, whatever its kind; a 403 → the lost-permission sentence naming ListCustomers' permission.
 */
export function CustomerChoiceList({ initial, onChoose, headingId }: { initial: SalesCustomerChoicesLoad; onChoose: (c: SalesCustomerChoice) => void; headingId: string }) {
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
      headingId={headingId}
      header={() => (
        <h3 id={headingId} tabIndex={-1}>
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
