import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { takeArrivalTarget } from '@/app/(app)/arrivalTarget';
import { FulfilPage } from '@/app/(app)/sales-orders/[id]/fulfil/FulfilPage';
import { COULD_NOT_REACH, NOT_SHIPPED, REFUSED_WITHOUT_MESSAGE, WENT_WRONG } from '@/copy/headings';
import { FULFIL, SALES_STATUS } from '@/copy/sales';
import { PAGE_STATES } from '@/copy/shell';
import { unitSpoken, unitSuffixSpoken } from '@/copy/units';
import type { PickList, PickListLine } from '@/lib/api/sales';
import { MAXIMUM_FULFILMENT_LINES } from '@/lib/sales/results';
import { pressLikeWebKit } from '../pressLikeWebKit';
import { unlabelledCells } from '../stackedLabels';
import { json, problem, refused, renderWired, stubFetch, type Recorded, type Reply } from '../wired/harness';

// Sales S-1b, Ship from the pick list, driven through the real browser transport (`fetch` stubbed; s1b-ux-copy.md
// Revision 1 — FINAL §R1-1…§R1-6 with s1b-ux-copy-final-red.md M-1…M-3, L-1…L-3; s1b-sec.md F-1…F-4; sales-plan.md
// §7 tests 10, 11, 14–20 and Revision 1c's S-1b additions). Every request the page makes is recorded, so each test says
// exactly which operations ran: the write, and the GetPickList re-read, and nothing else (SEC F-1).

const ORDER = '5a1b2c3d-0000-4000-8000-0000000000a1';
const ITEM_A = '6b2c3d4e-0000-4000-8000-0000000000b1';
const ITEM_B = '6b2c3d4e-0000-4000-8000-0000000000b2';
const W = '7c3d4e5f-0000-4000-8000-0000000000c1';
const HREF = `/sales-orders/${ORDER}/fulfil`;
const POST_URL = `/bff/api/sales-orders/${ORDER}/fulfilments`;
const PICK_URL = `/bff/api/sales-orders/${ORDER}/pick-list`;

const bin = (id: string, code: string, onHand: string) => ({ storage_location: { id, code }, qty_on_hand: onHand });
const line = (n: number, itemId: string, over: Partial<PickListLine> = {}): PickListLine => ({
  sales_order_line: { id: `8d4e5f60-0000-4000-8000-00000000000${n}`, line_number: n },
  inventory_item: { id: itemId, sku: `SKU-${n}`, name: `Item ${n}` },
  quantity: '5.000000',
  quantity_fulfilled: '0.000000',
  quantity_outstanding: '5.000000',
  unit_of_measure_code: itemId === ITEM_B ? 'KG' : 'EA',
  candidate_bins: [bin(`91b2c3d4-0000-4000-8000-0000000000${n}1`, `A-0${n}`, '7.250000'), bin(`91b2c3d4-0000-4000-8000-0000000000${n}2`, `B-0${n}`, '12.000000')],
  ...over,
});
const L1 = line(1, ITEM_A);
const L2 = line(2, ITEM_B);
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
  lines: [L1, L2],
  ...over,
});
const NO_BACK = { canOrder: false, canQueue: false, canFulfilments: false, canShipment: false };
const FULFILMENT = {
  id: '71b2c3d4-0000-4000-8000-0000000000e1',
  fulfilment_number: 'FUL-000007',
  shipped_at: '2026-11-27T02:00:00Z',
  sales_order: { id: ORDER, order_number: 'SO-000123' },
  shipped_by: { id: 'u', display_name: 'Sentinel Name' },
  lines: [],
};
const shipped = (status: string, lines: PickListLine[] = [line(1, ITEM_A, { quantity_fulfilled: '2.000000', quantity_outstanding: '3.000000' }), L2]) => list({ status, lines });

beforeEach(() => takeArrivalTarget(HREF));
afterEach(() => {
  vi.unstubAllGlobals();
  takeArrivalTarget(HREF);
});

const show = (over: { list?: PickList; canShip?: boolean } = {}) => renderWired(<FulfilPage list={over.list ?? list()} canShip={over.canShip ?? true} {...NO_BACK} />);
const qty = (n: number) => screen.getByRole('textbox', { name: `Shipping now, line ${n}` });
const loc = (n: number) => screen.getByRole('combobox', { name: `Pick from, line ${n}` });
const shipButton = () => screen.getByRole('button', { name: 'Ship' });
const dialog = () => screen.getByRole('dialog', { name: 'Ship from Main?' });
const posts = (calls: Recorded[]) => calls.filter((c) => c.method === 'POST');
const keys = (calls: Recorded[]) => posts(calls).map((c) => c.headers.get('idempotency-key'));
const opsOf = (calls: Recorded[]) => calls.map((c) => `${c.method} ${c.url.split('?')[0]}`);
const status = () => document.querySelector('[role="status"]')!;
const banner = () => screen.getByText(NOT_SHIPPED).closest('div')!.parentElement!;
const headerStatus = () => screen.getByText(FULFIL.status, { selector: 'dt' }).nextElementSibling!.textContent;

async function enter(u: ReturnType<typeof userEvent.setup>, n: number, quantity: string, choose = 0) {
  if (quantity !== '') await u.type(qty(n), quantity);
  if (choose >= 0) await u.selectOptions(loc(n), [n === 1 ? L1 : L2].map((l) => l.candidate_bins[choose]!.storage_location.id));
}
async function shipNow(u: ReturnType<typeof userEvent.setup>) {
  await u.click(shipButton());
  await u.click(within(dialog()).getByRole('button', { name: 'Ship' }));
}
async function shipOne(calls: Reply[]) {
  const recorded = stubFetch(calls);
  const u = userEvent.setup();
  const { unmount } = show();
  await enter(u, 1, '2');
  await shipNow(u);
  return { recorded, u, unmount };
}

describe('S-1b — when the form exists (R1-1; SEC F-2 (a); plan tests 10, 11)', () => {
  it('a shipper on a confirmed order: the Shipping now column, empty boxes, unchosen selects, the notes and Ship; no cannot-ship note', () => {
    show();
    expect([...document.querySelectorAll('thead th')].map((t) => t.textContent)).toEqual(['Line', 'Item', 'Ordered', 'Shipped so far', 'Still to ship', 'Shipping now', 'Pick from']);
    for (const n of [1, 2]) {
      expect(qty(n)).toHaveValue('');
      expect(loc(n)).toHaveValue('');
    }
    expect(within(loc(1)).getAllByRole('option').map((o) => o.textContent)).toEqual(['Choose a location', 'A-01: 7.25 EA on hand', 'B-01: 12 EA on hand']);
    expect(qty(2).parentElement!.querySelector('[aria-hidden="true"]')?.textContent).toBe('KG');
    expect(screen.getByText(FULFIL.prefillNote)).toBeInTheDocument();
    expect(screen.getByText(FULFIL.splitNote)).toBeInTheDocument();
    expect(shipButton()).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(FULFIL.cannotShipBefore);
    expect(document.body.textContent).not.toMatch(/\bavailable\b|in stock/i);
  });

  // The server cannot send this. It exists only to tell "read from the line" from "looked up by item". Plant: look the
  // unit up by item id → red.
  it('two lines naming the same item with different codes: each cell, box suffix and location option shows its own line’s code', () => {
    show({ list: list({ lines: [line(1, ITEM_A, { unit_of_measure_code: 'EA' }), line(2, ITEM_A, { unit_of_measure_code: 'BOX' })] }) });
    for (const [n, code, spoken] of [[1, 'EA', 'each'], [2, 'BOX', 'boxes']] as const) {
      const cells = [...document.querySelectorAll('tbody tr')[n - 1]!.querySelectorAll('td')];
      for (const c of cells.slice(2, 5)) {
        expect(c.querySelector('[aria-hidden="true"]')!.textContent).toBe(code);
        expect(c.querySelector('.visually-hidden')!.textContent).toBe(unitSpoken(code));
      }
      expect(unitSpoken(code)).toBe(spoken);
      expect(qty(n).parentElement!.querySelector('[aria-hidden="true"]')?.textContent).toBe(code);
      expect(qty(n)).toHaveAccessibleDescription(unitSuffixSpoken(code));
      expect(within(loc(n)).getAllByRole('option').map((o) => o.textContent)).toEqual(['Choose a location', `A-0${n}: 7.25 ${code} on hand`, `B-0${n}: 12 ${code} on hand`]);
    }
  });

  it('a viewer the server does not let ship: no input, no Ship; the cannot-ship note naming the permission, only while shippable', () => {
    show({ canShip: false });
    expect(screen.queryAllByRole('textbox')).toEqual([]);
    expect(screen.queryByRole('button', { name: 'Ship' })).toBeNull();
    expect(document.querySelector('form')).toBeNull();
    expect(document.body.textContent).toContain(`${FULFIL.cannotShipBefore}Pick and ship orders${FULFIL.cannotShipAfter}`);
  });

  it('fully shipped or cancelled: no form for anyone, the status line; no cannot-ship note', () => {
    for (const s of ['fulfilled', 'cancelled'] as const) {
      for (const canShip of [true, false]) {
        const { unmount } = show({ list: list({ status: s }), canShip });
        expect(document.querySelector('form')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Ship' })).toBeNull();
        expect(document.body.textContent).toContain(s === 'fulfilled' ? FULFIL.closedFulfilled('SO-000123') : FULFIL.closedCancelled('SO-000123'));
        expect(document.body.textContent).not.toContain(FULFIL.cannotShipBefore);
        unmount();
      }
    }
  });

  it('nothing pickable on any line: no form, the no-locations status line; a line with nothing left or no location has no inputs', () => {
    const { unmount } = show({ list: list({ lines: [line(1, ITEM_A, { candidate_bins: [] })] }) });
    expect(document.querySelector('form')).toBeNull();
    expect(document.body.textContent).toContain(FULFIL.noBinsWarehouse('SO-000123', 'Main'));
    unmount();
    show({ list: list({ lines: [L1, line(2, ITEM_B, { candidate_bins: [] }), line(3, ITEM_B, { quantity_fulfilled: '5.000000', quantity_outstanding: '0.000000' })] }) });
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
    expect(screen.getByText(FULFIL.nothingToPick)).toBeInTheDocument();
    expect(screen.getByText(FULFIL.nothingLeftToShip)).toBeInTheDocument();
  });
});

describe('FE-R38 — the pick table has a name', () => {
  it('the Ship form: the page’s heading, order number included', () => {
    show();
    expect(screen.getByRole('table')).toHaveAccessibleName('Pick list for SO-000123');
  });
});

describe('the Ship form on a phone or tablet: every cell says its column when the rows stack (Revision 24, T-4)', () => {
  const labels = (row: number) => [...document.querySelectorAll(`tbody tr:nth-child(${row}) > td`)].map((c) => c.getAttribute('data-label'));
  const PLAIN = ['Line', 'Item', 'Ordered', 'Shipped so far', 'Still to ship'];

  it('a line to ship: five labelled cells, then the two fields under their own labels', () => {
    show();
    expect(unlabelledCells(screen.getByRole('table'))).toEqual([]);
    expect(labels(1)).toEqual([...PLAIN, null, null]);
    for (const field of [qty(1), loc(1)]) expect((field as HTMLInputElement).labels![0]).not.toHaveClass('visually-hidden');
  });

  it('a line that can’t ship, beside one that can: its empty cell has no label, its Pick from sentence does', () => {
    show({ list: list({ lines: [L1, line(2, ITEM_B, { candidate_bins: [] }), line(3, ITEM_B, { quantity_fulfilled: '5.000000', quantity_outstanding: '0.000000' })] }) });
    expect(unlabelledCells(screen.getByRole('table'))).toEqual([]);
    for (const row of [2, 3]) expect(labels(row)).toEqual([...PLAIN, null, 'Pick from']);
  });

  it('T-5: axe finds nothing on the form', async () => {
    const { container } = show();
    const result = await axe.run(container, { rules: { 'color-contrast': { enabled: false }, region: { enabled: false } } });
    expect(result.violations.map((v) => v.id)).toEqual([]);
  });
});

describe('S-1b — the person’s own checks, nothing sent (keys 21, 22, 22b; plan test 14, L-9)', () => {
  it('every box empty or zero → nothingToShip beside the first row, focus there, no dialog, no request', async () => {
    const calls = stubFetch([]);
    const u = userEvent.setup();
    show();
    await enter(u, 2, ' 0.000 ');
    await u.click(shipButton());
    expect(qty(1)).toHaveAccessibleDescription(expect.stringContaining(FULFIL.nothingToShip));
    expect(qty(1)).toHaveFocus();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls).toEqual([]);
  });

  it('a quantity without a location → locationRequired(n); a malformed quantity → quantityInvalid; no request', async () => {
    const calls = stubFetch([]);
    const u = userEvent.setup();
    show();
    await enter(u, 1, '2', -1);
    await enter(u, 2, '2,5');
    await u.click(shipButton());
    expect(loc(1)).toHaveAccessibleDescription(expect.stringContaining(FULFIL.locationRequired(1)));
    expect(qty(2)).toHaveAccessibleDescription(expect.stringContaining(FULFIL.quantityInvalid));
    expect(loc(1)).toHaveFocus();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls).toEqual([]);
  });

  it(`more than ${MAXIMUM_FULFILMENT_LINES} filled rows → tooManyLines in a Not shipped banner, focus on its heading, no request`, async () => {
    const many = Array.from({ length: MAXIMUM_FULFILMENT_LINES + 1 }, (_, i) => line(i + 1, ITEM_A, { sales_order_line: { id: `row-${i + 1}`, line_number: i + 1 }, candidate_bins: [bin('91b2c3d4-0000-4000-8000-0000000000aa', 'A-01', '900.000000')] }));
    const calls = stubFetch([]);
    const u = userEvent.setup();
    show({ list: list({ lines: many }) });
    const boxes = screen.getAllByRole('textbox');
    const selects = screen.getAllByRole('combobox');
    for (const box of boxes) fireEvent.change(box, { target: { value: '1' } });
    for (const select of selects) fireEvent.change(select, { target: { value: '91b2c3d4-0000-4000-8000-0000000000aa' } });
    await u.click(shipButton());
    expect(banner().textContent).toContain(FULFIL.tooManyLines(MAXIMUM_FULFILMENT_LINES + 1, MAXIMUM_FULFILMENT_LINES));
    expect(screen.getByText(NOT_SHIPPED)).toHaveFocus();
    expect(calls).toEqual([]);
  }, 60_000);
});

describe('S-1b — the confirm dialog and the request (keys 23; plan tests 15, 16)', () => {
  it('Ship opens the dialog naming the warehouse and the count, focus on Go back; Go back sends nothing; confirm sends the trimmed rows in order, no shipped_at, the held key', async () => {
    const calls = stubFetch([json(201, FULFILMENT), json(200, shipped('partially_fulfilled'))]);
    const u = userEvent.setup();
    show();
    await enter(u, 2, ' 1.5 ', 1);
    await enter(u, 1, '2');
    await u.click(shipButton());
    expect(within(dialog()).getByText(FULFIL.confirmBody(2))).toBeInTheDocument();
    expect(within(dialog()).getByRole('button', { name: 'Go back' })).toHaveFocus();
    await u.click(within(dialog()).getByRole('button', { name: 'Go back' }));
    expect(calls).toEqual([]);
    await shipNow(u);
    await waitFor(() => expect(status().textContent).toContain('FUL-000007'));
    expect(opsOf(calls)).toEqual([`POST ${POST_URL}`, `GET ${PICK_URL}`]);
    expect(JSON.parse(posts(calls)[0]!.body!)).toEqual({
      lines: [
        { sales_order_line_id: L1.sales_order_line.id, quantity: '2', storage_location_id: L1.candidate_bins[0]!.storage_location.id },
        { sales_order_line_id: L2.sales_order_line.id, quantity: '1.5', storage_location_id: L2.candidate_bins[1]!.storage_location.id },
      ],
    });
    expect(keys(calls)[0]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('an unknown outcome keeps the entries and the key: the next press sends the same key (key 26 under the right heading)', async () => {
    const calls = stubFetch([json(503, {}), json(502, {}), json(201, FULFILMENT), json(200, shipped('partially_fulfilled'))]);
    const u = userEvent.setup();
    show();
    await enter(u, 1, '2');
    await shipNow(u);
    await screen.findByText(WENT_WRONG);
    expect(document.body.textContent).toContain(FULFIL.interrupted);
    expect(qty(1)).toHaveValue('2');
    await shipNow(u);
    await shipNow(u);
    await waitFor(() => expect(status().textContent).toContain('FUL-000007'));
    expect(new Set(keys(calls)).size).toBe(1);
  });

  it('no response at all → COULD_NOT_REACH with key 26; the entries kept (commit RED L-4)', async () => {
    const noResponse: Reply = () => {
      throw new TypeError('Failed to fetch');
    };
    await shipOne([noResponse]);
    await screen.findByText(COULD_NOT_REACH);
    expect(document.body.textContent).toContain(FULFIL.interrupted);
    expect(document.body.textContent).not.toContain(WENT_WRONG);
    expect(qty(1)).toHaveValue('2');
  });
});

describe('S-1b — after a 201: B1N-12 (key 24), the box reset (H-2), the failed re-read (M-1, key 25)', () => {
  for (const [s, words] of [['partially_fulfilled', 'partly shipped'], ['fulfilled', 'fully shipped'], ['cancelled', 'cancelled']] as const) {
    it(`B1N-12: the number from the 201 and the re-read's status — ${words}; the header follows the re-read`, async () => {
      const lines = s === 'partially_fulfilled' ? undefined : [line(1, ITEM_A, { quantity_fulfilled: '5.000000', quantity_outstanding: '0.000000' }), line(2, ITEM_B, { quantity_fulfilled: '5.000000', quantity_outstanding: '0.000000' })];
      const { recorded } = await shipOne([json(201, FULFILMENT), json(200, shipped(s, lines))]);
      await waitFor(() => expect(status().textContent).toBe(`${FULFIL.after('FUL-000007', 1, 'Main')} ${FULFIL.afterStatus(words)}`));
      expect(opsOf(recorded)).toEqual([`POST ${POST_URL}`, `GET ${PICK_URL}`]);
      expect(headerStatus()).toBe(SALES_STATUS[s]!.label);
      // SEC F-3: nothing else of the 201 renders, and the number is no link.
      expect(document.body.textContent).not.toContain('Sentinel Name');
      expect(screen.queryByRole('link', { name: /FUL-000007/ })).toBeNull();
    });
  }

  it('H-2: every box is emptied and every location reset after a 201; Ship again → nothingToShip, no request', async () => {
    const { recorded, u } = await shipOne([json(201, FULFILMENT), json(200, shipped('partially_fulfilled'))]);
    await waitFor(() => expect(status().textContent).toContain('FUL-000007'));
    expect(qty(1)).toHaveValue('');
    expect(loc(1)).toHaveValue('');
    await u.click(shipButton());
    expect(qty(1)).toHaveAccessibleDescription(expect.stringContaining(FULFIL.nothingToShip));
    expect(posts(recorded)).toHaveLength(1);
  });

  // A line as a broken contract would send it: everything but its unit. Plant (lib/sales/load.ts): drop the unit check → red.
  const withoutUnit = { ...line(1, ITEM_A), unit_of_measure_code: undefined };
  for (const [name, reply] of [['500', json(500, {})], ['403', problem(403, 'permission-denied')], ['a line without its unit', json(200, { ...shipped('partially_fulfilled'), lines: [withoutUnit] })]] as const) {
    it(`M-1: the re-read fails (${name}) → after + afterStatusUnknown; Status "Couldn't be loaded", no old status; the form hidden; focus on the h1`, async () => {
      await shipOne([json(201, FULFILMENT), reply]);
      await waitFor(() => expect(status().textContent).toBe(`${FULFIL.after('FUL-000007', 1, 'Main')} ${FULFIL.afterStatusUnknown}`));
      expect(headerStatus()).toBe(FULFIL.statusUnknown);
      expect(document.body.textContent).not.toContain('Confirmed');
      expect(document.querySelector('form')).toBeNull();
      expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
      // Commit RED L-1: the stale table still lists locations, so key 16's on-hand note stays with it.
      expect(document.body.textContent).toContain(FULFIL.onHandNote('Main'));
    });
  }

  it('M-3: a re-read that removes the form (fully shipped) moves focus to the status line', async () => {
    const done = [line(1, ITEM_A, { quantity_fulfilled: '5.000000', quantity_outstanding: '0.000000' }), line(2, ITEM_B, { quantity_fulfilled: '5.000000', quantity_outstanding: '0.000000' })];
    await shipOne([json(201, FULFILMENT), json(200, shipped('fulfilled', done))]);
    await waitFor(() => expect(screen.getByText(FULFIL.closedFulfilled('SO-000123'))).toHaveFocus());
  });
});

describe('S-1b — F1/F2 in the client’s words (key 31; SEC F-4), and the re-read after them (M-2, final RED M-1)', () => {
  const F1 = 'Order line 1 would reach 9 shipped of 5 ordered. Shipping more than was ordered is not accepted.';
  const F2 = 'Order lines 1, 2 ask for 7 of SKU-X from location A-01, which held 3 when this was checked. Nothing was shipped.';

  it('F1 → overShipped(1) then refreshed; the served sentence never renders; the entries are kept', async () => {
    const { recorded } = await shipOne([refused('sales_order_line.is_not_over_fulfilled', F1), json(200, shipped('partially_fulfilled'))]);
    await screen.findByText(NOT_SHIPPED);
    expect(banner().textContent).toContain(`${FULFIL.overShipped('1')} ${FULFIL.refreshed}`);
    expect(document.body.textContent).not.toContain('would reach');
    expect(document.body.innerHTML).not.toContain('would reach');
    expect(qty(1)).toHaveValue('2');
    expect(screen.getByText(NOT_SHIPPED)).toHaveFocus();
    expect(opsOf(recorded)).toEqual([`POST ${POST_URL}`, `GET ${PICK_URL}`]);
  });

  it('F2 → shortOnHand with the joined lines; no SKU, code or figure from the served text in the banner', async () => {
    await shipOne([refused('stock_level.on_hand_covers_the_depletion', F2), json(200, shipped('partially_fulfilled'))]);
    await screen.findByText(NOT_SHIPPED);
    expect(banner().textContent).toContain(FULFIL.shortOnHand(2, '1 and 2'));
    for (const leak of ['SKU-X', 'A-01', '7', '3']) expect(banner().textContent).not.toContain(leak);
  });

  it('F-4 (c): a line number that is not on the pick list → the Unnamed form', async () => {
    await shipOne([refused('sales_order_line.is_not_over_fulfilled', F1.replace('line 1', 'line 9')), json(200, shipped('partially_fulfilled'))]);
    await screen.findByText(NOT_SHIPPED);
    expect(banner().textContent).toContain(FULFIL.overShippedUnnamed);
  });

  it('20b: the re-read fails → the refusal sentence then reloadFailed', async () => {
    await shipOne([refused('stock_level.on_hand_covers_the_depletion', F2), json(500, {})]);
    await screen.findByText(NOT_SHIPPED);
    expect(banner().textContent).toContain(`${FULFIL.shortOnHand(2, '1 and 2')} ${FULFIL.reloadFailed}`);
  });

  it('M-2: the re-read shows the order fully shipped → orderChanged in place of the refusal’s own sentence, and the status line', async () => {
    const done = [line(1, ITEM_A, { quantity_fulfilled: '5.000000', quantity_outstanding: '0.000000' }), line(2, ITEM_B, { quantity_fulfilled: '5.000000', quantity_outstanding: '0.000000' })];
    await shipOne([refused('sales_order_line.is_not_over_fulfilled', F1), json(200, shipped('fulfilled', done))]);
    await screen.findByText(NOT_SHIPPED);
    expect(banner().textContent).toContain(FULFIL.orderChanged('SO-000123', 'fully shipped'));
    expect(banner().textContent).not.toContain(FULFIL.overShipped('1'));
    expect(document.body.textContent).toContain(FULFIL.closedFulfilled('SO-000123'));
  });

  it('final RED M-1: the re-read leaves the status but no form → the refusal sentence without refreshed, and noBinsWarehouse', async () => {
    const empty = [line(1, ITEM_A, { candidate_bins: [] }), line(2, ITEM_B, { candidate_bins: [] })];
    await shipOne([refused('stock_level.on_hand_covers_the_depletion', F2), json(200, shipped('partially_fulfilled', empty))]);
    await screen.findByText(NOT_SHIPPED);
    expect(banner().textContent).toContain(FULFIL.shortOnHand(2, '1 and 2'));
    expect(banner().textContent).not.toContain(FULFIL.refreshed);
    expect(document.body.textContent).toContain(FULFIL.noBinsWarehouse('SO-000123', 'Main'));
    expect(screen.getByText(NOT_SHIPPED)).toHaveFocus();
  });
});

/** The server's own sentences for F3, F4 and a cancelled order; the page never shows them. */
const SERVED_WAREHOUSE_ARCHIVED = "This order's warehouse is archived, so nothing can be shipped until it's restored.";
const SERVED_CANCELLED = "This sales order has been cancelled, so nothing can be shipped against it.";
const SERVED_NOT_PICKABLE = "Stock can't be picked from this location: it's archived, or it's a quarantine location.";

describe('S-1b — F3, F4, the stale status, and the rest (keys 28–30; §R1-6)', () => {
  it('F3 → warehouseArchived, then the re-read shows noBinsWarehouse; the served sentence is not shown', async () => {
    const empty = [line(1, ITEM_A, { candidate_bins: [] }), line(2, ITEM_B, { candidate_bins: [] })];
    await shipOne([refused('warehouse.is_live', SERVED_WAREHOUSE_ARCHIVED), json(200, list({ lines: empty }))]);
    await screen.findByText(NOT_SHIPPED);
    expect(banner().textContent).toContain(FULFIL.warehouseArchived('Main'));
    expect(document.body.textContent).toContain(FULFIL.noBinsWarehouse('SO-000123', 'Main'));
    expect(document.body.textContent).not.toContain(SERVED_WAREHOUSE_ARCHIVED);
  });

  it('F4 with a candidate left → the choice cleared and locationReset beside it; with none → nothingToPick and locationGone in the banner', async () => {
    const f4 = () => problem(422, 'validation-failed', { errors: [{ pointer: '/lines/0/storage_location_id', code: 'storage_location.is_pickable', message: SERVED_NOT_PICKABLE }] });
    const left = list({ lines: [line(1, ITEM_A, { candidate_bins: [L1.candidate_bins[1]!] }), L2] });
    const first = await shipOne([f4(), json(200, left)]);
    await waitFor(() => expect(loc(1)).toHaveAccessibleDescription(expect.stringContaining(FULFIL.locationReset(1))));
    expect(loc(1)).toHaveValue('');
    expect(qty(1)).toHaveValue('2');
    expect(document.body.textContent).not.toContain(SERVED_NOT_PICKABLE);
    first.unmount();
    vi.unstubAllGlobals();
    const none = list({ lines: [line(1, ITEM_A, { candidate_bins: [] }), L2] });
    await shipOne([f4(), json(200, none)]);
    await screen.findByText(NOT_SHIPPED);
    expect(banner().textContent).toContain(FULFIL.locationGone(1, 'Main'));
    expect(screen.getByText(FULFIL.nothingToPick)).toBeInTheDocument();
  });

  it('the illegal-transition refusal → orderChanged from the re-read; a failed re-read → nothingShipped + reloadFailed', async () => {
    const first = await shipOne([refused('sales_order.status_transition_is_legal', SERVED_CANCELLED), json(200, list({ status: 'cancelled' }))]);
    await screen.findByText(NOT_SHIPPED);
    expect(banner().textContent).toContain(FULFIL.orderChanged('SO-000123', 'cancelled'));
    expect(document.body.textContent).not.toContain(SERVED_CANCELLED);
    first.unmount();
    vi.unstubAllGlobals();
    await shipOne([refused('sales_order.status_transition_is_legal', 'x'), json(500, {})]);
    await screen.findByText(NOT_SHIPPED);
    expect(banner().textContent).toContain(`${FULFIL.nothingShipped} ${FULFIL.reloadFailed}`);
  });

  it('F5 and F7 render as served, with no re-read; an unreachable 422 → REFUSED_WITHOUT_MESSAGE', async () => {
    const a = await shipOne([refused('sales_order.is_archived', 'This sales order is archived, so nothing can be shipped against it.')]);
    await screen.findByText(NOT_SHIPPED);
    expect(banner().textContent).toContain('This sales order is archived, so nothing can be shipped against it.');
    expect(posts(a.recorded)).toHaveLength(1);
    expect(a.recorded).toHaveLength(1);
    a.unmount();
    vi.unstubAllGlobals();
    await shipOne([problem(422, 'validation-failed', { errors: [{ pointer: '/lines/0/sales_order_line_id', code: 'not_a_uuid', message: 'developer words' }] })]);
    await screen.findByText(NOT_SHIPPED);
    expect(banner().textContent).toContain(REFUSED_WITHOUT_MESSAGE);
    expect(document.body.textContent).not.toContain('developer words');
  });

  it('403 → SALES_FORBIDDEN naming Pick and ship orders; 404 → the not-found sentence', async () => {
    const forbidden = await shipOne([problem(403, 'permission-denied')]);
    await screen.findByText(NOT_SHIPPED);
    expect(banner().textContent).toContain('This needs the Pick and ship orders permission, which you no longer have.');
    forbidden.unmount();
    vi.unstubAllGlobals();
    await shipOne([problem(404, 'not-found')]);
    await screen.findByText(NOT_SHIPPED);
    expect(banner().textContent).toContain(PAGE_STATES.notFoundInline);
  });
});

describe('S-1b — a key conflict (key 27, final RED M-2, L-1)', () => {
  const conflict = () => problem(409, 'idempotency-key-conflict', { detail: 'This Idempotency-Key was already used with a different request.' });

  it('re-read shippable → earlierRecorded then afterStatus; entries kept; the next press carries a new key', async () => {
    const { recorded, u } = await shipOne([conflict(), json(200, shipped('partially_fulfilled')), json(201, FULFILMENT), json(200, shipped('partially_fulfilled'))]);
    await screen.findByText(NOT_SHIPPED);
    expect(banner().textContent).toContain(`${FULFIL.earlierRecorded} ${FULFIL.afterStatus('partly shipped')}`);
    expect(document.body.textContent).not.toContain('Idempotency-Key');
    expect(qty(1)).toHaveValue('2');
    await shipNow(u);
    await waitFor(() => expect(posts(recorded)).toHaveLength(2));
    expect(keys(recorded)[1]).not.toBe(keys(recorded)[0]);
  });

  it('L-1: re-read partly shipped with nothing pickable → earlierRecordedNoForm followed by afterStatus (noBinsWarehouse names no status)', async () => {
    const empty = [line(1, ITEM_A, { candidate_bins: [] }), line(2, ITEM_B, { candidate_bins: [] })];
    await shipOne([conflict(), json(200, shipped('partially_fulfilled', empty))]);
    await screen.findByText(NOT_SHIPPED);
    expect(banner().textContent).toContain(`${FULFIL.earlierRecordedNoForm} ${FULFIL.afterStatus('partly shipped')}`);
  });

  it('L-1: re-read fully shipped → earlierRecordedNoForm alone (closedFulfilled says the status)', async () => {
    const done = [line(1, ITEM_A, { quantity_fulfilled: '5.000000', quantity_outstanding: '0.000000' }), line(2, ITEM_B, { quantity_fulfilled: '5.000000', quantity_outstanding: '0.000000' })];
    await shipOne([conflict(), json(200, shipped('fulfilled', done))]);
    await screen.findByText(NOT_SHIPPED);
    expect(banner().textContent).toContain(FULFIL.earlierRecordedNoForm);
    expect(banner().textContent).not.toContain(FULFIL.afterStatus('fully shipped'));
  });

  it('final RED M-2: the re-read fails → earlierRecordedReload; Status "Couldn\'t be loaded", no form, no old status label; focus on the h1', async () => {
    await shipOne([conflict(), json(500, {})]);
    await screen.findByText(NOT_SHIPPED);
    expect(banner().textContent).toContain(FULFIL.earlierRecordedReload);
    expect(headerStatus()).toBe(FULFIL.statusUnknown);
    expect(document.querySelector('form')).toBeNull();
    expect(document.body.textContent).not.toContain('Confirmed');
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
  });
});

// On a phone the message is above a long form and Ship is at its end. The page is scrolled to the message, and focus stays
// where it was. jsdom scrolls nothing, so these tests read the calls and their order; the browser check reads the page.
describe('after a shipment that leaves the form, the message is brought into view (ship-recorded-offscreen-red.md, item 4)', () => {
  type Call = { did: 'focus' | 'scroll'; el: Element; args: unknown[]; said: string };
  let log: Call[] = [];
  beforeEach(() => {
    log = [];
    const realFocus = HTMLElement.prototype.focus;
    vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (this: HTMLElement, ...args: [FocusOptions?]) {
      log.push({ did: 'focus', el: this, args, said: status().textContent! });
      realFocus.apply(this, args);
    });
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element, ...args: unknown[]) {
      log.push({ did: 'scroll', el: this, args, said: status().textContent! });
    });
  });
  afterEach(() => vi.restoreAllMocks());

  const scrolls = () => log.filter((c) => c.did === 'scroll');
  /** Focus moved after the last scroll would scroll the message away again. */
  const focusAfterScroll = () => log.slice(log.map((c) => c.did).lastIndexOf('scroll') + 1).filter((c) => c.did === 'focus').map((c) => c.el);
  /** The closed window gives focus back on a timer of its own, so what follows it is read one timer later. */
  const afterClose = () => new Promise((done) => setTimeout(done, 0));
  const SAID = `${FULFIL.after('FUL-000007', 1, 'Main')} ${FULFIL.afterStatus('partly shipped')}`;
  const settled = async (text: string) => {
    await waitFor(() => expect(status().textContent).toBe(text));
    await afterClose();
  };
  const partly = () => [json(201, FULFILMENT), json(200, shipped('partially_fulfilled'))];
  /** Opens the window with Enter in a line's quantity box, then confirms. */
  const shipWithEnter = async (u: ReturnType<typeof userEvent.setup>, n: number) => {
    await u.click(qty(n));
    await u.keyboard('{Enter}');
    await u.click(within(dialog()).getByRole('button', { name: 'Ship' }));
  };

  it('a: one scroll, to the message once it is written; focus is put back on Ship first, without scrolling, and nothing takes it after', async () => {
    await shipOne(partly());
    await settled(SAID);
    expect(scrolls()).toHaveLength(1);
    const [scroll] = scrolls();
    expect(scroll!.el).toBe(status());
    expect(scroll!.args).toEqual([{ block: 'nearest' }]);
    expect(scroll!.said).toBe(SAID);
    expect(focusAfterScroll()).toEqual([]);
    expect(shipButton()).toHaveFocus();
    const before = log.slice(0, log.indexOf(scroll!)).filter((c) => c.did === 'focus').at(-1)!;
    expect(before.el).toBe(shipButton());
    expect(before.args).toEqual([{ preventScroll: true }]);
  });

  it('a, in WebKit, which focuses the area around a clicked button (FE-R40): focus still goes back to Ship', async () => {
    const undo = pressLikeWebKit();
    try {
      stubFetch(partly());
      const u = userEvent.setup();
      const { container } = show();
      container.tabIndex = -1; // as the app's `main`
      await enter(u, 1, '2');
      await shipNow(u);
      await settled(SAID);
      expect(shipButton()).toHaveFocus();
      expect(scrolls()).toHaveLength(1);
      expect(focusAfterScroll()).toEqual([]);
    } finally {
      undo();
    }
  });

  it('b: Enter in line 2’s quantity box while shipping line 1 → focus goes back to that box', async () => {
    stubFetch(partly());
    const u = userEvent.setup();
    show();
    await enter(u, 1, '2');
    await shipWithEnter(u, 2);
    await settled(SAID);
    expect(qty(2)).toHaveFocus();
    expect(scrolls()).toHaveLength(1);
    expect(focusAfterScroll()).toEqual([]);
  });

  it('c: Enter in line 1’s box, and the re-read finishes line 1 → its box is gone, so focus goes to Ship', async () => {
    stubFetch([json(201, FULFILMENT), json(200, shipped('partially_fulfilled', [line(1, ITEM_A, { quantity_fulfilled: '5.000000', quantity_outstanding: '0.000000' }), L2]))]);
    const u = userEvent.setup();
    show();
    await enter(u, 1, '5');
    await shipWithEnter(u, 1);
    await settled(SAID);
    expect(screen.queryByRole('textbox', { name: 'Shipping now, line 1' })).toBeNull();
    expect(shipButton()).toHaveFocus();
    expect(scrolls()).toHaveLength(1);
    expect(focusAfterScroll()).toEqual([]);
  });

  it('d: fully shipped, a failed re-read and a refusal move focus instead, and scroll nothing', async () => {
    const done = [1, 2].map((n) => line(n, n === 1 ? ITEM_A : ITEM_B, { quantity_fulfilled: '5.000000', quantity_outstanding: '0.000000' }));
    const full = await shipOne([json(201, FULFILMENT), json(200, shipped('fulfilled', done))]);
    await settled(`${FULFIL.after('FUL-000007', 1, 'Main')} ${FULFIL.afterStatus('fully shipped')}`);
    full.unmount();
    const failed = await shipOne([json(201, FULFILMENT), json(500, {})]);
    await settled(`${FULFIL.after('FUL-000007', 1, 'Main')} ${FULFIL.afterStatusUnknown}`);
    failed.unmount();
    await shipOne([problem(403, 'permission-denied')]);
    await screen.findByText(NOT_SHIPPED);
    await afterClose();
    expect(scrolls()).toEqual([]);
  });

  it('e: two shipments with the same sentence scroll twice', async () => {
    const { u } = await shipOne([...partly(), ...partly()]);
    await settled(SAID);
    await enter(u, 1, '2');
    await shipNow(u);
    await waitFor(() => expect(scrolls()).toHaveLength(2));
    await settled(SAID);
    expect(scrolls().map((c) => c.said)).toEqual([SAID, SAID]);
  });

  it('f: scrolled to, the message stops below the top bar', () => {
    const css = readFileSync(path.resolve(__dirname, '../../src/components/ui/LiveRegion.module.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const region = /\.region\s*\{([^}]*)\}/.exec(css)![1]!;
    expect(region).toContain('scroll-margin-block-start: calc(var(--size-topbar) + var(--space-4));');
  });
});
