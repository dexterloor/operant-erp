'use client';

import type { ReactNode } from 'react';
import { Chip, type ChipTone } from '@/components/ui/Chip';
import { SpokenQuantity } from '@/components/ui/SpokenQuantity';
import { StatusChip } from '@/components/ui/StatusChip';
import { TableScroll } from '@/components/ui/TableScroll';
import { PERSON, USERS_LIST } from '@/copy/people';
import { CHECKLIST } from '@/copy/permissionLabels';
import { WAITING } from '@/copy/roles';
import { renderSignedQuantity } from '@/lib/format/quantity';
import { statusChip } from '@/styles/tokens';
import listStyles from '@/app/(app)/Lists.module.css';
import stockStyles from '@/app/(app)/stock/Stock.module.css';
import { FIXTURE_ONLY } from './fixtures/people';
import { STOCK_ROWS } from './fixtures/stock';
import styles from './ComponentPreview.module.css';

/** Every status word of a record page, in its colour. */
const STATUSES: readonly { name: string; of: typeof statusChip.purchase_order | typeof statusChip.sales_order | typeof statusChip.invoice | typeof statusChip.sales_return }[] = [
  { name: 'Purchase orders', of: statusChip.purchase_order },
  { name: 'Sales orders', of: statusChip.sales_order },
  { name: 'Invoices', of: statusChip.invoice },
  { name: 'Returns', of: statusChip.sales_return },
];
/** The other words the app puts in a chip, in the colour they have there. */
const OTHERS: readonly { of: string; words: readonly string[]; tone?: ChipTone }[] = [
  { of: 'People and roles', words: [PERSON.deletedChip, USERS_LIST.switchedOff, CHECKLIST.builtInChip] },
  { of: 'Role proposals', words: [WAITING.expiredChip], tone: 'warning' },
];

const Place = ({ row }: { row: (typeof STOCK_ROWS)[number] }) => (
  <>
    {row.place}
    {row.badge === undefined ? null : (
      <>
        {' '}
        <span className={stockStyles.badge}>{row.badge}</span>
      </>
    )}
  </>
);
const head = (names: readonly string[]): ReactNode => (
  <thead>
    <tr>
      {names.map((n) => (
        <th key={n} scope="col" data-number={n === 'On hand' || n === 'Last change' || undefined}>
          {n}
        </th>
      ))}
    </tr>
  </thead>
);

/** The list table in its three forms, with quantities, changes and badges; then the status chips. */
export function TablePreview() {
  return (
    <section className={styles.section} aria-labelledby="pv-tables" data-fixture={FIXTURE_ONLY}>
      <h2 id="pv-tables">Tables, quantities and statuses</h2>

      <h3 id="pv-table-fits">A table that fits</h3>
      <TableScroll labelledBy="pv-table-fits">
        <table className={listStyles.table} aria-labelledby="pv-table-fits">
          {head(['Location', 'On hand', 'Last change'])}
          <tbody>
            {STOCK_ROWS.map((r) => (
              <tr key={r.place}>
                <td>
                  <Place row={r} />
                </td>
                <td data-number>
                  <SpokenQuantity served={r.held} unit={r.unit} />
                </td>
                <td data-number>{renderSignedQuantity(r.change)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>

      <h3 id="pv-table-slides">A table that slides</h3>
      <p className={styles.muted}>Wider than the page: it slides inside its own box, which can then be reached with Tab.</p>
      <TableScroll labelledBy="pv-table-slides">
        <table className={`${listStyles.table} ${styles.wide}`} aria-labelledby="pv-table-slides">
          {head(['Location', 'On hand', 'Last change', 'Item', 'Warehouse', 'Unit'])}
          <tbody>
            {STOCK_ROWS.map((r) => (
              <tr key={r.place}>
                <td>
                  <Place row={r} />
                </td>
                <td data-number>
                  <SpokenQuantity served={r.held} unit={r.unit} />
                </td>
                <td data-number>{renderSignedQuantity(r.change)}</td>
                <td>Sample item</td>
                <td>Sample warehouse</td>
                <td>{r.unit}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>

      <h3 id="pv-table-stacks">A table that stacks on a phone</h3>
      <p className={styles.muted}>At 640 px or less, each row becomes a block, its cells labelled by their column.</p>
      <TableScroll labelledBy="pv-table-stacks" stack="phone">
        <table className={listStyles.table} aria-labelledby="pv-table-stacks">
          {head(['Location', 'On hand', 'Last change'])}
          <tbody>
            {STOCK_ROWS.map((r) => (
              <tr key={r.place}>
                <td>
                  <Place row={r} />
                </td>
                <td data-number data-label="On hand">
                  <SpokenQuantity served={r.held} unit={r.unit} />
                </td>
                <td data-number data-label="Last change">{renderSignedQuantity(r.change)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>

      <h3>Status chips</h3>
      {STATUSES.map(({ name, of }) => (
        <div key={name} className={styles.row}>
          <span className={styles.muted}>{name}</span>
          {Object.entries(of).map(([status, { label }]) => (
            <StatusChip key={status} of={of} status={status}>
              {label}
            </StatusChip>
          ))}
        </div>
      ))}
      {OTHERS.map(({ of, words, tone }) => (
        <div key={of} className={styles.row}>
          <span className={styles.muted}>{of}</span>
          {words.map((w) => (
            <Chip key={w} tone={tone}>
              {w}
            </Chip>
          ))}
        </div>
      ))}
    </section>
  );
}
