import { render, screen } from '@testing-library/react';
import { isValidElement, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ROLES } from '@/components/preview/fixtures/roles';
import { FULFIL } from '@/copy/sales';

// Sales S-1a, the fulfil page's server half (sales-plan.md §1c-5 T9, T10, T13, C-1a, C-2a, L-3; b4-architecture-r14
// final RED M-1 "Recorded transport"). `@/lib/bff/server/reads` is mocked so `serverRead()` returns a RECORDING `Read`
// that answers canned bodies per operation id and records every operation id it is asked for, in order. The page's
// `lib/sales` loaders are NOT mocked, so every read the page causes passes through it. `currentViewer` stays mocked.
// Each test runs `generateMetadata` and the default export where the read set is asserted, and asserts the SET of ids
// (never a count: `cache()` does not dedupe outside a server render).

const ORDER = '5a1b2c3d-0000-4000-8000-0000000000a1';
const ITEM_A = '6b2c3d4e-0000-4000-8000-0000000000b1';
const ITEM_B = '6b2c3d4e-0000-4000-8000-0000000000b2';
const WAREHOUSE = '7c3d4e5f-0000-4000-8000-0000000000c1';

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
}));
vi.mock('@/lib/bff/server/reads', () => ({
  serverRead: () => async (op: string, req: { params?: Readonly<Record<string, string>>; query?: URLSearchParams } = {}) => {
    v.recorded.push({ op, params: req.params, query: req.query?.toString() });
    return v.answer!(op, req.params);
  },
}));

const { default: FulfilRoute, generateMetadata } = await import('@/app/(app)/sales-orders/[id]/fulfil/page');
const { FulfilPage } = await import('@/app/(app)/sales-orders/[id]/fulfil/FulfilPage');
const { FulfilDenied } = await import('@/app/(app)/sales-orders/[id]/fulfil/FulfilStates');

const pickList = (over: Record<string, unknown> = {}) => ({
  id: ORDER,
  order_number: 'SO-000123',
  status: 'confirmed',
  customer: { id: 'c', code: 'NW-01', name: 'Northwind' },
  warehouse: { id: WAREHOUSE, name: 'Main' },
  ship_to_line: '1 High Street',
  ship_to_city: 'Leeds',
  ship_to_postal_code: 'LS1 1AA',
  ship_to_country_code: 'GB',
  lines: [
    { sales_order_line: { id: 'l1', line_number: 1 }, inventory_item: { id: ITEM_A, sku: 'SKU-A', name: 'Bolt' }, quantity: '5.000000', quantity_fulfilled: '0.000000', quantity_outstanding: '5.000000', candidate_bins: [{ storage_location: { id: 'b1', code: 'A-01' }, qty_on_hand: '7.500000' }] },
    { sales_order_line: { id: 'l2', line_number: 2 }, inventory_item: { id: ITEM_A, sku: 'SKU-A', name: 'Bolt' }, quantity: '2.000000', quantity_fulfilled: '0.000000', quantity_outstanding: '2.000000', candidate_bins: [] },
    { sales_order_line: { id: 'l3', line_number: 3 }, inventory_item: { id: ITEM_B, sku: 'SKU-B', name: 'Nut' }, quantity: '1.000000', quantity_fulfilled: '1.000000', quantity_outstanding: '0.000000', candidate_bins: [] },
  ],
  ...over,
});
/** A whole served `Item`, extra fields included, so a test can prove they are dropped (SEC C-2a). */
const item = (id: string, unit: string) => ({
  id,
  sku: `SKU-${id.slice(-2)}`,
  name: 'Thing',
  unit_of_measure_code: unit,
  supplier: { id: 's', name: 'Acme' },
  holds_stock: true,
  reorder_point: '3.000000',
  reorder_quantity: '10.000000',
  archived_at: null,
});
const UNITS: Record<string, string> = { [ITEM_A]: 'EA', [ITEM_B]: 'BOX' };
const defaultAnswer = (op: string, params?: Readonly<Record<string, string>>): Answer => {
  if (op === 'GetPickList') return { kind: 'ok', body: pickList() };
  if (op === 'GetItem') return { kind: 'ok', body: item(params!.id!, UNITS[params!.id!] ?? 'EA') };
  return { kind: 'ok', body: {} };
};

const PICKER = ['fulfilment.view', 'inventory_item.view'];

beforeEach(() => {
  v.recorded = [];
  v.answer = defaultAnswer;
  v.codes = PICKER;
});
afterEach(() => {
  v.answer = defaultAnswer;
});

async function fulfil(codes: string[], id = ORDER): Promise<ReactElement> {
  v.codes = codes;
  const el = await FulfilRoute({ params: Promise.resolve({ id }) });
  expect(isValidElement(el)).toBe(true);
  return el as ReactElement;
}
const ops = () => new Set(v.recorded.map((r) => r.op));

describe('T9 — the fulfil gate order: GetPickList, then GetItem, then the id, then the read', () => {
  it('T9 no GetPickList → ST-4b "View shipments and pick lists", nothing read', async () => {
    const el = await fulfil(['inventory_item.view', 'fulfilment.create']);
    expect(el.type).toBe(FulfilDenied);
    expect((el.props as { operation: string }).operation).toBe('GetPickList');
    expect(v.recorded).toEqual([]);
    render(el);
    // Shipments F-1a (UX key 75) moved this pin: the permission now reads "View shipments and pick lists".
    expect(document.body.textContent).toContain('View shipments and pick lists');
  });

  it('T9 no GetItem → ST-4b "View items", nothing read', async () => {
    const el = await fulfil(['fulfilment.view', 'fulfilment.create']);
    expect(el.type).toBe(FulfilDenied);
    expect((el.props as { operation: string }).operation).toBe('GetItem');
    expect(v.recorded).toEqual([]);
    render(el);
    expect(document.body.textContent).toContain('View items');
  });

  it('T9 a non-record id → ST-5 (notFound), nothing read', async () => {
    await expect(fulfil(PICKER, 'not-an-id')).rejects.toBeInstanceOf(NotFoundThrown);
    expect(v.recorded).toEqual([]);
  });

  it('T9 GetPickList 404 → ST-5; 403 → ST-4b for GetPickList; 401 → the session-ended notice returning to the fulfil page', async () => {
    v.answer = (op, p) => (op === 'GetPickList' ? { kind: 'not-found' } : defaultAnswer(op, p));
    await expect(fulfil(PICKER)).rejects.toBeInstanceOf(NotFoundThrown);
    expect(ops()).toEqual(new Set(['GetPickList']));

    v.recorded = [];
    v.answer = (op, p) => (op === 'GetPickList' ? { kind: 'forbidden' } : defaultAnswer(op, p));
    const denied = await fulfil(PICKER);
    expect(denied.type).toBe(FulfilDenied);
    expect((denied.props as { operation: string }).operation).toBe('GetPickList');
    expect(ops()).toEqual(new Set(['GetPickList']));

    v.answer = (op, p) => (op === 'GetPickList' ? { kind: 'session-ended' } : defaultAnswer(op, p));
    const err = await fulfil(PICKER).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(Redirected);
    const to = new URL((err as Redirected).to, 'https://x.invalid');
    expect(to.pathname).toBe('/login');
    expect(to.searchParams.get('reason')).toBe('session_ended');
    expect(to.searchParams.get('return_to')).toBe(`/sales-orders/${ORDER}/fulfil`);
  });
});

describe('C-1a — the fulfil render reads GetPickList and GetItem, and nothing else (recorded transport)', () => {
  it('C-1a generateMetadata and the page, together, record only {GetPickList, GetItem}; GetItem once per distinct item', async () => {
    const meta = await generateMetadata({ params: Promise.resolve({ id: ORDER }) });
    expect(meta.title).toBe('Pick list for SO-000123 — NW-01 — Northwind');
    await fulfil(PICKER);
    expect(ops()).toEqual(new Set(['GetPickList', 'GetItem']));
    const itemReads = v.recorded.filter((r) => r.op === 'GetItem').map((r) => r.params!.id);
    expect(new Set(itemReads)).toEqual(new Set([ITEM_A, ITEM_B]));
    // the page's own GetItem reads (after its GetPickList) are distinct ids, never once per line
    const lastPick = v.recorded.map((r) => r.op).lastIndexOf('GetPickList');
    const pageItems = v.recorded.slice(lastPick + 1).filter((r) => r.op === 'GetItem').map((r) => r.params!.id);
    expect(pageItems.slice().sort()).toEqual([ITEM_A, ITEM_B].sort());
  });

  it('C-1a a viewer failing the gates: generateMetadata reads nothing', async () => {
    v.codes = ['fulfilment.view'];
    const meta = await generateMetadata({ params: Promise.resolve({ id: ORDER }) });
    expect(meta.title).toBe('Orders to pick');
    expect(v.recorded).toEqual([]);
  });
});

describe('C-2a — only the pick list, the unit map and the back-link booleans reach the client', () => {
  it('C-2a the element is FulfilPage with exactly {list, units, canShip, canOrder, canQueue, canFulfilments, canShipment}; units is id → unit code only', async () => {
    const el = await fulfil(PICKER);
    expect(el.type).toBe(FulfilPage);
    const props = el.props as Record<string, unknown>;
    expect(new Set(Object.keys(props))).toEqual(new Set(['list', 'units', 'canShip', 'canOrder', 'canQueue', 'canFulfilments', 'canShipment']));
    const units = props.units as Record<string, unknown>;
    expect(new Set(Object.keys(units))).toEqual(new Set([ITEM_A, ITEM_B]));
    for (const value of Object.values(units)) expect(typeof value).toBe('string');
    expect(units).toEqual({ [ITEM_A]: 'EA', [ITEM_B]: 'BOX' });
    const serialised = JSON.stringify(props);
    for (const dropped of ['supplier', 'holds_stock', 'reorder_point', 'reorder_quantity', 'Acme']) expect(serialised).not.toContain(dropped);
    // the booleans: PICKER holds no sales_order.view (no order target); the queue needs fulfilment.create. Shipments F-1a
    // test 36 moved this pin: /fulfilments and /fulfilments/[id] are built, so a fulfilment.view holder gets both targets.
    expect(props.canOrder).toBe(false);
    expect(props.canShipment).toBe(true);
    expect(props.canFulfilments).toBe(true);
    expect(props.canQueue).toBe(false);
    expect(((await fulfil([...PICKER, 'fulfilment.create'])).props as { canQueue: boolean }).canQueue).toBe(true);
    // the order page is on disk from S-2: a viewer passing ORDER_GATES gets the order target (PICKER has no sales_order.view)
    const owner = ROLES.find((r) => r.name === 'owner')!.permission_codes;
    expect(((await fulfil(owner)).props as { canOrder: boolean }).canOrder).toBe(true);
  });
});

describe('S-2 — the fulfil page offers the order to a viewer who may open it, and only to one', () => {
  const codesOf = (name: string) => ROLES.find((r) => r.name === name)!.permission_codes;
  it('a sales_rep (sales_order.view and inventory_item.view, no fulfilment.create) gets canOrder; the back link offers the order', async () => {
    const el = await fulfil(codesOf('sales_rep'));
    expect(el.type).toBe(FulfilPage);
    const props = el.props as { canOrder: boolean; canQueue: boolean; canShip: boolean };
    expect(props.canOrder).toBe(true);
    expect(props.canQueue).toBe(false);
    expect(props.canShip).toBe(false);
    render(el);
    expect(screen.getByRole('link', { name: FULFIL.backToOrder('SO-000123') }).getAttribute('href')).toBe(`/sales-orders/${ORDER}`);
  });

  it('a warehouse_operator (no sales_order.view) gets the page without a throw and no order target (the Ship form renders under the provider, fulfil-ship.test)', async () => {
    const el = await fulfil(codesOf('warehouse_operator'));
    expect(el.type).toBe(FulfilPage);
    const props = el.props as { canOrder: boolean; canQueue: boolean; canShip: boolean };
    expect(props.canOrder).toBe(false);
    expect(props.canQueue).toBe(true);
    expect(props.canShip).toBe(true);
  });
});

describe('Shipments F-1a tests 36–37 — the fulfil page offers the shipments register to a fulfilment.view holder', () => {
  it('37 a composed seat with the pick read and ListFulfilments, but neither the order nor the queue, gets "Back to shipments" → /fulfilments', async () => {
    const el = await fulfil(PICKER);
    const props = el.props as { canOrder: boolean; canQueue: boolean; canFulfilments: boolean };
    expect(props).toMatchObject({ canOrder: false, canQueue: false, canFulfilments: true });
    render(el);
    expect(screen.getByRole('link', { name: FULFIL.backToFulfilments }).getAttribute('href')).toBe('/fulfilments');
  });
});

describe('T13 — a failed unit read is a page error, never a bare quantity', () => {
  it('T13 a failed GetItem → the page throws; no other operation is read after it; nothing renders', async () => {
    v.answer = (op, p) => (op === 'GetItem' && p!.id === ITEM_B ? { kind: 'server-error' } : defaultAnswer(op, p));
    await expect(fulfil(PICKER)).rejects.toThrow();
    const firstFailure = v.recorded.findIndex((r) => r.op === 'GetItem' && r.params!.id === ITEM_B);
    expect(firstFailure).toBeGreaterThanOrEqual(0);
    expect(v.recorded.slice(firstFailure + 1).every((r) => r.op === 'GetItem')).toBe(true);
    expect(ops()).toEqual(new Set(['GetPickList', 'GetItem']));
  });

  it('T13 a 403 on GetItem also throws (no fallback read); a 401 → the session-ended notice', async () => {
    v.answer = (op, p) => (op === 'GetItem' ? { kind: 'forbidden' } : defaultAnswer(op, p));
    await expect(fulfil(PICKER)).rejects.toThrow();
    expect(ops()).toEqual(new Set(['GetPickList', 'GetItem']));
    v.answer = (op, p) => (op === 'GetItem' ? { kind: 'session-ended' } : defaultAnswer(op, p));
    await expect(fulfil(PICKER)).rejects.toBeInstanceOf(Redirected);
  });
});

describe('S-1b F-2 — the Ship form rides on ONE server boolean from the served gates (SEC C-1c, s1b-sec.md F-2)', () => {
  it('F-2 canShip = FULFIL_GATES.every(viewerMay) && viewerMay(CreateFulfilment): the sales_rep/viewer/admin shape is false, plus fulfilment.create true', async () => {
    expect(((await fulfil(PICKER)).props as { canShip: boolean }).canShip).toBe(false);
    expect(((await fulfil([...PICKER, 'fulfilment.create'])).props as { canShip: boolean }).canShip).toBe(true);
    // The codes never cross: no prop carries them.
    expect(JSON.stringify((await fulfil([...PICKER, 'fulfilment.create'])).props)).not.toContain('fulfilment.create');
  });

  it('F-2 among the default roles, only owner and warehouse_operator may ship', async () => {
    const passing = ROLES.filter((r) => r.is_system && r.permission_codes.includes('fulfilment.view') && r.permission_codes.includes('inventory_item.view'));
    const shippers: string[] = [];
    for (const role of passing) if (((await fulfil(role.permission_codes)).props as { canShip: boolean }).canShip) shippers.push(role.name);
    expect(shippers.sort()).toEqual(['owner', 'warehouse_operator']);
  });
});

describe('T10 — every viewer passing FULFIL_GATES without the shipping write sees the read-only page (S-1b: key 19’s second form)', () => {
  const readers = ROLES.filter((r) => r.is_system && r.permission_codes.includes('fulfilment.view') && r.permission_codes.includes('inventory_item.view') && !r.permission_codes.includes('fulfilment.create'));

  it('T10 the default roles that pass the gates but cannot ship are admin, sales_rep and viewer', () => {
    expect(readers.map((r) => r.name).sort()).toEqual(['admin', 'sales_rep', 'viewer']);
  });

  for (const role of readers) {
    it(`T10 ${role.name}: the cannot-ship note naming the permission, no form, no Ship button; L-3 no Export/Download/Print control`, async () => {
      const el = await fulfil(role.permission_codes);
      expect(el.type).toBe(FulfilPage);
      const { container, unmount } = render(el);
      expect(container.textContent).toContain(`${FULFIL.cannotShipBefore}Pick and ship orders${FULFIL.cannotShipAfter}`);
      expect(container.querySelector('form')).toBeNull();
      expect(screen.queryByRole('button', { name: /ship/i })).toBeNull();
      for (const control of [...screen.queryAllByRole('button'), ...screen.queryAllByRole('link')]) {
        expect(control.textContent ?? '').not.toMatch(/^(export|download|print)\b/i);
        expect(control.getAttribute('aria-label') ?? '').not.toMatch(/^(export|download|print)\b/i);
      }
      unmount();
    });
  }
});
