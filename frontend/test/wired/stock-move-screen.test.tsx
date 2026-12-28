import { readFileSync } from 'node:fs';
import type { ReactElement } from 'react';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderToString } from 'react-dom/server';
import { hydrateRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => nav, usePathname: () => '/stock' }));
import { BffProvider } from '@/app/(app)/BffProvider';
import { countSentence, StockMoveHost, type StockMoveHostProps } from '@/app/(app)/stock/StockMoveHost';
import { StockLevelsView, type ItemRow, type ItemViewProps, type LocationViewProps } from '@/app/(app)/stock/StockLevelsView';
import { StockFailed } from '@/app/(app)/stock/StockStates';
import { TooltipProvider } from '@/components/ui/Tooltip';
import { REFUSED_WITHOUT_MESSAGE } from '@/copy/headings';
import { STOCK_COUNT, STOCK_LEVELS, STOCK_MOVE, STOCK_MOVE_DESTINATION } from '@/copy/stock';
import type { CreateStockTransferInput, StockLevel } from '@/lib/api/stock';
import type { Marker } from '@/lib/stock/marker';
import { clearTabStores } from '@/lib/bff/tabStore';
import { pendingMoves } from '@/lib/stock/pendingMoves';
import { figureKey, type StockFigures } from '@/lib/stock/results';
import { json, problem, refused, SID, TZ } from './harness';

// Stock ST-3c-2 (stock-st3c-design.md Revision 1 §3–§8, as fixed by stock-st3c-final-red.md H-A, M-A, M-B, L-1…L-11, item 13):
// Move on /stock, end to end: the real host, view, choice, form and Move stock logic over the browser transport, with the tab's
// sessionStorage as the store. `router.refresh()` is the page's only read; a "render" is a rerender with new props.

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  clearTabStores();
  sessionStorage.clear();
  for (const f of [nav.replace, nav.push, nav.refresh]) f.mockReset();
});

const VIEWER = 'e1b2c3d4-0000-4000-8000-0000000000a1';
const W1 = 'a1000000-0000-4000-8000-000000000001';
const W2 = 'a2000000-0000-4000-8000-000000000002';
const L1 = 'b1000000-0000-4000-8000-000000000001';
const L2 = 'b2000000-0000-4000-8000-000000000002';
const LQ = 'b3000000-0000-4000-8000-000000000003';
const I1 = 'c1000000-0000-4000-8000-000000000001';
const R1 = 'f1000000-0000-4000-8000-000000000001';
const R2 = 'f2000000-0000-4000-8000-000000000002';
const NONE: Marker = { quarantine: false, locationArchived: false, warehouseArchived: false, unknown: false };
const level = (n: number, over: Partial<StockLevel> = {}): StockLevel => ({
  id: `d${n}000000-0000-4000-8000-00000000000${n}`,
  inventory_item: { id: I1, sku: 'WIDGET-1', name: 'Widget' },
  storage_location: { id: L1, code: 'A-01' },
  warehouse: { id: W1, name: 'Main' },
  qty_on_hand: '12.000000',
  unit_of_measure_code: 'BOX',
  version: 4,
  place_status: { quarantine: false, location_archived: false, warehouse_archived: false },
  ...over,
});
const A1 = level(1);
const B2 = level(2, { storage_location: { id: L2, code: 'B-02' }, qty_on_hand: '3.000000' });
const ZERO = level(3, { storage_location: { id: LQ, code: 'Z-09' }, qty_on_hand: '0.000000' });
const rowsOf = (...rows: StockLevel[]): ItemRow[] => rows.map((row) => ({ row, marker: NONE, warehouseCode: 'WH-1' }));
const COUNTS = { canCount: true, countPermission: 'stock_movement.adjust', canListMovements: true, locationChoicePermissions: { warehouses: 'warehouse.view', locations: 'storage_location.view' } } as const;
const itemView = (over: Partial<ItemViewProps> = {}): ItemViewProps => ({ scope: 'item', itemId: I1, item: { sku: 'WIDGET-1', name: 'Widget', unit: 'BOX', archived: false }, rows: rowsOf(A1, B2), tenantHasRows: true, canOpenItem: true, canListOrders: true, canCountNew: true, ...COUNTS, ...over });
const locationView = (over: Partial<LocationViewProps> = {}): LocationViewProps => ({
  scope: 'location',
  warehouse: { id: W1, code: 'WH-1', name: 'Main' },
  location: { id: L1, code: 'A-01' },
  marker: NONE,
  rows: [A1],
  tenantHasRows: true,
  canOpenItem: false,
  canListOrders: true,
  canCountNew: false,
  ...COUNTS,
  ...over,
});
const figuresOf = (rows: readonly StockLevel[], marker: Marker = NONE): StockFigures => Object.fromEntries(rows.map((r) => [figureKey(r.inventory_item.id, r.storage_location.id), { qty: r.qty_on_hand, marker }]));
const host = (over: Partial<Omit<StockMoveHostProps, 'children'>> = {}): Omit<StockMoveHostProps, 'children'> => ({
  viewerId: VIEWER,
  canMove: true,
  movePermission: 'stock_movement.adjust',
  canListMovements: true,
  locationChoicePermissions: { warehouses: 'warehouse.view', locations: 'storage_location.view' },
  rowsReadId: R1,
  figures: figuresOf([A1, B2]),
  ...over,
});

const warehouse = (id: string, code: string, name: string) => ({ id, code, name, archived_at: null });
const location = (id: string, code: string, kind = 'bin') => ({ id, code, kind, archived_at: null });
const list = (items: unknown[]) => json(200, { items, next_cursor: null, previous_cursor: null, tenant_has_rows: true });
const outLeg = (quantity = '-5.000000', over: Record<string, unknown> = {}) =>
  json(201, { id: '61b2c3d4-0000-4000-8000-0000000000f1', quantity, occurred_at: '2026-12-14T02:00:00+00:00', reason: 'transfer_out', source_type: null, source_id: null, inventory_item: { id: I1, sku: 'WIDGET-1', name: 'Widget' }, storage_location: { id: L1, code: 'A-01' }, ...over });

type Answer = Response | 'lost';
/** Reads answered from the two lists; moves answered in order. */
function server(moves: Answer[], secondWarehouse = 'North') {
  const queue = [...moves];
  const sent: { readonly body: CreateStockTransferInput; readonly key: string | null }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = String(input);
      if ((init.method ?? 'GET') === 'POST') {
        sent.push({ body: JSON.parse(String(init.body)) as CreateStockTransferInput, key: new Headers(init.headers).get('Idempotency-Key') });
        const answer = queue.shift();
        if (answer === undefined || answer === 'lost') throw new TypeError('Failed to fetch');
        return answer;
      }
      if (url.endsWith('/locations')) {
        if (url.includes(W2)) return list([location(LQ, 'Q-01', 'quarantine')]);
        return list([location(L1, 'A-01'), location(L2, 'B-02'), location(LQ, 'Q-01', 'quarantine')]);
      }
      if (url.includes('/warehouses')) return list([warehouse(W1, 'WH-1', 'Main'), warehouse(W2, 'WH-2', secondWarehouse)]);
      return json(404, {});
    }),
  );
  return { sent };
}

const tree = (hostProps: Omit<StockMoveHostProps, 'children'>, child: ReactElement): ReactElement => (
  <TooltipProvider>
    <BffProvider session={{ sid: SID, tz: TZ }} reload={() => {}}>
      <StockMoveHost {...hostProps}>{child}</StockMoveHost>
    </BffProvider>
  </TooltipProvider>
);
const view = (props: ItemViewProps | LocationViewProps) => <StockLevelsView key={props.scope} {...props} />;
const show = (hostProps = host(), child: ReactElement = view(itemView())) => {
  const r = render(tree(hostProps, child));
  return { ...r, again: (h: Omit<StockMoveHostProps, 'children'>, c: ReactElement) => r.rerender(tree(h, c)) };
};
const dialog = () => screen.getByRole('dialog');
const moveRegion = () => document.querySelectorAll<HTMLElement>('[role="status"]')[0]!;
const moveLine = () => document.querySelector<HTMLElement>('[data-move-outcome]');
const MOVE_A = 'Move from A-01, WH-1 — Main';
const gone = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

async function chooseAndMove(u: ReturnType<typeof userEvent.setup>, quantity: string, to = 'B-02 — Bin', opener = MOVE_A) {
  await u.click(screen.getByRole('button', { name: opener }));
  const location = await within(dialog()).findByRole('combobox', { name: 'Location' });
  await waitFor(() => expect(within(location).getAllByRole('option').length).toBeGreaterThan(1));
  await u.selectOptions(location, within(location).getByRole('option', { name: to }));
  await u.click(within(dialog()).getByRole('button', { name: 'Move to this location' }));
  await u.type(await within(dialog()).findByRole('textbox', { name: 'Quantity to move' }), quantity);
  await u.click(within(dialog()).getByRole('button', { name: 'Move stock' }));
}

describe('Move — who sees it, and where it can’t be used (M-T19)', () => {
  it('absent without the code, with no word; one per row with it, beside Count', () => {
    const { unmount } = show(host({ canMove: false }));
    expect(screen.queryAllByRole('button', { name: /^Move/ })).toEqual([]);
    expect(document.body.textContent).not.toContain(STOCK_MOVE.nothingHere);
    unmount();
    show();
    expect(screen.getAllByRole('button', { name: /^Move from/ }).map((b) => b.getAttribute('aria-label'))).toEqual([MOVE_A, 'Move from B-02, WH-1 — Main']);
  });

  it('a row with none on record keeps a focusable Move, aria-disabled, with the reason beside the table', () => {
    show(host({ figures: figuresOf([A1, ZERO]) }), view(itemView({ rows: rowsOf(A1, ZERO) })));
    const zero = screen.getByRole('button', { name: 'Move from Z-09, WH-1 — Main' });
    expect(zero).toHaveAttribute('aria-disabled', 'true');
    expect(zero.getAttribute('aria-describedby')).toBeTruthy();
    expect(document.getElementById(zero.getAttribute('aria-describedby')!.split(' ').pop()!)!.textContent).toBe(STOCK_MOVE.nothingHere);
    zero.focus();
    expect(zero).toHaveFocus();
    expect(screen.getByRole('button', { name: MOVE_A })).not.toHaveAttribute('aria-disabled');
  });
});

describe('Move — the destination (M-T18, L-1)', () => {
  it('every live location is offered with its kind; the source is left out and said so; the item view shows on-record hints', async () => {
    server([]);
    show();
    const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: MOVE_A }));
    const loc = await within(dialog()).findByRole('combobox', { name: 'Location' });
    await waitFor(() => expect(within(loc).getAllByRole('option').map((o) => o.textContent)).toEqual(['Choose a location', 'B-02 — Bin', 'Q-01 — Quarantine']));
    for (const o of within(loc).getAllByRole('option')) expect(o).not.toBeDisabled();
    expect(dialog().textContent).toContain("A-01 isn't listed: it's where the stock is now.");
    await u.selectOptions(loc, 'B-02 — Bin');
    expect(dialog().textContent).toContain('On record here: 3');
  });

  it('the location view shows no on-record hint (figuresKnown false)', async () => {
    server([]);
    show(host({ figures: figuresOf([A1]) }), view(locationView()));
    const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: 'Move WIDGET-1 — Widget' }));
    const loc = await within(dialog()).findByRole('combobox', { name: 'Location' });
    await waitFor(() => expect(within(loc).getAllByRole('option').length).toBe(3));
    await u.selectOptions(loc, 'B-02 — Bin');
    expect(within(dialog()).queryByText(/On record here|None on record here/)).toBeNull();
  });

  it('the hold hint shows only for a known non-quarantine source moving to a served quarantine location (L-1)', async () => {
    server([]);
    const { unmount } = show();
    const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: MOVE_A }));
    const loc = await within(dialog()).findByRole('combobox', { name: 'Location' });
    await waitFor(() => expect(within(loc).getAllByRole('option').length).toBe(3));
    await u.selectOptions(loc, 'Q-01 — Quarantine');
    await u.click(within(dialog()).getByRole('button', { name: 'Move to this location' }));
    expect(await within(dialog()).findByText(STOCK_MOVE.holdHint('Q-01'))).toBeInTheDocument();
    unmount();
    // A source whose status is unknown: no hint.
    show(host(), view(itemView({ rows: [{ row: A1, marker: { ...NONE, unknown: true }, warehouseCode: 'WH-1' }] })));
    await u.click(screen.getByRole('button', { name: MOVE_A }));
    const loc2 = await within(dialog()).findByRole('combobox', { name: 'Location' });
    await waitFor(() => expect(within(loc2).getAllByRole('option').length).toBe(3));
    await u.selectOptions(loc2, 'Q-01 — Quarantine');
    await u.click(within(dialog()).getByRole('button', { name: 'Move to this location' }));
    await within(dialog()).findByRole('textbox', { name: 'Quantity to move' });
    expect(within(dialog()).queryByText(STOCK_MOVE.holdHint('Q-01'))).toBeNull();
    await u.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    await gone();
    cleanup();
    // A source known to be quarantine: the stock is held already, so no hint.
    show(host(), view(itemView({ rows: [{ row: A1, marker: { ...NONE, quarantine: true }, warehouseCode: 'WH-1' }] })));
    await u.click(screen.getByRole('button', { name: /^Move from A-01/ }));
    const loc3 = await within(dialog()).findByRole('combobox', { name: 'Location' });
    await waitFor(() => expect(within(loc3).getAllByRole('option').length).toBe(3));
    await u.selectOptions(loc3, 'Q-01 — Quarantine');
    await u.click(within(dialog()).getByRole('button', { name: 'Move to this location' }));
    await within(dialog()).findByRole('textbox', { name: 'Quantity to move' });
    expect(within(dialog()).queryByText(STOCK_MOVE.holdHint('Q-01'))).toBeNull();
  });
});

describe('Move — recorded, then the figures (M-T20, M-T20b, M-T21, L-3, L-5)', () => {
  it('201: said at once before any read; the pending entry is already gone; a new render id names both figures in the item view, once', async () => {
    const { sent } = server([outLeg()]);
    const r = show();
    const region = moveRegion();
    const u = userEvent.setup();
    await chooseAndMove(u, '5');
    await gone();
    expect(sent[0]!.body).toEqual({ inventory_item_id: I1, source_storage_location_id: L1, destination_storage_location_id: L2, quantity: '5', note: null });
    expect(moveLine()!.textContent).toBe('Moved 5 BOXboxes of WIDGET-1 from A-01 to B-02. Updating the figures…');
    expect(region.textContent).toBe('Moved 5 boxes of WIDGET-1 from A-01 to B-02. Updating the figures…');
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    expect(Object.keys(sessionStorage).filter((k) => k.includes('.move.'))).toEqual([]);
    const after = [level(1, { qty_on_hand: '7.000000' }), level(2, { storage_location: { id: L2, code: 'B-02' }, qty_on_hand: '8.000000' })];
    r.again(host({ rowsReadId: R2, figures: figuresOf(after) }), view(itemView({ rows: rowsOf(...after) })));
    await waitFor(() => expect(region.textContent).toBe('Moved 5 boxes of WIDGET-1 from A-01 to B-02. A-01 now holds 7 boxes, and B-02 now holds 8 boxes.'));
    expect(moveLine()!.textContent).toContain('A-01 now holds 7');
    region.textContent = '';
    r.again(host({ rowsReadId: R2, figures: figuresOf(after) }), view(itemView({ rows: rowsOf(...after) })));
    expect(region.textContent).toBe('');
    // A later render with rows again (another refresh, other figures by now): said already, so not again.
    const later = [level(1, { qty_on_hand: '6.000000' }), level(2, { storage_location: { id: L2, code: 'B-02' }, qty_on_hand: '9.000000' })];
    r.again(host({ rowsReadId: 'f3000000-0000-4000-8000-000000000003', figures: figuresOf(later) }), view(itemView({ rows: rowsOf(...later) })));
    await act(async () => {});
    expect(region.textContent).toBe('');
  });

  it('the location view names the source only, with the link to the item in every location (L-3)', async () => {
    server([outLeg()]);
    const r = show(host({ figures: figuresOf([A1]) }), view(locationView()));
    const u = userEvent.setup();
    await chooseAndMove(u, '5', 'B-02 — Bin', 'Move WIDGET-1 — Widget');
    await gone();
    const after = [level(1, { qty_on_hand: '7.000000' })];
    r.again(host({ rowsReadId: R2, figures: figuresOf(after) }), view(locationView({ rows: after })));
    await waitFor(() => expect(moveLine()!.textContent).toBe('Moved 5 of WIDGET-1 from A-01 to B-02. A-01 now holds 7. See WIDGET-1 in every location'));
    expect(within(moveLine()!).getByRole('link', { name: 'See WIDGET-1 in every location' })).toHaveAttribute('href', `/stock?inventory_item_id=${I1}`);
  });

  it('M-T20b: a render that read no rows says the figures couldn’t be updated, once, and keeps saying it until a render with rows', async () => {
    server([outLeg()]);
    const r = show();
    const region = moveRegion();
    const u = userEvent.setup();
    await chooseAndMove(u, '5');
    await gone();
    r.again(host({ rowsReadId: null, figures: {} }), <StockFailed heading={STOCK_LEVELS.heading} body={STOCK_LEVELS.loadFailed} unreachable={false} />);
    await waitFor(() => expect(region.textContent).toBe(`Moved 5 boxes of WIDGET-1 from A-01 to B-02. ${STOCK_MOVE.notRefreshed}`));
    expect(moveLine()!.textContent).toContain(STOCK_MOVE.notRefreshed);
    await u.click(within(moveLine()!).getByRole('button', { name: STOCK_MOVE.refreshFigures }));
    expect(nav.refresh).toHaveBeenCalledTimes(2);
    region.textContent = '';
    r.again(host({ rowsReadId: null, figures: {} }), view(itemView()));
    expect(moveLine()!.textContent).toContain(STOCK_MOVE.notRefreshed);
    expect(region.textContent).toBe('');
    r.again(host({ rowsReadId: R2 }), view(itemView()));
    await waitFor(() => expect(moveLine()!.textContent).toContain('A-01 now holds 12'));
  });

  it('M-T20b remount (M-A (b), (c)): the host unmounts (an error page) and mounts again on a new render id: the refreshed line, said once', async () => {
    server([outLeg()]);
    const r = show();
    const u = userEvent.setup();
    await chooseAndMove(u, '5');
    await gone();
    r.unmount();
    const again = show(host({ rowsReadId: R2 }));
    await waitFor(() => expect(moveRegion().textContent).toBe('Moved 5 boxes of WIDGET-1 from A-01 to B-02. A-01 now holds 12 boxes, and B-02 now holds 3 boxes.'));
    expect(moveLine()!.textContent).toContain('A-01 now holds 12');
    again.unmount();
    show(host({ rowsReadId: 'f3000000-0000-4000-8000-000000000003' }));
    expect(moveLine()).toBeNull();
  });

  it('a later Move on the same item, while the figures don’t show it yet, says so in the form (§7 step 6)', async () => {
    server([outLeg()]);
    show();
    const u = userEvent.setup();
    await chooseAndMove(u, '5');
    await gone();
    await u.click(screen.getByRole('button', { name: 'Move from B-02, WH-1 — Main' }));
    const loc = await within(dialog()).findByRole('combobox', { name: 'Location' });
    await waitFor(() => expect(within(loc).getAllByRole('option').length).toBe(3));
    await u.selectOptions(loc, 'A-01 — Bin');
    await u.click(within(dialog()).getByRole('button', { name: 'Move to this location' }));
    await within(dialog()).findByRole('textbox', { name: 'Quantity to move' });
    expect(dialog().textContent).toContain("Your move of 5 BOXboxes from A-01 to B-02 is recorded, but the figures here don't show it yet.");
  });
});

describe('Move — no answer, refusals and the notice (M-T14, M-T15, M-T28, M-T29, M-T30, M-T32)', () => {
  it('M-T32: after no connection, Close doesn’t read the page; the host offers Refresh figures, which does', async () => {
    server(['lost']);
    show();
    const u = userEvent.setup();
    await chooseAndMove(u, '5');
    expect(await within(dialog()).findByText(STOCK_MOVE.unknownHeading)).toBeInTheDocument();
    expect(within(dialog()).getByText("We couldn't reach the server.")).toBeInTheDocument();
    await u.click(within(dialog()).getByRole('button', { name: 'Close' }));
    await gone();
    expect(nav.refresh).not.toHaveBeenCalled();
    await u.click(screen.getAllByRole('button', { name: STOCK_MOVE.refreshFigures })[0]!);
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });

  it('M-T14, M-T29, M-T30: the notice outlives a child that changes to the failure; it is said once; Check opens the one dialog on the unknown state, and Send again sends the stored key', async () => {
    const { sent } = server(['lost', outLeg()]);
    const r = show();
    const u = userEvent.setup();
    await chooseAndMove(u, '5');
    await within(dialog()).findByText(STOCK_MOVE.unknownHeading);
    await u.click(within(dialog()).getByRole('button', { name: 'Close' }));
    await gone();
    const notice = () => document.querySelector<HTMLElement>('[data-move-notice]');
    await waitFor(() => expect(moveRegion().textContent).toBe(`${STOCK_MOVE.mayBeOutOfDate} ${STOCK_MOVE.noticeAnnounce(1)}`));
    expect(notice()!.textContent).toContain('5 BOX of WIDGET-1 from A-01 to B-02: we can\'t tell whether it was recorded.');
    r.again(host({ rowsReadId: null, figures: {} }), <StockFailed heading={STOCK_LEVELS.heading} body={STOCK_LEVELS.loadFailed} unreachable />);
    expect(notice()).not.toBeNull();
    moveRegion().textContent = '';
    r.again(host({ rowsReadId: null, figures: {} }), <StockFailed heading={STOCK_LEVELS.heading} body={STOCK_LEVELS.loadFailed} unreachable />);
    expect(moveRegion().textContent).toBe('');
    await u.click(within(notice()!).getByRole('button', { name: STOCK_MOVE.checkMoveName('WIDGET-1', 'A-01') }));
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(within(dialog()).getByText(STOCK_MOVE.unknownHeading)).toBeInTheDocument();
    expect(within(dialog()).getByText('5 BOX of WIDGET-1 from A-01 to B-02')).toBeInTheDocument();
    await u.click(within(dialog()).getByRole('button', { name: 'Send again' }));
    await gone();
    expect(sent[1]!.key).toBe(sent[0]!.key);
    expect(sent[1]!.body.quantity).toBe('5');
  });

  it('M-T15, M-T28: a refusal after a lost answer is never "Not moved"; Don’t make this move is offered then, and closes saying so', async () => {
    server(['lost', problem(409, 'business-rule-violated', { rule: 'stock_level.on_hand_covers_the_transfer', message: 'A-01 held 3 when this was checked. Nothing was moved.' })]);
    show();
    const u = userEvent.setup();
    await chooseAndMove(u, '5');
    await within(dialog()).findByText(STOCK_MOVE.unknownHeading);
    await u.click(within(dialog()).getByRole('button', { name: 'Change the move' }));
    const loc = await within(dialog()).findByRole('combobox', { name: 'Location' });
    await waitFor(() => expect(loc).toHaveValue(L2));
    await u.click(within(dialog()).getByRole('button', { name: 'Move to this location' }));
    const qty = await within(dialog()).findByRole('textbox', { name: 'Quantity to move' });
    expect(qty).toHaveValue('5');
    await u.clear(qty);
    await u.type(qty, '4');
    await u.click(within(dialog()).getByRole('button', { name: 'Move stock' }));
    expect(await within(dialog()).findByText(STOCK_MOVE.afterUnansweredHeading('WIDGET-1', 'A-01'))).toBeInTheDocument();
    expect(within(dialog()).queryByText('Not moved')).toBeNull();
    expect(within(dialog()).getByText(STOCK_MOVE.thisAttemptRefused)).toBeInTheDocument();
    expect(within(dialog()).getByText(STOCK_MOVE.dontMakeHint)).toBeInTheDocument();
    await u.click(within(dialog()).getByRole('button', { name: STOCK_MOVE.dontMakeThisMove }));
    await gone();
    await waitFor(() => expect(moveRegion().textContent).toBe(STOCK_MOVE.dropped('WIDGET-1', 'A-01')));
    expect(document.querySelector('[data-move-notice]')).toBeNull();
  });

  it('a refusal with no lost answer before it is headed Not moved, with the served sentence; Don’t make this move is offered without the hint', async () => {
    server([refused('stock_level.on_hand_covers_the_transfer', 'A-01 held 3 when this was checked. Nothing was moved.')]);
    show();
    const u = userEvent.setup();
    await chooseAndMove(u, '5');
    expect(await within(dialog()).findByText('Not moved')).toBeInTheDocument();
    expect(within(dialog()).getByText('A-01 held 3 when this was checked. Nothing was moved.')).toBeInTheDocument();
    expect(within(dialog()).getByRole('button', { name: STOCK_MOVE.dontMakeThisMove })).toBeInTheDocument();
    expect(within(dialog()).queryByText(STOCK_MOVE.dontMakeHint)).toBeNull();
  });

  it('L-4: while the host’s refresh runs, Move and Count wait', async () => {
    server([outLeg()]);
    // A refresh that runs until the test ends it (an async transition left pending would hold every later one in this file).
    let finish = () => {};
    nav.refresh.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)));
    show();
    const u = userEvent.setup();
    await chooseAndMove(u, '5');
    await gone();
    await waitFor(() => expect(screen.getByRole('button', { name: MOVE_A })).toHaveAttribute('aria-busy', 'true'));
    expect(screen.getByRole('button', { name: 'Count in A-01, WH-1 — Main' })).toHaveAttribute('aria-busy', 'true');
    await act(async () => finish());
    await waitFor(() => expect(screen.getByRole('button', { name: MOVE_A })).not.toHaveAttribute('aria-busy', 'true'));
  });
});

describe('Move — ST3-R5: an earlier attempt was recorded, so an older move’s line goes', () => {
  it('a move of 2 is said; a move of 1 loses its answer, is changed, and the server says it was recorded: after Close no line names the move of 2', async () => {
    server([outLeg('-2.000000'), 'lost', problem(409, 'idempotency-key-conflict')]);
    const r = show();
    const u = userEvent.setup();
    await chooseAndMove(u, '2');
    await gone();
    r.again(host({ rowsReadId: R2 }), view(itemView()));
    await waitFor(() => expect(moveLine()!.textContent).toContain('now holds'));
    await waitFor(() => expect(screen.getByRole('button', { name: MOVE_A })).not.toHaveAttribute('aria-busy', 'true'));
    await chooseAndMove(u, '1');
    await within(dialog()).findByText(STOCK_MOVE.unknownHeading);
    await u.click(within(dialog()).getByRole('button', { name: STOCK_MOVE.changeMove }));
    const loc = await within(dialog()).findByRole('combobox', { name: 'Location' });
    await waitFor(() => expect(loc).toHaveValue(L2));
    await u.selectOptions(loc, 'Q-01 — Quarantine');
    await u.click(within(dialog()).getByRole('button', { name: 'Move to this location' }));
    await u.click(await within(dialog()).findByRole('button', { name: 'Move stock' }));
    expect(await within(dialog()).findByText(STOCK_MOVE.earlierRecorded('WIDGET-1', 'A-01'))).toBeInTheDocument();
    await u.click(within(dialog()).getByRole('button', { name: 'Close' }));
    await gone();
    expect(moveLine()).toBeNull();
    // The page is read again, and the older move doesn't come back with the new figures.
    expect(nav.refresh).toHaveBeenCalledTimes(2);
    r.again(host({ rowsReadId: 'f3000000-0000-4000-8000-000000000003' }), view(itemView()));
    await act(async () => {});
    expect(moveLine()).toBeNull();
  });
});

const SHORTAGE = () => problem(409, 'business-rule-violated', { rule: 'stock_level.on_hand_covers_the_transfer', message: 'A-01 held 3 when this was checked. Nothing was moved.' });

describe('Move — one figure per run of sends (roles final RED M-1 F-1(b))', () => {
  it('a move started at 10, reopened from a row now at 7: the body says it held 10 when the move was started, and nothing says "on record"', async () => {
    server(['lost']);
    const ten = level(1, { qty_on_hand: '10.000000' });
    const r = show(host({ figures: figuresOf([ten, B2]) }), view(itemView({ rows: rowsOf(ten, B2) })));
    const u = userEvent.setup();
    await chooseAndMove(u, '5');
    await within(dialog()).findByText(STOCK_MOVE.unknownHeading);
    await u.click(within(dialog()).getByRole('button', { name: 'Close' }));
    await gone();
    const seven = level(1, { qty_on_hand: '7.000000' });
    r.again(host({ rowsReadId: R2, figures: figuresOf([seven, B2]) }), view(itemView({ rows: rowsOf(seven, B2) })));
    await u.click(screen.getByRole('button', { name: MOVE_A }));
    await within(dialog()).findByText(STOCK_MOVE.unknownHeading);
    expect(dialog().textContent).toContain('When you started this move, A-01 held 10');
    expect(dialog().textContent).not.toContain(STOCK_MOVE.onRecordFrom('A-01'));
    expect(dialog().textContent).not.toContain(STOCK_MOVE.onRecordHint);
  });
});

describe('Move — a browser that isn’t keeping the move (roles final RED M-2 F-2)', () => {
  const refuseStorage = () =>
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
  /** Opens Move again once the page lets it (after a close the host may be reading the page: Move waits, L-4). */
  async function reopen(u: ReturnType<typeof userEvent.setup>) {
    await waitFor(() => expect(screen.getByRole('button', { name: MOVE_A })).not.toHaveAttribute('aria-disabled', 'true'));
    await u.click(screen.getByRole('button', { name: MOVE_A }));
    await screen.findByRole('dialog');
  }
  async function lostThenRefused() {
    show();
    const u = userEvent.setup();
    await chooseAndMove(u, '5');
    await within(dialog()).findByText(STOCK_MOVE.unknownHeading);
    await u.click(within(dialog()).getByRole('button', { name: 'Send again' }));
    await within(dialog()).findByText(STOCK_MOVE.afterUnansweredHeading('WIDGET-1', 'A-01'));
    return u;
  }

  it('not kept: the not-kept hint and Don’t reload in the refused state, in the answered body on a reopen, and in the form after Don’t make this move', async () => {
    refuseStorage();
    server(['lost', SHORTAGE()]);
    const u = await lostThenRefused();
    expect(dialog().textContent).toContain(STOCK_MOVE.dontMakeHintNotKept);
    expect(dialog().textContent).not.toContain(STOCK_MOVE.dontMakeHint);
    expect(dialog().textContent).toContain(STOCK_MOVE.dontReload);
    await u.click(within(dialog()).getByRole('button', { name: 'Close' }));
    await gone();
    await reopen(u);
    await within(dialog()).findByRole('button', { name: STOCK_MOVE.dontMakeThisMove });
    expect(await within(dialog()).findByText(STOCK_MOVE.dontReload)).toBeInTheDocument();
    await u.click(within(dialog()).getByRole('button', { name: STOCK_MOVE.dontMakeThisMove }));
    await gone();
    await reopen(u);
    const loc = await within(dialog()).findByRole('combobox', { name: 'Location' });
    await waitFor(() => expect(within(loc).getAllByRole('option').length).toBeGreaterThan(1));
    await u.selectOptions(loc, within(loc).getByRole('option', { name: 'B-02 — Bin' }));
    await u.click(within(dialog()).getByRole('button', { name: 'Move to this location' }));
    await within(dialog()).findByRole('textbox', { name: 'Quantity to move' });
    expect(dialog().textContent).toContain(STOCK_MOVE.dontReload);
  });

  it('kept: the tab hint, and no Don’t reload in the refused state, the answered body or the form after Don’t make this move', async () => {
    server(['lost', SHORTAGE()]);
    const u = await lostThenRefused();
    expect(dialog().textContent).toContain(STOCK_MOVE.dontMakeHint);
    expect(dialog().textContent).not.toContain(STOCK_MOVE.dontMakeHintNotKept);
    expect(dialog().textContent).not.toContain(STOCK_MOVE.dontReload);
    await u.click(within(dialog()).getByRole('button', { name: 'Close' }));
    await gone();
    await reopen(u);
    await within(dialog()).findByRole('button', { name: STOCK_MOVE.dontMakeThisMove });
    expect(dialog().textContent).not.toContain(STOCK_MOVE.dontReload);
    await u.click(within(dialog()).getByRole('button', { name: STOCK_MOVE.dontMakeThisMove }));
    await gone();
    await reopen(u);
    const loc = await within(dialog()).findByRole('combobox', { name: 'Location' });
    await waitFor(() => expect(within(loc).getAllByRole('option').length).toBeGreaterThan(1));
    await u.selectOptions(loc, within(loc).getByRole('option', { name: 'B-02 — Bin' }));
    await u.click(within(dialog()).getByRole('button', { name: 'Move to this location' }));
    await within(dialog()).findByRole('textbox', { name: 'Quantity to move' });
    expect(dialog().textContent).not.toContain(STOCK_MOVE.dontReload);
  });
});

describe('Count — one renderer for the outcome, said and said again (roles final RED L-1)', () => {
  const at = { sku: 'WIDGET-1', locationCode: 'A-01', unit: 'BOX' } as const;
  it('each outcome kind renders today’s sentence', () => {
    const text = (s: ReturnType<typeof countSentence>) => `${s.before}${s.figure ?? ''}${s.after}`;
    expect(text(countSentence({ ...at, outcome: 'recorded', counted: '15', was: '12.000000', change: '3.000000' }))).toBe('Count recorded. A-01 now holds 15 of WIDGET-1 (was 12, change +3).');
    expect(text(countSentence({ ...at, outcome: 'recorded', counted: '9', was: '12.000000', change: '-3.000000' }))).toContain('change \u22123');
    const r = STOCK_COUNT.recordedEarlier('A-01', 'WIDGET-1', '12', '+3');
    expect(text(countSentence({ ...at, outcome: 'recordedAfterUnanswered', counted: '15', was: '12.000000', change: '3.000000' }))).toBe(`${r.before}15${r.after}`);
    const m = STOCK_COUNT.matches('A-01', 'WIDGET-1');
    expect(text(countSentence({ ...at, outcome: 'matches', counted: '12', was: null, change: null }))).toBe(`${m.before}12${m.after}`);
    const mu = STOCK_COUNT.matchesUnsure('A-01', 'WIDGET-1');
    expect(text(countSentence({ ...at, outcome: 'matchesAfterUnanswered', counted: '12', was: null, change: null }))).toBe(`${mu.before}12${mu.after}`);
    expect(countSentence({ ...at, outcome: 'unsure', counted: null, was: null, change: null })).toEqual({
      before: `${STOCK_COUNT.unsure('WIDGET-1', 'A-01')} ${STOCK_COUNT.unsureNext}`, after: '', figure: null, unit: null,
    });
  });
});

describe('Count — item 13 (ST3-R1): its outcome reaches the tab before any read and is said again once on a remount', () => {
  it('a count recorded, then the host remounts: the outcome is said again, word for word, once; with no rows, listStale and Refresh figures', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json(201, { id: '61b2c3d4-0000-4000-8000-0000000000f1', quantity: '3.000000' })),
    );
    const r = show();
    const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: 'Count in A-01, WH-1 — Main' }));
    await u.type(within(dialog()).getByRole('textbox', { name: 'Counted quantity' }), '15');
    await u.type(within(dialog()).getByRole('textbox', { name: 'Why does the count differ?' }), 'Found some');
    await u.click(within(dialog()).getByRole('button', { name: 'Record count' }));
    await gone();
    const said = 'Count recorded. A-01 now holds 15 boxes of WIDGET-1 (was 12, change +3).';
    await waitFor(() => expect(document.querySelectorAll('[data-count-outcome]')).toHaveLength(1));
    r.unmount();
    show(host({ rowsReadId: null, figures: {} }), <StockFailed heading={STOCK_LEVELS.heading} body={STOCK_LEVELS.loadFailed} unreachable={false} />);
    await waitFor(() => expect(moveRegion().textContent).toBe(`${said} ${STOCK_COUNT.listStale}`));
    const line = document.querySelector<HTMLElement>('[data-count-outcome]')!;
    expect(line.textContent).toBe(`${said.replace('15 boxes', '15 BOXboxes')} ${STOCK_COUNT.listStale} ${STOCK_COUNT.refreshFigures}`);
    expect(within(line).getByRole('button', { name: STOCK_COUNT.refreshFigures })).toBeInTheDocument();
  });
});

describe('Count — "may be out of date" only until the page is read again (ST-3c-2 commit RED M-1)', () => {
  const UNSURE = "We can't tell whether your count of WIDGET-1 in A-01 was recorded. Check its figure before you count it again.";
  const record = (rowsReadIdAtRecord: string) =>
    pendingMoves(VIEWER).writeLast({
      v: 1, kind: 'count', outcome: 'unsure', sku: 'WIDGET-1', locationCode: 'A-01', counted: null, was: null, change: null, unit: 'BOX',
      unreachable: true, rowsReadIdAtRecord, resaid: false,
    });
  const failed = <StockFailed heading={STOCK_LEVELS.heading} body={STOCK_LEVELS.loadFailed} unreachable={false} />;

  it('the host, on the render the count was recorded on: said with "may be out of date" and Refresh figures', async () => {
    record(R1);
    show(host({ rowsReadId: R1 }), failed);
    await waitFor(() => expect(moveRegion().textContent).toBe(`${UNSURE} ${STOCK_COUNT.mayBeOutOfDate}`));
    expect(document.querySelector('[data-count-outcome]')!.textContent).toBe(`${UNSURE} ${STOCK_COUNT.mayBeOutOfDate} ${STOCK_COUNT.refreshFigures}`);
  });

  it('the host, remounted on a newer read: neither the line nor the announcement says it, and no Refresh figures', async () => {
    record(R1);
    show(host({ rowsReadId: R2 }), failed);
    await waitFor(() => expect(moveRegion().textContent).toBe(UNSURE));
    const line = document.querySelector<HTMLElement>('[data-count-outcome]')!;
    expect(line.textContent).toBe(UNSURE);
    expect(within(line).queryByRole('button', { name: STOCK_COUNT.refreshFigures })).toBeNull();
  });

  it('the view, after a press with no connection: said until new rows arrive, then not', async () => {
    server(['lost']);
    const r = show();
    const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: 'Count in A-01, WH-1 — Main' }));
    await u.type(within(dialog()).getByRole('textbox', { name: 'Counted quantity' }), '8');
    await u.type(within(dialog()).getByRole('textbox', { name: 'Why does the count differ?' }), 'Found some');
    await u.click(within(dialog()).getByRole('button', { name: 'Record count' }));
    await within(dialog()).findByText("We couldn't reach the server.");
    await u.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    await gone();
    const line = () => document.querySelector<HTMLElement>('[data-count-outcome]')!;
    expect(line().textContent).toBe(`${UNSURE} ${STOCK_COUNT.mayBeOutOfDate} ${STOCK_COUNT.refreshFigures}`);
    const fresh = [level(1, { qty_on_hand: '8.000000' }), B2];
    r.again(host({ rowsReadId: R2, figures: figuresOf(fresh) }), view(itemView({ rows: rowsOf(...fresh) })));
    expect(line().textContent).toBe(UNSURE);
    expect(within(line()).queryByRole('button', { name: STOCK_COUNT.refreshFigures })).toBeNull();
  });
});

describe('Move — every press with no answer is said (ST-3c-2 commit RED M-2)', () => {
  it('Send again, twice with no answer: after the second, the banner heading holds focus again', async () => {
    server(['lost', 'lost', 'lost']);
    show();
    const u = userEvent.setup();
    await chooseAndMove(u, '5');
    await within(dialog()).findByText(STOCK_MOVE.unknownHeading);
    await u.click(within(dialog()).getByRole('button', { name: 'Send again' }));
    await waitFor(() => expect(within(dialog()).getByText(STOCK_MOVE.unknownHeading)).toHaveFocus());
    within(dialog()).getByRole('button', { name: 'Send again' }).focus();
    await u.click(within(dialog()).getByRole('button', { name: 'Send again' }));
    await waitFor(() => expect(within(dialog()).getByText(STOCK_MOVE.unknownHeading)).toHaveFocus());
  });
});

describe('Move — ST3-R7: one form for the units and for From and To; the hidden words go with the shown ones; the row buttons stand apart', () => {
  const fact = (label: string) => within(dialog()).getByText(label, { selector: 'dt' }).nextElementSibling!.textContent;
  async function chooseIn(u: ReturnType<typeof userEvent.setup>, wh: string, to: string) {
    await u.selectOptions(await within(dialog()).findByRole('combobox', { name: 'Warehouse' }), wh);
    const at = () => within(dialog()).getByRole('combobox', { name: 'Location' });
    await waitFor(() => expect(within(at()).getByRole('option', { name: to })).toBeInTheDocument());
    await u.selectOptions(at(), to);
    await u.click(within(dialog()).getByRole('button', { name: 'Move to this location' }));
  }

  it('From and To both give their warehouse’s code, in the same warehouse and in another', async () => {
    server([]);
    show();
    const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: MOVE_A }));
    await waitFor(() => expect(within(dialog()).getByRole('option', { name: 'WH-2 — North' })).toBeInTheDocument());
    await chooseIn(u, W1, 'B-02 — Bin');
    expect([fact('From'), fact('To')]).toEqual(['A-01, WH-1 — Main', 'B-02, WH-1 — Main']);
    await u.click(within(dialog()).getByRole('button', { name: STOCK_MOVE.back }));
    await waitFor(() => expect(within(dialog()).getByRole('option', { name: 'WH-2 — North' })).toBeInTheDocument());
    await chooseIn(u, W2, 'Q-01 — Quarantine');
    expect([fact('From'), fact('To')]).toEqual(['A-01, WH-1 — Main', 'Q-01, WH-2 — North (Quarantine)']);
  });

  it.each([
    ['North', 'Q-01, North (Quarantine)'],
    ['Main', 'Q-01, another warehouse named Main (Quarantine)'],
  ])('a reload leaves the other warehouse’s code (%s) unknown: From keeps its own, and a second warehouse of the same name is said to be another', async (name, to) => {
    server(['lost', SHORTAGE()], name);
    const r = show();
    const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: MOVE_A }));
    await waitFor(() => expect(within(dialog()).getByRole('option', { name: `WH-2 — ${name}` })).toBeInTheDocument());
    await chooseIn(u, W2, 'Q-01 — Quarantine');
    await u.type(await within(dialog()).findByRole('textbox', { name: 'Quantity to move' }), '5');
    await u.click(within(dialog()).getByRole('button', { name: 'Move stock' }));
    await within(dialog()).findByText(STOCK_MOVE.unknownHeading);
    r.unmount();
    show();
    await u.click(screen.getByRole('button', { name: MOVE_A }));
    await u.click(await within(dialog()).findByRole('button', { name: 'Send again' }));
    await within(dialog()).findByText('To', { selector: 'dt' });
    expect([fact('From'), fact('To')]).toEqual(['A-01, WH-1 — Main', to]);
  });

  it('after a new read the hidden region no longer says the figures may be out of date', async () => {
    server(['lost']);
    const r = show();
    const u = userEvent.setup();
    await chooseAndMove(u, '5');
    await within(dialog()).findByText(STOCK_MOVE.unknownHeading);
    await u.click(within(dialog()).getByRole('button', { name: 'Close' }));
    await gone();
    await waitFor(() => expect(moveRegion().textContent).toContain(STOCK_MOVE.mayBeOutOfDate));
    r.again(host({ rowsReadId: R2 }), view(itemView()));
    expect(moveRegion().textContent).toBe('');
    expect(document.body.textContent).not.toContain(STOCK_MOVE.mayBeOutOfDate);
  });

  it('Count and Move each keep a space after them', () => {
    show();
    for (const name of ['Count in A-01, WH-1 — Main', MOVE_A]) expect(screen.getByRole('button', { name }).className).toContain('rowButton');
    expect(readFileSync('src/app/(app)/stock/Stock.module.css', 'utf8')).toMatch(/\.rowButton \{\s*margin-inline-end: var\(--space-3\);\s*\}/);
  });
});

describe('Move — review M-1, L-1: a recorded move the figures don’t show yet', () => {
  // Which read the page shows when the window opens, and when the answer comes (null: that read failed).
  it.each([
    ['the read had failed before the window opened', null, null],
    ['the page still shows the read from before the move', R1, R1],
    ['the read fails while the window is open', R1, null],
  ])('stays said through "an earlier attempt was recorded" and Start a new move, until the page is read again: %s', async (_name, atOpen, atAnswer) => {
    server(['lost', outLeg('-2.000000', { storage_location: { id: L2, code: 'B-02' } }), problem(409, 'idempotency-key-conflict')]);
    const r = show();
    const u = userEvent.setup();
    await chooseAndMove(u, '1');
    await within(dialog()).findByText(STOCK_MOVE.unknownHeading);
    await u.click(within(dialog()).getByRole('button', { name: 'Close' }));
    await gone();
    await chooseAndMove(u, '02.0', 'Q-01 — Quarantine', 'Move from B-02, WH-1 — Main');
    await gone();
    r.again(host({ rowsReadId: atOpen }), view(itemView()));
    const NOT_SHOWN = "Your move of 2 BOXboxes from B-02 to Q-01 is recorded, but the figures here don't show it yet.";
    await u.click(screen.getByRole('button', { name: STOCK_MOVE.checkMoveName('WIDGET-1', 'A-01') }));
    await u.click(await within(dialog()).findByRole('button', { name: STOCK_MOVE.changeMove }));
    const toForm = async () => {
      const w = await within(dialog()).findByRole('combobox', { name: 'Warehouse' });
      await waitFor(() => expect(within(w).getByRole('option', { name: 'WH-1 — Main' })).toBeInTheDocument());
      await u.selectOptions(w, W1);
      const l = within(dialog()).getByRole('combobox', { name: 'Location' });
      await waitFor(() => expect(within(l).getByRole('option', { name: 'B-02 — Bin' })).toBeInTheDocument());
      await u.selectOptions(l, L2);
      await u.click(within(dialog()).getByRole('button', { name: 'Move to this location' }));
    };
    await toForm();
    expect(dialog().textContent).toContain(NOT_SHOWN);
    r.again(host({ rowsReadId: atAnswer }), view(itemView()));
    await u.click(within(dialog()).getByRole('button', { name: 'Move stock' }));
    await within(dialog()).findByText(STOCK_MOVE.earlierRecorded('WIDGET-1', 'A-01'));
    expect(dialog().textContent).toContain(NOT_SHOWN);
    await u.click(within(dialog()).getByRole('button', { name: STOCK_MOVE.startNewMove }));
    await toForm();
    expect(dialog().textContent).toContain(NOT_SHOWN);
    r.again(host({ rowsReadId: R2 }), view(itemView()));
    expect(dialog().textContent).not.toContain('is recorded, but');
  });
});

const invalid = (...errors: [string, string][]) => problem(422, 'validation-failed', { errors: errors.map(([pointer, code]) => ({ pointer, code, message: 'The served text.' })) });

describe('Move — ST-3c-2 commit RED L-1, L-2, L-3, L-4', () => {
  it('L-1: opening Move on another row and cancelling leaves "may be out of date" and Refresh figures until a read', async () => {
    server(['lost']);
    show();
    const u = userEvent.setup();
    await chooseAndMove(u, '5');
    await within(dialog()).findByText(STOCK_MOVE.unknownHeading);
    await u.click(within(dialog()).getByRole('button', { name: 'Close' }));
    await gone();
    expect(document.body.textContent).toContain(STOCK_MOVE.mayBeOutOfDate);
    await u.click(screen.getByRole('button', { name: /^Move from B-02/ }));
    await screen.findByRole('dialog');
    await u.keyboard('{Escape}');
    await gone();
    expect(document.body.textContent).toContain(STOCK_MOVE.mayBeOutOfDate);
    expect(screen.getAllByRole('button', { name: STOCK_MOVE.refreshFigures }).length).toBeGreaterThan(0);
  });

  it('L-2, L-4: a destination refused as the source after a lost answer: the field-reason line, no colon line, and Change the move', async () => {
    server(['lost', invalid(['/destination_storage_location_id', 'same_as_source'])]);
    show();
    const u = userEvent.setup();
    await chooseAndMove(u, '5');
    await within(dialog()).findByText(STOCK_MOVE.unknownHeading);
    await u.click(within(dialog()).getByRole('button', { name: 'Send again' }));
    expect(await within(dialog()).findByText(STOCK_MOVE.thisAttemptRefusedField(1))).toBeInTheDocument();
    expect(dialog().textContent).not.toContain(STOCK_MOVE.thisAttemptRefused);
    expect(within(dialog()).getByRole('button', { name: STOCK_MOVE.changeMove })).toBeInTheDocument();
  });

  it('L-4: two fields refused after a lost answer: the plural field-reason line', async () => {
    server(['lost', invalid(['/quantity', 'not_positive'], ['/note', 'too_long'])]);
    show();
    const u = userEvent.setup();
    await chooseAndMove(u, '5');
    await within(dialog()).findByText(STOCK_MOVE.unknownHeading);
    await u.click(within(dialog()).getByRole('button', { name: 'Send again' }));
    expect(await within(dialog()).findByText(STOCK_MOVE.thisAttemptRefusedField(2))).toBeInTheDocument();
  });

  it.each([
    ['too_long', 'The note must be at most 500 characters.'],
    ['invalid_character', "The note can't contain control characters other than tabs and line breaks."],
    ['invalid_format', "The note can't contain control characters other than tabs and line breaks."],
  ])('a note refused as %s: its own sentence at the box, with the focus, never the served text', async (code, sentence) => {
    server([invalid(['/note', code])]);
    show();
    await chooseAndMove(userEvent.setup(), '5');
    expect(await within(dialog()).findByText(sentence)).toBeInTheDocument();
    expect(within(dialog()).getByRole('textbox', { name: STOCK_MOVE.note })).toHaveFocus();
    expect(document.body.textContent).not.toContain('The served text.');
  });

  it('L-3: after a refusal, a press refused before the key lookup (403) does not offer Don’t make this move', async () => {
    server(['lost', SHORTAGE(), problem(403, 'permission-denied')]);
    show();
    const u = userEvent.setup();
    await chooseAndMove(u, '5');
    await within(dialog()).findByText(STOCK_MOVE.unknownHeading);
    await u.click(within(dialog()).getByRole('button', { name: 'Send again' }));
    await within(dialog()).findByRole('button', { name: STOCK_MOVE.dontMakeThisMove });
    await u.click(within(dialog()).getByRole('button', { name: 'Move stock' }));
    await waitFor(() => expect(dialog().textContent).toContain('permission'));
    expect(within(dialog()).queryByRole('button', { name: STOCK_MOVE.dontMakeThisMove })).toBeNull();
  });

  it('owed-commit RED L-1: after a refusal, a 422 naming no field we mark does not offer Don’t make this move', async () => {
    server(['lost', SHORTAGE(), invalid(['/inventory_item_id', 'required'])]);
    show();
    const u = userEvent.setup();
    await chooseAndMove(u, '5');
    await within(dialog()).findByText(STOCK_MOVE.unknownHeading);
    await u.click(within(dialog()).getByRole('button', { name: 'Send again' }));
    await within(dialog()).findByRole('button', { name: STOCK_MOVE.dontMakeThisMove });
    expect(dialog().textContent).not.toContain(REFUSED_WITHOUT_MESSAGE);
    await u.click(within(dialog()).getByRole('button', { name: 'Move stock' }));
    await waitFor(() => expect(dialog().textContent).toContain(REFUSED_WITHOUT_MESSAGE));
    expect(within(dialog()).queryByRole('button', { name: STOCK_MOVE.dontMakeThisMove })).toBeNull();
  });
});

describe('Move — ST3-R3: Go back keeps the destination; the opening default never speaks', () => {
  it('(b) Go back from the form reopens the choice on the warehouse and location chosen', async () => {
    server([]);
    show();
    const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: MOVE_A }));
    const location = await within(dialog()).findByRole('combobox', { name: 'Location' });
    await waitFor(() => expect(within(location).getAllByRole('option').length).toBeGreaterThan(1));
    await u.selectOptions(location, within(location).getByRole('option', { name: 'B-02 — Bin' }));
    await u.click(within(dialog()).getByRole('button', { name: 'Move to this location' }));
    await within(dialog()).findByRole('textbox', { name: 'Quantity to move' });
    await u.click(within(dialog()).getByRole('button', { name: STOCK_MOVE.back }));
    await waitFor(() => expect(within(dialog()).getByRole('combobox', { name: 'Location' })).toHaveValue(L2));
    expect(within(dialog()).getByRole('combobox', { name: 'Warehouse' })).toHaveValue(W1);
    expect(dialog().textContent).not.toContain("isn't listed any more");
  });

  it('(f) the opening default (the source’s warehouse), gone from the list, is never said', async () => {
    server([]);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/locations')) return list([location(LQ, 'Q-01', 'quarantine')]);
        if (url.includes('/warehouses')) return list([warehouse(W2, 'WH-2', 'North')]);
        return json(404, {});
      }),
    );
    show();
    const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: MOVE_A }));
    const w = await within(dialog()).findByRole('combobox', { name: 'Warehouse' });
    await waitFor(() => expect(within(w).getByRole('option', { name: 'WH-2 — North' })).toBeInTheDocument());
    expect(w).toHaveValue('');
    expect(dialog().textContent).not.toContain(STOCK_MOVE_DESTINATION.noLongerListed('Main'));
    expect(dialog().textContent).not.toContain("isn't listed any more");
  });
});

describe('Move — ST3-R6: back at the choice, focus is on Warehouse', () => {
  const warehouseSelect = () => within(dialog()).getByRole('combobox', { name: 'Warehouse' });
  /** On Warehouse at once, and still there after the window's own focus handling and the two reads. */
  async function onWarehouse() {
    expect(warehouseSelect()).toHaveFocus();
    await waitFor(() => expect(within(dialog()).getByRole('combobox', { name: 'Location' })).not.toHaveAttribute('aria-disabled', 'true'));
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    expect(warehouseSelect()).toHaveFocus();
  }

  it('Go back from the form', async () => {
    server([]);
    show();
    const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: MOVE_A }));
    const location = await within(dialog()).findByRole('combobox', { name: 'Location' });
    await waitFor(() => expect(within(location).getAllByRole('option').length).toBeGreaterThan(1));
    await u.selectOptions(location, within(location).getByRole('option', { name: 'B-02 — Bin' }));
    await u.click(within(dialog()).getByRole('button', { name: 'Move to this location' }));
    await waitFor(() => expect(within(dialog()).getByRole('textbox', { name: 'Quantity to move' })).toHaveFocus());
    await u.click(within(dialog()).getByRole('button', { name: STOCK_MOVE.back }));
    await onWarehouse();
  });

  it('Change the move after a lost answer, then Start a new move once the earlier one turns out to be recorded', async () => {
    server(['lost', problem(409, 'idempotency-key-conflict')]);
    show();
    const u = userEvent.setup();
    await chooseAndMove(u, '5');
    await within(dialog()).findByText(STOCK_MOVE.unknownHeading);
    await u.click(within(dialog()).getByRole('button', { name: STOCK_MOVE.changeMove }));
    await onWarehouse();
    await waitFor(() => expect(within(dialog()).getByRole('combobox', { name: 'Location' })).toHaveValue(L2));
    await u.click(within(dialog()).getByRole('button', { name: 'Move to this location' }));
    await u.click(await within(dialog()).findByRole('button', { name: 'Move stock' }));
    await u.click(await within(dialog()).findByRole('button', { name: STOCK_MOVE.startNewMove }));
    await onWarehouse();
  });
});

describe('Move — guard commit RED L-1a', () => {
  it('closing after a refusal made before the key lookup asks for no refresh, as after a field refusal', async () => {
    server([invalid(['/inventory_item_id', 'required'])]);
    show();
    const u = userEvent.setup();
    await chooseAndMove(u, '5');
    await waitFor(() => expect(dialog().textContent).toContain(REFUSED_WITHOUT_MESSAGE));
    await u.click(within(dialog()).getByRole('button', { name: 'Close' }));
    await gone();
    expect(nav.refresh).not.toHaveBeenCalled();
  });
});

describe('Move — UX §14.2: a 403 on the destination choice’s reads', () => {
  it('ListStorageLocations answers 403: that read’s permission is named where the location select would be; Cancel stays', async () => {
    server([]);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/locations')) return problem(403, 'permission-denied');
        if (url.includes('/warehouses')) return list([warehouse(W1, 'WH-1', 'Main'), warehouse(W2, 'WH-2', 'North')]);
        return json(404, {});
      }),
    );
    show(host({ locationChoicePermissions: { warehouses: 'warehouse.view', locations: 'storage_location.view' } }));
    const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: MOVE_A }));
    const said = `${STOCK_MOVE_DESTINATION.forbidden.before}View locations${STOCK_MOVE_DESTINATION.forbidden.after}`;
    await waitFor(() => expect(dialog().textContent).toContain(said));
    expect(dialog().textContent).not.toContain(STOCK_MOVE_DESTINATION.locationsLoadFailed);
    expect(within(dialog()).queryByRole('combobox', { name: 'Location' })).toBeNull();
    expect(within(dialog()).queryByRole('button', { name: STOCK_MOVE_DESTINATION.next })).toBeNull();
    expect(within(dialog()).getByRole('button', { name: STOCK_MOVE_DESTINATION.dismiss })).toBeInTheDocument();
  });
});

describe('Move — the host reads the tab only after hydration (no mismatch; roles final RED M-3 F-3)', () => {
  it('a pending move and a last move in the tab: the server render (no window, so an empty store) and the hydrating render agree; the notice and the line appear after', async () => {
    server(['lost']);
    const first = show();
    const u = userEvent.setup();
    await chooseAndMove(u, '5');
    await within(dialog()).findByText(STOCK_MOVE.unknownHeading);
    await u.click(within(dialog()).getByRole('button', { name: 'Close' }));
    await gone();
    first.unmount();
    expect(Object.keys(sessionStorage).some((k) => k.includes('.move.'))).toBe(true);
    // A last move recorded on an earlier render: once mounted on this render, its line says the figures were refreshed.
    pendingMoves(VIEWER).writeLast({
      v: 1, kind: 'move', itemId: I1, sku: 'WIDGET-1', sourceId: L1, sourceCode: 'A-01', destinationId: L2, destinationCode: 'B-02',
      quantity: '2', unit: 'BOX', afterUnanswered: false, rowsReadIdAtRecord: R2, phase: 'updating', spokeRecorded: true, spokeFigures: false,
    });
    const ui = tree(host(), view(itemView()));
    // The server has no tab: with no window the real tab store reads nothing, as on the server.
    let html = '';
    vi.stubGlobal('window', undefined);
    try {
      html = renderToString(ui);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(html).not.toContain('needs checking');
    expect(html).not.toContain('data-move-outcome');
    const container = document.createElement('div');
    container.innerHTML = html;
    document.body.appendChild(container);
    const errors: unknown[] = [];
    let root: ReturnType<typeof hydrateRoot> | null = null;
    await act(async () => {
      root = hydrateRoot(container, ui, { onRecoverableError: (e) => errors.push(e) });
    });
    expect(errors).toEqual([]);
    await waitFor(() => expect(container.querySelector('[data-move-notice]')).not.toBeNull());
    expect(container.querySelector('[data-move-outcome]')).not.toBeNull();
    act(() => root!.unmount());
    container.remove();
  });
});

// The move's line is above the page's heading, and focus is on a row (stock-count-dialog.test.tsx has the count's half).
describe('Move — the outcome is brought into view (stock-outcome-offscreen-design.md)', () => {
  type Call = { did: 'focus' | 'scroll' | 'read'; el: Element | null; args: unknown[]; shown: string | null };
  let log: Call[] = [];
  beforeEach(() => {
    log = [];
    const realFocus = HTMLElement.prototype.focus;
    vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (this: HTMLElement, ...args: [FocusOptions?]) {
      log.push({ did: 'focus', el: this, args, shown: moveLine()?.textContent ?? null });
      realFocus.apply(this, args);
    });
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element, ...args: unknown[]) {
      log.push({ did: 'scroll', el: this, args, shown: moveLine()?.textContent ?? null });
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

  it('recorded: one scroll, to the line once it is shown, after focus is back on the row and before the page is read; the new figures scroll nothing', async () => {
    server([outLeg()]);
    const r = show();
    const u = userEvent.setup();
    await chooseAndMove(u, '5');
    await closed();
    expect(scrolls()).toHaveLength(1);
    const [scroll] = scrolls();
    expect(scroll!.el).toBe(moveLine());
    expect(moveLine()!.className).toMatch(/\b_outcome_/); // it stops below the top bar
    expect(scroll!.args).toEqual([{ block: 'nearest' }]);
    expect(scroll!.shown).toBe('Moved 5 BOXboxes of WIDGET-1 from A-01 to B-02. Updating the figures…');
    const at = log.indexOf(scroll!);
    expect(log.slice(0, at).filter((c) => c.did === 'focus').at(-1)!.el).toBe(screen.getByRole('button', { name: MOVE_A }));
    expect(log.slice(at + 1).map((c) => c.did)).toEqual(['read']);
    r.again(host({ rowsReadId: R2 }), view(itemView()));
    await waitFor(() => expect(moveLine()!.textContent).toContain('now holds'));
    expect(scrolls()).toHaveLength(1);
  });

  it('Check this move, then Send again: its button goes with the notice, so focus goes to the heading, then one scroll to the line', async () => {
    server(['lost', outLeg()]);
    show();
    const u = userEvent.setup();
    await chooseAndMove(u, '5');
    await within(dialog()).findByText(STOCK_MOVE.unknownHeading);
    await u.click(within(dialog()).getByRole('button', { name: 'Close' }));
    await closed();
    expect(scrolls()).toEqual([]);
    await u.click(screen.getByRole('button', { name: STOCK_MOVE.checkMoveName('WIDGET-1', 'A-01') }));
    await u.click(within(dialog()).getByRole('button', { name: 'Send again' }));
    await closed();
    expect(document.querySelector('[data-move-notice]')).toBeNull();
    expect(scrolls().map((c) => c.el)).toEqual([moveLine()]);
    const at = log.indexOf(scrolls()[0]!);
    const heading = screen.getByRole('heading', { level: 1 });
    expect(log.slice(0, at).filter((c) => c.did === 'focus').at(-1)!.el).toBe(heading);
    expect(log.slice(at + 1).map((c) => c.did)).toEqual(['read']);
    expect(heading).toHaveFocus();
  });

  it('closed with no move recorded while an earlier move’s line shows: no scroll', async () => {
    server([outLeg()]);
    show();
    const u = userEvent.setup();
    await chooseAndMove(u, '5');
    await closed();
    log = [];
    await u.click(screen.getByRole('button', { name: MOVE_A }));
    await within(dialog()).findByRole('combobox', { name: 'Location' });
    await u.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    await closed();
    expect(moveLine()).not.toBeNull();
    expect(scrolls()).toEqual([]);
  });

  it('said again on a page opened later: no scroll', async () => {
    server([outLeg()]);
    const r = show();
    const u = userEvent.setup();
    await chooseAndMove(u, '5');
    await closed();
    r.unmount();
    log = [];
    show(host({ rowsReadId: R2 }));
    await waitFor(() => expect(moveLine()!.textContent).toContain('now holds'));
    expect(scrolls()).toEqual([]);
  });
});
