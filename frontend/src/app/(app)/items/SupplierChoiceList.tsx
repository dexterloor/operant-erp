'use client';

import { Button } from '@/components/ui/Button';
import { ITEM_FORBIDDEN, ITEM_SUPPLIER_CHOICES } from '@/copy/items';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { gateCode } from '@/lib/bff/surface';
import { loadSupplierChoices, type ItemSupplierChoice, type ItemSupplierChoicesLoad } from '@/lib/items/load';
import { ArchivableList, type Column, type EmptyState, type Paging } from '../ArchivableList';

const HEADING_ID = 'item-supplier-choices-heading';

/**
 * The live suppliers an item's preferred supplier is chosen from, shown inside the item page's dialog. Its first page is the
 * answer the dialog opened on, whatever it was: rows, a failure with Retry, or the permission the viewer has lost.
 */
export function SupplierChoiceList({ initial, onChoose }: { initial: ItemSupplierChoicesLoad; onChoose: (s: ItemSupplierChoice) => void }) {
  const columns = (): Column<ItemSupplierChoice>[] => [
    { header: ITEM_SUPPLIER_CHOICES.code, cell: (s) => s.code },
    { header: ITEM_SUPPLIER_CHOICES.name, cell: (s) => s.name },
    { header: ITEM_SUPPLIER_CHOICES.currency, cell: (s) => s.currency_code },
    {
      header: ITEM_SUPPLIER_CHOICES.choose,
      cell: (s) => (
        <Button size="sm" aria-label={ITEM_SUPPLIER_CHOICES.chooseSupplier(s.code)} onClick={() => onChoose(s)}>
          {ITEM_SUPPLIER_CHOICES.choose}
        </Button>
      ),
    },
  ];
  const empty: EmptyState = ({ q, tenantHasRows, clearSearch }) =>
    q !== ''
      ? {
          heading: ITEM_SUPPLIER_CHOICES.noMatch(q),
          actions: (
            <Button size="sm" onClick={clearSearch}>
              {ITEM_SUPPLIER_CHOICES.clearSearch}
            </Button>
          ),
        }
      : { heading: tenantHasRows === true ? ITEM_SUPPLIER_CHOICES.allArchived : ITEM_SUPPLIER_CHOICES.noneYet };
  const paging: Paging<ItemSupplierChoice> = {
    pager: () => ITEM_SUPPLIER_CHOICES.pager,
    noMore: () => ITEM_SUPPLIER_CHOICES.noMore,
    pageShown: (rows, q) => {
      const sentence = ITEM_SUPPLIER_CHOICES.pageShown(rows.length, rows[0]!.name, rows[rows.length - 1]!.name);
      return q !== '' ? `${sentence} ${ITEM_SUPPLIER_CHOICES.searched(q)}` : sentence;
    },
  };
  const viewCode = gateCode('ListSuppliers');
  return (
    <ArchivableList<ItemSupplierChoice>
      paging={paging}
      initial={initial}
      load={(read, _archived, page, signal) => loadSupplierChoices(read, page, signal)}
      columns={columns}
      copy={{ heading: null, archived: '', loadFailed: ITEM_SUPPLIER_CHOICES.loadFailed, shown: (n, q) => ITEM_SUPPLIER_CHOICES.shown(n, q) }}
      headingId={HEADING_ID}
      header={() => (
        <h3 id={HEADING_ID} tabIndex={-1}>
          {ITEM_SUPPLIER_CHOICES.heading}
        </h3>
      )}
      search={{ label: ITEM_SUPPLIER_CHOICES.search, placeholder: ITEM_SUPPLIER_CHOICES.placeholder, hint: ITEM_SUPPLIER_CHOICES.hint }}
      notice={() => <p>{ITEM_SUPPLIER_CHOICES.archivedNote}</p>}
      empty={empty}
      archivedView={{ order: 'as-served', caption: '', rows: 'plain' }}
      denied={
        <p>
          {ITEM_FORBIDDEN.before}
          <em>{(viewCode !== null ? PERMISSION_LABELS[viewCode]?.label : undefined) ?? ''}</em>
          {ITEM_FORBIDDEN.after}
        </p>
      }
    />
  );
}
