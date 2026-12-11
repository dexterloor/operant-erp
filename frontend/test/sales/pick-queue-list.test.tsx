import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SEARCH_SETTLE_MS } from '@/app/(app)/ArchivableList';
import { peekArrivalTarget, takeArrivalTarget } from '@/app/(app)/arrivalTarget';
import { emptyFor, PickQueueList, WarehouseLinks } from '@/app/(app)/pick-queue/PickQueueList';
import { PICK_QUEUE } from '@/copy/sales';
import type { PickQueueEntry } from '@/lib/api/sales';
import { bffPath } from '@/lib/bff/paths';
import type { PickQueueLoad } from '@/lib/sales/load';
import { json, page, renderWired, stubFetch, type Recorded, type Reply } from '../wired/harness';

// Sales S-1a, the queue list in the browser (sales-plan.md §1c-5 T2, T3, T5, T6, T7, T8; final RED L-4). Every re-read
// goes through the real browser transport (`readOf(caller)` over a stubbed fetch, as test/wired/paged-list.test.tsx);
// every answer is a deferred fetch resolved by hand, so what the list SENDS is asserted, not inferred. A request's
// operation id is derived from its path (the queue read's path from `bffPath`).

// next/link as a plain anchor that keeps the page's own onClick and stops the navigation jsdom cannot do.
vi.mock('next/link', () => ({
  default: ({ href, children, onClick, ...rest }: { href: string; children: ReactNode; onClick?: (e: React.MouseEvent<HTMLAnchorElement>) => void }) => (
    <a
      href={href}
      {...rest}
      onClick={(e) => {
        onClick?.(e);
        e.preventDefault();
      }}
    >
      {children}
    </a>
  ),
}));

afterEach(() => vi.unstubAllGlobals());

const W1 = '7c3d4e5f-0000-4000-8000-0000000000c1';
const W2 = '7c3d4e5f-0000-4000-8000-0000000000c2';
const entry = (n: number, warehouse = { id: W1, name: 'North' }): PickQueueEntry => ({
  id: `5a1b2c3d-0000-4000-8000-00000000000${n}`,
  order_number: `SO-00000${n}`,
  status: n % 2 === 0 ? 'partially_fulfilled' : 'confirmed',
  ordered_at: '2026-11-01T10:00:00Z',
  customer: { id: 'c', code: `CUS-${n}`, name: `Customer ${n}` },
  warehouse,
});
const ok = (items: PickQueueEntry[], over: Partial<{ nextCursor: string | null; tenantHasRows: boolean }> = {}): PickQueueLoad => ({ kind: 'ok', items, nextCursor: null, previousCursor: null, tenantHasRows: true, ...over });

// A request's operation id, from its path: the queue read's own path through the shipped path builder, else the path
// itself (any other read shows up as itself in the recorded set).
const QUEUE_PATH = bffPath('ListPickQueueEntries');
const operationOf = (u: URL, method: string) => (method === 'GET' && u.pathname === QUEUE_PATH ? 'ListPickQueueEntries' : `${method} ${u.pathname}`);

function deferredServer() {
  const open: { answer: (r: Response) => Promise<void> }[] = [];
  const sent: { url: URL; op: string }[] = [];
  const replies: Reply[] = Array.from({ length: 40 }, () => (req: Recorded) =>
    new Promise<Response>((resolve) => {
      const url = new URL(req.url, 'http://localhost');
      sent.push({ url, op: operationOf(url, req.method) });
      open.push({
        answer: async (r) => {
          await act(async () => {
            resolve(r);
            await new Promise((t) => setTimeout(t, 30));
          });
        },
      });
    }),
  );
  stubFetch(replies);
  const oldest = async () => {
    await vi.waitFor(() => expect(open.length).toBeGreaterThan(0));
    return open.shift()!;
  };
  return { sent, answer: async (items: PickQueueEntry[], over: Record<string, unknown> = {}) => (await oldest()).answer(json(200, page(items, over))) };
}
const params = (u: URL) => Object.fromEntries(u.searchParams);
const settle = () => act(() => new Promise((r) => setTimeout(r, SEARCH_SETTLE_MS + 100)));
const box = () => screen.getByRole<HTMLInputElement>('searchbox', { name: PICK_QUEUE.searchFor });

describe('T2 — a row is a link iff the server said so (list half)', () => {
  it('T2 rowLinks true: the order number links to /sales-orders/{id}/fulfil, named "{order}, {code} — {name}" (S-2c §3.3); false: plain text', () => {
    const { unmount } = renderWired(<PickQueueList initial={ok([entry(1)])} warehouseId={null} links={null} rowLinks />);
    expect(screen.getByRole('link', { name: 'SO-000001, CUS-1 — Customer 1' })).toHaveAttribute('href', `/sales-orders/${entry(1).id}/fulfil`);
    unmount();
    renderWired(<PickQueueList initial={ok([entry(1)])} warehouseId={null} links={null} rowLinks={false} />);
    expect(screen.queryByRole('link', { name: /SO-000001/ })).toBeNull();
    expect(within(document.querySelector('tbody')!).getByText('SO-000001')).toBeInTheDocument();
  });

  // S-2c (s3-s2c-ux-copy.md §3.2, the queue's Customer cell, C-7): the code first, then the name, both as served.
  it('S-2c the Customer cell is "{code} — {name}", linked row or not', () => {
    renderWired(<PickQueueList initial={ok([entry(1)])} warehouseId={null} links={null} rowLinks={false} />);
    const row = within(document.querySelector('tbody')!).getByText('SO-000001').closest('tr')!;
    expect(within(row).getAllByRole('cell').map((c) => c.textContent)).toContain('CUS-1 — Customer 1');
  });
});

describe('T3 — the sent search: trimmed, upper-cased, at most 20 characters', () => {
  it('T3 a settle sends the trimmed capitals, cut to 20; the box has maxLength 20; ST-2c headings show the sent value', async () => {
    const srv = deferredServer();
    const u = userEvent.setup();
    renderWired(<PickQueueList initial={ok([entry(1)])} warehouseId={null} links={null} rowLinks />);
    expect(box()).toHaveAttribute('maxlength', '20');
    // maxLength stops typing past 20, so paste a longer value past it as a program might
    fireEvent.change(box(), { target: { value: '  so-1234567890abcdefghijk  ' } });
    await settle();
    await srv.answer([], { tenant_has_rows: true });
    expect(params(srv.sent[0]!.url)).toEqual({ q: 'SO-1234567890ABCDEFG' });
    expect(screen.getAllByText(PICK_QUEUE.noMatch('SO-1234567890ABCDEFG')).length).toBeGreaterThan(0);
    await u.clear(box());
    await u.type(box(), ' so-12 ');
    await settle();
    await srv.answer([], { tenant_has_rows: true });
    expect(params(srv.sent[1]!.url)).toEqual({ q: 'SO-12' });
    expect(screen.getAllByText(PICK_QUEUE.noMatch('SO-12')).length).toBeGreaterThan(0);
  });

  it('T3 an empty (or blank) search sends no q', async () => {
    const srv = deferredServer();
    const u = userEvent.setup();
    renderWired(<PickQueueList initial={ok([entry(1)])} warehouseId={null} links={null} rowLinks />);
    await u.type(box(), 'so-1');
    await settle();
    await srv.answer([entry(1)]);
    await u.clear(box());
    await u.type(box(), '   ');
    await settle();
    await srv.answer([entry(1)]);
    expect(srv.sent.length).toBeGreaterThanOrEqual(2);
    expect(srv.sent[0]!.url.searchParams.get('q')).toBe('SO-1');
    expect(srv.sent.at(-1)!.url.searchParams.has('q')).toBe(false);
  });
});

describe('T5 — the warehouse links', () => {
  it('T5 All warehouses + one per warehouse, aria-current on the current one; no select', () => {
    const { container } = render(<WarehouseLinks links={[{ id: W1, name: 'North' }, { id: W2, name: 'South' }]} current={W2} />);
    const nav = screen.getByRole('navigation', { name: PICK_QUEUE.warehouses });
    const links = within(nav).getAllByRole('link');
    expect(links.map((a) => [a.textContent, a.getAttribute('href'), a.getAttribute('aria-current')])).toEqual([
      ['All warehouses', '/pick-queue', null],
      ['North', `/pick-queue?warehouse_id=${W1}`, null],
      ['South', `/pick-queue?warehouse_id=${W2}`, 'page'],
    ]);
    expect(container.querySelector('select')).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('T5 no filter: All warehouses is the current one', () => {
    render(<WarehouseLinks links={[{ id: W1, name: 'North' }]} current={null} />);
    expect(screen.getByRole('link', { name: 'All warehouses' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'North' })).not.toHaveAttribute('aria-current');
  });
});

describe('T6 — ST-2c, chosen by the active filters, never a second read', () => {
  const clearSearch = () => {};
  const view = (q: string) => ({ archived: false, q, tenantHasRows: true, busy: false, switchTo: () => {}, clearSearch });
  const shown = (s: { heading: string; actions?: ReactNode } | null) => {
    const { container, unmount } = render(<div>{s?.actions}</div>);
    const out = { heading: s!.heading, text: container.textContent ?? '', links: [...container.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')]), buttons: [...container.querySelectorAll('button')].map((b) => b.textContent) };
    unmount();
    return out;
  };

  it('T6 no filter, no search → noneWaiting with its body and no action', () => {
    expect(shown(emptyFor(null)(view('')))).toEqual({ heading: PICK_QUEUE.noneWaiting, text: PICK_QUEUE.noneWaitingBody, links: [], buttons: [] });
  });
  it('T6 warehouse only → noneWaitingAt + Show all warehouses', () => {
    expect(shown(emptyFor('North')(view('')))).toEqual({ heading: 'No orders are waiting to be picked at North.', text: 'Show all warehouses', links: [['Show all warehouses', '/pick-queue']], buttons: [] });
  });
  it('T6 search only → noMatch + Clear search (and the SO- body when the search does not start with SO-)', () => {
    expect(shown(emptyFor(null)(view('SO-9')))).toEqual({ heading: 'No orders waiting to be picked match “SO-9”.', text: 'Clear search', links: [], buttons: ['Clear search'] });
    expect(shown(emptyFor(null)(view('X1')))).toEqual({ heading: 'No orders waiting to be picked match “X1”.', text: 'Order numbers start with SO-.Clear search', links: [], buttons: ['Clear search'] });
  });
  it('T6 both → noMatchAt + Clear filters', () => {
    expect(shown(emptyFor('North')(view('SO-9')))).toEqual({ heading: 'No orders waiting to be picked at North match “SO-9”.', text: 'Clear filters', links: [['Clear filters', '/pick-queue']], buttons: [] });
  });
  // Shipments F-1a test 38′ rewrote T6 (its old `/fulfilments/i` regex could not see "View shipments"): the link shows only on
  // the unfiltered empty state, and only when the server said the viewer may open the register.
  it('38′ View shipments → /fulfilments only on the unfiltered empty state, and only with canViewShipments', () => {
    expect(shown(emptyFor(null, true)(view('')))).toEqual({ heading: PICK_QUEUE.noneWaiting, text: `${PICK_QUEUE.noneWaitingBody}View shipments`, links: [['View shipments', '/fulfilments']], buttons: [] });
    for (const w of [null, 'North']) for (const q of ['', 'SO-1', 'X']) {
      if (w === null && q === '') continue;
      expect(shown(emptyFor(w, true)(view(q))).text, `${w}/${q}`).not.toMatch(/shipments/i);
    }
    for (const w of [null, 'North']) for (const q of ['', 'SO-1', 'X']) expect(shown(emptyFor(w)(view(q))).text, `${w}/${q} without the prop`).not.toMatch(/shipments/i);
  });
  it('38′ rendered: an empty first page with no filter shows noneWaiting, with View shipments only when canViewShipments', () => {
    const { unmount } = renderWired(<PickQueueList initial={ok([], { tenantHasRows: false })} warehouseId={null} links={null} rowLinks />);
    expect(screen.getByText(PICK_QUEUE.noneWaiting)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'View shipments' })).toBeNull();
    unmount();
    renderWired(<PickQueueList initial={ok([], { tenantHasRows: false })} warehouseId={null} links={null} rowLinks canViewShipments />);
    expect(screen.getByRole('link', { name: 'View shipments' })).toHaveAttribute('href', '/fulfilments');
  });
  it('38′ rendered: a filtered empty state never offers View shipments, even with canViewShipments', () => {
    renderWired(<PickQueueList initial={ok([], { tenantHasRows: true })} warehouseId={W1} links={null} rowLinks canViewShipments />);
    expect(screen.queryByRole('link', { name: 'View shipments' })).toBeNull();
  });
});

describe('T7 / L-4 — the pager, and the browser reads only ListPickQueueEntries', () => {
  it('T7 Previous / Next; Next sends after=<next_cursor> with the warehouse filter', async () => {
    const srv = deferredServer();
    const u = userEvent.setup();
    renderWired(<PickQueueList initial={ok([entry(1)], { nextCursor: 'c-1' })} warehouseId={W1} links={null} rowLinks />);
    await u.click(screen.getByRole('button', { name: 'Next' }));
    await srv.answer([entry(3)], { previous_cursor: 'c-0' });
    expect(params(srv.sent[0]!.url)).toEqual({ after: 'c-1', warehouse_id: W1 });
    await u.click(screen.getByRole('button', { name: 'Previous' }));
    await srv.answer([entry(1)], { next_cursor: 'c-1' });
    expect(params(srv.sent[1]!.url)).toEqual({ before: 'c-0', warehouse_id: W1 });
    expect(screen.queryByRole('button', { name: /^(Newer|Older)$/ })).toBeNull();
  });

  it('L-4 a settle, Next and Clear search: the browser asks only for ListPickQueueEntries', async () => {
    const srv = deferredServer();
    const u = userEvent.setup();
    renderWired(<PickQueueList initial={ok([entry(1)], { nextCursor: 'c-1' })} warehouseId={null} links={[{ id: W1, name: 'North' }]} rowLinks />);
    await u.type(box(), 'so');
    await settle();
    await srv.answer([], { tenant_has_rows: true });
    await u.click(screen.getByRole('button', { name: PICK_QUEUE.clearSearch }));
    await srv.answer([entry(1)], { next_cursor: 'c-1' });
    await u.click(screen.getByRole('button', { name: 'Next' }));
    await srv.answer([entry(3)]);
    expect(srv.sent.length).toBeGreaterThanOrEqual(3);
    expect(new Set(srv.sent.map((s) => s.op))).toEqual(new Set(['ListPickQueueEntries']));
    expect(srv.sent.map((s) => params(s.url))).toEqual([{ q: 'SO' }, {}, { after: 'c-1' }]);
  });
});

describe('T8 — a row press leaves the queue as the back link\'s target (R14-3)', () => {
  const href = `/sales-orders/${entry(1).id}/fulfil`;
  beforeEach(() => {
    takeArrivalTarget(href);
  });

  it('T8 a plain primary click leaves {kind:"queue", warehouseId} keyed by the fulfil href, and never the search', async () => {
    const srv = deferredServer();
    const u = userEvent.setup();
    renderWired(<PickQueueList initial={ok([entry(1)])} warehouseId={W1} links={null} rowLinks />);
    await u.type(box(), 'so-0');
    await settle();
    await srv.answer([entry(1)]);
    fireEvent.click(screen.getByRole('link', { name: 'SO-000001, CUS-1 — Customer 1' }), { button: 0 });
    expect(peekArrivalTarget(href)).toEqual({ kind: 'queue', warehouseId: W1 });
  });

  it('T8 without a filter the target is {kind:"queue"}', () => {
    renderWired(<PickQueueList initial={ok([entry(1)])} warehouseId={null} links={null} rowLinks />);
    fireEvent.click(screen.getByRole('link', { name: 'SO-000001, CUS-1 — Customer 1' }), { button: 0 });
    expect(peekArrivalTarget(href)).toEqual({ kind: 'queue' });
  });

  for (const mod of ['ctrlKey', 'metaKey', 'shiftKey', 'altKey'] as const) {
    it(`T8 a ${mod} click leaves nothing (R14-3)`, () => {
      renderWired(<PickQueueList initial={ok([entry(1)])} warehouseId={W1} links={null} rowLinks />);
      fireEvent.click(screen.getByRole('link', { name: 'SO-000001, CUS-1 — Customer 1' }), { button: 0, [mod]: true });
      expect(peekArrivalTarget(href)).toBeNull();
    });
  }
});
