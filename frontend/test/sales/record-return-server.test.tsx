import { render } from '@testing-library/react';
import { isValidElement, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ROLES } from '@/components/preview/fixtures/roles';

// Credit family F-3b, the server half of `/fulfilments/[id]/return` and the shipment page's Record return boolean
// (f3-fe-lead-design.md D-8 as replaced by R-4, AC-8, AC-9; tests 24, 25′, 25b′). `@/lib/bff/server/reads` is mocked so
// `serverRead()` returns a RECORDING `Read`; the pages' `lib/sales` loaders are NOT mocked, so every read passes through it.
// `currentViewer` stays mocked. Each test names its plant.

const SHIPMENT = 'e1b2c3d4-0000-4000-8000-000000000003';
const ITEM_A = 'c1b2c3d4-0000-4000-8000-000000000001';
const ITEM_B = 'c1b2c3d4-0000-4000-8000-000000000002';
const W1 = 'b1000000-0000-4000-8000-000000000001';
const ORIGIN = 'c9b2c3d4-0000-4000-8000-000000000001';

type Answer = { kind: 'ok'; body: unknown } | { kind: 'session-ended' | 'forbidden' | 'not-found' | 'server-error' | 'unreachable' };
const v = vi.hoisted(() => ({
  codes: [] as string[],
  recorded: [] as { op: string; params?: Readonly<Record<string, string>>; query?: string }[],
  answer: null as null | ((op: string, params?: Readonly<Record<string, string>>) => Answer | Promise<Answer>),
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
class NotFoundThrown extends Error {}
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Redirected(to);
  },
  notFound: () => {
    throw new NotFoundThrown('not found');
  },
  useRouter: () => ({ replace: () => {}, refresh: () => {} }),
  usePathname: () => '/fulfilments/x/return',
}));
vi.mock('@/lib/bff/server/reads', () => ({
  serverRead: () => async (op: string, req: { params?: Readonly<Record<string, string>>; query?: URLSearchParams } = {}) => {
    v.recorded.push({ op, params: req.params, query: req.query?.toString() });
    return v.answer!(op, req.params);
  },
}));

const { default: RecordRoute } = await import('@/app/(app)/fulfilments/[id]/return/page');
const { default: ShipmentRoute } = await import('@/app/(app)/fulfilments/[id]/page');
const { RecordReturnPage } = await import('@/app/(app)/fulfilments/[id]/return/RecordReturnPage');
const { ShipmentsDenied } = await import('@/app/(app)/fulfilments/ShipmentStates');

const fulfilment = () => ({
  id: SHIPMENT,
  fulfilment_number: 'FUL-000003',
  shipped_at: '2026-03-04T11:00:00Z',
  sales_order: { id: 'd1b2c3d4-0000-4000-8000-000000000001', order_number: 'SO-000001' },
  shipped_by: { id: 'f1b2c3d4-0000-4000-8000-000000000001', display_name: 'Wanda Warehouse' },
  lines: [
    { id: 'a1', sales_order_line: { id: 'b1', line_number: 1 }, inventory_item: { id: ITEM_A, sku: 'SKU-1', name: 'Widget' }, quantity: '2.000000', storage_location: { id: ORIGIN, code: 'A-01' }, unit_of_measure_code: 'EA' },
    { id: 'a2', sales_order_line: { id: 'b2', line_number: 2 }, inventory_item: { id: ITEM_B, sku: 'SKU-2', name: 'Gadget' }, quantity: '5.000000', storage_location: { id: ORIGIN, code: 'A-01' }, unit_of_measure_code: 'KG' },
  ],
});
const page = (items: unknown[]) => ({ items, next_cursor: null, previous_cursor: null, tenant_has_rows: true });
const defaultAnswer = (op: string): Answer => {
  if (op === 'GetFulfilment') return { kind: 'ok', body: fulfilment() };
  if (op === 'ListWarehouses') return { kind: 'ok', body: page([{ id: W1, code: 'N', name: 'North', country_code: 'GB', archived_at: null }]) };
  if (op === 'ListStorageLocations') return { kind: 'ok', body: page([{ id: ORIGIN, code: 'A-01', kind: 'bin', archived_at: null }, { id: 'q', code: 'Q-01', kind: 'quarantine', archived_at: null }]) };
  if (op === 'ListSalesReturns') return { kind: 'ok', body: page([]) };
  return { kind: 'ok', body: {} };
};
const FULL = ['sales_return.create', 'fulfilment.view', 'inventory_item.view', 'warehouse.view', 'storage_location.view'];

beforeEach(() => {
  v.recorded = [];
  v.answer = defaultAnswer;
});
afterEach(() => {
  v.answer = defaultAnswer;
});
const ops = () => v.recorded.map((r) => r.op);
const caught = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: unknown) => e,
  );
async function record(codes: string[], id = SHIPMENT): Promise<ReactElement> {
  v.codes = codes;
  const el = await RecordRoute({ params: Promise.resolve({ id }) });
  expect(isValidElement(el)).toBe(true);
  return el as ReactElement;
}
const roleCodes = (name: string) => [...ROLES.find((r) => r.name === name && r.is_system)!.permission_codes];

describe('/fulfilments/[id]/return — gates before any read (D-8)', () => {
  // Plant: read first, or check the gates in another order → red.
  it('the first gate the viewer fails is named, in RECORD_RETURN_GATES’ order, and nothing is read', async () => {
    for (const [codes, operation] of [[[], 'CreateSalesReturn'], [['sales_return.create'], 'GetFulfilment'], [['sales_return.create', 'fulfilment.view'], 'GetItem']] as const) {
      const el = await record([...codes]);
      expect(el.type).toBe(ShipmentsDenied);
      expect((el.props as { operation: string }).operation).toBe(operation);
    }
    expect(v.recorded).toEqual([]);
    render(await record([]));
    expect(document.body.textContent).toContain('Record sales returns');
  });
  it('a non-record id is ST-5 without a read; a 404 is ST-5; a 401 sends to the session-ended notice back to this page', async () => {
    expect(await caught(record(FULL, 'not-an-id'))).toBeInstanceOf(NotFoundThrown);
    expect(v.recorded).toEqual([]);
    v.answer = (op) => (op === 'GetFulfilment' ? { kind: 'not-found' } : defaultAnswer(op));
    expect(await caught(record(FULL))).toBeInstanceOf(NotFoundThrown);
    v.answer = (op) => (op === 'GetFulfilment' ? { kind: 'session-ended' } : defaultAnswer(op));
    const e = await caught(record(FULL));
    expect(e).toBeInstanceOf(Redirected);
    expect((e as Redirected).to).toContain(encodeURIComponent(`/fulfilments/${SHIPMENT}/return`));
  });
});

describe('/fulfilments/[id]/return — the reads and what crosses (25′, 25b′)', () => {
  // Plant: read the bins without the two permissions, or the items for their units again → red.
  it('with warehouse.view and storage_location.view: the shipment, then the walk, and no item read; the select crosses, and no unit map', async () => {
    const el = await record(FULL);
    expect(el.type).toBe(RecordReturnPage);
    expect(ops()).toEqual(['GetFulfilment', 'ListWarehouses', 'ListStorageLocations']);
    const props = el.props as Record<string, unknown>;
    expect(Object.keys(props).sort()).toEqual(['canListReturns', 'canOpenReturn', 'fulfilment', 'locations']);
    expect(props.locations).toEqual({ kind: 'select', bins: [{ id: ORIGIN, code: 'A-01', kind: 'bin' }, { id: 'q', code: 'Q-01', kind: 'quarantine' }] });
    expect(props).toMatchObject({ canOpenReturn: false, canListReturns: false });
  });
  // BK-53. Plant (page.tsx): don't pass the shipment's warehouse → red (North would be read first).
  it('a shipment that serves its warehouse: that warehouse’s locations only', async () => {
    const W2 = 'c6b2c3d4-0000-4000-8000-000000000002';
    v.answer = (op) => {
      if (op === 'GetFulfilment') return { kind: 'ok', body: { ...fulfilment(), warehouse: { id: W2, name: 'South' } } };
      if (op === 'ListWarehouses') return { kind: 'ok', body: page([{ id: W1, name: 'North' }, { id: W2, name: 'South' }]) };
      return defaultAnswer(op);
    };
    const el = await record(FULL);
    expect(ops()).toEqual(['GetFulfilment', 'ListWarehouses', 'ListStorageLocations']);
    expect(v.recorded[2]).toMatchObject({ params: { id: W2 } });
    expect((el.props as Record<string, unknown>).locations).toMatchObject({ kind: 'select' });
  });
  it('without either location permission: no bin read, the fallback said as not permitted (UX D-2)', async () => {
    for (const drop of ['warehouse.view', 'storage_location.view']) {
      v.recorded = [];
      const el = await record(FULL.filter((c) => c !== drop));
      expect(ops()).toEqual(['GetFulfilment']);
      expect((el.props as Record<string, unknown>).locations).toEqual({ kind: 'fallback', why: 'not-permitted' });
    }
  });
  // Plant: treat a 401 on a bin read as the fallback → red; treat a 403 as a page error → red.
  it('a bin read: 401 → the session-ended notice; 403 or a failure → the fallback (load-failed); no match → the fallback (no-warehouse)', async () => {
    v.answer = (op) => (op === 'ListStorageLocations' ? { kind: 'session-ended' } : defaultAnswer(op));
    expect(await caught(record(FULL))).toBeInstanceOf(Redirected);
    for (const kind of ['forbidden', 'server-error'] as const) {
      v.answer = (op) => (op === 'ListWarehouses' ? { kind } : defaultAnswer(op));
      expect(((await record(FULL)).props as Record<string, unknown>).locations).toEqual({ kind: 'fallback', why: 'load-failed' });
    }
    v.answer = (op) => (op === 'ListStorageLocations' ? { kind: 'ok', body: page([]) } : defaultAnswer(op));
    expect(((await record(FULL)).props as Record<string, unknown>).locations).toEqual({ kind: 'fallback', why: 'no-warehouse' });
  });
  it('canOpenReturn and canListReturns follow sales_return.view (RETURN_GATES needs GetFulfilment too, held here)', async () => {
    const el = await record([...FULL, 'sales_return.view']);
    expect(el.props).toMatchObject({ canOpenReturn: true, canListReturns: true });
  });
});

describe('/fulfilments/[id] — canRecordReturn, the server half (test 24)', () => {
  // Plant: show the link to every viewer of the shipment → red.
  it('with the default roles: true for warehouse_operator, owner and admin; false for sales_rep, finance and viewer', async () => {
    const expected: Record<string, boolean> = { warehouse_operator: true, owner: true, admin: true, sales_rep: false, finance: false, viewer: false };
    for (const [name, want] of Object.entries(expected)) {
      v.codes = roleCodes(name);
      const el = await ShipmentRoute({ params: Promise.resolve({ id: SHIPMENT }) });
      if (!isValidElement(el) || (el.props as Record<string, unknown>).canRecordReturn === undefined) {
        expect(want, name).toBe(false);
        continue;
      }
      expect((el.props as Record<string, unknown>).canRecordReturn, name).toBe(want);
    }
  });
});
