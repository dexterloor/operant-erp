'use client';

import Link from 'next/link';
import type { ReactNode, Ref } from 'react';
import { SpokenQuantity } from '@/components/ui/SpokenQuantity';
import { ASK, ASK_LINKS, ASK_ROW } from '@/copy/ask';
import { OVERVIEW } from '@/copy/overview';
import { statusLabel } from '@/copy/purchasing';
import { SALES_ORDER_LINES, salesStatusLabel } from '@/copy/sales';
import type { AskPurchaseRow, AskReorderRow, AskSalesRow, AskStockRow } from '@/lib/api/ask';
import { ASK_PAGES } from '@/lib/ask/links';
import type { AskPart, AskRows } from '@/lib/ask/results';
import { formatDateTime, formatDay } from '@/lib/format/dates';
import { suggestsNothing } from '@/lib/overview/orderable';
import styles from './Ask.module.css';

/**
 * A link out of the panel. `onLeave` closes the panel before the browser moves, and only when this tab is the one that moves: a
 * press that opens a new tab leaves the answer on screen.
 */
export function AskPageLink({ href, onLeave, children }: { href: string; onLeave: () => void; children: ReactNode }) {
  return (
    <Link href={href} onNavigate={onLeave}>
      {children}
    </Link>
  );
}

/**
 * The question as it was sent, when it was answered, and each part in the server's order. The server's sentences are plain text,
 * never edited: they can hold what people typed and stored, so each one sets its own direction.
 */
export function AskAnswer({ question, at, parts, timeZone, headingRef, onLeave }: { question: string; at: string; parts: readonly AskPart[]; timeZone: string; headingRef: Ref<HTMLHeadingElement>; onLeave: () => void }) {
  return (
    <section className={styles.answer}>
      <h3 ref={headingRef} tabIndex={-1} dir="auto">
        {question}
      </h3>
      <p className={styles.small}>{ASK.answered(formatDateTime(at, timeZone))}</p>
      {parts.map((part, i) => (
        // Parts have no id, and an answer's parts never change.
        <div key={i} className={styles.part}>
          <p dir="auto" className={styles.said}>
            {part.answer}
          </p>
          {part.readAs === null ? null : (
            <p dir="auto" className={styles.small}>
              {part.readAs}
            </p>
          )}
          {part.note === null ? null : <p dir="auto">{part.note}</p>}
          {part.rows === null ? null : <Rows of={part.rows} />}
          {part.link === null ? null : (
            <p>
              <AskPageLink href={ASK_PAGES[part.link]} onLeave={onLeave}>
                {ASK_LINKS[part.link]}
              </AskPageLink>
            </p>
          )}
        </div>
      ))}
    </section>
  );
}

/** Rows have no id, and an answer's rows never change. */
function rowsOf(of: AskRows): ReactNode {
  switch (of.topic) {
    case 'items_to_reorder':
      return of.rows.map((row, i) => <ReorderRow key={i} row={row} />);
    case 'item_stock':
      return of.rows.map((row, i) => <StockRow key={i} row={row} />);
    case 'purchases_on_the_way':
      return of.rows.map((row, i) => <PurchaseRow key={i} row={row} />);
    case 'sales_to_ship':
      return of.rows.map((row, i) => <SalesRow key={i} row={row} />);
  }
}

const Rows = ({ of }: { of: AskRows }) => <ul className={styles.rows}>{rowsOf(of)}</ul>;

/** A stored name can hold marks that reorder the text beside it, a figure included; `<bdi>` keeps them inside. */
function CodeAndName({ code, name }: { code: string; name: string }) {
  return (
    <>
      <bdi>{code}</bdi>
      {ASK_ROW.between}
      <bdi>{name}</bdi>
    </>
  );
}

function Value({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.value}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function ReorderRow({ row }: { row: AskReorderRow }) {
  const unit = row.unit_of_measure_code;
  return (
    <li className={styles.row}>
      <p className={styles.what}>
        <CodeAndName code={row.sku} name={row.item_name} />
      </p>
      <dl className={styles.values}>
        <Value label={OVERVIEW.suggestedQuantity}>
          <SpokenQuantity served={row.suggested_quantity} unit={unit} />
          {suggestsNothing(row) ? <span className={styles.why}>{OVERVIEW.zeroSuggested}</span> : null}
        </Value>
        <Value label={ASK_ROW.onHand}>
          <SpokenQuantity served={row.qty_on_hand_total} unit={unit} />
        </Value>
        <Value label={OVERVIEW.onOrder}>
          <SpokenQuantity served={row.qty_on_order} unit={unit} />
        </Value>
        <Value label={OVERVIEW.reorderPoint}>
          <SpokenQuantity served={row.reorder_point} unit={unit} />
        </Value>
        <Value label={OVERVIEW.preferredSupplier}>{row.preferred_supplier === null ? OVERVIEW.noSupplier : <bdi>{row.preferred_supplier}</bdi>}</Value>
      </dl>
    </li>
  );
}

/** Several rows can be of one item, so the warehouse comes first of the values. */
function StockRow({ row }: { row: AskStockRow }) {
  return (
    <li className={styles.row}>
      <p className={styles.what}>
        <CodeAndName code={row.sku} name={row.item_name} />
      </p>
      <dl className={styles.values}>
        {row.warehouse === null ? null : (
          <Value label={ASK_ROW.warehouse}>
            <bdi>{row.warehouse}</bdi>
          </Value>
        )}
        <Value label={ASK_ROW.allOnHand}>
          <SpokenQuantity served={row.qty_on_hand} unit={row.unit_of_measure_code} />
        </Value>
      </dl>
    </li>
  );
}

function PurchaseRow({ row }: { row: AskPurchaseRow }) {
  return (
    <li className={styles.row}>
      <p className={styles.what}>{row.order_number}</p>
      <p>
        <CodeAndName code={row.sku} name={row.item_name} />
      </p>
      <dl className={styles.values}>
        <Value label={ASK_ROW.stillToCome}>
          <SpokenQuantity served={row.quantity_outstanding} unit={row.unit_of_measure_code} />
        </Value>
        <Value label={ASK_ROW.expected}>{row.expected_day === null ? ASK_ROW.noExpectedDay : formatDay(row.expected_day)}</Value>
        {row.days_late === null || row.days_late === 0 ? null : <Value label={ASK_ROW.late}>{ASK_ROW.daysLate(row.days_late)}</Value>}
        {/* The part's note says why there is no supplier. */}
        {row.supplier === null ? null : (
          <Value label={ASK_ROW.supplier}>
            <bdi>{row.supplier}</bdi>
          </Value>
        )}
        <Value label={ASK_ROW.warehouse}>
          <bdi>{row.warehouse}</bdi>
        </Value>
        <Value label={ASK_ROW.status}>{statusLabel(row.status)}</Value>
      </dl>
    </li>
  );
}

function SalesRow({ row }: { row: AskSalesRow }) {
  return (
    <li className={styles.row}>
      <p className={styles.what}>{row.order_number}</p>
      <p>
        <CodeAndName code={row.sku} name={row.item_name} />
      </p>
      <dl className={styles.values}>
        <Value label={SALES_ORDER_LINES.stillToShip}>
          <SpokenQuantity served={row.quantity_outstanding} unit={row.unit_of_measure_code} />
        </Value>
        {/* The part's note says why there is no customer. */}
        {row.customer_code === null || row.customer === null ? null : (
          <Value label={ASK_ROW.customer}>
            <CodeAndName code={row.customer_code} name={row.customer} />
          </Value>
        )}
        <Value label={ASK_ROW.warehouse}>
          <bdi>{row.warehouse}</bdi>
        </Value>
        <Value label={ASK_ROW.status}>{salesStatusLabel(row.status)}</Value>
      </dl>
    </li>
  );
}
