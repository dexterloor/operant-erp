import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: nav.push, refresh: nav.refresh, replace: nav.replace }), usePathname: () => '/sales-orders/5a1b2c3d-0000-4000-8000-0000000000a1', useSearchParams: () => new URLSearchParams() }));
import { SalesOrderPage, type SalesOrderPageProps } from '@/app/(app)/sales-orders/[id]/SalesOrderPage';
import { COULD_NOT_REACH, NOT_CANCELLED, REFUSED_WITHOUT_MESSAGE, WENT_WRONG } from '@/copy/headings';
import { CANCEL_SALES_ORDER, SALES_ORDER_LINES, SALES_ORDER_PAGE } from '@/copy/sales';
import type { SalesOrder, SalesOrderLine } from '@/lib/api/sales';
import type { OrderLinesLoad } from '@/lib/sales/orders';
import { held, json, problem, refused, renderWired, shownText, stubFetch, textsOf, type Recorded, type Reply } from '../wired/harness';

// Sales S-5b — Cancel order on the sales order page (s5-fe-lead-design.md Revision 1 — FINAL F-1, F-2, F-4, F-6, F-7 tests
// 1–19, with its "Final-check fixes applied" A-1, A-3, A-6 and §D; s5-ux-copy.md Revision 1 — FINAL F-2…F-5 with its
// final-check fixes). The page is the real `SalesOrderPage` with the new `components/sales/CancelSalesOrderDialog`; Cancel
// goes through the REAL `lib/sales/wired.ts` `salesOrderCancel`, the loaders and the browser transport, over a stubbed
// fetch. The status guard (`sales_order.status_transition_is_legal`), the archived rule (`sales_order.is_archived`) and
// contention are `SalesOrderCancellation.php`'s. Each test names its plant.

afterEach(() => {
  vi.unstubAllGlobals();
  nav.refresh.mockReset();
});

const ORDER = '5a1b2c3d-0000-4000-8000-0000000000a1';
const ITEM_A = '6b2c3d4e-0000-4000-8000-0000000000b1';
const ITEM_B = '6b2c3d4e-0000-4000-8000-0000000000b2';
const L1 = '8c1d2e3f-0000-4000-8000-0000000000e1';
const L2 = '8c1d2e3f-0000-4000-8000-0000000000e2';
const VIEWER = 'e1b2c3d4-0000-4000-8000-000000000001';

const order = (over: Partial<SalesOrder> = {}): SalesOrder => ({
  id: ORDER,
  order_number: 'SO-000123',
  status: 'confirmed',
  customer: { id: 'c1b2c3d4-0000-4000-8000-0000000000c1', code: 'NW', name: 'Northwind' },
  warehouse: { id: 'c1b2c3d4-0000-4000-8000-0000000000d1', name: 'Main warehouse' },
  currency_code: 'GBP',
  total_amount: '200.0000',
  ordered_at: '2026-03-05T09:00:00Z',
  created_by: { id: 'e1b2c3d4-0000-4000-8000-0000000000ff', display_name: 'Sam Rep' },
  ship_to_line: '1 High Street',
  ship_to_city: 'Leeds',
  ship_to_postal_code: 'LS1 1AA',
  ship_to_country_code: 'GB',
  archived_at: null,
  version: 1,
  ...over,
});
const CONFIRMED = order();
const PARTLY = order({ status: 'partially_fulfilled' });
const CANCELLED = order({ status: 'cancelled' });
const FULFILLED = order({ status: 'fulfilled' });
const DRAFT = order({ status: 'draft', ordered_at: null });
const DELETED = order({ status: 'draft', ordered_at: null, archived_at: '2026-03-04T11:00:00Z' });

const line = (n: number, over: Partial<SalesOrderLine> = {}): SalesOrderLine => ({
  id: n === 1 ? L1 : L2,
  line_number: n,
  inventory_item: n === 1 ? { id: ITEM_A, sku: 'SKU-A', name: 'Apples' } : { id: ITEM_B, sku: 'SKU-B', name: 'Flour' },
  quantity: '5.000000',
  quantity_fulfilled: '0.000000',
  quantity_outstanding: '5.000000',
  unit_price: '20.0000',
  unit_of_measure_code: n === 1 ? 'EA' : 'KG',
  archived_at: null,
  ...over,
});
const OPEN_LINES = [line(1), line(2)];
/** The served lines of a cancelled order with nothing shipped: still to ship 0 as served (V2-C-14(b)). */
const CANCELLED_LINES = [line(1, { quantity_outstanding: '0.000000' }), line(2, { quantity_outstanding: '0.000000' })];
/** A cancelled order on which line 1 had 2 shipped. */
const CANCELLED_SHIPPED = [line(1, { quantity_fulfilled: '2.000000', quantity_outstanding: '0.000000' }), line(2, { quantity_outstanding: '0.000000' })];
const OK: OrderLinesLoad = { kind: 'ok', lines: OPEN_LINES, orderVersion: 1 };
const linesReply = (ls: SalesOrderLine[]) => json(200, { items: ls, next_cursor: null, previous_cursor: null });
const lost: Reply = () => {
  throw new TypeError('Failed to fetch');
};

const ORDER_URL = `/bff/api/sales-orders/${ORDER}`;
const CANCEL_URL = `${ORDER_URL}/cancellation`;
const LINES_URL = `${ORDER_URL}/lines`;
const STATUS_RULE = 'sales_order.status_transition_is_legal';
const ARCHIVED_RULE = 'sales_order.is_archived';
/** The served status-guard sentences (`SalesOrder::CANCEL_REFUSALS`), cancelled and shipped in full: never shown (B-8). */
const STATUS_DECOY = 'This sales order is already cancelled.';
const FULFILLED_DECOY = "This sales order has been shipped in full, so it can't be cancelled.";
const ARCHIVED_DECOY = "This sales order is archived, so it can't be cancelled.";
const CONTENTION = 'Some of the same records were being changed at the same moment. Nothing was saved; try again.';
const DECOY_DETAIL = 'DECOY detail that must never be shown';

// UX F-3 keys 62 / 62b, byte for byte (the copy test pins the rest by reference).
const TITLE = 'Cancel SO-000123?';
const BODY_CONFIRMED = "Nothing more will be shipped on it, and it can't be reopened. The app doesn't tell the customer: let them know yourself.";
const BODY_PARTLY = "What has already been shipped stays shipped, and its shipments stay as they are. Nothing more will be shipped on it, and it can't be reopened. The app doesn't tell the customer: let them know yourself.";
const HINT = "Shown in this order's History with your name, to people who can open the order. It can't be changed or deleted, so leave out people's names.";
const AFTER = 'SO-000123 was cancelled. Nothing more will be shipped on it.';
const AFTER_PARTLY = 'SO-000123 was cancelled. What was already shipped stays shipped, and nothing more will be.';
const ALREADY = 'SO-000123 had already been cancelled elsewhere, so this press changed nothing.';
const SHIPPED_IN_FULL = "SO-000123 was shipped in full meanwhile, so there's nothing left to cancel.";
const INTERRUPTED = "We can't tell whether SO-000123 was cancelled. Press Cancel order to try again.";
const CHANGED = "SO-000123 changed since this page was loaded, so this wasn't done. Reload the page to see where it stands.";

const show = (over: Partial<SalesOrderPageProps> = {}) =>
  renderWired(<SalesOrderPage order={CONFIRMED} lines={OK} fulfilAccess={null} viewerId={VIEWER} canOpenCustomer={false} canOpenWarehouse={false} canReadLines canCancel {...over} />);

const region = () => screen.getByRole('heading', { level: 1 }).closest('section')!.querySelector<HTMLElement>(':scope > [role="status"]')!;
const dialog = () => screen.getByRole('dialog');
const cancelOrder = () => screen.getByRole('button', { name: CANCEL_SALES_ORDER.action });
const noCancelOrder = () => screen.queryByRole('button', { name: CANCEL_SALES_ORDER.action });
const inDialog = (name: string) => within(dialog()).getByRole('button', { name });
const dialogButtons = () => within(dialog()).getAllByRole('button').map((b) => b.textContent);
const reason = () => within(dialog()).getByRole('textbox', { name: CANCEL_SALES_ORDER.reason });
const h1 = () => screen.getByRole('heading', { level: 1 });
const chip = (label: string) => screen.queryByText(label, { selector: 'span' });
const pathOf = (c: Recorded) => new URL(c.url, 'http://localhost').pathname;
const requests = (calls: Recorded[]) => calls.map((c) => `${c.method} ${pathOf(c)}`);
const row = (n: number) => screen.getAllByRole('row').find((r) => within(r).queryAllByRole('cell')[0]?.textContent === String(n))!;
const stillToShip = (n: number) => shownText(within(row(n)).getAllByRole('cell')[4]!);

/** Opens the dialog and presses its Cancel order. */
async function confirmCancel(u: ReturnType<typeof userEvent.setup>) {
  await u.click(cancelOrder());
  await u.click(inDialog(CANCEL_SALES_ORDER.confirm));
}
/** Waits for a refusal inside the dialog: its heading takes focus. */
async function refusedWith(heading: string) {
  await waitFor(() => expect(within(dialog()).getByText(heading)).toHaveFocus());
}

describe('S-5b — where Cancel order is offered (T-4, T-28, T-35)', () => {
  // T-4. Plant: add `draft` to `isCancellable` → red (the draft reading shows it).
  it('T-4 — on a live confirmed or partly shipped order to a CancelSalesOrder holder only: never without the flag, on a draft, a deleted draft, a fully shipped or a cancelled order', () => {
    const a = show({ canCancel: false });
    expect(noCancelOrder()).toBeNull();
    a.unmount();
    for (const o of [DRAFT, DELETED, FULFILLED, CANCELLED]) {
      const { unmount } = show({ order: o, lines: o.archived_at === null ? OK : null });
      expect(noCancelOrder(), `${o.status} ${o.archived_at}`).toBeNull();
      unmount();
    }
    for (const o of [CONFIRMED, PARTLY]) {
      const { unmount } = show({ order: o });
      expect(cancelOrder()).toBeInTheDocument();
      unmount();
    }
  });

  // T-28 (ADR-008 §2: no canceller ≠ creator rule on sales). Plant: hide Cancel order when created_by.id === viewerId → red.
  it('T-28 — the person who raised the order sees Cancel order, enabled, and can send it', async () => {
    const calls = stubFetch([json(200, CANCELLED), json(200, CANCELLED), linesReply(CANCELLED_LINES)]);
    const u = userEvent.setup();
    show({ order: order({ created_by: { id: VIEWER, display_name: 'Me Myself' } }) });
    expect(screen.getByText('Me Myself (you)')).toBeInTheDocument();
    expect(cancelOrder()).toBeEnabled();
    expect(cancelOrder()).not.toHaveAttribute('aria-disabled');
    await confirmCancel(u);
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    expect(requests(calls)[0]).toBe(`POST ${CANCEL_URL}`);
  });

  // T-35. Plant: `confirmedNote` for both statuses → red.
  it('T-35 — partlyShippedNote on a partly shipped order, confirmedNote (S-5 form) on a confirmed one, neither on another status', () => {
    expect(SALES_ORDER_PAGE.confirmedNote).toBe("This order has been confirmed, so it can't be changed. It can still be cancelled.");
    expect(SALES_ORDER_PAGE.partlyShippedNote).toBe("This order is partly shipped, so it can't be changed. What hasn't been shipped yet can still be cancelled.");
    const a = show({ order: PARTLY });
    expect(screen.getByText(SALES_ORDER_PAGE.partlyShippedNote)).toBeInTheDocument();
    expect(screen.queryByText(SALES_ORDER_PAGE.confirmedNote)).toBeNull();
    a.unmount();
    const b = show();
    expect(screen.getByText(SALES_ORDER_PAGE.confirmedNote)).toBeInTheDocument();
    expect(screen.queryByText(SALES_ORDER_PAGE.partlyShippedNote)).toBeNull();
    b.unmount();
    for (const o of [DRAFT, FULFILLED, CANCELLED]) {
      const { unmount } = show({ order: o });
      expect(screen.queryByText(SALES_ORDER_PAGE.confirmedNote), o.status).toBeNull();
      expect(screen.queryByText(SALES_ORDER_PAGE.partlyShippedNote), o.status).toBeNull();
      unmount();
    }
  });
});

describe('S-5b — the Ship link follows the committed order (T-5, D-4)', () => {
  // T-5. Plant: render on `fulfilAccess` alone (drop the live / isShippable condition) → red.
  it('T-5 — given Ship access: no link on a draft, a deleted draft, a fully shipped or a cancelled order; Ship on a confirmed or partly shipped one', () => {
    for (const o of [DRAFT, DELETED, FULFILLED, CANCELLED]) {
      const { unmount } = show({ order: o, lines: o.archived_at === null ? OK : null, fulfilAccess: 'ship' });
      expect(screen.queryByRole('link', { name: /^(Ship|Pick list)$/ }), `${o.status} ${o.archived_at}`).toBeNull();
      unmount();
    }
    for (const o of [CONFIRMED, PARTLY]) {
      const { unmount } = show({ order: o, fulfilAccess: 'ship' });
      expect(screen.getByRole('link', { name: 'Ship' })).toHaveAttribute('href', `/sales-orders/${ORDER}/fulfil`);
      unmount();
    }
    show({ fulfilAccess: 'pick-list' });
    expect(screen.getByRole('link', { name: 'Pick list' })).toBeInTheDocument();
  });

  it('T-5 — after a Cancel 200 the Ship link is gone with no server render (router.refresh is never called)', async () => {
    stubFetch([json(200, CANCELLED), json(200, CANCELLED), linesReply(CANCELLED_LINES)]);
    const u = userEvent.setup();
    show({ fulfilAccess: 'ship' });
    expect(screen.getByRole('link', { name: 'Ship' })).toBeInTheDocument();
    await confirmCancel(u);
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    expect(screen.queryByRole('link', { name: 'Ship' })).toBeNull();
    expect(nav.refresh).not.toHaveBeenCalled();
  });
});

describe('S-5b — the dialog (keys 62, 62b; F-6)', () => {
  it('"Cancel {number}?", the confirmed body, one optional single-line Reason with its hint, focus on Keep order; never a bare "Cancel"; Keep order sends nothing', async () => {
    const calls = stubFetch([]);
    const u = userEvent.setup();
    show();
    await u.click(cancelOrder());
    expect(within(dialog()).getByRole('heading', { name: TITLE })).toBeInTheDocument();
    expect(dialog()).toHaveAccessibleDescription(BODY_CONFIRMED);
    expect(reason()).toHaveAccessibleDescription(HINT);
    expect(reason().tagName).toBe('INPUT');
    expect(reason()).not.toHaveAttribute('maxlength');
    expect(reason()).toHaveValue('');
    expect(dialogButtons()).toEqual(['Keep order', 'Cancel order']);
    await waitFor(() => expect(inDialog('Keep order')).toHaveFocus());
    await u.click(inDialog('Keep order'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls).toEqual([]);
    expect(cancelOrder()).toHaveFocus();
  });

  it('a partly shipped order: the partly shipped body', async () => {
    stubFetch([]);
    const u = userEvent.setup();
    show({ order: PARTLY });
    await u.click(cancelOrder());
    expect(dialog()).toHaveAccessibleDescription(BODY_PARTLY);
  });

  it('Enter in Reason sends nothing (no form: the irreversible action is only ever the button)', async () => {
    const calls = stubFetch([]);
    const u = userEvent.setup();
    show();
    await u.click(cancelOrder());
    await u.type(reason(), 'Customer changed their mind{Enter}');
    expect(calls).toEqual([]);
    expect(dialog()).toBeInTheDocument();
  });

  // T-25. Plant: derive the body (and its status) on each render instead of once at open → red.
  it('T-25 — the body is taken once at open: a reading committed under the dialog (the status refusal’s re-read) does not rewrite it', async () => {
    stubFetch([refused(STATUS_RULE, STATUS_DECOY), json(200, CONFIRMED), linesReply(OPEN_LINES)]);
    const u = userEvent.setup();
    show({ order: PARTLY });
    await confirmCancel(u);
    await refusedWith(NOT_CANCELLED);
    // The page under the dialog now holds the re-read (confirmed); the dialog still reads the body it opened with.
    expect(chip('Confirmed')).toBeInTheDocument();
    expect(within(dialog()).getByText(BODY_PARTLY)).toBeInTheDocument();
    expect(within(dialog()).queryByText(BODY_CONFIRMED)).toBeNull();
    expect(within(dialog()).getByRole('heading', { name: TITLE })).toBeInTheDocument();
  });
});

describe('S-5b — what is sent (T-21b)', () => {
  // T-21b. Plants: trim the reason → red; send `{reason: null}` for an empty box → red; add an Idempotency-Key → red.
  it('an empty Reason sends {} with no Idempotency-Key', async () => {
    const calls = stubFetch([json(200, CANCELLED), json(200, CANCELLED), linesReply(CANCELLED_LINES)]);
    const u = userEvent.setup();
    show();
    await confirmCancel(u);
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    expect(calls[0]!.body).toBe('{}');
    expect(calls[0]!.headers.get('idempotency-key')).toBeNull();
  });

  it('the reason is sent exactly as typed (spaces kept; the server trims)', async () => {
    const calls = stubFetch([json(200, CANCELLED), json(200, CANCELLED), linesReply(CANCELLED_LINES)]);
    const u = userEvent.setup();
    show();
    await u.click(cancelOrder());
    await u.type(reason(), '  Customer changed their mind  ');
    await u.click(inDialog('Cancel order'));
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    expect(JSON.parse(calls[0]!.body!)).toEqual({ reason: '  Customer changed their mind  ' });
    expect(calls[0]!.headers.get('idempotency-key')).toBeNull();
  });

  it('a typed reason erased back to empty sends {} again', async () => {
    const calls = stubFetch([json(200, CANCELLED), json(200, CANCELLED), linesReply(CANCELLED_LINES)]);
    const u = userEvent.setup();
    show();
    await u.click(cancelOrder());
    await u.type(reason(), 'x');
    await u.clear(reason());
    await u.click(inDialog('Cancel order'));
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    expect(calls[0]!.body).toBe('{}');
  });
});

describe('S-5b — a 200 (T-22, T-23, T-24)', () => {
  // T-22. Plant: keep the lines shown before the press (commit the order alone) → red (still to ship reads 5).
  it('T-22 — the order and its lines are re-read; still to ship renders the served zero; "after" spoken once; focus h1; Cancel order gone', async () => {
    const calls = stubFetch([json(200, CANCELLED), json(200, CANCELLED), linesReply(CANCELLED_LINES)]);
    const u = userEvent.setup();
    show();
    expect(stillToShip(1)).toBe('5 EA');
    const spoken = textsOf(region());
    await confirmCancel(u);
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    spoken.stop();
    expect(requests(calls)).toEqual([`POST ${CANCEL_URL}`, `GET ${ORDER_URL}`, `GET ${LINES_URL}`]);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(h1()).toHaveFocus();
    expect(chip('Cancelled')).toBeInTheDocument();
    expect(stillToShip(1)).toBe('0 EA');
    expect(stillToShip(2)).toBe('0 KG');
    expect(screen.getByText(SALES_ORDER_PAGE.closedCancelled)).toBeInTheDocument();
    expect(screen.queryByText(SALES_ORDER_PAGE.confirmedNote)).toBeNull();
    expect(noCancelOrder()).toBeNull();
    expect(spoken.texts.filter((t) => t !== '')).toEqual([AFTER]);
  });

  // T-23. Plant: keep the committed lines when the order re-read fails → red.
  it('T-23 — the order re-read fails: the 200 body is shown with a lines read for it, "after" is still spoken, key 45 offers Retry', async () => {
    const calls = stubFetch([json(200, CANCELLED), problem(503, 'x'), linesReply(CANCELLED_LINES)]);
    const u = userEvent.setup();
    show();
    await confirmCancel(u);
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    await waitFor(() => expect(screen.getByText(SALES_ORDER_PAGE.rereadFailed)).toBeInTheDocument());
    expect(requests(calls)).toEqual([`POST ${CANCEL_URL}`, `GET ${ORDER_URL}`, `GET ${LINES_URL}`]);
    expect(chip('Cancelled')).toBeInTheDocument();
    expect(stillToShip(1)).toBe('0 EA');
    expect(noCancelOrder()).toBeNull();
  });

  it('T-23 — the order re-read and the lines read both fail: the lines failure with its Retry; no old figure visible', async () => {
    const calls = stubFetch([json(200, CANCELLED), problem(503, 'x'), problem(503, 'x')]);
    const u = userEvent.setup();
    show();
    await confirmCancel(u);
    await waitFor(() => expect(screen.getByText(SALES_ORDER_LINES.loadFailed)).toBeInTheDocument());
    expect(requests(calls)).toEqual([`POST ${CANCEL_URL}`, `GET ${ORDER_URL}`, `GET ${LINES_URL}`]);
    expect(screen.queryAllByRole('row')).toEqual([]);
    expect(document.body.textContent).not.toContain('5 EA');
    expect(chip('Cancelled')).toBeInTheDocument();
  });

  // T-24. Plant: choose the sentence by the status held before the press first → red on (i).
  it('T-24 (i) — a confirmed page whose re-read lines show something shipped: "afterPartly"', async () => {
    stubFetch([json(200, CANCELLED), json(200, CANCELLED), linesReply(CANCELLED_SHIPPED)]);
    const u = userEvent.setup();
    show();
    await confirmCancel(u);
    await waitFor(() => expect(region()).toHaveTextContent(AFTER_PARTLY));
  });

  it('T-24 (ii) — no lines read (no ListSalesOrderLines): the status held before the press decides; partly shipped → "afterPartly"', async () => {
    const calls = stubFetch([json(200, CANCELLED), json(200, CANCELLED)]);
    const u = userEvent.setup();
    show({ order: PARTLY, lines: null, canReadLines: false });
    await confirmCancel(u);
    await waitFor(() => expect(region()).toHaveTextContent(AFTER_PARTLY));
    expect(requests(calls)).toEqual([`POST ${CANCEL_URL}`, `GET ${ORDER_URL}`]);
  });

  // Commit RED L-1. Plant: take the from-status at open (in openCancel) instead of at the press → red.
  it('T-24 (ii, L-1) — no lines read: the status before the PRESS decides; a refused press that committed a partly shipped reading → "afterPartly"', async () => {
    const calls = stubFetch([refused(STATUS_RULE, STATUS_DECOY), json(200, PARTLY), json(200, CANCELLED), json(200, CANCELLED)]);
    const u = userEvent.setup();
    show({ lines: null, canReadLines: false });
    await confirmCancel(u);
    await refusedWith(NOT_CANCELLED);
    expect(chip('Partly shipped')).toBeInTheDocument();
    await u.click(inDialog('Cancel order'));
    await waitFor(() => expect(region()).toHaveTextContent(AFTER_PARTLY));
    expect(requests(calls)).toEqual([`POST ${CANCEL_URL}`, `GET ${ORDER_URL}`, `POST ${CANCEL_URL}`, `GET ${ORDER_URL}`]);
  });

  it('T-24 (iii) — a confirmed page whose re-read lines show nothing shipped: "after"', async () => {
    stubFetch([json(200, CANCELLED), json(200, CANCELLED), linesReply(CANCELLED_LINES)]);
    const u = userEvent.setup();
    show();
    await confirmCancel(u);
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    expect(region()).not.toHaveTextContent(AFTER_PARTLY);
  });
});

describe('S-5b — the status guard and the archived rule (T-27, A-1 Cancel rows)', () => {
  // T-27. Plant: swap the shipped-in-full and already-cancelled mappings → red.
  it('T-27 — status 409, re-read fully shipped: "shipped in full", final (Close only); the page shows the re-read', async () => {
    stubFetch([refused(STATUS_RULE, FULFILLED_DECOY), json(200, FULFILLED), linesReply(OPEN_LINES)]);
    const u = userEvent.setup();
    show();
    await confirmCancel(u);
    await refusedWith(NOT_CANCELLED);
    expect(dialog()).toHaveTextContent(SHIPPED_IN_FULL);
    expect(dialogButtons()).toEqual(['Close']);
    expect(chip('Fully shipped')).toBeInTheDocument();
  });

  it('T-27 — status 409, re-read cancelled, no earlier lost answer: "already cancelled", final (Close only); Close re-reads and focus goes to the h1', async () => {
    const calls = stubFetch([refused(STATUS_RULE, STATUS_DECOY), json(200, CANCELLED), linesReply(CANCELLED_LINES), json(200, CANCELLED), linesReply(CANCELLED_LINES)]);
    const u = userEvent.setup();
    show();
    await confirmCancel(u);
    await refusedWith(NOT_CANCELLED);
    expect(dialog()).toHaveTextContent(ALREADY);
    expect(dialogButtons()).toEqual(['Close']);
    await u.click(inDialog('Close'));
    await waitFor(() => expect(calls).toHaveLength(5));
    expect(requests(calls)).toEqual([`POST ${CANCEL_URL}`, `GET ${ORDER_URL}`, `GET ${LINES_URL}`, `GET ${ORDER_URL}`, `GET ${LINES_URL}`]);
    await waitFor(() => expect(h1()).toHaveFocus());
    // The person cancelled nothing, so nothing says that the order was cancelled.
    await new Promise((t) => setTimeout(t, 20));
    expect(region().textContent).toBe('');
  });

  // A-1 Cancel row 4. Plant: map a live confirmed re-read to changedSinceLoaded → red.
  it('T-27 (A-1) — status 409, re-read still confirmed: "refused without a message", NOT final; the typed reason stays', async () => {
    stubFetch([refused(STATUS_RULE, STATUS_DECOY), json(200, CONFIRMED), linesReply(OPEN_LINES)]);
    const u = userEvent.setup();
    show();
    await u.click(cancelOrder());
    await u.type(reason(), 'Duplicate order');
    await u.click(inDialog('Cancel order'));
    await refusedWith(NOT_CANCELLED);
    expect(dialog()).toHaveTextContent(REFUSED_WITHOUT_MESSAGE);
    expect(dialogButtons()).toEqual(['Keep order', 'Cancel order']);
    expect(reason()).toHaveValue('Duplicate order');
  });

  // Commit RED L-4. Plant: drop `|| status === 'partially_fulfilled'` from the source-status test → red.
  it('T-27 (A-1) — status 409, re-read partly shipped (its own source status): "refused without a message", NOT final', async () => {
    stubFetch([refused(STATUS_RULE, STATUS_DECOY), json(200, PARTLY), linesReply([line(1, { quantity_fulfilled: '2.000000', quantity_outstanding: '3.000000' }), line(2)])]);
    const u = userEvent.setup();
    show();
    await confirmCancel(u);
    await refusedWith(NOT_CANCELLED);
    expect(dialog()).toHaveTextContent(REFUSED_WITHOUT_MESSAGE);
    expect(dialogButtons()).toEqual(['Keep order', 'Cancel order']);
  });

  // Commit RED L-3: a live re-read too, so the archived rule never falls into the status-guard mapping. Plant: drop
  // `!statusGuard ||` in the cut → red on the live cancelled reading (it would say "already cancelled").
  it('A-1 row 5 — the archived rule: "changed since loaded", final, whatever the re-read shows (a deleted or a live cancelled reading)', async () => {
    stubFetch([refused(ARCHIVED_RULE, ARCHIVED_DECOY), json(200, DELETED)]);
    const u = userEvent.setup();
    const a = show();
    await confirmCancel(u);
    await refusedWith(NOT_CANCELLED);
    expect(dialog()).toHaveTextContent(CHANGED);
    expect(dialog()).not.toHaveTextContent(ARCHIVED_DECOY);
    expect(dialogButtons()).toEqual(['Close']);
    a.unmount();
    vi.unstubAllGlobals();
    stubFetch([refused(ARCHIVED_RULE, ARCHIVED_DECOY), json(200, CANCELLED), linesReply(CANCELLED_LINES)]);
    show();
    await confirmCancel(u);
    await refusedWith(NOT_CANCELLED);
    expect(dialog()).toHaveTextContent(CHANGED);
    expect(dialog()).not.toHaveTextContent(ALREADY);
    expect(dialogButtons()).toEqual(['Close']);
  });

  it('A-1 row 5 — status 409 whose re-read fails: "changed since loaded", final; the page shows key 45', async () => {
    stubFetch([refused(STATUS_RULE, STATUS_DECOY), problem(503, 'x')]);
    const u = userEvent.setup();
    show();
    await confirmCancel(u);
    await refusedWith(NOT_CANCELLED);
    expect(dialog()).toHaveTextContent(CHANGED);
    expect(dialogButtons()).toEqual(['Close']);
    expect(screen.getByText(SALES_ORDER_PAGE.rereadFailed)).toBeInTheDocument();
  });

  it('A-1 row 6 — status 409 whose re-read is a deleted draft (any reading not named): "changed since loaded", final', async () => {
    stubFetch([refused(STATUS_RULE, STATUS_DECOY), json(200, DELETED)]);
    const u = userEvent.setup();
    show();
    await confirmCancel(u);
    await refusedWith(NOT_CANCELLED);
    expect(dialog()).toHaveTextContent(CHANGED);
    expect(dialogButtons()).toEqual(['Close']);
  });
});

describe('S-5b — a lost answer and the repeat press (T-18b, T-34b, A-3)', () => {
  // T-18b. Plants: reset the Reason box on a refusal → red; re-read in the cut on `unreachable` → red (request count).
  it('T-18b — fetch fails: "We couldn’t reach the server." + interrupted; Cancel order stays; the typed reason survives; no re-read in the cut', async () => {
    const calls = stubFetch([lost]);
    const u = userEvent.setup();
    show();
    await u.click(cancelOrder());
    await u.type(reason(), 'Out of stock');
    await u.click(inDialog('Cancel order'));
    await refusedWith(COULD_NOT_REACH);
    expect(dialog()).toHaveTextContent(INTERRUPTED);
    expect(inDialog('Cancel order')).toBeInTheDocument();
    expect(reason()).toHaveValue('Out of stock');
    expect(calls).toHaveLength(1);
  });

  it('T-18b — a 5xx: "Something went wrong on our side." + interrupted; not final', async () => {
    const calls = stubFetch([problem(500, 'x')]);
    const u = userEvent.setup();
    show();
    await confirmCancel(u);
    await refusedWith(WENT_WRONG);
    expect(dialog()).toHaveTextContent(INTERRUPTED);
    expect(dialogButtons()).toEqual(['Keep order', 'Cancel order']);
    expect(calls).toHaveLength(1);
  });

  // T-34b. Plant: drop the repeat-press flag (always treat a cancelled re-read as success) → red on the no-prior test (T-27).
  it('T-34b — a press after "interrupted", status 409 with re-read cancelled: closes as a success, "after" spoken, focus h1, no banner', async () => {
    const calls = stubFetch([lost, refused(STATUS_RULE, STATUS_DECOY), json(200, CANCELLED), linesReply(CANCELLED_LINES)]);
    const u = userEvent.setup();
    show();
    await confirmCancel(u);
    await refusedWith(COULD_NOT_REACH);
    await u.click(inDialog('Cancel order'));
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(h1()).toHaveFocus();
    expect(screen.queryByText(ALREADY)).toBeNull();
    expect(chip('Cancelled')).toBeInTheDocument();
    expect(requests(calls)).toEqual([`POST ${CANCEL_URL}`, `POST ${CANCEL_URL}`, `GET ${ORDER_URL}`, `GET ${LINES_URL}`]);
  });

  // A-3 / §D. Plant: hold the flag in the dialog (lost with its unmount) → red.
  it('T-34b (A-3) — interrupted, then Keep order whose re-read fails, then a reopened dialog: the repeat press still closes as a success', async () => {
    const calls = stubFetch([lost, problem(503, 'x'), refused(STATUS_RULE, STATUS_DECOY), json(200, CANCELLED), linesReply(CANCELLED_LINES)]);
    const u = userEvent.setup();
    show();
    await confirmCancel(u);
    await refusedWith(COULD_NOT_REACH);
    await u.click(inDialog('Keep order'));
    await waitFor(() => expect(screen.getByText(SALES_ORDER_PAGE.rereadFailed)).toBeInTheDocument());
    expect(screen.queryByRole('dialog')).toBeNull();
    await confirmCancel(u);
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(requests(calls)).toEqual([`POST ${CANCEL_URL}`, `GET ${ORDER_URL}`, `POST ${CANCEL_URL}`, `GET ${ORDER_URL}`, `GET ${LINES_URL}`]);
  });

  // A-3: a reading committed after the lost answer that shows the source status again means the lost press did not land.
  // Plant: never clear the flag on a commit → red.
  it('A-3 — interrupted, then Keep order whose re-read shows the order still confirmed: the flag clears, so a later cancelled re-read says "already cancelled"', async () => {
    const calls = stubFetch([lost, json(200, CONFIRMED), linesReply(OPEN_LINES), refused(STATUS_RULE, STATUS_DECOY), json(200, CANCELLED), linesReply(CANCELLED_LINES)]);
    const u = userEvent.setup();
    show();
    await confirmCancel(u);
    await refusedWith(COULD_NOT_REACH);
    await u.click(inDialog('Keep order'));
    await waitFor(() => expect(calls).toHaveLength(3));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await confirmCancel(u);
    await refusedWith(NOT_CANCELLED);
    expect(dialog()).toHaveTextContent(ALREADY);
    expect(dialogButtons()).toEqual(['Close']);
  });
});

// FE-R58: only a reading settles the lost press; an answer that says nothing about it doesn't.
describe('S-5b — a lost answer, then one that says nothing about it', () => {
  type U = ReturnType<typeof userEvent.setup>;
  const loseTheAnswer = async (u: U) => {
    await confirmCancel(u);
    await refusedWith(COULD_NOT_REACH);
    expect(dialog()).toHaveTextContent(INTERRUPTED);
  };
  const pressAgain = (u: U) => u.click(inDialog('Cancel order'));
  const expectCantTell = async () => {
    await refusedWith(WENT_WRONG);
    expect(dialog()).toHaveTextContent(INTERRUPTED);
    expect(dialog()).not.toHaveTextContent(/Not cancelled|Nothing was saved|this wasn't done/);
    expect(dialogButtons()).toEqual(['Keep order', 'Cancel order']);
  };

  it.each([
    ['a 403', () => problem(403, 'permission-denied'), 'Cancel sales orders', ['Keep order', 'Cancel order']],
    ['a 404', () => problem(404, 'not-found'), "We couldn't find that.", ['Close']],
  ] as const)('%s: "can’t tell", never "Not cancelled" or "this wasn’t done" (FE-R89, FE-R91)', async (_, answer, body, buttons) => {
    stubFetch([lost, answer()]);
    const u = userEvent.setup();
    show();
    await loseTheAnswer(u);
    await pressAgain(u);
    await refusedWith("We can't tell whether this was done.");
    expect(dialog()).toHaveTextContent(body);
    expect(dialog()).not.toHaveTextContent(/Not cancelled|this wasn't done/);
    expect(dialogButtons()).toEqual(buttons);
  });

  it.each([
    ['busy', () => refused('transaction.contention', CONTENTION)],
    ['a refusal that names no reason', () => refused('', '')],
  ])('%s in between: "can’t tell", never "Not cancelled"; the next press still closes as a success, never "cancelled elsewhere"', async (_, answer) => {
    stubFetch([lost, answer(), refused(STATUS_RULE, STATUS_DECOY), json(200, CANCELLED), linesReply(CANCELLED_LINES)]);
    const u = userEvent.setup();
    show();
    await loseTheAnswer(u);
    await pressAgain(u);
    await expectCantTell();
    await pressAgain(u);
    await waitFor(() => expect(region().textContent).toBe(AFTER));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(h1()).toHaveFocus();
  });

  it('refused by its status, but the order can’t be read: "can’t tell", never "this wasn’t done"; Cancel order stays and the next press settles it', async () => {
    stubFetch([lost, refused(STATUS_RULE, STATUS_DECOY), problem(503, 'x'), refused(STATUS_RULE, STATUS_DECOY), json(200, CANCELLED), linesReply(CANCELLED_LINES)]);
    const u = userEvent.setup();
    show();
    await loseTheAnswer(u);
    await pressAgain(u);
    // The page's own reading error, under the dialog.
    await waitFor(() => expect(screen.getByText(SALES_ORDER_PAGE.rereadFailed)).toBeInTheDocument());
    await waitFor(() => expect(within(dialog()).getByText(WENT_WRONG)).toBeInTheDocument());
    expect(dialog()).toHaveTextContent(INTERRUPTED);
    expect(dialog()).not.toHaveTextContent(/Not cancelled|this wasn't done/);
    expect(dialogButtons()).toEqual(['Keep order', 'Cancel order']);
    await waitFor(() => expect(inDialog('Cancel order')).not.toHaveAttribute('aria-busy'));
    await pressAgain(u);
    await waitFor(() => expect(region().textContent).toBe(AFTER));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it.each([
    ['still confirmed', () => [json(200, CONFIRMED), linesReply(OPEN_LINES)], REFUSED_WITHOUT_MESSAGE],
    ['a deleted draft', () => [json(200, DELETED)], CHANGED],
  ])('refused by its status, and the order reads as %s: that reading settles the lost press, so it is the plain refusal', async (_, reading, sentence) => {
    stubFetch([lost, refused(STATUS_RULE, STATUS_DECOY), ...reading()]);
    const u = userEvent.setup();
    show();
    await loseTheAnswer(u);
    await pressAgain(u);
    await refusedWith(NOT_CANCELLED);
    expect(dialog()).toHaveTextContent(sentence);
    expect(dialog()).not.toHaveTextContent(INTERRUPTED);
  });
});

// FE-R90: backing out after a lost answer, or Retry after that reading failed, says what a repeated press would.
describe('S-5b — a lost answer, then Keep order or Retry', () => {
  type U = ReturnType<typeof userEvent.setup>;
  const loseTheAnswer = async (u: U) => {
    await confirmCancel(u);
    await refusedWith(COULD_NOT_REACH);
  };
  const keep = (u: U) => u.click(inDialog('Keep order'));
  const settle = () => new Promise((t) => setTimeout(t, 30));
  const SESSION_ENDED = () => problem(401, 'x', { type: 'urn:erp:bff:session-ended' });
  const expectSaid = async (sentence: string) => {
    await waitFor(() => expect(region().textContent).toBe(sentence));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(chip('Cancelled')).toBeInTheDocument();
    expect(h1()).toHaveFocus();
    await settle();
    expect(nav.refresh).not.toHaveBeenCalled();
  };

  it.each([
    ['a confirmed order, nothing shipped', CONFIRMED, () => linesReply(CANCELLED_LINES), AFTER],
    ['a confirmed order, something shipped meanwhile', CONFIRMED, () => linesReply(CANCELLED_SHIPPED), AFTER_PARTLY],
    ['a confirmed order, its lines not read', CONFIRMED, () => problem(500, 'x'), AFTER],
    ['a partly shipped order, its lines not read', PARTLY, () => problem(500, 'x'), AFTER_PARTLY],
  ])('%s, found cancelled: the h1 takes focus, then it says so; no refresh', async (_, before, lines, sentence) => {
    const calls = stubFetch([lost, json(200, CANCELLED), lines()]);
    const u = userEvent.setup();
    show({ order: before });
    await loseTheAnswer(u);
    const atFocus: string[] = [];
    const onFocusIn = (e: FocusEvent) => {
      if ((e.target as HTMLElement).tagName === 'H1') atFocus.push(region().textContent ?? '');
    };
    document.addEventListener('focusin', onFocusIn);
    await keep(u);
    await expectSaid(sentence);
    document.removeEventListener('focusin', onFocusIn);
    expect(atFocus.length).toBeGreaterThan(0);
    expect(atFocus.filter((t) => t !== '')).toEqual([]);
    expect(requests(calls)).toEqual([`POST ${CANCEL_URL}`, `GET ${ORDER_URL}`, `GET ${LINES_URL}`]);
  });

  it.each([
    ['shipped in full', () => [json(200, FULFILLED), linesReply(OPEN_LINES)]],
    ['cancelled, but the session ends while its lines are read', () => [json(200, CANCELLED), SESSION_ENDED()]],
  ])('found %s: nothing is said', async (_, reading) => {
    const calls = stubFetch([lost, ...reading()]);
    const u = userEvent.setup();
    show();
    await loseTheAnswer(u);
    await keep(u);
    await waitFor(() => expect(calls).toHaveLength(3));
    await waitFor(() => expect(h1()).toHaveFocus());
    await settle();
    expect(region().textContent).toBe('');
  });

  it('a slow reading from before a second lost press doesn’t settle it: nothing is said behind the window, and it is said after Keep order', async () => {
    const late = held();
    const calls = stubFetch([lost, late.reply, lost, linesReply(CANCELLED_LINES), json(200, CANCELLED), linesReply(CANCELLED_LINES)]);
    const u = userEvent.setup();
    show();
    // Before the dialog opens: it hides the page from queries by role.
    const status = region();
    await loseTheAnswer(u);
    await keep(u);
    await waitFor(() => expect(calls).toHaveLength(2));
    await loseTheAnswer(u);
    late.release(json(200, CANCELLED));
    await waitFor(() => expect(chip('Cancelled')).toBeInTheDocument());
    await settle();
    expect(dialog()).toHaveTextContent(INTERRUPTED);
    expect(status.textContent).toBe('');
    await keep(u);
    await expectSaid(AFTER);
    expect(calls).toHaveLength(6);
  });

  it('the order can’t be read, then Retry finds it cancelled: it is said once', async () => {
    stubFetch([lost, problem(503, 'x'), json(200, CANCELLED), linesReply(CANCELLED_SHIPPED)]);
    const u = userEvent.setup();
    show();
    // Before the dialog opens: it hides the page from queries by role.
    const spoken = textsOf(region());
    await loseTheAnswer(u);
    await keep(u);
    await waitFor(() => expect(screen.getByText(SALES_ORDER_PAGE.rereadFailed)).toBeInTheDocument());
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await expectSaid(AFTER_PARTLY);
    spoken.stop();
    expect(spoken.texts.filter((t) => t !== '')).toEqual([AFTER_PARTLY]);
  });
});

describe('S-5b — refusals by rule code only; the served words never shown except contention (T-32b, T-19b)', () => {
  const decoyed = (rule: string, message: string) => problem(409, 'business-rule-violated', { rule, message, detail: DECOY_DETAIL });

  // T-32b. Plant: render the served message (or detail) for the status 409 → red.
  it('T-32b — the status 409 never shows its served words or detail', async () => {
    stubFetch([decoyed(STATUS_RULE, STATUS_DECOY), json(200, CANCELLED), linesReply(CANCELLED_LINES)]);
    const u = userEvent.setup();
    show();
    await confirmCancel(u);
    await refusedWith(NOT_CANCELLED);
    expect(document.body.textContent).not.toContain(STATUS_DECOY);
    expect(document.body.textContent).not.toContain(DECOY_DETAIL);
    expect(document.body.textContent).not.toContain('sales_order');
  });

  it('T-32b — any other refusal and a 422 that isn’t about the reason: "refused without a message", not final; served words never shown', async () => {
    const calls = stubFetch([decoyed('sales_order.something_else', 'served words'), problem(422, 'validation-failed', { errors: [{ pointer: '/something', code: 'too_long', message: 'served 422 words' }], detail: DECOY_DETAIL })]);
    const u = userEvent.setup();
    show();
    await confirmCancel(u);
    await refusedWith(NOT_CANCELLED);
    expect(dialog()).toHaveTextContent(REFUSED_WITHOUT_MESSAGE);
    expect(dialog()).not.toHaveTextContent('served words');
    expect(dialogButtons()).toEqual(['Keep order', 'Cancel order']);
    await u.click(inDialog('Cancel order'));
    await waitFor(() => expect(calls).toHaveLength(2));
    await refusedWith(NOT_CANCELLED);
    expect(dialog()).toHaveTextContent(REFUSED_WITHOUT_MESSAGE);
    expect(dialog()).not.toHaveTextContent('served 422 words');
    expect(document.body.textContent).not.toContain(DECOY_DETAIL);
  });

  // Plants: leave it to the general refusal → red; clear the box → red; take the "can't tell" notice away → red (the second).
  it.each([
    ['too_long', 'The reason must be at most 500 characters.'],
    ['invalid_character', "The reason can't contain control characters other than tabs and line breaks."],
  ])('a reason refused as %s: the served sentence at the Reason box, with the focus and the text kept; the next press sends again', async (code, message) => {
    const calls = stubFetch([problem(422, 'validation-failed', { errors: [{ pointer: '/reason', code, message }], detail: DECOY_DETAIL }), json(200, CANCELLED), json(200, CANCELLED), linesReply(CANCELLED_LINES)]);
    const u = userEvent.setup();
    show();
    await u.click(cancelOrder());
    await u.type(reason(), 'Raised twice');
    await u.click(inDialog('Cancel order'));
    expect(await within(dialog()).findByText(message)).toBeInTheDocument();
    expect(reason()).toHaveFocus();
    expect(reason()).toHaveValue('Raised twice');
    expect(reason()).toHaveAttribute('aria-invalid', 'true');
    expect(within(dialog()).queryByText(NOT_CANCELLED)).toBeNull();
    expect(dialogButtons()).toEqual(['Keep order', 'Cancel order']);
    expect(document.body.textContent).not.toContain(DECOY_DETAIL);
    expect(calls).toHaveLength(1);
    await u.click(inDialog('Cancel order'));
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
  });

  it('a reason refused after a press that got no answer: both are said, because the refusal doesn’t say whether that press cancelled it', async () => {
    stubFetch([lost, problem(422, 'validation-failed', { errors: [{ pointer: '/reason', code: 'too_long', message: 'The reason must be at most 500 characters.' }] })]);
    const u = userEvent.setup();
    show();
    await confirmCancel(u);
    await refusedWith(COULD_NOT_REACH);
    await u.type(reason(), 'x');
    await u.click(inDialog('Cancel order'));
    expect(await within(dialog()).findByText('The reason must be at most 500 characters.')).toBeInTheDocument();
    expect(dialog()).toHaveTextContent(INTERRUPTED);
    expect(reason()).toHaveFocus();
  });

  it('T-32b — contention shows its served sentence, not final; a second press cancels', async () => {
    const calls = stubFetch([decoyed('transaction.contention', CONTENTION), json(200, CANCELLED), json(200, CANCELLED), linesReply(CANCELLED_LINES)]);
    const u = userEvent.setup();
    show();
    await confirmCancel(u);
    await refusedWith(NOT_CANCELLED);
    expect(dialog()).toHaveTextContent(CONTENTION);
    expect(document.body.textContent).not.toContain(DECOY_DETAIL);
    expect(dialogButtons()).toEqual(['Keep order', 'Cancel order']);
    await u.click(inDialog('Cancel order'));
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    expect(calls.map((c) => c.method)).toEqual(['POST', 'POST', 'GET', 'GET']);
  });

  it('T-32b — contention with an empty message: "refused without a message"', async () => {
    stubFetch([refused('transaction.contention', '')]);
    const u = userEvent.setup();
    show();
    await confirmCancel(u);
    await refusedWith(NOT_CANCELLED);
    expect(dialog()).toHaveTextContent(REFUSED_WITHOUT_MESSAGE);
  });

  // T-19b. Plant: make the 403 final → red.
  it('T-19b — a 403 names "Cancel sales orders" and keeps Cancel order', async () => {
    stubFetch([problem(403, 'permission-denied')]);
    const u = userEvent.setup();
    show();
    await confirmCancel(u);
    await refusedWith(NOT_CANCELLED);
    expect(dialog()).toHaveTextContent('This needs the Cancel sales orders permission, which you no longer have. Your workspace administrator can grant it.');
    expect(within(dialog()).getByText('Cancel sales orders').tagName).toBe('EM');
    expect(dialogButtons()).toEqual(['Keep order', 'Cancel order']);
  });

  it('T-19b — a 404: "changed since loaded", final (Close only), no re-read in the cut', async () => {
    const calls = stubFetch([problem(404, 'not-found')]);
    const u = userEvent.setup();
    show();
    await confirmCancel(u);
    await refusedWith(NOT_CANCELLED);
    expect(dialog()).toHaveTextContent(CHANGED);
    expect(dialogButtons()).toEqual(['Close']);
    expect(calls).toHaveLength(1);
  });
});

describe('S-5b — a seat without the lines read sends no lines request (T-33b)', () => {
  // T-33b. Plant: drop the `readLines` check in the cut → red (a lines request appears).
  const narrow = { lines: null, canReadLines: false } as const;

  it('on a 200', async () => {
    const calls = stubFetch([json(200, CANCELLED), json(200, CANCELLED)]);
    const u = userEvent.setup();
    show(narrow);
    await confirmCancel(u);
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    expect(requests(calls)).toEqual([`POST ${CANCEL_URL}`, `GET ${ORDER_URL}`]);
  });

  it('on a refusal’s re-read', async () => {
    const calls = stubFetch([refused(STATUS_RULE, STATUS_DECOY), json(200, CANCELLED)]);
    const u = userEvent.setup();
    show(narrow);
    await confirmCancel(u);
    await refusedWith(NOT_CANCELLED);
    expect(requests(calls)).toEqual([`POST ${CANCEL_URL}`, `GET ${ORDER_URL}`]);
  });

  it('on the fallback (the order re-read failed)', async () => {
    const calls = stubFetch([json(200, CANCELLED), problem(503, 'x')]);
    const u = userEvent.setup();
    show(narrow);
    await confirmCancel(u);
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    expect(requests(calls)).toEqual([`POST ${CANCEL_URL}`, `GET ${ORDER_URL}`]);
  });
});
