import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: nav.refresh }), usePathname: () => '/sales-orders/x', useSearchParams: () => new URLSearchParams() }));
import type { PageHistory } from '@/app/(app)/HistorySection';
import { SalesOrderPage, type SalesOrderPageProps } from '@/app/(app)/sales-orders/[id]/SalesOrderPage';
import type { AuditRecord } from '@/lib/api/audit';
import type { SalesOrder } from '@/lib/api/sales';
import type { HistoryRow, RecordHistoryLoad } from '@/lib/audit/load';
import { formatDateTime } from '@/lib/format/dates';
import { TZ, VIEWER_ID, json, page, problem, renderWired, stubFetch, type Recorded, type Reply } from './harness';

// The sales order's History: where it stands, what it says, and that it is read again, by itself, when the order's state changes on
// the page, which refreshes no router. The real page, dialog, section, loader and transport over a stubbed fetch.

afterEach(() => {
  vi.unstubAllGlobals();
  nav.refresh.mockClear();
});

const ID = '5a1b2c3d-0000-4000-8000-0000000000a1';
const order = (over: Partial<SalesOrder> = {}): SalesOrder => ({
  id: ID,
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
const ADA = { id: '0b7c1f9e-3f4a-4c8e-9d2b-5a6e7f8091a2', display_name: 'Ada Lovelace' };
const when = (n: number) => `2026-03-0${n}T09:00:00Z`;
const row = (n: number, event: string, note: string | null = null): HistoryRow => ({
  id: `a1b2c3d4-0000-4000-8000-${String(n).padStart(12, '0')}`,
  occurred_at: when(n),
  event_type: `sales_order.${event}`,
  actor: ADA,
  who: ADA.display_name,
  subject_type: 'sales_order',
  subject_id: ID,
  expected_date_change: null,
  note,
});
/** The same event as the API serves it. */
const served = (n: number, event: string, note: string | null = null): AuditRecord => {
  const { id, occurred_at, event_type } = row(n, event);
  return { id, occurred_at, event_type, actor: ADA, actor_label: ADA.display_name, subject_type: 'sales_order', subject_id: ID, expected_date_change: null, note };
};
const ok = (...items: HistoryRow[]): RecordHistoryLoad => ({ kind: 'ok', items, nextCursor: null, previousCursor: null });
const historyOf = (load: RecordHistoryLoad): PageHistory => ({ subject: { type: 'sales_order', id: ID }, load, readId: 'read-1', viewerId: VIEWER_ID });
const CONFIRMED = historyOf(ok(row(1, 'confirmed')));
const COVERS =
  "This shows recorded confirmations, cancellations, deletions and restores of this order, and who made them. A cancellation shows its reason, if one was given. Raising the order, edits to a draft, shipments and returns aren't listed.";

const pathOf = (r: Recorded) => new URL(r.url, 'http://localhost').pathname;
const HISTORY_PATH = '/bff/api/audit-log/records';
/** The History is answered by `history`, and everything else in order from `rest`: the two are read at the same time. */
function serve(history: Reply[], rest: Reply[]): Recorded[] {
  const answer: Reply = (req) => {
    const next = (pathOf(req) === HISTORY_PATH ? history : rest).shift() ?? json(500, { unexpected: req.url });
    return typeof next === 'function' ? next(req) : next;
  };
  return stubFetch(Array.from({ length: 20 }, () => answer));
}
const historyReads = (calls: Recorded[]) => calls.filter((c) => pathOf(c) === HISTORY_PATH).map((c) => c.url);

const show = (over: Partial<SalesOrderPageProps> = {}) =>
  renderWired(<SalesOrderPage order={order()} lines={null} fulfilAccess={null} viewerId={VIEWER_ID} canOpenCustomer={false} canOpenWarehouse={false} canCancel canConfirm canRestore history={CONFIRMED} {...over} />);
const events = () => screen.getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell').map((c) => c.textContent));
const dialog = () => screen.getByRole('dialog');
const settle = () => act(() => new Promise((r) => setTimeout(r, 50)));

describe('/sales-orders/[id] — the History section', () => {
  // Plant: put it before Shipments → red.
  it('last on the page, after Shipments, with what it lists; the reason of a cancellation under its sentence', () => {
    show({
      order: order({ status: 'cancelled' }),
      shipments: { kind: 'ok', items: [], nextCursor: null, previousCursor: null, tenantHasRows: true },
      history: historyOf(ok(row(2, 'cancelled', 'Customer changed their mind'), row(1, 'confirmed'))),
    });
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(headings.length).toBeGreaterThan(1);
    expect(headings.at(-1)).toBe('History');
    expect(screen.getByText(COVERS)).toBeInTheDocument();
    expect(events()).toEqual([
      [formatDateTime(when(2), TZ), 'Cancelled a sales orderReason: Customer changed their mind', 'Ada Lovelace'],
      [formatDateTime(when(1), TZ), 'Confirmed a sales order', 'Ada Lovelace'],
    ]);
  });

  it('a deleted draft has it too', () => {
    show({ order: order({ status: 'draft', ordered_at: null, archived_at: when(3) }), history: historyOf(ok(row(3, 'deleted'))) });
    expect(events().map((e) => e[1])).toEqual(['Deleted a draft sales order']);
  });

  it('a viewer who may not read it: no section, and nothing is asked when the order is cancelled', async () => {
    const calls = serve([], [json(200, order({ status: 'cancelled' })), json(200, order({ status: 'cancelled' }))]);
    show({ history: null });
    const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: 'Cancel order' }));
    await u.click(within(dialog()).getByRole('button', { name: 'Cancel order' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await settle();
    expect(screen.queryByRole('heading', { name: 'History' })).toBeNull();
    expect(historyReads(calls)).toEqual([]);
  });

  // Plants: pass no `asOf` → red; refresh the router as well → red.
  it('cancelled on the page: the new row and its reason appear with one read and no reload', async () => {
    const cancelled = order({ status: 'cancelled' });
    const calls = serve([json(200, page([served(2, 'cancelled', 'Raised twice'), served(1, 'confirmed')]))], [json(200, cancelled), json(200, cancelled)]);
    show();
    const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: 'Cancel order' }));
    await u.type(within(dialog()).getByRole('textbox', { name: 'Reason (optional)' }), 'Raised twice');
    await u.click(within(dialog()).getByRole('button', { name: 'Cancel order' }));
    await waitFor(() => expect(events().map((e) => e[1])).toEqual(['Cancelled a sales orderReason: Raised twice', 'Confirmed a sales order']));
    await settle();
    expect(historyReads(calls)).toEqual([`${HISTORY_PATH}?subject_type=sales_order&subject_id=${ID}`]);
    expect(nav.refresh).not.toHaveBeenCalled();
  });

  // Plant: leave the deleted time out of `asOf` → red: the status is Draft before and after.
  it('a deleted draft restored on the page: read again', async () => {
    const draft = order({ status: 'draft', ordered_at: null });
    const calls = serve([json(200, page([served(4, 'restored'), served(3, 'deleted')]))], [json(200, draft), json(200, draft)]);
    show({ order: { ...draft, archived_at: when(3) }, history: historyOf(ok(row(3, 'deleted'))) });
    await userEvent.setup().click(screen.getByRole('button', { name: 'Restore order' }));
    await waitFor(() => expect(events()).toHaveLength(2));
    expect(historyReads(calls)).toHaveLength(1);
  });

  it('a read that fails: the order stays, and only the section shows it', async () => {
    const cancelled = order({ status: 'cancelled' });
    serve([problem(503, 'x')], [json(200, cancelled), json(200, cancelled)]);
    show();
    const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: 'Cancel order' }));
    await u.click(within(dialog()).getByRole('button', { name: 'Cancel order' }));
    await waitFor(() => expect(screen.getByText("This history couldn't be loaded.")).toBeInTheDocument());
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('SO-000123');
  });

  it('a permission lost since: both permissions it may have been', () => {
    show({ history: historyOf({ kind: 'forbidden' }) });
    expect(screen.getByText(/^You can't see this history any more\. It needs the ".*" and "View sales orders" permissions\.$/)).toBeInTheDocument();
  });
});
