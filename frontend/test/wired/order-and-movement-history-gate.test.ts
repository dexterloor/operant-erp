import { isValidElement, type ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Read, ReadAnswer } from '@/lib/bff/reads';

// The server half of a sales order's and a stock movement's History: who it is read for, when, and what a failed read does. The real
// loaders run over a recording read, so the list of operations is what the page really asked for.

const ORDER = '5a1b2c3d-0000-4000-8000-0000000000a1';
const MOVEMENT = 'a1b2c3d4-0000-4000-8000-000000000001';
const PARTNER = 'f1b2c3d4-0000-4000-8000-000000000004';
const HISTORY = 'audit_log.view_record';
const SALES_ORDER = {
  id: ORDER,
  order_number: 'SO-000123',
  status: 'confirmed',
  customer: { id: 'c', code: 'NW', name: 'Northwind' },
  warehouse: { id: 'w', name: 'Main' },
  currency_code: 'GBP',
  total_amount: '200.0000',
  ordered_at: '2026-03-05T09:00:00Z' as string | null,
  created_by: { id: 'p', display_name: 'Sam Rep' },
  ship_to_line: '1 High Street',
  ship_to_city: 'Leeds',
  ship_to_postal_code: 'LS1 1AA',
  ship_to_country_code: 'GB',
  archived_at: null as string | null,
  version: 1,
};
const COUNT = {
  id: MOVEMENT,
  quantity: '-2.000000',
  occurred_at: '2026-03-04T11:00:00Z',
  reason: 'adjustment',
  source_type: null as string | null,
  source_id: null as string | null,
  inventory_item: { id: 'c1b2c3d4-0000-4000-8000-000000000001', sku: 'WID-001', name: 'Widget' },
  storage_location: { id: 'l', code: 'A-01' },
  unit_of_measure_code: 'EA',
};
const EMPTY = { items: [], next_cursor: null, previous_cursor: null, tenant_has_rows: true };
const v = vi.hoisted(() => ({ codes: [] as string[], reads: [] as [string, string | undefined][], order: {} as unknown, movement: {} as unknown, history: {} as unknown }));
vi.mock('@/app/(app)/currentViewer', async (actual) => ({
  ...(await actual<typeof import('@/app/(app)/currentViewer')>()),
  currentViewer: async () => ({ session: { sid: 's' }, viewer: { id: 'viewer', permissionCodes: v.codes } }),
}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
  notFound: () => {
    throw new Error('not found');
  },
  useRouter: () => ({ refresh: () => {} }),
}));
vi.mock('@/lib/bff/server/reads', () => ({
  serverRead: (): Read => async (operation, request) => {
    v.reads.push([operation, request?.query?.toString()]);
    if (operation === 'GetSalesOrder') return { kind: 'ok', body: v.order };
    if (operation === 'GetStockMovement') return { kind: 'ok', body: v.movement };
    if (operation === 'ListAuditRecords') return v.history as ReadAnswer;
    return { kind: 'ok', body: EMPTY };
  },
}));

const { default: OrderRoute } = await import('@/app/(app)/sales-orders/[id]/page');
const { default: MovementRoute } = await import('@/app/(app)/stock-movements/[id]/page');
const { sessionEndedPath } = await import('@/app/(app)/currentViewer');

beforeEach(() => {
  v.reads = [];
  v.order = SALES_ORDER;
  v.movement = COUNT;
  v.history = { kind: 'ok', body: EMPTY };
});

const PAGES = {
  'a sales order': { route: () => OrderRoute({ params: Promise.resolve({ id: ORDER }) }), codes: ['sales_order.view', 'inventory_item.view', 'fulfilment.view'], type: 'sales_order', id: ORDER, path: `/sales-orders/${ORDER}` },
  'a count': { route: () => MovementRoute({ params: Promise.resolve({ id: MOVEMENT }) }), codes: ['stock_movement.view'], type: 'stock_movement', id: MOVEMENT, path: `/stock-movements/${MOVEMENT}` },
} as const;
const open = async (route: () => Promise<unknown>) => {
  const el = await route();
  expect(isValidElement(el)).toBe(true);
  return el as ReactElement<{ history: { subject: unknown; load: unknown } | null }>;
};
const operations = () => v.reads.map(([operation]) => operation);

describe.each(Object.entries(PAGES))('%s — reading its History', (_, { route, codes, type, id, path }) => {
  it('read once, after everything else, for this record', async () => {
    v.codes = [...codes, HISTORY];
    const el = await open(route);
    expect(operations().filter((o) => o === 'ListAuditRecords')).toHaveLength(1);
    expect(v.reads.at(-1)).toEqual(['ListAuditRecords', `subject_type=${type}&subject_id=${id}`]);
    expect(el.props.history).toMatchObject({ subject: { type, id }, load: { kind: 'ok', items: [] }, viewerId: 'viewer' });
  });

  it('without the permission nothing is asked, and the page is given none', async () => {
    v.codes = [...codes, 'audit_log.view'];
    expect((await open(route)).props.history).toBeNull();
    expect(operations()).not.toContain('ListAuditRecords');
  });

  it('without the record’s own permission nothing is read at all', async () => {
    v.codes = [HISTORY];
    await open(route);
    expect(v.reads).toEqual([]);
  });

  it('a session that has ended goes to sign-in, returning here', async () => {
    v.codes = [...codes, HISTORY];
    v.history = { kind: 'session-ended' };
    await expect(route()).rejects.toThrow(`redirect ${sessionEndedPath(path)}`);
  });

  it.each(['forbidden', 'server-error', 'unreachable', 'not-found'])('%s doesn’t take the page away: the section shows it', async (kind) => {
    v.codes = [...codes, HISTORY];
    v.history = { kind };
    expect((await open(route)).props.history!.load).toEqual({ kind });
  });
});

describe('which of them have one', () => {
  it('a deleted draft sales order does', async () => {
    v.codes = [...PAGES['a sales order'].codes, HISTORY];
    v.order = { ...SALES_ORDER, status: 'draft', ordered_at: null, archived_at: '2026-03-05T09:00:00Z' };
    expect((await open(PAGES['a sales order'].route)).props.history).not.toBeNull();
  });

  // Plant: read it for every movement → red.
  it.each([
    ['adjustment', null, true],
    ['transfer_out', 'stock_movement', true],
    ['transfer_in', 'stock_movement', true],
    ['receipt', 'goods_receipt', false],
    ['fulfilment', 'fulfilment', false],
    ['return', 'sales_return', false],
    ['something_new', null, false],
  ])('a movement whose reason is %s: %s, %s', async (reason, source_type, has) => {
    v.codes = [...PAGES['a count'].codes, HISTORY];
    v.movement = { ...COUNT, reason, source_type, source_id: source_type === null ? null : PARTNER };
    expect((await open(PAGES['a count'].route)).props.history !== null).toBe(has);
    expect(operations().includes('ListAuditRecords')).toBe(has);
  });
});
