import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode, type ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: nav.push, refresh: nav.refresh, replace: nav.replace }), usePathname: () => '/sales-orders/5a1b2c3d-0000-4000-8000-0000000000a1', useSearchParams: () => new URLSearchParams() }));
import { SalesOrderPage, type SalesOrderEdit, type SalesOrderPageProps } from '@/app/(app)/sales-orders/[id]/SalesOrderPage';
import { CANT_TELL, COULD_NOT_REACH, NOT_DELETED, REFUSED_WITHOUT_MESSAGE, WENT_WRONG } from '@/copy/headings';
import { ADD_SALES_LINE, CANCEL_SALES_ORDER, CONFIRM_SALES_ORDER, DELETE_SALES_ORDER, EDIT_SALES_LINE, RESTORE_SALES_ORDER, SALES_ORDER_LINES, SALES_ORDER_PAGE } from '@/copy/sales';
import { PAGE_STATES } from '@/copy/shell';
import type { SalesOrder, SalesOrderLine } from '@/lib/api/sales';
import type { DeletedOrderLinesLoad, OrderLinesLoad } from '@/lib/sales/orders';
import { empty, held, json, page, problem, refused, renderWired, stubFetch, textsOf, type Recorded, type Reply } from '../wired/harness';

// Sales S-6b — Delete order on a live draft's page (s6-fe-lead-design.md Revision 1 — FINAL R1-3, R1-4, R1-6, R1-9 T-B3…T-B31,
// with its "Final-check fixes applied"; s6-ux-copy.md Revision 1 — FINAL F-3, F-4). The page is the real `SalesOrderPage` with
// the shared `components/records/DeleteDialog`; Delete goes through the REAL `lib/sales/wired.ts` `salesOrderDelete`, the
// loaders and the browser transport, over a stubbed fetch. The rule codes are `SalesOrderWriter.php`'s delete path
// (`sales_order.is_editable_only_while_draft`, `sales_order.is_archived`) and P1. Each test names its plant (R1-9). This file is
// the page's R10-8 test (architecture.test.ts `R10_8_RECORD_PAGES`).

afterEach(() => {
  vi.unstubAllGlobals();
  nav.refresh.mockReset();
});

const ORDER = '5a1b2c3d-0000-4000-8000-0000000000a1';
const ITEM_A = '6b2c3d4e-0000-4000-8000-0000000000b1';
const ITEM_C = '6b2c3d4e-0000-4000-8000-0000000000b3';
const L1 = '8c1d2e3f-0000-4000-8000-0000000000e1';
const D1 = '8c1d2e3f-0000-4000-8000-0000000000f1';
const VIEWER = 'e1b2c3d4-0000-4000-8000-000000000001';
const CREATOR = 'e1b2c3d4-0000-4000-8000-0000000000ff';
const MAIN_ID = 'c1b2c3d4-0000-4000-8000-0000000000d1';
const NORTH_ID = 'c1b2c3d4-0000-4000-8000-0000000000d2';
const SOUTH_ID = 'c1b2c3d4-0000-4000-8000-0000000000d3';
const NW_ID = 'c1b2c3d4-0000-4000-8000-0000000000c1';
const AT = '2026-03-04T11:00:00Z';
const ORDERED = '2026-03-05T09:00:00Z';

const order = (over: Partial<SalesOrder> = {}): SalesOrder => ({
  id: ORDER,
  order_number: 'SO-000123',
  status: 'draft',
  customer: { id: NW_ID, code: 'NW', name: 'Northwind' },
  warehouse: { id: MAIN_ID, name: 'Main warehouse' },
  currency_code: 'GBP',
  total_amount: '100.0000',
  ordered_at: null,
  created_by: { id: CREATOR, display_name: 'Sam Rep' },
  ship_to_line: '1 High Street',
  ship_to_city: 'Leeds',
  ship_to_postal_code: 'LS1 1AA',
  ship_to_country_code: 'GB',
  archived_at: null,
  version: 1,
  ...over,
});
const LIVE = order();
const DELETED = order({ archived_at: AT });
const CONFIRMED = order({ status: 'confirmed', ordered_at: ORDERED });

const line = (id: string, n: number, over: Partial<SalesOrderLine> = {}): SalesOrderLine => ({
  id,
  line_number: n,
  inventory_item: { id: ITEM_A, sku: 'SKU-A', name: 'Apples' },
  quantity: '5.000000',
  quantity_fulfilled: '0.000000',
  quantity_outstanding: '5.000000',
  unit_price: '20.0000',
  unit_of_measure_code: 'EA',
  archived_at: null,
  ...over,
});
const LINE1 = line(L1, 1);
const DEL1 = line(D1, 2, { archived_at: '2026-03-01T10:00:00Z' });
const OK: OrderLinesLoad = { kind: 'ok', lines: [LINE1], orderVersion: 1 };
const OK_DELETED: DeletedOrderLinesLoad = { kind: 'ok', lines: [DEL1] };
const linesReply = (ls: SalesOrderLine[]) => json(200, { items: ls, next_cursor: null, previous_cursor: null });
/** A live draft's re-read for the full seat: the order, its lines (unit known), its deleted lines. */
const liveAgain = (o: SalesOrder = LIVE): Reply[] => [json(200, o), linesReply([LINE1]), linesReply([DEL1])];
const CHOICE_C = { id: ITEM_C, sku: 'SKU-C', name: 'Crates', unit_of_measure_code: 'BOX', supplier: null, holds_stock: true, reorder_point: null, reorder_quantity: null, archived_at: null };
const ITEMS = () => json(200, page([CHOICE_C]));
const lost: Reply = () => {
  throw new TypeError('Failed to fetch');
};
const EDIT: SalesOrderEdit = {
  warehouses: { kind: 'ok', warehouses: [{ id: MAIN_ID, code: 'MAIN', name: 'Main warehouse' }, { id: NORTH_ID, code: 'NTH', name: 'North' }] },
  addresses: { kind: 'ok', addresses: [{ id: '9d1e2f30-0000-4000-8000-00000000d001', kind: 'shipping', line: '1 High Street', city: 'Leeds', postal_code: 'LS1 1AA', country_code: 'GB' }] },
};
const WAREHOUSES_A = () => json(200, { items: [{ id: MAIN_ID, code: 'MAIN', name: 'Main warehouse' }, { id: NORTH_ID, code: 'NTH', name: 'North' }], next_cursor: null, previous_cursor: null });
const WAREHOUSES_B = () => json(200, { items: [{ id: MAIN_ID, code: 'MAIN', name: 'Main warehouse' }, { id: SOUTH_ID, code: 'STH', name: 'South' }], next_cursor: null, previous_cursor: null });
const ADDRESSES = () => json(200, { items: [{ id: '9d1e2f30-0000-4000-8000-00000000d001', kind: 'shipping', line: '1 High Street', city: 'Leeds', postal_code: 'LS1 1AA', country_code: 'GB' }], next_cursor: null, previous_cursor: null });

const ORDER_URL = `/bff/api/sales-orders/${ORDER}`;
const NOT_DRAFT = 'sales_order.is_editable_only_while_draft';
const ARCHIVED = 'sales_order.is_archived';
const CONTENTION_RULE = 'transaction.contention';
const CONTENTION = 'Some of the same records were being changed at the same moment. Nothing was saved; try again.';
/** The served sentences (developer words): never shown. */
const DECOY = 'DECOY served sentence about this sales_order that must never be shown';
const DECOY_DETAIL = 'DECOY detail that must never be shown';
const decoyed = (rule: string) => problem(409, 'business-rule-violated', { rule, message: DECOY, detail: DECOY_DETAIL });

// UX F-3 keys 41, 63, 63b, byte for byte (the copy test pins the members by reference).
const AFTER = "SO-000123 was deleted. It's now in the archived sales orders.";
const AFTER_RESTORED = 'SO-000123 was deleted, and has since been restored.';
const INTERRUPTED = "We can't tell whether SO-000123 was deleted. Press Delete order to try again.";
const ALREADY_DELETED = "SO-000123 had already been deleted somewhere else, so there was nothing to delete. It's in the archived sales orders.";
const RESTORED_MEANWHILE = "SO-000123 was deleted and restored somewhere else just now, so it's still a draft. To delete it, close this and press Delete order again.";
const NOT_DRAFT_CONFIRMED = "SO-000123 is no longer a draft: it's confirmed, so it can't be deleted. It can still be cancelled.";
const NOT_DRAFT_PARTLY = "SO-000123 is no longer a draft: it's partly shipped, so it can't be deleted. What hasn't been shipped yet can still be cancelled.";
const NOT_DRAFT_FULLY = "SO-000123 is no longer a draft: it's fully shipped, so it can't be deleted.";
const NOT_DRAFT_ON_HOLD = "SO-000123 is no longer a draft: it's on_hold, so it can't be deleted.";
const CANCELLED_MEANWHILE = "SO-000123 was cancelled meanwhile, so it can't be deleted.";
const CHANGED = "SO-000123 changed since this page was loaded, so this wasn't done. Reload the page to see where it stands.";
const TITLE = 'Delete SO-000123?';
const BODY_LINES = "It moves to the archived sales orders with its lines. Until it's restored from there, it can't be changed or confirmed.";
const BODY_EMPTY = "It moves to the archived sales orders. Until it's restored from there, it can't be changed or confirmed.";
const BODY_UNKNOWN = "It moves to the archived sales orders with any lines it has. Until it's restored from there, it can't be changed or confirmed.";
const UNSAVED = "Your unsaved changes to this draft will be lost. If it's restored, it comes back as it was last saved.";
const ADD_LOST = "We can't tell whether your new line was added. If it wasn't, what you typed will be lost.";
const DRAFT_NOTE = "This is a draft. It can be changed or deleted until it's confirmed.";
const RESTORE_AFTER_NULL = 'SO-000123 was restored as a draft, with the lines it had when it was deleted. Lines deleted on their own before then stay deleted.';
const FORBIDDEN = 'This needs the Delete and restore draft sales orders permission, which you no longer have. Your workspace administrator can grant it.';

const props = (over: Partial<SalesOrderPageProps> = {}): SalesOrderPageProps => ({
  order: LIVE,
  lines: OK,
  deletedLines: OK_DELETED,
  fulfilAccess: null,
  viewerId: VIEWER,
  canOpenCustomer: false,
  canOpenWarehouse: false,
  canReadLines: true,
  canAddLine: true,
  canEditLine: true,
  canDeleteLine: true,
  canRestoreLine: true,
  canConfirm: true,
  canCancel: true,
  canRestore: true,
  canDelete: true,
  ...over,
});
const show = (over: Partial<SalesOrderPageProps> = {}) => renderWired(<SalesOrderPage {...props(over)} />);
/** A seat that reads no lines (a delete's re-read is then the order alone). */
const LINELESS: Partial<SalesOrderPageProps> = { lines: null, deletedLines: null, canReadLines: false, canRestoreLine: false };

const region = () => screen.getByRole('heading', { level: 1 }).closest('section')!.querySelector<HTMLElement>(':scope > [role="status"]')!;
const h1 = () => screen.getByRole('heading', { level: 1 });
const dialog = () => screen.getByRole('dialog');
const deleteOrder = () => screen.getByRole('button', { name: DELETE_SALES_ORDER.action });
const noDeleteOrder = () => screen.queryByRole('button', { name: DELETE_SALES_ORDER.action });
const inDialog = (name: string) => within(dialog()).getByRole('button', { name });
const banner = () => screen.queryByText(/This draft was deleted on/);
const reread45 = () => screen.queryByText(SALES_ORDER_PAGE.rereadFailed);
const editorSave = () => screen.queryByRole('button', { name: SALES_ORDER_PAGE.save });
const qty = (n: number) => screen.getByRole('textbox', { name: EDIT_SALES_LINE.quantityName(n) });
const saveLine = (n: number) => screen.getByRole('button', { name: EDIT_SALES_LINE.saveName(n) });
const addQty = () => screen.getByRole('textbox', { name: ADD_SALES_LINE.quantityName });
const addPrice = () => screen.getByRole('textbox', { name: ADD_SALES_LINE.unitPriceName });
const warehouseSelect = () => screen.getByRole('combobox', { name: 'Warehouse' });
const pathOf = (c: Recorded) => new URL(c.url, 'http://localhost').pathname;
const requests = (calls: Recorded[]) => calls.map((c) => `${c.method} ${pathOf(c)}${new URL(c.url, 'http://localhost').search}`);

/** Opens the dialog and presses its Delete order. */
async function deleteIt(u: ReturnType<typeof userEvent.setup>) {
  await u.click(deleteOrder());
  await u.click(inDialog(DELETE_SALES_ORDER.confirm));
}
/** A refusal inside the dialog: its heading takes focus and the dialog holds `body`. */
async function refusedWith(body: string, heading: string = NOT_DELETED) {
  await waitFor(() => expect(within(dialog()).getByText(heading)).toHaveFocus());
  expect(dialog().textContent).toContain(body);
}
/** The dialog is final: Close only, no Delete order. */
function finalDialog() {
  expect(within(dialog()).queryByRole('button', { name: DELETE_SALES_ORDER.confirm })).toBeNull();
  expect(inDialog(DELETE_SALES_ORDER.close)).toBeInTheDocument();
}
/** Chooses SKU-C in the Add row (the item dialog's first read answered by the queue). */
async function chooseC(u: ReturnType<typeof userEvent.setup>) {
  await u.click(screen.getByRole('button', { name: ADD_SALES_LINE.chooseItemName }));
  await u.click(within(await screen.findByRole('dialog', { name: 'Choose an item' })).getByRole('button', { name: 'Choose SKU-C' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Choose an item' })).toBeNull());
}

describe('S-6b — Delete order: where it shows (T-B3, T-B20)', () => {
  it('T-B3 — Delete order only on a live draft with canDelete; never on confirmed, partly, fully shipped, cancelled or deleted; no Cancel order on a draft (mut: drop liveDraft; render Cancel on a draft → red)', () => {
    let r = show();
    expect(deleteOrder()).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: CANCEL_SALES_ORDER.action })).toBeNull();
    // The header on a draft: Confirm order first, then Delete order.
    const buttons = within(h1().closest('header')!).getAllByRole('button').map((b) => b.textContent);
    expect(buttons).toEqual([CONFIRM_SALES_ORDER.action, DELETE_SALES_ORDER.action]);
    r.unmount();
    r = show({ canDelete: false });
    expect(noDeleteOrder()).toBeNull();
    r.unmount();
    for (const o of [CONFIRMED, order({ status: 'partially_fulfilled', ordered_at: ORDERED }), order({ status: 'fulfilled', ordered_at: ORDERED }), order({ status: 'cancelled', ordered_at: ORDERED }), DELETED]) {
      r = show({ order: o, lines: o.archived_at === null ? OK : null, deletedLines: null });
      expect(noDeleteOrder(), `${o.status} ${o.archived_at ?? ''}`).toBeNull();
      r.unmount();
    }
  });

  it('T-B20 — the creator may delete their own draft (ADR-008 §2; mut: hide Delete for the creator → red)', async () => {
    const calls = stubFetch([empty(204), json(200, DELETED)]);
    show({ ...LINELESS, viewerId: CREATOR });
    expect(screen.getByText('Sam Rep (you)')).toBeInTheDocument();
    await deleteIt(userEvent.setup());
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    expect(calls[0]!.method).toBe('DELETE');
  });
});

describe('S-6b — Delete order: a 204 (T-B4, T-B7, T-B8, T-B9, T-B26)', () => {
  it('T-B4 — DELETE with no body and no Idempotency-Key (M8b form: idempotencyKeyRequired flipped → red)', async () => {
    const calls = stubFetch([empty(204), json(200, DELETED)]);
    show(LINELESS);
    await deleteIt(userEvent.setup());
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    expect(calls[0]!.method).toBe('DELETE');
    expect(pathOf(calls[0]!)).toBe(ORDER_URL);
    expect(calls[0]!.body ?? null).toBeNull();
    expect(calls[0]!.headers.get('Idempotency-Key')).toBeNull();
    expect(requests(calls)).toEqual([`DELETE ${ORDER_URL}`, `GET ${ORDER_URL}`]);
  });

  it('T-B7 — 204 whose re-read is a live draft (restored in between) → afterRestored; the page live with its lines and Deleted lines (mut: always after; drop committedArchived from commit → red)', async () => {
    const calls = stubFetch([empty(204), ...liveAgain()]);
    show();
    await deleteIt(userEvent.setup());
    await waitFor(() => expect(region()).toHaveTextContent(AFTER_RESTORED));
    expect(region().textContent).toBe(AFTER_RESTORED);
    expect(banner()).toBeNull();
    expect(qty(1)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: SALES_ORDER_LINES.deletedLines })).toBeInTheDocument();
    expect(deleteOrder()).toBeInTheDocument();
    expect(screen.getByText(DRAFT_NOTE)).toBeInTheDocument();
    expect(requests(calls)).toEqual([`DELETE ${ORDER_URL}`, `GET ${ORDER_URL}`, `GET ${ORDER_URL}/lines`, `GET ${ORDER_URL}/lines?archived=true`]);
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });

  it('T-B8 — 204 whose re-read fails: deletedHere hides every action, the editor, the line actions, the Deleted lines and the note; key 45 with Retry; after spoken; Retry → the deleted banner with Restore order (mut: drop deletedHere from editorShown → red)', async () => {
    stubFetch([empty(204), json(500, {}), json(200, DELETED)]);
    show({ canEdit: true, edit: EDIT });
    expect(editorSave()).toBeInTheDocument();
    const u = userEvent.setup();
    await deleteIt(u);
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    expect(reread45()).toBeInTheDocument();
    expect(noDeleteOrder()).toBeNull();
    expect(screen.queryByRole('button', { name: CONFIRM_SALES_ORDER.action })).toBeNull();
    expect(editorSave()).toBeNull();
    expect(screen.queryByRole('textbox', { name: EDIT_SALES_LINE.quantityName(1) })).toBeNull();
    expect(screen.queryByRole('button', { name: ADD_SALES_LINE.submit })).toBeNull();
    expect(screen.queryByRole('heading', { name: SALES_ORDER_LINES.deletedLines })).toBeNull();
    expect(screen.queryByText(DRAFT_NOTE)).toBeNull();
    expect(banner()).toBeNull();
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(banner()).toBeInTheDocument());
    expect(screen.getByRole('button', { name: RESTORE_SALES_ORDER.action })).toBeInTheDocument();
    expect(reread45()).toBeNull();
  });

  it('T-B9 — the 204 floor: a key-45 Retry sent before Delete, answering a live draft after the 204’s failed re-read, is dropped (mut: onDeleted not raising committedAsOf → red)', async () => {
    const retry = held();
    stubFetch([
      // A not-draft refusal whose re-read fails, then a Close whose re-read fails: key 45 stays.
      refused(NOT_DRAFT, DECOY),
      json(500, {}),
      json(500, {}),
      // Key 45's Retry, held.
      retry.reply,
      // Delete: a 204 whose re-read fails.
      empty(204),
      json(500, {}),
    ]);
    const u = userEvent.setup();
    show(LINELESS);
    await deleteIt(u);
    await refusedWith(CHANGED);
    await u.click(inDialog(DELETE_SALES_ORDER.close));
    await waitFor(() => expect(reread45()).toBeInTheDocument());
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await deleteIt(u);
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    expect(noDeleteOrder()).toBeNull();
    await act(async () => retry.release(json(200, LIVE)));
    await new Promise((r) => setTimeout(r, 20));
    expect(noDeleteOrder()).toBeNull();
    expect(screen.queryByRole('button', { name: CONFIRM_SALES_ORDER.action })).toBeNull();
    expect(screen.queryByText(DRAFT_NOTE)).toBeNull();
  });

  it('T-B26 — the body: lines ok with lines → bodyLines; ok and empty → bodyEmpty; a failed read or no line view → bodyUnknown (mut: bodyLines when the read failed → red)', async () => {
    const u = userEvent.setup();
    for (const [over, body] of [
      [{}, BODY_LINES],
      [{ lines: { kind: 'ok', lines: [], orderVersion: 1 } as OrderLinesLoad, deletedLines: null }, BODY_EMPTY],
      [{ lines: { kind: 'server-error' } as OrderLinesLoad, deletedLines: null }, BODY_UNKNOWN],
      [LINELESS, BODY_UNKNOWN],
    ] as const) {
      stubFetch([]);
      const r = show(over);
      await u.click(deleteOrder());
      expect(within(dialog()).getByRole('heading', { name: TITLE })).toBeInTheDocument();
      expect(dialog()).toHaveAccessibleDescription(body);
      // Initial focus is Go back.
      expect(inDialog(DELETE_SALES_ORDER.dismiss)).toHaveFocus();
      r.unmount();
      vi.unstubAllGlobals();
    }
  });
});

// FE-D1 order (R1-4 closeDelete; the purchasing twin), plain and under StrictMode: a `focusin` listener records the DOM at the
// moment the h1 takes focus — no dialog in the document and the after-sentence not yet written.
for (const strict of [false, true]) {
  const wrap = (ui: ReactElement) => (strict ? <StrictMode>{ui}</StrictMode> : ui);
  const suffix = strict ? ' (StrictMode)' : '';
  describe(`Delete sales order — FE-D1 order${suffix} (T-B5)`, () => {
    it('T-B5 — 204: the dialog closes, the h1 takes focus, THEN after is written; exactly one refresh, after the focus (MC-0: drop flushSync → red)', async () => {
      stubFetch([empty(204), json(200, DELETED)]);
      const u = userEvent.setup();
      const seen: string[] = [];
      nav.refresh.mockImplementation(() => seen.push('refresh'));
      renderWired(wrap(<SalesOrderPage {...props(LINELESS)} />));
      await u.click(deleteOrder());
      const atFocus: { text: boolean; dialog: boolean }[] = [];
      const onFocusIn = (e: FocusEvent) => {
        if ((e.target as HTMLElement).tagName === 'H1') {
          seen.push('focus');
          atFocus.push({ text: (region().textContent ?? '').includes(AFTER), dialog: document.querySelector('[role="dialog"]') !== null });
        }
      };
      document.addEventListener('focusin', onFocusIn);
      await u.click(inDialog(DELETE_SALES_ORDER.confirm));
      await waitFor(() => expect(region()).toHaveTextContent(AFTER));
      document.removeEventListener('focusin', onFocusIn);
      expect(atFocus[0]).toEqual({ text: false, dialog: false });
      expect(h1()).toHaveFocus();
      expect(seen[0]).toBe('focus');
      expect(seen.filter((o) => o === 'refresh')).toEqual(['refresh']);
      expect(seen.indexOf('refresh')).toBeGreaterThan(0);
      expect(banner()).toBeInTheDocument();
      nav.refresh.mockReset();
    });
  });
}

// delete-swap (R10-8; delete-swap-final-red.md H-1 branch A1 + M-1; delete-swap-design.md Revision 1 (a) (f) (g) (h) (n) (r)): a
// 204 whose own re-read answers 403/404 swaps the page to ST-4b/ST-5. Focus moves ONCE, to the swapped h1 — `closeDelete`'s
// flushSync commits the pending swap together with the close — nothing says "was deleted" (UX pin 10), the router refreshes
// once, only DELETE + GET are sent, and the dialog is gone with the view. (h) identifies the pressed button by node.
// MC-1 (`setTimeout(setSwap)`) and MC-3 (re-read in the deleted branch) are this describe's plants; (n) and (g) on a swap are
// guards only (R10-8 limit 2).
describe('Delete sales order — its own re-read hides the record (delete-swap, branch A1)', () => {
  for (const [st, answer, heading] of [
    [403, () => problem(403, 'permission-denied'), "You don't have access to sales orders."],
    [404, () => problem(404, 'not-found'), "We couldn't find that."],
  ] as const) {
    it(`T-B6 — a 204 whose re-read answers ${st}: focus moves once, to "${heading}"; nothing says it was deleted; one refresh; no dialog (MC-2: drop the refresh → red)`, async () => {
      const calls = stubFetch([empty(204), answer()]);
      const u = userEvent.setup();
      show(LINELESS);
      await u.click(deleteOrder());
      const pressed = inDialog(DELETE_SALES_ORDER.confirm);
      const stops: EventTarget[] = [];
      const rec = (e: FocusEvent) => {
        if (e.target !== null) stops.push(e.target);
      };
      document.addEventListener('focusin', rec);
      try {
        await u.click(pressed);
        await screen.findByRole('heading', { level: 1, name: heading });
        await new Promise((t) => setTimeout(t, 50));
      } finally {
        document.removeEventListener('focusin', rec);
      }
      // (h) every focus stop after the pressed button's own: exactly the swapped h1 (all elements, not only headings).
      const at = stops.indexOf(pressed);
      expect(at).toBeGreaterThanOrEqual(0);
      const after = stops.slice(at + 1) as HTMLElement[];
      expect(after.map((t) => `${t.tagName} ${t.textContent?.trim()}`)).toEqual([`H1 ${heading}`]);
      // (a)
      expect(screen.getByRole('heading', { level: 1, name: heading })).toHaveFocus();
      expect(after[0]).toBe(screen.getByRole('heading', { level: 1, name: heading }));
      // (n) UX pin 10: neither after-sentence anywhere.
      expect(document.body.textContent).not.toContain(AFTER);
      expect(document.body.textContent).not.toContain(AFTER_RESTORED);
      // (r)
      expect(nav.refresh).toHaveBeenCalledTimes(1);
      // (f) / (g)
      expect(calls.map((c) => c.method)).toEqual(['DELETE', 'GET']);
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  }
});

describe('S-6b — a repeat press answered not-a-draft (T-B27b)', () => {
  it('T-B27b (commit RED M-1) — a lost answer, then a not-a-draft 409 whose re-read fails → changedSinceLoaded, final; nothing says it was deleted, no refresh, the actions kept (mut: honour the flag on a not-draft refusal → red)', async () => {
    stubFetch([lost, refused(NOT_DRAFT, DECOY), json(500, {})]);
    const u = userEvent.setup();
    show(LINELESS);
    await deleteIt(u);
    await refusedWith(INTERRUPTED, COULD_NOT_REACH);
    await u.click(inDialog(DELETE_SALES_ORDER.confirm));
    await refusedWith(CHANGED);
    finalDialog();
    expect(dialog()).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(AFTER);
    expect(nav.refresh).not.toHaveBeenCalled();
    await u.click(inDialog(DELETE_SALES_ORDER.close));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(region().textContent ?? '').not.toContain(AFTER);
    expect(deleteOrder()).toBeInTheDocument();
    expect(screen.getByRole('button', { name: CONFIRM_SALES_ORDER.action })).toBeInTheDocument();
  });
});

describe('S-6b — Delete order: refusals (T-B10, T-B11, T-B12, T-B15, T-B16, T-B30)', () => {
  it('T-B10 — 409 not-draft, named by the re-read status: confirmed, partly, fully shipped, cancelled, and an unknown status as served; all final; the DOM never holds sales_order or a known served status code (mut: one form for all; index SALES_STATUS[status] directly → red)', async () => {
    const u = userEvent.setup();
    for (const [o, body] of [
      [CONFIRMED, NOT_DRAFT_CONFIRMED],
      [order({ status: 'partially_fulfilled', ordered_at: ORDERED }), NOT_DRAFT_PARTLY],
      [order({ status: 'fulfilled', ordered_at: ORDERED }), NOT_DRAFT_FULLY],
      [order({ status: 'cancelled', ordered_at: ORDERED }), CANCELLED_MEANWHILE],
      [order({ status: 'on_hold', ordered_at: ORDERED }), NOT_DRAFT_ON_HOLD],
    ] as const) {
      stubFetch([refused(NOT_DRAFT, DECOY), json(200, o)]);
      const r = show(LINELESS);
      await deleteIt(u);
      await refusedWith(body);
      finalDialog();
      expect(document.body.textContent).not.toContain('sales_order');
      if (o.status !== 'on_hold') {
        expect(document.body.textContent).not.toContain('partially_fulfilled');
        expect(document.body.textContent).not.toMatch(/\bfulfilled\b/);
      }
      r.unmount();
      vi.unstubAllGlobals();
    }
  });

  it('T-B11 — 409 not-draft whose re-read is a live draft → refused without a message, final, Close only (mut: route it through contention → red)', async () => {
    stubFetch([refused(NOT_DRAFT, DECOY), json(200, LIVE)]);
    show(LINELESS);
    await deleteIt(userEvent.setup());
    await refusedWith(REFUSED_WITHOUT_MESSAGE);
    finalDialog();
  });

  it('T-B12 — 409 is_archived, no flag: re-read deleted → alreadyDeleted (UX FINAL’s current string), final; failed → changedSinceLoaded, final; live draft → restoredMeanwhile, final (mut: swap the mappings; make restoredMeanwhile contention → red)', async () => {
    const u = userEvent.setup();
    for (const [reread, body] of [
      [json(200, DELETED), ALREADY_DELETED],
      [json(500, {}), CHANGED],
      [json(200, LIVE), RESTORED_MEANWHILE],
    ] as const) {
      stubFetch([refused(ARCHIVED, DECOY), reread]);
      const r = show(LINELESS);
      await deleteIt(u);
      await refusedWith(body);
      finalDialog();
      r.unmount();
      vi.unstubAllGlobals();
    }
  });

  it('T-B15 — contention → its served sentence, Delete kept; 403 → the permission label, Delete kept; 404 → the default, final (mut: make contention final → red)', async () => {
    const u = userEvent.setup();
    let calls = stubFetch([refused(CONTENTION_RULE, CONTENTION)]);
    let r = show(LINELESS);
    await deleteIt(u);
    await refusedWith(CONTENTION);
    expect(inDialog(DELETE_SALES_ORDER.confirm)).toBeInTheDocument();
    expect(calls).toHaveLength(1);
    r.unmount();
    vi.unstubAllGlobals();
    calls = stubFetch([problem(403, 'permission-denied')]);
    r = show(LINELESS);
    await deleteIt(u);
    await refusedWith(FORBIDDEN);
    expect(inDialog(DELETE_SALES_ORDER.confirm)).toBeInTheDocument();
    expect(calls).toHaveLength(1);
    r.unmount();
    vi.unstubAllGlobals();
    calls = stubFetch([problem(404, 'not-found')]);
    r = show(LINELESS);
    await deleteIt(u);
    await refusedWith(PAGE_STATES.notFoundInline);
    finalDialog();
    expect(calls).toHaveLength(1);
  });

  it('T-B16 — a decoy message and detail on every Delete refusal except contention never appear (mut: render detail → red)', async () => {
    const u = userEvent.setup();
    for (const replies of [
      [decoyed(NOT_DRAFT), json(200, CONFIRMED)],
      [decoyed(NOT_DRAFT), json(200, LIVE)],
      [decoyed(NOT_DRAFT), json(500, {})],
      [decoyed(ARCHIVED), json(200, DELETED)],
      [decoyed(ARCHIVED), json(500, {})],
      [decoyed(ARCHIVED), json(200, LIVE)],
      [decoyed('sales_order.something_else')],
    ]) {
      stubFetch(replies);
      const r = show(LINELESS);
      await deleteIt(u);
      await waitFor(() => expect(within(dialog()).getByText(NOT_DELETED)).toHaveFocus());
      expect(document.body.textContent).not.toContain(DECOY);
      expect(document.body.textContent).not.toContain(DECOY_DETAIL);
      r.unmount();
      vi.unstubAllGlobals();
    }
  });

  it('T-B30 — a 422 with violations and a decoy detail → refused without a message, final; the detail absent; no re-read (mut: render detail → red)', async () => {
    const calls = stubFetch([problem(422, 'validation-failed', { detail: DECOY_DETAIL, errors: [{ pointer: '/x', code: 'y', message: 'served 422 words' }] })]);
    show(LINELESS);
    await deleteIt(userEvent.setup());
    await refusedWith(REFUSED_WITHOUT_MESSAGE);
    finalDialog();
    expect(document.body.textContent).not.toContain(DECOY_DETAIL);
    expect(document.body.textContent).not.toContain('served 422 words');
    expect(calls).toHaveLength(1);
  });
});

describe('S-6b — a lost answer and the repeat press (T-B13, T-B14, T-B27)', () => {
  it('T-B13 — a lost answer → interrupted, Delete order kept, no re-read in the cut (mut: re-read on unreachable → red)', async () => {
    const calls = stubFetch([lost]);
    show(LINELESS);
    await deleteIt(userEvent.setup());
    await refusedWith(INTERRUPTED, COULD_NOT_REACH);
    expect(inDialog(DELETE_SALES_ORDER.confirm)).toBeInTheDocument();
    expect(calls).toHaveLength(1);
  });

  it('T-B13 — a 5xx → WENT_WRONG with interrupted, Delete order kept', async () => {
    const calls = stubFetch([json(500, {})]);
    show(LINELESS);
    await deleteIt(userEvent.setup());
    await refusedWith(INTERRUPTED, WENT_WRONG);
    expect(inDialog(DELETE_SALES_ORDER.confirm)).toBeInTheDocument();
    expect(calls).toHaveLength(1);
  });

  it('T-B14 — a press after interrupted: 409 is_archived + deleted → closes as deleted (h1, after, one refresh); with no flag → alreadyDeleted; interrupted, Go back whose re-read fails, reopen → still closes as deleted (mut: drop deleteInterrupted → red)', async () => {
    const u = userEvent.setup();
    // The flag set by a lost answer: the repeat press closes as deleted.
    stubFetch([lost, refused(ARCHIVED, DECOY), json(200, DELETED)]);
    let r = show(LINELESS);
    await deleteIt(u);
    await refusedWith(INTERRUPTED, COULD_NOT_REACH);
    await u.click(inDialog(DELETE_SALES_ORDER.confirm));
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(h1()).toHaveFocus();
    expect(banner()).toBeInTheDocument();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    r.unmount();
    vi.unstubAllGlobals();
    nav.refresh.mockReset();
    // No flag: alreadyDeleted, UX FINAL's current string.
    stubFetch([refused(ARCHIVED, DECOY), json(200, DELETED)]);
    r = show(LINELESS);
    await deleteIt(u);
    await refusedWith(ALREADY_DELETED);
    finalDialog();
    r.unmount();
    vi.unstubAllGlobals();
    // Interrupted, then Go back whose re-read fails (nothing committed, the flag kept), then the reopened dialog's press.
    stubFetch([lost, json(500, {}), refused(ARCHIVED, DECOY), json(200, DELETED)]);
    r = show(LINELESS);
    await deleteIt(u);
    await refusedWith(INTERRUPTED, COULD_NOT_REACH);
    await u.click(inDialog(DELETE_SALES_ORDER.dismiss));
    await waitFor(() => expect(reread45()).toBeInTheDocument());
    await deleteIt(u);
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });

  it('a 403 in between says nothing about the lost press (FE-R58): the next one still closes as deleted, never "somewhere else"', async () => {
    stubFetch([lost, problem(403, 'permission-denied'), refused(ARCHIVED, DECOY), json(200, DELETED)]);
    const u = userEvent.setup();
    show(LINELESS);
    await deleteIt(u);
    await refusedWith(INTERRUPTED, COULD_NOT_REACH);
    await u.click(inDialog(DELETE_SALES_ORDER.confirm));
    await refusedWith(FORBIDDEN, CANT_TELL);
    await u.click(inDialog(DELETE_SALES_ORDER.confirm));
    await waitFor(() => expect(region().textContent).toBe(AFTER));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });

  it('a 404 after a lost answer: "can’t tell", never "Not deleted" (FE-R89)', async () => {
    stubFetch([lost, problem(404, 'not-found')]);
    const u = userEvent.setup();
    show(LINELESS);
    await deleteIt(u);
    await refusedWith(INTERRUPTED, COULD_NOT_REACH);
    await u.click(inDialog(DELETE_SALES_ORDER.confirm));
    await refusedWith(PAGE_STATES.notFoundInline, CANT_TELL);
    expect(dialog()).not.toHaveTextContent('Not deleted');
  });

  it('T-B27 (row 3) — flag set, then 409 is_archived whose re-read fails → closes as deleted: after plus key 45; a 404 re-read → a silent swap (mut: map to changedSinceLoaded when flagged → red)', async () => {
    const u = userEvent.setup();
    stubFetch([lost, refused(ARCHIVED, DECOY), json(500, {})]);
    let r = show(LINELESS);
    await deleteIt(u);
    await refusedWith(INTERRUPTED, COULD_NOT_REACH);
    await u.click(inDialog(DELETE_SALES_ORDER.confirm));
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(reread45()).toBeInTheDocument();
    expect(noDeleteOrder()).toBeNull();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    r.unmount();
    vi.unstubAllGlobals();
    nav.refresh.mockReset();
    stubFetch([lost, refused(ARCHIVED, DECOY), problem(404, 'not-found')]);
    r = show(LINELESS);
    await deleteIt(u);
    await refusedWith(INTERRUPTED, COULD_NOT_REACH);
    await u.click(inDialog(DELETE_SALES_ORDER.confirm));
    await screen.findByRole('heading', { level: 1, name: "We couldn't find that." });
    expect(document.body.textContent).not.toContain(AFTER);
    expect(document.body.textContent).not.toContain(CHANGED);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

// FE-R91: an answer that says nothing about a lost press is "can't tell", never "Not deleted".
describe('S-6b — a lost answer, then one that says nothing about it', () => {
  it.each([
    ['busy', () => refused(CONTENTION_RULE, CONTENTION)],
    ['a refusal that names no reason', () => refused('', '')],
  ])('%s in between: "can’t tell", Delete order kept; the next press closes as deleted', async (_, answer) => {
    stubFetch([lost, answer(), refused(ARCHIVED, DECOY), json(200, DELETED)]);
    const u = userEvent.setup();
    show(LINELESS);
    await deleteIt(u);
    await refusedWith(INTERRUPTED, COULD_NOT_REACH);
    await u.click(inDialog(DELETE_SALES_ORDER.confirm));
    await refusedWith(INTERRUPTED, WENT_WRONG);
    expect(dialog()).not.toHaveTextContent(/Not deleted|Nothing was saved/);
    await u.click(inDialog(DELETE_SALES_ORDER.confirm));
    await waitFor(() => expect(region().textContent).toBe(AFTER));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });

  it('refused as not a draft, and it reads as a live draft: that reading settles the lost press, so it is the plain refusal', async () => {
    stubFetch([lost, refused(NOT_DRAFT, DECOY), json(200, LIVE)]);
    const u = userEvent.setup();
    show(LINELESS);
    await deleteIt(u);
    await refusedWith(INTERRUPTED, COULD_NOT_REACH);
    await u.click(inDialog(DELETE_SALES_ORDER.confirm));
    await refusedWith(REFUSED_WITHOUT_MESSAGE);
    finalDialog();
  });
});

// FE-R90: backing out after a lost answer, or Retry after that reading failed, says what a repeated press would.
describe('S-6b — a lost answer, then Go back or Retry', () => {
  type U = ReturnType<typeof userEvent.setup>;
  const loseTheAnswer = async (u: U) => {
    await deleteIt(u);
    await refusedWith(INTERRUPTED, COULD_NOT_REACH);
  };
  const goBack = (u: U) => u.click(inDialog(DELETE_SALES_ORDER.dismiss));
  const retry = async (u: U) => {
    await waitFor(() => expect(reread45()).toBeInTheDocument());
    await u.click(screen.getByRole('button', { name: 'Retry' }));
  };
  const settle = () => act(() => new Promise((t) => setTimeout(t, 30)));

  it('found deleted: the h1 takes focus, then it says so; one refresh', async () => {
    const calls = stubFetch([lost, json(200, DELETED)]);
    const u = userEvent.setup();
    show(LINELESS);
    await loseTheAnswer(u);
    const atFocus: string[] = [];
    const onFocusIn = (e: FocusEvent) => {
      if ((e.target as HTMLElement).tagName === 'H1') atFocus.push(region().textContent ?? '');
    };
    document.addEventListener('focusin', onFocusIn);
    await goBack(u);
    await waitFor(() => expect(region().textContent).toBe(AFTER));
    document.removeEventListener('focusin', onFocusIn);
    expect(atFocus.length).toBeGreaterThan(0);
    expect(atFocus.filter((t) => t !== '')).toEqual([]);
    expect(h1()).toHaveFocus();
    expect(banner()).toBeInTheDocument();
    await settle();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    expect(calls.map((c) => c.method)).toEqual(['DELETE', 'GET']);
  });

  it('found confirmed: that is not a delete, so nothing is said and nothing refreshed', async () => {
    const calls = stubFetch([lost, json(200, CONFIRMED)]);
    const u = userEvent.setup();
    show(LINELESS);
    await loseTheAnswer(u);
    await goBack(u);
    await waitFor(() => expect(calls).toHaveLength(2));
    await waitFor(() => expect(h1()).toHaveFocus());
    await settle();
    expect(region().textContent).toBe('');
    expect(nav.refresh).not.toHaveBeenCalled();
  });

  it('the order can’t be read, then Retry finds it deleted: it is said once; one refresh', async () => {
    stubFetch([lost, json(500, {}), json(200, DELETED)]);
    const u = userEvent.setup();
    show(LINELESS);
    // Before the dialog opens: it hides the page from queries by role.
    const spoken = textsOf(region());
    await loseTheAnswer(u);
    await goBack(u);
    await retry(u);
    await waitFor(() => expect(region().textContent).toBe(AFTER));
    await settle();
    spoken.stop();
    expect(spoken.texts.filter((t) => t !== '')).toEqual([AFTER]);
    expect(h1()).toHaveFocus();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });

  it('a slow reading from before a second lost press doesn’t settle it: nothing is said behind the window, and it is said after Go back', async () => {
    const late = held();
    const calls = stubFetch([lost, late.reply, lost, json(200, DELETED)]);
    const u = userEvent.setup();
    show(LINELESS);
    // Before the dialog opens: it hides the page from queries by role.
    const status = region();
    await loseTheAnswer(u);
    await goBack(u);
    await waitFor(() => expect(calls).toHaveLength(2));
    await loseTheAnswer(u);
    late.release(json(200, DELETED));
    await waitFor(() => expect(banner()).toBeInTheDocument());
    await settle();
    expect(dialog()).toHaveTextContent(INTERRUPTED);
    expect(status.textContent).toBe('');
    expect(nav.refresh).not.toHaveBeenCalled();
    await goBack(u);
    await waitFor(() => expect(region().textContent).toBe(AFTER));
    await settle();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(4);
  });

  it('pressed again and answered 204, but the order can’t be read: Retry finds it deleted and adds nothing', async () => {
    stubFetch([lost, empty(204), json(500, {}), json(200, DELETED)]);
    const u = userEvent.setup();
    show(LINELESS);
    await loseTheAnswer(u);
    await u.click(inDialog(DELETE_SALES_ORDER.confirm));
    await waitFor(() => expect(region().textContent).toBe(AFTER));
    await retry(u);
    await waitFor(() => expect(banner()).toBeInTheDocument());
    await waitFor(() => expect(h1()).toHaveFocus());
    await settle();
    // The same sentence said again would not change the region; a second refresh would show.
    expect(region().textContent).toBe(AFTER);
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });
});

describe('S-6b — block and warn rules (T-B17, T-B18, T-B24)', () => {
  it('T-B17 — Delete order opens nothing while a header Save is in flight, and opens after it settles (mut: drop headerSaving from openDelete → red)', async () => {
    const save = held();
    const north = order({ warehouse: { id: NORTH_ID, name: 'North' } });
    stubFetch([save.reply, json(200, north)]);
    const u = userEvent.setup();
    show({ ...LINELESS, canEdit: true, edit: EDIT });
    await u.selectOptions(warehouseSelect(), NORTH_ID);
    await u.click(editorSave()!);
    await u.click(deleteOrder());
    expect(screen.queryByRole('dialog')).toBeNull();
    await act(async () => save.release(json(200, north)));
    await waitFor(() => expect(document.body.textContent).toContain(SALES_ORDER_PAGE.saved('SO-000123')));
    await u.click(deleteOrder());
    expect(dialog()).toBeInTheDocument();
  });

  it('T-B17 — Delete order opens nothing while a line write is in flight, and opens after it settles', async () => {
    const write = held();
    const seven = line(L1, 1, { quantity: '7.000000', quantity_outstanding: '7.000000' });
    stubFetch([write.reply, json(200, LIVE), linesReply([seven]), linesReply([DEL1]), linesReply([DEL1])]);
    const u = userEvent.setup();
    show();
    await u.clear(qty(1));
    await u.type(qty(1), '7');
    await u.click(saveLine(1));
    await u.click(deleteOrder());
    expect(screen.queryByRole('dialog')).toBeNull();
    await act(async () => write.release(json(200, seven)));
    await waitFor(() => expect(document.body.textContent).toContain(EDIT_SALES_LINE.saved(1)));
    await u.click(deleteOrder());
    expect(dialog()).toBeInTheDocument();
  });

  it('T-B18 — the warning: each source alone gives its member, both give unsavedLost then addInterruptedLost, clean gives none; Delete never aria-disabled; the snapshot is taken at open (mut: drop "interrupted"; route into unavailableReason; drop each source → red)', async () => {
    const u = userEvent.setup();
    const opened = async (description: string) => {
      expect(deleteOrder()).not.toHaveAttribute('aria-disabled');
      await u.click(deleteOrder());
      expect(dialog()).toHaveAccessibleDescription(description);
      await u.click(inDialog(DELETE_SALES_ORDER.dismiss));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    };
    // Clean: the body alone.
    stubFetch([]);
    let r = show({ canEdit: true, edit: EDIT });
    await opened(BODY_LINES);
    // The header: a changed field; undone, the warning goes (the snapshot is taken at each open).
    await u.selectOptions(warehouseSelect(), NORTH_ID);
    await opened(`${UNSAVED} ${BODY_LINES}`);
    await u.selectOptions(warehouseSelect(), MAIN_ID);
    await opened(BODY_LINES);
    // A shown line row with typed text.
    await u.clear(qty(1));
    await u.type(qty(1), '7');
    await opened(`${UNSAVED} ${BODY_LINES}`);
    r.unmount();
    vi.unstubAllGlobals();
    // Typed line text hidden by a lines read that fails (a refused line Save re-reads the order and its lines).
    stubFetch([refused(NOT_DRAFT, 'x'), json(200, LIVE), json(500, {})]);
    r = show();
    await u.clear(qty(1));
    await u.type(qty(1), '7');
    await u.click(saveLine(1));
    await waitFor(() => expect(screen.getByText(SALES_ORDER_LINES.loadFailed)).toBeInTheDocument());
    await opened(`${UNSAVED} ${BODY_UNKNOWN}`);
    r.unmount();
    vi.unstubAllGlobals();
    // The Add row holding entries.
    stubFetch([]);
    r = show();
    await u.type(addQty(), '2');
    await opened(`${UNSAVED} ${BODY_LINES}`);
    r.unmount();
    vi.unstubAllGlobals();
    // An interrupted Add: addInterruptedLost alone; with a changed header too: both, in order.
    stubFetch([ITEMS(), lost]);
    r = show({ canEdit: true, edit: EDIT });
    await chooseC(u);
    await u.type(addQty(), '2');
    await u.type(addPrice(), '3');
    await u.click(screen.getByRole('button', { name: ADD_SALES_LINE.submit }));
    await waitFor(() => expect(screen.getByText(COULD_NOT_REACH)).toBeInTheDocument());
    await opened(`${ADD_LOST} ${BODY_LINES}`);
    await u.selectOptions(warehouseSelect(), NORTH_ID);
    await opened(`${UNSAVED} ${ADD_LOST} ${BODY_LINES}`);
  });

  it('T-B24 (S-5 A-12 carry) — Cancel order opens nothing while a header Save is in flight (held PATCH; the reading flipped to confirmed by a key-45 Retry), and opens after it settles (mut: drop headerSaving from openCancel → red)', async () => {
    const save = held();
    stubFetch([
      // A Delete refusal with no message, then a Close whose re-read fails: key 45.
      refused('sales_order.something_else', DECOY),
      json(500, {}),
      // The header Save's PATCH, held.
      save.reply,
      // Key 45's Retry: confirmed elsewhere.
      json(200, CONFIRMED),
      // The Save's own re-read after its refusal.
      json(200, CONFIRMED),
    ]);
    const u = userEvent.setup();
    show({ ...LINELESS, canEdit: true, edit: EDIT });
    await deleteIt(u);
    await refusedWith(REFUSED_WITHOUT_MESSAGE);
    await u.click(inDialog(DELETE_SALES_ORDER.close));
    await waitFor(() => expect(reread45()).toBeInTheDocument());
    await u.selectOptions(warehouseSelect(), NORTH_ID);
    await u.click(editorSave()!);
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    const cancel = await screen.findByRole('button', { name: CANCEL_SALES_ORDER.action });
    await u.click(cancel);
    expect(screen.queryByRole('dialog')).toBeNull();
    await act(async () => save.release(refused(NOT_DRAFT, 'x')));
    await waitFor(() => expect(screen.getByText(SALES_ORDER_PAGE.noLongerDraft('SO-000123', 'confirmed'))).toBeInTheDocument());
    await u.click(screen.getByRole('button', { name: CANCEL_SALES_ORDER.action }));
    expect(dialog()).toBeInTheDocument();
  });
});

describe('S-6b — closing after an answer (T-B19)', () => {
  it('T-B19 (X-1) — Go back after an answer re-reads: not a live draft → the h1 takes focus; a live draft → focus on Delete order; nothing announced in either case (mut: always focus the h1; announce after on a deleted reading → red)', async () => {
    const u = userEvent.setup();
    for (const [reread, target] of [
      [json(200, CONFIRMED), 'h1'],
      [json(200, DELETED), 'h1'],
      [json(200, LIVE), 'delete'],
    ] as const) {
      const calls = stubFetch([refused(CONTENTION_RULE, CONTENTION), reread]);
      const r = show(LINELESS);
      await deleteIt(u);
      await refusedWith(CONTENTION);
      await u.click(inDialog(DELETE_SALES_ORDER.dismiss));
      await waitFor(() => expect(calls).toHaveLength(2));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await new Promise((t) => setTimeout(t, 20));
      if (target === 'h1') expect(h1()).toHaveFocus();
      else expect(deleteOrder()).toHaveFocus();
      expect(region().textContent).toBe('');
      expect(nav.refresh).not.toHaveBeenCalled();
      r.unmount();
      vi.unstubAllGlobals();
    }
  });
});

describe('S-6b — Delete and Restore in one mount (T-B25, T-B29, T-B31)', () => {
  // T-B25 releases R1 before R2 (the S-6a RED M-1 variant; s6b-progress.md D-6): R1-9's order, R2 then R1, cannot go red while
  // `OrderHeaderForm` keeps the loads it mounted with, so a late older list is unobservable there.
  it('T-B25 (H-1, M-F2) — Restore with ListWarehouses R1 held; Delete → 204, re-read deleted; Restore again (R2 held); R1 released with list A first: no editor yet; R2 answers list B: the editor offers B (mut: drop the editGen check → the editor mounts with A → red)', async () => {
    const r1 = held();
    const r2 = held();
    stubFetch([
      // Restore 1, its re-read, then onRestored's ListWarehouses (R1, held).
      json(200, LIVE),
      json(200, LIVE),
      r1.reply,
      // Delete, its re-read.
      empty(204),
      json(200, DELETED),
      // Restore 2, its re-read, then its ListWarehouses (R2, held).
      json(200, LIVE),
      json(200, LIVE),
      r2.reply,
      // R1's address read once R1 is released, then R2's.
      ADDRESSES(),
      ADDRESSES(),
    ]);
    const u = userEvent.setup();
    show({ ...LINELESS, order: DELETED, canEdit: true, edit: null });
    await u.click(screen.getByRole('button', { name: RESTORE_SALES_ORDER.action }));
    await waitFor(() => expect(region()).toHaveTextContent(RESTORE_AFTER_NULL));
    await deleteIt(u);
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    await u.click(screen.getByRole('button', { name: RESTORE_SALES_ORDER.action }));
    await waitFor(() => expect(region()).toHaveTextContent(RESTORE_AFTER_NULL));
    // The older press's reads land first: they belong to an older Restore press and are dropped.
    await act(async () => r1.release(WAREHOUSES_A()));
    await new Promise((t) => setTimeout(t, 30));
    expect(editorSave()).toBeNull();
    await act(async () => r2.release(WAREHOUSES_B()));
    await waitFor(() => expect(editorSave()).toBeInTheDocument());
    const options = within(warehouseSelect())
      .getAllByRole('option')
      .map((o) => o.textContent ?? '');
    expect(options.some((t) => t.includes('South'))).toBe(true);
    expect(options.some((t) => t.includes('North'))).toBe(false);
  });

  it('T-B29 (RED L-4) — delete → restore → delete in one mount speaks after both times: each press empties the region first, so the second identical after is a change; and two deletes with only a Retry between them give after twice (mut: drop onDeleteStarted={clear} → red)', async () => {
    const u = userEvent.setup();
    stubFetch([empty(204), json(200, DELETED), json(200, LIVE), json(200, LIVE), empty(204), json(200, DELETED)]);
    let r = show(LINELESS);
    let spoken = textsOf(region());
    await deleteIt(u);
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    await u.click(screen.getByRole('button', { name: RESTORE_SALES_ORDER.action }));
    await waitFor(() => expect(region()).toHaveTextContent(RESTORE_AFTER_NULL));
    await deleteIt(u);
    await waitFor(() => expect(banner()).toBeInTheDocument());
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    spoken.stop();
    const restoredAt = spoken.texts.indexOf(RESTORE_AFTER_NULL);
    expect(restoredAt).toBeGreaterThan(0);
    expect(spoken.texts.slice(0, restoredAt)).toContain(AFTER);
    expect(spoken.texts.slice(restoredAt + 1)).toEqual(['', AFTER]);
    r.unmount();
    vi.unstubAllGlobals();
    // Delete whose re-read fails (after, key 45), a Retry that reads it live again (it writes nothing to the region), then
    // Delete again: the same sentence word for word, given again because the press emptied the region first.
    stubFetch([empty(204), json(500, {}), json(200, LIVE), empty(204), json(200, DELETED)]);
    r = show(LINELESS);
    spoken = textsOf(region());
    await deleteIt(u);
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(deleteOrder()).toBeInTheDocument());
    await deleteIt(u);
    await waitFor(() => expect(banner()).toBeInTheDocument());
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    spoken.stop();
    expect(spoken.texts.filter((s) => s === AFTER)).toHaveLength(2);
  });

  it('T-B31 (M-F2) — Restore on a page loaded deleted with the editor reads held; Delete → 204 whose re-read is a live draft (afterRestored); the reads released: the editor appears (mut: bump editGen in onDeleted → no editor → red)', async () => {
    const warehouses = held();
    stubFetch([json(200, LIVE), json(200, LIVE), warehouses.reply, empty(204), json(200, LIVE), ADDRESSES()]);
    const u = userEvent.setup();
    show({ ...LINELESS, order: DELETED, canEdit: true, edit: null });
    await u.click(screen.getByRole('button', { name: RESTORE_SALES_ORDER.action }));
    await waitFor(() => expect(region()).toHaveTextContent(RESTORE_AFTER_NULL));
    expect(editorSave()).toBeNull();
    await deleteIt(u);
    await waitFor(() => expect(region()).toHaveTextContent(AFTER_RESTORED));
    await act(async () => warehouses.release(WAREHOUSES_A()));
    await waitFor(() => expect(editorSave()).toBeInTheDocument());
  });
});
