import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: nav.replace, refresh: nav.refresh }), usePathname: () => '/purchase-orders/x' }));
import { BffProvider } from '@/app/(app)/BffProvider';
import { PurchaseOrderPage, type PurchaseOrderPageProps } from '@/app/(app)/purchase-orders/[id]/PurchaseOrderPage';
import { TooltipProvider } from '@/components/ui/Tooltip';
import type { PurchaseOrder, PurchaseOrderLine } from '@/lib/api/purchasing';
import type { CatalogueChoice, CatalogueChoicesLoad, DeletedLinesLoad, LinesLoad, WarehouseChoice } from '@/lib/purchasing/load';
import { empty, held, json, page, problem, refused, renderWired, SID, stubFetch, textsOf, TZ, VIEWER_ID } from './harness';

// Purchase orders PO-5 — Add line (from the supplier's catalogue) and Delete line (a direct row action, no dialog)
// (purchase-orders-final-red.md apply list PO-5: H-2's client sentence, L-5, L-10; plan Revision 1a X-4 / X-17 / per-row
// names over Revision 1 R1-5 PO-5 over Revision 0 §2.3 / §4 PO-5; UX R1a-1 row 5 over R1-B `ADD_LINE` / `DELETE_LINE` /
// `ORDER_LINES`; PO D-7). The page is the real `PurchaseOrderPage`, `LinesSection` and `AddLineRow`; every write goes
// through the REAL `lib/purchasing/wired.ts`, `load.ts` and the browser transport.

afterEach(() => vi.unstubAllGlobals());

const OID = 'd1b2c3d4-0000-4000-8000-000000000001';
const SUPPLIER = 'c1b2c3d4-0000-4000-8000-0000000000a1';
const DRAFT: PurchaseOrder = {
  id: OID,
  order_number: 'PO-000001',
  status: 'draft',
  supplier: { id: SUPPLIER, name: 'Acme Supplies' },
  warehouse: { id: 'c1b2c3d4-0000-4000-8000-0000000000b1', name: 'Main warehouse' },
  currency_code: 'GBP',
  total_amount: '50.0000',
  ordered_at: null,
  expected_at: null,
  created_by: { id: 'e1b2c3d4-0000-4000-8000-000000000001', display_name: 'Bea Buyer' },
  archived_at: null, version: 1,
};
const line = (n: number, over: Partial<PurchaseOrderLine> = {}): PurchaseOrderLine => ({
  id: `f1b2c3d4-0000-4000-8000-${String(n).padStart(12, '0')}`,
  line_number: n,
  inventory_item: { id: `a1b2c3d4-0000-4000-8000-${String(n).padStart(12, '0')}`, sku: `SKU-${n}`, name: `Item ${n}` },
  quantity: '2.000000',
  quantity_received: '0.000000',
  quantity_outstanding: '2.000000',
  unit_cost: '12.5000',
  archived_at: null,
  unit_of_measure_code: 'EA',
  ...over,
});
const entry = (n: number, over: Partial<CatalogueChoice> = {}): CatalogueChoice => ({
  id: `b1b2c3d4-0000-4000-8000-${String(n).padStart(12, '0')}`,
  inventory_item: { id: `a1b2c3d4-0000-4000-8000-${String(n).padStart(12, '0')}`, sku: `SKU-${n}`, name: `Item ${n}` },
  unit_cost: '12.5000',
  currency_code: 'GBP',
  unit_of_measure_code: 'EA',
  ...over,
});
/** The served catalogue (supplier SKU order): an EA entry, a KG entry, and one in another currency than the order's. */
const E7 = entry(7, { inventory_item: { id: 'a1b2c3d4-0000-4000-8000-000000000007', sku: 'BOLT-7', name: 'Bolt' } });
const E8 = entry(8, { inventory_item: { id: 'a1b2c3d4-0000-4000-8000-000000000008', sku: 'FLOUR-8', name: 'Flour' }, unit_cost: '3.2500', unit_of_measure_code: 'KG' });
const E9 = entry(9, { inventory_item: { id: 'a1b2c3d4-0000-4000-8000-000000000009', sku: 'GADGET-9', name: 'Gadget' }, unit_cost: '9.0000', currency_code: 'USD', unit_of_measure_code: 'BOX' });
const CATALOGUE: CatalogueChoicesLoad = { kind: 'ok', entries: [E7, E8, E9] };
const LINES: LinesLoad = { kind: 'ok', lines: [line(1), line(2)], nextCursor: null, orderVersion: 1 };
/** A Deleted lines reading with one row, so the page draws the subsection (delete-swap). */
const GONE_5: DeletedLinesLoad = { kind: 'ok', lines: [line(5, { archived_at: '2026-01-01T00:00:00Z' })], nextCursor: null };
const NEW_LINE = line(3, { inventory_item: E8.inventory_item, quantity: '2.500000', quantity_outstanding: '2.500000', unit_cost: '3.2500' });

const show = (over: Partial<PurchaseOrderPageProps> = {}) =>
  renderWired(<PurchaseOrderPage order={DRAFT} lines={LINES} viewerId={VIEWER_ID} canRestore canReadLines canOpenSupplier={false} canOpenWarehouse={false} canOpenItem={false} add={{ catalogue: CATALOGUE }} canDeleteLine {...over} />);

const URL = `/bff/api/purchase-orders/${OID}`;
const LINES_URL = `${URL}/lines`;
const PRODUCTS_URL = `/bff/api/suppliers/${SUPPLIER}/products`;
const region = () => document.querySelector<HTMLElement>('section > [role="status"]')!;
const newRow = () => screen.getByRole('row', { name: 'New line' });
const item = () => screen.getByRole('combobox', { name: 'Item, new line' });
const quantity = () => screen.getByRole('textbox', { name: 'Quantity, new line' });
const unitCost = () => screen.getByRole('textbox', { name: 'Unit cost, new line' });
const addLine = () => screen.getByRole('button', { name: 'Add line' });
const linesHeading = () => screen.getByRole('heading', { level: 2, name: 'Lines' });
const bodyRows = () => [...document.querySelectorAll('tbody tr')].filter((r) => r.getAttribute('aria-label') === null);
const lineNumbers = () => bodyRows().map((r) => r.querySelector('td')?.textContent);

/** The served sentences (`PurchaseOrderWriter`): L2 (`ITEM_UNKNOWN`), L1 (`SUPPLIER_DOES_NOT_LIST_THE_ITEM`), P9 (`NOT_A_DRAFT`). */
const L2 = "This item is archived or isn't in this workspace, so it can't go on a purchase order.";
const L1 = "This order's supplier doesn't list that item in its catalogue, so it can't go on this order. It can be added once the item is in the supplier's catalogue.";
const P8 = "This purchase order is archived, so it can't be changed.";
const P9 = "This purchase order has been approved, so only its expected delivery can be changed.";
const W23 = 'This line is already archived.';
const NOT_DRAFT_RULE = 'purchase_order.is_editable_only_while_draft';
const NOT_LISTED_RULE = 'purchase_order_line.supplier_lists_the_item';
const EMPTY_NOTE = "Add what you're ordering, one item per line. Only items in Acme Supplies's catalogue can be added.";

async function chooseAndType(u: ReturnType<typeof userEvent.setup>, e: CatalogueChoice, qty: string) {
  await u.selectOptions(item(), e.inventory_item.id);
  await u.type(quantity(), qty);
}

describe('/purchase-orders/[id] — the new line row (PO-5 Add line)', () => {
  it('one row named "New line": Item (no preselection, the served entries in served order, {sku} — {name}), Quantity, Unit cost (GBP), Add line', () => {
    show();
    expect(newRow()).toBeInTheDocument();
    expect(item()).toHaveValue('');
    expect(within(item()).getAllByRole('option').map((o) => o.textContent)).toEqual(['Choose an item', 'BOLT-7 — Bolt', 'FLOUR-8 — Flour', 'GADGET-9 — Gadget']);
    expect(quantity()).toHaveValue('');
    expect(unitCost()).toHaveValue('');
    expect(within(newRow()).getByText('Unit cost (GBP)')).toBeInTheDocument();
    expect(quantity()).toHaveAccessibleDescription('In the item\'s unit. Use a point for decimals and no commas, for example 2.5.');
    expect(addLine()).toBeInTheDocument();
    // The draft columns gain Actions (UX B-4: only with purchase_order.edit's actions).
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Line', 'Item', 'Quantity', 'Unit', 'Unit cost (GBP)', 'Actions']);
    // PO-4b (po-4b-ux-unit.md §2): the new row's Unit cell is empty until an item is chosen; no cost suffix yet.
    expect(newRow().querySelectorAll('td')[3]!.textContent).toBe('');
    expect(unitCost()).not.toHaveAttribute('aria-describedby', expect.stringContaining('suffix'));
  });

  it('the row is a form-attribute form: its fields belong to the form that holds Add line, and Enter in Quantity sends that row', async () => {
    const calls = stubFetch([json(201, NEW_LINE), json(200, DRAFT), json(200, page([line(1), line(2), NEW_LINE]))]);
    const u = userEvent.setup();
    show();
    const form = addLine().closest('form')!;
    // po-5-arch.md (b): the row's form has no form ancestor (a nested form is invalid HTML and would be dropped by the parser).
    expect(form.parentElement!.closest('form')).toBeNull();
    expect(form.getAttribute('method')).toBe('post');
    for (const f of [item(), quantity(), unitCost()]) expect((f as HTMLInputElement | HTMLSelectElement).form).toBe(form);
    await u.selectOptions(item(), E8.inventory_item.id);
    await u.type(quantity(), '2.5{Enter}');
    await waitFor(() => expect(calls.map((c) => [c.method, c.url])).toEqual([['POST', LINES_URL], ['GET', URL], ['GET', LINES_URL]]));
  });

  it('choosing a KG entry shows KG beside Quantity (spoken "kilograms."); D-7: the same currency prefills the served cost untrimmed, another starts empty', async () => {
    const u = userEvent.setup();
    show();
    await u.selectOptions(item(), E8.inventory_item.id);
    expect(quantity().parentElement!.querySelector('[aria-hidden="true"]')?.textContent).toBe('KG');
    expect(quantity()).toHaveAccessibleDescription(expect.stringMatching(/^kilograms\. In the item's unit\./));
    expect(unitCost()).toHaveValue('3.2500');
    // PO-4b: the Unit cell shows the chosen entry's code, and Unit cost carries `per {code}` (read "per kilogram.").
    expect(newRow().querySelectorAll('td')[3]!.textContent).toBe('KG');
    expect(unitCost().parentElement!.querySelector('[aria-hidden="true"]')?.textContent).toBe('per KG');
    expect(unitCost()).toHaveAccessibleDescription("per kilogram. What one of the item's units costs on this order. It starts at the supplier's catalogue cost; changing it here changes only this order.");
    await u.selectOptions(item(), E9.inventory_item.id);
    expect(quantity().parentElement!.querySelector('[aria-hidden="true"]')?.textContent).toBe('BOX');
    expect(unitCost()).toHaveValue('');
    expect(unitCost()).toHaveAccessibleDescription("per box. What one of the item's units costs on this order.");
  });

  it('nothing is sent without an item (only the item’s sentence, focused), nor with an empty quantity or cost', async () => {
    const calls = stubFetch([]);
    const u = userEvent.setup();
    show();
    await u.type(quantity(), '2');
    await u.click(addLine());
    expect(item()).toHaveAccessibleDescription('Choose an item for this line.');
    expect(item()).toHaveFocus();
    expect(within(newRow()).queryByText('Enter the unit cost, or 0.')).toBeNull();
    await u.clear(quantity());
    await u.selectOptions(item(), E9.inventory_item.id);
    await u.click(addLine());
    expect(quantity()).toHaveAccessibleDescription(expect.stringContaining('Enter a quantity greater than 0.'));
    expect(unitCost()).toHaveAccessibleDescription(expect.stringContaining('Enter the unit cost, or 0.'));
    expect(quantity()).toHaveFocus();
    expect(calls).toEqual([]);
  });

  it('added: POST …/lines with the three members as typed and a retry key; re-reads the order and lines; the new row in served order; the row empties, its Item focused; "Line 3 added: FLOUR-8."', async () => {
    const calls = stubFetch([json(201, NEW_LINE), json(200, { ...DRAFT, total_amount: '58.1300' }), json(200, page([line(1), line(2), NEW_LINE]))]);
    const u = userEvent.setup();
    show();
    const texts = textsOf(region());
    await chooseAndType(u, E8, '2.5');
    await u.click(addLine());
    await waitFor(() => expect(region()).toHaveTextContent('Line 3 added: FLOUR-8.'));
    expect(calls.map((c) => [c.method, c.url])).toEqual([['POST', LINES_URL], ['GET', URL], ['GET', LINES_URL]]);
    expect(JSON.parse(calls[0]!.body!)).toEqual({ inventory_item_id: E8.inventory_item.id, quantity: '2.5', unit_cost: '3.2500' });
    expect(calls[0]!.headers.get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/);
    expect(lineNumbers()).toEqual(['1', '2', '3']);
    expect(screen.getByText('58.13 GBP')).toBeInTheDocument();
    expect(item()).toHaveValue('');
    expect(quantity()).toHaveValue('');
    expect(unitCost()).toHaveValue('');
    expect(item()).toHaveFocus();
    // The first '' is the region's initial text (the press-time clear is pinned by the M-2 tests); the one sentence followed the re-read.
    expect(texts.texts).toEqual(['', 'Line 3 added: FLOUR-8.']);
    texts.stop();
  });

  it('a fresh retry key for every press', async () => {
    const calls = stubFetch([json(201, NEW_LINE), json(200, DRAFT), json(200, page([line(1), line(2), NEW_LINE])), json(201, line(4, { inventory_item: E7.inventory_item })), json(200, DRAFT), json(200, page([line(1), line(2), NEW_LINE, line(4)]))]);
    const u = userEvent.setup();
    show();
    await chooseAndType(u, E8, '2.5');
    await u.click(addLine());
    await waitFor(() => expect(region()).toHaveTextContent('Line 3 added: FLOUR-8.'));
    await chooseAndType(u, E7, '1');
    await u.click(addLine());
    await waitFor(() => expect(region()).toHaveTextContent('Line 4 added: BOLT-7.'));
    const keys = calls.filter((c) => c.method === 'POST').map((c) => c.headers.get('Idempotency-Key'));
    expect(keys).toHaveLength(2);
    expect(keys[0]).not.toBe(keys[1]);
  });

  it('added, but the lines re-read fails: the region says so ONCE ("…may be out of date"), never "added" first and corrected after', async () => {
    stubFetch([json(201, NEW_LINE), json(200, DRAFT), json(500, {})]);
    const u = userEvent.setup();
    show();
    const texts = textsOf(region());
    await chooseAndType(u, E8, '2.5');
    await u.click(addLine());
    await waitFor(() => expect(region()).toHaveTextContent("Line 3 added: FLOUR-8. We couldn't load the lines again, so they may be out of date."));
    expect(texts.texts).toEqual(['', "Line 3 added: FLOUR-8. We couldn't load the lines again, so they may be out of date."]);
    texts.stop();
    // The section shows its own load failure with Retry; focus is never left on <body>.
    expect(screen.getByText("This order's lines couldn't be loaded.")).toBeInTheDocument();
    expect(document.activeElement).not.toBe(document.body);
  });

  it('added, but the order re-read fails: the page’s region error, and the "may be out of date" sentence', async () => {
    stubFetch([json(201, NEW_LINE), json(500, {})]);
    const u = userEvent.setup();
    show();
    await chooseAndType(u, E8, '2.5');
    await u.click(addLine());
    await waitFor(() => expect(region()).toHaveTextContent("Line 3 added: FLOUR-8. We couldn't load the lines again, so they may be out of date."));
    await waitFor(() => expect(screen.getByText("We couldn't load this purchase order again, so what's shown may be out of date.")).toBeInTheDocument());
  });

  it('H-2: a 422 "unknown_reference" on /inventory_item_id shows the server’s sentence beside Item, focused, keeps the row, and re-reads the catalogue', async () => {
    const calls = stubFetch([problem(422, 'validation-failed', { errors: [{ pointer: '/inventory_item_id', code: 'unknown_reference', message: L2 }] }), json(200, { items: [E7, E8, E9], next_cursor: null })]);
    const u = userEvent.setup();
    show();
    await chooseAndType(u, E7, '1');
    await u.click(addLine());
    await waitFor(() => expect(item()).toHaveAccessibleDescription(L2));
    expect(item()).toHaveFocus();
    expect(item()).toHaveValue(E7.inventory_item.id);
    expect(quantity()).toHaveValue('1');
    await waitFor(() => expect(calls.map((c) => [c.method, c.url])).toEqual([['POST', LINES_URL], ['GET', PRODUCTS_URL]]));
  });

  it('another 422 field sentence (the quantity) is the server’s, beside its field, focused; nothing is re-read', async () => {
    const SHAPE = 'Enter a number greater than 0, for example 10 or 2.5. Use only digits and at most one decimal point, with 1 to 13 digits before the point and 1 to 6 after it.';
    const calls = stubFetch([problem(422, 'validation-failed', { errors: [{ pointer: '/quantity', code: 'not_a_positive_decimal', message: SHAPE }] })]);
    const u = userEvent.setup();
    show();
    await chooseAndType(u, E7, '2,5');
    await u.click(addLine());
    await waitFor(() => expect(quantity()).toHaveAccessibleDescription(expect.stringContaining(SHAPE)));
    expect(quantity()).toHaveFocus();
    expect(calls).toHaveLength(1);
  });

  it('L1 (no catalogue entry any more): the server’s sentence under "Not added", focused; the catalogue is read again and a choice it no longer lists is cleared, the quantity kept', async () => {
    const calls = stubFetch([refused(NOT_LISTED_RULE, L1), json(200, { items: [E8, E9], next_cursor: null })]);
    const u = userEvent.setup();
    show();
    await chooseAndType(u, E7, '1');
    await u.click(addLine());
    await waitFor(() => expect(screen.getByText('Not added')).toHaveFocus());
    expect(screen.getByText(L1)).toBeInTheDocument();
    await waitFor(() => expect(calls.map((c) => [c.method, c.url])).toEqual([['POST', LINES_URL], ['GET', PRODUCTS_URL]]));
    await waitFor(() => expect(within(item()).getAllByRole('option').map((o) => o.textContent)).toEqual(['Choose an item', 'FLOUR-8 — Flour', 'GADGET-9 — Gadget']));
    expect(item()).toHaveValue('');
    expect(quantity()).toHaveValue('1');
  });

  it('P9 (approved elsewhere): the page re-reads, turns read-only with no new row, and says under "Not added" that it is no longer a draft', async () => {
    stubFetch([refused(NOT_DRAFT_RULE, P9), json(200, { ...DRAFT, status: 'ordered', ordered_at: '2026-03-04T11:00:00Z' }), json(200, page([line(1), line(2)]))]);
    const u = userEvent.setup();
    show();
    await chooseAndType(u, E7, '1');
    await u.click(addLine());
    await waitFor(() => expect(screen.getByText('Not added')).toHaveFocus());
    expect(screen.getByText("PO-000001 is no longer a draft: it's ordered, so only its expected delivery can be changed.")).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(P9);
    expect(screen.queryByRole('row', { name: 'New line' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Delete line/ })).toBeNull();
  });

  it('P9 and its re-read fails: "changed since this page was loaded" under "Not added"; P8: the deleted banner and the server’s sentence', async () => {
    stubFetch([refused(NOT_DRAFT_RULE, P9), json(500, {})]);
    const u = userEvent.setup();
    const a = show();
    await chooseAndType(u, E7, '1');
    await u.click(addLine());
    await waitFor(() => expect(screen.getByText('PO-000001 changed since this page was loaded, so this wasn\'t done. Reload the page to see where it stands.')).toBeInTheDocument());
    a.unmount();
    vi.unstubAllGlobals();
    stubFetch([refused('purchase_order.is_archived', P8), json(200, { ...DRAFT, archived_at: '2026-03-04T11:00:00Z' })]);
    show();
    await chooseAndType(u, E7, '1');
    await u.click(addLine());
    await waitFor(() => expect(screen.getByText('Not added')).toHaveFocus());
    expect(screen.getByText(P8)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Restore purchase order' })).toBeInTheDocument();
  });

  it('a 403 names "Edit purchase orders"; an answer lost offline says "We can’t tell whether FLOUR-8 was added…"', async () => {
    stubFetch([problem(403, 'permission-denied')]);
    const u = userEvent.setup();
    const a = show();
    await chooseAndType(u, E8, '2');
    await u.click(addLine());
    await waitFor(() => expect(screen.getByText('Not added')).toHaveFocus());
    expect(within(newRow().parentElement!).getByText('Edit purchase orders')).toBeInTheDocument();
    a.unmount();
    vi.unstubAllGlobals();
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('offline'))));
    show();
    await chooseAndType(u, E8, '2');
    await u.click(addLine());
    await waitFor(() => expect(screen.getByText("We can't tell whether FLOUR-8 was added. Check this order's lines before you try again.")).toBeInTheDocument());
  });

  it('an empty catalogue: no fields, the passive sentence, and "Open Acme Supplies" only with GetSupplier', () => {
    const a = show({ add: { catalogue: { kind: 'ok', entries: [] } } });
    expect(within(newRow()).getByText("Acme Supplies's catalogue lists no items, so no lines can be added yet. Items can be added to it on the supplier's page.")).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Open Acme Supplies' })).toBeNull();
    a.unmount();
    show({ add: { catalogue: { kind: 'ok', entries: [] } }, canOpenSupplier: true });
    expect(within(newRow()).getByRole('link', { name: 'Open Acme Supplies' })).toHaveAttribute('href', `/suppliers/${SUPPLIER}`);
  });

  // BK-38: the server refuses a line for an archived item, so the list leaves its entry out. The first read is the server's, over the
  // same loader as the row's Retry, which is what these drive.
  const loadedByRetry = async (items: unknown[]) => {
    stubFetch([json(200, { items, next_cursor: null })]);
    const u = userEvent.setup();
    show({ add: { catalogue: { kind: 'server-error' } } });
    await u.click(within(newRow()).getByRole('button', { name: 'Retry' }));
  };
  const options = () => within(item()).getAllByRole('option').map((o) => o.textContent);

  // Plants (lib/purchasing/load.ts): keep every entry → red; leave out one that isn't marked → red. (AddLineRow.tsx): drop the note → red.
  it('an archived item is not offered, and the note under Item says so', async () => {
    await loadedByRetry([{ ...E7, item_archived: true }, { ...E8, item_archived: false }]);
    await waitFor(() => expect(item()).toHaveFocus());
    expect(options()).toEqual(['Choose an item', 'FLOUR-8 — Flour']);
    expect(item()).toHaveAccessibleDescription("Archived items aren't listed.");
  });

  // Plant (AddLineRow.tsx): show the note always → red.
  it.each([
    ['nothing in the catalogue is archived', [{ ...E7, item_archived: false }, { ...E8, item_archived: false }]],
    ['an older API marks no entry', [E7, E8]],
  ])('%s: every entry is offered, with no note', async (_name, items) => {
    await loadedByRetry(items);
    await waitFor(() => expect(item()).toHaveFocus());
    expect(options()).toEqual(['Choose an item', 'BOLT-7 — Bolt', 'FLOUR-8 — Flour']);
    expect(document.body.textContent).not.toContain("Archived items aren't listed.");
  });

  // Plant (AddLineRow.tsx): say emptyCatalogue here → red (the catalogue does list items).
  it('every item in the catalogue is archived: no fields, and the sentence says that, not that the catalogue is empty', async () => {
    await loadedByRetry([{ ...E7, item_archived: true }]);
    await waitFor(() => expect(within(newRow()).getByText("Every item in Acme Supplies's catalogue is archived, so no lines can be added yet. An item can be ordered again once it's restored. Other items can be added to the catalogue on the supplier's page.")).toBeInTheDocument());
    expect(linesHeading()).toHaveFocus();
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(document.body.textContent).not.toContain('lists no items');
  });

  it('archived after the list was read: the refusal stays beside Item, and the re-read leaves the item out and clears the choice', async () => {
    stubFetch([problem(422, 'validation-failed', { errors: [{ pointer: '/inventory_item_id', code: 'unknown_reference', message: L2 }] }), json(200, { items: [{ ...E7, item_archived: true }, E8], next_cursor: null })]);
    const u = userEvent.setup();
    show();
    await chooseAndType(u, E7, '1');
    await u.click(addLine());
    await waitFor(() => expect(options()).toEqual(['Choose an item', 'FLOUR-8 — Flour']));
    expect(item()).toHaveValue('');
    expect(item()).toHaveAccessibleDescription(`Archived items aren't listed. ${L2}`);
    expect(item()).toHaveFocus();
    expect(quantity()).toHaveValue('1');
  });

  const ALL_ARCHIVED = "Every item in Acme Supplies's catalogue is archived, so no lines can be added yet. An item can be ordered again once it's restored. Other items can be added to the catalogue on the supplier's page.";
  const oneItem = { catalogue: { kind: 'ok' as const, entries: [E7] } };
  const allArchived = () => json(200, { items: [{ ...E7, item_archived: true }], next_cursor: null });

  // Plants (AddLineRow.tsx): don't move the focus → red; don't announce → red.
  it('the only live item is archived mid-way (422): the sentence replaces the fields and is spoken, and the focus goes to the lines heading, not the page body', async () => {
    stubFetch([problem(422, 'validation-failed', { errors: [{ pointer: '/inventory_item_id', code: 'unknown_reference', message: L2 }] }), allArchived()]);
    const u = userEvent.setup();
    show({ add: oneItem });
    await chooseAndType(u, E7, '5');
    await u.click(addLine());
    await waitFor(() => expect(within(newRow()).getByText(ALL_ARCHIVED)).toBeInTheDocument());
    expect(linesHeading()).toHaveFocus();
    await waitFor(() => expect(region()).toHaveTextContent(ALL_ARCHIVED));
  });

  // Plant (AddLineRow.tsx): return the replacing row alone, without the banners → red.
  it('a refusal under "Not added" stays, with its focus, when the re-read leaves nothing to choose', async () => {
    stubFetch([refused(NOT_LISTED_RULE, L1), allArchived()]);
    const u = userEvent.setup();
    show({ add: oneItem });
    await chooseAndType(u, E7, '5');
    await u.click(addLine());
    await waitFor(() => expect(within(newRow()).getByText(ALL_ARCHIVED)).toBeInTheDocument());
    expect(screen.getByText(L1)).toBeInTheDocument();
    expect(screen.getByText('Not added')).toHaveFocus();
  });

  it('a lost Add’s warning stays when a later refusal’s re-read leaves nothing to choose', async () => {
    const replies = [() => Promise.reject(new TypeError('offline')), async () => problem(422, 'validation-failed', { errors: [{ pointer: '/inventory_item_id', code: 'unknown_reference', message: L2 }] }) as Response, async () => allArchived() as Response];
    vi.stubGlobal('fetch', vi.fn(() => replies.shift()!()));
    const u = userEvent.setup();
    show({ add: oneItem });
    await chooseAndType(u, E7, '5');
    await u.click(addLine());
    const lost = "We can't tell whether BOLT-7 was added. Check this order's lines before you try again.";
    await waitFor(() => expect(screen.getByText(lost)).toBeInTheDocument());
    await u.click(addLine());
    await waitFor(() => expect(within(newRow()).getByText(ALL_ARCHIVED)).toBeInTheDocument());
    expect(screen.getByText(lost)).toBeInTheDocument();
  });

  it('a failed catalogue read: the row’s own region error; Retry → the Item select, focused; a Retry answered 403 names the catalogue permission', async () => {
    stubFetch([json(200, { items: [E7], next_cursor: null })]);
    const u = userEvent.setup();
    const a = show({ add: { catalogue: { kind: 'server-error' } } });
    expect(within(newRow()).getByText("Acme Supplies's catalogue couldn't be loaded, so no line can be added yet.")).toBeInTheDocument();
    await u.click(within(newRow()).getByRole('button', { name: /Try again|Retry/ }));
    await waitFor(() => expect(item()).toHaveFocus());
    expect(within(item()).getAllByRole('option').map((o) => o.textContent)).toEqual(['Choose an item', 'BOLT-7 — Bolt']);
    a.unmount();
    vi.unstubAllGlobals();
    stubFetch([problem(403, 'permission-denied')]);
    show({ add: { catalogue: { kind: 'unreachable' } } });
    await u.click(within(newRow()).getByRole('button', { name: /Try again|Retry/ }));
    await waitFor(() => expect(within(newRow()).getByText('View supplier catalogues')).toBeInTheDocument());
    expect(within(newRow()).queryByRole('button', { name: /Try again|Retry/ })).toBeNull();
  });
});

describe('/purchase-orders/[id] — an empty draft, and who sees Add and Delete (L-5; the composed shape)', () => {
  it('an empty draft with Add: "This draft has no lines yet.", then the note, then the table holding only the new row', () => {
    show({ lines: { kind: 'ok', lines: [], nextCursor: null, orderVersion: 1 } });
    expect(screen.getByText('This draft has no lines yet.')).toBeInTheDocument();
    expect(screen.getByText(EMPTY_NOTE)).toBeInTheDocument();
    expect(bodyRows()).toHaveLength(0);
    expect(newRow()).toBeInTheDocument();
  });

  it('L-5: the note renders exactly when Add renders — a seat that may delete lines but not read the catalogue gets Delete, no Add and no note', () => {
    const a = show({ lines: { kind: 'ok', lines: [], nextCursor: null, orderVersion: 1 }, add: null, canDeleteLine: true });
    expect(screen.getByText('This draft has no lines yet.')).toBeInTheDocument();
    expect(screen.queryByText(EMPTY_NOTE)).toBeNull();
    expect(screen.queryByRole('row', { name: 'New line' })).toBeNull();
    a.unmount();
    show({ add: null, canDeleteLine: true });
    expect(screen.getByRole('button', { name: 'Delete line 1' })).toBeInTheDocument();
    expect(screen.queryByRole('row', { name: 'New line' })).toBeNull();
  });

  it('no Add and no Delete without the props, nor on a deleted draft or any other status', () => {
    const a = show({ add: null, canDeleteLine: false });
    expect(screen.queryByRole('row', { name: 'New line' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Delete/ })).toBeNull();
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).not.toContain('Actions');
    a.unmount();
    for (const status of ['ordered', 'partially_received', 'received', 'cancelled']) {
      const { container, unmount } = show({ order: { ...DRAFT, status, ordered_at: '2026-03-04T11:00:00Z' } });
      expect(container.querySelectorAll('select, input, textarea, form')).toHaveLength(0);
      expect(screen.queryByRole('button', { name: /^Delete/ })).toBeNull();
      unmount();
    }
    show({ order: { ...DRAFT, archived_at: '2026-03-04T11:00:00Z' }, lines: null });
    expect(screen.queryByRole('row', { name: 'New line' })).toBeNull();
  });
});

describe('/purchase-orders/[id] — Delete line (PO-5; X-4: direct, no dialog)', () => {
  it('every live row has its own Delete, named by its line number (L-10: two rows, two names)', () => {
    show();
    expect(screen.getByRole('button', { name: 'Delete line 1' })).toHaveTextContent('Delete');
    expect(screen.getByRole('button', { name: 'Delete line 2' })).toHaveTextContent('Delete');
    expect(screen.getAllByRole('button', { name: /^Delete line \d$/ })).toHaveLength(2);
  });

  it('deleted: DELETE …/lines/{id} (no body, no key, no dialog); the order and lines re-read; focus the Lines heading, then "Line 2 (SKU-2) was deleted." — no restore clause on a page that draws no Deleted lines (PO-9 moved this test; po-9-red.md L-2)', async () => {
    const calls = stubFetch([empty(204), json(200, { ...DRAFT, total_amount: '25.0000' }), json(200, page([line(1)]))]);
    const u = userEvent.setup();
    show();
    const texts = textsOf(region());
    await u.click(screen.getByRole('button', { name: 'Delete line 2' }));
    await waitFor(() => expect(region()).toHaveTextContent('Line 2 (SKU-2) was deleted.'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls.map((c) => [c.method, c.url])).toEqual([['DELETE', `${LINES_URL}/${line(2).id}`], ['GET', URL], ['GET', LINES_URL]]);
    expect(calls[0]!.body).toBeNull();
    expect(calls[0]!.headers.get('Idempotency-Key')).toBeNull();
    expect(lineNumbers()).toEqual(['1']);
    expect(screen.getByText('25.00 GBP')).toBeInTheDocument();
    expect(linesHeading()).toHaveFocus();
    expect(texts.texts).toEqual(['', 'Line 2 (SKU-2) was deleted.']);
    texts.stop();
    // X-4's condition held until PO-9; PO-9 moved it deliberately (final RED "Checked and held"; po-9-red.md L-2): the restore
    // clause is spoken only while the page shows Deleted lines (`purchase-order-line-restore.test.tsx` pins it). This page was
    // given no deleted lines (a seat without the restore), so no subsection is drawn, no deleted-lines read is sent (the call
    // list above) and the sentence names no place to restore from.
    expect(region().textContent).not.toMatch(/restor/i);
    expect(screen.queryByRole('heading', { name: /Deleted lines/ })).toBeNull();
  });

  it('one Delete at a time: a press on another row while one is in flight sends nothing', async () => {
    const first = held();
    const calls = stubFetch([first.reply, json(200, DRAFT), json(200, page([line(1)]))]);
    const u = userEvent.setup();
    show();
    await u.click(screen.getByRole('button', { name: 'Delete line 2' }));
    await u.click(screen.getByRole('button', { name: 'Delete line 1' }));
    expect(calls.map((c) => c.method)).toEqual(['DELETE']);
    first.release(empty(204));
    await waitFor(() => expect(region()).toHaveTextContent('Line 2 (SKU-2) was deleted.'));
    expect(calls.map((c) => [c.method, c.url])).toEqual([['DELETE', `${LINES_URL}/${line(2).id}`], ['GET', URL], ['GET', LINES_URL]]);
  });

  it('typing in the new row, then deleting another line: the typed text stays (the section is not rebuilt by the re-read)', async () => {
    stubFetch([empty(204), json(200, DRAFT), json(200, page([line(2)]))]);
    const u = userEvent.setup();
    show();
    await chooseAndType(u, E8, '7');
    await u.click(screen.getByRole('button', { name: 'Delete line 1' }));
    await waitFor(() => expect(region()).toHaveTextContent('Line 1 (SKU-1) was deleted.'));
    expect(item()).toHaveValue(E8.inventory_item.id);
    expect(quantity()).toHaveValue('7');
    expect(unitCost()).toHaveValue('3.2500');
  });

  it('refused because the line was deleted elsewhere: the re-read is shown (the row goes) and the server’s sentence under "Not deleted", focused', async () => {
    stubFetch([refused('purchase_order_line.is_archived', W23), json(200, DRAFT), json(200, page([line(1)]))]);
    const u = userEvent.setup();
    show();
    await u.click(screen.getByRole('button', { name: 'Delete line 2' }));
    await waitFor(() => expect(screen.getByText('Not deleted')).toHaveFocus());
    expect(screen.getByText(W23)).toBeInTheDocument();
    expect(lineNumbers()).toEqual(['1']);
  });

  it('P9 (approved elsewhere): read-only, and under "Not deleted" that it is no longer a draft', async () => {
    stubFetch([refused(NOT_DRAFT_RULE, P9), json(200, { ...DRAFT, status: 'cancelled' }), json(200, page([line(1), line(2)]))]);
    const u = userEvent.setup();
    show();
    await u.click(screen.getByRole('button', { name: 'Delete line 1' }));
    await waitFor(() => expect(screen.getByText('Not deleted')).toHaveFocus());
    expect(screen.getByText("PO-000001 is no longer a draft: it's cancelled, so it can't be changed.")).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Delete line/ })).toBeNull();
  });

  it('a 403 names "Edit purchase orders"; offline says "We can’t tell whether line 1 was deleted…"', async () => {
    stubFetch([problem(403, 'permission-denied')]);
    const u = userEvent.setup();
    const a = show();
    await u.click(screen.getByRole('button', { name: 'Delete line 1' }));
    await waitFor(() => expect(screen.getByText('Not deleted')).toHaveFocus());
    expect(screen.getByText('Edit purchase orders')).toBeInTheDocument();
    a.unmount();
    vi.unstubAllGlobals();
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('offline'))));
    show();
    await u.click(screen.getByRole('button', { name: 'Delete line 1' }));
    await waitFor(() => expect(screen.getByText("We can't tell whether line 1 was deleted. Check this order's lines before you try again.")).toBeInTheDocument());
    expect(document.activeElement).not.toBe(document.body);
  });
});

// po-5-red.md fixes M-1, M-2, L-1…L-4 (applied as prescribed).
describe('/purchase-orders/[id] — the line writes and what else is on the page (po-5-red.md M-1, M-2, L-1…L-4)', () => {
  const W1: WarehouseChoice = { id: DRAFT.warehouse.id, code: 'MAIN', name: DRAFT.warehouse.name };
  const W2: WarehouseChoice = { id: 'c1b2c3d4-0000-4000-8000-0000000000b2', code: 'EAST', name: 'East depot' };
  const EDIT = { warehouses: { kind: 'ok' as const, warehouses: [W1, W2] } };
  const deliverTo = () => screen.getByRole('combobox', { name: 'Deliver to' });
  const ADDED = 'Line 3 added: FLOUR-8.';
  const DELETED_2 = 'Line 2 (SKU-2) was deleted.';
  const OUT_OF_DATE = "We couldn't load this purchase order again, so what's shown may be out of date.";

  it('M-1: an unsaved Deliver to choice survives an Add, and Save then sends it', async () => {
    const calls = stubFetch([json(201, NEW_LINE), json(200, DRAFT), json(200, page([line(1), line(2), NEW_LINE])), json(200, { ...DRAFT, warehouse: { id: W2.id, name: W2.name } }), json(200, DRAFT), json(200, page([line(1), line(2), NEW_LINE]))]);
    const u = userEvent.setup();
    show({ edit: EDIT });
    await u.selectOptions(deliverTo(), W2.id);
    await chooseAndType(u, E8, '2.5');
    await u.click(addLine());
    await waitFor(() => expect(region()).toHaveTextContent(ADDED));
    expect(deliverTo()).toHaveValue(W2.id);
    await u.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(1));
    expect(JSON.parse(calls.find((c) => c.method === 'PATCH')!.body!)).toEqual({ warehouse_id: W2.id });
  });

  it('M-1: the same with Delete line', async () => {
    const calls = stubFetch([empty(204), json(200, DRAFT), json(200, page([line(1)])), json(200, { ...DRAFT, warehouse: { id: W2.id, name: W2.name } }), json(200, DRAFT), json(200, page([line(1)]))]);
    const u = userEvent.setup();
    show({ edit: EDIT });
    await u.selectOptions(deliverTo(), W2.id);
    await u.click(screen.getByRole('button', { name: 'Delete line 2' }));
    await waitFor(() => expect(region()).toHaveTextContent(DELETED_2));
    expect(deliverTo()).toHaveValue(W2.id);
    await u.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(1));
    expect(JSON.parse(calls.find((c) => c.method === 'PATCH')!.body!)).toEqual({ warehouse_id: W2.id });
  });

  it('M-2: two Adds answered with the same line (line 3, FLOUR-8; the number reused after a delete elsewhere): the sentence is spoken both times', async () => {
    const AGAIN = { ...NEW_LINE, id: 'f1b2c3d4-0000-4000-8000-000000000333' };
    stubFetch([json(201, NEW_LINE), json(200, DRAFT), json(200, page([line(1), line(2), NEW_LINE])), json(201, AGAIN), json(200, DRAFT), json(200, page([line(1), line(2), AGAIN]))]);
    const u = userEvent.setup();
    show();
    const texts = textsOf(region());
    await chooseAndType(u, E8, '2.5');
    await u.click(addLine());
    await waitFor(() => expect(region()).toHaveTextContent(ADDED));
    await chooseAndType(u, E8, '2.5');
    await u.click(addLine());
    await waitFor(() => expect(texts.texts).toEqual(['', ADDED, '', ADDED]));
    texts.stop();
  });

  it('M-2: Delete line 2, the re-read serves a new line 2 with SKU-2, delete it: the sentence is spoken both times', async () => {
    const NEW_2 = line(2, { id: 'f1b2c3d4-0000-4000-8000-000000000222' });
    stubFetch([empty(204), json(200, DRAFT), json(200, page([line(1), NEW_2])), empty(204), json(200, DRAFT), json(200, page([line(1)]))]);
    const u = userEvent.setup();
    show();
    const texts = textsOf(region());
    await u.click(screen.getByRole('button', { name: 'Delete line 2' }));
    await waitFor(() => expect(region()).toHaveTextContent(DELETED_2));
    await u.click(screen.getByRole('button', { name: 'Delete line 2' }));
    await waitFor(() => expect(texts.texts).toEqual(['', DELETED_2, '', DELETED_2]));
    texts.stop();
  });

  it('L-1: a refused Delete, then an Add — "Not deleted" goes with the newer reading', async () => {
    stubFetch([refused('purchase_order_line.is_archived', W23), json(200, DRAFT), json(200, page([line(1)])), json(201, NEW_LINE), json(200, DRAFT), json(200, page([line(1), NEW_LINE]))]);
    const u = userEvent.setup();
    show();
    await u.click(screen.getByRole('button', { name: 'Delete line 2' }));
    await waitFor(() => expect(screen.getByText('Not deleted')).toHaveFocus());
    await chooseAndType(u, E8, '2.5');
    await u.click(addLine());
    await waitFor(() => expect(region()).toHaveTextContent(ADDED));
    expect(screen.queryByText('Not deleted')).toBeNull();
    expect(screen.queryByText(W23)).toBeNull();
  });

  it('L-1: an Add whose answer was lost, then a Delete — "Not added" goes with the newer reading', async () => {
    stubFetch([
      () => {
        throw new TypeError('offline');
      },
      empty(204), json(200, DRAFT), json(200, page([line(1)]))]);
    const u = userEvent.setup();
    show();
    await chooseAndType(u, E8, '2');
    await u.click(addLine());
    await waitFor(() => expect(screen.getByText("We can't tell whether FLOUR-8 was added. Check this order's lines before you try again.")).toBeInTheDocument());
    await u.click(screen.getByRole('button', { name: 'Delete line 2' }));
    await waitFor(() => expect(region()).toHaveTextContent(DELETED_2));
    expect(screen.queryByText("We couldn't reach the server.")).toBeNull();
    expect(screen.queryByText("We can't tell whether FLOUR-8 was added. Check this order's lines before you try again.")).toBeNull();
  });

  it('L-2: the catalogue re-read after L1 is compared with the choice when it answers, not the one Add was pressed with', async () => {
    const reread = held();
    stubFetch([refused(NOT_LISTED_RULE, L1), reread.reply]);
    const u = userEvent.setup();
    show();
    await chooseAndType(u, E7, '1');
    await u.click(addLine());
    await waitFor(() => expect(screen.getByText('Not added')).toHaveFocus());
    await u.selectOptions(item(), E8.inventory_item.id);
    reread.release(json(200, { items: [E8, E9], next_cursor: null }));
    await waitFor(() => expect(within(item()).getAllByRole('option').map((o) => o.textContent)).toEqual(['Choose an item', 'FLOUR-8 — Flour', 'GADGET-9 — Gadget']));
    expect(item()).toHaveValue(E8.inventory_item.id);
    expect(unitCost()).toHaveValue('3.2500');
  });

  it('L-3: an Add press while a Delete is in flight sends nothing; once the Delete has answered, Add sends', async () => {
    const first = held();
    const calls = stubFetch([first.reply, json(200, DRAFT), json(200, page([line(1)])), json(201, NEW_LINE), json(200, DRAFT), json(200, page([line(1), NEW_LINE]))]);
    const u = userEvent.setup();
    show();
    await chooseAndType(u, E8, '2.5');
    await u.click(screen.getByRole('button', { name: 'Delete line 2' }));
    await u.click(addLine());
    expect(calls.map((c) => c.method)).toEqual(['DELETE']);
    first.release(empty(204));
    await waitFor(() => expect(region()).toHaveTextContent(DELETED_2));
    await u.click(addLine());
    await waitFor(() => expect(region()).toHaveTextContent(ADDED));
    expect(calls.map((c) => c.method)).toEqual(['DELETE', 'GET', 'GET', 'POST', 'GET', 'GET']);
  });

  it('L-3: a Delete press while an Add is in flight sends nothing; once the Add has answered, Delete sends', async () => {
    const first = held();
    const calls = stubFetch([first.reply, json(200, DRAFT), json(200, page([line(1), line(2), NEW_LINE])), empty(204), json(200, DRAFT), json(200, page([line(1), NEW_LINE]))]);
    const u = userEvent.setup();
    show();
    await chooseAndType(u, E8, '2.5');
    await u.click(addLine());
    await u.click(screen.getByRole('button', { name: 'Delete line 2' }));
    expect(calls.map((c) => c.method)).toEqual(['POST']);
    first.release(json(201, NEW_LINE));
    await waitFor(() => expect(region()).toHaveTextContent(ADDED));
    await u.click(screen.getByRole('button', { name: 'Delete line 2' }));
    await waitFor(() => expect(region()).toHaveTextContent(DELETED_2));
    expect(calls.map((c) => c.method)).toEqual(['POST', 'GET', 'GET', 'DELETE', 'GET', 'GET']);
  });

  it('po-5-red-2 L-3: two submits before the first answer (Enter in Quantity, then Add line) send one POST; after the answer the row is empty and one sentence is spoken', async () => {
    const first = held();
    const calls = stubFetch([first.reply, json(200, DRAFT), json(200, page([line(1), line(2), NEW_LINE]))]);
    const u = userEvent.setup();
    show();
    const texts = textsOf(region());
    await u.selectOptions(item(), E8.inventory_item.id);
    await u.type(quantity(), '2.5{Enter}');
    await u.click(addLine());
    expect(calls.map((c) => c.method)).toEqual(['POST']);
    first.release(json(201, NEW_LINE));
    await waitFor(() => expect(region()).toHaveTextContent(ADDED));
    expect(calls.map((c) => c.method)).toEqual(['POST', 'GET', 'GET']);
    expect(item()).toHaveValue('');
    expect(quantity()).toHaveValue('');
    expect(texts.texts).toEqual(['', ADDED]);
    texts.stop();
  });

  it('po-5-red-2 L-4: Delete answered 404, the lines re-read fails, then the section’s Retry answers ok — "Not deleted" goes with that newer reading', async () => {
    stubFetch([problem(404, 'not-found'), json(200, DRAFT), json(500, {}), json(200, page([line(1)]))]);
    const u = userEvent.setup();
    show();
    await u.click(screen.getByRole('button', { name: 'Delete line 2' }));
    await waitFor(() => expect(screen.getByText('Not deleted')).toHaveFocus());
    expect(screen.getByText("This order's lines couldn't be loaded.")).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: /Try again|Retry/ }));
    await waitFor(() => expect(lineNumbers()).toEqual(['1']));
    expect(screen.queryByText('Not deleted')).toBeNull();
  });

  it('L-4 (today’s behaviour, pinned): a Delete answered 204 whose order re-read fails — the page’s region error, the sentence spoken once, the last reading kept, focus not on <body>', async () => {
    stubFetch([empty(204), json(500, {})]);
    const u = userEvent.setup();
    show();
    const texts = textsOf(region());
    await u.click(screen.getByRole('button', { name: 'Delete line 2' }));
    await waitFor(() => expect(region()).toHaveTextContent(DELETED_2));
    await waitFor(() => expect(screen.getByText(OUT_OF_DATE)).toBeInTheDocument());
    expect(texts.texts).toEqual(['', DELETED_2]);
    texts.stop();
    expect(lineNumbers()).toEqual(['1', '2']);
    expect(screen.getByRole('button', { name: 'Delete line 2' })).toBeInTheDocument();
    expect(document.activeElement).not.toBe(document.body);
  });
});

// delete-swap (delete-swap-final-red.md H-1 branch A1 + M-1; delete-swap-design.md Revision 1 (a) (f) (g) (h) (n) (r)): a 204 whose
// own re-read answers 403/404 swaps the page to ST-4b/ST-5. Measured on the shipped code before this test was written (step 0):
// focus moves ONCE, to the swapped h1 — `settleDelete`'s `flushSync(() => setNotice(null))` commits the pending swap together with
// the close (React's unified sync lanes; delete-swap-commit-red.md L-1), so the page h1 is already gone when it would be focused —
// nothing says "was deleted" (as on the person page; UX Q-UX-A ruled A everywhere, frontend-residuals FE-R13), and nothing refreshes the router (a line write never does). Pinned here; the page was not changed for it.
describe('Delete line — its own re-read hides the record (delete-swap, branch A1)', () => {
  for (const [st, answer, heading] of [
    [403, () => problem(403, 'permission-denied'), "You don't have access to purchase orders."],
    [404, () => problem(404, 'not-found'), "We couldn't find that."],
  ] as const) {
    it(`a 204 whose re-read answers ${st}: focus moves once, to "${heading}"; nothing says it was deleted; no refresh; no dialog`, async () => {
      nav.refresh.mockClear();
      const calls = stubFetch([empty(204), answer()]);
      const u = userEvent.setup();
      show({ canRestoreLine: true, deletedLines: GONE_5 });
      // Deleted lines is drawn, so the restorable form of the sentence is the one a mistake would say.
      expect(screen.getByRole('heading', { level: 3, name: 'Deleted lines' })).toBeInTheDocument();
      const stops: string[] = [];
      const rec = (e: FocusEvent) => {
        const t = e.target as HTMLElement;
        stops.push(`${t.tagName} ${t.textContent?.trim()}`);
      };
      document.addEventListener('focusin', rec);
      try {
        await u.click(screen.getByRole('button', { name: 'Delete line 2' }));
        await screen.findByRole('heading', { level: 1, name: heading });
        await new Promise((t) => setTimeout(t, 50));
      } finally {
        document.removeEventListener('focusin', rec);
      }
      // (h) every focus stop after the pressed button's own: exactly the swapped h1 (M-1: all elements, not only headings).
      const pressed = stops.findIndex((s) => s.startsWith('BUTTON'));
      expect(stops[pressed]).toBe('BUTTON Delete');
      expect(stops.slice(pressed + 1)).toEqual([`H1 ${heading}`]);
      // (a)
      expect(screen.getByRole('heading', { level: 1, name: heading })).toHaveFocus();
      // (n)
      expect(document.body.textContent).not.toContain('Line 2 (SKU-2) was deleted. It can be restored from Deleted lines.');
      expect(document.body.textContent).not.toContain('Line 2 (SKU-2) was deleted.');
      // (r)
      expect(nav.refresh).not.toHaveBeenCalled();
      // (f) / (g)
      expect(calls.map((c) => c.method)).toEqual(['DELETE', 'GET']);
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  }
});

// delete-swap-final-red.md M-2 (a shipped false sentence, fixed on both branches): a line Delete answered 204 whose order re-read
// reads the draft DELETED (archived in another tab in between). The page drops the lines for a deleted order, so the Lines section
// and its Deleted lines go, and the page's archived layout moves the lost focus to the page h1. The sentence is the placeless form:
// "…It can be restored from Deleted lines." would name a subsection that is no longer on the page (`settleRestore`'s guard).
describe('Delete line — the order re-read finds the draft deleted elsewhere (delete-swap M-2, T-L3)', () => {
  it('a 204 whose order re-read reads the draft deleted: the page h1 has focus; the region says exactly "Line 2 (SKU-2) was deleted."; no element names Deleted lines as a place to restore from', async () => {
    nav.refresh.mockClear();
    const calls = stubFetch([empty(204), json(200, { ...DRAFT, archived_at: '2026-11-19T09:00:00Z' })]);
    const u = userEvent.setup();
    show({ canRestoreLine: true, deletedLines: GONE_5 });
    expect(screen.getByRole('heading', { level: 3, name: 'Deleted lines' })).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Delete line 2' }));
    await waitFor(() => expect(region()).toHaveTextContent('Line 2 (SKU-2) was deleted.'));
    await new Promise((t) => setTimeout(t, 50));
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
    expect(screen.queryByRole('heading', { level: 2, name: 'Lines' })).toBeNull();
    expect(region().textContent).toBe('Line 2 (SKU-2) was deleted.');
    expect(document.body.textContent).not.toContain('It can be restored from Deleted lines.');
    expect(calls.map((c) => c.method)).toEqual(['DELETE', 'GET']);
    // The page now shows the order in another state, so what only the server reads (its History) is read again.
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });
});

describe('/purchase-orders/[id] — a half-typed new line outlives a failed lines read (as the text in the other rows does)', () => {
  const EAST = 'c1b2c3d4-0000-4000-8000-0000000000b2';
  const EDIT: PurchaseOrderPageProps['edit'] = { warehouses: { kind: 'ok', warehouses: [{ id: DRAFT.warehouse.id, code: 'MAIN', name: 'Main warehouse' }, { id: EAST, code: 'EAST', name: 'East depot' }] } };
  const saveLine1 = async (u: ReturnType<typeof userEvent.setup>) => {
    await u.type(screen.getByRole('textbox', { name: 'Quantity, line 1' }), '5');
    await u.click(screen.getByRole('button', { name: 'Save line 1' }));
  };
  const deleteLine1 = (u: ReturnType<typeof userEvent.setup>) => u.click(screen.getByRole('button', { name: 'Delete line 1' }));
  const SAVED = json.bind(null, 200, line(1, { quantity: '25.000000' }));
  const EASTERN = json.bind(null, 200, { ...DRAFT, warehouse: { id: EAST, name: 'East depot' } });
  const DRAFTED = json.bind(null, 200, DRAFT);
  const DOWN = problem.bind(null, 503, 'x');
  const lineRetry = () => within(linesHeading().closest('section')!).getByRole('button', { name: 'Retry' });

  it.each([
    ['a line Save', () => [SAVED(), DRAFTED(), DOWN()], saveLine1],
    ['a Delete line', () => [empty(204), DRAFTED(), DOWN()], deleteLine1],
    ['a header Save', () => [EASTERN(), EASTERN(), DOWN()], async (u: ReturnType<typeof userEvent.setup>) => {
      await u.selectOptions(screen.getByRole('combobox', { name: 'Deliver to' }), EAST);
      await u.click(screen.getByRole('button', { name: 'Save' }));
    }],
    ['the page’s Retry', () => [empty(204), DOWN(), DRAFTED(), DOWN()], async (u: ReturnType<typeof userEvent.setup>) => {
      await deleteLine1(u);
      await u.click(await screen.findByRole('button', { name: 'Retry' }));
    }],
  ])('%s whose lines read fails, then the section’s Retry: the item, quantity and cost are still there, and Add line sends them', async (_, replies, act_) => {
    const calls = stubFetch([...replies(), json(200, page([line(1), line(2)])), json(201, NEW_LINE), DRAFTED(), json(200, page([line(1), line(2), NEW_LINE]))]);
    const u = userEvent.setup();
    show({ edit: EDIT, canEditLine: true });
    await chooseAndType(u, E8, '2.5');
    await u.clear(unitCost());
    await u.type(unitCost(), '4');
    await act_(u);
    await waitFor(() => expect(screen.queryByRole('row', { name: 'New line' })).toBeNull());
    await u.click(lineRetry());
    await waitFor(() => expect(newRow()).toBeInTheDocument());
    expect(item()).toHaveValue(E8.inventory_item.id);
    expect(quantity()).toHaveValue('2.5');
    expect(unitCost()).toHaveValue('4');
    expect(within(newRow()).getAllByText('KG').length).toBeGreaterThan(0);
    await u.click(addLine());
    await waitFor(() => expect(region()).toHaveTextContent('Line 3 added: FLOUR-8.'));
    expect(calls.find((c) => c.method === 'POST')!.body).toBe(JSON.stringify({ inventory_item_id: E8.inventory_item.id, quantity: '2.5', unit_cost: '4' }));
    expect(quantity()).toHaveValue('');
  });

  it('added, but its own lines read fails: after the section’s Retry the new row is empty, so the line is not sent twice', async () => {
    stubFetch([json(201, NEW_LINE), DRAFTED(), DOWN(), json(200, page([line(1), line(2), NEW_LINE]))]);
    const u = userEvent.setup();
    show();
    await chooseAndType(u, E8, '2.5');
    await u.click(addLine());
    await waitFor(() => expect(region()).toHaveTextContent(/^Line 3 added: FLOUR-8\./));
    await u.click(lineRetry());
    await waitFor(() => expect(newRow()).toBeInTheDocument());
    expect(item()).toHaveValue('');
    expect(quantity()).toHaveValue('');
    expect(unitCost()).toHaveValue('');
  });

  // Plant (AddLineRow.tsx): keep the typed quantity → red.
  it('the typed line went with the fields: a row that comes back after another reading of the lines is empty', async () => {
    stubFetch([problem(422, 'validation-failed', { errors: [{ pointer: '/inventory_item_id', code: 'unknown_reference', message: L2 }] }), json(200, page([{ ...E7, item_archived: true }])), empty(204), DRAFTED(), DOWN(), json(200, page([line(2)]))]);
    const u = userEvent.setup();
    show({ add: { catalogue: { kind: 'ok', entries: [E7] } } });
    await chooseAndType(u, E7, '5');
    await u.click(addLine());
    await waitFor(() => expect(within(newRow()).getByText(/^Every item in Acme Supplies's catalogue is archived/)).toBeInTheDocument());
    await deleteLine1(u);
    await waitFor(() => expect(screen.queryByRole('row', { name: 'New line' })).toBeNull());
    await u.click(lineRetry());
    await waitFor(() => expect(newRow()).toBeInTheDocument());
    expect(item()).toHaveValue('');
    expect(quantity()).toHaveValue('');
  });

  it('an item chosen from a catalogue the row read again itself is still chosen, from that same list', async () => {
    stubFetch([json(200, page([E7, E8])), empty(204), DRAFTED(), DOWN(), json(200, page([line(2)]))]);
    const u = userEvent.setup();
    show({ add: { catalogue: { kind: 'server-error' } } });
    await u.click(within(newRow()).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(item()).toHaveFocus());
    await chooseAndType(u, E8, '2.5');
    await deleteLine1(u);
    await waitFor(() => expect(screen.queryByRole('row', { name: 'New line' })).toBeNull());
    await u.click(lineRetry());
    await waitFor(() => expect(newRow()).toBeInTheDocument());
    expect(item()).toHaveValue(E8.inventory_item.id);
    expect(quantity()).toHaveValue('2.5');
  });

  it('a header Save refreshes the page’s catalogue, and the chosen item has left it: the row that comes back still holds the choice, from the list it was chosen from', async () => {
    stubFetch([EASTERN(), EASTERN(), DOWN(), json(200, page([line(1), line(2)]))]);
    const u = userEvent.setup();
    const ui = (catalogue: CatalogueChoicesLoad) => (
      <TooltipProvider>
        <BffProvider session={{ sid: SID, tz: TZ }} reload={() => {}}>
          <PurchaseOrderPage order={DRAFT} lines={LINES} viewerId={VIEWER_ID} canRestore canReadLines canOpenSupplier={false} canOpenWarehouse={false} canOpenItem={false} add={{ catalogue }} edit={EDIT} />
        </BffProvider>
      </TooltipProvider>
    );
    const { rerender } = render(ui(CATALOGUE));
    await chooseAndType(u, E8, '2.5');
    await u.selectOptions(screen.getByRole('combobox', { name: 'Deliver to' }), EAST);
    await u.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('row', { name: 'New line' })).toBeNull());
    rerender(ui({ kind: 'ok', entries: [E7] }));
    await u.click(lineRetry());
    await waitFor(() => expect(newRow()).toBeInTheDocument());
    expect(item()).toHaveValue(E8.inventory_item.id);
    expect(item()).toHaveDisplayValue('FLOUR-8 — Flour');
    expect(newRow().querySelectorAll('td')[3]!.textContent).toBe('KG');
    expect(quantity()).toHaveValue('2.5');
    expect(unitCost()).toHaveValue('3.2500');
  });

  const LOST = "We can't tell whether FLOUR-8 was added. Check this order's lines before you try again.";
  const lost = () => screen.getByText(LOST);
  type U = ReturnType<typeof userEvent.setup>;
  /** Add line pressed and not answered; a header Save meanwhile reads the order, and its lines fail: the row goes. */
  async function addThenLoseTheRow(u: U) {
    await chooseAndType(u, E8, '2.5');
    await u.click(addLine());
    await u.selectOptions(screen.getByRole('combobox', { name: 'Deliver to' }), EAST);
    await u.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('row', { name: 'New line' })).toBeNull());
  }

  it('an Add whose answer is lost after its row has gone: the warning shows in the lines section, focused, and comes back with the row and its text', async () => {
    const add = held();
    const calls = stubFetch([add.reply, EASTERN(), EASTERN(), DOWN(), DOWN(), json(200, page([line(1), line(2), NEW_LINE]))]);
    const u = userEvent.setup();
    show({ edit: EDIT });
    await addThenLoseTheRow(u);
    add.release(json(500, {}));
    await waitFor(() => expect(lost()).toBeInTheDocument());
    expect(lost().parentElement!.querySelector('p')).toHaveFocus();
    // A Retry that fails too leaves it.
    await u.click(lineRetry());
    await waitFor(() => expect(calls).toHaveLength(5));
    await waitFor(() => expect(lineRetry()).not.toHaveAttribute('aria-busy'));
    expect(lost()).toBeInTheDocument();
    await u.click(lineRetry());
    await waitFor(() => expect(newRow()).toBeInTheDocument());
    // The line may be there already: the row holds the text, and says so beside it (once).
    expect(quantity()).toHaveValue('2.5');
    expect(within(newRow().parentElement!).getByText(LOST)).toBeInTheDocument();
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('an Add whose answer is lost, then a Delete whose lines read fails: the warning stays through the Retry, and goes with the next good reading', async () => {
    stubFetch([json(500, {}), empty(204), DRAFTED(), DOWN(), json(200, page([line(2), NEW_LINE])), empty(204), DRAFTED(), json(200, page([NEW_LINE]))]);
    const u = userEvent.setup();
    show();
    await chooseAndType(u, E8, '2.5');
    await u.click(addLine());
    await waitFor(() => expect(lost()).toBeInTheDocument());
    await deleteLine1(u);
    await waitFor(() => expect(screen.queryByRole('row', { name: 'New line' })).toBeNull());
    expect(lost()).toBeInTheDocument();
    await u.click(lineRetry());
    await waitFor(() => expect(newRow()).toBeInTheDocument());
    expect(quantity()).toHaveValue('2.5');
    expect(lost()).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Delete line 2' }));
    await waitFor(() => expect(screen.queryByText(LOST)).toBeNull());
    expect(quantity()).toHaveValue('2.5');
  });

  it('an Add whose answer is lost after its row went and came back: the warning shows in the row that is there, focused', async () => {
    const add = held();
    stubFetch([add.reply, EASTERN(), EASTERN(), DOWN(), json(200, page([line(1), line(2)]))]);
    const u = userEvent.setup();
    show({ edit: EDIT });
    await addThenLoseTheRow(u);
    await u.click(lineRetry());
    await waitFor(() => expect(newRow()).toBeInTheDocument());
    add.release(json(500, {}));
    await waitFor(() => expect(within(newRow().parentElement!).getByText(LOST)).toBeInTheDocument());
    expect(lost().parentElement!.querySelector('p')).toHaveFocus();
  });

  it('a lost answer, then the same line added again, with its lines read failing: there may be two, so the warning stays until the lines can be read', async () => {
    stubFetch([json(500, {}), json(201, NEW_LINE), DRAFTED(), DOWN(), json(200, page([line(1), line(2), NEW_LINE]))]);
    const u = userEvent.setup();
    show({ canApprove: true });
    await chooseAndType(u, E8, '2.5');
    await u.click(addLine());
    await waitFor(() => expect(lost()).toBeInTheDocument());
    await u.click(addLine());
    await waitFor(() => expect(region()).toHaveTextContent(/^Line 3 added: FLOUR-8\./));
    expect(lost()).toBeInTheDocument();
    await u.click(lineRetry());
    await waitFor(() => expect(newRow()).toBeInTheDocument());
    expect(quantity()).toHaveValue('');
    expect(screen.queryByText(LOST)).toBeNull();
    // Typed once more, it is a line of its own that nobody has sent.
    await chooseAndType(u, E8, '2.5');
    expect(notes(await openApprove(u))).toEqual([UNADDED]);
  });

  it('a lost answer, then a press with no quantity and one the server refuses: the warning about the first Add stays beside each sentence', async () => {
    stubFetch([json(500, {}), refused('transaction.contention', 'Someone else is changing this. Try again.')]);
    const u = userEvent.setup();
    show();
    await chooseAndType(u, E8, '2.5');
    await u.click(addLine());
    await waitFor(() => expect(lost()).toBeInTheDocument());
    await u.clear(quantity());
    await u.click(addLine());
    expect(quantity()).toHaveFocus();
    expect(lost()).toBeInTheDocument();
    await u.type(quantity(), '2.5');
    await u.click(addLine());
    await waitFor(() => expect(screen.getByText('Not added')).toHaveFocus());
    expect(lost()).toBeInTheDocument();
  });

  it('another line typed in the row that came back while the first Add is still unanswered: the answer to the first leaves it, and the focus, alone', async () => {
    const add = held();
    stubFetch([add.reply, EASTERN(), EASTERN(), DOWN(), json(200, page([line(1), line(2)])), EASTERN(), json(200, page([line(1), line(2), NEW_LINE]))]);
    const u = userEvent.setup();
    show({ edit: EDIT });
    await addThenLoseTheRow(u);
    await u.click(lineRetry());
    await waitFor(() => expect(newRow()).toBeInTheDocument());
    await u.selectOptions(item(), E7.inventory_item.id);
    await u.clear(quantity());
    await u.type(quantity(), '9');
    add.release(json(201, NEW_LINE));
    await waitFor(() => expect(region()).toHaveTextContent('Line 3 added: FLOUR-8.'));
    expect(item()).toHaveValue(E7.inventory_item.id);
    expect(quantity()).toHaveValue('9');
    expect(unitCost()).toHaveValue('12.5000');
    expect(quantity()).toHaveFocus();
  });

  it('text typed over an Add in flight, with no failed read, is kept too, and the focus stays in it', async () => {
    const add = held();
    stubFetch([add.reply, DRAFTED(), json(200, page([line(1), line(2), NEW_LINE]))]);
    const u = userEvent.setup();
    show();
    await chooseAndType(u, E8, '2.5');
    await u.click(addLine());
    await u.clear(quantity());
    await u.type(quantity(), '7');
    add.release(json(201, NEW_LINE));
    await waitFor(() => expect(region()).toHaveTextContent('Line 3 added: FLOUR-8.'));
    expect(quantity()).toHaveValue('7');
    expect(quantity()).toHaveFocus();
  });

  it('a lost answer, then another item’s Add answered while the first item is typed again, and its lines read fails: the warning about the first stays with its text, through the Retry', async () => {
    const second = held();
    const BOLTED = line(3, { inventory_item: E7.inventory_item });
    stubFetch([json(500, {}), second.reply, DRAFTED(), DOWN(), json(200, page([line(1), line(2), NEW_LINE, BOLTED])), empty(204), DRAFTED(), json(200, page([line(2), NEW_LINE, BOLTED]))]);
    const u = userEvent.setup();
    show();
    await chooseAndType(u, E8, '2.5');
    await u.click(addLine());
    await waitFor(() => expect(lost()).toBeInTheDocument());
    await u.selectOptions(item(), E7.inventory_item.id);
    await u.click(addLine());
    await u.selectOptions(item(), E8.inventory_item.id);
    second.release(json(201, BOLTED));
    await waitFor(() => expect(region()).toHaveTextContent(/^Line 3 added: BOLT-7\./));
    expect(screen.queryByRole('row', { name: 'New line' })).toBeNull();
    expect(lost()).toBeInTheDocument();
    await u.click(lineRetry());
    await waitFor(() => expect(newRow()).toBeInTheDocument());
    expect(item()).toHaveValue(E8.inventory_item.id);
    expect(lost()).toBeInTheDocument();
    // The next good reading takes it away, as after any lost answer.
    await deleteLine1(u);
    await waitFor(() => expect(screen.queryByText(LOST)).toBeNull());
  });

  it('the same, but the row had already gone and the other Add’s own lines read brings it back: the warning comes back with its text', async () => {
    const second = held();
    const BOLTED = line(3, { inventory_item: E7.inventory_item });
    stubFetch([json(500, {}), second.reply, EASTERN(), EASTERN(), DOWN(), EASTERN(), json(200, page([line(1), line(2), NEW_LINE, BOLTED]))]);
    const u = userEvent.setup();
    show({ edit: EDIT });
    await chooseAndType(u, E8, '2.5');
    await u.click(addLine());
    await waitFor(() => expect(lost()).toBeInTheDocument());
    await u.selectOptions(item(), E7.inventory_item.id);
    await u.click(addLine());
    await u.selectOptions(item(), E8.inventory_item.id);
    await u.selectOptions(screen.getByRole('combobox', { name: 'Deliver to' }), EAST);
    await u.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('row', { name: 'New line' })).toBeNull());
    second.release(json(201, BOLTED));
    await waitFor(() => expect(newRow()).toBeInTheDocument());
    expect(item()).toHaveValue(E8.inventory_item.id);
    expect(quantity()).toHaveValue('2.5');
    expect(within(newRow().parentElement!).getByText(LOST)).toBeInTheDocument();
  });

  it('the row’s own catalogue Retry fails, then the next one works: the items are offered, Item focused', async () => {
    const calls = stubFetch([DOWN(), json(200, page([E7, E8]))]);
    const u = userEvent.setup();
    show({ add: { catalogue: { kind: 'server-error' } } });
    const retry = () => within(newRow()).getByRole('button', { name: 'Retry' });
    await u.click(retry());
    await waitFor(() => expect(calls).toHaveLength(1));
    await waitFor(() => expect(retry()).not.toHaveAttribute('aria-busy'));
    await u.click(retry());
    await waitFor(() => expect(item()).toHaveFocus());
    expect(within(item()).getAllByRole('option').map((o) => o.textContent)).toEqual(['Choose an item', 'BOLT-7 — Bolt', 'FLOUR-8 — Flour']);
  });

  it.each([
    ['"not allowed"', () => problem(403, 'permission-denied')],
    ['a list with nothing in it', () => json(200, page([]))],
  ])('the row’s own catalogue read answered %s; the page then has a good list, and the lines are read again: the row that comes back offers it', async (_, answer) => {
    const calls = stubFetch([answer(), EASTERN(), EASTERN(), DOWN(), json(200, page([line(1), line(2)]))]);
    const u = userEvent.setup();
    const ui = (catalogue: CatalogueChoicesLoad) => (
      <TooltipProvider>
        <BffProvider session={{ sid: SID, tz: TZ }} reload={() => {}}>
          <PurchaseOrderPage order={DRAFT} lines={LINES} viewerId={VIEWER_ID} canRestore canReadLines canOpenSupplier={false} canOpenWarehouse={false} canOpenItem={false} add={{ catalogue }} edit={EDIT} />
        </BffProvider>
      </TooltipProvider>
    );
    const { rerender } = render(ui({ kind: 'server-error' }));
    await u.click(within(newRow()).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    await waitFor(() => expect(within(newRow()).queryByRole('button', { name: 'Retry' })).toBeNull());
    await u.selectOptions(screen.getByRole('combobox', { name: 'Deliver to' }), EAST);
    await u.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('row', { name: 'New line' })).toBeNull());
    rerender(ui(CATALOGUE));
    await u.click(lineRetry());
    await waitFor(() => expect(newRow()).toBeInTheDocument());
    expect(within(item()).getAllByRole('option').map((o) => o.textContent)).toEqual(['Choose an item', 'BOLT-7 — Bolt', 'FLOUR-8 — Flour', 'GADGET-9 — Gadget']);
  });

  // Approving with a new line typed and not added drops that line: the Approve dialog says so first, and never blocks.
  const UNADDED = "The new line you started isn't on this order yet. To include it, go back and press Add line first.";
  const UNSURE = "We can't tell whether your new line was added. Go back and check this order's lines before approving.";
  const EARLIER_UNSURE = "We can't tell whether a line you tried to add earlier was added. Go back and check this order's lines before approving.";
  const openApprove = async (u: U) => {
    await u.click(screen.getByRole('button', { name: 'Approve' }));
    return screen.getByRole('dialog');
  };
  /** The dialog's paragraphs before the supplier line, which comes first when there is nothing to say. */
  const notes = (d: HTMLElement) => {
    const all = [...d.querySelectorAll('p')].map((p) => p.textContent);
    expect(all).toContain('Supplier: Acme Supplies');
    return all.slice(0, all.indexOf('Supplier: Acme Supplies'));
  };

  it('raised by the person looking, with a line not added: the line comes first, because only that can still be put right', async () => {
    const u = userEvent.setup();
    show({ canApprove: true, order: { ...DRAFT, created_by: { id: VIEWER_ID, display_name: 'Me Myself' } } });
    await u.type(quantity(), '3');
    expect(notes(await openApprove(u))).toEqual([UNADDED, "You raised this order, so someone else has to approve it, unless you're an owner."]);
  });
  const close = (u: U) => u.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Go back' }));

  it('a new line typed but not added: the Approve dialog says so first; Approve still sends; an empty row says nothing', async () => {
    const calls = stubFetch([json(200, { ...DRAFT, status: 'ordered' }), json(200, { ...DRAFT, status: 'ordered' }), json(200, page([line(1), line(2)]))]);
    const u = userEvent.setup();
    show({ canApprove: true });
    expect(notes(await openApprove(u))).toEqual([]);
    await close(u);
    await chooseAndType(u, E8, '2.5');
    const d = await openApprove(u);
    expect(notes(d)).toEqual([UNADDED]);
    expect(d).toHaveAccessibleDescription(expect.stringMatching(/^The new line you started isn't on this order yet\./));
    await u.click(within(d).getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(region()).toHaveTextContent(/^PO-000001 is approved/));
    expect(calls[0]!.url).toBe(`${URL}/approval`);
  });

  it.each([
    ['an item', (u: U) => u.selectOptions(item(), E9.inventory_item.id)],
    ['a quantity', (u: U) => u.type(quantity(), '4')],
    ['a cost', (u: U) => u.type(unitCost(), '4')],
  ])('%s alone is enough for the note', async (_, act_) => {
    stubFetch([]);
    const u = userEvent.setup();
    show({ canApprove: true });
    await act_(u);
    expect(notes(await openApprove(u))).toEqual([UNADDED]);
  });

  it('after the line is added the row is empty again, so the dialog says nothing', async () => {
    stubFetch([json(201, NEW_LINE), DRAFTED(), json(200, page([line(1), line(2), NEW_LINE]))]);
    const u = userEvent.setup();
    show({ canApprove: true });
    await chooseAndType(u, E8, '2.5');
    await u.click(addLine());
    await waitFor(() => expect(region()).toHaveTextContent('Line 3 added: FLOUR-8.'));
    expect(notes(await openApprove(u))).toEqual([]);
  });

  it('an Add whose answer was lost: the dialog says we can’t tell, never that the line is not on the order; also after the lines are read again, until the text is changed', async () => {
    stubFetch([json(500, {}), empty(204), DRAFTED(), json(200, page([line(2), NEW_LINE]))]);
    const u = userEvent.setup();
    show({ canApprove: true });
    await chooseAndType(u, E8, '2.5');
    await u.click(addLine());
    await waitFor(() => expect(lost()).toBeInTheDocument());
    expect(notes(await openApprove(u))).toEqual([UNSURE]);
    await close(u);
    await deleteLine1(u);
    await waitFor(() => expect(screen.queryByText(LOST)).toBeNull());
    expect(quantity()).toHaveValue('2.5');
    expect(notes(await openApprove(u))).toEqual([UNSURE]);
    await close(u);
    await u.type(quantity(), '5');
    expect(notes(await openApprove(u))).toEqual([UNADDED]);
  });

  it('a lost answer, then another line typed: the dialog says both, the lost one first; typed back as it was sent: only the lost one', async () => {
    stubFetch([json(500, {})]);
    const u = userEvent.setup();
    show({ canApprove: true });
    await chooseAndType(u, E8, '2.5');
    await u.click(addLine());
    await waitFor(() => expect(lost()).toBeInTheDocument());
    await u.clear(quantity());
    await u.type(quantity(), '7');
    expect(notes(await openApprove(u))).toEqual([EARLIER_UNSURE, UNADDED]);
    await close(u);
    await u.clear(quantity());
    await u.type(quantity(), '2.5');
    expect(notes(await openApprove(u))).toEqual([UNSURE]);
  });

  // Plant (AddLineRow.tsx): keep the typed quantity when nothing is left to choose → red.
  it('the only live item is archived while its line is added: the fields go and the typed line with them, so the dialog says nothing about one', async () => {
    stubFetch([problem(422, 'validation-failed', { errors: [{ pointer: '/inventory_item_id', code: 'unknown_reference', message: L2 }] }), json(200, page([{ ...E7, item_archived: true }]))]);
    const u = userEvent.setup();
    show({ canApprove: true, add: { catalogue: { kind: 'ok', entries: [E7] } } });
    await chooseAndType(u, E7, '5');
    await u.click(addLine());
    await waitFor(() => expect(within(newRow()).getByText(/^Every item in Acme Supplies's catalogue is archived/)).toBeInTheDocument());
    expect(notes(await openApprove(u))).toEqual([]);
  });

  it('the row has gone because the lines may no longer be read, and Approve is still offered: the dialog says the typed line is not on the order, and never to go back and add it', async () => {
    stubFetch([SAVED(), DRAFTED(), problem(403, 'permission-denied')]);
    const u = userEvent.setup();
    show({ canApprove: true, canEditLine: true });
    await chooseAndType(u, E8, '2.5');
    await saveLine1(u);
    await waitFor(() => expect(screen.queryByRole('row', { name: 'New line' })).toBeNull());
    expect(notes(await openApprove(u))).toEqual(["The new line you started isn't on this order. You can no longer see this order's lines, so you can't add it now."]);
  });

  it('the same after a lost answer: the dialog can’t tell either, and never sends the person to lines they can’t see', async () => {
    stubFetch([json(500, {}), SAVED(), DRAFTED(), problem(403, 'permission-denied')]);
    const u = userEvent.setup();
    show({ canApprove: true, canEditLine: true });
    await chooseAndType(u, E8, '2.5');
    await u.click(addLine());
    await waitFor(() => expect(lost()).toBeInTheDocument());
    await saveLine1(u);
    await waitFor(() => expect(screen.queryByRole('row', { name: 'New line' })).toBeNull());
    // The page's own warning doesn't either.
    expect(screen.getByText("We can't tell whether FLOUR-8 was added.")).toBeInTheDocument();
    expect(screen.queryByText(/Check this order's lines/)).toBeNull();
    expect(notes(await openApprove(u))).toEqual(["We can't tell whether your new line was added, and you can no longer see this order's lines to check."]);
  });

  it('the same with another line typed after the lost one: both notes, and neither sends the person to the lines', async () => {
    stubFetch([json(500, {}), SAVED(), DRAFTED(), problem(403, 'permission-denied')]);
    const u = userEvent.setup();
    show({ canApprove: true, canEditLine: true });
    await chooseAndType(u, E8, '2.5');
    await u.click(addLine());
    await waitFor(() => expect(lost()).toBeInTheDocument());
    await u.clear(quantity());
    await u.type(quantity(), '7');
    await saveLine1(u);
    await waitFor(() => expect(screen.queryByRole('row', { name: 'New line' })).toBeNull());
    expect(notes(await openApprove(u))).toEqual([
      "We can't tell whether a line you tried to add earlier was added, and you can no longer see this order's lines to check.",
      "The new line you started isn't on this order. You can no longer see this order's lines, so you can't add it now.",
    ]);
  });

  const BOLTED = line(3, { inventory_item: E7.inventory_item });
  const LOST_BOLT = "We can't tell whether BOLT-7 was added. Check this order's lines before you try again.";

  it('a lost answer, then another item is added and the lines can’t be read after it: the warning about the first stays, and the dialog can’t tell', async () => {
    stubFetch([json(500, {}), json(201, BOLTED), DOWN()]);
    const u = userEvent.setup();
    show({ canApprove: true });
    await chooseAndType(u, E8, '2.5');
    await u.click(addLine());
    await waitFor(() => expect(lost()).toBeInTheDocument());
    await u.selectOptions(item(), E7.inventory_item.id);
    await u.click(addLine());
    await waitFor(() => expect(region()).toHaveTextContent(/^Line 3 added: BOLT-7\. We couldn't load the lines again/));
    // The row is emptied of the line that was added, and of nothing else.
    expect(item()).toHaveValue('');
    expect(lost()).toBeInTheDocument();
    expect(notes(await openApprove(u))).toEqual([UNSURE]);
  });

  it('two lost answers: the warning names both items, and either one typed again is one the dialog can’t tell about, also after the lines are read again', async () => {
    stubFetch([json(500, {}), json(500, {}), empty(204), DRAFTED(), json(200, page([line(2), NEW_LINE]))]);
    const u = userEvent.setup();
    show({ canApprove: true });
    await chooseAndType(u, E8, '2.5');
    await u.click(addLine());
    await waitFor(() => expect(lost()).toBeInTheDocument());
    await u.selectOptions(item(), E7.inventory_item.id);
    await u.click(addLine());
    await waitFor(() => expect(screen.getByText(LOST_BOLT)).toBeInTheDocument());
    expect(lost()).toBeInTheDocument();
    await deleteLine1(u);
    await waitFor(() => expect(screen.queryByText(LOST)).toBeNull());
    expect(screen.queryByText(LOST_BOLT)).toBeNull();
    expect(notes(await openApprove(u))).toEqual([UNSURE]);
    await close(u);
    await u.selectOptions(item(), E8.inventory_item.id);
    expect(quantity()).toHaveValue('2.5');
    expect(notes(await openApprove(u))).toEqual([UNSURE]);
  });

  it('two lost answers, then the second item is added after all and the order can’t be read: both are still named, as the second may be there twice', async () => {
    stubFetch([json(500, {}), json(500, {}), json(201, BOLTED), DOWN()]);
    const u = userEvent.setup();
    show({ canApprove: true });
    await chooseAndType(u, E8, '2.5');
    await u.click(addLine());
    await waitFor(() => expect(lost()).toBeInTheDocument());
    await u.selectOptions(item(), E7.inventory_item.id);
    await u.click(addLine());
    await waitFor(() => expect(screen.getByText(LOST_BOLT)).toBeInTheDocument());
    await u.click(addLine());
    await waitFor(() => expect(region()).toHaveTextContent(/^Line 3 added: BOLT-7\./));
    expect(screen.getByText(LOST_BOLT)).toBeInTheDocument();
    expect(lost()).toBeInTheDocument();
  });
});
