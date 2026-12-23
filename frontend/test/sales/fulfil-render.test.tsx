import { render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { leaveArrivalTarget, peekArrivalTarget, takeArrivalTarget } from '@/app/(app)/arrivalTarget';
import { FulfilPage } from '@/app/(app)/sales-orders/[id]/fulfil/FulfilPage';
import { FULFIL } from '@/copy/sales';
import { unitSpoken } from '@/copy/units';
import type { PickList, PickListLine } from '@/lib/api/sales';
import { renderQuantity } from '@/lib/format/quantity';
import { unlabelledCells } from '../stackedLabels';
import { shownText } from '../wired/harness';

// Sales S-1a, the fulfil page's client half rendered directly (sales-plan.md §1c-5 T11, T12, T14, T15, T16, T17).
// R1: every location shows its ON-HAND figure; every quantity is `renderQuantity` then the line item's unit code (hidden
// from assistive technology, its spoken word read instead). The back link (R14-3) is built from the arrival target's
// KIND and the server's booleans, captured once.

const ORDER = '5a1b2c3d-0000-4000-8000-0000000000a1';
const ITEM_A = '6b2c3d4e-0000-4000-8000-0000000000b1';
const ITEM_B = '6b2c3d4e-0000-4000-8000-0000000000b2';
const W = '7c3d4e5f-0000-4000-8000-0000000000c1';
const HREF = `/sales-orders/${ORDER}/fulfil`;

const line = (n: number, itemId: string, over: Partial<PickListLine> = {}): PickListLine => ({
  sales_order_line: { id: `l${n}`, line_number: n },
  inventory_item: { id: itemId, sku: `SKU-${n}`, name: `Item ${n}` },
  quantity: '5.000000',
  quantity_fulfilled: '1.500000',
  quantity_outstanding: '3.500000',
  unit_of_measure_code: itemId === ITEM_B ? 'KG' : 'EA',
  candidate_bins: [
    { storage_location: { id: `b${n}a`, code: `A-0${n}` }, qty_on_hand: '7.250000' },
    { storage_location: { id: `b${n}b`, code: `B-0${n}` }, qty_on_hand: '12.000000' },
  ],
  ...over,
});
const list = (over: Partial<PickList> = {}): PickList => ({
  id: ORDER,
  order_number: 'SO-000123',
  status: 'confirmed',
  customer: { id: 'c', code: 'NW-01', name: 'Northwind' },
  warehouse: { id: W, name: 'Main' },
  ship_to_line: '1 High Street',
  ship_to_city: 'Leeds',
  ship_to_postal_code: 'LS1 1AA',
  ship_to_country_code: 'GB',
  lines: [line(1, ITEM_A), line(2, ITEM_B)],
  ...over,
});
const NO_BACK = { canShip: false, canOrder: false, canQueue: false, canFulfilments: false, canShipment: false };
const QUEUE = { ...NO_BACK, canQueue: true };

beforeEach(() => {
  takeArrivalTarget(HREF);
});
afterEach(() => {
  takeArrivalTarget(HREF);
  vi.restoreAllMocks();
});

/** Every text node's text, joined by a space (textContent would glue "on hand" to the next row's code). */
const textNodes = (root: Node) => {
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const out: string[] = [];
  for (let n = w.nextNode(); n !== null; n = w.nextNode()) out.push(n.textContent ?? '');
  return out.join(' ');
};
const rows = () => [...document.querySelectorAll('tbody tr')] as HTMLTableRowElement[];
const cells = (r: HTMLTableRowElement) => [...r.querySelectorAll('td')] as HTMLTableCellElement[];

describe('T11 — R1: each location shows its on-hand figure, never a figure free to promise', () => {
  it('T11 each bin reads "{code}: {renderQuantity(on hand)} {unit} on hand"; the DOM says "on hand", never "available" or "in stock"', () => {
    const { container } = render(<FulfilPage list={list()} {...NO_BACK} />);
    const [r1, r2] = rows();
    const bins1 = [...cells(r1!)[5]!.querySelectorAll('li')].map(shownText);
    expect(bins1).toEqual([`A-01: ${renderQuantity('7.250000')} EA on hand`, `B-01: ${renderQuantity('12.000000')} EA on hand`]);
    expect(bins1).toEqual(['A-01: 7.25 EA on hand', 'B-01: 12 EA on hand']);
    const bins2 = [...cells(r2!)[5]!.querySelectorAll('li')].map(shownText);
    expect(bins2).toEqual(['A-02: 7.25 KG on hand', 'B-02: 12 KG on hand']);
    const text = textNodes(container);
    expect(text).toMatch(/\bon hand\b/);
    for (const b of [...bins1, ...bins2]) expect(b).toMatch(/\bon hand$/);
    expect(text).not.toMatch(/\bavailable\b|in stock/i);
    expect(screen.getByText(FULFIL.onHandNote('Main'))).toBeInTheDocument();
  });
});

describe('T12 — every line quantity reads "{qty} {code}", the code hidden from AT and its spoken word present', () => {
  it('T12 Ordered, Shipped so far and Still to ship each render the quantity then the unit', () => {
    render(<FulfilPage list={list()} {...NO_BACK} />);
    for (const [r, code] of [
      [rows()[0]!, 'EA'],
      [rows()[1]!, 'KG'],
    ] as const) {
      const [, , ordered, shipped, still] = cells(r);
      expect(shownText(ordered!)).toBe('5 ' + code);
      expect(shownText(shipped!)).toBe('1.5 ' + code);
      expect(shownText(still!)).toBe('3.5 ' + code);
      for (const c of [ordered!, shipped!, still!]) {
        expect(c.querySelector('[aria-hidden="true"]')?.textContent).toBe(code);
        expect(c.querySelector('.visually-hidden')?.textContent).toBe(unitSpoken(code));
        expect(unitSpoken(code)).not.toBe(code);
      }
    }
  });
});

describe('FE-R38 — the pick table has a name', () => {
  it('read-only: the page’s heading, order number included', () => {
    render(<FulfilPage list={list({ lines: [line(1, ITEM_A)] })} {...NO_BACK} />);
    expect(screen.getByRole('table')).toHaveAccessibleName('Pick list for SO-000123');
  });
});

describe('T-4 (Revision 24) — on a phone or tablet the rows stack, so every cell says its column', () => {
  it('locations, no location and nothing left: all six cells carry their own heading', () => {
    render(<FulfilPage list={list({ lines: [line(1, ITEM_A), line(2, ITEM_B, { candidate_bins: [] }), line(3, ITEM_B, { quantity_outstanding: '0.000000' })] })} {...NO_BACK} />);
    expect(unlabelledCells(screen.getByRole('table'))).toEqual([]);
    for (const r of rows()) expect(cells(r).map((c) => c.dataset.label)).toEqual(['Line', 'Item', 'Ordered', 'Shipped so far', 'Still to ship', 'Pick from']);
  });
});

describe('the unit is the line’s own', () => {
  // The server cannot send this. It exists only to tell "read from the line" from "looked up by item". Plant: look the unit
  // up by item id → red.
  it('two lines naming the same item with different codes each show their own, in every cell, location and spoken word', () => {
    render(<FulfilPage list={list({ lines: [line(1, ITEM_A, { unit_of_measure_code: 'EA' }), line(2, ITEM_A, { unit_of_measure_code: 'BOX' })] })} {...NO_BACK} />);
    for (const [i, code] of ['EA', 'BOX'].entries()) {
      const cs = cells(rows()[i]!);
      for (const c of [cs[2]!, cs[3]!, cs[4]!, ...cs[5]!.querySelectorAll('li')]) {
        expect([...c.querySelectorAll('[aria-hidden="true"]')].map((e) => e.textContent), code).toEqual([code]);
        expect([...c.querySelectorAll('.visually-hidden')].map((e) => e.textContent), code).toEqual([unitSpoken(code)]);
      }
    }
  });
});

describe('T14 — a line with nothing left, and a remainder with nowhere to pick from', () => {
  it('T14 zero outstanding → "Nothing left to ship"; a remainder with no bins → the nothingToPick sentence', () => {
    const lines = [line(1, ITEM_A, { quantity_fulfilled: '5.000000', quantity_outstanding: '0.000000' }), line(2, ITEM_B, { candidate_bins: [] })];
    render(<FulfilPage list={list({ lines })} {...NO_BACK} />);
    const pick1 = cells(rows()[0]!)[5]!;
    const pick2 = cells(rows()[1]!)[5]!;
    expect(pick1.textContent).toBe(FULFIL.nothingLeftToShip);
    expect(pick1.querySelector('li')).toBeNull();
    expect(pick2.textContent).toBe(FULFIL.nothingToPick);
    expect(pick2.textContent).not.toBe('');
  });
});

// S-2c (s3-s2c-ux-copy.md §3.2): the pick list's Customer field is the code first, then the name, both as served.
describe('S-2c — the Customer field', () => {
  it('reads "{code} — {name}"', () => {
    render(<FulfilPage list={list()} {...NO_BACK} />);
    expect(screen.getByText('NW-01 — Northwind', { selector: 'dd' })).toBeInTheDocument();
  });
});

describe('T15 — the status lines', () => {
  it('T15 fulfilled → closedFulfilled and no bins shown', () => {
    const { container } = render(<FulfilPage list={list({ status: 'fulfilled' })} {...NO_BACK} />);
    expect(screen.getByText(FULFIL.closedFulfilled('SO-000123'))).toBeInTheDocument();
    expect(container.querySelector('tbody li')).toBeNull();
    expect(container.textContent).not.toContain(' on hand');
    expect(container.textContent).not.toContain(FULFIL.onHandNote('Main'));
  });

  it('T15 cancelled → closedCancelled and no bins shown', () => {
    const { container } = render(<FulfilPage list={list({ status: 'cancelled' })} {...NO_BACK} />);
    expect(screen.getByText(FULFIL.closedCancelled('SO-000123'))).toBeInTheDocument();
    expect(container.querySelector('tbody li')).toBeNull();
  });

  it('T15 every open line without a bin → noBinsWarehouse; a pickable order shows none of the three', () => {
    const { unmount } = render(<FulfilPage list={list({ lines: [line(1, ITEM_A, { candidate_bins: [] }), line(2, ITEM_B, { quantity_outstanding: '0.000000', candidate_bins: [] })] })} {...NO_BACK} />);
    expect(screen.getByText(FULFIL.noBinsWarehouse('SO-000123', 'Main'))).toBeInTheDocument();
    unmount();
    render(<FulfilPage list={list()} {...NO_BACK} />);
    for (const s of [FULFIL.closedFulfilled('SO-000123'), FULFIL.closedCancelled('SO-000123'), FULFIL.noBinsWarehouse('SO-000123', 'Main')]) expect(screen.queryByText(s)).toBeNull();
  });
});

const backLink = () => screen.queryByRole('link', { name: /^Back / });

describe('T16 — the back link (R14-3)', () => {
  it('T16 a queue target with a warehouse → "Back to orders to pick" → /pick-queue?warehouse_id=W at first paint', () => {
    leaveArrivalTarget(HREF, { kind: 'queue', warehouseId: W });
    render(<FulfilPage list={list()} {...QUEUE} />);
    const a = backLink()!;
    expect(a).toHaveTextContent(FULFIL.backToQueue);
    expect(a).toHaveAttribute('href', `/pick-queue?warehouse_id=${W}`);
  });

  it('T16 no carrier and canQueue → /pick-queue; neither → no link', () => {
    const { unmount } = render(<FulfilPage list={list()} {...QUEUE} />);
    expect(backLink()).toHaveAttribute('href', '/pick-queue');
    unmount();
    render(<FulfilPage list={list()} {...NO_BACK} />);
    expect(backLink()).toBeNull();
  });

  it('T16 a queue target without canQueue is never shown (no fallback either → no link)', () => {
    leaveArrivalTarget(HREF, { kind: 'queue', warehouseId: W });
    render(<FulfilPage list={list()} {...NO_BACK} />);
    expect(backLink()).toBeNull();
  });

  it('T16 an order target with canOrder false falls back to the queue', () => {
    leaveArrivalTarget(HREF, { kind: 'order' });
    render(<FulfilPage list={list()} {...QUEUE} />);
    expect(backLink()).toHaveAttribute('href', '/pick-queue');
    expect(screen.queryByText(FULFIL.backToOrder('SO-000123'))).toBeNull();
  });

  it('S-2 test 7: no carrier and canOrder → "Back to SO-000123" → the order page, ahead of the queue (D-5 first step)', () => {
    render(<FulfilPage list={list()} {...QUEUE} canOrder />);
    const a = backLink()!;
    expect(a).toHaveTextContent(FULFIL.backToOrder('SO-000123'));
    expect(a).toHaveAttribute('href', `/sales-orders/${ORDER}`);
  });

  it('S-2 an order target with canOrder → the order page, even when the queue is offered too', () => {
    leaveArrivalTarget(HREF, { kind: 'order' });
    render(<FulfilPage list={list()} {...QUEUE} canOrder />);
    expect(backLink()).toHaveAttribute('href', `/sales-orders/${ORDER}`);
  });

  it('T16 a carried warehouseId that is not a record id → /pick-queue', () => {
    leaveArrivalTarget(HREF, { kind: 'queue', warehouseId: '../evil' });
    render(<FulfilPage list={list()} {...QUEUE} />);
    expect(backLink()).toHaveAttribute('href', '/pick-queue');
  });

  it('T16 a value outside the closed set is ignored at the leave ({kind:"x"}, a queue target carrying an href)', () => {
    for (const bad of [{ kind: 'x' }, { kind: 'queue', href: '/evil' }, { kind: 'queue', warehouseId: W, q: 'SO-1' }, '/pick-queue', null]) {
      leaveArrivalTarget(HREF, bad);
      expect(peekArrivalTarget(HREF)).toBeNull();
    }
    render(<FulfilPage list={list()} {...QUEUE} />);
    expect(backLink()).toHaveAttribute('href', '/pick-queue');
    expect(document.querySelector('a[href="/evil"]')).toBeNull();
  });

  it('T16 a target older than 10 s is ignored', () => {
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    leaveArrivalTarget(HREF, { kind: 'queue', warehouseId: W });
    clock.mockReturnValue(now + 10_001);
    render(<FulfilPage list={list()} {...QUEUE} />);
    expect(backLink()).toHaveAttribute('href', '/pick-queue');
  });

  it('T16 a target left for another page is not this page\'s', () => {
    leaveArrivalTarget('/sales-orders/other/fulfil', { kind: 'queue', warehouseId: W });
    render(<FulfilPage list={list()} {...QUEUE} />);
    expect(backLink()).toHaveAttribute('href', '/pick-queue');
  });
});

const SHIPMENT = 'f1a2b3c4-0000-4000-8000-0000000000f1';

describe('Shipments F-1a — the shipment and shipments targets are live (tests 35′, 37)', () => {
  it('35′ a shipment target with canShipment → "Back to the shipment" → /fulfilments/{id}, ahead of the order and the queue', () => {
    leaveArrivalTarget(HREF, { kind: 'shipment', id: SHIPMENT });
    render(<FulfilPage list={list()} {...QUEUE} canOrder canShipment />);
    const a = backLink()!;
    expect(a).toHaveTextContent('Back to the shipment');
    expect(a).toHaveAttribute('href', `/fulfilments/${SHIPMENT}`);
  });

  it('35′ a shipment target without canShipment falls back (D-5 order: the order, then the queue)', () => {
    leaveArrivalTarget(HREF, { kind: 'shipment', id: SHIPMENT });
    render(<FulfilPage list={list()} {...QUEUE} canFulfilments />);
    expect(backLink()).toHaveAttribute('href', '/pick-queue');
  });

  it('37 no carrier, neither the order nor the queue, but canFulfilments → "Back to shipments" → /fulfilments', () => {
    render(<FulfilPage list={list()} {...NO_BACK} canFulfilments />);
    const a = backLink()!;
    expect(a).toHaveTextContent('Back to shipments');
    expect(a).toHaveAttribute('href', '/fulfilments');
  });
});

describe('T17 — the target is captured once', () => {
  it('T17 after the effect takes the target, a re-render keeps the same back link; a second mount shows the fallback', () => {
    leaveArrivalTarget(HREF, { kind: 'queue', warehouseId: W });
    const { rerender, unmount } = render(<FulfilPage list={list()} {...QUEUE} />);
    expect(backLink()).toHaveAttribute('href', `/pick-queue?warehouse_id=${W}`);
    // the effect has run: the carrier is empty now
    expect(peekArrivalTarget(HREF)).toBeNull();
    rerender(<FulfilPage list={list()} {...QUEUE} />);
    expect(backLink()).toHaveAttribute('href', `/pick-queue?warehouse_id=${W}`);
    unmount();
    render(<FulfilPage list={list()} {...QUEUE} />);
    expect(backLink()).toHaveAttribute('href', '/pick-queue');
    expect(within(document.body).queryAllByRole('link', { name: FULFIL.backToQueue })).toHaveLength(1);
  });
});
