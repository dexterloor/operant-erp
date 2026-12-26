'use client';

import Link from 'next/link';
import { useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Button } from '@/components/ui/Button';
import { OVERVIEW } from '@/copy/overview';
import type { ReorderSuggestion } from '@/lib/api/overview';
import { suppliersToOrderFrom } from '@/lib/overview/orderable';
import styles from './Overview.module.css';

// One link per supplier with something to order, above the suggestions. It opens a new purchase order with that supplier's items on
// it; the items are chosen there, so an order can't mix suppliers. Only the supplier's id goes in the address.

/** How many suppliers show before "Show all suppliers". */
const FIRST_SUPPLIERS = 5;

export function OrderLinks({ rows }: { rows: readonly ReorderSuggestion[] }) {
  const [all, setAll] = useState(false);
  const labelId = useId();
  const firstRevealed = useRef<HTMLAnchorElement>(null);
  const suppliers = suppliersToOrderFrom(rows);
  if (suppliers.length === 0) return null;
  const shown = all ? suppliers : suppliers.slice(0, FIRST_SUPPLIERS);
  // The button leaves with the press, so focus goes to the first link it revealed.
  const showAll = () => {
    flushSync(() => setAll(true));
    firstRevealed.current?.focus();
  };
  return (
    <div>
      <p id={labelId}>{OVERVIEW.orderFromLabel}</p>
      <ul className={styles.orderLinks} aria-labelledby={labelId}>
        {shown.map((s, i) => (
          <li key={s.id}>
            {/* Not read in advance: every page behind these links runs the reorder calculation. */}
            <Link ref={i === FIRST_SUPPLIERS ? firstRevealed : undefined} href={`/purchase-orders/new?reorder_from=${s.id}`} prefetch={false}>
              {OVERVIEW.orderFrom(s.name, s.items)}
            </Link>
          </li>
        ))}
      </ul>
      {suppliers.length > shown.length ? (
        <Button size="sm" onClick={showAll}>
          {OVERVIEW.showAllSuppliers}
        </Button>
      ) : null}
    </div>
  );
}
