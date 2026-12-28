'use client';

import Link from 'next/link';
import { useId } from 'react';
import { TableScroll } from '@/components/ui/TableScroll';
import { OVERVIEW } from '@/copy/overview';
import type { ReorderSuggestion } from '@/lib/api/overview';
import { renderMoney } from '@/lib/format/money';
import { renderQuantity } from '@/lib/format/quantity';
import { suggestsNothing } from '@/lib/overview/orderable';
import listStyles from '../Lists.module.css';
import styles from './Overview.module.css';

// The items behind Overview's number (overview-o2-build-brief.md §8): read-only, in the served order (SKU, then id), with no
// total. Every figure is the server's string, rendered; nothing is computed here. The view renders the heading, which names
// the table and its box, and passes only what this viewer may do, never permission codes.

export interface SuggestionRights {
  readonly canOpenItem: boolean;
  readonly canOpenSupplier: boolean;
  readonly canEditItem: boolean;
}

export function SuggestionsTable({ rows, listHeadingId, canOpenItem, canOpenSupplier, canEditItem }: SuggestionRights & { rows: readonly ReorderSuggestion[]; listHeadingId: string }) {
  const suggestedHint = useId();
  const columnsHint = useId();
  return (
    <>
      <p id={suggestedHint} className={listStyles.muted}>
        {OVERVIEW.suggestedHint}
      </p>
      <p id={columnsHint} className={listStyles.muted}>
        {OVERVIEW.columnsHint}
      </p>
      <TableScroll labelledBy={listHeadingId} stack="tablet">
        <table className={listStyles.table} aria-labelledby={listHeadingId}>
          <thead>
            <tr>
              <th scope="col">{OVERVIEW.item}</th>
              <th scope="col" data-number>{OVERVIEW.onHand}</th>
              <th scope="col" data-number>{OVERVIEW.onOrder}</th>
              <th scope="col" data-number>{OVERVIEW.reorderPoint}</th>
              <th scope="col" aria-describedby={columnsHint} data-number>
                {OVERVIEW.reorderQuantity}
              </th>
              <th scope="col" aria-describedby={suggestedHint} data-number>
                {OVERVIEW.suggestedQuantity}
              </th>
              <th scope="col">{OVERVIEW.unit}</th>
              <th scope="col">{OVERVIEW.preferredSupplier}</th>
              <th scope="col" aria-describedby={columnsHint} data-number>
                {OVERVIEW.leadTime}
              </th>
              <th scope="col" data-number>{OVERVIEW.unitCost}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const item = OVERVIEW.itemCell(r.inventory_item.sku, r.inventory_item.name);
              const supplier = r.preferred_supplier;
              const noTerms = supplier === null ? OVERVIEW.noSupplierTerms : OVERVIEW.notInCatalogue;
              return (
                <tr key={r.id}>
                  <td data-label={OVERVIEW.item}>
                    <span className={styles.wide}>{canOpenItem ? <Link href={`/items/${r.inventory_item.id}`}>{item}</Link> : item}</span>
                  </td>
                  <td data-number data-label={OVERVIEW.onHand}>{renderQuantity(r.qty_on_hand_total)}</td>
                  <td data-number data-label={OVERVIEW.onOrder}>{renderQuantity(r.qty_on_order)}</td>
                  <td data-number data-label={OVERVIEW.reorderPoint}>{renderQuantity(r.reorder_point)}</td>
                  <td data-number data-label={OVERVIEW.reorderQuantity}>{renderQuantity(r.reorder_quantity)}</td>
                  <td data-number data-label={OVERVIEW.suggestedQuantity}>
                    {renderQuantity(r.suggested_quantity)}
                    {suggestsNothing(r) ? (
                      <div className={listStyles.muted}>
                        {OVERVIEW.zeroSuggested}
                        {canEditItem ? ` ${OVERVIEW.zeroSuggestedEdit}` : null}
                      </div>
                    ) : null}
                  </td>
                  <td data-label={OVERVIEW.unit}>{r.unit_of_measure_code}</td>
                  <td data-label={OVERVIEW.preferredSupplier}>
                    {supplier === null ? OVERVIEW.noSupplier : <span className={styles.wide}>{canOpenSupplier ? <Link href={`/suppliers/${supplier.id}`}>{supplier.name}</Link> : supplier.name}</span>}
                  </td>
                  <td data-number data-label={OVERVIEW.leadTime}>{r.lead_time_days === null ? noTerms : OVERVIEW.days(r.lead_time_days)}</td>
                  <td data-number data-label={OVERVIEW.unitCost}>{r.unit_cost === null || r.currency_code === null ? noTerms : renderMoney(r.unit_cost, r.currency_code)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableScroll>
    </>
  );
}
