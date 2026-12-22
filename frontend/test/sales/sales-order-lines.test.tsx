import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: nav.push, refresh: nav.refresh, replace: nav.replace }), usePathname: () => '/sales-orders/5a1b2c3d-0000-4000-8000-0000000000a1', useSearchParams: () => new URLSearchParams() }));
import { SalesOrderPage, type SalesOrderEdit, type SalesOrderPageProps } from '@/app/(app)/sales-orders/[id]/SalesOrderPage';
import { COULD_NOT_REACH, NOT_ADDED, NOT_DELETED, NOT_RESTORED, NOT_SAVED, REFUSED_WITHOUT_MESSAGE, WENT_WRONG } from '@/copy/headings';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { ADD_SALES_LINE, DELETE_SALES_LINE, EDIT_SALES_LINE, RESTORE_SALES_LINE, SALES_FORBIDDEN, SALES_ORDER_LINES, SALES_ORDER_PAGE } from '@/copy/sales';
import { gateCode } from '@/lib/bff/surface';
import { pageTitle } from '@/copy/shell';
import type { SalesOrder, SalesOrderLine } from '@/lib/api/sales';
import type { OrderLinesLoad } from '@/lib/sales/orders';
import { empty, held, json, page, problem, refused, renderWired, stubFetch, type Recorded, type Reply } from '../wired/harness';

// Sales S-4b1, a draft order's lines on /sales-orders/[id] (s4b-fe-lead-confirms.md Revision 1 — FINAL F-2 items 1–14,
// tests T-2…T-36; s4b-ux-copy.md Revision 1 — FINAL F-3, F-5). Rendered under the real providers with a stubbed fetch: the
// page's committed state, LinesSection, the Add row, the Edit rows and the item dialog, every write over the REAL
// `lib/sales/wired.ts` cuts and the browser transport. Two lines with DIFFERENT units (EA, KG), so a suffix reading the wrong
// item goes red. Each test names the mutation that turns it red.

afterEach(() => {
  vi.unstubAllGlobals();
  nav.refresh.mockReset();
});

const ORDER = '5a1b2c3d-0000-4000-8000-0000000000a1';
const ITEM_A = '6b2c3d4e-0000-4000-8000-0000000000b1';
const ITEM_B = '6b2c3d4e-0000-4000-8000-0000000000b2';
const ITEM_C = '6b2c3d4e-0000-4000-8000-0000000000b3';
const L1 = '8c1d2e3f-0000-4000-8000-0000000000e1';
const L2 = '8c1d2e3f-0000-4000-8000-0000000000e2';
const L3 = '8c1d2e3f-0000-4000-8000-0000000000e3';
const VIEWER = 'e1b2c3d4-0000-4000-8000-000000000001';
const CONTENTION = 'Some of the same records were being changed at the same moment. Nothing was saved; try again.';
const RACE = 'Another line was added to this order at the same moment. Try again.';

const draft = (over: Partial<SalesOrder> = {}): SalesOrder => ({
  id: ORDER,
  order_number: 'SO-000123',
  status: 'draft',
  customer: { id: 'c1b2c3d4-0000-4000-8000-0000000000c1', code: 'NW', name: 'Northwind' },
  warehouse: { id: 'c1b2c3d4-0000-4000-8000-0000000000d1', name: 'Main warehouse' },
  currency_code: 'GBP',
  total_amount: '100.0000',
  ordered_at: null,
  created_by: null,
  ship_to_line: '1 High Street',
  ship_to_city: 'Leeds',
  ship_to_postal_code: 'LS1 1AA',
  ship_to_country_code: 'GB',
  archived_at: null,
  ...over,
});
const line = (n: number, over: Partial<SalesOrderLine> = {}): SalesOrderLine => ({
  id: [L1, L2, L3][n - 1]!,
  line_number: n,
  inventory_item: n === 1 ? { id: ITEM_A, sku: 'SKU-A', name: 'Apples' } : n === 2 ? { id: ITEM_B, sku: 'SKU-B', name: 'Flour' } : { id: ITEM_C, sku: 'SKU-C', name: 'Crates' },
  quantity: '5.000000',
  quantity_fulfilled: '0.000000',
  quantity_outstanding: '5.000000',
  unit_price: '20.0000',
  unit_of_measure_code: n === 1 ? 'EA' : n === 2 ? 'KG' : 'BOX',
  archived_at: null,
  ...over,
});
const LINES = [line(1), line(2)];
const UNITS = { [ITEM_A]: 'EA', [ITEM_B]: 'KG' };
const OK_LINES: OrderLinesLoad = { kind: 'ok', lines: LINES, units: UNITS };
const getItem = (id: string, unit: string) => json(200, { id, sku: 'S', name: 'Thing', unit_of_measure_code: unit, supplier: null, holds_stock: true, reorder_point: null, reorder_quantity: null, archived_at: null });
const linesReply = (ls: SalesOrderLine[] = LINES) => json(200, { items: ls, next_cursor: null, previous_cursor: null });
const CHOICE_C = { id: ITEM_C, sku: 'SKU-C', name: 'Crates', unit_of_measure_code: 'BOX', supplier: null, holds_stock: true, reorder_point: null, reorder_quantity: null, archived_at: null };
const ITEMS = () => json(200, page([CHOICE_C]));
const lost: Reply = () => {
  throw new TypeError('Failed to fetch');
};
const conflict = () => problem(409, 'idempotency-key-conflict', { detail: 'This Idempotency-Key was already used with a different request.' });
const invalid = (...errors: { pointer: string; code: string }[]) => problem(422, 'validation-failed', { errors: errors.map((e) => ({ ...e, message: 'served words' })) });

const show = (over: Partial<SalesOrderPageProps> = {}) =>
  renderWired(<SalesOrderPage order={draft()} lines={OK_LINES} fulfilAccess={null} viewerId={VIEWER} canOpenCustomer={false} canOpenWarehouse={false} canReadLines canAddLine canEditLine {...over} />);

const posts = (calls: Recorded[]) => calls.filter((c) => c.method === 'POST');
const patches = (calls: Recorded[]) => calls.filter((c) => c.method === 'PATCH');
const pathOf = (c: Recorded) => new URL(c.url, 'http://localhost').pathname;
const gets = (calls: Recorded[]) => calls.filter((c) => c.method === 'GET').map(pathOf);
const keys = (calls: Recorded[]) => posts(calls).map((c) => c.headers.get('idempotency-key'));
const newRow = () => screen.queryByRole('row', { name: ADD_SALES_LINE.rowName });
const chooseButton = () => screen.getByRole('button', { name: ADD_SALES_LINE.chooseItemName });
const changeButton = () => screen.getByRole('button', { name: ADD_SALES_LINE.changeName });
const addQty = () => screen.getByRole('textbox', { name: ADD_SALES_LINE.quantityName });
const addPrice = () => screen.getByRole('textbox', { name: ADD_SALES_LINE.unitPriceName });
const addButton = () => screen.getByRole('button', { name: ADD_SALES_LINE.submit });
const qty = (n: number) => screen.getByRole('textbox', { name: EDIT_SALES_LINE.quantityName(n) });
const price = (n: number) => screen.getByRole('textbox', { name: EDIT_SALES_LINE.unitPriceName(n) });
const saveLine = (n: number) => screen.getByRole('button', { name: EDIT_SALES_LINE.saveName(n) });
const heading = () => screen.getByRole('heading', { level: 2, name: SALES_ORDER_LINES.heading });
const MAIN_ID = 'c1b2c3d4-0000-4000-8000-0000000000d1';
const NORTH_ID = 'c1b2c3d4-0000-4000-8000-0000000000d2';
const EDIT: SalesOrderEdit = {
  warehouses: { kind: 'ok', warehouses: [{ id: MAIN_ID, code: 'MAIN', name: 'Main warehouse' }, { id: NORTH_ID, code: 'NTH', name: 'North' }] },
  addresses: { kind: 'ok', addresses: [{ id: '9d1e2f30-0000-4000-8000-00000000d001', kind: 'shipping', line: '1 High Street', city: 'Leeds', postal_code: 'LS1 1AA', country_code: 'GB' }] },
};
/** The page with the header editor too (the header Save runs outside lineWrites). */
const showEditor = () => show({ canEdit: true, edit: EDIT });
const warehouseSelect = () => screen.getByRole('combobox', { name: 'Warehouse' });
const headerSave = () => screen.getByRole('button', { name: SALES_ORDER_PAGE.save });

/** Opens the item dialog (its first read answered by the queue) and chooses SKU-C. */
async function chooseC(u: ReturnType<typeof userEvent.setup>, from: () => HTMLElement = chooseButton) {
  await u.click(from());
  await u.click(within(await screen.findByRole('dialog', { name: 'Choose an item' })).getByRole('button', { name: 'Choose SKU-C' }));
}
/** Chooses SKU-C and types the two boxes. */
async function fillNewLine(u: ReturnType<typeof userEvent.setup>, q = '1.50', p = '12.50') {
  await chooseC(u);
  await u.type(addQty(), q);
  await u.type(addPrice(), p);
}
const created = (over: Partial<SalesOrderLine> = {}) => json(201, line(3, { quantity: '1.500000', unit_price: '12.5000', ...over }));
/** The re-read after an Add: the order, its lines with the new one, and the new item's unit only. */
const afterAdd = (o: SalesOrder = draft({ total_amount: '118.7500' })) => [json(200, o), linesReply([...LINES, line(3, { quantity: '1.500000', unit_price: '12.5000' })]), getItem(ITEM_C, 'BOX')];

describe('S-4b1 — who sees the line actions (T-2, T-31)', () => {
  it('T-2 — no Add row and no edit boxes without the line flags; both with them (mut: decide from ORDER_GATES → red)', () => {
    const { unmount } = show({ canAddLine: false, canEditLine: false });
    expect(newRow()).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
    unmount();
    show();
    expect(newRow()).not.toBeNull();
    expect(qty(1)).toBeInTheDocument();
    expect(qty(2)).toBeInTheDocument();
  });

  it('T-2 — a failed first lines read shows no Add row; the section’s Retry answering ok shows it (mut: decide the flag on lines-read success → red)', async () => {
    stubFetch([linesReply(), getItem(ITEM_A, 'EA'), getItem(ITEM_B, 'KG')]);
    show({ lines: { kind: 'server-error' } });
    expect(newRow()).toBeNull();
    const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(newRow()).not.toBeNull());
  });

  it('T-31 — a draft shows Line · Item · Quantity · Unit price for a viewer with no line action, Actions added for an editor; a confirmed order keeps six (mut: keep the old columns for a non-editor draft → red)', () => {
    const headers = () => screen.getAllByRole('columnheader').map((h) => h.textContent);
    const { unmount } = show({ canAddLine: false, canEditLine: false });
    expect(headers()).toEqual(['Line', 'Item', 'Quantity', 'Unit price (GBP)']);
    unmount();
    const second = show();
    expect(headers()).toEqual(['Line', 'Item', 'Quantity', 'Unit price (GBP)', 'Actions']);
    second.unmount();
    show({ order: draft({ status: 'confirmed', ordered_at: '2026-03-04T11:00:00Z' }) });
    expect(headers()).toEqual(['Line', 'Item', 'Ordered', 'Shipped so far', 'Still to ship', 'Unit price (GBP)']);
    expect(newRow()).toBeNull();
  });
});

describe('S-4b1 — Add line (T-3…T-7, T-14, T-15, T-19, T-35)', () => {
  it('T-3 — one POST of exactly the three members as typed, a key header, then the re-read; the row clears, Choose an item focused, `after` (mut: trim the quantity → red)', async () => {
    const calls = stubFetch([ITEMS(), created(), ...afterAdd()]);
    show();
    const u = userEvent.setup();
    await fillNewLine(u, ' 1.50', '12.50');
    await u.click(addButton());
    await waitFor(() => expect(document.body.textContent).toContain(ADD_SALES_LINE.after(3, 'SKU-C')));
    expect(posts(calls)).toHaveLength(1);
    expect(JSON.parse(posts(calls)[0]!.body!)).toEqual({ inventory_item_id: ITEM_C, quantity: ' 1.50', unit_price: '12.50' });
    expect(keys(calls)[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(gets(calls)).toEqual(['/bff/api/items', `/bff/api/sales-orders/${ORDER}`, `/bff/api/sales-orders/${ORDER}/lines`, `/bff/api/items/${ITEM_C}`]);
    await waitFor(() => expect(chooseButton()).toHaveFocus());
    expect((addQty() as HTMLInputElement).value).toBe('');
    expect(qty(3)).toBeInTheDocument();
  });

  it('T-3b — a replayed 201 whose re-read is a confirmed order: `after` in the status region, no Add row, focus on the Lines heading (mut: focus Item unconditionally → red)', async () => {
    const confirmed = draft({ status: 'confirmed', ordered_at: '2026-03-04T11:00:00Z', total_amount: '118.7500' });
    stubFetch([ITEMS(), lost, created(), json(200, confirmed), linesReply([...LINES, line(3, { quantity: '1.500000', unit_price: '12.5000' })]), getItem(ITEM_C, 'BOX')]);
    show();
    const u = userEvent.setup();
    await fillNewLine(u);
    await u.click(addButton());
    await screen.findByText(ADD_SALES_LINE.interrupted('SKU-C'));
    await u.click(addButton());
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain(ADD_SALES_LINE.after(3, 'SKU-C')));
    expect(newRow()).toBeNull();
    await waitFor(() => expect(heading()).toHaveFocus());
  });

  it('T-3b — a 201 whose lines re-read fails: `afterListStale`, the row gone behind the region error, focus on the Lines heading (mut: focus Item unconditionally → red)', async () => {
    stubFetch([ITEMS(), created(), json(200, draft({ total_amount: '118.7500' })), json(500, {})]);
    show();
    const u = userEvent.setup();
    await fillNewLine(u);
    await u.click(addButton());
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain(ADD_SALES_LINE.afterListStale(3, 'SKU-C')));
    expect(newRow()).toBeNull();
    await waitFor(() => expect(heading()).toHaveFocus());
  });

  it('T-4 — after a lost answer two presses send the SAME key; after a well-formed 201 and after a conflict the next press sends a new one (mut: mint per press → red)', async () => {
    // The conflict's re-read reads no unit: SKU-C's is already shown (`known`).
    const calls = stubFetch([ITEMS(), lost, lost, created(), ...afterAdd(), ITEMS(), conflict(), ...afterAdd().slice(0, 2), ITEMS(), lost]);
    show();
    const u = userEvent.setup();
    await fillNewLine(u);
    await u.click(addButton());
    await screen.findByText(ADD_SALES_LINE.interrupted('SKU-C'));
    await u.click(addButton());
    await waitFor(() => expect(posts(calls)).toHaveLength(2));
    await waitFor(() => expect(addButton()).not.toHaveAttribute('aria-busy'));
    await u.click(addButton());
    await waitFor(() => expect(document.body.textContent).toContain(ADD_SALES_LINE.after(3, 'SKU-C')));
    await fillNewLine(u);
    await u.click(addButton());
    await waitFor(() => expect(document.body.textContent).toContain(ADD_SALES_LINE.earlierAdded));
    await chooseC(u, changeButton);
    await u.click(addButton());
    await waitFor(() => expect(posts(calls)).toHaveLength(5));
    const k = keys(calls);
    expect(k[0]).toBe(k[1]);
    expect(k[1]).toBe(k[2]);
    expect(k[3]).not.toBe(k[2]);
    expect(k[4]).not.toBe(k[3]);
  });

  it('T-5 — 422 unknown_reference at /inventory_item_id: the choice stays, `itemGone`, focus on Change, nothing more is sent (mut: clear the choice → red; re-read on a 422 → red)', async () => {
    const calls = stubFetch([ITEMS(), invalid({ pointer: '/inventory_item_id', code: 'unknown_reference' })]);
    show();
    const u = userEvent.setup();
    await fillNewLine(u);
    await u.click(addButton());
    expect(await screen.findByText(ADD_SALES_LINE.itemGone)).toBeInTheDocument();
    expect(screen.getByText(ADD_SALES_LINE.chosenItem('SKU-C', 'Crates'))).toBeInTheDocument();
    await waitFor(() => expect(changeButton()).toHaveFocus());
    expect(calls).toHaveLength(2);
    expect(document.body.textContent).not.toContain('served words');
    // Commit RED M-3 (UX key 56, the S-3 key 52b shape): Change drops the sentence; Go back leaves the choice and no sentence.
    stubFetch([ITEMS()]);
    await u.click(changeButton());
    const dialog = await screen.findByRole('dialog', { name: 'Choose an item' });
    await u.click(within(dialog).getByRole('button', { name: 'Go back' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByText(ADD_SALES_LINE.itemGone)).toBeNull();
    expect(screen.getByText(ADD_SALES_LINE.chosenItem('SKU-C', 'Crates'))).toBeInTheDocument();
  });

  it('T-6 — a lost answer: `interrupted(sku)` under Could not reach, the entries kept, NO re-read (mut: re-read on a lost answer → red)', async () => {
    const calls = stubFetch([ITEMS(), lost]);
    show();
    const u = userEvent.setup();
    await fillNewLine(u);
    await u.click(addButton());
    expect(await screen.findByText(ADD_SALES_LINE.interrupted('SKU-C'))).toBeInTheDocument();
    expect(screen.getByText(COULD_NOT_REACH)).toBeInTheDocument();
    expect((addQty() as HTMLInputElement).value).toBe('1.50');
    expect(gets(calls)).toEqual(['/bff/api/items']);
  });

  it('T-6b — a malformed 201 is a lost answer and does NOT consume the key (mut: consume on any 2xx → red)', async () => {
    const calls = stubFetch([ITEMS(), json(201, { id: L3 }), created(), ...afterAdd()]);
    show();
    const u = userEvent.setup();
    await fillNewLine(u);
    await u.click(addButton());
    expect(await screen.findByText(ADD_SALES_LINE.interrupted('SKU-C'))).toBeInTheDocument();
    expect(screen.getByText(WENT_WRONG)).toBeInTheDocument();
    await u.click(addButton());
    await waitFor(() => expect(document.body.textContent).toContain(ADD_SALES_LINE.after(3, 'SKU-C')));
    expect(keys(calls)[0]).toBe(keys(calls)[1]);
  });

  it('T-6c — from a draft with no lines: a conflict after a lost answer re-reads once, commits, keeps the entries, consumes the key, says `earlierAdded` in the status region, focus on Add line (mut: keep the key → red; focus the banner → red; draw the table only with lines → red)', async () => {
    const calls = stubFetch([ITEMS(), lost, conflict(), json(200, draft({ total_amount: '18.7500' })), linesReply([line(1, { inventory_item: { id: ITEM_C, sku: 'SKU-C', name: 'Crates' }, unit_of_measure_code: 'BOX' })]), getItem(ITEM_C, 'BOX'), lost]);
    show({ lines: { kind: 'ok', lines: [], units: {} } });
    expect(newRow()).not.toBeNull();
    expect(screen.getByText(SALES_ORDER_LINES.empty)).toBeInTheDocument();
    expect(screen.getByText(SALES_ORDER_LINES.emptyNote)).toBeInTheDocument();
    const u = userEvent.setup();
    await fillNewLine(u);
    await u.click(addButton());
    await screen.findByText(ADD_SALES_LINE.interrupted('SKU-C'));
    await u.click(addButton());
    await waitFor(() => expect(document.body.textContent).toContain(ADD_SALES_LINE.earlierAdded));
    expect(screen.getByRole('status').textContent).toContain(ADD_SALES_LINE.earlierAdded);
    expect(gets(calls).filter((p) => p === `/bff/api/sales-orders/${ORDER}`)).toHaveLength(1);
    expect(qty(1)).toBeInTheDocument();
    expect((addQty() as HTMLInputElement).value).toBe('1.50');
    await waitFor(() => expect(addButton()).toHaveFocus());
    await u.click(addButton());
    await waitFor(() => expect(posts(calls)).toHaveLength(3));
    expect(keys(calls)[2]).not.toBe(keys(calls)[1]);
  });

  it('T-6c — the conflict’s lines re-read fails: `earlierAddedReload`, focus on the Lines heading (mut: no focus fallback → red)', async () => {
    stubFetch([ITEMS(), conflict(), json(200, draft()), json(500, {})]);
    show({ lines: { kind: 'ok', lines: [], units: {} } });
    const u = userEvent.setup();
    await fillNewLine(u);
    await u.click(addButton());
    await waitFor(() => expect(document.body.textContent).toContain(ADD_SALES_LINE.earlierAddedReload));
    expect(newRow()).toBeNull();
    await waitFor(() => expect(heading()).toHaveFocus());
  });

  it('T-6c — the conflict’s re-read shows a confirmed order: the order kind, not `earlierAdded` (mut: show earlierAdded on a non-draft re-read → red)', async () => {
    const confirmed = draft({ status: 'confirmed', ordered_at: '2026-03-04T11:00:00Z' });
    stubFetch([ITEMS(), conflict(), json(200, confirmed), linesReply([line(1)]), getItem(ITEM_A, 'EA')]);
    show({ lines: { kind: 'ok', lines: [], units: {} } });
    const u = userEvent.setup();
    await fillNewLine(u);
    await u.click(addButton());
    expect(await screen.findByText(SALES_ORDER_PAGE.noLongerDraft('SO-000123', 'confirmed'))).toBeInTheDocument();
    expect(screen.getByText(NOT_ADDED)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(ADD_SALES_LINE.earlierAdded);
  });

  it('T-7 — Add 409 not-draft whose re-read is confirmed → `noLongerDraft` (mut: map it to generic → red)', async () => {
    const confirmed = draft({ status: 'confirmed', ordered_at: '2026-03-04T11:00:00Z' });
    stubFetch([ITEMS(), refused('sales_order.is_editable_only_while_draft', 'Only a draft sales order can be changed.'), json(200, confirmed), linesReply(), getItem(ITEM_A, 'EA'), getItem(ITEM_B, 'KG')]);
    show();
    const u = userEvent.setup();
    await fillNewLine(u);
    await u.click(addButton());
    expect(await screen.findByText(SALES_ORDER_PAGE.noLongerDraft('SO-000123', 'confirmed'))).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('Only a draft sales order can be changed.');
  });

  it('T-14 — after adding a new item, exactly one GetItem, for that id (mut: drop `known` → red)', async () => {
    const calls = stubFetch([ITEMS(), created(), ...afterAdd()]);
    show();
    const u = userEvent.setup();
    await fillNewLine(u);
    await u.click(addButton());
    await waitFor(() => expect(document.body.textContent).toContain(ADD_SALES_LINE.after(3, 'SKU-C')));
    expect(gets(calls).filter((p) => p.startsWith('/bff/api/items/'))).toEqual([`/bff/api/items/${ITEM_C}`]);
  });

  it('M-2 (UX F-5) — the dialog’s columns are SKU · Name · Unit · Choose, and its Unit cell is unitLabel(code), never the bare code (mut: render the bare code → red)', async () => {
    stubFetch([ITEMS()]);
    show();
    const u = userEvent.setup();
    await u.click(chooseButton());
    const dialog = await screen.findByRole('dialog', { name: 'Choose an item' });
    expect(within(dialog).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['SKU', 'Name', 'Unit', 'Choose']);
    const cells = within(within(dialog).getByRole('button', { name: 'Choose SKU-C' }).closest('tr')!).getAllByRole('cell').map((c) => c.textContent);
    expect(cells.slice(0, 3)).toEqual(['SKU-C', 'Crates', 'Box (BOX)']);
  });

  it('T-15 — the dialog’s unit is never seeded into the page’s units: the new row’s suffix is GetItem’s (mut: seed `known` from the choice → red)', async () => {
    stubFetch([ITEMS(), created(), json(200, draft()), linesReply([...LINES, line(3, { quantity: '1.500000', unit_price: '12.5000' })]), getItem(ITEM_C, 'KG')]);
    show();
    const u = userEvent.setup();
    await fillNewLine(u);
    // The new row's suffix is the dialog's BOX while choosing.
    expect(within(newRow()!).getByText('BOX')).toBeInTheDocument();
    await u.click(addButton());
    await waitFor(() => expect(qty(3)).toBeInTheDocument());
    expect(within(qty(3).closest('td')!).getByText('KG')).toBeInTheDocument();
    expect(within(qty(3).closest('td')!).queryByText('BOX')).toBeNull();
  });

  it('T-19 — an item dialog read answering after the row was cleared opens nothing (mut: no generation guard → red)', async () => {
    const slow = held();
    stubFetch([ITEMS(), slow.reply, created(), ...afterAdd()]);
    show();
    const u = userEvent.setup();
    await fillNewLine(u);
    // Change opens a read that is still out when Add line's 201 clears the row.
    await u.click(changeButton());
    await u.click(addButton());
    await waitFor(() => expect(document.body.textContent).toContain(ADD_SALES_LINE.after(3, 'SKU-C')));
    await act(async () => slow.release(ITEMS()));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('T-35 — contention and the add race render as served by rule code; another code and an empty message say REFUSED_WITHOUT_MESSAGE (mut: render the served detail for any code → red)', async () => {
    stubFetch([ITEMS(), refused('transaction.contention', CONTENTION), refused('sales_order_line.line_number_is_unique_per_order', RACE), refused('sales_order_line.something_else', 'Served words nobody chose.'), refused('transaction.contention', '')]);
    show();
    const u = userEvent.setup();
    await fillNewLine(u);
    await u.click(addButton());
    expect(await screen.findByText(CONTENTION)).toBeInTheDocument();
    await u.click(addButton());
    expect(await screen.findByText(RACE)).toBeInTheDocument();
    await u.click(addButton());
    expect(await screen.findByText(REFUSED_WITHOUT_MESSAGE)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('Served words nobody chose.');
    await u.click(addButton());
    await waitFor(() => expect(screen.getAllByText(REFUSED_WITHOUT_MESSAGE)).toHaveLength(1));
    expect(document.body.textContent).not.toContain(CONTENTION);
  });

  it('T-18 — a dialog read refused 403 names ListItems’ permission label (review check: GetItem shares the code, so a planted gateCode(\'GetItem\') stays green)', async () => {
    stubFetch([problem(403, 'permission-denied')]);
    show();
    const u = userEvent.setup();
    await u.click(chooseButton());
    const dialog = await screen.findByRole('dialog', { name: 'Choose an item' });
    const label = PERMISSION_LABELS[gateCode('ListItems')!]!.label;
    await waitFor(() => expect(dialog.textContent).toContain(`${SALES_FORBIDDEN.before}${label}${SALES_FORBIDDEN.after}`));
  });

  it('client refusals: no item → `itemRequired`; an empty box → its sentence; nothing sent', async () => {
    const calls = stubFetch([ITEMS()]);
    show();
    const u = userEvent.setup();
    await u.click(addButton());
    expect(await screen.findByText(ADD_SALES_LINE.itemRequired)).toBeInTheDocument();
    await waitFor(() => expect(chooseButton()).toHaveFocus());
    await chooseC(u);
    await u.click(addButton());
    expect(await screen.findByText(ADD_SALES_LINE.quantityRequired)).toBeInTheDocument();
    expect(screen.getByText(ADD_SALES_LINE.unitPriceRequired)).toBeInTheDocument();
    expect(posts(calls)).toHaveLength(0);
  });

  it('a 422 at the boxes: key 57 / 58 / total by pointer and code, never the served words', async () => {
    stubFetch([ITEMS(), invalid({ pointer: '/quantity', code: 'not_a_positive_decimal' }, { pointer: '/unit_price', code: 'total_out_of_range' })]);
    show();
    const u = userEvent.setup();
    await fillNewLine(u, '1,5');
    await u.click(addButton());
    expect(await screen.findByText(ADD_SALES_LINE.quantityInvalid)).toBeInTheDocument();
    expect(screen.getByText(ADD_SALES_LINE.totalTooLarge)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('served words');
  });
});

describe('S-4b1 — Save line (T-8, T-11, T-12…T-12d, T-36)', () => {
  it('T-8 — sends only the changed box; aria-disabled with saveNothing while nothing differs; an emptied box shows its sentence and sends nothing (mut: send both boxes → red; send the empty box → red)', async () => {
    const calls = stubFetch([json(200, line(2, { unit_price: '25.0000' })), json(200, draft())]);
    show();
    expect(saveLine(2)).toHaveAttribute('aria-disabled', 'true');
    expect(document.body.textContent).toContain(SALES_ORDER_PAGE.saveNothing);
    expect((qty(2) as HTMLInputElement).value).toBe('5');
    expect((price(2) as HTMLInputElement).value).toBe('20.0000');
    const u = userEvent.setup();
    await u.clear(qty(1));
    await u.click(saveLine(1));
    expect(await screen.findByText(ADD_SALES_LINE.quantityRequired)).toBeInTheDocument();
    expect(patches(calls)).toHaveLength(0);
    await u.clear(price(2));
    await u.type(price(2), '25');
    await u.click(saveLine(2));
    await waitFor(() => expect(document.body.textContent).toContain(EDIT_SALES_LINE.saved(2)));
    expect(JSON.parse(patches(calls)[0]!.body!)).toEqual({ unit_price: '25' });
    expect(pathOf(patches(calls)[0]!)).toBe(`/bff/api/sales-orders/${ORDER}/lines/${L2}`);
  });

  it('T-11 — Save line 200 re-reads only GetSalesOrder; the row shows its own body (mut: re-read the lines after a Save → red)', async () => {
    const calls = stubFetch([json(200, line(1, { quantity: '7.000000' })), json(200, draft({ total_amount: '140.0000' }))]);
    show();
    const u = userEvent.setup();
    await u.clear(qty(1));
    await u.type(qty(1), '7');
    await u.click(saveLine(1));
    await waitFor(() => expect(document.body.textContent).toContain(EDIT_SALES_LINE.saved(1)));
    expect(gets(calls)).toEqual([`/bff/api/sales-orders/${ORDER}`]);
    expect((qty(1) as HTMLInputElement).value).toBe('7');
    expect(screen.getByText('140.00 GBP')).toBeInTheDocument();
    expect(saveLine(1)).toHaveAttribute('aria-disabled', 'true');
    await waitFor(() => expect(saveLine(1)).toHaveFocus());
  });

  it('T-12 — 409 is_archived with the line live in the re-read → `lineChanged(n)` in the row, typed values kept (mut: show changedSinceLoaded → red; clear typed values → red)', async () => {
    stubFetch([refused('sales_order_line.is_archived', 'This line is already archived.'), json(200, draft()), linesReply(), getItem(ITEM_A, 'EA'), getItem(ITEM_B, 'KG')]);
    show();
    const u = userEvent.setup();
    await u.clear(qty(1));
    await u.type(qty(1), '9');
    await u.click(saveLine(1));
    expect(await screen.findByText(EDIT_SALES_LINE.lineChanged(1))).toBeInTheDocument();
    expect((qty(1) as HTMLInputElement).value).toBe('9');
    expect(document.body.textContent).not.toContain(SALES_ORDER_PAGE.changedSinceLoaded('SO-000123'));
    expect(document.body.textContent).not.toContain('archived');
  });

  it('T-12 — 409 is_archived with the line absent from the re-read → `lineGone(n)` above the table under Not saved', async () => {
    stubFetch([refused('sales_order_line.is_archived', 'This line is already archived.'), json(200, draft()), linesReply([line(2)]), getItem(ITEM_B, 'KG')]);
    show();
    const u = userEvent.setup();
    await u.clear(qty(1));
    await u.type(qty(1), '9');
    await u.click(saveLine(1));
    expect(await screen.findByText(EDIT_SALES_LINE.lineGone(1, false))).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: EDIT_SALES_LINE.quantityName(1) })).toBeNull();
    expect(screen.getByText(NOT_SAVED)).toBeInTheDocument();
  });

  it('T-12b — Edit 404 → `lineGone(n)` (mut: show notFoundInline → red)', async () => {
    stubFetch([problem(404, 'not-found'), json(200, draft()), linesReply([line(2)]), getItem(ITEM_B, 'KG')]);
    show();
    const u = userEvent.setup();
    await u.clear(qty(1));
    await u.type(qty(1), '9');
    await u.click(saveLine(1));
    expect(await screen.findByText(EDIT_SALES_LINE.lineGone(1, false))).toBeInTheDocument();
  });

  it('T-12c — a lost Save: `interrupted(n)`, typed kept, Save line not aria-disabled, no re-read (mut: clear typed values on a lost answer → red)', async () => {
    const calls = stubFetch([lost]);
    show();
    const u = userEvent.setup();
    await u.clear(qty(1));
    await u.type(qty(1), '9');
    await u.click(saveLine(1));
    expect(await screen.findByText(EDIT_SALES_LINE.interrupted(1))).toBeInTheDocument();
    expect((qty(1) as HTMLInputElement).value).toBe('9');
    expect(saveLine(1)).not.toHaveAttribute('aria-disabled');
    expect(gets(calls)).toEqual([]);
  });

  it('T-12d — 409 is_archived with a FAILED re-read → `lineGone(n)`, the row and its typed values kept (mut: show nothing → red; show lineChanged → red)', async () => {
    stubFetch([refused('sales_order_line.is_archived', 'This line is already archived.'), json(500, {})]);
    show();
    const u = userEvent.setup();
    await u.clear(qty(1));
    await u.type(qty(1), '9');
    await u.click(saveLine(1));
    expect(await screen.findByText(EDIT_SALES_LINE.lineGone(1, false))).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(EDIT_SALES_LINE.lineChanged(1));
    expect((qty(1) as HTMLInputElement).value).toBe('9');
  });

  it('T-36 — a Save line press while an Add is in flight sends nothing (mut: Add bypasses lineWrites → red)', async () => {
    const slow = held();
    const calls = stubFetch([ITEMS(), slow.reply]);
    show();
    const u = userEvent.setup();
    await fillNewLine(u);
    await u.clear(qty(1));
    await u.type(qty(1), '9');
    await u.click(addButton());
    await waitFor(() => expect(posts(calls)).toHaveLength(1));
    fireEvent.submit(saveLine(1).closest('form')!);
    expect(patches(calls)).toHaveLength(0);
    await act(async () => slow.release(json(500, {})));
  });
});

describe('S-4b1 — page state (T-10, T-13, T-21, T-30)', () => {
  it('T-10 — typed line values survive another line’s Save; a failed reading keeps them; an OK reading without the line prunes them (mut: prune on any reading → red)', async () => {
    stubFetch([
      json(200, line(1, { quantity: '7.000000' })),
      json(200, draft()),
      refused('sales_order.is_editable_only_while_draft', 'x'),
      json(200, draft()),
      json(500, {}),
      linesReply([line(1, { quantity: '7.000000' })]),
      getItem(ITEM_A, 'EA'),
    ]);
    show();
    const u = userEvent.setup();
    await u.clear(price(2));
    await u.type(price(2), '33');
    await u.clear(qty(1));
    await u.type(qty(1), '7');
    await u.click(saveLine(1));
    await waitFor(() => expect(document.body.textContent).toContain(EDIT_SALES_LINE.saved(1)));
    expect((price(2) as HTMLInputElement).value).toBe('33');
    // A Save whose re-read commits a failed lines reading: the rows go, their typed text is kept.
    await u.clear(qty(1));
    await u.type(qty(1), '8');
    await u.click(saveLine(1));
    await waitFor(() => expect(screen.queryByRole('textbox', { name: EDIT_SALES_LINE.quantityName(1) })).toBeNull());
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(qty(1)).toBeInTheDocument());
    expect((qty(1) as HTMLInputElement).value).toBe('8');
    // Line 2 is absent from that OK reading: its text is pruned.
    expect(screen.queryByRole('textbox', { name: EDIT_SALES_LINE.quantityName(2) })).toBeNull();
  });

  it('T-13 — the section’s own Retry: rows show the retried reading (review check: every row drawn from it remounts, so the planted `linesAsOf = lines.asOf` stays green; recorded)', async () => {
    stubFetch([linesReply([line(1, { quantity: '9.000000' }), line(2)]), getItem(ITEM_A, 'EA'), getItem(ITEM_B, 'KG')]);
    show({ lines: { kind: 'server-error' } });
    const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(qty(1)).toBeInTheDocument());
    expect((qty(1) as HTMLInputElement).value).toBe('9');
  });

  it('T-21 — a line write whose reading carries another customer sets the tab title; no refresh (mut: write the title without pageTitle → red)', async () => {
    stubFetch([json(200, line(1, { quantity: '7.000000' })), json(200, draft({ customer: { id: 'c1b2c3d4-0000-4000-8000-0000000000c9', code: 'ACME', name: 'Acme Corp' } }))]);
    document.title = 'sentinel';
    show();
    const u = userEvent.setup();
    await u.clear(qty(1));
    await u.type(qty(1), '7');
    await u.click(saveLine(1));
    await waitFor(() => expect(document.title).toBe(pageTitle(SALES_ORDER_PAGE.title('SO-000123', 'ACME', 'Acme Corp'))));
    expect(nav.refresh).not.toHaveBeenCalled();
  });

  it('T-30 — a lines reading requested between a line PATCH and its 200 does not hide the row’s 200 body (mut: stamp the row body at send → red)', async () => {
    const patch = held();
    const north = draft({ warehouse: { id: NORTH_ID, name: 'North' } });
    stubFetch([patch.reply, json(200, north), json(200, north), linesReply(), getItem(ITEM_A, 'EA'), getItem(ITEM_B, 'KG'), json(200, north)]);
    showEditor();
    const u = userEvent.setup();
    await u.clear(qty(1));
    await u.type(qty(1), '7');
    await u.click(saveLine(1));
    // The header Save runs outside lineWrites: its re-read reads the lines (line 1 still 5) after the line PATCH was sent.
    await u.selectOptions(warehouseSelect(), NORTH_ID);
    await u.click(headerSave());
    await waitFor(() => expect(document.body.textContent).toContain(SALES_ORDER_PAGE.saved('SO-000123')));
    await act(async () => patch.release(json(200, line(1, { quantity: '7.000000' }))));
    await waitFor(() => expect(document.body.textContent).toContain(EDIT_SALES_LINE.saved(1)));
    expect((qty(1) as HTMLInputElement).value).toBe('7');
  });

  it('T-30 — a header Save started first and answered last does not lose to a line write’s older commit (mut: stamp the header Save at write start → red)', async () => {
    const header = held();
    const later = draft({ warehouse: { id: NORTH_ID, name: 'North' }, total_amount: '300.0000' });
    stubFetch([header.reply, json(200, line(1, { quantity: '7.000000' })), json(200, draft({ total_amount: '140.0000' })), json(200, later), linesReply([line(1, { quantity: '7.000000' }), line(2)]), getItem(ITEM_A, 'EA'), getItem(ITEM_B, 'KG')]);
    showEditor();
    const u = userEvent.setup();
    await u.selectOptions(warehouseSelect(), NORTH_ID);
    await u.click(headerSave());
    await u.clear(qty(1));
    await u.type(qty(1), '7');
    await u.click(saveLine(1));
    await waitFor(() => expect(screen.getByText('140.00 GBP')).toBeInTheDocument());
    await act(async () => header.release(json(200, later)));
    await waitFor(() => expect(screen.getByText('300.00 GBP')).toBeInTheDocument());
  });

  it('T-9 / T-10 — a header choice survives a line Save 200; a typed line value survives a header Save 200 (mut: reset header choices on every new order → red; prune typed text on a header Save → red)', async () => {
    const north = draft({ warehouse: { id: NORTH_ID, name: 'North' } });
    stubFetch([json(200, line(1, { quantity: '7.000000' })), json(200, draft()), json(200, north), json(200, north), linesReply(), getItem(ITEM_A, 'EA'), getItem(ITEM_B, 'KG')]);
    showEditor();
    const u = userEvent.setup();
    await u.selectOptions(warehouseSelect(), NORTH_ID);
    await u.clear(qty(1));
    await u.type(qty(1), '7');
    await u.click(saveLine(1));
    await waitFor(() => expect(document.body.textContent).toContain(EDIT_SALES_LINE.saved(1)));
    expect((warehouseSelect() as HTMLSelectElement).value).toBe(NORTH_ID);
    await u.clear(price(2));
    await u.type(price(2), '33');
    await u.click(headerSave());
    await waitFor(() => expect(document.body.textContent).toContain(SALES_ORDER_PAGE.saved('SO-000123')));
    expect((price(2) as HTMLInputElement).value).toBe('33');
  });
});

describe('S-4b1 — R10-6 rows (T-20)', () => {
  it('T-20 — the Add row and each Edit row is a form-attribute form (fields join the form in the last cell, no form ancestor); Enter in row 2 sends row 2 only (mut: a nested <form> → red)', async () => {
    const calls = stubFetch([json(200, line(2, { unit_price: '4.0000' })), json(200, draft())]);
    show();
    const rowOf = (el: HTMLElement) => el.closest('tr')!;
    const forms = [saveLine(1), saveLine(2), addButton()].map((b) => b.closest('form')!);
    expect(new Set(forms).size).toBe(3);
    const boxes: [HTMLElement, HTMLElement][] = [
      [qty(1), price(1)],
      [qty(2), price(2)],
      [addQty(), addPrice()],
    ];
    for (const [i, f] of forms.entries()) {
      // 1: the form posts; 2: it has no form ancestor and sits in its row's last cell; 3: the row's boxes join it.
      expect(f.getAttribute('method')).toBe('post');
      expect(f.parentElement!.closest('form')).toBeNull();
      expect(f.closest('td')).toBe(rowOf(f).lastElementChild);
      for (const box of boxes[i]!) expect((box as HTMLInputElement).form).toBe(f);
    }
    const u = userEvent.setup();
    await u.clear(price(2));
    await u.type(price(2), '4{Enter}');
    await waitFor(() => expect(patches(calls)).toHaveLength(1));
    expect(pathOf(patches(calls)[0]!)).toBe(`/bff/api/sales-orders/${ORDER}/lines/${L2}`);
    expect(posts(calls)).toHaveLength(0);
  });

  it('T-34b — itemNote renders only while Add, Edit and Delete are all shown (mut: render it on Edit alone → red)', () => {
    const note = () => screen.queryByText(EDIT_SALES_LINE.itemNote);
    const a = show({ canDeleteLine: false });
    expect(note()).toBeNull();
    a.unmount();
    const b = show({ canAddLine: false, canDeleteLine: true });
    expect(note()).toBeNull();
    b.unmount();
    show({ canDeleteLine: true });
    expect(note()).not.toBeNull();
  });
});

describe('S-4b1 — the held key outlives the Add row (T-4b)', () => {
  it('T-4b — after a lost answer, a header Save whose lines read fails, then the lines Retry: the same entries typed again send the SAME key (mut: hold the key in the Add row → red)', async () => {
    const north = draft({ warehouse: { id: NORTH_ID, name: 'North' } });
    const calls = stubFetch([ITEMS(), lost, json(200, north), json(200, north), json(500, {}), linesReply(), getItem(ITEM_A, 'EA'), getItem(ITEM_B, 'KG'), ITEMS(), lost]);
    showEditor();
    const u = userEvent.setup();
    await fillNewLine(u);
    await u.click(addButton());
    await screen.findByText(ADD_SALES_LINE.interrupted('SKU-C'));
    await u.selectOptions(warehouseSelect(), NORTH_ID);
    await u.click(headerSave());
    await waitFor(() => expect(newRow()).toBeNull());
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(newRow()).not.toBeNull());
    await fillNewLine(u);
    await u.click(addButton());
    await waitFor(() => expect(posts(calls)).toHaveLength(2));
    expect(keys(calls)[1]).toBe(keys(calls)[0]);
  });
});

// ---- Sales S-4b2: Delete line, Deleted lines, Restore line (s4b-fe-lead-confirms.md FINAL F-3; s4b-ux-copy.md F-4) ----
// A routing stub (by method and path, query included): each re-read here reads the order, the live lines, the deleted lines
// and only the units it lacks, so a queue would encode the read order rather than the behaviour.
type Routes = Record<string, Reply[] | Reply>;
function route(routes: Routes): Recorded[] {
  const calls: Recorded[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const req: Recorded = { url: String(input), method: init.method ?? 'GET', headers: new Headers(init.headers), body: typeof init.body === 'string' ? init.body : null };
      calls.push(req);
      const u = new URL(req.url, 'http://localhost');
      const key = `${req.method} ${u.pathname}${u.search}`;
      const entry = routes[key];
      const next = Array.isArray(entry) ? (entry.length > 1 ? entry.shift()! : entry[0]!) : entry;
      if (next === undefined) return json(500, { unrouted: key });
      const r = typeof next === 'function' ? await next(req) : next;
      if (r === 'hang') return new Promise<Response>(() => undefined);
      return r.clone();
    }),
  );
  return calls;
}
const O = `/bff/api/sales-orders/${ORDER}`;
const DELETED_1 = line(1, { archived_at: '2026-03-05T09:00:00Z' });
const DELETED_C = line(3, { archived_at: '2026-03-05T09:00:00Z', quantity: '2.000000' });
const deletedReply = (ls: SalesOrderLine[]) => json(200, { items: ls, next_cursor: null, previous_cursor: null });
const showAll = (over: Partial<SalesOrderPageProps> = {}) => show({ canDeleteLine: true, canRestoreLine: true, deletedLines: { kind: 'ok', lines: [DELETED_C], units: { [ITEM_C]: 'BOX' } }, ...over });
const deleteButton = (n: number) => screen.getByRole('button', { name: DELETE_SALES_LINE.deleteName(n) });
const restoreButton = (n: number, sku: string) => screen.getByRole('button', { name: RESTORE_SALES_LINE.name(n, sku) });
const deletedSection = () => screen.queryByRole('region', { name: SALES_ORDER_LINES.deletedLines });

describe('S-4b2 — who sees Delete and Deleted lines (T-2′, T-25b)', () => {
  it('T-2′ — no Delete and no Deleted lines without the flags; both with them (mut: decide Delete from ORDER_GATES → red, server half)', () => {
    const a = show({ deletedLines: { kind: 'ok', lines: [DELETED_C], units: { [ITEM_C]: 'BOX' } } });
    expect(screen.queryByRole('button', { name: DELETE_SALES_LINE.deleteName(1) })).toBeNull();
    expect(deletedSection()).toBeNull();
    a.unmount();
    showAll();
    expect(deleteButton(1)).toBeInTheDocument();
    expect(within(deletedSection()!).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Line', 'Item', 'Quantity', 'Unit price (GBP)', 'Restore']);
    expect(restoreButton(3, 'SKU-C')).toBeInTheDocument();
    expect(within(deletedSection()!).getByText(SALES_ORDER_LINES.deletedLinesNote)).toBeInTheDocument();
  });

  it('T-23 — key 45’s Retry also reads the deleted lines (R3-L-1): a Delete whose re-read fails, then Retry, shows the line in Deleted lines (mut: drop the deleted read from key 45’s Retry → red)', async () => {
    route({
      [`DELETE ${O}/lines/${L1}`]: empty(204),
      [`GET ${O}`]: [json(500, {}), json(200, draft())],
      [`GET ${O}/lines`]: linesReply([line(2)]),
      [`GET ${O}/lines?archived=true`]: deletedReply([DELETED_C, DELETED_1]),
      [`GET /bff/api/items/${ITEM_A}`]: getItem(ITEM_A, 'EA'),
      [`GET /bff/api/items/${ITEM_B}`]: getItem(ITEM_B, 'KG'),
      [`GET /bff/api/items/${ITEM_C}`]: getItem(ITEM_C, 'BOX'),
    });
    showAll();
    const u = userEvent.setup();
    await u.click(deleteButton(1));
    await waitFor(() => expect(document.body.textContent).toContain(SALES_ORDER_PAGE.rereadFailed));
    expect(screen.queryByRole('button', { name: RESTORE_SALES_LINE.name(1, 'SKU-A') })).toBeNull();
    const retryButtons = screen.getAllByRole('button', { name: 'Retry' });
    await u.click(retryButtons[0]!);
    await waitFor(() => expect(restoreButton(1, 'SKU-A')).toBeInTheDocument());
  });

  it('T-25 — no deleted-lines read for a viewer without RestoreSalesOrderLine, even on a line write (mut: read on canReadLines alone → red)', async () => {
    const calls = route({
      [`DELETE ${O}/lines/${L1}`]: empty(204),
      [`GET ${O}`]: json(200, draft()),
      [`GET ${O}/lines`]: linesReply([line(2)]),
      [`GET ${O}/lines?archived=true`]: deletedReply([DELETED_1]),
      [`GET /bff/api/items/${ITEM_A}`]: getItem(ITEM_A, 'EA'),
    });
    show({ canDeleteLine: true, canRestoreLine: false });
    expect(deletedSection()).toBeNull();
    const u = userEvent.setup();
    await u.click(deleteButton(1));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain(DELETE_SALES_LINE.after(1, 'SKU-A', false)));
    expect(screen.getByRole('status').textContent).not.toContain('Deleted lines');
    expect(calls.some((c) => c.url.includes('archived=true'))).toBe(false);
    expect(deletedSection()).toBeNull();
  });

  it('T-25b — the deleted lines’ units failing on a re-read → deletedLinesLoadFailed in that section; the live lines show (mut: throw on it → red)', async () => {
    route({
      [`DELETE ${O}/lines/${L1}`]: empty(204),
      [`GET ${O}`]: json(200, draft()),
      [`GET ${O}/lines`]: linesReply([line(2)]),
      [`GET ${O}/lines?archived=true`]: deletedReply([DELETED_C, DELETED_1]),
      [`GET /bff/api/items/${ITEM_A}`]: json(500, {}),
      [`GET /bff/api/items/${ITEM_C}`]: getItem(ITEM_C, 'BOX'),
    });
    showAll();
    const u = userEvent.setup();
    await u.click(deleteButton(1));
    expect(await within(deletedSection()!).findByText(SALES_ORDER_LINES.deletedLinesLoadFailed)).toBeInTheDocument();
    expect(qty(2)).toBeInTheDocument();
  });

  it('T-25b — a failed deleted-lines reading is that section’s own state (deletedLinesLoadFailed, Retry); the live lines show; its Retry answering ok shows the rows', async () => {
    route({ [`GET ${O}/lines?archived=true`]: deletedReply([DELETED_C]), [`GET /bff/api/items/${ITEM_C}`]: getItem(ITEM_C, 'BOX') });
    showAll({ deletedLines: { kind: 'server-error' } });
    expect(qty(1)).toBeInTheDocument();
    expect(within(deletedSection()!).getByText(SALES_ORDER_LINES.deletedLinesLoadFailed)).toBeInTheDocument();
    const u = userEvent.setup();
    await u.click(within(deletedSection()!).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(restoreButton(3, 'SKU-C')).toBeInTheDocument());
  });
});

describe('S-4b2 — Delete line (T-22…T-22e, T-23)', () => {
  it('T-22 — 204: re-reads order, lines and deleted lines; the line moves to Deleted lines; `after(…, true)`; Lines heading focused (mut: commit the deleted reading without the new row → red)', async () => {
    const calls = route({
      [`DELETE ${O}/lines/${L1}`]: empty(204),
      [`GET ${O}`]: json(200, draft({ total_amount: '100.0000' })),
      [`GET ${O}/lines`]: linesReply([line(2)]),
      [`GET ${O}/lines?archived=true`]: deletedReply([DELETED_C, DELETED_1]),
      [`GET /bff/api/items/${ITEM_A}`]: getItem(ITEM_A, 'EA'),
      [`GET /bff/api/items/${ITEM_C}`]: getItem(ITEM_C, 'BOX'),
    });
    showAll();
    const u = userEvent.setup();
    await u.click(deleteButton(1));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain(DELETE_SALES_LINE.after(1, 'SKU-A', true)));
    expect(screen.queryByRole('textbox', { name: EDIT_SALES_LINE.quantityName(1) })).toBeNull();
    expect(restoreButton(1, 'SKU-A')).toBeInTheDocument();
    await waitFor(() => expect(heading()).toHaveFocus());
    expect(calls.filter((c) => c.method === 'GET').map((c) => new URL(c.url, 'http://localhost').pathname + new URL(c.url, 'http://localhost').search)).toContain(`${O}/lines?archived=true`);
  });

  it('T-22 — 204 with the deleted reading failing → `after(…, false)`, no restore clause (mut: restorable hard-coded true → red)', async () => {
    route({
      [`DELETE ${O}/lines/${L1}`]: empty(204),
      [`GET ${O}`]: json(200, draft({ total_amount: '100.0000' })),
      [`GET ${O}/lines`]: linesReply([line(2)]),
      [`GET ${O}/lines?archived=true`]: json(500, {}),
    });
    showAll();
    const u = userEvent.setup();
    await u.click(deleteButton(1));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain(DELETE_SALES_LINE.after(1, 'SKU-A', false)));
    expect(screen.getByRole('status').textContent).not.toContain('Deleted lines');
  });

  it('T-22b — 409 is_archived, the line not live in the re-read → `alreadyDeleted(…, true)`; a failed re-read → `alreadyDeletedListStale` (mut: treat it as generic → red)', async () => {
    route({
      [`DELETE ${O}/lines/${L1}`]: refused('sales_order_line.is_archived', 'This line is already archived.'),
      [`GET ${O}`]: [json(200, draft()), json(500, {})],
      [`GET ${O}/lines`]: linesReply([line(2)]),
      [`GET ${O}/lines?archived=true`]: deletedReply([DELETED_C, DELETED_1]),
      [`GET /bff/api/items/${ITEM_A}`]: getItem(ITEM_A, 'EA'),
      [`GET /bff/api/items/${ITEM_C}`]: getItem(ITEM_C, 'BOX'),
    });
    const first = showAll();
    const u = userEvent.setup();
    await u.click(deleteButton(1));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain(DELETE_SALES_LINE.alreadyDeleted(1, 'SKU-A', true)));
    expect(document.body.textContent).not.toContain('This line is already archived.');
    first.unmount();
    showAll();
    await u.click(deleteButton(1));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain(DELETE_SALES_LINE.alreadyDeletedListStale(1, 'SKU-A')));
  });

  it('T-22c — 409 is_archived with the line live in the re-read → `lineChanged` above the table under Not deleted; the row and Delete stay (mut: alreadyDeleted regardless → red)', async () => {
    route({
      [`DELETE ${O}/lines/${L1}`]: refused('sales_order_line.is_archived', 'This line is already archived.'),
      [`GET ${O}`]: json(200, draft()),
      [`GET ${O}/lines`]: linesReply(),
      [`GET ${O}/lines?archived=true`]: deletedReply([DELETED_C]),
    });
    showAll();
    const u = userEvent.setup();
    await u.click(deleteButton(1));
    expect(await screen.findByText(DELETE_SALES_LINE.lineChanged(1, 'SKU-A'))).toBeInTheDocument();
    expect(screen.getByText(NOT_DELETED)).toBeInTheDocument();
    expect(deleteButton(1)).toBeInTheDocument();
  });

  it('T-22d — 204 with a failed re-read → `afterListStale` (mut: drop the re-read result, the purchasing shape → red)', async () => {
    route({ [`DELETE ${O}/lines/${L1}`]: empty(204), [`GET ${O}`]: json(500, {}) });
    showAll();
    const u = userEvent.setup();
    await u.click(deleteButton(1));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain(DELETE_SALES_LINE.afterListStale(1, 'SKU-A')));
  });

  it('T-22e — a lost answer: `interrupted(n)` under Could not reach; the row and Delete stay; no re-read (mut: re-read on a lost answer → red)', async () => {
    const calls = route({ [`DELETE ${O}/lines/${L1}`]: lost });
    showAll();
    const u = userEvent.setup();
    await u.click(deleteButton(1));
    expect(await screen.findByText(DELETE_SALES_LINE.interrupted(1))).toBeInTheDocument();
    expect(screen.getByText(COULD_NOT_REACH)).toBeInTheDocument();
    expect(deleteButton(1)).toBeInTheDocument();
    expect(calls.filter((c) => c.method === 'GET')).toHaveLength(0);
  });

  it('T-23 — a header Save’s re-read also reads the deleted lines while they are shown (mut: skip the deleted read on a header Save → red)', async () => {
    const north = draft({ warehouse: { id: NORTH_ID, name: 'North' } });
    const calls = route({
      [`PATCH ${O}`]: json(200, north),
      [`GET ${O}`]: json(200, north),
      [`GET ${O}/lines`]: linesReply(),
      [`GET ${O}/lines?archived=true`]: deletedReply([DELETED_C]),
      [`GET /bff/api/items/${ITEM_A}`]: getItem(ITEM_A, 'EA'),
      [`GET /bff/api/items/${ITEM_B}`]: getItem(ITEM_B, 'KG'),
      [`GET /bff/api/items/${ITEM_C}`]: getItem(ITEM_C, 'BOX'),
    });
    showAll({ canEdit: true, edit: EDIT });
    const u = userEvent.setup();
    await u.selectOptions(warehouseSelect(), NORTH_ID);
    await u.click(headerSave());
    await waitFor(() => expect(document.body.textContent).toContain(SALES_ORDER_PAGE.saved('SO-000123')));
    expect(calls.some((c) => c.method === 'GET' && c.url.includes('archived=true'))).toBe(true);
  });
});

describe('S-4b2 — Restore line (T-24…T-24c) and Save line’s restorable gone (T-37)', () => {
  it('T-24 — 409 numberTaken / keyTaken / restore total → their sentences under Not restored; the served text never renders (mut: render problem.detail → red)', async () => {
    route({
      [`POST ${O}/lines/${L3}/restoration`]: [
        refused('sales_order_line.line_number_is_taken_by_a_live_line', 'SERVED R9a'),
        refused('sales_order_line.retry_key_is_held_by_a_live_line', 'SERVED R9b'),
        refused('sales_order.total_would_exceed_the_limit_on_restore', 'SERVED TOTAL'),
      ],
    });
    showAll();
    const u = userEvent.setup();
    await u.click(restoreButton(3, 'SKU-C'));
    expect(await screen.findByText(RESTORE_SALES_LINE.numberTaken(3, 'SKU-C'))).toBeInTheDocument();
    expect(screen.getByText(NOT_RESTORED)).toBeInTheDocument();
    await u.click(restoreButton(3, 'SKU-C'));
    expect(await screen.findByText(RESTORE_SALES_LINE.keyTaken(3, 'SKU-C'))).toBeInTheDocument();
    await u.click(restoreButton(3, 'SKU-C'));
    expect(await screen.findByText(RESTORE_SALES_LINE.totalTooLarge(3, 'SKU-C'))).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/SERVED/);
  });

  it('T-24 / UX F-5 — numberTaken by the reverse order: two deleted "Line 2" rows; restore A (200), then B → numberTaken(2, …) saying "another line"', async () => {
    const A = { ...line(2), id: L3, archived_at: '2026-03-05T09:00:00Z' };
    const B = { ...line(3, { line_number: 2 }), archived_at: '2026-03-05T10:00:00Z' };
    const L4 = '8c1d2e3f-0000-4000-8000-0000000000e4';
    const Bb = { ...B, id: L4 };
    route({
      [`POST ${O}/lines/${L3}/restoration`]: json(200, A),
      [`POST ${O}/lines/${L4}/restoration`]: refused('sales_order_line.line_number_is_taken_by_a_live_line', 'SERVED'),
      [`GET ${O}`]: json(200, draft()),
      [`GET ${O}/lines`]: linesReply([line(1), { ...A, archived_at: null }]),
      [`GET ${O}/lines?archived=true`]: deletedReply([Bb]),
      [`GET /bff/api/items/${ITEM_C}`]: getItem(ITEM_C, 'BOX'),
    });
    showAll({ lines: { kind: 'ok', lines: [line(1)], units: UNITS }, deletedLines: { kind: 'ok', lines: [A, Bb], units: UNITS } });
    const u = userEvent.setup();
    expect(screen.getAllByRole('button', { name: /^Restore line 2 / })).toHaveLength(2);
    await u.click(restoreButton(2, 'SKU-B'));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain(RESTORE_SALES_LINE.after(2, 'SKU-B')));
    await u.click(restoreButton(2, 'SKU-C'));
    const sentence = await screen.findByText(RESTORE_SALES_LINE.numberTaken(2, 'SKU-C'));
    expect(sentence.textContent).toContain('another line');
  });

  it('T-25r — Restore 200: re-reads; the line is back in the live rows and gone from Deleted lines; `after(n, sku)` spoken, Lines heading focused (mut: drop the re-read → red)', async () => {
    const back = { ...DELETED_C, archived_at: null };
    route({
      [`POST ${O}/lines/${L3}/restoration`]: json(200, back),
      [`GET ${O}`]: json(200, draft({ total_amount: '260.0000' })),
      [`GET ${O}/lines`]: linesReply([line(1), line(2), back]),
      [`GET ${O}/lines?archived=true`]: deletedReply([]),
      [`GET /bff/api/items/${ITEM_C}`]: getItem(ITEM_C, 'BOX'),
    });
    showAll();
    const u = userEvent.setup();
    await u.click(restoreButton(3, 'SKU-C'));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain(RESTORE_SALES_LINE.after(3, 'SKU-C')));
    expect(qty(3)).toBeInTheDocument();
    expect(within(deletedSection()!).getByText(SALES_ORDER_LINES.deletedLinesEmpty)).toBeInTheDocument();
    await waitFor(() => expect(heading()).toHaveFocus());
  });

  it('T-25r — contention on Restore shows the served sentence under Not restored (mut: drop the served contention message → red)', async () => {
    route({ [`POST ${O}/lines/${L3}/restoration`]: refused('transaction.contention', 'Someone else is changing this order. Try again.') });
    showAll();
    const u = userEvent.setup();
    await u.click(restoreButton(3, 'SKU-C'));
    expect(await screen.findByText('Someone else is changing this order. Try again.')).toBeInTheDocument();
    expect(screen.getByText(NOT_RESTORED)).toBeInTheDocument();
  });

  it('M-1 — Delete 204, then the re-read shows a confirmed order: `after(…, false)` is announced, no Not deleted (mut: return the order kind after a successful write → red)', async () => {
    const confirmed = draft({ status: 'confirmed', ordered_at: '2026-03-06T09:00:00Z' });
    route({
      [`DELETE ${O}/lines/${L1}`]: empty(204),
      [`GET ${O}`]: json(200, confirmed),
      [`GET ${O}/lines`]: linesReply([line(2)]),
    });
    showAll();
    const u = userEvent.setup();
    await u.click(deleteButton(1));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain(DELETE_SALES_LINE.after(1, 'SKU-A', false)));
    expect(screen.queryByText(NOT_DELETED)).toBeNull();
  });

  it('M-1 — Restore 200, then the re-read shows a confirmed order: `after(n, sku)` is announced, no Not restored (mut: return the order kind after a successful write → red)', async () => {
    const confirmed = draft({ status: 'confirmed', ordered_at: '2026-03-06T09:00:00Z' });
    route({
      [`POST ${O}/lines/${L1}/restoration`]: json(200, line(1)),
      [`GET ${O}`]: json(200, confirmed),
      [`GET ${O}/lines`]: linesReply(),
    });
    showAll({ lines: { kind: 'ok', lines: [line(2)], units: UNITS }, deletedLines: { kind: 'ok', lines: [DELETED_1], units: UNITS } });
    const u = userEvent.setup();
    await u.click(restoreButton(1, 'SKU-A'));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain(RESTORE_SALES_LINE.after(1, 'SKU-A')));
    expect(screen.queryByText(NOT_RESTORED)).toBeNull();
  });

  it('T-24b — 409 is_not_archived → `alreadyRestored`; a failed re-read → `alreadyRestoredListStale` (mut: map it to generic → red)', async () => {
    route({
      [`POST ${O}/lines/${L3}/restoration`]: refused('sales_order_line.is_not_archived', 'This line is not archived, so there is nothing to restore.'),
      [`GET ${O}`]: [json(200, draft()), json(500, {})],
      [`GET ${O}/lines`]: linesReply(),
      [`GET ${O}/lines?archived=true`]: deletedReply([DELETED_C]),
    });
    const first = showAll();
    const u = userEvent.setup();
    await u.click(restoreButton(3, 'SKU-C'));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain(RESTORE_SALES_LINE.alreadyRestored(3, 'SKU-C')));
    first.unmount();
    showAll();
    await u.click(restoreButton(3, 'SKU-C'));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain(RESTORE_SALES_LINE.alreadyRestoredListStale(3, 'SKU-C')));
    expect(document.body.textContent).not.toContain('nothing to restore');
  });

  it('T-24c — a lost answer: `interrupted(n, sku)`; the Deleted lines row and Restore stay; no re-read (mut: re-read on a lost answer → red)', async () => {
    const calls = route({ [`POST ${O}/lines/${L3}/restoration`]: lost });
    showAll();
    const u = userEvent.setup();
    await u.click(restoreButton(3, 'SKU-C'));
    expect(await screen.findByText(RESTORE_SALES_LINE.interrupted(3, 'SKU-C'))).toBeInTheDocument();
    expect(restoreButton(3, 'SKU-C')).toBeInTheDocument();
    expect(calls.filter((c) => c.method === 'GET')).toHaveLength(0);
  });

  it('T-37 — Save line 409 is_archived: an ok re-read whose Deleted lines hold the line → `lineGone(n, true)` (mut: always pass false → red)', async () => {
    route({
      [`PATCH ${O}/lines/${L1}`]: refused('sales_order_line.is_archived', 'x'),
      [`GET ${O}`]: json(200, draft()),
      [`GET ${O}/lines`]: linesReply([line(2)]),
      [`GET ${O}/lines?archived=true`]: deletedReply([DELETED_C, DELETED_1]),
      [`GET /bff/api/items/${ITEM_A}`]: getItem(ITEM_A, 'EA'),
      [`GET /bff/api/items/${ITEM_C}`]: getItem(ITEM_C, 'BOX'),
    });
    showAll();
    const u = userEvent.setup();
    await u.clear(qty(1));
    await u.type(qty(1), '9');
    await u.click(saveLine(1));
    expect(await screen.findByText(EDIT_SALES_LINE.lineGone(1, true))).toBeInTheDocument();
  });

  it('T-37 — a failed re-read → `lineGone(n, false)`, typed values kept; order ok but live lines failed → `lineGone(n, false)` (S-4b1 commit RED L-3) (mut: pass true on a failed re-read → red)', async () => {
    route({ [`PATCH ${O}/lines/${L1}`]: refused('sales_order_line.is_archived', 'x'), [`GET ${O}`]: json(500, {}) });
    const first = showAll({ deletedLines: { kind: 'ok', lines: [DELETED_C, DELETED_1], units: { [ITEM_C]: 'BOX', [ITEM_A]: 'EA' } } });
    const u = userEvent.setup();
    await u.clear(qty(1));
    await u.type(qty(1), '9');
    await u.click(saveLine(1));
    expect(await screen.findByText(EDIT_SALES_LINE.lineGone(1, false))).toBeInTheDocument();
    expect((qty(1) as HTMLInputElement).value).toBe('9');
    first.unmount();
    vi.unstubAllGlobals();
    route({ [`PATCH ${O}/lines/${L1}`]: refused('sales_order_line.is_archived', 'x'), [`GET ${O}`]: json(200, draft()), [`GET ${O}/lines`]: json(500, {}) });
    showAll({ deletedLines: { kind: 'ok', lines: [DELETED_C, DELETED_1], units: { [ITEM_C]: 'BOX', [ITEM_A]: 'EA' } } });
    await u.clear(qty(1));
    await u.type(qty(1), '9');
    await u.click(saveLine(1));
    expect(await screen.findByText(EDIT_SALES_LINE.lineGone(1, false))).toBeInTheDocument();
  });
});
