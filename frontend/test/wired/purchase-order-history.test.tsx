import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), refresh: nav.refresh }), usePathname: () => '/purchase-orders/x' }));
import { BffProvider } from '@/app/(app)/BffProvider';
import type { PageHistory } from '@/app/(app)/HistorySection';
import { PurchaseOrderPage, type PurchaseOrderPageProps } from '@/app/(app)/purchase-orders/[id]/PurchaseOrderPage';
import { TooltipProvider } from '@/components/ui/Tooltip';
import type { PurchaseOrder, PurchaseOrderLine } from '@/lib/api/purchasing';
import type { HistoryRow } from '@/lib/audit/load';
import type { LinesLoad } from '@/lib/purchasing/load';
import { SID, TZ, VIEWER_ID, empty, held, json, page, problem, refused, stubFetch, type Reply } from './harness';

// The purchase order page's History: where it stands, and that it is read again whenever the page shows the order in another state,
// by whatever path the page learned of it. A status above a History that doesn't account for it would be a false record.

afterEach(() => {
  vi.unstubAllGlobals();
  nav.refresh.mockClear();
});

const OID = 'd1b2c3d4-0000-4000-8000-000000000001';
const W1 = { id: 'c1b2c3d4-0000-4000-8000-0000000000b1', code: 'MAIN', name: 'Main warehouse' };
const W2 = { id: 'c1b2c3d4-0000-4000-8000-0000000000b2', code: 'EAST', name: 'East depot' };
const BEA = { id: 'e1b2c3d4-0000-4000-8000-000000000001', display_name: 'Bea Buyer' };
const ADA = { id: '0b7c1f9e-3f4a-4c8e-9d2b-5a6e7f8091a2', display_name: 'Ada Lovelace' };
const DRAFT: PurchaseOrder = {
  id: OID,
  order_number: 'PO-000001',
  status: 'draft',
  supplier: { id: 'c1b2c3d4-0000-4000-8000-0000000000a1', name: 'Acme Supplies' },
  warehouse: { id: W1.id, name: W1.name },
  currency_code: 'GBP',
  total_amount: '50.0000',
  ordered_at: null,
  expected_at: null,
  created_by: BEA,
  archived_at: null,
  version: 1,
};
const ORDERED: PurchaseOrder = { ...DRAFT, status: 'ordered', ordered_at: '2026-03-05T09:00:00Z' };
const CANCELLED: PurchaseOrder = { ...DRAFT, status: 'cancelled' };
const DELETED: PurchaseOrder = { ...DRAFT, archived_at: '2026-03-04T11:00:00Z' };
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
const LINES: LinesLoad = { kind: 'ok', lines: [line(1), line(2)], nextCursor: null, orderVersion: 1 };
const row = (n: number, event_type: string, who = ADA): HistoryRow => ({
  id: `a1b2c3d4-0000-4000-8000-${String(n).padStart(12, '0')}`,
  occurred_at: `2026-03-0${n}T09:00:00Z`,
  event_type,
  actor: who,
  who: who.display_name,
  subject_type: 'purchase_order',
  subject_id: OID,
  expected_date_change: null,
  note: null,
});
let reads = 0;
const historyOf = (...items: HistoryRow[]): PageHistory => ({ subject: { type: 'purchase_order', id: OID }, load: { kind: 'ok', items, nextCursor: null, previousCursor: null }, readId: `read-${(reads += 1)}`, viewerId: VIEWER_ID });

/** The buyer's page, with every action a draft offers. */
const ui = (over: Partial<PurchaseOrderPageProps> = {}) => (
  <TooltipProvider>
    <BffProvider session={{ sid: SID, tz: TZ }} reload={() => {}}>
      <PurchaseOrderPage
        order={DRAFT}
        lines={LINES}
        viewerId={VIEWER_ID}
        canRestore
        canReadLines
        canOpenSupplier={false}
        canOpenWarehouse={false}
        canOpenItem={false}
        edit={{ warehouses: { kind: 'ok', warehouses: [W1, W2] } }}
        add={{ catalogue: { kind: 'ok', entries: [{ id: 'b1b2c3d4-0000-4000-8000-000000000007', inventory_item: { id: 'a1b2c3d4-0000-4000-8000-000000000007', sku: 'BOLT-7', name: 'Bolt' }, unit_cost: '1.0000', currency_code: 'GBP', unit_of_measure_code: 'EA' }] } }}
        canDeleteLine
        canEditLine
        canRestoreLine
        deletedLines={{ kind: 'ok', lines: [line(3, { archived_at: '2026-03-04T11:00:00Z' })], nextCursor: null }}
        canDelete
        canCancel
        canApprove
        history={historyOf()}
        {...over}
      />
    </BffProvider>
  </TooltipProvider>
);
const h1 = () => screen.getByRole('heading', { level: 1 });
const heading = () => screen.getByRole('heading', { level: 2, name: 'History' });
const history = () => heading().closest('section')!;
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const inDialog = (name: string) => within(screen.getByRole('dialog')).getByRole('button', { name });
type U = ReturnType<typeof userEvent.setup>;
/** Long enough for a refresh that shouldn't happen to happen. */
const settle = () => act(() => new Promise((r) => setTimeout(r, 50)));

const NOT_DRAFT = () => refused('purchase_order.is_editable_only_while_draft', "This purchase order has been approved, so only its expected delivery can be changed.");
const ILLEGAL = () => refused('purchase_order.status_transition_is_legal', 'The server’s own words.');
const REREAD_FAILED = "We couldn't load this purchase order again, so what's shown may be out of date.";
const LINES_REPLY = () => json(200, page([line(1), line(2)]));

describe('/purchase-orders/[id] — the History section', () => {
  it.each([
    ['a draft', DRAFT, LINES],
    ['an ordered order', ORDERED, LINES],
    ['a cancelled order', CANCELLED, LINES],
    ['a deleted draft', DELETED, null],
  ])('%s shows it, last on the page', (_, order, lines) => {
    render(ui({ order, lines, receipts: { kind: 'ok', items: [], nextCursor: null, previousCursor: null, tenantHasRows: false } as never }));
    expect(screen.getAllByRole('heading').at(-1)).toBe(heading());
  });

  it('a viewer who may not read it sees no section', () => {
    render(ui({ history: null }));
    expect(screen.queryByRole('heading', { name: 'History' })).toBeNull();
  });

  // Plant: the section doesn't take the id from the History value → red.
  it('the viewer’s own row says "(you)"', () => {
    render(ui({ order: ORDERED, history: historyOf(row(5, 'purchase_order.placed', { id: VIEWER_ID, display_name: 'Me Myself' })) }));
    expect(within(history()).getByRole('row', { name: /Approved a purchase order Me Myself \(you\)$/ })).toBeInTheDocument();
  });

  it('it names who approved the order, who needn’t be who raised it', () => {
    render(ui({ order: ORDERED, history: historyOf(row(5, 'purchase_order.placed')) }));
    expect(within(history()).getByRole('row', { name: /Approved a purchase order Ada Lovelace$/ })).toBeInTheDocument();
    expect(within(history()).queryByText(/Bea Buyer/)).toBeNull();
    expect(screen.getByText('Bea Buyer')).toBeInTheDocument();
  });
});

describe('/purchase-orders/[id] — History is read again whenever the page shows the order in another state', () => {
  it.each<[string, (u: U) => Promise<void>]>([
    [
      'Save',
      async (u) => {
        await u.selectOptions(screen.getByRole('combobox', { name: 'Deliver to' }), W2.id);
        await u.click(button('Save'));
      },
    ],
    [
      'Add line',
      async (u) => {
        await u.selectOptions(screen.getByRole('combobox', { name: 'Item, new line' }), 'a1b2c3d4-0000-4000-8000-000000000007');
        await u.type(screen.getByRole('textbox', { name: 'Quantity, new line' }), '1');
        await u.click(button('Add line'));
      },
    ],
    ['Delete line', (u) => u.click(button('Delete line 2'))],
    [
      'Save line',
      async (u) => {
        await u.type(screen.getByRole('textbox', { name: 'Quantity, line 2' }), '5');
        await u.click(button('Save line 2'));
      },
    ],
    ['Restore line', (u) => u.click(button('Restore line 3 (SKU-3)'))],
  ])('%s refused because the order was approved elsewhere: one refresh, and the refusal keeps the focus', async (_, press) => {
    stubFetch([NOT_DRAFT(), json(200, ORDERED), LINES_REPLY()]);
    const u = userEvent.setup();
    const { rerender } = render(ui());
    await press(u);
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(1));
    expect(screen.getByText('Ordered', { selector: 'span' })).toBeInTheDocument();
    await settle();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    const focused = document.activeElement;
    // What the refresh brings: the order as the page already shows it, and its new event.
    rerender(ui({ order: ORDERED, history: historyOf(row(5, 'purchase_order.placed')) }));
    expect(await within(history()).findByText('Approved a purchase order')).toBeInTheDocument();
    await settle();
    expect(document.activeElement).toBe(focused);
    expect(within(history()).getByRole('status')).toHaveTextContent('');
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });

  it('the page’s own Retry that finds the order approved', async () => {
    stubFetch([json(200, { ...DRAFT, warehouse: { id: W2.id, name: W2.name } }), json(500, {}), LINES_REPLY(), json(200, page([])), json(200, ORDERED), LINES_REPLY()]);
    const u = userEvent.setup();
    render(ui());
    await u.selectOptions(screen.getByRole('combobox', { name: 'Deliver to' }), W2.id);
    await u.click(button('Save'));
    await screen.findByText(REREAD_FAILED);
    await settle();
    nav.refresh.mockClear();
    await u.click(button('Retry'));
    await waitFor(() => expect(screen.getByText('Ordered', { selector: 'span' })).toBeInTheDocument());
    await settle();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['approved', ORDERED],
    ['cancelled', CANCELLED],
  ])('Delete refused because the order was %s elsewhere: nothing while the dialog is open, one refresh once it closes', async (_, now) => {
    stubFetch([NOT_DRAFT(), json(200, now), LINES_REPLY(), json(200, now), LINES_REPLY()]);
    const u = userEvent.setup();
    render(ui());
    await u.click(button('Delete purchase order'));
    await u.click(inDialog('Delete purchase order'));
    await waitFor(() => expect(within(screen.getByRole('dialog')).getByText('Not deleted')).toHaveFocus());
    await settle();
    expect(nav.refresh).not.toHaveBeenCalled();
    await u.click(inDialog('Close'));
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(1));
    await settle();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });

  it.each<[string, PurchaseOrder, PurchaseOrder, string, string, string, () => Response]>([
    ['Delete', DRAFT, ORDERED, 'Delete purchase order', 'Not deleted', 'Close', NOT_DRAFT],
    ['Approve', DRAFT, ORDERED, 'Approve', 'Not approved', 'Go back', ILLEGAL],
    ['Cancel order', ORDERED, CANCELLED, 'Cancel order', 'Not cancelled', 'Close', ILLEGAL],
  ])('%s refused, and the read after closing its window fails: the order stays with its error and nothing is refreshed until Retry succeeds, then once', async (_, order, now, action, notDone, close, refusal) => {
    stubFetch([refusal(), json(200, now), LINES_REPLY(), problem(503, 'x'), problem(503, 'x'), json(200, now), LINES_REPLY()]);
    const u = userEvent.setup();
    render(ui({ order }));
    await u.click(button(action));
    await u.click(inDialog(action));
    await waitFor(() => expect(within(screen.getByRole('dialog')).getByText(notDone)).toHaveFocus());
    await u.click(inDialog(close));
    await screen.findByText(REREAD_FAILED);
    await settle();
    expect(nav.refresh).not.toHaveBeenCalled();
    // A Retry that fails too changes nothing.
    await u.click(button('Retry'));
    await settle();
    expect(screen.getByText(REREAD_FAILED)).toBeInTheDocument();
    expect(nav.refresh).not.toHaveBeenCalled();
    await u.click(button('Retry'));
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(REREAD_FAILED)).toBeNull();
    expect(h1()).toHaveFocus();
    await settle();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });

  it('nothing is refreshed while the read after closing is on its way, and one that finds a further state still makes one refresh', async () => {
    const h = held();
    stubFetch([NOT_DRAFT(), json(200, ORDERED), LINES_REPLY(), h.reply, LINES_REPLY()]);
    const u = userEvent.setup();
    render(ui());
    await u.click(button('Delete purchase order'));
    await u.click(inDialog('Delete purchase order'));
    await waitFor(() => expect(within(screen.getByRole('dialog')).getByText('Not deleted')).toHaveFocus());
    await u.click(inDialog('Close'));
    await settle();
    expect(nav.refresh).not.toHaveBeenCalled();
    h.release(json(200, CANCELLED));
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(1));
    expect(screen.getByText('Cancelled', { selector: 'span' })).toBeInTheDocument();
    await settle();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });

  it('a Retry that finds a deleted draft restored', async () => {
    stubFetch([refused('transaction.contention', 'Try again.'), json(500, {}), json(200, DRAFT), LINES_REPLY(), json(200, page([]))]);
    const u = userEvent.setup();
    render(ui({ order: DELETED, lines: null }));
    await u.click(button('Restore purchase order'));
    await screen.findByText(REREAD_FAILED);
    expect(nav.refresh).not.toHaveBeenCalled();
    await u.click(button('Retry'));
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('button', { name: 'Restore purchase order' })).toBeNull();
    await settle();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });

  it('a write that leaves the order in the same state asks for nothing', async () => {
    stubFetch([empty(204), json(200, DRAFT), json(200, page([line(1)])), json(200, page([line(2), line(3)]))]);
    const u = userEvent.setup();
    render(ui());
    await u.click(button('Delete line 2'));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Delete line 2' })).toBeNull());
    await settle();
    expect(nav.refresh).not.toHaveBeenCalled();
  });
});

describe('/purchase-orders/[id] — the person’s own action and its new event', () => {
  const confirm = (action: string) => async (u: U) => {
    await u.click(button(action));
    await u.click(inDialog(action));
  };
  it.each<[string, PurchaseOrder, PurchaseOrder, () => Reply[], (u: U) => Promise<void>, string, string, string]>([
    ['Approve', DRAFT, ORDERED, () => [json(200, ORDERED), json(200, ORDERED), LINES_REPLY()], confirm('Approve'), 'PO-000001 is approved and now ordered', 'purchase_order.placed', 'Approved a purchase order'],
    ['Cancel order', ORDERED, CANCELLED, () => [json(200, CANCELLED), json(200, CANCELLED), LINES_REPLY()], confirm('Cancel order'), 'PO-000001 was cancelled', 'purchase_order.cancelled', 'Cancelled a purchase order'],
    ['Delete', DRAFT, DELETED, () => [empty(204), json(200, DELETED)], confirm('Delete purchase order'), 'PO-000001 was deleted', 'purchase_order.deleted', 'Deleted a draft purchase order'],
    [
      'Restore',
      DELETED,
      DRAFT,
      () => [json(200, DRAFT), json(200, DRAFT), LINES_REPLY(), json(200, page([]))],
      (u) => u.click(button('Restore purchase order')),
      'PO-000001 was restored',
      'purchase_order.restored',
      'Restored a draft purchase order',
    ],
  ])('%s: one refresh; its row arrives while the title keeps the focus and the message stays', async (_, before, after, replies, act_, said, event, sentence) => {
    stubFetch(replies());
    const u = userEvent.setup();
    const linesOf = (o: PurchaseOrder) => (o.archived_at === null ? LINES : null);
    const { rerender } = render(ui({ order: before, lines: linesOf(before) }));
    await act_(u);
    const message = document.querySelector<HTMLElement>('section > [role="status"]')!;
    await waitFor(() => expect(message).toHaveTextContent(said));
    await waitFor(() => expect(h1()).toHaveFocus());
    await settle();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    const words = message.textContent;
    rerender(ui({ order: after, lines: linesOf(after), history: historyOf(row(6, event)) }));
    expect(await within(history()).findByText(sentence)).toBeInTheDocument();
    await settle();
    expect(h1()).toHaveFocus();
    expect(message.textContent).toBe(words);
    expect(within(history()).getByRole('status')).toHaveTextContent('');
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });
});
