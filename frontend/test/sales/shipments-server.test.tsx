import { render } from '@testing-library/react';
import { isValidElement, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ROLES } from '@/components/preview/fixtures/roles';

// Shipments F-1a, the server halves of `/fulfilments` and `/fulfilments/[id]` (f1-fe-lead-design.md D-2, D-3, D-5′; R-7 tests
// 15–17, 27–31′, 34b). `@/lib/bff/server/reads` is mocked so `serverRead()` returns a RECORDING `Read` that answers canned
// bodies per operation id and records every operation id it is asked for; the pages' `lib/sales` loaders are NOT mocked, so
// every read either page causes passes through it. `currentViewer` stays mocked. Read sets are asserted as SETS (`cache()`
// does not dedupe outside a server render), and the GetItem ids as distinct ids.

const SHIPMENT = 'e1b2c3d4-0000-4000-8000-000000000003';
const ORDER = 'd1b2c3d4-0000-4000-8000-000000000001';
const ITEM_A = 'c1b2c3d4-0000-4000-8000-000000000001';
const ITEM_B = 'c1b2c3d4-0000-4000-8000-000000000002';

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
  usePathname: () => '/fulfilments',
}));
vi.mock('@/lib/bff/server/reads', () => ({
  serverRead: () => async (op: string, req: { params?: Readonly<Record<string, string>>; query?: URLSearchParams } = {}) => {
    v.recorded.push({ op, params: req.params, query: req.query?.toString() });
    return v.answer!(op, req.params);
  },
}));

const { default: RegisterRoute } = await import('@/app/(app)/fulfilments/page');
const { default: ShipmentRoute, generateMetadata } = await import('@/app/(app)/fulfilments/[id]/page');
const { ShipmentsList } = await import('@/app/(app)/fulfilments/ShipmentsList');
const { ShipmentPage } = await import('@/app/(app)/fulfilments/[id]/ShipmentPage');
const { ShipmentsDenied } = await import('@/app/(app)/fulfilments/ShipmentStates');

const fulfilment = () => ({
  id: SHIPMENT,
  fulfilment_number: 'FUL-000003',
  shipped_at: '2026-03-04T11:00:00Z',
  sales_order: { id: ORDER, order_number: 'SO-000001' },
  shipped_by: { id: 'f1b2c3d4-0000-4000-8000-000000000001', display_name: 'Wanda Warehouse' },
  lines: [
    { id: 'a1', sales_order_line: { id: 'b1', line_number: 1 }, inventory_item: { id: ITEM_A, sku: 'SKU-1', name: 'Widget' }, quantity: '2.000000', storage_location: { id: 'l1', code: 'A-01' } },
    { id: 'a2', sales_order_line: { id: 'b2', line_number: 2 }, inventory_item: { id: ITEM_A, sku: 'SKU-1', name: 'Widget' }, quantity: '1.000000', storage_location: { id: 'l2', code: 'A-02' } },
    { id: 'a3', sales_order_line: { id: 'b3', line_number: 3 }, inventory_item: { id: ITEM_B, sku: 'SKU-2', name: 'Gadget' }, quantity: '5.000000', storage_location: { id: 'l1', code: 'A-01' } },
  ],
});
/** A whole served `Item`, extra fields included, so a test can prove they are dropped (SEC C-2a). */
const item = (id: string, unit: string) => ({ id, sku: 'SKU', name: 'Thing', unit_of_measure_code: unit, supplier: { id: 's', name: 'Acme' }, holds_stock: true, reorder_point: '3.000000', reorder_quantity: '10.000000', archived_at: null });
const UNITS: Record<string, string> = { [ITEM_A]: 'EA', [ITEM_B]: 'KG' };
const defaultAnswer = (op: string, params?: Readonly<Record<string, string>>): Answer => {
  if (op === 'GetFulfilment') return { kind: 'ok', body: fulfilment() };
  if (op === 'ListFulfilments') return { kind: 'ok', body: { items: [fulfilment()], next_cursor: null, previous_cursor: null, tenant_has_rows: true } };
  if (op === 'GetItem') return { kind: 'ok', body: item(params!.id!, UNITS[params!.id!] ?? 'EA') };
  return { kind: 'ok', body: {} };
};

const VIEWER = ['fulfilment.view', 'inventory_item.view'];

beforeEach(() => {
  v.recorded = [];
  v.answer = defaultAnswer;
  v.codes = VIEWER;
});
afterEach(() => {
  v.answer = defaultAnswer;
});

const ops = () => new Set(v.recorded.map((r) => r.op));
const caught = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: unknown) => e,
  );
async function register(codes: string[]): Promise<ReactElement> {
  v.codes = codes;
  const el = await RegisterRoute();
  expect(isValidElement(el)).toBe(true);
  return el as ReactElement;
}
async function shipment(codes: string[], id = SHIPMENT): Promise<ReactElement> {
  v.codes = codes;
  const el = await ShipmentRoute({ params: Promise.resolve({ id }) });
  expect(isValidElement(el)).toBe(true);
  return el as ReactElement;
}
const roleCodes = (name: string) => [...ROLES.find((r) => r.name === name && r.is_system)!.permission_codes];

describe('/fulfilments — the register’s server half (tests 15–17)', () => {
  it('15 without ListFulfilments → ST-4b naming "View shipments and pick lists", nothing read', async () => {
    const el = await register(['inventory_item.view']);
    expect(el.type).toBe(ShipmentsDenied);
    expect(v.recorded).toEqual([]);
    render(el);
    expect(document.body.textContent).toContain('View shipments and pick lists');
  });

  it('16 reads ListFulfilments once, with no query (no fixed filter, no archived), and hands rows as ShipmentRow (no lines)', async () => {
    const el = await register(VIEWER);
    expect(el.type).toBe(ShipmentsList);
    expect(ops()).toEqual(new Set(['ListFulfilments']));
    expect(v.recorded.map((r) => r.query ?? '')).toEqual(['']);
    const props = el.props as { initial: { kind: string; items: Record<string, unknown>[] } };
    expect(props.initial.kind).toBe('ok');
    expect(Object.keys(props.initial.items[0]!).sort()).toEqual(['fulfilment_number', 'id', 'line_count', 'sales_order', 'shipped_at', 'shipped_by']);
    expect(props.initial.items[0]!.line_count).toBe(3);
  });

  it('17 the booleans, and nothing else, decide the links: canOpenShipment, canOpenOrder, canPickQueue, canListOrders', async () => {
    const props = (await register(VIEWER)).props as Record<string, unknown>;
    expect(Object.keys(props).sort()).toEqual(['canListOrders', 'canOpenOrder', 'canOpenShipment', 'canPickQueue', 'initial']);
    expect(props).toMatchObject({ canOpenShipment: true, canOpenOrder: false, canPickQueue: false, canListOrders: false });
    const all = (await register([...VIEWER, 'sales_order.view', 'fulfilment.create'])).props as Record<string, unknown>;
    expect(all).toMatchObject({ canOpenShipment: true, canOpenOrder: true, canPickQueue: true, canListOrders: true });
    const noItem = (await register(['fulfilment.view'])).props as Record<string, unknown>;
    expect(noItem).toMatchObject({ canOpenShipment: false });
  });

  it('17 a 401 → the session-ended notice returning to /fulfilments; a 403 → ST-4b', async () => {
    v.answer = () => ({ kind: 'session-ended' });
    const err = await caught(register(VIEWER));
    expect(err).toBeInstanceOf(Redirected);
    expect(new URL((err as Redirected).to, 'https://x.invalid').searchParams.get('return_to')).toBe('/fulfilments');
    v.answer = () => ({ kind: 'forbidden' });
    expect((await register(VIEWER)).type).toBe(ShipmentsDenied);
  });
});

describe('/fulfilments/[id] — the gate order: GetFulfilment, then GetItem, then the id, then the read (tests 27–29)', () => {
  it('27 no GetFulfilment → ST-4b naming GetFulfilment, nothing read; no GetItem → ST-4b naming GetItem, nothing read', async () => {
    const a = await shipment(['inventory_item.view']);
    expect(a.type).toBe(ShipmentsDenied);
    expect((a.props as { operation: string }).operation).toBe('GetFulfilment');
    const b = await shipment(['fulfilment.view']);
    expect(b.type).toBe(ShipmentsDenied);
    expect((b.props as { operation: string }).operation).toBe('GetItem');
    expect(v.recorded).toEqual([]);
    render(b);
    expect(document.body.textContent).toContain('View items');
  });

  it('28 a gated non-record id → ST-5, nothing read; an ungated non-record id → ST-4b, never ST-5', async () => {
    await expect(shipment(VIEWER, 'not-an-id')).rejects.toBeInstanceOf(NotFoundThrown);
    expect(v.recorded).toEqual([]);
    expect((await shipment(['inventory_item.view'], 'not-an-id')).type).toBe(ShipmentsDenied);
  });

  it('29 GetFulfilment 404 → ST-5; 403 → ST-4b for GetFulfilment; 401 → the session-ended notice returning to the shipment page', async () => {
    v.answer = (op, p) => (op === 'GetFulfilment' ? { kind: 'not-found' } : defaultAnswer(op, p));
    await expect(shipment(VIEWER)).rejects.toBeInstanceOf(NotFoundThrown);
    expect(ops()).toEqual(new Set(['GetFulfilment']));
    v.answer = (op, p) => (op === 'GetFulfilment' ? { kind: 'forbidden' } : defaultAnswer(op, p));
    const denied = await shipment(VIEWER);
    expect(denied.type).toBe(ShipmentsDenied);
    expect((denied.props as { operation: string }).operation).toBe('GetFulfilment');
    v.answer = (op, p) => (op === 'GetFulfilment' ? { kind: 'session-ended' } : defaultAnswer(op, p));
    const err = await caught(shipment(VIEWER));
    expect(err).toBeInstanceOf(Redirected);
    const to = new URL((err as Redirected).to, 'https://x.invalid');
    expect(to.pathname).toBe('/login');
    expect(to.searchParams.get('return_to')).toBe(`/fulfilments/${SHIPMENT}`);
  });

  it('29 any other GetFulfilment failure throws to the error page', async () => {
    v.answer = (op, p) => (op === 'GetFulfilment' ? { kind: 'server-error' } : defaultAnswer(op, p));
    await expect(shipment(VIEWER)).rejects.toThrow();
  });
});

describe('/fulfilments/[id] — the recorded transport and the unit join (tests 30, 31′)', () => {
  it('30 generateMetadata and the page together record only {GetFulfilment, GetItem}; GetItem once per distinct item', async () => {
    const meta = await generateMetadata({ params: Promise.resolve({ id: SHIPMENT }) });
    expect(meta.title).toBe('FUL-000003');
    v.recorded = [];
    await shipment(VIEWER);
    expect(ops()).toEqual(new Set(['GetFulfilment', 'GetItem']));
    const itemReads = v.recorded.filter((r) => r.op === 'GetItem').map((r) => r.params!.id);
    expect(itemReads.slice().sort()).toEqual([ITEM_A, ITEM_B].sort());
  });

  it('30 generateMetadata for a viewer failing a gate, or a non-record id, reads nothing and says Shipments', async () => {
    v.codes = ['fulfilment.view'];
    expect((await generateMetadata({ params: Promise.resolve({ id: SHIPMENT }) })).title).toBe('Shipments');
    v.codes = VIEWER;
    expect((await generateMetadata({ params: Promise.resolve({ id: 'x' }) })).title).toBe('Shipments');
    expect(v.recorded).toEqual([]);
  });

  it('31′ the props are exactly {fulfilment, units, canOpenOrder, showPickListLink}; units carry the unit code only', async () => {
    const el = await shipment(VIEWER);
    expect(el.type).toBe(ShipmentPage);
    const props = el.props as Record<string, unknown>;
    expect(Object.keys(props).sort()).toEqual(['canOpenOrder', 'fulfilment', 'showPickListLink', 'units']);
    expect(props.units).toEqual(UNITS);
  });

  it('31′ a unit read failing: 401 → the session-ended notice; anything else throws (no quantity without its unit)', async () => {
    v.answer = (op, p) => (op === 'GetItem' ? { kind: 'session-ended' } : defaultAnswer(op, p));
    expect(await caught(shipment(VIEWER))).toBeInstanceOf(Redirected);
    for (const kind of ['forbidden', 'not-found', 'server-error'] as const) {
      v.answer = (op, p) => (op === 'GetItem' ? { kind } : defaultAnswer(op, p));
      const err = await caught(shipment(VIEWER));
      expect(err, kind).toBeInstanceOf(Error);
      expect(err, kind).not.toBeInstanceOf(Redirected);
      expect(err, kind).not.toBeInstanceOf(NotFoundThrown);
    }
  });
});

describe('/fulfilments/[id] — showPickListLink, the server half (D-5′; test 34b)', () => {
  it('34b with the default roles: true for warehouse_operator; false for sales_rep and viewer', async () => {
    const decide = async (name: string) => (await shipment(roleCodes(name))).props as { canOpenOrder: boolean; showPickListLink: boolean };
    expect(await decide('warehouse_operator')).toMatchObject({ canOpenOrder: false, showPickListLink: true });
    expect(await decide('sales_rep')).toMatchObject({ canOpenOrder: true, showPickListLink: false });
    const viewer = await decide('viewer');
    expect(viewer.showPickListLink).toBe(false);
  });

  it('34b a composed seat: canOpenOrder wins over the pick link; neither for a seat without fulfilment.view is reachable (the page denies first)', async () => {
    expect((await shipment([...VIEWER, 'sales_order.view'])).props).toMatchObject({ canOpenOrder: true, showPickListLink: false });
    expect((await shipment(VIEWER)).props).toMatchObject({ canOpenOrder: false, showPickListLink: true });
  });
});
