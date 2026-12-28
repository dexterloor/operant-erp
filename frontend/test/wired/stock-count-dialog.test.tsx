import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { ReactElement } from 'react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => nav, usePathname: () => '/stock' }));
import { BffProvider } from '@/app/(app)/BffProvider';
import { CountDialog } from '@/app/(app)/stock/CountDialog';
import { StockLevelsView, type ItemRow, type ItemViewProps, type LocationViewProps } from '@/app/(app)/stock/StockLevelsView';
import { TooltipProvider } from '@/components/ui/Tooltip';
import { STOCK_COUNT } from '@/copy/stock';
import { STOCK_COUNT_REFUSAL, type CreateStockAdjustmentInput, type StockLevel } from '@/lib/api/stock';
import type { Marker } from '@/lib/stock/marker';
import { MATCHING_NOTE } from '@/lib/stock/wired';
import { atText, held, json, problem, refused, SID, shownText, textsOf, TZ, type Recorded } from './harness';

// Stock ST-3a-2: Count on a row of `/stock`, in both views: the real view, form and Record count logic over the browser
// transport, every request read off the wire. `router.refresh()` is the page's only way to read its rows again, so what it
// is called with, and when, is what these tests hold.

afterEach(() => {
  vi.unstubAllGlobals();
  for (const f of [nav.replace, nav.push, nav.refresh]) f.mockReset();
});

const W1 = 'a1000000-0000-4000-8000-000000000001';
const W2 = 'a2000000-0000-4000-8000-000000000002';
const L1 = 'b1000000-0000-4000-8000-000000000001';
const L2 = 'b2000000-0000-4000-8000-000000000002';
const I1 = 'c1000000-0000-4000-8000-000000000001';
const I2 = 'c2000000-0000-4000-8000-000000000002';
const NONE: Marker = { quarantine: false, locationArchived: false, warehouseArchived: false, unknown: false };
const level = (n: number, over: Partial<StockLevel> = {}): StockLevel => ({
  id: `d${n}000000-0000-4000-8000-00000000000${n}`,
  inventory_item: { id: I1, sku: 'WIDGET-1', name: 'Widget' },
  storage_location: { id: L1, code: 'A-01' },
  warehouse: { id: W1, name: 'Main' },
  qty_on_hand: '5.000000',
  // One unit per item across rows, the item view and GetItem (merge commit RED L-3; A-2: a stocked item's unit can't change).
  unit_of_measure_code: 'BOX',
  version: 4,
  place_status: { quarantine: false, location_archived: false, warehouse_archived: false },
  ...over,
});
const A1 = level(1);
const B2 = level(2, { storage_location: { id: L2, code: 'B-02' }, warehouse: { id: W2, name: 'Old' }, qty_on_hand: '2.000000', version: 9 });
const rowsOf = (...rows: StockLevel[]): ItemRow[] => rows.map((row) => ({ row, marker: NONE, warehouseCode: row.warehouse.id === W1 ? 'WH-1' : 'WH-2' }));
const COUNTS = { canCount: true, countPermission: 'stock_movement.adjust', canListMovements: true, locationChoicePermissions: { warehouses: 'warehouse.view', locations: 'storage_location.view' } } as const;
const itemView = (over: Partial<ItemViewProps> = {}): ItemViewProps => ({ scope: 'item', itemId: I1, item: { sku: 'WIDGET-1', name: 'Widget', unit: 'BOX', archived: false }, rows: rowsOf(A1, B2), tenantHasRows: true, canOpenItem: true, canListOrders: true, ...COUNTS, ...over });
const locationView = (over: Partial<LocationViewProps> = {}): LocationViewProps => ({
  scope: 'location',
  warehouse: { id: W1, code: 'WH-1', name: 'Main' },
  location: { id: L1, code: 'A-01' },
  marker: NONE,
  rows: [A1, level(3, { inventory_item: { id: I2, sku: 'ZED-9', name: 'Zed' }, version: 7 })],
  tenantHasRows: true,
  canOpenItem: true,
  canListOrders: true,
  ...COUNTS,
  ...over,
});

const COUNT_A = 'Count in A-01, WH-1 — Main';
const COUNT_B = 'Count in B-02, WH-2 — Old';
const COUNT_WIDGET = 'Count WIDGET-1 — Widget';
const COUNT_ZED = 'Count ZED-9 — Zed';

type Answer = Response | Promise<Response> | 'lost';
const movement = (quantity = '3.000000') => json(201, { id: '61b2c3d4-0000-4000-8000-0000000000f1', quantity });
const itemAnswer = (over: Record<string, unknown> = {}) => json(200, { id: I1, sku: 'WIDGET-1', name: 'Widget', unit_of_measure_code: 'BOX', archived_at: null, ...over });
const stale = (current?: unknown) => problem(409, 'stale-record', current === undefined ? {} : { current });
const invalid = (...errors: [string, string][]) => problem(422, 'validation-failed', { errors: errors.map(([pointer, code]) => ({ pointer, code, message: 'The served text.' })) });
const conflict = () => problem(409, 'idempotency-key-conflict');

/** Counts are answered in order; a read of the item is answered by `item`. */
function server(counts: Answer[], item: (url: string) => Answer = () => 'lost') {
  const queue = [...counts];
  const sent: (Recorded & { readonly parsed: CreateStockAdjustmentInput })[] = [];
  const reads: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = String(input);
      const post = (init.method ?? 'GET') === 'POST';
      if (post) sent.push({ url, method: 'POST', headers: new Headers(init.headers), body: String(init.body), parsed: JSON.parse(String(init.body)) as CreateStockAdjustmentInput });
      else reads.push(url);
      const answer = post ? queue.shift() : item(url);
      if (answer === undefined || answer === 'lost') throw new TypeError('Failed to fetch');
      return answer;
    }),
  );
  return { sent, reads };
}
const keyOf = (r: Recorded) => r.headers.get('Idempotency-Key');

const page = (props: ItemViewProps | LocationViewProps): ReactElement => (
  <TooltipProvider>
    <BffProvider session={{ sid: SID, tz: TZ }} reload={() => {}}>
      <StockLevelsView {...props} />
    </BffProvider>
  </TooltipProvider>
);
const show = (props: ItemViewProps | LocationViewProps = itemView()) => {
  const r = render(page(props));
  return { ...r, again: (next: ItemViewProps | LocationViewProps) => r.rerender(page(next)) };
};
const button = (name: string) => screen.getByRole('button', { name });
const dialog = () => screen.getByRole('dialog');
const counted = () => within(dialog()).getByRole('textbox', { name: 'Counted quantity' });
const note = () => within(dialog()).getByRole('textbox', { name: 'Why does the count differ?' });
const submit = () => within(dialog()).getByRole('button', { name: 'Record count' });
const outcome = () => document.querySelector<HTMLElement>('[data-count-outcome]');
const status = () => document.querySelector<HTMLElement>('[role="status"]')!;
const onHand = (n: number) => within(within(screen.getByRole('table')).getAllByRole('row')[n]!).getAllByRole('cell')[2]!.textContent;

async function open(u: ReturnType<typeof userEvent.setup>, name = COUNT_A) {
  await u.click(button(name));
  return dialog();
}
async function record(u: ReturnType<typeof userEvent.setup>, quantity: string, why = 'Found some') {
  if (quantity !== '') await u.type(counted(), quantity);
  if (why !== '') await u.type(note(), why);
  await u.click(submit());
}
const gone = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

describe('Count — who sees it, and where it can’t be used', () => {
  it('absent without its permission, column and all; one per row with it, named for its row', () => {
    for (const props of [itemView({ canCount: false }), locationView({ canCount: false })]) {
      const { unmount } = show(props);
      expect(screen.queryAllByRole('button')).toEqual([]);
      expect(screen.queryByRole('columnheader', { name: 'Actions' })).toBeNull();
      unmount();
    }
    const { unmount } = show();
    expect(screen.getAllByRole('button').map((b) => [b.textContent, b.getAttribute('aria-label')])).toEqual([['Count', COUNT_A], ['Count', COUNT_B]]);
    unmount();
    show(locationView());
    expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([COUNT_WIDGET, COUNT_ZED]);
  });

  it('a warehouse whose code didn’t load is named alone', () => {
    show(itemView({ rows: [{ row: A1, marker: { ...NONE, unknown: true }, warehouseCode: null }] }));
    expect(button('Count in A-01, Main')).not.toHaveAttribute('aria-disabled');
  });

  it('archived: the reason is shown and tied to Count, which opens nothing; the server’s order, warehouse first', async () => {
    server([]);
    const u = userEvent.setup();
    const L = "A-01 is archived, so stock can't be counted in it until it's restored.";
    const W = "Main is archived, so stock can't be counted in it until it's restored.";
    const I = "WIDGET-1 is archived, so its stock can't be counted until it's restored.";
    const marked = (marker: Partial<Marker>) => ({ ...NONE, ...marker });
    for (const [props, name, reason, times] of [
      [locationView({ marker: marked({ locationArchived: true }) }), COUNT_WIDGET, L, 1],
      [locationView({ marker: marked({ locationArchived: true, warehouseArchived: true }) }), COUNT_WIDGET, W, 1],
      [itemView({ rows: [{ row: A1, marker: marked({ locationArchived: true }), warehouseCode: 'WH-1' }, ...rowsOf(B2)] }), COUNT_A, L, 1],
      [itemView({ item: { sku: 'WIDGET-1', name: 'Widget', unit: 'BOX', archived: true } }), COUNT_A, I, 1],
    ] as const) {
      const { unmount } = show(props);
      expect(screen.getAllByText(reason)).toHaveLength(times);
      expect(button(name)).toHaveAttribute('aria-disabled', 'true');
      expect(button(name)).toHaveAccessibleDescription(reason);
      await u.click(button(name));
      expect(screen.queryByRole('dialog')).toBeNull();
      unmount();
    }
    show(itemView({ rows: [{ row: A1, marker: marked({ locationArchived: true }), warehouseCode: 'WH-1' }, ...rowsOf(B2)] }));
    expect(button(COUNT_B)).not.toHaveAttribute('aria-disabled');
  });

  it('a quarantine or Status unknown location keeps Count, its badge, and a hint for every reader', async () => {
    server([]);
    for (const [marker, badge, hint] of [
      [{ ...NONE, quarantine: true }, 'Quarantine', 'This is a quarantine location, so only an owner can count its stock down.'],
      [{ ...NONE, unknown: true }, 'Status unknown', 'If this is a quarantine location, only an owner can count its stock down.'],
    ] as const) {
      const { unmount } = show(itemView({ rows: [{ row: A1, marker, warehouseCode: 'WH-1' }] }));
      await open(userEvent.setup());
      expect(within(dialog()).getByText(badge)).toBeInTheDocument();
      expect(counted()).toHaveAccessibleDescription(expect.stringContaining(hint));
      unmount();
    }
    show();
    await open(userEvent.setup());
    expect(dialog().textContent).not.toMatch(/quarantine/i);
  });
});

// Only an owner can count an item up while any of it is in quarantine. The one-item page shows where all of it is, so the form
// says so before the press; one location's page can't tell, so it says nothing.
describe('Count — some of the item is in quarantine', () => {
  const HELD = 'Some of this item is in quarantine, so only an owner can count it up.';
  const OWN_LOCATION = 'This is a quarantine location, so only an owner can count its stock down.';
  const HELD_MARK: Marker = { ...NONE, quarantine: true };
  /** A-01 is an ordinary place; B-02 is as given. */
  const withB = (marker: Marker, row: StockLevel = B2) => itemView({ rows: [...rowsOf(A1), { row, marker, warehouseCode: 'WH-2' }] });

  it('said under Counted on the item’s other places, and the count is sent as usual', async () => {
    const { sent, reads } = server([movement()]);
    const u = userEvent.setup();
    show(withB(HELD_MARK));
    expect(document.body.textContent).not.toContain(HELD);
    await open(u);
    expect(counted()).toHaveAccessibleDescription(expect.stringContaining(HELD));
    expect(submit()).toBeEnabled();
    await record(u, '8');
    await gone();
    expect(sent).toHaveLength(1);
    expect(reads).toEqual([]);
  });

  it('not on the quarantine location itself, which has its own hint, nor on one whose status isn’t known', async () => {
    server([]);
    const { unmount } = show(withB(HELD_MARK));
    await open(userEvent.setup(), COUNT_B);
    expect(counted()).toHaveAccessibleDescription(expect.stringContaining(OWN_LOCATION));
    expect(dialog().textContent).not.toContain(HELD);
    unmount();
    show(itemView({ rows: [{ row: A1, marker: { ...NONE, unknown: true }, warehouseCode: 'WH-1' }, { row: B2, marker: HELD_MARK, warehouseCode: 'WH-2' }] }));
    await open(userEvent.setup());
    expect(dialog().textContent).not.toContain(HELD);
  });

  it.each([
    ['none left there', HELD_MARK, '0.000000', false],
    ['an archived location', { ...HELD_MARK, locationArchived: true }, '2.000000', false],
    ['an archived warehouse', { ...HELD_MARK, warehouseArchived: true }, '2.000000', true],
    ['a location not in quarantine', NONE, '2.000000', false],
  ] as const)('as the server counts it: %s', async (_name, marker, qty, said) => {
    server([]);
    show(withB(marker, { ...B2, qty_on_hand: qty }));
    await open(userEvent.setup());
    expect(dialog().textContent!.includes(HELD)).toBe(said);
  });

  it('a Retry that finds the quarantine location is enough: the marks on screen count, not the ones the page came with', async () => {
    const list = (items: unknown[]) => json(200, { items, next_cursor: null, previous_cursor: null, tenant_has_rows: true });
    server([], (url) => {
      const archived = url.includes('archived=true');
      if (url.includes(`/warehouses/${W1}/locations`)) return list(archived ? [] : [{ id: L1, code: 'A-01', kind: 'bin', archived_at: null }]);
      if (url.includes(`/warehouses/${W2}/locations`)) return list(archived ? [] : [{ id: L2, code: 'B-02', kind: 'quarantine', archived_at: null }]);
      return list(archived ? [] : [{ id: W1, code: 'WH-1', name: 'Main', archived_at: null }, { id: W2, code: 'WH-2', name: 'Old', archived_at: null }]);
    });
    const u = userEvent.setup();
    show(withB({ ...NONE, unknown: true }));
    await open(u);
    expect(dialog().textContent).not.toContain(HELD);
    await u.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    await u.click(button('Retry'));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull());
    await open(u);
    expect(counted()).toHaveAccessibleDescription(expect.stringContaining(HELD));
  });

  it.each([
    ['some put there: said', '0.000000', '1500', true],
    ['none left there: not said', '2.000000', '0', false],
  ] as const)('a figure just counted in quarantine counts before the page has new rows: %s', async (_name, before, count, said) => {
    server([movement()]);
    const u = userEvent.setup();
    show(withB(HELD_MARK, { ...B2, qty_on_hand: before }));
    await open(u, COUNT_B);
    await record(u, count);
    await gone();
    // The page was asked for again, and no new rows have come.
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(button(COUNT_A)).not.toHaveAttribute('aria-busy', 'true'));
    await open(u);
    expect(dialog().textContent!.includes(HELD)).toBe(said);
  });

  it('one location’s page says nothing and asks for nothing more, though its rows say one of them is held', async () => {
    const { reads } = server([]);
    show(locationView({ canOpenItem: false, rows: [{ ...A1, place_status: { quarantine: true, location_archived: false, warehouse_archived: false } }] }));
    await open(userEvent.setup(), COUNT_WIDGET);
    expect(dialog().textContent).not.toMatch(/quarantine/i);
    expect(reads).toEqual([]);
  });
});

describe('Count — the form', () => {
  it('opens on an empty Counted, with the facts and the figure on record, and sends nothing', async () => {
    const { sent, reads } = server([]);
    show();
    await open(userEvent.setup());
    expect(dialog()).toHaveAccessibleName('Count WIDGET-1 in A-01');
    expect(counted()).toHaveFocus();
    expect(counted()).toHaveValue('');
    const facts = [...dialog().querySelectorAll('dt')].map((dt) => [dt.textContent, shownText(dt.nextElementSibling!)]);
    expect(facts).toEqual([
      ['Item', 'WIDGET-1 — Widget'],
      ['Location', 'A-01'],
      ['Warehouse', 'WH-1 — Main'],
      ['On record', "5 BOXIncludes stock already promised on confirmed sales orders, so count everything that's physically there."],
    ]);
    expect(atText(dialog().querySelector('dd:last-of-type')!)).toMatch(/^5 boxes/);
    expect(counted()).toHaveAccessibleDescription('boxes. Enter everything you counted, not the difference. Use a point for decimals and no commas, for example 2.5.');
    expect(note()).toHaveAccessibleDescription("Say what happened to the stock, and leave out people's names. The note is shown on the movement's page with your name, to people who can open it. It can't be changed or deleted.");
    expect([sent, reads]).toEqual([[], []]);
  });

  it('an empty Counted is caught here: the sentence beside it, focus on it, nothing sent', async () => {
    const { sent } = server([]);
    show();
    const u = userEvent.setup();
    await open(u);
    await u.type(counted(), '  ');
    await u.click(submit());
    expect(within(dialog()).getByText("Enter the quantity you counted, or 0 if there's none.")).toBeInTheDocument();
    expect(counted()).toHaveFocus();
    expect(counted()).toHaveAttribute('aria-invalid', 'true');
    expect(sent).toEqual([]);
  });

  it('the preview: exact, with the unit spoken as its word, tied to Record count; the matching sentence; nothing for text', async () => {
    server([]);
    show(itemView({ rows: rowsOf(level(1, { qty_on_hand: '1234567890123.123456' })) }));
    const u = userEvent.setup();
    await open(u);
    await u.type(counted(), '1234567890123.123457');
    const preview = within(dialog()).getByText(/^Change: /);
    expect(shownText(preview)).toBe('Change: +0.000001. The record would go from 1234567890123.123456 BOX to 1234567890123.123457 BOX.');
    expect(atText(preview)).toBe('Change: +0.000001. The record would go from 1234567890123.123456 boxes to 1234567890123.123457 boxes.');
    expect(submit()).toHaveAccessibleDescription(expect.stringMatching(/^Change: \+0\.000001\./));
    await u.clear(counted());
    await u.type(counted(), '01234567890123.1234560');
    expect(within(dialog()).queryByText(/^Change: /)).toBeNull(); // 14 digits before the point is no count
    await u.clear(counted());
    await u.type(counted(), '1234567890123.123456');
    expect(submit()).toHaveAccessibleDescription('Same as the record. Record count checks it and changes nothing, so no reason is needed.');
    for (const text of ['abc', '-5', '1,5']) {
      await u.clear(counted());
      await u.type(counted(), text);
      expect(submit()).toHaveAccessibleDescription('');
    }
  });

  it('what is sent: the version and figure the form opened with, although the rows were replaced meanwhile', async () => {
    const { sent } = server([movement()]);
    const { again } = show();
    const u = userEvent.setup();
    await open(u);
    again(itemView({ rows: rowsOf(level(1, { qty_on_hand: '6.000000', version: 5 }), B2) }));
    expect(shownText(dialog().querySelector('dd:last-of-type')!)).toMatch(/^5 BOX/);
    await record(u, '8');
    await gone();
    expect(sent.map((r) => r.parsed)).toEqual([{ inventory_item_id: I1, storage_location_id: L1, counted_quantity: '8', version: 4, note: 'Found some' }]);
  });

  it('a form opened on another row starts empty, and sends that row’s own version under its own key', async () => {
    const { sent } = server(['lost', movement('-1.000000')]);
    show();
    const u = userEvent.setup();
    await open(u);
    await record(u, '8');
    await screen.findByText("We couldn't reach the server.");
    await u.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    await open(u, COUNT_B);
    expect(counted()).toHaveValue('');
    await record(u, '1');
    await gone();
    expect(sent.map((r) => [r.parsed.storage_location_id, r.parsed.version])).toEqual([[L1, 4], [L2, 9]]);
    expect(keyOf(sent[1]!)).not.toBe(keyOf(sent[0]!));
  });
});

describe('Count — recorded', () => {
  it('closes, focuses the same Count, shows and says the outcome once, changes the row, and only then reads the page again', async () => {
    const answer = held();
    server([(answer.reply as () => Promise<Response>)()]);
    const { again } = show();
    const region = textsOf(status());
    const u = userEvent.setup();
    await open(u);
    await record(u, '8');
    expect(nav.refresh).not.toHaveBeenCalled();
    nav.refresh.mockImplementation(() => {
      // The order: the form is gone, focus is back and the sentence is out before the page is read.
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(button(COUNT_A)).toHaveFocus();
    });
    await act(async () => answer.release(movement()));
    await gone();
    expect(button(COUNT_A)).toHaveFocus();
    const box = outcome()!;
    expect(shownText(box)).toBe('Count recorded. A-01 now holds 8 BOX of WIDGET-1 (was 5, change +3).');
    expect(box.closest('[role],[aria-live]')).toBeNull();
    expect(box.compareDocumentPosition(screen.getByRole('table')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    region.stop();
    expect(region.texts.filter((t) => t !== '')).toEqual(['Count recorded. A-01 now holds 8 boxes of WIDGET-1 (was 5, change +3).']);
    expect(document.querySelectorAll('[role="status"]')).toHaveLength(2); // the second one only ever says Saving…
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    expect([onHand(1), onHand(2)]).toEqual(['8', '2']);
    // New rows always win, whatever was counted.
    again(itemView({ rows: rowsOf(level(1, { qty_on_hand: '7.000000', version: 6 }), B2) }));
    expect(onHand(1)).toBe('7');
  });

  it('after a press that got no answer: no "now holds", and the row waits for the page', async () => {
    const { sent } = server(['lost', movement()]);
    show();
    const u = userEvent.setup();
    await open(u);
    await record(u, '8');
    await screen.findByText("We couldn't reach the server.");
    await u.click(submit());
    await gone();
    expect(keyOf(sent[1]!)).toBe(keyOf(sent[0]!));
    expect(shownText(outcome()!)).toBe('Count recorded. WIDGET-1 in A-01 was counted at 8 BOX (was 5, change +3).');
    expect(status().textContent).toBe('Count recorded. WIDGET-1 in A-01 was counted at 8 boxes (was 5, change +3).');
    expect(onHand(1)).toBe('5');
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['007', '7', '7 BOX', '+2', '2.000000'],
    ['-0', '0', '0 BOX', '−5', '-5.000000'],
  ])('%s is sent as typed and shown as %s', async (typed, cell, shown, change, served) => {
    const { sent } = server([movement(served)]);
    show();
    const u = userEvent.setup();
    await open(u);
    await record(u, typed);
    await gone();
    expect(sent[0]!.parsed.counted_quantity).toBe(typed);
    expect(onHand(1)).toBe(cell);
    expect(shownText(outcome()!)).toBe(`Count recorded. A-01 now holds ${shown} of WIDGET-1 (was 5, change ${change}).`);
  });

  it('the outcome goes when a form opens', async () => {
    server([movement()]);
    show();
    const u = userEvent.setup();
    await open(u);
    await record(u, '8');
    await gone();
    await open(u, COUNT_B);
    expect(outcome()).toBeNull();
    expect(status().textContent).toBe('');
  });
});

describe('Count — matches the record', () => {
  it('needs no reason, closes, and is neither an error nor a recorded count', async () => {
    const { sent } = server([refused(STOCK_COUNT_REFUSAL.matches, 'The served sentence.')]);
    show();
    const u = userEvent.setup();
    await open(u);
    await record(u, '5.0', '');
    await gone();
    expect(sent[0]!.parsed.note).toBe(MATCHING_NOTE);
    expect(shownText(outcome()!)).toBe('Nothing to change: your count of WIDGET-1 in A-01 matches the record (5 BOX). Nothing was recorded.');
    expect(status().textContent).toBe('Nothing to change: your count of WIDGET-1 in A-01 matches the record (5 boxes). Nothing was recorded.');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(document.body.textContent).not.toMatch(/Not recorded|The served sentence/);
    expect(button(COUNT_A)).toHaveFocus();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });

  it('after a press that got no answer it doesn’t say nothing was recorded', async () => {
    server(['lost', refused(STOCK_COUNT_REFUSAL.matches, 'The served sentence.')]);
    show();
    const u = userEvent.setup();
    await open(u);
    await record(u, '8');
    await screen.findByText("We couldn't reach the server.");
    await u.click(submit());
    await gone();
    expect(shownText(outcome()!)).toBe('Nothing to change: your count of WIDGET-1 in A-01 matches the record (8 BOX).');
  });
});

describe('Count — the record moved', () => {
  it('both figures and what was counted; Count again takes the new version, empties Counted and keeps the note; no refresh while open', async () => {
    const { sent } = server([stale({ qty_on_hand: '6.000000', version: 5 }), movement('1.000000')]);
    show(itemView({ rows: [{ row: A1, marker: { ...NONE, quarantine: true }, warehouseCode: 'WH-1' }] }));
    const u = userEvent.setup();
    await open(u);
    await record(u, '8');
    // stock-st3a2-commit-red L-2 (UX TO CONFIRM): the stale banner is not a live region; the dialog moves focus to its
    // heading, which reads the heading and then the body once (as for the danger banners).
    const heading = await within(dialog()).findByText('Not recorded: the stock here changed while you were counting.');
    const alert = heading.parentElement!.parentElement!;
    expect(heading).toHaveFocus();
    expect(within(dialog()).queryByRole('alert')).toBeNull();
    expect(alert.closest('[role="alert"],[aria-live]')).toBeNull();
    expect(shownText(alert)).toContain('When you started, the record showed 5 BOX. It now shows 6 BOX. You counted 8.');
    expect(atText(alert)).toContain('the record showed 5 boxes. It now shows 6 boxes.');
    expect(shownText(alert)).toContain('Count this location again and enter what you find.');
    expect(within(alert).getByRole('link', { name: 'See what changed' })).toHaveAttribute('href', `/stock-movements?inventory_item_id=${I1}`);
    expect(within(dialog()).getByText('Quarantine')).toBeInTheDocument();
    expect(within(dialog()).queryByText('On record')).toBeNull();
    expect(within(dialog()).queryByRole('textbox')).toBeNull();
    expect(nav.refresh).not.toHaveBeenCalled();
    await u.click(within(dialog()).getByRole('button', { name: 'Count again' }));
    expect(counted()).toHaveFocus();
    expect([(counted() as HTMLInputElement).value, (note() as HTMLInputElement).value]).toEqual(['', 'Found some']);
    expect(shownText(dialog().querySelector('dd:last-of-type')!)).toMatch(/^6 BOX/);
    expect(nav.refresh).not.toHaveBeenCalled();
    await record(u, '7', '');
    await gone();
    expect(sent[1]!.parsed).toMatchObject({ counted_quantity: '7', version: 5, note: 'Found some' });
    expect(keyOf(sent[1]!)).toBe(keyOf(sent[0]!));
    expect(shownText(outcome()!)).toBe('Count recorded. A-01 now holds 7 BOX of WIDGET-1 (was 6, change +1).');
  });

  it('the same figure under a new version is said as such; closing after it reads the page again; no link without its permission', async () => {
    server([stale({ qty_on_hand: '5.000000', version: 6 })]);
    show(itemView({ canListMovements: false }));
    const u = userEvent.setup();
    await open(u);
    await record(u, '8');
    const alert = (await within(dialog()).findByText('Not recorded: the stock here changed while you were counting.')).parentElement!.parentElement!;
    expect(within(dialog()).queryByRole('alert')).toBeNull();
    expect(shownText(alert)).toContain('The record changed after you started, and shows 5 BOX again. You counted 8.');
    expect(within(alert).queryByRole('link')).toBeNull();
    await u.click(within(dialog()).getByRole('button', { name: 'Count again' }));
    await u.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    await gone();
    expect(outcome()).toBeNull();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a moved record whose new figure the answer doesn’t say', () => stale({ qty_on_hand: '6.000000' }), 'Not recorded: the stock here changed while you were counting.', 'The figure on record has changed since you started. You counted 8.', 'Close this to see it, then count again.'],
    ['an earlier press that was recorded', conflict, 'Not recorded', "Your earlier attempt was recorded, so this one wasn't. Close this to see the figure now on record. If it isn't right, count again.", ''],
  ])('%s: Close only, and the page is read only after Close', async (_name, answer, heading, body, next) => {
    const { sent } = server([answer()]);
    show();
    const u = userEvent.setup();
    await open(u);
    await record(u, '8');
    expect(await within(dialog()).findByText(heading)).toHaveFocus();
    expect(dialog().textContent).toContain(body);
    expect(dialog().textContent).toContain(next);
    expect(within(dialog()).getAllByRole('button').map((b) => b.textContent)).toEqual(['Close']);
    expect(within(dialog()).queryByText('On record')).toBeNull();
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    expect(nav.refresh).not.toHaveBeenCalled();
    await u.click(within(dialog()).getByRole('button', { name: 'Close' }));
    await gone();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    expect(outcome()).toBeNull();
    expect(button(COUNT_A)).toHaveFocus();
    expect(sent).toHaveLength(1);
  });
});

describe('Count — refused', () => {
  it.each([
    ['counting a quarantine location down', STOCK_COUNT_REFUSAL.countDownNeedsOwner],
    ['counting a held item up', STOCK_COUNT_REFUSAL.heldItemNeedsOwner],
    ['a busy record', 'transaction.contention'],
  ])('%s: the served sentence, the entries and Record count stay; closing then says and reads nothing', async (_name, rule) => {
    const { sent } = server([refused(rule, 'Exactly what the server said.'), refused(rule, 'Exactly what the server said.')]);
    show();
    const u = userEvent.setup();
    await open(u);
    await record(u, '8');
    expect(await within(dialog()).findByText('Not recorded')).toHaveFocus();
    expect(within(dialog()).getByText('Exactly what the server said.')).toBeInTheDocument();
    expect([(counted() as HTMLInputElement).value, (note() as HTMLInputElement).value]).toEqual(['8', 'Found some']);
    expect(counted()).not.toHaveAttribute('readonly');
    await u.click(submit());
    await waitFor(() => expect(sent).toHaveLength(2));
    await u.click(await within(dialog()).findByRole('button', { name: 'Cancel' }));
    await gone();
    expect(outcome()).toBeNull();
    expect(nav.refresh).not.toHaveBeenCalled();
  });

  it.each([
    ['an archived item', () => refused(STOCK_COUNT_REFUSAL.itemArchived, 'Exactly what the server said.'), 'Exactly what the server said.', COUNT_A],
    ['an archived warehouse', () => refused(STOCK_COUNT_REFUSAL.warehouseArchived, 'Exactly what the server said.'), 'Exactly what the server said.', COUNT_A],
    ['an archived location', () => refused(STOCK_COUNT_REFUSAL.locationArchived, 'Exactly what the server said.'), 'Exactly what the server said.', COUNT_A],
    ['an item or location that is gone', () => invalid(['/inventory_item_id', 'unknown_reference']), "We couldn't find that. It may have been deleted, or you may not have access.", COUNT_A],
    ['a refusal with no field and no sentence', () => invalid(['/version', 'required']), "This change wasn't made. Reload the page to see where things stand, then try again.", COUNT_A],
    ['a lost permission', () => problem(403, 'permission-denied', { required_permission: 'stock_movement.adjust' }), 'This needs the Correct stock levels by a count, and move stock between locations permission, which you no longer have. Your workspace administrator can grant it.', null],
  ])('%s: Close only, the entries readable, and the page read again after Close', async (_name, answer, body, focused) => {
    server([answer()]);
    show();
    const u = userEvent.setup();
    await open(u);
    await record(u, '8');
    expect(await within(dialog()).findByText('Not recorded')).toHaveFocus();
    expect(dialog().textContent).toContain(body);
    expect(within(dialog()).getAllByRole('button').map((b) => b.textContent)).toEqual(['Close']);
    expect(counted()).toHaveValue('8');
    expect(counted()).toHaveAttribute('readonly');
    await u.type(counted(), '{Enter}');
    expect(nav.refresh).not.toHaveBeenCalled();
    await u.click(within(dialog()).getByRole('button', { name: 'Close' }));
    await gone();
    expect(outcome()).toBeNull();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    // Count goes with the permission, so focus waits on the page's heading.
    expect(focused === null ? screen.getByRole('heading', { level: 1 }) : button(focused)).toHaveFocus();
  });

  it('both fields: each its own sentence, focus on the first, never the served text', async () => {
    server([invalid(['/note', 'blank'], ['/counted_quantity', 'negative']), invalid(['/note', 'too_long']), invalid(['/note', 'invalid_character']), invalid(['/counted_quantity', 'not_a_decimal'])]);
    show();
    const u = userEvent.setup();
    await open(u);
    await record(u, '-5', '');
    await within(dialog()).findByText("A count can't be less than zero. Enter everything you counted, not the difference.");
    expect(within(dialog()).getByText('Say why the stock is being corrected.')).toBeInTheDocument();
    expect(counted()).toHaveFocus();
    await u.click(submit());
    await within(dialog()).findByText('The note must be at most 500 characters.');
    expect(note()).toHaveFocus();
    expect(counted()).not.toHaveAttribute('aria-invalid');
    await u.click(submit());
    await within(dialog()).findByText("The note can't contain control characters other than tabs and line breaks.");
    expect(note()).toHaveFocus();
    await u.click(submit());
    await within(dialog()).findByText('Enter a number like 12 or 12.5. Use a point for decimals and no commas, with at most 13 digits before the point and 6 after it.');
    expect(document.body.textContent).not.toContain('The served text.');
    await u.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    expect(nav.refresh).not.toHaveBeenCalled();
  });
});

describe('Count — a note the server refuses for a character (FE-R94)', () => {
  it.each(['invalid_character', 'invalid_format'])('%s: the note is marked and takes the focus, with its own sentence', async (code) => {
    server([invalid(['/note', code])]);
    show();
    const u = userEvent.setup();
    await open(u);
    await record(u, '5', 'a note');
    await within(dialog()).findByText("The note can't contain control characters other than tabs and line breaks.");
    expect(note()).toHaveAttribute('aria-invalid', 'true');
    expect(note()).toHaveFocus();
    expect(counted()).not.toHaveAttribute('aria-invalid');
    expect(within(dialog()).queryByText('Not recorded')).toBeNull();
  });
});

const UNSURE = "We can't tell whether your count of WIDGET-1 in A-01 was recorded. Check its figure before you count it again.";
describe('Count — no answer', () => {
  it.each([
    ['no connection', () => 'lost' as const, "We couldn't reach the server.", true],
    ['a 5xx', () => json(500, {}), 'Something went wrong on our side.', false],
    ['a 201 that isn’t a recorded count', () => json(201, {}), 'Something went wrong on our side.', false],
    ['a 404', () => problem(404, 'not-found'), 'Something went wrong on our side.', false],
  ])('%s: the form stays; closing it says it can’t tell, once; it reads the page once, except with no connection (item 13: Refresh figures does); the reopened form keeps the key', async (_name, answer, heading, unreachable) => {
    const { sent } = server([answer(), conflict()]);
    show();
    const region = textsOf(status());
    const u = userEvent.setup();
    await open(u);
    await record(u, '8');
    expect(await within(dialog()).findByText(heading)).toHaveFocus();
    expect(within(dialog()).getByText("We can't tell whether the count was recorded. Keep this open and press Record count again: it won't be recorded twice.")).toBeInTheDocument();
    expect(counted()).toHaveValue('8');
    expect(nav.refresh).not.toHaveBeenCalled();
    await u.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    await gone();
    const said = unreachable ? `${UNSURE} ${STOCK_COUNT.mayBeOutOfDate}` : UNSURE;
    expect(outcome()!.textContent).toBe(unreachable ? `${said} ${STOCK_COUNT.refreshFigures}` : said);
    await waitFor(() => expect(region.texts.filter((t) => t !== '')).toEqual([said]));
    region.stop();
    expect(document.body.textContent).not.toContain('Count recorded');
    if (unreachable) {
      // M-T32's count twin (final RED item 13): no read on close after no connection; Refresh figures reads the page.
      expect(nav.refresh).not.toHaveBeenCalled();
      await u.click(screen.getByRole('button', { name: STOCK_COUNT.refreshFigures }));
      // ST3-R7: the hidden region's copy goes with the shown words.
      expect(document.body.textContent).not.toContain(STOCK_COUNT.mayBeOutOfDate);
    }
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    await open(u);
    await record(u, '9');
    await within(dialog()).findByText(/^Your earlier attempt was recorded/);
    expect(keyOf(sent[1]!)).toBe(keyOf(sent[0]!));
    await u.click(within(dialog()).getByRole('button', { name: 'Close' }));
    expect(outcome()).toBeNull();
  });

  // The server checks the permission and the body before it looks for the earlier press, so none of these says it wasn't recorded.
  it.each([
    ['a lost permission', () => problem(403, 'permission-denied', { required_permission: 'stock_movement.adjust' }), 'Close', /permission, which you no longer have/],
    ['a general refusal', () => invalid(['/version', 'required']), 'Close', /Check its figure before you count it again\./],
    ['a field to correct', () => invalid(['/note', 'blank']), 'Cancel', /Say why the stock is being corrected\./],
  ])('then %s, also in a reopened form: never Not recorded, and closing still says it can’t tell', async (_name, answer, close, body) => {
    server(['lost', answer()]);
    show();
    const u = userEvent.setup();
    await open(u);
    await record(u, '8');
    await screen.findByText("We couldn't reach the server.");
    await u.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    await gone();
    nav.refresh.mockClear();
    await open(u);
    await record(u, '8');
    await waitFor(() => expect(dialog().textContent).toMatch(body));
    expect(document.body.textContent).not.toContain('Not recorded');
    expect(document.body.textContent).not.toContain("This change wasn't made");
    if (close === 'Close') expect(within(dialog()).getByText("We can't tell whether your count of WIDGET-1 in A-01 was recorded.")).toHaveFocus();
    await u.click(within(dialog()).getByRole('button', { name: close }));
    await gone();
    expect(outcome()!.textContent).toBe(UNSURE);
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });

  it('then a refusal that comes after the look for the earlier press settles it: closing says nothing', async () => {
    server(['lost', refused(STOCK_COUNT_REFUSAL.itemArchived, 'Archived, the server said.')]);
    show();
    const u = userEvent.setup();
    await open(u);
    await record(u, '8');
    await screen.findByText("We couldn't reach the server.");
    await u.click(submit());
    expect(await within(dialog()).findByText('Not recorded')).toHaveFocus();
    await u.click(within(dialog()).getByRole('button', { name: 'Close' }));
    await gone();
    expect(outcome()).toBeNull();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });
});

describe('Count — one at a time', () => {
  it('while a count is being sent it can’t be sent again or closed, by any route; Saving… is said after a while', async () => {
    const answer = held();
    const { sent } = server([(answer.reply as () => Promise<Response>)()]);
    show();
    // A click on the dimmed page behind is a way to close, so it isn't checked for being clickable first.
    const u = userEvent.setup({ pointerEventsCheck: 0 });
    await open(u);
    await u.type(counted(), '8');
    await u.type(note(), 'Found some');
    // Two submissions in the same moment, before anything can be drawn again.
    const form = dialog().querySelector('form')!;
    act(() => {
      form.requestSubmit();
      form.requestSubmit();
    });
    await u.dblClick(submit());
    await u.type(counted(), '{Enter}');
    expect(submit()).toHaveAttribute('aria-busy', 'true');
    expect(within(dialog()).queryByRole('button', { name: 'Cancel' })).toBeNull();
    await u.keyboard('{Escape}');
    await u.click(document.querySelector('[data-state="open"]:not([role="dialog"])') ?? document.body);
    expect(dialog()).toBeInTheDocument();
    expect(sent).toHaveLength(1);
    await waitFor(() => expect([...document.querySelectorAll('[role="status"]')].map((r) => r.textContent)).toEqual(['', 'Saving…']), { timeout: 3000 });
    await act(async () => answer.release(movement()));
    await gone();
    expect(sent).toHaveLength(1);
    expect(shownText(outcome()!)).toMatch(/^Count recorded\./);
  });

  it('every Count waits while the page is read again, and keeps focus; they work again once it is', async () => {
    server([movement()]);
    let done!: () => void;
    nav.refresh.mockImplementation(() => new Promise<void>((r) => (done = r)));
    show();
    const u = userEvent.setup();
    await open(u);
    await record(u, '8');
    await gone();
    for (const name of [COUNT_A, COUNT_B]) {
      expect(button(name)).toHaveAttribute('aria-busy', 'true');
      await u.click(button(name));
      expect(screen.queryByRole('dialog')).toBeNull();
    }
    await act(async () => done());
    await waitFor(() => expect(button(COUNT_A)).not.toHaveAttribute('aria-busy'));
    expect(button(COUNT_B)).not.toHaveAttribute('aria-busy');
    await open(u, COUNT_B);
  });

  it('every Count waits while the location checks are retried, whose answer can ask for the page again', async () => {
    const answer = held();
    server([], () => (answer.reply as () => Promise<Response>)());
    show(itemView({ rows: [{ row: A1, marker: { ...NONE, unknown: true }, warehouseCode: 'WH-1' }] }));
    const u = userEvent.setup();
    await u.click(button('Retry'));
    expect(button(COUNT_A)).toHaveAttribute('aria-busy', 'true');
    await u.click(button(COUNT_A));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('Count — the unit in the one-location view', () => {
  it('is read when the form opens; until it answers the form works without it, and its arrival disturbs nothing', async () => {
    const answer = held();
    const { reads } = server([movement()], () => (answer.reply as () => Promise<Response>)());
    show(locationView());
    const u = userEvent.setup();
    await open(u, COUNT_WIDGET);
    expect(reads).toEqual([expect.stringContaining(I1)]);
    expect(counted()).toHaveAccessibleDescription(expect.stringMatching(/^\s*In the item's unit\. Enter everything/));
    const box = counted();
    await u.type(box, '8');
    await act(async () => answer.release(itemAnswer()));
    await waitFor(() => expect(counted()).toHaveAccessibleDescription(expect.stringMatching(/^boxes\. Enter everything/)));
    expect(counted()).toBe(box);
    expect(box).toHaveFocus();
    expect(box).toHaveValue('8');
    await record(u, '', 'Found some');
    await gone();
    expect(status().textContent).toBe('Count recorded. A-01 now holds 8 boxes of WIDGET-1 (was 5, change +3).');
  });

  it.each([
    ['fails', () => 'lost' as const],
    ['is refused', () => problem(403, 'permission-denied', { required_permission: 'stock_movement.adjust' })],
    ['names another item', () => itemAnswer({ id: I2 })],
  ])('when the read %s, the count goes ahead with bare figures', async (_name, answer) => {
    server([movement()], answer);
    show(locationView());
    const u = userEvent.setup();
    await open(u, COUNT_WIDGET);
    await record(u, '8');
    await gone();
    expect(shownText(outcome()!)).toBe('Count recorded. A-01 now holds 8 of WIDGET-1 (was 5, change +3).');
  });

  it('a unit answered after the record moved still reaches the two figures (stock-st3a2-commit-red L-3)', async () => {
    const answer = held();
    server([stale({ qty_on_hand: '6.000000', version: 5 })], () => (answer.reply as () => Promise<Response>)());
    show(locationView());
    const u = userEvent.setup();
    await open(u, COUNT_WIDGET);
    await record(u, '8');
    const heading = await within(dialog()).findByText('Not recorded: the stock here changed while you were counting.');
    const banner = heading.parentElement!.parentElement!;
    expect(shownText(banner)).toContain('When you started, the record showed 5. It now shows 6. You counted 8.');
    await act(async () => answer.release(itemAnswer()));
    await waitFor(() => expect(shownText(banner)).toContain('When you started, the record showed 5 BOX. It now shows 6 BOX. You counted 8.'));
  });

  it('is not read without the item’s permission, nor in the one-item view', async () => {
    const { reads } = server([]);
    const { unmount } = show(locationView({ canOpenItem: false }));
    await open(userEvent.setup(), COUNT_WIDGET);
    unmount();
    show();
    await open(userEvent.setup());
    expect(reads).toEqual([]);
  });

  it('an answer for a form closed meanwhile never reaches the next one', async () => {
    const first = held();
    const second = held();
    server([], (url) => (url.includes(I1) ? (first.reply as () => Promise<Response>)() : (second.reply as () => Promise<Response>)()));
    show(locationView());
    const u = userEvent.setup();
    await open(u, COUNT_WIDGET);
    await u.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    await open(u, COUNT_ZED);
    await act(async () => first.release(itemAnswer({ archived_at: '2026-12-01T00:00:00Z' })));
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    expect(counted()).toHaveAccessibleDescription(expect.stringMatching(/^\s*In the item's unit\./));
    expect(dialog().textContent).not.toContain('archived');
  });

  it('an archived item is said above the fields, and the form stays usable: the server decides', async () => {
    const { sent } = server([movement()], () => itemAnswer({ archived_at: '2026-12-01T00:00:00Z' }));
    show(locationView());
    const u = userEvent.setup();
    await open(u, COUNT_WIDGET);
    expect(await within(dialog()).findByText("WIDGET-1 is archived, so its stock can't be counted until it's restored.")).toBeInTheDocument();
    await record(u, '8');
    await gone();
    expect(sent).toHaveLength(1);
  });
});

describe('Count — the words', () => {
  it('nothing in the form or after it says what can be picked, and the one action is the count', async () => {
    server([movement()]);
    show();
    const u = userEvent.setup();
    await open(u);
    await u.type(counted(), '8');
    const words = /\b(available|in stock|out of stock|reserved|pickable|free|adjust\w*|undo|version)\b/i;
    expect(dialog().textContent).not.toMatch(words);
    expect(within(dialog()).getAllByRole('button').map((b) => b.textContent)).toEqual([STOCK_COUNT.cancel, STOCK_COUNT.submit]);
    await u.type(note(), 'x');
    await u.click(submit());
    await gone();
    expect(document.body.textContent).not.toMatch(words);
  });
});

describe('Count — the form on its own', () => {
  it('a call that throws is a lost answer: the form stays, and closing says it can’t tell', async () => {
    const onClose = vi.fn();
    render(
      <TooltipProvider>
        <CountDialog
          item={{ sku: 'WIDGET-1', name: 'Widget' }}
          location={{ code: 'A-01', badges: null }}
          warehouse={{ code: null, name: 'Main' }}
          marker={NONE}
          itemHeld={false}
          opened={{ figure: '5.000000', version: 4 }}
          unit={null}
          itemArchived={false}
          count={() => Promise.reject(new Error('thrown'))}
          permission={null}
          changesHref={null}
          onSending={() => {}}
          onClose={onClose}
          fallbackFocusRef={{ current: null }}
        />
      </TooltipProvider>,
    );
    const u = userEvent.setup();
    await record(u, '8');
    expect(await within(dialog()).findByText("We couldn't reach the server.")).toHaveFocus();
    await u.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledWith({ kind: 'closed', unsure: true, reread: true, lostAccess: false, unreachable: true });
  });
});

// On a phone the line is above a long table and focus is on a row. The page is scrolled to the line and focus stays on the
// row. jsdom scrolls nothing, so these tests read the calls and their order.
describe('Count — the outcome is brought into view (stock-outcome-offscreen-design.md)', () => {
  type Call = { did: 'focus' | 'scroll' | 'read'; el: Element | null; args: unknown[]; shown: string | null };
  let log: Call[] = [];
  beforeEach(() => {
    log = [];
    const realFocus = HTMLElement.prototype.focus;
    vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (this: HTMLElement, ...args: [FocusOptions?]) {
      log.push({ did: 'focus', el: this, args, shown: outcome()?.textContent ?? null });
      realFocus.apply(this, args);
    });
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element, ...args: unknown[]) {
      log.push({ did: 'scroll', el: this, args, shown: outcome()?.textContent ?? null });
    });
    nav.refresh.mockImplementation(() => void log.push({ did: 'read', el: null, args: [], shown: null }));
  });
  afterEach(() => vi.restoreAllMocks());
  const scrolls = () => log.filter((c) => c.did === 'scroll');
  /** The closed window gives focus back on a timer of its own, so what follows it is read one timer later. */
  const closed = async () => {
    await gone();
    await act(() => new Promise<void>((done) => setTimeout(done, 0)));
  };

  it('matches the record: one scroll, to the line once it is shown, after focus is back on the row and before the page is read', async () => {
    server([refused(STOCK_COUNT_REFUSAL.matches, 'The served sentence.')]);
    show();
    const u = userEvent.setup();
    await open(u, COUNT_B);
    await record(u, '2', '');
    await closed();
    expect(scrolls()).toHaveLength(1);
    const [scroll] = scrolls();
    expect(scroll!.el).toBe(outcome());
    expect(outcome()!.className).toMatch(/\b_outcome_/); // it stops below the top bar
    expect(scroll!.args).toEqual([{ block: 'nearest' }]);
    expect(scroll!.shown).toBe(outcome()!.textContent);
    const at = log.indexOf(scroll!);
    expect(log.slice(0, at).filter((c) => c.did === 'focus').at(-1)!.el).toBe(button(COUNT_B));
    expect(log.slice(at + 1).map((c) => c.did)).toEqual(['read']);
    expect(button(COUNT_B)).toHaveFocus();
  });

  it('closed when it can’t be told whether the count was recorded: scrolled to, and the page isn’t read', async () => {
    server(['lost']);
    show();
    const u = userEvent.setup();
    await open(u);
    await record(u, '8');
    await screen.findByText("We couldn't reach the server.");
    await u.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    await closed();
    expect(scrolls().map((c) => c.el)).toEqual([outcome()]);
    expect(nav.refresh).not.toHaveBeenCalled();
  });

  it('recorded, and its row still there after the read: the row shows the new figure, so nothing scrolls', async () => {
    server([movement()]);
    const { again } = show();
    const u = userEvent.setup();
    await open(u, COUNT_B);
    await record(u, '8');
    await closed();
    expect(outcome()).not.toBeNull();
    expect(onHand(2)).toBe('8');
    again(itemView({ rows: rowsOf(A1, level(2, { ...B2, qty_on_hand: '8.000000', version: 10 })) }));
    expect(onHand(2)).toBe('8');
    expect(scrolls()).toEqual([]);
    expect(button(COUNT_B)).toHaveFocus();
  });

  it('recorded after a press that got no answer: the row still shows the old figure, so it is scrolled to', async () => {
    server(['lost', movement()]);
    show();
    const u = userEvent.setup();
    await open(u);
    await record(u, '8');
    await screen.findByText("We couldn't reach the server.");
    await u.click(submit());
    await closed();
    expect(onHand(1)).toBe('5');
    expect(scrolls().map((c) => c.el)).toEqual([outcome()]);
  });

  it('in the one-location view too: a match scrolls, a recorded count of a row on the page doesn’t', async () => {
    server([movement(), refused(STOCK_COUNT_REFUSAL.matches, 'The served sentence.')], () => itemAnswer());
    show(locationView());
    const u = userEvent.setup();
    await open(u, COUNT_ZED);
    await record(u, '8');
    await closed();
    expect(scrolls()).toEqual([]);
    await open(u, COUNT_WIDGET);
    await record(u, '5', '');
    await closed();
    expect(scrolls().map((c) => c.el)).toEqual([outcome()]);
  });

  it('cancelled with nothing sent: nothing to say, no scroll', async () => {
    server([]);
    show();
    const u = userEvent.setup();
    await open(u);
    await u.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    await closed();
    expect(outcome()).toBeNull();
    expect(scrolls()).toEqual([]);
  });

  it('scrolled to, the line stops below the top bar', () => {
    const css = readFileSync(path.resolve(__dirname, '../../src/app/(app)/stock/Stock.module.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(/\.outcome\s*\{([^}]*)\}/.exec(css)?.[1]).toContain('scroll-margin-block-start: calc(var(--size-topbar) + var(--space-4));');
  });
});
