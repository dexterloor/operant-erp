import { readFileSync } from 'node:fs';
import path from 'node:path';
import { screen } from '@testing-library/react';
import { isValidElement, type ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PICK_QUEUE } from '@/copy/sales';
import { renderWired } from '../wired/harness';

// Sales S-1a, the queue page's server half (sales-plan.md §1c-5 T1, T2, T4, T5, T11, C-3c, L-3; b4-architecture-r14
// final RED M-1 "Recorded transport", M-2, L-4). `serverRead()` returns a RECORDING `Read`; the `lib/sales` loaders are
// real; `currentViewer` is mocked. The set of recorded operation ids is asserted, never a count.

const W1 = '7c3d4e5f-0000-4000-8000-0000000000c1';
const W2 = '7c3d4e5f-0000-4000-8000-0000000000c2';
const ORDER = '5a1b2c3d-0000-4000-8000-0000000000a1';

type Answer = { kind: 'ok'; body: unknown } | { kind: 'session-ended' | 'forbidden' | 'not-found' | 'server-error' };
const v = vi.hoisted(() => ({
  codes: [] as string[],
  recorded: [] as { op: string; query: URLSearchParams }[],
  answer: null as null | ((op: string) => Answer),
}));
vi.mock('@/app/(app)/currentViewer', async (actual) => ({
  ...(await actual<typeof import('@/app/(app)/currentViewer')>()),
  currentViewer: async () => ({ session: { sid: 's' }, viewer: { id: 'viewer', displayName: '', email: '', permissionCodes: v.codes } }),
}));
class Redirected extends Error {
  constructor(readonly to: string) {
    super(`redirect ${to}`);
  }
}
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Redirected(to);
  },
  notFound: () => {
    throw new Error('not found');
  },
}));
vi.mock('@/lib/bff/server/reads', () => ({
  serverRead: () => async (op: string, req: { query?: URLSearchParams } = {}) => {
    v.recorded.push({ op, query: req.query ?? new URLSearchParams() });
    return v.answer!(op);
  },
}));

const { default: QueueRoute } = await import('@/app/(app)/pick-queue/page');
const { PickQueueList, PickQueueUnknownWarehouse } = await import('@/app/(app)/pick-queue/PickQueueList');
const { PickQueueDenied } = await import('@/app/(app)/pick-queue/PickQueueStates');

const entry = (n: number, warehouse = { id: W1, name: 'North' }) => ({
  id: n === 1 ? ORDER : `5a1b2c3d-0000-4000-8000-00000000000${n}`,
  order_number: `SO-00000${n}`,
  status: 'confirmed',
  ordered_at: '2026-11-01T10:00:00Z',
  customer: { id: 'c', code: 'NW-01', name: 'Northwind' },
  warehouse,
});
const defaultAnswer = (op: string): Answer => {
  if (op === 'ListPickQueueEntries') return { kind: 'ok', body: { items: [entry(1), entry(2)], next_cursor: null, previous_cursor: null, tenant_has_rows: true } };
  if (op === 'ListWarehouses') return { kind: 'ok', body: { items: [{ id: W1, name: 'North', code: 'N', is_active: true }, { id: W2, name: 'South' }], next_cursor: null } };
  return { kind: 'ok', body: {} };
};
beforeEach(() => {
  v.recorded = [];
  v.answer = defaultAnswer;
});

const PICKER = ['fulfilment.create'];
async function queue(codes: string[], query: Record<string, string | string[] | undefined> = {}): Promise<ReactElement> {
  v.codes = codes;
  const el = await QueueRoute({ searchParams: Promise.resolve(query) });
  expect(isValidElement(el)).toBe(true);
  return el as ReactElement;
}
const ops = () => new Set(v.recorded.map((r) => r.op));
type ListProps = { rowLinks: boolean; warehouseId: string | null; links: { id: string; name: string }[] | null; canViewShipments: boolean };
const propsOf = (el: ReactElement) => el.props as ListProps;

describe('T1 — the queue page gates on ListPickQueueEntries in its own file', () => {
  it('T1 the page file names viewerMay(\'ListPickQueueEntries\', …) before any read', () => {
    const src = readFileSync(path.resolve(__dirname, '../../src/app/(app)/pick-queue/page.tsx'), 'utf8');
    const gate = src.indexOf("viewerMay('ListPickQueueEntries'");
    expect(gate).toBeGreaterThan(-1);
    expect(gate).toBeLessThan(src.indexOf('loadPickQueue('));
  });

  it('T1 without ListPickQueueEntries → ST-4b "Pick and ship orders", nothing read', async () => {
    const el = await queue(['fulfilment.view', 'inventory_item.view', 'warehouse.view']);
    expect(el.type).toBe(PickQueueDenied);
    expect(v.recorded).toEqual([]);
    renderWired(el);
    expect(document.body.textContent).toContain('Pick and ship orders');
  });

  it('T1 a 403 on the queue read → ST-4b; a 401 → the session-ended notice returning to the same view', async () => {
    v.answer = (op) => (op === 'ListPickQueueEntries' ? { kind: 'forbidden' } : defaultAnswer(op));
    expect((await queue(PICKER)).type).toBe(PickQueueDenied);
    v.answer = (op) => (op === 'ListPickQueueEntries' ? { kind: 'session-ended' } : defaultAnswer(op));
    const err = await queue(PICKER, { warehouse_id: W1 }).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(Redirected);
    const to = new URL((err as Redirected).to, 'https://x.invalid');
    expect(to.searchParams.get('return_to')).toBe(`/pick-queue?warehouse_id=${W1}`);
  });
});

describe('T2 — a row links to the fulfil page iff the viewer passes FULFIL_GATES (page half)', () => {
  it('T2 fulfilment.view + fulfilment.create without inventory_item.view → rowLinks false; with it → true', async () => {
    expect(propsOf(await queue(['fulfilment.create', 'fulfilment.view'])).rowLinks).toBe(false);
    expect(propsOf(await queue(['fulfilment.create', 'inventory_item.view'])).rowLinks).toBe(false);
    expect(propsOf(await queue(['fulfilment.create', 'fulfilment.view', 'inventory_item.view'])).rowLinks).toBe(true);
  });

  it('T2 the rendered rows: plain text without the gates, a named link with them', async () => {
    const { unmount } = renderWired(await queue(['fulfilment.create', 'fulfilment.view']));
    expect(screen.queryByRole('link', { name: 'SO-000001, NW-01 — Northwind' })).toBeNull();
    expect(screen.getByText('SO-000001')).toBeInTheDocument();
    unmount();
    renderWired(await queue(['fulfilment.create', 'fulfilment.view', 'inventory_item.view']));
    expect(screen.getByRole('link', { name: 'SO-000001, NW-01 — Northwind' })).toHaveAttribute('href', `/sales-orders/${ORDER}/fulfil`);
  });
});

describe('T4 — ?warehouse_id=', () => {
  for (const [name, query] of [
    ['malformed', { warehouse_id: 'not-a-uuid' }],
    ['empty', { warehouse_id: '' }],
    ['repeated', { warehouse_id: [W1, W1] }],
  ] as const) {
    it(`T4 ${name} → no queue read and the unknown-warehouse state`, async () => {
      const el = await queue([...PICKER, 'warehouse.view'], query as Record<string, string | string[]>);
      expect(el.type).toBe(PickQueueUnknownWarehouse);
      expect(ops().has('ListPickQueueEntries')).toBe(false);
      renderWired(el);
      expect(screen.getByText('No orders are waiting to be picked at the chosen warehouse.')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: PICK_QUEUE.showAllWarehouses })).toHaveAttribute('href', '/pick-queue');
    });
  }

  it('T4 a valid id is sent as warehouse_id on the first read, and the list is keyed by the filter', async () => {
    const el = await queue(PICKER, { warehouse_id: W2 });
    expect(el.type).toBe(PickQueueList);
    const first = v.recorded.find((r) => r.op === 'ListPickQueueEntries')!;
    expect(first.query.getAll('warehouse_id')).toEqual([W2]);
    expect([...first.query.keys()].sort()).toEqual(['warehouse_id']);
    expect(el.key).toBe(W2);
    expect(propsOf(el).warehouseId).toBe(W2);
    const all = await queue(PICKER);
    expect(all.key).not.toBe(W2);
    expect(all.key).not.toBeNull();
    expect(v.recorded.filter((r) => r.op === 'ListPickQueueEntries').at(-1)!.query.has('warehouse_id')).toBe(false);
  });
});

describe('T5 — the warehouse links (page half)', () => {
  it('T5 without warehouse.view: no ListWarehouses read and no links', async () => {
    const el = await queue(PICKER);
    expect(ops().has('ListWarehouses')).toBe(false);
    expect(propsOf(el).links).toBeNull();
    renderWired(el);
    expect(screen.queryByRole('navigation', { name: PICK_QUEUE.warehouses })).toBeNull();
    expect(screen.queryByRole('link', { name: PICK_QUEUE.allWarehouses })).toBeNull();
  });

  it('T5 with warehouse.view: the links carry id and name only', async () => {
    const el = await queue([...PICKER, 'warehouse.view']);
    expect(propsOf(el).links).toEqual([
      { id: W1, name: 'North' },
      { id: W2, name: 'South' },
    ]);
  });
});

describe('C-3c — the queue render reads ListPickQueueEntries (and ListWarehouses only when allowed), nothing else', () => {
  it('C-3c fulfilment.create only → {ListPickQueueEntries}', async () => {
    await queue(PICKER);
    expect(ops()).toEqual(new Set(['ListPickQueueEntries']));
  });

  it('C-3c with warehouse.view → {ListPickQueueEntries, ListWarehouses}; an empty queue decides its state from tenant_has_rows alone', async () => {
    await queue([...PICKER, 'warehouse.view']);
    expect(ops()).toEqual(new Set(['ListPickQueueEntries', 'ListWarehouses']));
    v.recorded = [];
    v.answer = (op) => (op === 'ListPickQueueEntries' ? { kind: 'ok', body: { items: [], next_cursor: null, previous_cursor: null, tenant_has_rows: false } } : defaultAnswer(op));
    renderWired(await queue([...PICKER, 'warehouse.view']));
    expect(ops()).toEqual(new Set(['ListPickQueueEntries', 'ListWarehouses']));
    expect(screen.getByText(PICK_QUEUE.noneWaiting)).toBeInTheDocument();
  });
});

describe('Shipments F-1a test 38′ (server half) — canViewShipments is a boolean, and the read set is unchanged', () => {
  it('38′ true for fulfilment.create + fulfilment.view, false for fulfilment.create alone; ListFulfilments is never read', async () => {
    expect(propsOf(await queue(['fulfilment.create', 'fulfilment.view'])).canViewShipments).toBe(true);
    expect(ops()).toEqual(new Set(['ListPickQueueEntries']));
    v.recorded = [];
    expect(propsOf(await queue(['fulfilment.create'])).canViewShipments).toBe(false);
    expect(ops()).toEqual(new Set(['ListPickQueueEntries']));
  });
});

describe('T11 / L-3 — the queue page says nothing about free stock, and offers no export', () => {
  it('T11 the queue DOM has no "available" or "in stock"; L-3 no Export/Download/Print control', async () => {
    const { container } = renderWired(await queue([...PICKER, 'fulfilment.view', 'inventory_item.view', 'warehouse.view']));
    expect(container.textContent ?? '').not.toMatch(/\bavailable\b|in stock/i);
    for (const control of [...screen.queryAllByRole('button'), ...screen.queryAllByRole('link')]) {
      expect(control.textContent ?? '').not.toMatch(/^(export|download|print)\b/i);
      expect(control.getAttribute('aria-label') ?? '').not.toMatch(/^(export|download|print)\b/i);
    }
  });
});
