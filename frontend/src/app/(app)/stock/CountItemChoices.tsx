'use client';

import { Button } from '@/components/ui/Button';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { STOCK_COUNT_ITEM_CHOICES } from '@/copy/stock';
import { unitLabel } from '@/copy/units';
import { loadStockItemChoices, type StockItemChoice, type StockItemChoicesLoad } from '@/lib/stock/load';
import { ArchivableList, type Column, type EmptyState, type Paging } from '../ArchivableList';

// Stock ST-3b (stock-st3-design.md §8; UX `stock-st3-ux-copy.md` §4.1): the item choice for "Count another item in this
// location", the sales `ItemChoiceList` shape over `loadStockItemChoices`. Props only: the permission the list needs comes
// in as a code (a client `/stock` file names no gate, R12-4), and what is on record here comes from the page's own rows,
// which are the whole set for the location, so "none on record here" is known, not guessed.

export interface CountItemChoicesProps {
  /** The first page, read when Count another item was pressed. */
  readonly initial: StockItemChoicesLoad;
  readonly onChoose: (item: StockItemChoice) => void;
  readonly headingId: string;
  /** Each item with a row in this location, by id: its figure as rendered. */
  readonly onRecordHere: ReadonlyMap<string, string>;
  /** ListItems' permission code, for the lost-permission sentence; null when the contract names none. */
  readonly permission: string | null;
}

/** The paged list core over live items only (no Archived control): SKU · Name · Unit · Here · **Choose**. */
export function CountItemChoices({ initial, onChoose, headingId, onRecordHere, permission }: CountItemChoicesProps) {
  const C = STOCK_COUNT_ITEM_CHOICES;
  const columns = (): Column<StockItemChoice>[] => [
    { header: C.sku, cell: (i) => i.sku },
    { header: C.name, cell: (i) => i.name },
    { header: C.unit, cell: (i) => unitLabel(i.unit_of_measure_code) },
    { header: C.here, cell: (i) => (onRecordHere.has(i.id) ? C.alreadyHere(onRecordHere.get(i.id)!) : C.notHere) },
    {
      header: C.choose,
      cell: (i) => (
        <Button size="sm" aria-label={C.chooseItem(i.sku)} onClick={() => onChoose(i)}>
          {C.choose}
        </Button>
      ),
    },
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
  return (
    <ArchivableList<StockItemChoice>
      paging={paging}
      initial={initial}
      load={(read, _archived, page, signal) => loadStockItemChoices(read, page, signal)}
      columns={columns}
      copy={{ heading: null, archived: '', loadFailed: C.loadFailed, shown: (n, q) => C.shown(n, q) }}
      headingId={headingId}
      header={() => (
        <h3 id={headingId} tabIndex={-1}>
          {C.heading}
        </h3>
      )}
      search={{ label: C.search, placeholder: C.placeholder, hint: C.hint }}
      notice={() => <p>{C.archivedNote}</p>}
      empty={empty}
      archivedView={{ order: 'as-served', caption: '', rows: 'plain' }}
      denied={
        <p>
          {C.forbidden.before}
          <em>{(permission !== null ? PERMISSION_LABELS[permission]?.label : undefined) ?? ''}</em>
          {C.forbidden.after}
        </p>
      }
    />
  );
}
