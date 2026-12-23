import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }), usePathname: () => '/sales-orders/5a1b2c3d-0000-4000-8000-0000000000a1', useSearchParams: () => new URLSearchParams() }));
import { SalesOrderPage, type SalesOrderEdit, type SalesOrderPageProps } from '@/app/(app)/sales-orders/[id]/SalesOrderPage';
import { WENT_WRONG } from '@/copy/headings';
import { ADD_SALES_LINE, CANCEL_SALES_ORDER, CONFIRM_SALES_ORDER, DELETE_SALES_LINE, DELETE_SALES_ORDER, EDIT_SALES_LINE, RESTORE_SALES_LINE, RESTORE_SALES_ORDER, SALES_ORDER_LINES, SALES_ORDER_PAGE } from '@/copy/sales';
import type { SalesOrder, SalesOrderLine } from '@/lib/api/sales';
import { empty, json, page, problem, refused, renderWired, shownText, type Recorded } from '../wired/harness';

// The unit on the sales order page comes with each line (`unit_of_measure_code`). Three things are pinned here over the real
// `lib/sales/wired.ts` cuts and the browser transport: a written line answered without its unit is not taken as an answer
// (N-8, N-9); each quantity shows ITS OWN line's unit (N-10); and no read or re-read on the page reads an item (N-11). Each
// test names the plant that turns it red. The server render's half of N-11 is in sales-order-page.test.tsx.

const ORDER = '5a1b2c3d-0000-4000-8000-0000000000a1';
const ITEM_A = '6b2c3d4e-0000-4000-8000-0000000000b1';
const ITEM_C = '6b2c3d4e-0000-4000-8000-0000000000b3';
const L1 = '8c1d2e3f-0000-4000-8000-0000000000e1';
const L2 = '8c1d2e3f-0000-4000-8000-0000000000e2';
const L3 = '8c1d2e3f-0000-4000-8000-0000000000e3';
const D1 = '8c1d2e3f-0000-4000-8000-0000000000e4';
const D2 = '8c1d2e3f-0000-4000-8000-0000000000e5';
const MAIN = { id: 'c1b2c3d4-0000-4000-8000-0000000000d1', name: 'Main warehouse' };
const NORTH = { id: 'c1b2c3d4-0000-4000-8000-0000000000d2', name: 'North' };
const AT = '2026-03-05T09:00:00Z';

const order = (over: Partial<SalesOrder> = {}): SalesOrder => ({
  id: ORDER,
  order_number: 'SO-000123',
  status: 'draft',
  customer: { id: 'c1b2c3d4-0000-4000-8000-0000000000c1', code: 'NW', name: 'Northwind' },
  warehouse: MAIN,
  currency_code: 'GBP',
  total_amount: '100.0000',
  ordered_at: null,
  created_by: null,
  ship_to_line: '1 High Street',
  ship_to_city: 'Leeds',
  ship_to_postal_code: 'LS1 1AA',
  ship_to_country_code: 'GB',
  archived_at: null,
  version: 1,
  ...over,
});
const line = (id: string, n: number, unit: string, over: Partial<SalesOrderLine> = {}): SalesOrderLine => ({
  id,
  line_number: n,
  inventory_item: { id: ITEM_A, sku: 'SKU-A', name: 'Apples' },
  quantity: '5.000000',
  quantity_fulfilled: '2.000000',
  quantity_outstanding: '3.000000',
  unit_price: '20.0000',
  unit_of_measure_code: unit,
  archived_at: null,
  ...over,
});
// N-10. The server cannot send this. It exists only to tell "read from the line" from "looked up by item".
const SAME_ITEM = [line(L1, 1, 'KG'), line(L2, 2, 'BOX')];
const SAME_ITEM_DELETED = [line(D1, 3, 'L', { archived_at: AT }), line(D2, 4, 'M', { archived_at: AT })];

const CONFIRMED = order({ status: 'confirmed', ordered_at: '2026-03-04T11:00:00Z' });
const EDIT: SalesOrderEdit = {
  warehouses: { kind: 'ok', warehouses: [{ ...MAIN, code: 'MAIN' }, { ...NORTH, code: 'NTH' }] },
  addresses: { kind: 'ok', addresses: [{ id: '9d1e2f30-0000-4000-8000-00000000d001', kind: 'shipping', line: '1 High Street', city: 'Leeds', postal_code: 'LS1 1AA', country_code: 'GB' }] },
};
const show = (over: Partial<SalesOrderPageProps> = {}) =>
  renderWired(
    <SalesOrderPage
      order={order()}
      lines={{ kind: 'ok', lines: SAME_ITEM, orderVersion: 1 }}
      deletedLines={{ kind: 'ok', lines: SAME_ITEM_DELETED }}
      fulfilAccess={null}
      viewerId="e1b2c3d4-0000-4000-8000-000000000001"
      canOpenCustomer={false}
      canOpenWarehouse={false}
      canReadLines
      canAddLine
      canEditLine
      canDeleteLine
      canRestoreLine
      canConfirm
      canCancel
      canRestore
      canDelete
      {...over}
    />,
  );

const O = `/bff/api/sales-orders/${ORDER}`;
const listOf = (ls: SalesOrderLine[]) => json(200, { items: ls, next_cursor: null, previous_cursor: null });
const ITEMS = json(200, page([{ id: ITEM_C, sku: 'SKU-C', name: 'Crates', unit_of_measure_code: 'BOX', supplier: null, holds_stock: true, reorder_point: null, reorder_quantity: null, archived_at: null }]));
type Routes = Record<string, Response | Response[]>;
/** Answers by method and path (a list in turn, its last answer again after that). An item read, like anything unrouted, answers 500. */
function route(routes: Routes): Recorded[] {
  const left: Record<string, Response[]> = Object.fromEntries(Object.entries(routes).map(([k, r]) => [k, Array.isArray(r) ? [...r] : [r]]));
  const calls: Recorded[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const u = new URL(String(input), 'http://localhost');
      calls.push({ url: String(input), method: init.method ?? 'GET', headers: new Headers(init.headers), body: typeof init.body === 'string' ? init.body : null });
      const answers = left[`${init.method ?? 'GET'} ${u.pathname}${u.search}`] ?? left[`${init.method ?? 'GET'} ${u.pathname}`];
      if (answers === undefined) return json(500, { unrouted: u.pathname });
      return (answers.length > 1 ? answers.shift()! : answers[0]!).clone();
    }),
  );
  return calls;
}
const pathOf = (c: Recorded) => new URL(c.url, 'http://localhost').pathname + new URL(c.url, 'http://localhost').search;
const countOf = (calls: Recorded[], path: string) => calls.filter((c) => c.method === 'GET' && pathOf(c) === path).length;

type User = ReturnType<typeof userEvent.setup>;
const button = (name: string) => screen.getByRole('button', { name });
const inDialog = (name: string) => within(screen.getByRole('dialog')).getByRole('button', { name });
const qty = (n: number) => screen.getByRole('textbox', { name: EDIT_SALES_LINE.quantityName(n) });
const price = (n: number) => screen.getByRole('textbox', { name: EDIT_SALES_LINE.unitPriceName(n) });
const rowOf = (n: number) => screen.getAllByRole('row').find((r) => within(r).queryAllByRole('cell')[0]?.textContent === String(n))!;
const cell = (n: number, at: number) => shownText(within(rowOf(n)).getAllByRole('cell')[at]!);
async function fillNewLine(u: User) {
  await u.click(button(ADD_SALES_LINE.chooseItemName));
  await u.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Choose SKU-C' }));
  await u.type(screen.getByRole('textbox', { name: ADD_SALES_LINE.quantityName }), '1.50');
  await u.type(screen.getByRole('textbox', { name: ADD_SALES_LINE.unitPriceName }), '12.50');
}
const bare = (l: SalesOrderLine): object => {
  const { unit_of_measure_code: _unit, ...rest } = l;
  void _unit;
  return rest;
};

afterEach(() => {
  vi.unstubAllGlobals();
});

const NEW = line(L3, 5, 'BOX', { inventory_item: { id: ITEM_C, sku: 'SKU-C', name: 'Crates' }, quantity: '1.500000' });

describe('a written line answered without its unit is no answer (N-8, N-9)', () => {
  it('N-8 — Add line 201 without a unit: went wrong, no re-read; the next Add sends the SAME key (plants: drop the check in `isSalesOrderLine` → red; consume the key before the guard → red)', async () => {
    const calls = route({ 'GET /bff/api/items': ITEMS, [`POST ${O}/lines`]: [json(201, bare(NEW)), json(201, NEW)], [`GET ${O}`]: json(200, order()), [`GET ${O}/lines`]: listOf([...SAME_ITEM, NEW]), [`GET ${O}/lines?archived=true`]: listOf(SAME_ITEM_DELETED) });
    show();
    const u = userEvent.setup();
    await fillNewLine(u);
    await u.click(button(ADD_SALES_LINE.submit));
    expect(await screen.findByText(WENT_WRONG)).toBeInTheDocument();
    expect(countOf(calls, O)).toBe(0);
    await u.click(button(ADD_SALES_LINE.submit));
    await waitFor(() => expect(document.body.textContent).toContain(ADD_SALES_LINE.after(5, 'SKU-C')));
    const keys = calls.filter((c) => c.method === 'POST').map((c) => c.headers.get('idempotency-key'));
    expect(keys).toHaveLength(2);
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(keys[1]).toBe(keys[0]);
  });

  it('N-9 — Save line 200 without a unit: went wrong, what was typed stays, nothing says saved (plant: drop the check in `isSalesOrderLine` → red)', async () => {
    route({ [`PATCH ${O}/lines/${L1}`]: json(200, bare(line(L1, 1, 'KG', { quantity: '7.000000' }))), [`GET ${O}`]: json(200, order()) });
    show();
    const u = userEvent.setup();
    await u.clear(qty(1));
    await u.type(qty(1), '7');
    await u.click(button(EDIT_SALES_LINE.saveName(1)));
    expect(await screen.findByText(WENT_WRONG)).toBeInTheDocument();
    expect((qty(1) as HTMLInputElement).value).toBe('7');
    expect(document.body.textContent).not.toContain(EDIT_SALES_LINE.saved(1));
  });
});

// The server cannot send this. It exists only to tell "read from the line" from "looked up by item".
describe('two lines of the same item with different units (N-10; plant: look the unit up by item id → red)', () => {
  it('the live cells each show their own line’s unit', () => {
    show({ order: CONFIRMED });
    expect([2, 3, 4].map((at) => cell(1, at))).toEqual(['5 KG', '2 KG', '3 KG']);
    expect([2, 3, 4].map((at) => cell(2, at))).toEqual(['5 BOX', '2 BOX', '3 BOX']);
  });
  it('a draft’s read-only cells each show their own line’s unit', () => {
    show({ canEditLine: false });
    expect([cell(1, 2), cell(2, 2)]).toEqual(['5 KG', '5 BOX']);
  });
  it('the edit rows’ two suffixes, shown and spoken, are their own line’s', () => {
    show();
    for (const [n, code, spoken, per] of [[1, 'KG', 'kilograms.', 'per kilogram.'], [2, 'BOX', 'boxes.', 'per box.']] as const) {
      expect(within(qty(n).closest('td')!).getByText(code)).toBeInTheDocument();
      expect(qty(n)).toHaveAccessibleDescription(expect.stringContaining(spoken));
      expect(within(price(n).closest('td')!).getByText(ADD_SALES_LINE.perUnit(code))).toBeInTheDocument();
      expect(price(n)).toHaveAccessibleDescription(expect.stringContaining(per));
    }
  });
  it('the Deleted lines each show their own line’s unit', () => {
    show();
    expect([cell(3, 2), cell(4, 2)]).toEqual(['5 L', '5 M']);
  });
});

describe('no re-read on the page reads an item (N-11; plant: read each line’s item again in that one path → red)', () => {
  const LIVE = { [`GET ${O}`]: json(200, order()), [`GET ${O}/lines`]: listOf(SAME_ITEM), [`GET ${O}/lines?archived=true`]: listOf(SAME_ITEM_DELETED) };
  let recorded: Recorded[] = [];
  const said = (text: string) => waitFor(() => expect(document.body.textContent).toContain(text));
  /** Each kind: how the page opens, what the server answers, the presses, what shows it has settled; how often it reads the lines. */
  const KINDS: { name: string; open?: Partial<SalesOrderPageProps>; routes: Routes; run: (u: User) => Promise<void>; lines?: number }[] = [
    {
      name: 'Save order',
      open: { canEdit: true, edit: EDIT },
      routes: { ...LIVE, [`PATCH ${O}`]: json(200, order({ warehouse: NORTH })), [`GET ${O}`]: json(200, order({ warehouse: NORTH })) },
      run: async (u) => {
        await u.selectOptions(screen.getByRole('combobox', { name: 'Warehouse' }), NORTH.id);
        await u.click(button(SALES_ORDER_PAGE.save));
        await said(SALES_ORDER_PAGE.saved('SO-000123'));
      },
    },
    {
      name: 'Add line',
      routes: { ...LIVE, 'GET /bff/api/items': ITEMS, [`POST ${O}/lines`]: json(201, NEW), [`GET ${O}/lines`]: listOf([...SAME_ITEM, NEW]) },
      run: async (u) => {
        await fillNewLine(u);
        await u.click(button(ADD_SALES_LINE.submit));
        await said(ADD_SALES_LINE.after(5, 'SKU-C'));
      },
    },
    {
      name: 'Save line refused as archived',
      routes: { ...LIVE, [`PATCH ${O}/lines/${L1}`]: refused('sales_order_line.is_archived', 'x') },
      run: async (u) => {
        await u.clear(qty(1));
        await u.type(qty(1), '7');
        await u.click(button(EDIT_SALES_LINE.saveName(1)));
        await said(EDIT_SALES_LINE.lineChanged(1));
      },
    },
    {
      // BK-66: a saved line reads the lines again too.
      name: 'Save line',
      routes: { ...LIVE, [`PATCH ${O}/lines/${L1}`]: json(200, line(L1, 1, 'KG', { quantity: '7.000000' })) },
      run: async (u) => {
        await u.clear(qty(1));
        await u.type(qty(1), '7');
        await u.click(button(EDIT_SALES_LINE.saveName(1)));
        await said(EDIT_SALES_LINE.saved(1));
      },
    },
    {
      name: 'Delete line',
      routes: { ...LIVE, [`DELETE ${O}/lines/${L1}`]: empty(204), [`GET ${O}/lines`]: listOf([SAME_ITEM[1]!]), [`GET ${O}/lines?archived=true`]: listOf([...SAME_ITEM_DELETED, line(L1, 1, 'KG', { archived_at: AT })]) },
      run: async (u) => {
        await u.click(button(DELETE_SALES_LINE.deleteName(1)));
        await said(DELETE_SALES_LINE.after(1, 'SKU-A', true));
      },
    },
    {
      name: 'Restore line',
      routes: { ...LIVE, [`POST ${O}/lines/${D1}/restoration`]: json(200, line(D1, 3, 'L')), [`GET ${O}/lines`]: listOf([...SAME_ITEM, line(D1, 3, 'L')]), [`GET ${O}/lines?archived=true`]: listOf([SAME_ITEM_DELETED[1]!]) },
      run: async (u) => {
        await u.click(button(RESTORE_SALES_LINE.name(3, 'SKU-A')));
        await said(RESTORE_SALES_LINE.after(3, 'SKU-A'));
      },
    },
    {
      name: 'Cancel order',
      open: { order: CONFIRMED, deletedLines: null },
      routes: { ...LIVE, [`POST ${O}/cancellation`]: json(200, order({ ...CONFIRMED, status: 'cancelled' })), [`GET ${O}`]: json(200, order({ ...CONFIRMED, status: 'cancelled' })) },
      run: async (u) => {
        await u.click(button(CANCEL_SALES_ORDER.action));
        await u.click(inDialog(CANCEL_SALES_ORDER.confirm));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      },
    },
    {
      name: 'Confirm order',
      routes: { ...LIVE, [`POST ${O}/confirmation`]: json(200, CONFIRMED), [`GET ${O}`]: json(200, CONFIRMED) },
      run: async (u) => {
        await u.click(button(CONFIRM_SALES_ORDER.action));
        await u.click(inDialog(CONFIRM_SALES_ORDER.confirm));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      },
    },
    {
      name: 'Restore order',
      open: { order: order({ archived_at: AT }), lines: null, deletedLines: null },
      routes: { ...LIVE, [`POST ${O}/restoration`]: json(200, order()) },
      run: async (u) => {
        await u.click(button(RESTORE_SALES_ORDER.action));
        await waitFor(() => expect(button(CONFIRM_SALES_ORDER.action)).toBeInTheDocument());
      },
    },
    {
      // A deleted order's lines are not read. A draft that someone restored in between reads live after the 204, so its are.
      name: 'Delete order',
      routes: { ...LIVE, [`DELETE ${O}`]: empty(204) },
      run: async (u) => {
        await u.click(button(DELETE_SALES_ORDER.action));
        await u.click(inDialog(DELETE_SALES_ORDER.confirm));
        await said(DELETE_SALES_ORDER.afterRestored('SO-000123'));
      },
    },
    ...(
      [
        ['Cancel', { order: CONFIRMED, deletedLines: null }, `POST ${O}/cancellation`, CANCEL_SALES_ORDER],
        ['Confirm', {}, `POST ${O}/confirmation`, CONFIRM_SALES_ORDER],
        ['Delete', {}, `DELETE ${O}`, DELETE_SALES_ORDER],
      ] as const
    ).map(([name, open, request, copy]) => ({
      // Closing the dialog after an answer reads the order and its lines again.
      name: `closing ${name} order’s dialog after a refusal`,
      open,
      routes: { ...LIVE, ...(name === 'Cancel' ? { [`GET ${O}`]: json(200, CONFIRMED) } : {}), [request]: refused('transaction.contention', 'Try again.') },
      run: async (u: User) => {
        await u.click(button(copy.action));
        await u.click(inDialog(copy.confirm));
        await within(screen.getByRole('dialog')).findByText('Try again.');
        await u.click(inDialog(copy.dismiss));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await waitFor(() => expect(countOf(recorded, `${O}/lines`)).toBe(1));
      },
    })),
    {
      name: 'the page’s Retry after a failed re-read (key 45)',
      routes: { ...LIVE, [`DELETE ${O}/lines/${L1}`]: empty(204), [`GET ${O}`]: [problem(500, 'x'), json(200, order())] },
      run: async (u) => {
        await u.click(button(DELETE_SALES_LINE.deleteName(1)));
        await said(SALES_ORDER_PAGE.rereadFailed);
        await u.click(button('Retry'));
        await waitFor(() => expect(screen.queryByText(SALES_ORDER_PAGE.rereadFailed)).toBeNull());
      },
    },
    {
      name: 'the Lines section’s Retry',
      open: { lines: { kind: 'server-error' }, deletedLines: null },
      routes: LIVE,
      run: async (u) => {
        expect(screen.getByText(SALES_ORDER_LINES.loadFailed)).toBeInTheDocument();
        await u.click(button('Retry'));
        await said(SALES_ORDER_LINES.count(2));
      },
    },
    {
      name: 'the Deleted lines Retry',
      open: { deletedLines: { kind: 'server-error' } },
      routes: LIVE,
      lines: 0,
      run: async (u) => {
        await u.click(within(screen.getByRole('region', { name: SALES_ORDER_LINES.deletedLines })).getByRole('button', { name: 'Retry' }));
        await waitFor(() => expect(cell(3, 2)).toBe('5 L'));
      },
    },
  ];

  it.each(KINDS)('$name', async ({ open, routes, run, lines = 1 }) => {
    recorded = route(routes);
    show(open);
    await run(userEvent.setup());
    // The path was really taken: its lines (or, for the Deleted lines Retry, the deleted lines alone) were read.
    expect(countOf(recorded, `${O}/lines`)).toBe(lines);
    if (lines === 0) expect(countOf(recorded, `${O}/lines?archived=true`)).toBe(1);
    // Asserted on every request sent, not on what a failed item read would show.
    expect(recorded.map(pathOf).filter((p) => p.startsWith('/bff/api/items/'))).toEqual([]);
    expect(screen.queryByText(SALES_ORDER_LINES.loadFailed)).toBeNull();
    expect(screen.queryByText(SALES_ORDER_LINES.deletedLinesLoadFailed)).toBeNull();
    // The lines show with their units (the second line is in every reading).
    if (screen.queryByRole('textbox', { name: EDIT_SALES_LINE.quantityName(2) }) !== null) expect(within(qty(2).closest('td')!).getByText('BOX')).toBeInTheDocument();
    else expect(cell(2, 2)).toBe('5 BOX');
  });
});
