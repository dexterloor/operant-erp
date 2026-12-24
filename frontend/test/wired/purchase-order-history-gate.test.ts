import { isValidElement, type ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Read, ReadAnswer } from '@/lib/bff/reads';

// The purchase order page's server half of History: who it is read for, when, and what a failed read does. The real loaders run over
// a recording read, so the list of operations is what the page really asked for.

const OID = 'd1b2c3d4-0000-4000-8000-000000000001';
const VIEW = 'purchase_order.view';
const HISTORY = 'audit_log.view_record';
const DRAFT = {
  id: OID,
  order_number: 'PO-000001',
  status: 'draft',
  supplier: { id: 's', name: 'Acme Supplies' },
  warehouse: { id: 'w', name: 'Main' },
  currency_code: 'GBP',
  total_amount: '0.0000',
  ordered_at: null as string | null,
  expected_at: null,
  created_by: null,
  archived_at: null as string | null,
  version: 1,
};
const v = vi.hoisted(() => ({ codes: [] as string[], reads: [] as [string, string | undefined][], order: {} as unknown, history: {} as unknown }));
const EMPTY = { items: [], next_cursor: null, previous_cursor: null, tenant_has_rows: true };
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
    if (operation === 'GetPurchaseOrder') return { kind: 'ok', body: v.order };
    if (operation === 'ListAuditRecords') return v.history as ReadAnswer;
    return { kind: 'ok', body: EMPTY };
  },
}));

const { default: Page } = await import('@/app/(app)/purchase-orders/[id]/page');
const { PurchaseOrderPage } = await import('@/app/(app)/purchase-orders/[id]/PurchaseOrderPage');
const { PurchaseOrdersDenied } = await import('@/app/(app)/purchase-orders/PurchaseOrderStates');
const { recordHistory } = await import('@/app/(app)/recordHistory');
const { sessionEndedPath } = await import('@/app/(app)/currentViewer');

beforeEach(() => {
  v.codes = [VIEW, HISTORY];
  v.reads = [];
  v.order = DRAFT;
  v.history = { kind: 'ok', body: EMPTY };
});
const page = () => Page({ params: Promise.resolve({ id: OID }) });
const open = async () => {
  const el = await page();
  expect(isValidElement(el)).toBe(true);
  return el as ReactElement<{ history: { subject: unknown; load: unknown; readId: string } | null }>;
};
const viewer = (codes: readonly string[]) => ({ id: 'viewer', permissionCodes: codes });
const operations = () => v.reads.map(([operation]) => operation);

describe('/purchase-orders/[id] — reading the order’s History', () => {
  it.each([
    ['a draft', {}],
    ['an ordered order', { status: 'ordered', ordered_at: '2026-03-05T09:00:00Z' }],
    ['a cancelled order', { status: 'cancelled' }],
    ['a deleted draft', { archived_at: '2026-03-05T09:00:00Z' }],
  ])('%s: read once, after everything else, for this order', async (_, over) => {
    v.order = { ...DRAFT, ...over };
    v.codes = [VIEW, HISTORY, 'goods_receipt.view'];
    const el = await open();
    expect(el.type).toBe(PurchaseOrderPage);
    expect(operations().filter((o) => o === 'ListAuditRecords')).toHaveLength(1);
    expect(v.reads.at(-1)).toEqual(['ListAuditRecords', `subject_type=purchase_order&subject_id=${OID}`]);
    expect(el.props.history).toEqual({ subject: { type: 'purchase_order', id: OID }, load: { kind: 'ok', items: [], nextCursor: null, previousCursor: null }, readId: expect.any(String), viewerId: 'viewer' });
  });

  it('without the permission nothing is asked and the page is given none, whatever else is held', async () => {
    v.codes = [VIEW, 'audit_log.view'];
    expect((await open()).props.history).toBeNull();
    expect(operations()).not.toContain('ListAuditRecords');
  });

  it('without the order’s own permission nothing is read at all', async () => {
    v.codes = [HISTORY];
    expect((await open()).type).toBe(PurchaseOrdersDenied);
    expect(v.reads).toEqual([]);
  });

  it('a session that has ended goes to sign-in, returning here', async () => {
    v.history = { kind: 'session-ended' };
    await expect(page()).rejects.toThrow(`redirect ${sessionEndedPath(`/purchase-orders/${OID}`)}`);
  });

  it.each(['forbidden', 'server-error', 'unreachable', 'not-found'])('%s doesn’t take the order away: the section shows it', async (kind) => {
    v.history = { kind };
    const el = await open();
    expect(el.type).toBe(PurchaseOrderPage);
    expect(el.props.history!.load).toEqual({ kind });
  });

  it('two reads are told apart even when they fail alike', async () => {
    v.history = { kind: 'unreachable' };
    const [a, b] = [await open(), await open()];
    expect(a.props.history!.readId).not.toBe(b.props.history!.readId);
  });

  // Plant: rename the field in the type and everywhere it is used → red. Nothing else would be: the invoice files' tests look for this name.
  it('the value holds the viewer’s id under the name viewerId', async () => {
    const value = await recordHistory({ sid: 's' } as never, viewer([VIEW, HISTORY]), { purchase_order: OID });
    expect(Object.entries(value!), "Keep this name: R16-5's tests find it by name in the invoice files.").toContainEqual(['viewerId', 'viewer']);
  });

  it.each<[string, Record<string, string>]>([
    ['two records', { purchase_order: OID, customer: OID }],
    ['none', {}],
  ])('%s given for one History is a mistake in the page: it throws, whoever is looking, and asks for nothing', async (_, record) => {
    for (const codes of [[VIEW, HISTORY], [VIEW]]) {
      await expect(recordHistory({ sid: 's' } as never, viewer(codes), record)).rejects.toThrow('one record');
    }
    expect(v.reads).toEqual([]);
  });

  it.each([
    ['an order with a null id', { purchase_order: null }],
    ['an order with no id', { purchase_order: undefined }],
    ['the settings with an id', { tenant_settings: OID }],
    ['the settings with no value', { tenant_settings: undefined }],
  ])('%s is a mistake in the page too: it throws, whoever is looking, and asks for nothing', async (_, record) => {
    for (const codes of [[VIEW, HISTORY], [VIEW]]) {
      await expect(recordHistory({ sid: 's' } as never, viewer(codes), record as never)).rejects.toThrow('Only the workspace’s own History has no id.');
    }
    expect(v.reads).toEqual([]);
  });

  it('by type, only the settings go in without an id (held by `npm run typecheck`)', async () => {
    // @ts-expect-error — an order needs its id.
    await expect(recordHistory({ sid: 's' } as never, viewer([]), { purchase_order: null })).rejects.toThrow();
    // @ts-expect-error — the settings have none.
    await expect(recordHistory({ sid: 's' } as never, viewer([]), { tenant_settings: OID })).rejects.toThrow();
  });
});
