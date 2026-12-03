'use client';

import { Button } from '@/components/ui/Button';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { SALES_FORBIDDEN, SALES_ITEM_CHOICES } from '@/copy/sales';
import { unitLabel } from '@/copy/units';
import type { SalesItemChoice } from '@/lib/api/sales';
import { gateCode } from '@/lib/bff/surface';
import { loadSalesItemChoices, type SalesItemChoicesLoad } from '@/lib/sales/orders';
import { ArchivableList, type Column, type EmptyState, type Paging } from '../ArchivableList';

// Sales S-4b1's item choice list (s4b-fe-lead-confirms.md Revision 1 — FINAL F-2 item 13; s4b-ux-copy.md key 56b), in the
// sales-orders folder root beside CustomerChoiceList (a component imports nothing from `app/`, so the Add row receives it
// as a render prop from the lines section).

/**
 * The item choice list inside Add line's dialog (the `CustomerChoiceList` shape): the paged list core over
 * `loadSalesItemChoices`, LIVE items only — no Archived control, no create, no price — under its own heading, columns SKU ·
 * Name · Unit (`unitLabel(code)`) · **Choose**, the archived note above the rows. Items already on the order are listed too
 * (the server allows the same item twice). Its first page is the open read's answer, whatever its kind; a 403 → the
 * lost-permission sentence naming ListItems' permission.
 */
export function ItemChoiceList({ initial, onChoose, headingId }: { initial: SalesItemChoicesLoad; onChoose: (item: SalesItemChoice) => void; headingId: string }) {
  const columns = (): Column<SalesItemChoice>[] => [
    { header: SALES_ITEM_CHOICES.sku, cell: (i) => i.sku },
    { header: SALES_ITEM_CHOICES.name, cell: (i) => i.name },
    { header: SALES_ITEM_CHOICES.unit, cell: (i) => unitLabel(i.unit_of_measure_code) },
    {
      header: SALES_ITEM_CHOICES.choose,
      cell: (i) => (
        <Button size="sm" aria-label={SALES_ITEM_CHOICES.chooseItem(i.sku)} onClick={() => onChoose(i)}>
          {SALES_ITEM_CHOICES.choose}
        </Button>
      ),
    },
  ];
  const empty: EmptyState = ({ q, tenantHasRows, clearSearch }) =>
    q !== ''
      ? {
          heading: SALES_ITEM_CHOICES.noMatch(q),
          actions: (
            <Button size="sm" onClick={clearSearch}>
              {SALES_ITEM_CHOICES.clearSearch}
            </Button>
          ),
        }
      : { heading: tenantHasRows === true ? SALES_ITEM_CHOICES.allArchived : SALES_ITEM_CHOICES.noneYet };
  const paging: Paging<SalesItemChoice> = {
    pager: () => SALES_ITEM_CHOICES.pager,
    noMore: () => SALES_ITEM_CHOICES.noMore,
    pageShown: (rows, q) => {
      const sentence = SALES_ITEM_CHOICES.pageShown(rows.length, rows[0]!.sku, rows[rows.length - 1]!.sku);
      return q !== '' ? `${sentence} ${SALES_ITEM_CHOICES.searched(q)}` : sentence;
    },
  };
  const viewCode = gateCode('ListItems');
  return (
    <ArchivableList<SalesItemChoice>
      paging={paging}
      initial={initial}
      load={(read, _archived, page, signal) => loadSalesItemChoices(read, page, signal)}
      columns={columns}
      copy={{ heading: null, archived: '', loadFailed: SALES_ITEM_CHOICES.loadFailed, shown: (n, q) => SALES_ITEM_CHOICES.shown(n, q) }}
      headingId={headingId}
      header={() => (
        <h3 id={headingId} tabIndex={-1}>
          {SALES_ITEM_CHOICES.heading}
        </h3>
      )}
      search={{ label: SALES_ITEM_CHOICES.search, placeholder: SALES_ITEM_CHOICES.placeholder, hint: SALES_ITEM_CHOICES.hint }}
      notice={() => <p>{SALES_ITEM_CHOICES.archivedNote}</p>}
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
