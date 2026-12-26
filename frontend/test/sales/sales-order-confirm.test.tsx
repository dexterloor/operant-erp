import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: nav.push, refresh: nav.refresh, replace: nav.replace }), usePathname: () => '/sales-orders/5a1b2c3d-0000-4000-8000-0000000000a1', useSearchParams: () => new URLSearchParams() }));
import { SalesOrderPage, type SalesOrderEdit, type SalesOrderPageProps } from '@/app/(app)/sales-orders/[id]/SalesOrderPage';
import { COULD_NOT_REACH, NOT_CONFIRMED, REFUSED_WITHOUT_MESSAGE, WENT_WRONG } from '@/copy/headings';
import { ADD_SALES_LINE, CANCEL_SALES_ORDER, CONFIRM_SALES_ORDER, EDIT_SALES_LINE, SALES_ORDER_LINES, SALES_ORDER_PAGE } from '@/copy/sales';
import type { SalesOrder, SalesOrderLine } from '@/lib/api/sales';
import type { OrderLinesLoad } from '@/lib/sales/orders';
import { held, json, page, problem, refused, renderWired, stubFetch, textsOf, type Recorded, type Reply } from '../wired/harness';

// Sales S-5a — Confirm order on the sales order page (s5-fe-lead-design.md Revision 1 — FINAL F-1…F-4, F-6, F-7 tests 20–42,
// with its "Final-check fixes applied" A-1…A-7, A-11…A-13 and §D; s5-ux-copy.md Revision 1 — FINAL F-2…F-5 with its final-check
// fixes). The page is the real `SalesOrderPage` with the new `components/sales/ConfirmSalesOrderDialog`; Confirm goes through
// the REAL `lib/sales/wired.ts` `salesOrderConfirm`, the loaders and the browser transport, over a stubbed fetch. The rules
// (`sales_order.status_transition_is_legal`, `sales_order.is_archived`, `sales_order.has_a_live_line`,
// `sales_order.customer_is_live`) and contention are `SalesOrder::confirm()` / `SalesOrderConfirmation.php`'s. Each test names
// its plant.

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
const MAIN_ID = 'c1b2c3d4-0000-4000-8000-0000000000d1';
const NORTH_ID = 'c1b2c3d4-0000-4000-8000-0000000000d2';
const NW_ID = 'c1b2c3d4-0000-4000-8000-0000000000c1';
const ACME_ID = 'c1b2c3d4-0000-4000-8000-0000000000c2';

const order = (over: Partial<SalesOrder> = {}): SalesOrder => ({
  id: ORDER,
  order_number: 'SO-000123',
  status: 'draft',
  customer: { id: NW_ID, code: 'NW', name: 'Northwind' },
  warehouse: { id: MAIN_ID, name: 'Main warehouse' },
  currency_code: 'GBP',
  total_amount: '200.0000',
  ordered_at: null,
  created_by: { id: 'e1b2c3d4-0000-4000-8000-0000000000ff', display_name: 'Sam Rep' },
  ship_to_line: '1 High Street',
  ship_to_city: 'Leeds',
  ship_to_postal_code: 'LS1 1AA',
  ship_to_country_code: 'GB',
  archived_at: null,
  version: 1,
  ...over,
});
const DRAFT = order();
const CONFIRMED = order({ status: 'confirmed', ordered_at: '2026-03-05T09:00:00Z' });
const PARTLY = order({ status: 'partially_fulfilled', ordered_at: '2026-03-05T09:00:00Z' });
const FULFILLED = order({ status: 'fulfilled', ordered_at: '2026-03-05T09:00:00Z' });
const CANCELLED = order({ status: 'cancelled', ordered_at: '2026-03-05T09:00:00Z' });
const DELETED = order({ archived_at: '2026-03-04T11:00:00Z' });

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
const OK: OrderLinesLoad = { kind: 'ok', lines: LINES, orderVersion: 1 };
const linesReply = (ls: SalesOrderLine[] = LINES) => json(200, { items: ls, next_cursor: null, previous_cursor: null });
const CHOICE_C = { id: ITEM_C, sku: 'SKU-C', name: 'Crates', unit_of_measure_code: 'BOX', supplier: null, holds_stock: true, reorder_point: null, reorder_quantity: null, archived_at: null };
const ITEMS = () => json(200, page([CHOICE_C]));
const lost: Reply = () => {
  throw new TypeError('Failed to fetch');
};
const EDIT: SalesOrderEdit = {
  warehouses: { kind: 'ok', warehouses: [{ id: MAIN_ID, code: 'MAIN', name: 'Main warehouse' }, { id: NORTH_ID, code: 'NTH', name: 'North' }] },
  addresses: { kind: 'ok', addresses: [{ id: '9d1e2f30-0000-4000-8000-00000000d001', kind: 'shipping', line: '1 High Street', city: 'Leeds', postal_code: 'LS1 1AA', country_code: 'GB' }] },
};

const ORDER_URL = `/bff/api/sales-orders/${ORDER}`;
const CONFIRM_URL = `${ORDER_URL}/confirmation`;
const LINES_URL = `${ORDER_URL}/lines`;
const STATUS_RULE = 'sales_order.status_transition_is_legal';
const ARCHIVED_RULE = 'sales_order.is_archived';
const NO_LINE_RULE = 'sales_order.has_a_live_line';
const CUSTOMER_RULE = 'sales_order.customer_is_live';
/** What a refusal may carry, never shown (B-8). The two status ones are the served sentences (`SalesOrder::CONFIRM_REFUSALS`): confirmed or further on, and cancelled. */
const STATUS_DECOY = 'This sales order has already been confirmed.';
const CANCELLED_DECOY = "This sales order has been cancelled, so it can't be confirmed.";
const ARCHIVED_DECOY = "This sales order is archived, so it can't be confirmed.";
const NO_LINE_DECOY = 'A sales_order with no live line cannot be confirmed.';
const CUSTOMER_DECOY = 'The customer of this sales_order is archived.';
const CONTENTION = 'Some of the same records were being changed at the same moment. Nothing was saved; try again.';
const DECOY_DETAIL = 'DECOY detail that must never be shown';

// UX F-3 keys 61, 61b, 61c, byte for byte (the copy test pins the members by reference).
const TITLE = 'Confirm SO-000123?';
const SUMMARY = 'Customer: NW — Northwind Ship to: 1 High Street, Leeds LS1 1AA, GB Warehouse: Main warehouse Total: 200.00 GBP';
const BODY =
  "Once it's confirmed it can't be changed or deleted; until it's fully shipped it can still be cancelled. Its customer, address, warehouse, lines and prices can no longer be changed on it. " +
  "It then waits to be picked and shipped. Confirming doesn't set any stock aside for it: another order shipped first can use the same stock, and if there isn't enough when this one is shipped, the shipment is refused. " +
  "You're recorded as the person who confirmed it. The app doesn't tell the customer: let them know yourself.";
const UNADDED = "The new line you started isn't on this order yet. To include it, go back and press Add line first.";
const UNADDED_INTERRUPTED = "We can't tell whether your new line was added. To be sure it's on this order, go back and press Add line again first: it won't be added twice.";
const UNSAVED_HEADER = 'Save or undo your changes to Customer, Ship to or Warehouse before confirming.';
const UNSAVED_HIDDEN = "Your changes to the lines aren't saved, and the lines couldn't be loaded. Press Retry under Lines, then save or undo your changes before confirming.";
const UNSAVED_LINES = 'Save or undo your changes to the lines before confirming.';
const AFTER = "SO-000123 is confirmed: its lines and prices are now fixed. It's waiting to be picked and shipped from Main warehouse.";
const AFTER_NORTH = "SO-000123 is confirmed: its lines and prices are now fixed. It's waiting to be picked and shipped from North.";
// Moved on purpose (Wed 23 Dec 2026): a repeat press after a lost answer no longer claims the confirmation as this person's own.
const BY_EITHER = 'Your earlier press may have done it, or someone else did.';
const FOUND = `SO-000123 is confirmed. ${BY_EITHER}`;
const FOUND_PARTLY = `SO-000123 is confirmed, and it's now partly shipped. ${BY_EITHER}`;
const FOUND_CANCELLED = "SO-000123 was confirmed, and it's now cancelled. Your earlier press may have confirmed it, or someone else did.";
const STILL_UNKNOWN = "We can't tell whether SO-000123 was confirmed.";
const FOUND_CHANGED = 'SO-000123 is confirmed. It was changed after you read it and before it was confirmed, so check it.';
const ALREADY = 'SO-000123 had already been confirmed, so this press changed nothing.';
const CANCELLED_MEANWHILE = "SO-000123 was cancelled meanwhile, so it can't be confirmed.";
const DELETED_MEANWHILE = "SO-000123 has been deleted, so it can't be confirmed.";
const NO_LINES = "SO-000123 has no lines, so it can't be confirmed. Add at least one line under Lines, then confirm it.";
const NO_LINES_PASSIVE = "SO-000123 has no lines, so it can't be confirmed until a line is added.";
// Moved at S-6b (s6-ux-copy.md key 61b): the S-6 form names deleting, which ships there.
const CUSTOMER_DELETED = "SO-000123 can't be confirmed, because its customer has been deleted. It can be confirmed once another customer is chosen for it or the customer is restored, or it can be deleted.";
const INTERRUPTED = "We can't tell whether SO-000123 was confirmed. Press Confirm order to try again.";
const CHANGED = "SO-000123 changed since this page was loaded, so this wasn't done. Reload the page to see where it stands.";

const show = (over: Partial<SalesOrderPageProps> = {}) =>
  renderWired(<SalesOrderPage order={DRAFT} lines={OK} fulfilAccess={null} viewerId={VIEWER} canOpenCustomer={false} canOpenWarehouse={false} canReadLines canAddLine canEditLine canConfirm {...over} />);
/** The page with the header editor too. */
const showEditor = (over: Partial<SalesOrderPageProps> = {}) => show({ canEdit: true, edit: EDIT, ...over });

const region = () => screen.getByRole('heading', { level: 1 }).closest('section')!.querySelector<HTMLElement>(':scope > [role="status"]')!;
const dialog = () => screen.getByRole('dialog');
const confirmOrder = () => screen.getByRole('button', { name: CONFIRM_SALES_ORDER.action });
const noConfirmOrder = () => screen.queryByRole('button', { name: CONFIRM_SALES_ORDER.action });
const inDialog = (name: string) => within(dialog()).getByRole('button', { name });
const dialogButtons = () => within(dialog()).getAllByRole('button').map((b) => b.textContent);
const h1 = () => screen.getByRole('heading', { level: 1 });
const chip = (label: string) => screen.queryByText(label, { selector: 'span' });
const pathOf = (c: Recorded) => new URL(c.url, 'http://localhost').pathname;
const requests = (calls: Recorded[]) => calls.map((c) => `${c.method} ${pathOf(c)}`);
const qty = (n: number) => screen.getByRole('textbox', { name: EDIT_SALES_LINE.quantityName(n) });
const price = (n: number) => screen.getByRole('textbox', { name: EDIT_SALES_LINE.unitPriceName(n) });
const saveLine = (n: number) => screen.getByRole('button', { name: EDIT_SALES_LINE.saveName(n) });
const addQty = () => screen.getByRole('textbox', { name: ADD_SALES_LINE.quantityName });
const addPrice = () => screen.getByRole('textbox', { name: ADD_SALES_LINE.unitPriceName });
const addButton = () => screen.getByRole('button', { name: ADD_SALES_LINE.submit });
const warehouseSelect = () => screen.getByRole('combobox', { name: 'Warehouse' });
const headerSave = () => screen.getByRole('button', { name: SALES_ORDER_PAGE.save });
/** Confirm order is shown, pressable, with no reason. */
const available = () => {
  expect(confirmOrder()).not.toHaveAttribute('aria-disabled');
  expect(confirmOrder()).not.toHaveAccessibleDescription();
};
/** Confirm order is shown, unavailable, with `reason` as its visible description. */
const unavailableWith = (reason: string) => {
  expect(confirmOrder()).toHaveAttribute('aria-disabled', 'true');
  expect(confirmOrder()).toHaveAccessibleDescription(reason);
};

/** Opens the dialog and presses its Confirm order. */
async function confirmIt(u: ReturnType<typeof userEvent.setup>) {
  await u.click(confirmOrder());
  await u.click(inDialog(CONFIRM_SALES_ORDER.confirm));
}
/** Waits for a refusal inside the dialog: its heading takes focus. */
async function refusedWith(heading: string) {
  await waitFor(() => expect(within(dialog()).getByText(heading)).toHaveFocus());
}
/** Chooses SKU-C in the Add row (the item dialog's first read answered by the queue). */
async function chooseC(u: ReturnType<typeof userEvent.setup>) {
  await u.click(screen.getByRole('button', { name: ADD_SALES_LINE.chooseItemName }));
  await u.click(within(await screen.findByRole('dialog', { name: 'Choose an item' })).getByRole('button', { name: 'Choose SKU-C' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Choose an item' })).toBeNull());
}

describe('S-5a — where Confirm order is offered (T-3)', () => {
  // T-3. Plant: drop `liveDraft` from the button's condition → red on the confirmed reading.
  it('T-3 — on a live draft to a ConfirmSalesOrder holder only: never without the flag, on a deleted draft, a confirmed, partly shipped, fully shipped or cancelled order', () => {
    const a = show({ canConfirm: false });
    expect(noConfirmOrder()).toBeNull();
    a.unmount();
    for (const o of [DELETED, CONFIRMED, PARTLY, FULFILLED, CANCELLED]) {
      const { unmount } = show({ order: o, lines: o.archived_at === null ? OK : null });
      expect(noConfirmOrder(), `${o.status} ${o.archived_at}`).toBeNull();
      unmount();
    }
    show();
    available();
  });

  it('Confirm order comes before Cancel order in the header; a draft offers no Cancel order (H-2)', () => {
    show({ canCancel: true });
    expect(screen.queryByRole('button', { name: CANCEL_SALES_ORDER.action })).toBeNull();
    expect(confirmOrder()).toBeInTheDocument();
  });

  it('the draft note is its S-6 form (key 41; moved at S-6b)', () => {
    show();
    expect(screen.getByText("This is a draft. It can be changed or deleted until it's confirmed.")).toBeInTheDocument();
  });
});

describe('S-5a — what makes Confirm order unavailable (T-6, T-7, T-8, T-8b, T-10)', () => {
  // T-6. Plant: drop `headerDirty` from the reason chain → red.
  it('T-6 — a changed header field: Confirm order aria-disabled with "unsavedHeader"; pressing sends nothing; undo makes it available', async () => {
    const calls = stubFetch([]);
    const u = userEvent.setup();
    showEditor();
    available();
    await u.selectOptions(warehouseSelect(), NORTH_ID);
    unavailableWith(UNSAVED_HEADER);
    await u.click(confirmOrder());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls).toEqual([]);
    await u.selectOptions(warehouseSelect(), MAIN_ID);
    available();
  });

  // T-7. Plant: `EditSalesLineRow` never reports `false` → red (undo leaves it unavailable).
  it('T-7 — typed line text: "unsavedLines"; undo makes it available', async () => {
    stubFetch([]);
    const u = userEvent.setup();
    show();
    await u.clear(qty(1));
    await u.type(qty(1), '7');
    unavailableWith(UNSAVED_LINES);
    await u.clear(qty(1));
    await u.type(qty(1), '5');
    available();
  });

  // T-8 (A-7). Plant: drop `linesHiddenDirty` from the chain → red (Confirm available: the rows that reported are gone).
  it('T-8 — typed line text, then a lines read that fails: "unsavedLinesHidden"', async () => {
    // A refused line Save re-reads the order and its lines; the lines read fails, so the rows (and their typed text) are hidden.
    stubFetch([refused('sales_order.is_editable_only_while_draft', 'x'), json(200, DRAFT), json(500, {})]);
    const u = userEvent.setup();
    show();
    await u.clear(price(2));
    await u.type(price(2), '33');
    await u.clear(qty(1));
    await u.type(qty(1), '7');
    await u.click(saveLine(1));
    await waitFor(() => expect(screen.getByText(SALES_ORDER_LINES.loadFailed)).toBeInTheDocument());
    expect(screen.queryByRole('textbox', { name: EDIT_SALES_LINE.unitPriceName(2) })).toBeNull();
    unavailableWith(UNSAVED_HIDDEN);
  });

  // T-8b (A-7). Plant: swap items 1 and 2 of the chain → red.
  it('T-8b — a changed header AND hidden typed line text: "unsavedHeader" wins', async () => {
    stubFetch([refused('sales_order.is_editable_only_while_draft', 'x'), json(200, DRAFT), json(500, {})]);
    const u = userEvent.setup();
    showEditor();
    await u.clear(price(2));
    await u.type(price(2), '33');
    await u.clear(qty(1));
    await u.type(qty(1), '7');
    await u.click(saveLine(1));
    await waitFor(() => expect(screen.getByText(SALES_ORDER_LINES.loadFailed)).toBeInTheDocument());
    unavailableWith(UNSAVED_HIDDEN);
    await u.selectOptions(warehouseSelect(), NORTH_ID);
    unavailableWith(UNSAVED_HEADER);
  });

  // T-10 (A-12). Plant: drop the row's unmount report → red (the gone row's flag stays set).
  it('T-10 — a dirty row whose line is gone from a later ok reading clears its flag', async () => {
    const north = order({ warehouse: { id: NORTH_ID, name: 'North' }, total_amount: '100.0000' });
    stubFetch([json(200, north), json(200, north), linesReply([line(1)])]);
    const u = userEvent.setup();
    showEditor();
    await u.clear(price(2));
    await u.type(price(2), '33');
    unavailableWith(UNSAVED_LINES);
    // A header Save (the header's own reason wins meanwhile) whose re-read no longer has line 2: its row unmounts.
    await u.selectOptions(warehouseSelect(), NORTH_ID);
    await u.click(headerSave());
    await waitFor(() => expect(document.body.textContent).toContain(SALES_ORDER_PAGE.saved('SO-000123')));
    expect(screen.queryByRole('textbox', { name: EDIT_SALES_LINE.unitPriceName(2) })).toBeNull();
    available();
  });
});

describe('S-5a — the Add line row warns, never blocks (T-9a, T-9b, T-9c, T-9d)', () => {
  // T-9a. Plants: the row never reports → red; route `addState` into `unavailableReason` → red.
  it('T-9a — an item chosen in Add line: Confirm order stays pressable; the description starts with "unaddedLine"; a clean row gives no note', async () => {
    stubFetch([ITEMS()]);
    const u = userEvent.setup();
    show();
    await u.click(confirmOrder());
    expect(dialog()).toHaveAccessibleDescription(`${SUMMARY} ${BODY}`);
    await u.click(inDialog(CONFIRM_SALES_ORDER.dismiss));
    await chooseC(u);
    available();
    await u.click(confirmOrder());
    expect(dialog()).toHaveAccessibleDescription(`${UNADDED} ${SUMMARY} ${BODY}`);
    await u.click(inDialog(CONFIRM_SALES_ORDER.dismiss));
    // A typed box alone counts too.
    await u.type(addQty(), '2');
    await u.click(confirmOrder());
    expect(dialog()).toHaveAccessibleDescription(`${UNADDED} ${SUMMARY} ${BODY}`);
  });

  // T-9b. Plant: collapse 'interrupted' into 'entries' → red.
  it('T-9b — an interrupted Add: "unaddedLineInterrupted", not "unaddedLine"', async () => {
    stubFetch([ITEMS(), lost]);
    const u = userEvent.setup();
    show();
    await chooseC(u);
    await u.type(addQty(), '2');
    await u.type(addPrice(), '3');
    await u.click(addButton());
    await waitFor(() => expect(screen.getByText(COULD_NOT_REACH)).toBeInTheDocument());
    available();
    await u.click(confirmOrder());
    expect(dialog()).toHaveAccessibleDescription(`${UNADDED_INTERRUPTED} ${SUMMARY} ${BODY}`);
  });

  // T-9c (A-4). Plant: drop the row's earlier-added flag → red (the entries still in the row give "unaddedLine").
  it('T-9c — after an earlier-added answer the dialog has neither note; then one box changed → "unaddedLine"', async () => {
    stubFetch([
      ITEMS(),
      lost,
      // The repeat with the held key: a conflict (the lost press had landed), then the re-read shows the line it added.
      problem(409, 'idempotency-key-conflict', { detail: 'This Idempotency-Key was already used with a different request.' }),
      json(200, order({ total_amount: '227.0000' })),
      linesReply([...LINES, line(3, { quantity: '9.000000', unit_price: '3.0000' })]),
    ]);
    const u = userEvent.setup();
    show();
    await chooseC(u);
    await u.type(addQty(), '2');
    await u.type(addPrice(), '3');
    await u.click(addButton());
    await waitFor(() => expect(screen.getByText(COULD_NOT_REACH)).toBeInTheDocument());
    await u.click(addButton());
    await waitFor(() => expect(document.body.textContent).toContain(ADD_SALES_LINE.earlierAdded));
    await u.click(confirmOrder());
    expect(dialog()).toHaveAccessibleDescription(`${SUMMARY.replace('200.00', '227.00')} ${BODY}`);
    await u.click(inDialog(CONFIRM_SALES_ORDER.dismiss));
    await u.type(addQty(), '1');
    await u.click(confirmOrder());
    expect(dialog()).toHaveAccessibleDescription(`${UNADDED} ${SUMMARY.replace('200.00', '227.00')} ${BODY}`);
  });

  // T-9d (A-5). Plant: derive the state from the banner's visibility → red.
  it('T-9d — an interrupted Add whose banner a later lines commit hides still gives "unaddedLineInterrupted"', async () => {
    const north = order({ warehouse: { id: NORTH_ID, name: 'North' } });
    stubFetch([ITEMS(), lost, json(200, north), json(200, north), linesReply()]);
    const u = userEvent.setup();
    showEditor();
    await chooseC(u);
    await u.type(addQty(), '2');
    await u.type(addPrice(), '3');
    await u.click(addButton());
    await waitFor(() => expect(screen.getByText(COULD_NOT_REACH)).toBeInTheDocument());
    // A header Save commits a new lines reading: the Add row's banner (keyed to the reading it came from) is hidden.
    await u.selectOptions(warehouseSelect(), NORTH_ID);
    await u.click(headerSave());
    await waitFor(() => expect(document.body.textContent).toContain(SALES_ORDER_PAGE.saved('SO-000123')));
    expect(screen.queryByText(COULD_NOT_REACH)).toBeNull();
    await u.click(confirmOrder());
    expect(dialog()).toHaveAccessibleDescription(`${UNADDED_INTERRUPTED} ${SUMMARY.replace('Warehouse: Main warehouse', 'Warehouse: North')} ${BODY}`);
  });
});

describe('S-5a — the dialog (keys 61, 61b, 61c; F-6)', () => {
  it('"Confirm {number}?", the four summary lines then the three body paragraphs; focus on Go back; Go back sends nothing', async () => {
    const calls = stubFetch([]);
    const u = userEvent.setup();
    show();
    await u.click(confirmOrder());
    expect(within(dialog()).getByRole('heading', { name: TITLE })).toBeInTheDocument();
    expect(dialog()).toHaveAccessibleDescription(`${SUMMARY} ${BODY}`);
    expect(dialogButtons()).toEqual(['Go back', 'Confirm order']);
    await waitFor(() => expect(inDialog('Go back')).toHaveFocus());
    expect(within(dialog()).queryByRole('textbox')).toBeNull();
    await u.click(inDialog('Go back'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls).toEqual([]);
    expect(confirmOrder()).toHaveFocus();
  });

  // T-11, Confirm half. Plant: drop the `headerSaving` check in `openConfirm` → red.
  it('T-11 — Confirm order opens nothing while a header Save is in flight, and opens after it settles', async () => {
    const save = held();
    const north = order({ warehouse: { id: NORTH_ID, name: 'North' } });
    stubFetch([save.reply, json(200, north), linesReply()]);
    const u = userEvent.setup();
    showEditor();
    await u.selectOptions(warehouseSelect(), NORTH_ID);
    await u.click(headerSave());
    // The editor is clean while its Save is in flight (it reports dirty only when not busy), so the button is pressable.
    await waitFor(() => expect(confirmOrder()).not.toHaveAttribute('aria-disabled'));
    await u.click(confirmOrder());
    expect(screen.queryByRole('dialog')).toBeNull();
    await act(async () => save.release(json(200, north)));
    await waitFor(() => expect(document.body.textContent).toContain(SALES_ORDER_PAGE.saved('SO-000123')));
    await u.click(confirmOrder());
    expect(dialog()).toBeInTheDocument();
  });

  // T-11, Cancel half (the half A-12 left unbuilt; s5b-commit-red.md L-2). The order's reading flips to confirmed while a
  // header Save is in flight: a key-45 Retry pressed mid-Save answers confirmed, so Cancel order shows before the Save has
  // settled. Plant: drop the `headerSaving` check in `openCancel` → red.
  it('T-11 — Cancel order opens nothing while a header Save is in flight, and opens after it settles', async () => {
    const save = held();
    const calls = stubFetch([
      // A dismissed refusal whose re-read fails gives key 45.
      refused('sales_order.something_else', 'x'),
      problem(503, 'x'),
      // The header Save, held.
      save.reply,
      // Key 45's Retry: the order now reads confirmed, with its lines.
      json(200, CONFIRMED),
      linesReply(),
      // The Save's answer once released: refused as no longer a draft, then its re-read with the lines.
      json(200, CONFIRMED),
      linesReply(),
    ]);
    const u = userEvent.setup();
    showEditor({ canCancel: true });
    await confirmIt(u);
    await refusedWith(NOT_CONFIRMED);
    await u.click(inDialog('Go back'));
    await waitFor(() => expect(screen.getByText(SALES_ORDER_PAGE.rereadFailed)).toBeInTheDocument());
    await u.selectOptions(warehouseSelect(), NORTH_ID);
    await u.click(headerSave());
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(chip('Confirmed')).toBeInTheDocument());
    const cancelOrder = () => screen.getByRole('button', { name: CANCEL_SALES_ORDER.action });
    await u.click(cancelOrder());
    expect(screen.queryByRole('dialog')).toBeNull();
    await act(async () => save.release(refused('sales_order.is_editable_only_while_draft', 'x')));
    // The Save settles once its re-read (order and lines: the last two of the seven requests) has been answered.
    await waitFor(() => expect(calls).toHaveLength(7));
    await act(async () => new Promise((r) => setTimeout(r, 0)));
    await u.click(cancelOrder());
    expect(dialog()).toHaveAccessibleName(CANCEL_SALES_ORDER.title('SO-000123'));
    expect(requests(calls)).toEqual([`POST ${CONFIRM_URL}`, `GET ${ORDER_URL}`, `PATCH ${ORDER_URL}`, `GET ${ORDER_URL}`, `GET ${LINES_URL}`, `GET ${ORDER_URL}`, `GET ${LINES_URL}`]);
  });

  it('T-11 — Confirm order opens nothing while a line write is in flight', async () => {
    const write = held();
    stubFetch([write.reply, json(200, DRAFT), linesReply([line(1, { quantity: '7.000000' }), line(2)])]);
    const u = userEvent.setup();
    show();
    await u.clear(qty(1));
    await u.type(qty(1), '7');
    await u.click(saveLine(1));
    await waitFor(() => expect(confirmOrder()).not.toHaveAttribute('aria-disabled'));
    await u.click(confirmOrder());
    expect(screen.queryByRole('dialog')).toBeNull();
    await act(async () => write.release(json(200, line(1, { quantity: '7.000000' }))));
    await waitFor(() => expect(document.body.textContent).toContain(EDIT_SALES_LINE.saved(1)));
    await u.click(confirmOrder());
    expect(dialog()).toBeInTheDocument();
  });
});

describe('S-5a — what is sent (T-21a)', () => {
  // T-21a. Plant (M8b form): the generated entry says an Idempotency-Key is required → the transport refuses to send → red.
  // BK-66 moved it on purpose: the version that was read is sent (sales-order-confirm-version.test.tsx); nothing else is.
  it('T-21a — POST /confirmation with the version alone and no Idempotency-Key', async () => {
    const calls = stubFetch([json(200, CONFIRMED), json(200, CONFIRMED), linesReply()]);
    const u = userEvent.setup();
    show();
    await confirmIt(u);
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    expect(calls[0]!.method).toBe('POST');
    expect(pathOf(calls[0]!)).toBe(CONFIRM_URL);
    expect(calls[0]!.body).toBe('{"expected_version":1}');
    expect(calls[0]!.headers.get('idempotency-key')).toBeNull();
  });
});

describe('S-5a — a 200 (T-12, T-13, T-14, T-15)', () => {
  // T-12. Plant: the cut reads the deleted lines (calls `loadDeletedSalesOrderLines`) → red (request list).
  it('T-12 — closes; focus h1; "after" with the warehouse; editor, Add row, line actions and Deleted lines gone; six columns; no deleted-lines request', async () => {
    const calls = stubFetch([json(200, CONFIRMED), json(200, CONFIRMED), linesReply()]);
    const u = userEvent.setup();
    showEditor({ canDeleteLine: true, canRestoreLine: true, deletedLines: { kind: 'ok', lines: [line(3, { archived_at: '2026-03-04T10:00:00Z' })] } });
    expect(screen.getByRole('region', { name: SALES_ORDER_LINES.deletedLines })).toBeInTheDocument();
    const spoken = textsOf(region());
    await confirmIt(u);
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    spoken.stop();
    expect(requests(calls)).toEqual([`POST ${CONFIRM_URL}`, `GET ${ORDER_URL}`, `GET ${LINES_URL}`]);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(h1()).toHaveFocus();
    expect(chip('Confirmed')).toBeInTheDocument();
    expect(noConfirmOrder()).toBeNull();
    expect(screen.queryByRole('combobox', { name: 'Warehouse' })).toBeNull();
    expect(screen.queryByRole('row', { name: ADD_SALES_LINE.rowName })).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('region', { name: SALES_ORDER_LINES.deletedLines })).toBeNull();
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Line', 'Item', 'Ordered', 'Shipped so far', 'Still to ship', 'Unit price (GBP)']);
    expect(screen.getByText(SALES_ORDER_PAGE.confirmedNote)).toBeInTheDocument();
    expect(spoken.texts.filter((t) => t !== '')).toEqual([AFTER]);
    expect(nav.refresh).not.toHaveBeenCalled();
  });

  // T-12 (A-6). Plant: render the Ship link from the first reading's status → red.
  it('T-12 (A-6) — a draft page given Ship access shows Ship after the Confirm 200', async () => {
    stubFetch([json(200, CONFIRMED), json(200, CONFIRMED), linesReply()]);
    const u = userEvent.setup();
    show({ fulfilAccess: 'ship' });
    expect(screen.queryByRole('link', { name: 'Ship' })).toBeNull();
    await confirmIt(u);
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    expect(screen.getByRole('link', { name: 'Ship' })).toHaveAttribute('href', `/sales-orders/${ORDER}/fulfil`);
  });

  // T-13. Plant: keep the committed lines when the order re-read fails → red.
  it('T-13 — the order re-read fails: the 200 body with a lines read for it; "after" still spoken; key 45 offers Retry', async () => {
    const calls = stubFetch([json(200, CONFIRMED), problem(503, 'x'), linesReply()]);
    const u = userEvent.setup();
    show();
    await confirmIt(u);
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    await waitFor(() => expect(screen.getByText(SALES_ORDER_PAGE.rereadFailed)).toBeInTheDocument());
    expect(requests(calls)).toEqual([`POST ${CONFIRM_URL}`, `GET ${ORDER_URL}`, `GET ${LINES_URL}`]);
    expect(chip('Confirmed')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('T-13 — the order re-read and the lines read both fail: the lines failure with its Retry; no old row', async () => {
    const calls = stubFetch([json(200, CONFIRMED), problem(503, 'x'), problem(503, 'x')]);
    const u = userEvent.setup();
    show();
    await confirmIt(u);
    await waitFor(() => expect(screen.getByText(SALES_ORDER_LINES.loadFailed)).toBeInTheDocument());
    expect(requests(calls)).toEqual([`POST ${CONFIRM_URL}`, `GET ${ORDER_URL}`, `GET ${LINES_URL}`]);
    expect(screen.queryAllByRole('row')).toEqual([]);
    expect(chip('Confirmed')).toBeInTheDocument();
  });

  // T-14. Plant: commit the cut's reading under a stamp taken when the dialog opened (before the Retry's) → red.
  it('T-14 — a key-45 Retry pressed before the dialog, answering a draft reading after Confirm’s re-read, is dropped', async () => {
    const retryOrder = held();
    stubFetch([
      // A dismissed refusal whose re-read fails gives key 45.
      refused('sales_order.something_else', 'x'),
      problem(503, 'x'),
      // Key 45's Retry: its order read held.
      retryOrder.reply,
      // Confirm, then its re-read.
      json(200, CONFIRMED),
      json(200, CONFIRMED),
      linesReply(),
      // The Retry's lines read, sent once its order read is released.
      linesReply(),
    ]);
    const u = userEvent.setup();
    show();
    await confirmIt(u);
    await refusedWith(NOT_CONFIRMED);
    await u.click(inDialog('Go back'));
    await waitFor(() => expect(screen.getByText(SALES_ORDER_PAGE.rereadFailed)).toBeInTheDocument());
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await confirmIt(u);
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    expect(chip('Confirmed')).toBeInTheDocument();
    await act(async () => retryOrder.release(json(200, DRAFT)));
    await new Promise((r) => setTimeout(r, 20));
    expect(chip('Confirmed')).toBeInTheDocument();
    expect(noConfirmOrder()).toBeNull();
  });

  // T-15 (A-12, A-13). Plants: compare with the re-read (stubbed equal to the open snapshot) → red; show both separate notes
  // when customer and ship-to differ → red; compare `warehouse.name` → red on the rename case.
  it('T-15 — 61c from the 200 body against the order as opened: customer + ship-to → only the combined note; then total; then warehouse', async () => {
    const body = order({
      status: 'confirmed',
      ordered_at: '2026-03-05T09:00:00Z',
      customer: { id: ACME_ID, code: 'AC', name: 'Acme' },
      ship_to_line: '9 Dock Road',
      ship_to_city: 'Hull',
      ship_to_postal_code: 'HU1 1AA',
      warehouse: { id: NORTH_ID, name: 'North' },
      total_amount: '260.0000',
    });
    // The re-read equals the order as opened (only its status moved): the notes must come from the body.
    stubFetch([json(200, body), json(200, CONFIRMED), linesReply()]);
    const u = userEvent.setup();
    show();
    await confirmIt(u);
    await waitFor(() => expect(region()).toHaveTextContent(AFTER_NORTH));
    expect(region().textContent).toBe(
      `${AFTER_NORTH} It was confirmed for AC — Acme, to ship to 9 Dock Road, Hull HU1 1AA, GB: its customer changed after this page last read it. It was confirmed with a total of 260.00 GBP: its lines changed after this page last read them. It was confirmed to ship from North: its warehouse changed after this page last read it.`,
    );
  });

  it('T-15 — the ship-to alone, and a renamed warehouse (same id): only "shipToChanged"', async () => {
    const body = order({ status: 'confirmed', ordered_at: '2026-03-05T09:00:00Z', ship_to_postal_code: 'LS2 2BB', warehouse: { id: MAIN_ID, name: 'Main warehouse (renamed)' } });
    stubFetch([json(200, body), json(200, CONFIRMED), linesReply()]);
    const u = userEvent.setup();
    show();
    await confirmIt(u);
    await waitFor(() => expect(region()).toHaveTextContent('Main warehouse (renamed)'));
    expect(region().textContent).toBe(
      "SO-000123 is confirmed: its lines and prices are now fixed. It's waiting to be picked and shipped from Main warehouse (renamed). It was confirmed to ship to 1 High Street, Leeds LS2 2BB, GB: its address changed after this page last read it.",
    );
  });

  it('T-15 — the customer alone: "customerChanged"; nothing differing: "after" alone', async () => {
    const body = order({ status: 'confirmed', ordered_at: '2026-03-05T09:00:00Z', customer: { id: ACME_ID, code: 'AC', name: 'Acme' } });
    stubFetch([json(200, body), json(200, CONFIRMED), linesReply()]);
    const u = userEvent.setup();
    const a = show();
    await confirmIt(u);
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    expect(region().textContent).toBe(`${AFTER} It was confirmed for AC — Acme: its customer changed after this page last read it.`);
    a.unmount();
    vi.unstubAllGlobals();
    stubFetch([json(200, CONFIRMED), json(200, CONFIRMED), linesReply()]);
    show();
    await confirmIt(u);
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    expect(region().textContent).toBe(AFTER);
  });
});

describe('S-5a — the status guard, the archived rule and the two preconditions (T-16, T-17, A-1 Confirm rows)', () => {
  // T-16. Plant: target = status 'confirmed' only → red on the partly shipped reading.
  it('T-16 — status 409, re-read confirmed or partly shipped, no earlier lost answer: "alreadyConfirmed", final (Go back only); the page shows the re-read', async () => {
    for (const reading of [CONFIRMED, PARTLY]) {
      stubFetch([refused(STATUS_RULE, STATUS_DECOY), json(200, reading), linesReply()]);
      const u = userEvent.setup();
      const { unmount } = show();
      await confirmIt(u);
      await refusedWith(NOT_CONFIRMED);
      expect(dialog()).toHaveTextContent(ALREADY);
      expect(dialogButtons()).toEqual(['Go back']);
      expect(document.body.textContent).not.toContain(STATUS_DECOY);
      expect(document.body.textContent).not.toContain('sales_order');
      unmount();
      vi.unstubAllGlobals();
    }
  });

  it('T-16 — status 409, re-read cancelled: "cancelledMeanwhile", final; archived: "deletedMeanwhile", final; re-read failed: "changedSinceLoaded", final', async () => {
    const cases: [string, Response[], string][] = [
      [CANCELLED_DECOY, [json(200, CANCELLED), linesReply()], CANCELLED_MEANWHILE],
      [STATUS_DECOY, [json(200, DELETED)], DELETED_MEANWHILE],
      [STATUS_DECOY, [problem(503, 'x')], CHANGED],
    ];
    for (const [served, replies, sentence] of cases) {
      stubFetch([refused(STATUS_RULE, served), ...replies]);
      const u = userEvent.setup();
      const { unmount } = show();
      await confirmIt(u);
      await refusedWith(NOT_CONFIRMED);
      expect(dialog()).toHaveTextContent(sentence);
      expect(dialogButtons()).toEqual(['Go back']);
      expect(document.body.textContent).not.toContain(served);
      expect(document.body.textContent).not.toContain('sales_order');
      unmount();
      vi.unstubAllGlobals();
    }
  });

  // T-16 (A-1 row 6). Plant: map a live draft re-read to changedSinceLoaded → red.
  it('T-16 (A-1 row 6) — status 409, re-read still a draft: "refused without a message", NOT final', async () => {
    stubFetch([refused(STATUS_RULE, STATUS_DECOY), json(200, DRAFT), linesReply()]);
    const u = userEvent.setup();
    show();
    await confirmIt(u);
    await refusedWith(NOT_CONFIRMED);
    expect(dialog()).toHaveTextContent(REFUSED_WITHOUT_MESSAGE);
    expect(dialogButtons()).toEqual(['Go back', 'Confirm order']);
  });

  // A-1 rows 4–5. Plant: let the archived rule fall into the status-guard mapping → red on the live confirmed reading.
  it('A-1 rows 4–5 — the archived rule: a deleted re-read → "deletedMeanwhile"; a live re-read → "changedSinceLoaded"; both final', async () => {
    stubFetch([refused(ARCHIVED_RULE, ARCHIVED_DECOY), json(200, DELETED)]);
    const u = userEvent.setup();
    const a = show();
    await confirmIt(u);
    await refusedWith(NOT_CONFIRMED);
    expect(dialog()).toHaveTextContent(DELETED_MEANWHILE);
    expect(dialog()).not.toHaveTextContent(ARCHIVED_DECOY);
    expect(dialogButtons()).toEqual(['Go back']);
    a.unmount();
    vi.unstubAllGlobals();
    stubFetch([refused(ARCHIVED_RULE, ARCHIVED_DECOY), json(200, CONFIRMED), linesReply()]);
    show();
    await confirmIt(u);
    await refusedWith(NOT_CONFIRMED);
    expect(dialog()).toHaveTextContent(CHANGED);
    expect(dialog()).not.toHaveTextContent(ALREADY);
    expect(dialogButtons()).toEqual(['Go back']);
  });

  it('A-1 row 2 — status 409 whose re-read is fully shipped (any target reading is "already confirmed")', async () => {
    stubFetch([refused(STATUS_RULE, STATUS_DECOY), json(200, FULFILLED), linesReply()]);
    const u = userEvent.setup();
    show();
    await confirmIt(u);
    await refusedWith(NOT_CONFIRMED);
    expect(dialog()).toHaveTextContent(ALREADY);
  });

  // A-1 row 8. Plant: map the cut's last fallback to `source-status` → red (the dialog offers Confirm order again).
  it('A-1 row 8 — status 409 whose re-read is a status not named above: "changedSinceLoaded", final', async () => {
    stubFetch([refused(STATUS_RULE, STATUS_DECOY), json(200, order({ status: 'on_hold' })), linesReply()]);
    const u = userEvent.setup();
    show();
    await confirmIt(u);
    await refusedWith(NOT_CONFIRMED);
    expect(dialog()).toHaveTextContent(CHANGED);
    expect(dialogButtons()).toEqual(['Go back']);
  });

  // T-17. Plant: always the active form → red on the no-Add-row case.
  it('T-17 — no live line: "noLines" with the Add row shown, final; no re-read in the cut; Go back re-reads', async () => {
    const calls = stubFetch([refused(NO_LINE_RULE, NO_LINE_DECOY), json(200, DRAFT), linesReply([])]);
    const u = userEvent.setup();
    show({ lines: { kind: 'ok', lines: [], orderVersion: 1 } });
    await confirmIt(u);
    await refusedWith(NOT_CONFIRMED);
    expect(dialog()).toHaveTextContent(NO_LINES);
    expect(dialog()).not.toHaveTextContent(NO_LINE_DECOY);
    expect(dialogButtons()).toEqual(['Go back']);
    expect(requests(calls)).toEqual([`POST ${CONFIRM_URL}`]);
    await u.click(inDialog('Go back'));
    await waitFor(() => expect(calls).toHaveLength(3));
    expect(requests(calls)).toEqual([`POST ${CONFIRM_URL}`, `GET ${ORDER_URL}`, `GET ${LINES_URL}`]);
  });

  it('T-17 — no live line, no Add row (canAddLine false): "noLinesPassive"', async () => {
    stubFetch([refused(NO_LINE_RULE, NO_LINE_DECOY)]);
    const u = userEvent.setup();
    show({ canAddLine: false, lines: { kind: 'ok', lines: [], orderVersion: 1 } });
    await confirmIt(u);
    await refusedWith(NOT_CONFIRMED);
    expect(dialog()).toHaveTextContent(NO_LINES_PASSIVE);
    expect(dialogButtons()).toEqual(['Go back']);
  });

  // T-32a. Plant: render `detail` (or the served message) for the customer rule → red.
  it('T-32a — the customer rule: "customerDeleted", final; neither the served words nor the detail shown', async () => {
    stubFetch([problem(409, 'business-rule-violated', { rule: CUSTOMER_RULE, message: CUSTOMER_DECOY, detail: DECOY_DETAIL })]);
    const u = userEvent.setup();
    show();
    await confirmIt(u);
    await refusedWith(NOT_CONFIRMED);
    expect(dialog()).toHaveTextContent(CUSTOMER_DELETED);
    expect(document.body.textContent).not.toContain(CUSTOMER_DECOY);
    expect(document.body.textContent).not.toContain(DECOY_DETAIL);
    expect(dialogButtons()).toEqual(['Go back']);
  });

  it('T-32a — every Confirm refusal with a decoy detail: never shown', async () => {
    for (const rule of [STATUS_RULE, ARCHIVED_RULE, NO_LINE_RULE, 'sales_order.something_else']) {
      stubFetch([problem(409, 'business-rule-violated', { rule, message: 'served words', detail: DECOY_DETAIL }), json(200, DRAFT), linesReply()]);
      const u = userEvent.setup();
      const { unmount } = show();
      await confirmIt(u);
      await refusedWith(NOT_CONFIRMED);
      expect(document.body.textContent, rule).not.toContain(DECOY_DETAIL);
      expect(document.body.textContent, rule).not.toContain('served words');
      unmount();
      vi.unstubAllGlobals();
    }
  });

  it('contention shows its served sentence, not final; an empty one says "refused without a message"; a 422 says nothing of its own', async () => {
    const calls = stubFetch([refused('transaction.contention', CONTENTION), refused('transaction.contention', ''), problem(422, 'validation-failed', { errors: [{ pointer: '/x', code: 'y', message: 'served 422 words' }] })]);
    const u = userEvent.setup();
    show();
    await confirmIt(u);
    await refusedWith(NOT_CONFIRMED);
    expect(dialog()).toHaveTextContent(CONTENTION);
    expect(dialogButtons()).toEqual(['Go back', 'Confirm order']);
    await u.click(inDialog('Confirm order'));
    await waitFor(() => expect(calls).toHaveLength(2));
    await refusedWith(NOT_CONFIRMED);
    expect(dialog()).toHaveTextContent(REFUSED_WITHOUT_MESSAGE);
    await u.click(inDialog('Confirm order'));
    await waitFor(() => expect(calls).toHaveLength(3));
    await refusedWith(NOT_CONFIRMED);
    expect(dialog()).toHaveTextContent(REFUSED_WITHOUT_MESSAGE);
    expect(dialog()).not.toHaveTextContent('served 422 words');
  });
});

describe('S-5a — a lost answer and the repeat press (T-18a, T-34a, A-2, A-3)', () => {
  // T-18a. Plant: re-read in the cut on `unreachable` → red (request count).
  it('T-18a — fetch fails: "We couldn’t reach the server." + interrupted; Confirm order stays; no re-read in the cut', async () => {
    const calls = stubFetch([lost]);
    const u = userEvent.setup();
    show();
    await confirmIt(u);
    await refusedWith(COULD_NOT_REACH);
    expect(dialog()).toHaveTextContent(INTERRUPTED);
    expect(dialogButtons()).toEqual(['Go back', 'Confirm order']);
    expect(calls).toHaveLength(1);
  });

  it('T-18a — a 5xx: "Something went wrong on our side." + interrupted; not final', async () => {
    const calls = stubFetch([problem(500, 'x')]);
    const u = userEvent.setup();
    show();
    await confirmIt(u);
    await refusedWith(WENT_WRONG);
    expect(dialog()).toHaveTextContent(INTERRUPTED);
    expect(dialogButtons()).toEqual(['Go back', 'Confirm order']);
    expect(calls).toHaveLength(1);
  });

  // T-34a. Plant: drop the repeat-press flag (treat every target re-read as success) → red on T-16's no-prior case.
  it('T-34a — a press after "interrupted", status 409 with re-read confirmed: closes, says it is confirmed and not by whom, focus h1, no banner', async () => {
    const calls = stubFetch([lost, refused(STATUS_RULE, STATUS_DECOY), json(200, CONFIRMED), linesReply()]);
    const u = userEvent.setup();
    show();
    await confirmIt(u);
    await refusedWith(COULD_NOT_REACH);
    await u.click(inDialog('Confirm order'));
    await waitFor(() => expect(region()).toHaveTextContent(FOUND));
    expect(region().textContent).toBe(FOUND);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(h1()).toHaveFocus();
    expect(screen.queryByText(ALREADY)).toBeNull();
    expect(chip('Confirmed')).toBeInTheDocument();
    expect(requests(calls)).toEqual([`POST ${CONFIRM_URL}`, `POST ${CONFIRM_URL}`, `GET ${ORDER_URL}`, `GET ${LINES_URL}`]);
  });

  // T-34a (A-2). Plant: say `confirmedNow` for every target reading → red. The lines are really shipped, and served in another
  // order: plants that compare what is still to ship, or by position → red.
  it('T-34a (A-2) — the success path with a partly shipped re-read: "confirmedMovedOn"', async () => {
    stubFetch([lost, refused(STATUS_RULE, STATUS_DECOY), json(200, PARTLY), linesReply([line(2, { quantity_fulfilled: '5.000000', quantity_outstanding: '0.000000' }), line(1, { quantity_fulfilled: '2.000000', quantity_outstanding: '3.000000' })])]);
    const u = userEvent.setup();
    show();
    await confirmIt(u);
    await refusedWith(COULD_NOT_REACH);
    await u.click(inDialog('Confirm order'));
    await waitFor(() => expect(region()).toHaveTextContent(FOUND_PARTLY));
    expect(region().textContent).toBe(FOUND_PARTLY);
  });

  // Plant: always answer a cancelled re-read with `cancelledMeanwhile` → red.
  it('T-34a — confirmed and then cancelled: says both, and not by whom; cancelled before it was ever confirmed: refused as before', async () => {
    stubFetch([lost, refused(STATUS_RULE, CANCELLED_DECOY), json(200, CANCELLED), linesReply()]);
    const u = userEvent.setup();
    const first = show();
    await confirmIt(u);
    await refusedWith(COULD_NOT_REACH);
    await u.click(inDialog('Confirm order'));
    await waitFor(() => expect(region().textContent).toBe(FOUND_CANCELLED));
    first.unmount();
    vi.unstubAllGlobals();
    stubFetch([lost, refused(STATUS_RULE, CANCELLED_DECOY), json(200, order({ status: 'cancelled' })), linesReply()]);
    show();
    await confirmIt(u);
    await refusedWith(COULD_NOT_REACH);
    await u.click(inDialog('Confirm order'));
    await refusedWith(NOT_CONFIRMED);
    expect(dialog()).toHaveTextContent(CANCELLED_MEANWHILE);
  });

  // Plant: clear the flag on every answer → red.
  it('T-34a — a busy or unreadable answer in between leaves the earlier press unknown, so the next one still says "is confirmed" and not by whom', async () => {
    const calls = stubFetch([lost, refused('transaction.contention', CONTENTION), refused(STATUS_RULE, STATUS_DECOY), problem(503, 'x'), refused(STATUS_RULE, STATUS_DECOY), json(200, CONFIRMED), linesReply()]);
    const u = userEvent.setup();
    show();
    await confirmIt(u);
    await refusedWith(COULD_NOT_REACH);
    await u.click(inDialog('Confirm order'));
    await refusedWith(STILL_UNKNOWN);
    expect(dialog()).toHaveTextContent('This press changed nothing: some of the same records were being changed at the same moment. Try again.');
    expect(dialog()).not.toHaveTextContent(NOT_CONFIRMED);
    expect(dialog()).not.toHaveTextContent('Nothing was saved');
    await u.click(inDialog('Confirm order'));
    // No longer a draft, and the order can't be read: nobody can say yet.
    await refusedWith(WENT_WRONG);
    expect(dialog()).toHaveTextContent(INTERRUPTED);
    await u.click(inDialog('Confirm order'));
    await waitFor(() => expect(region().textContent).toBe(FOUND));
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(4);
  });

  // T-34a (A-2). Plant: suppress the notes on the success path → red.
  it('T-34a (A-2) — the success path compares the re-read with the order as opened: a different warehouse → changed after it was read, and the earlier press is not offered as the reason', async () => {
    stubFetch([lost, refused(STATUS_RULE, STATUS_DECOY), json(200, order({ status: 'confirmed', ordered_at: '2026-03-05T09:00:00Z', warehouse: { id: NORTH_ID, name: 'North' } })), linesReply()]);
    const u = userEvent.setup();
    show();
    await confirmIt(u);
    await refusedWith(COULD_NOT_REACH);
    await u.click(inDialog('Confirm order'));
    await waitFor(() => expect(region()).toHaveTextContent(FOUND_CHANGED));
    expect(region().textContent).toBe(FOUND_CHANGED);
  });

  // Plant: keep NOT_CONFIRMED as the heading, or clear the flag on a 403 → red.
  it('T-34a — "not allowed", or a refusal that tells nothing, after a lost answer: says it can’t tell, never "Not confirmed"; the next press still knows', async () => {
    for (const [answer, reason] of [
      [problem(403, 'permission-denied'), 'This needs the Confirm sales orders permission'],
      [refused('sales_order.something_else', 'x'), 'This press was refused. Reload the page to see where the order stands.'],
    ] as const) {
      stubFetch([lost, answer, refused(STATUS_RULE, STATUS_DECOY), json(200, CONFIRMED), linesReply()]);
      const u = userEvent.setup();
      const { unmount } = show();
      await confirmIt(u);
      await refusedWith(COULD_NOT_REACH);
      await u.click(inDialog('Confirm order'));
      await refusedWith(STILL_UNKNOWN);
      expect(dialog()).toHaveTextContent(reason);
      expect(dialog()).not.toHaveTextContent(NOT_CONFIRMED);
      await u.click(inDialog('Confirm order'));
      await waitFor(() => expect(region().textContent).toBe(FOUND));
      unmount();
      vi.unstubAllGlobals();
    }
  });

  // Plant: count lines that can't be read as unchanged → red.
  it('T-34a — the lines can’t be read again: says so, and does not offer the earlier press', async () => {
    stubFetch([lost, refused(STATUS_RULE, STATUS_DECOY), json(200, CONFIRMED), problem(503, 'x')]);
    const u = userEvent.setup();
    show();
    await confirmIt(u);
    await refusedWith(COULD_NOT_REACH);
    await u.click(inDialog('Confirm order'));
    await waitFor(() => expect(region().textContent).toBe("SO-000123 is confirmed. Its lines couldn't be loaded again, so check them."));
  });

  // Plant: compare the order alone, not its lines → red.
  it('T-34a — someone else changed a line, at the same total, and confirmed it: says it was changed; with no version sent, both sentences', async () => {
    const swapped = linesReply([line(1, { quantity: '10.000000', quantity_outstanding: '10.000000', unit_price: '10.0000' }), line(2)]);
    const old: Partial<SalesOrder> = { ...DRAFT };
    delete old.version;
    for (const [opened, words] of [
      [DRAFT, FOUND_CHANGED],
      [old as SalesOrder, `SO-000123 is confirmed. ${BY_EITHER} It was changed after you read it and before it was confirmed, so check it.`],
    ] as const) {
      stubFetch([lost, refused(STATUS_RULE, STATUS_DECOY), json(200, CONFIRMED), swapped.clone()]);
      const u = userEvent.setup();
      const { unmount } = show({ order: opened });
      await confirmIt(u);
      await refusedWith(COULD_NOT_REACH);
      await u.click(inDialog('Confirm order'));
      await waitFor(() => expect(region().textContent).toBe(words));
      unmount();
      vi.unstubAllGlobals();
    }
  });

  // A-3 / §D. Plant: hold the flag in the dialog (lost with its unmount) → red.
  it('T-34a (A-3) — interrupted, then Go back whose re-read fails, then a reopened dialog: the repeat press still says it is confirmed', async () => {
    const calls = stubFetch([lost, problem(503, 'x'), refused(STATUS_RULE, STATUS_DECOY), json(200, CONFIRMED), linesReply()]);
    const u = userEvent.setup();
    show();
    await confirmIt(u);
    await refusedWith(COULD_NOT_REACH);
    await u.click(inDialog('Go back'));
    await waitFor(() => expect(screen.getByText(SALES_ORDER_PAGE.rereadFailed)).toBeInTheDocument());
    expect(screen.queryByRole('dialog')).toBeNull();
    await confirmIt(u);
    await waitFor(() => expect(region()).toHaveTextContent(FOUND));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(requests(calls)).toEqual([`POST ${CONFIRM_URL}`, `GET ${ORDER_URL}`, `POST ${CONFIRM_URL}`, `GET ${ORDER_URL}`, `GET ${LINES_URL}`]);
  });

  // A-3. Plant: never clear the flag on a commit → red.
  it('A-3 — interrupted, then Go back whose re-read shows the order still a draft: the flag clears, so a later confirmed re-read says "already confirmed"', async () => {
    const calls = stubFetch([lost, json(200, DRAFT), linesReply(), refused(STATUS_RULE, STATUS_DECOY), json(200, CONFIRMED), linesReply()]);
    const u = userEvent.setup();
    show();
    await confirmIt(u);
    await refusedWith(COULD_NOT_REACH);
    await u.click(inDialog('Go back'));
    await waitFor(() => expect(calls).toHaveLength(3));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await confirmIt(u);
    await refusedWith(NOT_CONFIRMED);
    expect(dialog()).toHaveTextContent(ALREADY);
    expect(dialogButtons()).toEqual(['Go back']);
  });
});

// FE-R50: Go back reads the order again, so it says what a repeat press would.
describe('S-5a — a lost answer, then Go back', () => {
  const settle = () => act(() => new Promise((r) => setTimeout(r, 30)));

  it.each([
    ['confirmed', CONFIRMED, LINES, FOUND],
    ['partly shipped', PARTLY, LINES, FOUND_PARTLY],
    ['confirmed and since cancelled', CANCELLED, LINES, FOUND_CANCELLED],
    ['confirmed with another quantity on a line than the one read', CONFIRMED, [line(1, { quantity: '10.000000', quantity_outstanding: '10.000000', unit_price: '10.0000' }), line(2)], FOUND_CHANGED],
  ])('found %s: the h1 takes focus, then it says so, and not by whom', async (_, now, nowLines, sentence) => {
    const calls = stubFetch([lost, json(200, now), linesReply(nowLines)]);
    const u = userEvent.setup();
    show();
    await confirmIt(u);
    await refusedWith(COULD_NOT_REACH);
    const spoken: string[] = [];
    const onFocusIn = (e: FocusEvent) => {
      if ((e.target as HTMLElement).tagName === 'H1') spoken.push(region().textContent ?? '');
    };
    document.addEventListener('focusin', onFocusIn);
    await u.click(inDialog('Go back'));
    await waitFor(() => expect(region().textContent).toBe(sentence));
    document.removeEventListener('focusin', onFocusIn);
    expect(spoken).toEqual(['']);
    expect(h1()).toHaveFocus();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(requests(calls)).toEqual([`POST ${CONFIRM_URL}`, `GET ${ORDER_URL}`, `GET ${LINES_URL}`]);
    await settle();
    expect(nav.refresh).not.toHaveBeenCalled();
  });

  it.each([
    ['cancelled as a draft', [lost], [json(200, order({ status: 'cancelled' })), linesReply()]],
    ['deleted', [lost], [json(200, DELETED)]],
    ['confirmed, when no answer was lost and the dialog has said so', [refused(STATUS_RULE, STATUS_DECOY), json(200, CONFIRMED), linesReply()], [json(200, CONFIRMED), linesReply()]],
  ])('found %s: nothing is said', async (_, before, after) => {
    const calls = stubFetch([...before, ...after]);
    const u = userEvent.setup();
    show();
    await confirmIt(u);
    await refusedWith(before.length === 1 ? COULD_NOT_REACH : NOT_CONFIRMED);
    await u.click(inDialog('Go back'));
    await waitFor(() => expect(calls).toHaveLength(before.length + after.length));
    await waitFor(() => expect(h1()).toHaveFocus());
    await settle();
    expect(region().textContent).toBe('');
  });

  it('found confirmed, but its lines can’t be read: says to check them, and doesn’t offer the earlier press', async () => {
    stubFetch([lost, json(200, CONFIRMED), problem(500, 'internal')]);
    const u = userEvent.setup();
    show();
    await confirmIt(u);
    await refusedWith(COULD_NOT_REACH);
    await u.click(inDialog('Go back'));
    await waitFor(() => expect(region().textContent).toBe("SO-000123 is confirmed. Its lines couldn't be loaded again, so check them."));
    expect(h1()).toHaveFocus();
  });

  it('found confirmed, but the session ends while its lines are read: nothing is said, as the page is leaving for sign-in', async () => {
    const calls = stubFetch([lost, json(200, CONFIRMED), problem(401, 'x', { type: 'urn:erp:bff:session-ended' })]);
    const u = userEvent.setup();
    show();
    await confirmIt(u);
    await refusedWith(COULD_NOT_REACH);
    await u.click(inDialog('Go back'));
    await waitFor(() => expect(calls).toHaveLength(3));
    await waitFor(() => expect(h1()).toHaveFocus());
    await settle();
    expect(region().textContent).toBe('');
  });
});

describe('S-5a — 403 and 404 (T-19a)', () => {
  // T-19a. Plant: make the 403 final → red.
  it('T-19a — a 403 names "Confirm sales orders" and keeps Confirm order', async () => {
    stubFetch([problem(403, 'permission-denied')]);
    const u = userEvent.setup();
    show();
    await confirmIt(u);
    await refusedWith(NOT_CONFIRMED);
    expect(dialog()).toHaveTextContent('This needs the Confirm sales orders permission, which you no longer have. Your workspace administrator can grant it.');
    expect(within(dialog()).getByText('Confirm sales orders').tagName).toBe('EM');
    expect(dialogButtons()).toEqual(['Go back', 'Confirm order']);
  });

  it('T-19a — a 404: "changed since loaded", final, no re-read in the cut', async () => {
    const calls = stubFetch([problem(404, 'not-found')]);
    const u = userEvent.setup();
    show();
    await confirmIt(u);
    await refusedWith(NOT_CONFIRMED);
    expect(dialog()).toHaveTextContent(CHANGED);
    expect(dialogButtons()).toEqual(['Go back']);
    expect(calls).toHaveLength(1);
  });
});

describe('S-5a — a seat without the lines read sends no lines request', () => {
  it('on a 200 and on the fallback', async () => {
    const calls = stubFetch([json(200, CONFIRMED), json(200, CONFIRMED)]);
    const u = userEvent.setup();
    const a = show({ lines: null, canReadLines: false, canAddLine: false, canEditLine: false });
    await confirmIt(u);
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    expect(requests(calls)).toEqual([`POST ${CONFIRM_URL}`, `GET ${ORDER_URL}`]);
    a.unmount();
    vi.unstubAllGlobals();
    const again = stubFetch([json(200, CONFIRMED), problem(503, 'x')]);
    show({ lines: null, canReadLines: false, canAddLine: false, canEditLine: false });
    await confirmIt(u);
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    expect(requests(again)).toEqual([`POST ${CONFIRM_URL}`, `GET ${ORDER_URL}`]);
  });
});
