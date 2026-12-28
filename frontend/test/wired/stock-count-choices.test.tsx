import type { ReactElement } from 'react';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => nav, usePathname: () => '/stock' }));
import { BffProvider } from '@/app/(app)/BffProvider';
import { SEARCH_SETTLE_MS } from '@/app/(app)/ArchivableList';
import { StockLevelsView, type ItemRow, type ItemViewProps, type LocationViewProps } from '@/app/(app)/stock/StockLevelsView';
import { TooltipProvider } from '@/components/ui/Tooltip';
import { STOCK_COUNT, STOCK_COUNT_ITEM_CHOICES, STOCK_COUNT_LOCATION_CHOICES, STOCK_LEVELS } from '@/copy/stock';
import type { CreateStockAdjustmentInput, StockLevel } from '@/lib/api/stock';
import type { Marker } from '@/lib/stock/marker';
import { json, problem, SID, TZ } from './harness';

// Stock ST-3b (stock-st3-design.md §8; UX stock-st3-ux-copy.md §1, §3.1, §4): counting where
// no row exists yet. The real view, pickers and Record count logic over the browser transport; every request read off the wire.

afterEach(() => {
  vi.unstubAllGlobals();
  for (const f of [nav.replace, nav.push, nav.refresh]) f.mockReset();
});

const W1 = 'a1000000-0000-4000-8000-000000000001';
const W2 = 'a2000000-0000-4000-8000-000000000002';
const L1 = 'b1000000-0000-4000-8000-000000000001';
const L2 = 'b2000000-0000-4000-8000-000000000002';
const L3 = 'b3000000-0000-4000-8000-000000000003';
const I1 = 'c1000000-0000-4000-8000-000000000001';
const I2 = 'c2000000-0000-4000-8000-000000000002';
const I3 = 'c3000000-0000-4000-8000-000000000003';
const NONE: Marker = { quarantine: false, locationArchived: false, warehouseArchived: false, unknown: false };
const A1: StockLevel = { id: 'd1000000-0000-4000-8000-000000000001', inventory_item: { id: I1, sku: 'WIDGET-1', name: 'Widget' }, storage_location: { id: L1, code: 'A-01' }, warehouse: { id: W1, name: 'Main' }, qty_on_hand: '5.000000', unit_of_measure_code: 'BOX', version: 4, place_status: { quarantine: false, location_archived: false, warehouse_archived: false } };
const COUNTS = { canCount: true, countPermission: 'stock_movement.adjust', canListMovements: true, locationChoicePermissions: { warehouses: 'warehouse.view', locations: 'storage_location.view' } } as const;
const locationView = (over: Partial<LocationViewProps> = {}): LocationViewProps => ({
  scope: 'location',
  warehouse: { id: W1, code: 'WH-1', name: 'Main' },
  location: { id: L1, code: 'A-01' },
  marker: NONE,
  rows: [A1],
  tenantHasRows: true,
  canOpenItem: false,
  canListOrders: true,
  canCountNew: true,
  itemsPermission: 'inventory_item.view',
  ...COUNTS,
  ...over,
});
const rowsOf = (...rows: StockLevel[]): ItemRow[] => rows.map((row) => ({ row, marker: NONE, warehouseCode: 'WH-1' }));
const itemView = (over: Partial<ItemViewProps> = {}): ItemViewProps => ({ scope: 'item', itemId: I1, item: { sku: 'WIDGET-1', name: 'Widget', unit: 'BOX', archived: false }, rows: rowsOf(A1), tenantHasRows: true, canOpenItem: true, canListOrders: true, canCountNew: true, ...COUNTS, ...over });

// One unit per item (merge commit RED L-3): WIDGET-1 (I1) is BOX here as on its row `A1` and the item view.
const item = (id: string, sku: string, name = sku, unit = 'EA') => ({ id, sku, name, unit_of_measure_code: unit });
const items = (list: unknown[], over: Record<string, unknown> = {}) => json(200, { items: list, next_cursor: null, previous_cursor: null, tenant_has_rows: true, ...over });
const warehouse = (id: string, code: string, name: string) => ({ id, code, name, archived_at: null });
const location = (id: string, code: string, kind = 'bin') => ({ id, code, kind, archived_at: null });
const movement = () => json(201, { id: '61b2c3d4-0000-4000-8000-0000000000f1', quantity: '3.000000' });

/** Reads answered by `route`, counts answered 201; every request kept in order. */
function server(route: (path: string) => Response) {
  const reads: string[] = [];
  const sent: { readonly body: CreateStockAdjustmentInput; readonly key: string | null }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const path = String(input).replace(/^.*\/bff\/api\/v1/, '').replace(/^.*\/bff\/api/, '');
      if ((init.method ?? 'GET') === 'POST') {
        sent.push({ body: JSON.parse(String(init.body)) as CreateStockAdjustmentInput, key: new Headers(init.headers).get('Idempotency-Key') });
        return movement();
      }
      reads.push(path);
      return route(path);
    }),
  );
  return { reads, sent };
}

const page = (props: ItemViewProps | LocationViewProps): ReactElement => (
  <TooltipProvider>
    <BffProvider session={{ sid: SID, tz: TZ }} reload={() => {}}>
      <StockLevelsView {...props} />
    </BffProvider>
  </TooltipProvider>
);
const dialog = () => screen.getByRole('dialog');
const settle = () => act(() => new Promise((r) => setTimeout(r, SEARCH_SETTLE_MS + 100)));
async function record(u: ReturnType<typeof userEvent.setup>, quantity: string, why = 'Found some') {
  await u.type(within(dialog()).getByRole('textbox', { name: 'Counted quantity' }), quantity);
  if (why !== '') await u.type(within(dialog()).getByRole('textbox', { name: 'Why does the count differ?' }), why);
  await u.click(within(dialog()).getByRole('button', { name: 'Record count' }));
}

describe('ST-3b — Count another item in this location', () => {
  it('entries: Count another item with rows, Count an item with none; absent without canCountNew or canCount', () => {
    server(() => items([]));
    const { unmount } = render(page(locationView()));
    expect(screen.getByRole('button', { name: STOCK_COUNT.countAnother })).toBeInTheDocument();
    unmount();
    const b = render(page(locationView({ rows: [] })));
    expect(screen.getByRole('button', { name: STOCK_COUNT.countFirst })).toBeInTheDocument();
    b.unmount();
    for (const over of [{ canCountNew: false }, { canCount: false }]) {
      const { unmount: u } = render(page(locationView(over)));
      expect(screen.queryByRole('button', { name: STOCK_COUNT.countAnother })).toBeNull();
      u();
    }
  });

  it('T-17: a new item sends version null against 0; choosing an item that has a row opens that row’s count with its version and key', async () => {
    const { reads, sent } = server(() => items([item(I1, 'WIDGET-1', 'Widget', 'BOX'), item(I2, 'NUT-5', 'Nut')]));
    const u = userEvent.setup();
    render(page(locationView()));
    await u.click(screen.getByRole('button', { name: STOCK_COUNT.countAnother }));
    await waitFor(() => expect(within(dialog()).getByRole('button', { name: STOCK_COUNT_ITEM_CHOICES.chooseItem('NUT-5') })).toBeInTheDocument());
    expect(reads).toEqual(['/items']);
    expect(within(dialog()).getByRole('columnheader', { name: STOCK_COUNT_ITEM_CHOICES.here })).toHaveTextContent('In this location');
    // Each item says whether it already has a row here.
    expect(within(dialog()).getByText(STOCK_COUNT_ITEM_CHOICES.alreadyHere('5'))).toBeInTheDocument();
    expect(within(dialog()).getByText(STOCK_COUNT_ITEM_CHOICES.notHere)).toBeInTheDocument();
    await u.click(within(dialog()).getByRole('button', { name: STOCK_COUNT_ITEM_CHOICES.chooseItem('NUT-5') }));
    expect(within(dialog()).getByRole('heading', { name: STOCK_COUNT.title('NUT-5', 'A-01') })).toBeInTheDocument();
    expect(within(dialog()).getByText(STOCK_COUNT.onRecordNoneHint)).toBeInTheDocument();
    expect(within(dialog()).queryByText(STOCK_COUNT.onRecordHint)).toBeNull();
    await record(u, '3');
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.body).toEqual({ inventory_item_id: I2, storage_location_id: L1, counted_quantity: '3', version: null, note: 'Found some' });

    // The row's own Count and the picker's choice of the same item share one key: one held key per item and location.
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await u.click(screen.getByRole('button', { name: STOCK_COUNT.countAnother }));
    await waitFor(() => expect(within(dialog()).getByRole('button', { name: STOCK_COUNT_ITEM_CHOICES.chooseItem('WIDGET-1') })).toBeInTheDocument());
    await u.click(within(dialog()).getByRole('button', { name: STOCK_COUNT_ITEM_CHOICES.chooseItem('WIDGET-1') }));
    expect(within(dialog()).getByText(STOCK_COUNT.onRecordHint)).toBeInTheDocument();
    // The choice's unit is used for a pair with a row too (the view here may not read the item).
    expect(within(dialog()).getByText(STOCK_COUNT.countedHint)).toBeInTheDocument();
    // ...and it is the item's one unit, BOX (final RED L-2: makes the one-unit-per-item fixture observable).
    expect(within(dialog()).getByRole('textbox', { name: STOCK_COUNT.counted })).toHaveAccessibleDescription(expect.stringMatching(/^boxes\. /));
    await record(u, '6');
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]!.body).toMatchObject({ inventory_item_id: I1, storage_location_id: L1, version: 4 });
    expect(sent[1]!.key).not.toBe(sent[0]!.key);
  });

  it('one held key per item and location: an unanswered press on the row, then the same item chosen from the list, resends that key', async () => {
    const keys: (string | null)[] = [];
    let first = true;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
        if ((init.method ?? 'GET') === 'POST') {
          keys.push(new Headers(init.headers).get('Idempotency-Key'));
          if (first) {
            first = false;
            throw new TypeError('Failed to fetch');
          }
          return movement();
        }
        return String(input).includes('/items') ? items([item(I1, 'WIDGET-1', 'Widget', 'BOX')]) : json(404, {});
      }),
    );
    const u = userEvent.setup();
    render(page(locationView()));
    await u.click(screen.getByRole('button', { name: 'Count WIDGET-1 — Widget' }));
    await record(u, '6');
    await waitFor(() => expect(keys).toHaveLength(1));
    await waitFor(() => expect(within(dialog()).getByRole('button', { name: STOCK_COUNT.cancel })).toBeInTheDocument());
    await u.click(within(dialog()).getByRole('button', { name: STOCK_COUNT.cancel }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await u.click(screen.getByRole('button', { name: STOCK_COUNT.countAnother }));
    await waitFor(() => expect(within(dialog()).getByRole('button', { name: STOCK_COUNT_ITEM_CHOICES.chooseItem('WIDGET-1') })).toBeInTheDocument());
    await u.click(within(dialog()).getByRole('button', { name: STOCK_COUNT_ITEM_CHOICES.chooseItem('WIDGET-1') }));
    await record(u, '6');
    await waitFor(() => expect(keys).toHaveLength(2));
    expect(keys[1]).toBe(keys[0]);
  });

  it('Go back returns from the form to the choice', async () => {
    server(() => items([item(I2, 'NUT-5', 'Nut')]));
    const u = userEvent.setup();
    render(page(locationView()));
    await u.click(screen.getByRole('button', { name: STOCK_COUNT.countAnother }));
    await waitFor(() => expect(within(dialog()).getByRole('button', { name: STOCK_COUNT_ITEM_CHOICES.chooseItem('NUT-5') })).toBeInTheDocument());
    await u.click(within(dialog()).getByRole('button', { name: STOCK_COUNT_ITEM_CHOICES.chooseItem('NUT-5') }));
    await u.click(within(dialog()).getByRole('button', { name: STOCK_COUNT.back }));
    await waitFor(() => expect(within(dialog()).getByRole('button', { name: STOCK_COUNT_ITEM_CHOICES.chooseItem('NUT-5') })).toBeInTheDocument());
  });

  // stock-st3b-commit-red L-4 and L-5: where focus lands when the choice opens, on the switch to the form, and on Go back.
  it('focus: the choice opens on its search box; Choose moves it to Counted; Go back returns it to the search box', async () => {
    server(() => items([item(I2, 'NUT-5', 'Nut')]));
    const u = userEvent.setup();
    render(page(locationView()));
    await u.click(screen.getByRole('button', { name: STOCK_COUNT.countAnother }));
    await waitFor(() => expect(within(dialog()).getByRole('button', { name: STOCK_COUNT_ITEM_CHOICES.chooseItem('NUT-5') })).toBeInTheDocument());
    const search = () => within(dialog()).getByRole('searchbox', { name: STOCK_COUNT_ITEM_CHOICES.search });
    await waitFor(() => expect(search()).toHaveFocus());
    await u.click(within(dialog()).getByRole('button', { name: STOCK_COUNT_ITEM_CHOICES.chooseItem('NUT-5') }));
    await waitFor(() => expect(within(dialog()).getByRole('textbox', { name: STOCK_COUNT.counted })).toHaveFocus());
    await u.click(within(dialog()).getByRole('button', { name: STOCK_COUNT.back }));
    await waitFor(() => expect(within(dialog()).getByRole('button', { name: STOCK_COUNT_ITEM_CHOICES.chooseItem('NUT-5') })).toBeInTheDocument());
    await waitFor(() => expect(search()).toHaveFocus());
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    expect(search()).toHaveFocus();
  });

  /** Reads answer the item list; counts answer in order (a function throws: no answer). */
  function queued(posts: (Response | (() => never))[]) {
    const queue = [...posts];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: RequestInfo | URL, init: RequestInit = {}) => {
        if ((init.method ?? 'GET') !== 'POST') return items([item(I2, 'NUT-5', 'Nut')]);
        const next = queue.shift()!;
        return typeof next === 'function' ? next() : next;
      }),
    );
  }
  const noAnswer = (): never => {
    throw new TypeError('Failed to fetch');
  };
  async function chooseNut(u: ReturnType<typeof userEvent.setup>) {
    await u.click(screen.getByRole('button', { name: STOCK_COUNT.countAnother }));
    await waitFor(() => expect(within(dialog()).getByRole('button', { name: STOCK_COUNT_ITEM_CHOICES.chooseItem('NUT-5') })).toBeInTheDocument());
    await u.click(within(dialog()).getByRole('button', { name: STOCK_COUNT_ITEM_CHOICES.chooseItem('NUT-5') }));
    expect(within(dialog()).getByRole('button', { name: STOCK_COUNT.back })).toBeInTheDocument();
  }

  it('Go back never returns after a press: no answer, then a refusal of the entry; Cancel then says it may be recorded and reads again', async () => {
    queued([noAnswer, problem(422, 'validation-failed', { errors: [{ pointer: '/counted_quantity', code: 'negative', message: 'm' }] })]);
    const u = userEvent.setup();
    render(page(locationView()));
    await chooseNut(u);
    await record(u, '3');
    await waitFor(() => expect(within(dialog()).queryByRole('button', { name: STOCK_COUNT.back })).toBeNull());
    await u.click(within(dialog()).getByRole('button', { name: 'Record count' }));
    await waitFor(() => expect(within(dialog()).getByRole('textbox', { name: 'Counted quantity' })).toHaveAttribute('aria-invalid', 'true'));
    expect(within(dialog()).queryByRole('button', { name: STOCK_COUNT.back })).toBeNull();
    await u.click(within(dialog()).getByRole('button', { name: STOCK_COUNT.cancel }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.querySelector('[data-count-outcome]')?.textContent).toContain(STOCK_COUNT.unsure('NUT-5', 'A-01'));
    expect(nav.refresh).toHaveBeenCalled();
  });

  it('Go back never returns after a press: the record moved, then Count again', async () => {
    queued([problem(409, 'stale-record', { current: { qty_on_hand: '2.000000', version: 1 } })]);
    const u = userEvent.setup();
    render(page(locationView()));
    await chooseNut(u);
    await record(u, '3');
    await waitFor(() => expect(within(dialog()).getByRole('button', { name: STOCK_COUNT.countAgain })).toBeInTheDocument());
    await u.click(within(dialog()).getByRole('button', { name: STOCK_COUNT.countAgain }));
    await waitFor(() => expect(within(dialog()).getByRole('textbox', { name: 'Counted quantity' })).toBeInTheDocument());
    expect(within(dialog()).queryByRole('button', { name: STOCK_COUNT.back })).toBeNull();
  });

  it('T-18: live items only; the second page and a search reach the read (cursor, q), never archived or limit', async () => {
    const { reads } = server((p) => (p === '/items' ? items([item(I2, 'NUT-5')], { next_cursor: 'c-2' }) : p === '/items?after=c-2' ? items([item(I3, 'NEW-1')], { previous_cursor: 'c-1' }) : items([item(I3, 'NEW-1')])));
    const u = userEvent.setup();
    render(page(locationView()));
    await u.click(screen.getByRole('button', { name: STOCK_COUNT.countAnother }));
    await waitFor(() => expect(within(dialog()).getByRole('button', { name: 'Next' })).toBeInTheDocument());
    await u.click(within(dialog()).getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(within(dialog()).getByRole('button', { name: STOCK_COUNT_ITEM_CHOICES.chooseItem('NEW-1') })).toBeInTheDocument());
    await u.type(within(dialog()).getByRole('searchbox', { name: STOCK_COUNT_ITEM_CHOICES.search }), 'NE');
    await settle();
    await waitFor(() => expect(reads).toHaveLength(3));
    expect(reads).toEqual(['/items', '/items?after=c-2', '/items?q=NE']);
  });

  it('a 403 on the item read: the lost-permission sentence names the permission passed in', async () => {
    server(() => problem(403, 'permission-denied'));
    const u = userEvent.setup();
    render(page(locationView()));
    await u.click(screen.getByRole('button', { name: STOCK_COUNT.countAnother }));
    await waitFor(() => expect(screen.getByRole('dialog').textContent).toContain('This needs the View items permission'));
  });
});

describe('ST-3b — Count in another location', () => {
  const route = (p: string) =>
    p === '/warehouses'
      ? json(200, { items: [warehouse(W1, 'WH-1', 'Main'), warehouse(W2, 'WH-2', 'North')], next_cursor: null, tenant_has_rows: true })
      : p === `/warehouses/${W2}/locations`
        ? json(200, { items: [location(L2, 'B-02'), location(L3, 'Q-09', 'quarantine')], next_cursor: null })
        : p === `/warehouses/${W1}/locations`
          ? json(200, { items: [location(L1, 'A-01')], next_cursor: null })
          : json(404, {});

  it('entries: Count in another location with rows, Count in a location with none; not offered without a SKU', () => {
    server(route);
    const a = render(page(itemView()));
    expect(screen.getByRole('button', { name: STOCK_COUNT.countElsewhere })).toBeInTheDocument();
    a.unmount();
    const b = render(page(itemView({ rows: [] })));
    expect(screen.getByRole('button', { name: STOCK_COUNT.countSomewhere })).toBeInTheDocument();
    b.unmount();
    render(page(itemView({ rows: [], item: null })));
    expect(screen.queryByRole('button', { name: STOCK_COUNT.countSomewhere })).toBeNull();
  });

  it('T-17/T-18: live warehouses and locations only; a new location sends version null; the quarantine hint shows', async () => {
    const { reads, sent } = server(route);
    const u = userEvent.setup();
    render(page(itemView()));
    await u.click(screen.getByRole('button', { name: STOCK_COUNT.countElsewhere }));
    const w = await waitFor(() => within(dialog()).getByRole('combobox', { name: STOCK_COUNT_LOCATION_CHOICES.warehouse }));
    await waitFor(() => expect(within(w).getByRole('option', { name: 'WH-2 — North' })).toBeInTheDocument());
    // No location before a warehouse; Count in this location without one says what to do.
    await u.click(within(dialog()).getByRole('button', { name: STOCK_COUNT_LOCATION_CHOICES.next }));
    expect(within(dialog()).getByText(STOCK_COUNT_LOCATION_CHOICES.locationRequired)).toBeInTheDocument();
    await u.selectOptions(w, W2);
    const l = within(dialog()).getByRole('combobox', { name: STOCK_COUNT_LOCATION_CHOICES.location });
    await waitFor(() => expect(within(l).getByRole('option', { name: 'Q-09 — Quarantine' })).toBeInTheDocument());
    await u.selectOptions(l, L3);
    expect(dialog().textContent).toContain(STOCK_COUNT_LOCATION_CHOICES.notHere);
    await u.click(within(dialog()).getByRole('button', { name: STOCK_COUNT_LOCATION_CHOICES.next }));
    expect(within(dialog()).getByRole('heading', { name: STOCK_COUNT.title('WIDGET-1', 'Q-09') })).toBeInTheDocument();
    expect(dialog().textContent).toContain(STOCK_COUNT.quarantineHint);
    expect(within(dialog()).getByText(STOCK_COUNT.onRecordNoneHint)).toBeInTheDocument();
    await record(u, '2');
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.body).toEqual({ inventory_item_id: I1, storage_location_id: L3, counted_quantity: '2', version: null, note: 'Found some' });
    expect(reads).toEqual(['/warehouses', `/warehouses/${W2}/locations`]);
  });

  // UX §14.2 (stock-st3b-commit-red L-3): a 403 on either read names that read's permission where its select would be.
  const CHOICE_CODES = { warehouses: 'warehouse.view', locations: 'storage_location.view' } as const;
  const sentence = (label: string) => `${STOCK_COUNT_LOCATION_CHOICES.forbidden.before}${label}${STOCK_COUNT_LOCATION_CHOICES.forbidden.after}`;
  it('UX §14.2: ListWarehouses answers 403: its lost-permission sentence, no select, no Count in this location; Go back stays', async () => {
    server((p) => (p === '/warehouses' ? problem(403, 'permission-denied') : route(p)));
    const u = userEvent.setup();
    render(page(itemView({ locationChoicePermissions: CHOICE_CODES })));
    await u.click(screen.getByRole('button', { name: STOCK_COUNT.countElsewhere }));
    await waitFor(() => expect(dialog().textContent).toContain(sentence('View warehouses')));
    expect(dialog().textContent).not.toContain(STOCK_COUNT_LOCATION_CHOICES.warehousesLoadFailed);
    expect(within(dialog()).queryByRole('combobox')).toBeNull();
    expect(within(dialog()).queryByRole('button', { name: STOCK_COUNT_LOCATION_CHOICES.next })).toBeNull();
    expect(within(dialog()).getByRole('button', { name: STOCK_COUNT_LOCATION_CHOICES.dismiss })).toBeInTheDocument();
  });

  it('UX §14.2: ListStorageLocations answers 403: the warehouse select stays, the location select is replaced by its sentence', async () => {
    server((p) => (p === `/warehouses/${W2}/locations` ? problem(403, 'permission-denied') : route(p)));
    const u = userEvent.setup();
    render(page(itemView({ locationChoicePermissions: CHOICE_CODES })));
    await u.click(screen.getByRole('button', { name: STOCK_COUNT.countElsewhere }));
    const w = await waitFor(() => within(dialog()).getByRole('combobox', { name: STOCK_COUNT_LOCATION_CHOICES.warehouse }));
    await waitFor(() => expect(within(w).getByRole('option', { name: 'WH-2 — North' })).toBeInTheDocument());
    await u.selectOptions(w, W2);
    await waitFor(() => expect(dialog().textContent).toContain(sentence('View locations')));
    expect(dialog().textContent).not.toContain(STOCK_COUNT_LOCATION_CHOICES.locationsLoadFailed);
    expect(within(dialog()).queryByRole('combobox', { name: STOCK_COUNT_LOCATION_CHOICES.location })).toBeNull();
    expect(within(dialog()).getByRole('combobox', { name: STOCK_COUNT_LOCATION_CHOICES.warehouse })).toBeInTheDocument();
    expect(within(dialog()).queryByRole('button', { name: STOCK_COUNT_LOCATION_CHOICES.next })).toBeNull();
    // Another warehouse's list answers: the location select comes back.
    await u.selectOptions(w, W1);
    await waitFor(() => expect(within(dialog()).getByRole('combobox', { name: STOCK_COUNT_LOCATION_CHOICES.location })).toBeInTheDocument());
  });

  it('UX §14.2: a server error on the read still says it could not be loaded (not the permission sentence)', async () => {
    server((p) => (p === '/warehouses' ? json(500, {}) : route(p)));
    const u = userEvent.setup();
    render(page(itemView({ locationChoicePermissions: CHOICE_CODES })));
    await u.click(screen.getByRole('button', { name: STOCK_COUNT.countElsewhere }));
    await waitFor(() => expect(dialog().textContent).toContain(STOCK_COUNT_LOCATION_CHOICES.warehousesLoadFailed));
    expect(dialog().textContent).not.toContain(STOCK_COUNT_LOCATION_CHOICES.forbidden.after);
  });

  // stock-st3b-commit-red L-4 and L-5, for the location choice.
  it('focus: the choice opens on its warehouse select; Count in this location moves it to Counted; Go back returns it to the warehouse select', async () => {
    server(route);
    const u = userEvent.setup();
    render(page(itemView()));
    await u.click(screen.getByRole('button', { name: STOCK_COUNT.countElsewhere }));
    const warehouseSelect = () => within(dialog()).getByRole('combobox', { name: STOCK_COUNT_LOCATION_CHOICES.warehouse });
    await waitFor(() => expect(within(warehouseSelect()).getByRole('option', { name: 'WH-1 — Main' })).toBeInTheDocument());
    await waitFor(() => expect(warehouseSelect()).toHaveFocus());
    await u.selectOptions(warehouseSelect(), W1);
    const l = within(dialog()).getByRole('combobox', { name: STOCK_COUNT_LOCATION_CHOICES.location });
    await waitFor(() => expect(within(l).getByRole('option', { name: 'A-01 — Bin' })).toBeInTheDocument());
    await u.selectOptions(l, L1);
    await u.click(within(dialog()).getByRole('button', { name: STOCK_COUNT_LOCATION_CHOICES.next }));
    await waitFor(() => expect(within(dialog()).getByRole('textbox', { name: STOCK_COUNT.counted })).toHaveFocus());
    await u.click(within(dialog()).getByRole('button', { name: STOCK_COUNT.back }));
    await waitFor(() => expect(warehouseSelect()).toHaveFocus());
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    expect(warehouseSelect()).toHaveFocus();
  });

  // ST3-R3 (st3-r3-red.md item 6; UX §14.3 Revision 1 FINAL): Go back keeps the place; a kept value no longer listed is said once.
  describe('ST3-R3 — Go back keeps the warehouse and location', () => {
    type Reply = Response | Promise<Response>;
    const live = { warehouses: [warehouse(W1, 'WH-1', 'Main'), warehouse(W2, 'WH-2', 'North')] as unknown[], w2: [location(L2, 'B-02'), location(L3, 'Q-09', 'quarantine')] as unknown[], w2Reply: null as (() => Reply) | null };
    const reset = () => {
      live.warehouses = [warehouse(W1, 'WH-1', 'Main'), warehouse(W2, 'WH-2', 'North')];
      live.w2 = [location(L2, 'B-02'), location(L3, 'Q-09', 'quarantine')];
      live.w2Reply = null;
    };
    const stub = () =>
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL): Promise<Response> => {
          const path = String(input).replace(/^.*\/bff\/api\/v1/, '').replace(/^.*\/bff\/api/, '');
          if (path === '/warehouses') return json(200, { items: live.warehouses, next_cursor: null, tenant_has_rows: true });
          if (path === `/warehouses/${W2}/locations`) return live.w2Reply !== null ? live.w2Reply() : json(200, { items: live.w2, next_cursor: null });
          if (path === `/warehouses/${W1}/locations`) return json(200, { items: [location(L1, 'A-01')], next_cursor: null });
          return json(404, {});
        }),
      );
    const warehouseSelect = () => within(dialog()).getByRole('combobox', { name: STOCK_COUNT_LOCATION_CHOICES.warehouse });
    const locationSelect = () => within(dialog()).getByRole('combobox', { name: STOCK_COUNT_LOCATION_CHOICES.location });
    const announced = () => [...dialog().querySelectorAll('[role="status"]')].map((n) => n.textContent ?? '');
    /** Opens the choice, picks W2 and `at`, goes to the form, then changes the lists with `meanwhile` and presses Go back. */
    async function chooseThenBack(u: ReturnType<typeof userEvent.setup>, at: string, meanwhile: () => void = () => {}) {
      render(page(itemView({ locationChoicePermissions: { warehouses: 'warehouse.view', locations: 'storage_location.view' } })));
      await u.click(screen.getByRole('button', { name: STOCK_COUNT.countElsewhere }));
      await waitFor(() => expect(within(warehouseSelect()).getByRole('option', { name: 'WH-2 — North' })).toBeInTheDocument());
      await u.selectOptions(warehouseSelect(), W2);
      await waitFor(() => expect(within(locationSelect()).getByRole('option', { name: at === L2 ? 'B-02 — Bin' : 'Q-09 — Quarantine' })).toBeInTheDocument());
      await u.selectOptions(locationSelect(), at);
      await u.click(within(dialog()).getByRole('button', { name: STOCK_COUNT_LOCATION_CHOICES.next }));
      await within(dialog()).findByRole('textbox', { name: STOCK_COUNT.counted });
      meanwhile();
      await u.click(within(dialog()).getByRole('button', { name: STOCK_COUNT.back }));
    }

    it('(a) both values are kept, focus stays on Warehouse, and nothing is said', async () => {
      reset();
      stub();
      const u = userEvent.setup();
      await chooseThenBack(u, L2);
      await waitFor(() => expect(locationSelect()).toHaveValue(L2));
      expect(warehouseSelect()).toHaveValue(W2);
      expect(warehouseSelect()).toHaveFocus();
      expect(dialog().textContent).not.toContain("isn't listed any more");
    });

    it('(c) a kept location the re-read no longer lists: Location is empty, its hint says so, said once, not marked invalid', async () => {
      reset();
      stub();
      const u = userEvent.setup();
      await chooseThenBack(u, L3, () => {
        live.w2 = [location(L2, 'B-02')];
      });
      const said = STOCK_COUNT_LOCATION_CHOICES.noLongerListed('Q-09');
      await waitFor(() => expect(dialog().textContent).toContain(said));
      expect(warehouseSelect()).toHaveValue(W2);
      expect(locationSelect()).toHaveValue('');
      expect(locationSelect()).not.toHaveAttribute('aria-invalid', 'true');
      expect(announced().filter((t) => t === said)).toHaveLength(1);
      // The person's own change drops the hint at once.
      await u.selectOptions(locationSelect(), L2);
      expect(dialog().textContent).not.toContain(said);
    });

    it('(d) a kept warehouse no longer listed: both fields empty; the warehouse hint and the announcement use its name', async () => {
      reset();
      stub();
      const u = userEvent.setup();
      await chooseThenBack(u, L2, () => {
        live.warehouses = [warehouse(W1, 'WH-1', 'Main')];
      });
      const said = STOCK_COUNT_LOCATION_CHOICES.noLongerListed('North');
      await waitFor(() => expect(dialog().textContent).toContain(said));
      expect(warehouseSelect()).toHaveValue('');
      expect(locationSelect()).toHaveValue('');
      expect(announced().filter((t) => t === said)).toHaveLength(1);
    });

    it('(e) a failed or refused re-read keeps no preset and says nothing about it', async () => {
      for (const reply of [() => json(500, {}), () => problem(403, 'permission-denied')]) {
        reset();
        stub();
        const u = userEvent.setup();
        await chooseThenBack(u, L3, () => {
          live.w2Reply = reply;
        });
        await waitFor(() => expect(dialog().textContent).toMatch(/couldn't be loaded|no longer have/));
        expect(dialog().textContent).not.toContain("isn't listed any more");
        cleanup();
      }
    });

    it('(g) the person changes the warehouse before the kept location’s list arrives: no preset applied, nothing said', async () => {
      reset();
      stub();
      const u = userEvent.setup();
      let release: (r: Response) => void = () => {};
      await chooseThenBack(u, L3, () => {
        live.w2Reply = () => new Promise<Response>((r) => (release = r));
      });
      await waitFor(() => expect(warehouseSelect()).toHaveValue(W2));
      await u.selectOptions(warehouseSelect(), W1);
      await waitFor(() => expect(within(locationSelect()).getByRole('option', { name: 'A-01 — Bin' })).toBeInTheDocument());
      expect(locationSelect()).toHaveValue('');
      expect(dialog().textContent).not.toContain("isn't listed any more");
      expect(announced().join('')).toBe('');
      await act(async () => release(json(200, { items: [location(L2, 'B-02')], next_cursor: null })));
      live.w2Reply = null;
      await u.selectOptions(warehouseSelect(), W2);
      await waitFor(() => expect(within(locationSelect()).getByRole('option', { name: 'B-02 — Bin' })).toBeInTheDocument());
      expect(locationSelect()).toHaveValue('');
      expect(dialog().textContent).not.toContain("isn't listed any more");
      expect(announced().join('')).toBe('');
    });

    it('(h) changing the warehouse after the presets clears the location', async () => {
      reset();
      stub();
      const u = userEvent.setup();
      await chooseThenBack(u, L2);
      await waitFor(() => expect(locationSelect()).toHaveValue(L2));
      await u.selectOptions(warehouseSelect(), W1);
      await waitFor(() => expect(within(locationSelect()).getByRole('option', { name: 'A-01 — Bin' })).toBeInTheDocument());
      await u.selectOptions(warehouseSelect(), W2);
      await waitFor(() => expect(within(locationSelect()).getByRole('option', { name: 'B-02 — Bin' })).toBeInTheDocument());
      expect(locationSelect()).toHaveValue('');
    });
  });

  it('a location that already has a row opens that row’s count (its version)', async () => {
    const { sent } = server(route);
    const u = userEvent.setup();
    render(page(itemView()));
    await u.click(screen.getByRole('button', { name: STOCK_COUNT.countElsewhere }));
    const w = await waitFor(() => within(dialog()).getByRole('combobox', { name: STOCK_COUNT_LOCATION_CHOICES.warehouse }));
    await waitFor(() => expect(within(w).getByRole('option', { name: 'WH-1 — Main' })).toBeInTheDocument());
    await u.selectOptions(w, W1);
    const l = within(dialog()).getByRole('combobox', { name: STOCK_COUNT_LOCATION_CHOICES.location });
    await waitFor(() => expect(within(l).getByRole('option', { name: 'A-01 — Bin' })).toBeInTheDocument());
    await u.selectOptions(l, L1);
    expect(dialog().textContent).toContain(STOCK_COUNT_LOCATION_CHOICES.alreadyHere('5'));
    await u.click(within(dialog()).getByRole('button', { name: STOCK_COUNT_LOCATION_CHOICES.next }));
    await record(u, '7');
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.body).toMatchObject({ storage_location_id: L1, version: 4 });
  });

  it('some of the item is in quarantine elsewhere: said for a new place chosen here too', async () => {
    server(route);
    const u = userEvent.setup();
    const heldRow: StockLevel = { ...A1, id: 'd9000000-0000-4000-8000-000000000009', storage_location: { id: L3, code: 'Q-09' }, warehouse: { id: W2, name: 'North' } };
    render(page(itemView({ rows: [...rowsOf(A1), { row: heldRow, marker: { ...NONE, quarantine: true }, warehouseCode: 'WH-2' }] })));
    await u.click(screen.getByRole('button', { name: STOCK_COUNT.countElsewhere }));
    const w = await waitFor(() => within(dialog()).getByRole('combobox', { name: STOCK_COUNT_LOCATION_CHOICES.warehouse }));
    await waitFor(() => expect(within(w).getByRole('option', { name: 'WH-2 — North' })).toBeInTheDocument());
    await u.selectOptions(w, W2);
    const l = within(dialog()).getByRole('combobox', { name: STOCK_COUNT_LOCATION_CHOICES.location });
    await waitFor(() => expect(within(l).getByRole('option', { name: 'B-02 — Bin' })).toBeInTheDocument());
    await u.selectOptions(l, L2);
    await u.click(within(dialog()).getByRole('button', { name: STOCK_COUNT_LOCATION_CHOICES.next }));
    expect(within(dialog()).getByRole('heading', { name: STOCK_COUNT.title('WIDGET-1', 'B-02') })).toBeInTheDocument();
    expect(within(dialog()).getByRole('textbox', { name: STOCK_COUNT.counted })).toHaveAccessibleDescription(expect.stringContaining('Some of this item is in quarantine, so only an owner can count it up.'));
  });
});

describe('ST-3b — where no entry is offered (archived)', () => {
  it('location view: an archived location or warehouse offers no entry; with no rows its reason stands in its place', () => {
    server(() => items([]));
    for (const [marker, reason] of [
      [{ ...NONE, locationArchived: true }, STOCK_COUNT.archivedLocation('A-01')],
      [{ ...NONE, warehouseArchived: true }, STOCK_COUNT.archivedWarehouse('Main')],
    ] as const) {
      for (const rows of [[A1], []]) {
        const { unmount } = render(page(locationView({ marker, rows })));
        expect(screen.queryByRole('button', { name: STOCK_COUNT.countAnother })).toBeNull();
        expect(screen.queryByRole('button', { name: STOCK_COUNT.countFirst })).toBeNull();
        expect(screen.getAllByText(reason)).toHaveLength(1);
        unmount();
      }
    }
  });

  it('item view: an archived item offers no entry; with no rows its reason stands in its place', () => {
    server(() => items([]));
    for (const rows of [rowsOf(A1), []]) {
      const { unmount } = render(page(itemView({ item: { sku: 'WIDGET-1', name: 'Widget', unit: 'BOX', archived: true }, rows })));
      expect(screen.queryByRole('button', { name: STOCK_COUNT.countElsewhere })).toBeNull();
      expect(screen.queryByRole('button', { name: STOCK_COUNT.countSomewhere })).toBeNull();
      expect(screen.getAllByText(STOCK_COUNT.archivedItem('WIDGET-1'))).toHaveLength(1);
      unmount();
    }
  });
});

describe('ST-3b — copy', () => {
  it('noneYet names a count; onRecordNoneHint tells a person when to receive instead', () => {
    expect(STOCK_LEVELS.noneYet).toBe("No stock has been recorded yet. In this app, stock is recorded in a location when a delivery is received against a purchase order, or when it's counted there.");
    expect(STOCK_COUNT.onRecordNoneHint).toBe("Nothing of this item has been recorded here before. If it's from a delivery that hasn't been received yet, receive the purchase order instead.");
  });
});

// After a choice, focus goes back to the button above the table, and the counted row may be anywhere in it or not there yet.
describe('ST-3b — a recorded count that came from a choice brings its outcome into view (stock-outcome-offscreen-design.md)', () => {
  const route = (p: string) =>
    p === '/warehouses'
      ? json(200, { items: [warehouse(W1, 'WH-1', 'Main'), warehouse(W2, 'WH-2', 'North')], next_cursor: null, tenant_has_rows: true })
      : p === `/warehouses/${W2}/locations`
        ? json(200, { items: [location(L2, 'B-02'), location(L3, 'Q-09', 'quarantine')], next_cursor: null })
        : p === `/warehouses/${W1}/locations`
          ? json(200, { items: [location(L1, 'A-01')], next_cursor: null })
          : json(404, {});
  const scrolled = vi.fn();
  beforeEach(() => {
    scrolled.mockReset();
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
      scrolled(this);
    });
  });
  afterEach(() => vi.restoreAllMocks());
  const onlyTheLine = async () => {
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const line = document.querySelector('[data-count-outcome]');
    expect(line).not.toBeNull();
    expect(scrolled.mock.calls).toEqual([[line]]);
  };

  it.each([
    ['that already has a row', 'WIDGET-1', '6'],
    ['with no row yet', 'NUT-5', '3'],
  ])('Count another item, an item %s', async (_name, sku, quantity) => {
    server(() => items([item(I1, 'WIDGET-1', 'Widget', 'BOX'), item(I2, 'NUT-5', 'Nut')]));
    const u = userEvent.setup();
    render(page(locationView()));
    await u.click(screen.getByRole('button', { name: STOCK_COUNT.countAnother }));
    await u.click(await within(await screen.findByRole('dialog')).findByRole('button', { name: STOCK_COUNT_ITEM_CHOICES.chooseItem(sku) }));
    await record(u, quantity);
    await onlyTheLine();
    expect(screen.getByRole('button', { name: STOCK_COUNT.countAnother })).toHaveFocus();
  });

  it('Count in another location, a location that already has a row', async () => {
    server(route);
    const u = userEvent.setup();
    render(page(itemView()));
    await u.click(screen.getByRole('button', { name: STOCK_COUNT.countElsewhere }));
    const w = within(dialog()).getByRole('combobox', { name: STOCK_COUNT_LOCATION_CHOICES.warehouse });
    await within(w).findByRole('option', { name: 'WH-1 — Main' });
    await u.selectOptions(w, W1);
    const l = within(dialog()).getByRole('combobox', { name: STOCK_COUNT_LOCATION_CHOICES.location });
    await within(l).findByRole('option', { name: 'A-01 — Bin' });
    await u.selectOptions(l, L1);
    await u.click(within(dialog()).getByRole('button', { name: STOCK_COUNT_LOCATION_CHOICES.next }));
    await record(u, '6');
    await onlyTheLine();
    expect(screen.getByRole('button', { name: STOCK_COUNT.countElsewhere })).toHaveFocus();
  });
});
