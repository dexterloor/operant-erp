'use client';

import Link from 'next/link';
import { useId } from 'react';
import { Button } from '@/components/ui/Button';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { STOCK_ITEMS, STOCK_LEVELS, STOCK_SCOPE } from '@/copy/stock';
import { unitLabel } from '@/copy/units';
import { loadStockItemChoices, type StockItemChoice, type StockItemChoicesLoad } from '@/lib/stock/load';
import { ArchivableList, type Column, type EmptyState, type Paging } from '../ArchivableList';
import listStyles from '../Lists.module.css';
import styles from './Stock.module.css';

// Stock on hand for a viewer who can't list locations: it starts from an item, not a warehouse. The `CountItemChoices` list
// shape over the same loader (live items, one page at a time), each item a link to its stock. It shows no stock and computes no
// gate: the page passes what the address was missing, and the code the items need.

export interface StockItemStepProps {
  /** The first page of items, read by the server page. */
  readonly initial: StockItemChoicesLoad;
  /** The address named no single place. */
  readonly badAddress: boolean;
  /** The address named a warehouse or a location: the codes this viewer lacks for it. Empty otherwise. */
  readonly missing: readonly string[];
  /** ListItems' permission code, for the lost-permission sentence; null when the contract names none. */
  readonly permission: string | null;
}

const C = STOCK_ITEMS;
const labelOf = (code: string) => PERMISSION_LABELS[code]?.label ?? code;

const columns = (): Column<StockItemChoice>[] => [
  { header: C.sku, cell: (i) => <Link href={`/stock?inventory_item_id=${i.id}`}>{i.sku}</Link> },
  { header: C.name, cell: (i) => i.name },
  { header: C.unit, cell: (i) => unitLabel(i.unit_of_measure_code) },
];
const empty: EmptyState = ({ q, tenantHasRows, clearSearch }) =>
  q !== ''
    ? {
        heading: C.noMatch(q),
        actions: (
          <Button size="sm" onClick={clearSearch}>
            {C.clearSearch}
          </Button>
        ),
      }
    : { heading: tenantHasRows === true ? C.allArchived : C.noneYet };
const paging: Paging<StockItemChoice> = {
  pager: () => C.pager,
  noMore: () => C.noMore,
  pageShown: (rows, q) => {
    const sentence = C.pageShown(rows.length, rows[0]!.sku, rows[rows.length - 1]!.sku);
    return q !== '' ? `${sentence} ${C.searched(q)}` : sentence;
  },
};

export function StockItemStep({ initial, badAddress, missing, permission }: StockItemStepProps) {
  const headingId = useId();
  return (
    <section className={listStyles.page}>
      <header className={listStyles.header}>
        <h1 tabIndex={-1}>{STOCK_LEVELS.heading}</h1>
      </header>
      {badAddress ? <p className={styles.notice}>{STOCK_SCOPE.badAddressItems}</p> : null}
      {missing.length > 0 ? <p className={styles.notice}>{STOCK_SCOPE.locationNeeds(missing.map(labelOf))}</p> : null}
      <p>{STOCK_SCOPE.introItems}</p>
      <ArchivableList<StockItemChoice>
        paging={paging}
        initial={initial}
        load={(read, _archived, page, signal) => loadStockItemChoices(read, page, signal)}
        columns={columns}
        copy={{ heading: null, archived: '', loadFailed: C.loadFailed, shown: (n, q) => C.shown(n, q) }}
        headingId={headingId}
        header={() => (
          <h2 id={headingId} className={styles.step} tabIndex={-1}>
            {C.heading}
          </h2>
        )}
        search={{ label: C.search, placeholder: C.placeholder, hint: C.hint }}
        notice={() => <p>{C.archivedNote}</p>}
        empty={empty}
        denied={
          <p>
            {C.forbidden.before}
            <em>{permission !== null ? labelOf(permission) : ''}</em>
            {C.forbidden.after}
          </p>
        }
      />
    </section>
  );
}
