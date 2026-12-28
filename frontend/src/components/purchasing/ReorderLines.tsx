'use client';

import { Fragment, useId, type ReactNode, type RefObject } from 'react';
import Link from 'next/link';
import { CircleAlert } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { SpokenQuantity } from '@/components/ui/SpokenQuantity';
import { TableScroll } from '@/components/ui/TableScroll';
import { REORDER_ORDER } from '@/copy/purchasing';
import { renderMoney } from '@/lib/format/money';
import { renderQuantity } from '@/lib/format/quantity';
import type { DraftReference } from '@/lib/purchasing/load';
import styles from './Purchasing.module.css';

/** One suggested item, as served; the figures are strings and are only rendered. */
export interface ReorderLine {
  readonly itemId: string;
  readonly sku: string;
  readonly name: string;
  readonly unit: string;
  readonly onHand: string;
  readonly onOrder: string;
  readonly reorderPoint: string;
  readonly suggested: string;
  readonly unitCost: string;
  readonly currency: string;
}

export interface ReorderLinesProps {
  lines: readonly ReorderLine[];
  ticked: ReadonlySet<string>;
  onTick: (itemId: string, next: boolean) => void;
  onSelectAll: () => void;
  onClearAll: () => void;
  /** While the drafts are checked or the order is being sent: ticks can't change. */
  locked: boolean;
  checking: boolean;
  /** The drafts each item is already on. */
  onDrafts: ReadonlyMap<string, readonly DraftReference[]>;
  /** The last answer's sentence about an item that was sent. */
  errors: ReadonlyMap<string, string>;
  /** What stops the order, and the item whose checkbox takes focus for it. */
  problem: { readonly sentence: string; readonly itemId: string } | null;
  /** What couldn't be checked, with its link; above the items. */
  note: ReactNode;
  /** The person may change a draft's lines. */
  canEditLines: boolean;
  /** Each item's checkbox, for the page's focus moves. */
  boxes: RefObject<Map<string, HTMLInputElement>>;
}

/**
 * The items of an order started from the reorder suggestions, props-only: tick or untick, never edit. An item already on a draft
 * says so and names the draft; its checkbox is described by that, and by the refusal it was given, if any.
 */
export function ReorderLines({ lines, ticked, onTick, onSelectAll, onClearAll, locked, checking, onDrafts, errors, problem, note, canEditLines, boxes }: ReorderLinesProps) {
  const id = useId();
  const legendId = `${id}-legend`;
  const problemId = `${id}-problem`;
  const checkingId = `${id}-checking`;
  const anyOnDraft = lines.some((l) => onDrafts.has(l.itemId));
  return (
    <fieldset className={styles.items}>
      <legend id={legendId}>{REORDER_ORDER.items}</legend>
      {checking ? <p id={checkingId} className={styles.muted}>{REORDER_ORDER.checking}</p> : null}
      {note}
      {canEditLines ? <p className={styles.muted}>{REORDER_ORDER.editLater}</p> : null}
      <div className={styles.tickAll}>
        <Button size="sm" unavailableReasonId={checking ? checkingId : undefined} onClick={locked ? undefined : onSelectAll}>
          {anyOnDraft ? REORDER_ORDER.selectAllNotOnDraft : REORDER_ORDER.selectAll}
        </Button>
        <Button size="sm" unavailableReasonId={checking ? checkingId : undefined} onClick={locked ? undefined : onClearAll}>
          {REORDER_ORDER.clearAll}
        </Button>
        <span className={styles.hint}>{REORDER_ORDER.itemsTicked(lines.filter((l) => ticked.has(l.itemId)).length, lines.length)}</span>
      </div>
      {problem !== null ? (
        <p id={problemId} className={styles.error}>
          <CircleAlert aria-hidden="true" width={16} height={16} strokeWidth={1.5} />
          <span>{problem.sentence}</span>
        </p>
      ) : null}
      <TableScroll labelledBy={legendId} stack="tablet">
        <table className={styles.itemsTable} aria-labelledby={legendId}>
          <thead>
            <tr>
              <th scope="col">{REORDER_ORDER.order}</th>
              <th scope="col">{REORDER_ORDER.item}</th>
              <th scope="col" data-number>{REORDER_ORDER.onHand}</th>
              <th scope="col" data-number>{REORDER_ORDER.onOrder}</th>
              <th scope="col" data-number>{REORDER_ORDER.reorderPoint}</th>
              <th scope="col" data-number>{REORDER_ORDER.suggestedQuantity}</th>
              <th scope="col" data-number>{REORDER_ORDER.unitCost}</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => {
              const drafts = onDrafts.get(l.itemId) ?? [];
              const error = errors.get(l.itemId) ?? '';
              const draftId = `${id}-${l.itemId}-draft`;
              const errorId = `${id}-${l.itemId}-error`;
              const describedBy = [problem?.itemId === l.itemId ? problemId : null, drafts.length > 0 ? draftId : null, error !== '' ? errorId : null].filter(Boolean).join(' ');
              return (
                <tr key={l.itemId}>
                  <td data-label={REORDER_ORDER.order}>
                    <Checkbox
                      ref={(box) => {
                        if (box === null) boxes.current.delete(l.itemId);
                        else boxes.current.set(l.itemId, box);
                      }}
                      label={REORDER_ORDER.tick(l.sku)}
                      hideLabel
                      checked={ticked.has(l.itemId)}
                      onCheckedChange={(next) => onTick(l.itemId, next)}
                      unavailable={locked}
                      describedBy={describedBy}
                      aria-invalid={error !== '' || undefined}
                    />
                  </td>
                  <td data-label={REORDER_ORDER.item}>
                    {REORDER_ORDER.itemCell(l.sku, l.name)}
                    {drafts.length > 0 ? (
                      <div id={draftId} className={styles.muted}>
                        {REORDER_ORDER.alreadyOnDraft}{' '}
                        {drafts.map((d, i) => (
                          <Fragment key={d.id}>
                            {i > 0 ? ', ' : null}
                            <Link href={`/purchase-orders/${d.id}`}>{d.order_number}</Link>
                          </Fragment>
                        ))}
                      </div>
                    ) : null}
                    {error !== '' ? (
                      <div id={errorId} className={styles.error}>
                        <CircleAlert aria-hidden="true" width={16} height={16} strokeWidth={1.5} />
                        <span>{error}</span>
                      </div>
                    ) : null}
                  </td>
                  <td data-number data-label={REORDER_ORDER.onHand}>{renderQuantity(l.onHand)}</td>
                  <td data-number data-label={REORDER_ORDER.onOrder}>{renderQuantity(l.onOrder)}</td>
                  <td data-number data-label={REORDER_ORDER.reorderPoint}>{renderQuantity(l.reorderPoint)}</td>
                  <td data-number data-label={REORDER_ORDER.suggestedQuantity}>
                    <SpokenQuantity served={l.suggested} unit={l.unit} />
                  </td>
                  <td data-number data-label={REORDER_ORDER.unitCost}>{renderMoney(l.unitCost, l.currency)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableScroll>
    </fieldset>
  );
}
