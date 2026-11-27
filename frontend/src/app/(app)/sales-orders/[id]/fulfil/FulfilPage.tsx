'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { FULFIL } from '@/copy/sales';
import type { PickList } from '@/lib/api/sales';
import { isRecordId } from '@/lib/bff/paths';
import { gateCode } from '@/lib/bff/surface';
import type { ItemUnits } from '@/lib/sales/load';
import { isShippable } from '@/lib/sales/results';
import { peekArrivalTarget, takeArrivalTarget, type ArrivalTarget } from '../../../arrivalTarget';
import listStyles from '../../../Lists.module.css';
import { OnHandNote, PickListHeader, ReadOnlyLines, StatusLine } from './PickListParts';
import { ShipPage } from './ShipPage';

// The pick list (sales-plan.md Revision 1c §1c-5 item 5; UX `FULFIL`; b4-architecture.md Revision 14 R14-1, R14-3, R14-4,
// R14-6). Owner ruling R1: each location shows its ON-HAND figure, never a figure of what is free to promise (the pieces
// are in `PickListParts.tsx`). Sales S-1b: the server's ONE boolean `canShip` (SEC C-1c, s1b F-2: computed from the
// served gates, never from codes here) chooses the Ship page (`ShipPage.tsx`, which shows the form only while the order
// can be shipped from, R1-1) or the read-only page. A read-only viewer of an order that could be shipped from is told
// which permission shipping needs (key 19's S-1b form).
//
// The back link (R14-3): the page captures its arrival target ONCE, in a lazy state initializer that only peeks
// (idempotent under StrictMode and a discarded render), and takes it in a ref-guarded effect. The page builds every href
// and label itself from the target's KIND and the server's booleans; a target is used only if its page is built and the
// viewer passes its gate set (each `can…`). Otherwise D-5's fallback, in order: the order → the queue → the fulfilments
// list → none. A hard load has no carrier on either side, so the server and the client both render the fallback.

interface BackProps {
  canOrder: boolean;
  canQueue: boolean;
  canFulfilments: boolean;
  canShipment: boolean;
}

/** The back link's href and label for a target, or null when that target may not render (R14-3 "Built and allowed"). */
function linkFor(target: ArrivalTarget, orderId: string, orderNumber: string, p: BackProps): { href: string; label: string } | null {
  if (target.kind === 'queue') {
    if (!p.canQueue) return null;
    const w = target.warehouseId;
    return { href: w !== undefined && isRecordId(w) ? `/pick-queue?warehouse_id=${w}` : '/pick-queue', label: FULFIL.backToQueue };
  }
  if (target.kind === 'order') return p.canOrder ? { href: `/sales-orders/${orderId}`, label: FULFIL.backToOrder(orderNumber) } : null;
  if (target.kind === 'fulfilments') return p.canFulfilments ? { href: '/fulfilments', label: FULFIL.backToFulfilments } : null;
  return p.canShipment && isRecordId(target.id) ? { href: `/fulfilments/${target.id}`, label: FULFIL.backToShipment } : null;
}

/** D-5's fallback, every step built and allowed: the order → the queue → the fulfilments list → none. */
const FALLBACK: readonly ArrivalTarget[] = [{ kind: 'order' }, { kind: 'queue' }, { kind: 'fulfilments' }];

export function backLinkFor(target: ArrivalTarget | null, orderId: string, orderNumber: string, p: BackProps): { href: string; label: string } | null {
  if (target !== null) {
    const own = linkFor(target, orderId, orderNumber, p);
    if (own !== null) return own;
  }
  for (const step of FALLBACK) {
    const l = linkFor(step, orderId, orderNumber, p);
    if (l !== null) return l;
  }
  return null;
}

/** The read-only page (S-1a), for a viewer the server does not let ship. */
function ReadOnlyPickList({ list, units, back }: { list: PickList; units: ItemUnits; back: ReactNode }) {
  const code = gateCode('CreateFulfilment');
  const label = (code !== null ? PERMISSION_LABELS[code]?.label : undefined) ?? '';
  return (
    <section className={listStyles.page}>
      {back}
      <header className={listStyles.header}>
        <h1 tabIndex={-1}>{FULFIL.heading(list.order_number)}</h1>
      </header>
      <PickListHeader list={list} />
      {isShippable(list.status) ? (
        <p className={listStyles.muted}>
          {FULFIL.cannotShipBefore}
          <em>{label}</em>
          {FULFIL.cannotShipAfter}
        </p>
      ) : null}
      <StatusLine list={list} />
      <ReadOnlyLines list={list} units={units} />
      <OnHandNote list={list} />
    </section>
  );
}

export function FulfilPage({ list, units, canShip, canOrder, canQueue, canFulfilments, canShipment }: { list: PickList; units: ItemUnits; canShip: boolean } & BackProps) {
  const href = `/sales-orders/${list.id}/fulfil`;
  const [target] = useState(() => peekArrivalTarget(href));
  const consumed = useRef(false);
  useEffect(() => {
    if (!consumed.current) {
      consumed.current = true;
      takeArrivalTarget(href);
    }
  }, [href]);
  const back = backLinkFor(target, list.id, list.order_number, { canOrder, canQueue, canFulfilments, canShipment });
  const backLink =
    back !== null ? (
      <p>
        <Link href={back.href}>{back.label}</Link>
      </p>
    ) : null;
  return canShip ? <ShipPage initial={list} units={units} back={backLink} /> : <ReadOnlyPickList list={list} units={units} back={backLink} />;
}
