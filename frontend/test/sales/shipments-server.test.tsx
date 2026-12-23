import { render } from '@testing-library/react';
import { isValidElement, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ROLES } from '@/components/preview/fixtures/roles';

// Shipments F-1a, the server halves of `/fulfilments` and `/fulfilments/[id]` (f1-fe-lead-design.md D-2, D-3, D-5′; R-7 tests
// 15–17, 27–31′, 34b). `@/lib/bff/server/reads` is mocked so `serverRead()` returns a RECORDING `Read` that answers canned
// bodies per operation id and records every operation id it is asked for; the pages' `lib/sales` loaders are NOT mocked, so
// every read either page causes passes through it. `currentViewer` stays mocked. Read sets are asserted as SETS (`cache()`
// does not dedupe outside a server render). No page here reads an item: the unit comes with the line.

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
    { id: 'a1', sales_order_line: { id: 'b1', line_number: 1 }, inventory_item: { id: ITEM_A, sku: 'SKU-1', name: 'Widget' }, quantity: '2.000000', storage_location: { id: 'l1', code: 'A-01' }, unit_of_measure_code: 'EA' },
    { id: 'a2', sales_order_line: { id: 'b2', line_number: 2 }, inventory_item: { id: ITEM_A, sku: 'SKU-1', name: 'Widget' }, quantity: '1.000000', storage_location: { id: 'l2', code: 'A-02' }, unit_of_measure_code: 'EA' },
    { id: 'a3', sales_order_line: { id: 'b3', line_number: 3 }, inventory_item: { id: ITEM_B, sku: 'SKU-2', name: 'Gadget' }, quantity: '5.000000', storage_location: { id: 'l1', code: 'A-01' }, unit_of_measure_code: 'KG' },
  ],
});
const defaultAnswer = (op: string): Answer => {
  if (op === 'GetFulfilment') return { kind: 'ok', body: fulfilment() };
  if (op === 'ListFulfilments') return { kind: 'ok', body: { items: [fulfilment()], next_cursor: null, previous_cursor: null, tenant_has_rows: true } };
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
    expect(Object.keys(props.initial.items[0]!).sort()).toEqual(['customer', 'fulfilment_number', 'id', 'line_count', 'sales_order', 'shipped_at', 'shipped_by', 'warehouse']);
    expect(props.initial.items[0]!.line_count).toBe(3);
  });

  it('17 the booleans, and nothing else, decide the links: canOpenShipment, canOpenOrder, canOpenCustomer, canOpenWarehouse, canPickQueue, canListOrders', async () => {
    const props = (await register(VIEWER)).props as Record<string, unknown>;
    expect(Object.keys(props).sort()).toEqual(['canListOrders', 'canOpenCustomer', 'canOpenOrder', 'canOpenShipment', 'canOpenWarehouse', 'canPickQueue', 'initial']);
    expect(props).toMatchObject({ canOpenShipment: true, canOpenOrder: false, canOpenCustomer: false, canOpenWarehouse: false, canPickQueue: false, canListOrders: false });
    const all = (await register([...VIEWER, 'sales_order.view', 'fulfilment.create'])).props as Record<string, unknown>;
    expect(all).toMatchObject({ canOpenShipment: true, canOpenOrder: true, canPickQueue: true, canListOrders: true });
    // Each link follows its own page's permission. Plants (page.tsx): swap the two operations, or pass true → red.
    expect((await register([...VIEWER, 'customer.view'])).props).toMatchObject({ canOpenCustomer: true, canOpenWarehouse: false });
    expect((await register([...VIEWER, 'warehouse.view'])).props).toMatchObject({ canOpenCustomer: false, canOpenWarehouse: true });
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
    v.answer = (op) => (op === 'GetFulfilment' ? { kind: 'not-found' } : defaultAnswer(op));
    await expect(shipment(VIEWER)).rejects.toBeInstanceOf(NotFoundThrown);
    expect(ops()).toEqual(new Set(['GetFulfilment']));
    v.answer = (op) => (op === 'GetFulfilment' ? { kind: 'forbidden' } : defaultAnswer(op));
    const denied = await shipment(VIEWER);
    expect(denied.type).toBe(ShipmentsDenied);
    expect((denied.props as { operation: string }).operation).toBe('GetFulfilment');
    v.answer = (op) => (op === 'GetFulfilment' ? { kind: 'session-ended' } : defaultAnswer(op));
    const err = await caught(shipment(VIEWER));
    expect(err).toBeInstanceOf(Redirected);
    const to = new URL((err as Redirected).to, 'https://x.invalid');
    expect(to.pathname).toBe('/login');
    expect(to.searchParams.get('return_to')).toBe(`/fulfilments/${SHIPMENT}`);
  });

  it('29 any other GetFulfilment failure throws to the error page', async () => {
    v.answer = (op) => (op === 'GetFulfilment' ? { kind: 'server-error' } : defaultAnswer(op));
    await expect(shipment(VIEWER)).rejects.toThrow();
  });
});

describe('/fulfilments/[id] — the recorded transport and the line’s own unit (tests 30, 31′)', () => {
  // Plant (page.tsx): read the items for their units again → red.
  it('30 generateMetadata and the page together record only {GetFulfilment}: the unit comes with the line', async () => {
    const meta = await generateMetadata({ params: Promise.resolve({ id: SHIPMENT }) });
    expect(meta.title).toBe('FUL-000003');
    v.recorded = [];
    await shipment(VIEWER);
    expect(ops()).toEqual(new Set(['GetFulfilment']));
  });

  it('30 generateMetadata for a viewer failing a gate, or a non-record id, reads nothing and says Shipments', async () => {
    v.codes = ['fulfilment.view'];
    expect((await generateMetadata({ params: Promise.resolve({ id: SHIPMENT }) })).title).toBe('Shipments');
    v.codes = VIEWER;
    expect((await generateMetadata({ params: Promise.resolve({ id: 'x' }) })).title).toBe('Shipments');
    expect(v.recorded).toEqual([]);
  });

  // Invoices F-2b (D-6, D-7; R16-4) moved this pin: three more props cross — `invoices` (the section's money-free first page, or
  // null without ListInvoices), `canIssue` and `canOpenInvoice` — and nothing else of the viewer.
  it('31′ the props are exactly the shipment, the two sections and the booleans: no unit map', async () => {
    const el = await shipment(VIEWER);
    expect(el.type).toBe(ShipmentPage);
    const props = el.props as Record<string, unknown>;
    // Credit family F-3a moved this pin: `returns` (the Returns section's first page, null without ListSalesReturns) and
    // `canOpenReturn` (RETURN_GATES) join the props. Credit family F-3b moved it again: `canRecordReturn` (RECORD_RETURN_GATES,
    // the Record return link) joins. The unit now comes with the line, so `units` left.
    expect(Object.keys(props).sort()).toEqual(['canIssue', 'canOpenCustomer', 'canOpenInvoice', 'canOpenOrder', 'canOpenReturn', 'canOpenWarehouse', 'canRecordReturn', 'fulfilment', 'invoices', 'returns', 'showPickListLink']);
    expect(props).toMatchObject({ invoices: null, canIssue: false, canOpenInvoice: false, returns: null, canOpenReturn: false, canRecordReturn: false, canOpenCustomer: false, canOpenWarehouse: false });
    // Plants (page.tsx): swap the two operations, or pass true → red.
    expect((await shipment([...VIEWER, 'customer.view'])).props).toMatchObject({ canOpenCustomer: true, canOpenWarehouse: false });
    expect((await shipment([...VIEWER, 'warehouse.view'])).props).toMatchObject({ canOpenCustomer: false, canOpenWarehouse: true });
  });

  // Plant (lib/sales/shipments.ts): drop the unit check in the line guard → red.
  it('31′ a line without its unit throws to the error page: not a redirect, not ST-5 (no quantity without its unit)', async () => {
    const body = fulfilment();
    v.answer = (op) => (op === 'GetFulfilment' ? { kind: 'ok', body: { ...body, lines: body.lines.map((l, i) => (i === 2 ? { ...l, unit_of_measure_code: undefined } : l)) } } : defaultAnswer(op));
    const err = await caught(shipment(VIEWER));
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(Redirected);
    expect(err).not.toBeInstanceOf(NotFoundThrown);
    expect(ops()).toEqual(new Set(['GetFulfilment']));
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

// ---- Invoices F-2b: the shipment page's Invoices section and Issue invoice, the server half (f2-fe-lead-design.md D-6, D-7,
// §5.2; tests 28, 41, and the R16-4 narrowing at the server edge) ----

const INVOICE_ID = 'a7b2c3d4-0000-4000-8000-000000000001';
/** A whole served `Invoice`, money and customer included, so a test can prove none of it crosses to the shipment page. */
const servedInvoice = (over: Record<string, unknown> = {}) => ({
  id: INVOICE_ID,
  invoice_number: 'INV-000001',
  status: 'issued',
  total_amount: '99.9900',
  currency_code: 'GBP',
  issued_at: '2026-03-04T11:00:00Z',
  due_at: '2026-04-03T11:00:00Z',
  paid_at: null,
  paid_by: null,
  fulfilment: { id: SHIPMENT, fulfilment_number: 'FUL-000003' },
  customer: { id: 'c9b2c3d4-0000-4000-8000-000000000001', code: 'C-001', name: 'SENTINEL-CUST' },
  amount_credited: '0.0000',
  amount_due: '99.9900',
  credited_in_full: false,
  ...over,
});
const withInvoices = (items: unknown[]) => (op: string): Answer =>
  op === 'ListInvoices' ? { kind: 'ok', body: { items, next_cursor: null, previous_cursor: null, tenant_has_rows: true } } : defaultAnswer(op);

describe('/fulfilments/[id] — the Invoices section and Issue invoice, server half (Invoices F-2b, tests 28, 41)', () => {
  // Plant P28 (page.tsx): read ListInvoices whatever the viewer holds → red for warehouse_operator here.
  it('28 / 41 the read set per default seat: ListInvoices?fulfilment_id= only for a ListInvoices holder; the operator reads none and gets no section', async () => {
    v.answer = withInvoices([servedInvoice()]);
    for (const name of ['owner', 'admin', 'sales_rep', 'viewer']) {
      v.recorded = [];
      const props = (await shipment(roleCodes(name))).props as { invoices: unknown };
      // Credit family F-3a: every default seat that opens a shipment also lists its returns (ListSalesReturns, D-9).
      expect(ops(), name).toEqual(new Set(['GetFulfilment', 'ListInvoices', 'ListSalesReturns']));
      const list = v.recorded.filter((r) => r.op === 'ListInvoices');
      expect(list.map((r) => r.query), name).toEqual([`fulfilment_id=${SHIPMENT}`]);
      expect(props.invoices, name).not.toBeNull();
    }
    v.recorded = [];
    const op = (await shipment(roleCodes('warehouse_operator'))).props as { invoices: unknown };
    expect(ops()).toEqual(new Set(['GetFulfilment', 'ListSalesReturns']));
    expect(op.invoices).toBeNull();
  });

  // Plant P41 (page.tsx): read GetInvoice once per listed row → red (the set grows).
  it('41 no per-row invoice read: two listed invoices still read only {GetFulfilment, ListInvoices}', async () => {
    v.answer = withInvoices([servedInvoice(), servedInvoice({ id: 'a7b2c3d4-0000-4000-8000-000000000002', invoice_number: 'INV-000002', status: 'void', amount_due: '0.0000' })]);
    await shipment(roleCodes('sales_rep'));
    expect(ops()).toEqual(new Set(['GetFulfilment', 'ListInvoices', 'ListSalesReturns']));
    expect(v.recorded.filter((r) => r.op === 'ListInvoices')).toHaveLength(1);
  });

  // Plant P-narrow (lib/sales/invoices.ts): return the served items unmapped → red (extra keys; the sentinels cross).
  it('R16-4 the section rows cross money-free: exactly id, invoice_number, status, credited_in_full, issued_at; no amount, customer or due date', async () => {
    v.answer = withInvoices([servedInvoice()]);
    const props = (await shipment(roleCodes('sales_rep'))).props as { invoices: { kind: string; items: Record<string, unknown>[] } };
    expect(props.invoices.kind).toBe('ok');
    expect(Object.keys(props.invoices.items[0]!).sort()).toEqual(['credited_in_full', 'id', 'invoice_number', 'issued_at', 'status']);
    const crossed = JSON.stringify(props.invoices);
    for (const sentinel of ['99.99', 'SENTINEL-CUST', 'GBP', '2026-04-03']) expect(crossed, sentinel).not.toContain(sentinel);
  });

  it('canIssue and canOpenInvoice per default seat (D-10): Issue for owner, admin, sales_rep; invoice links for every ListInvoices holder', async () => {
    const decide = async (name: string) => (await shipment(roleCodes(name))).props as { canIssue: boolean; canOpenInvoice: boolean };
    expect(await decide('owner')).toMatchObject({ canIssue: true, canOpenInvoice: true });
    expect(await decide('admin')).toMatchObject({ canIssue: true, canOpenInvoice: true });
    expect(await decide('sales_rep')).toMatchObject({ canIssue: true, canOpenInvoice: true });
    expect(await decide('viewer')).toMatchObject({ canIssue: false, canOpenInvoice: true });
    expect(await decide('warehouse_operator')).toMatchObject({ canIssue: false, canOpenInvoice: false });
    // A composed seat that may issue but not open invoices (FA-1): the button, no links, no section.
    expect((await shipment([...VIEWER, 'invoice.issue'])).props).toMatchObject({ canIssue: true, canOpenInvoice: false, invoices: null });
  });

  it('the section read failing: 401 → the session-ended notice; 403 and anything else cross as the section\'s own state, never a throw', async () => {
    v.answer = (op) => (op === 'ListInvoices' ? { kind: 'session-ended' } : defaultAnswer(op));
    expect(await caught(shipment(roleCodes('sales_rep')))).toBeInstanceOf(Redirected);
    for (const kind of ['forbidden', 'not-found', 'server-error', 'unreachable'] as const) {
      v.answer = (op) => (op === 'ListInvoices' ? { kind } : defaultAnswer(op));
      const props = (await shipment(roleCodes('sales_rep'))).props as { invoices: unknown };
      expect(props.invoices, kind).toEqual({ kind });
    }
  });

  // Plant P-L9 (page.tsx): await either list before starting the other → red (the other is not yet asked for).
  it('L-9 the two section lists start together: each is asked for while the other is still unanswered', async () => {
    const both = roleCodes('sales_rep');
    for (const [held, other] of [['ListSalesReturns', 'ListInvoices'], ['ListInvoices', 'ListSalesReturns']] as const) {
      v.recorded = [];
      let release = () => {};
      const gate = new Promise<void>((r) => {
        release = r;
      });
      const base = withInvoices([servedInvoice()]);
      v.answer = async (op) => {
        if (op === held) await gate;
        return base(op);
      };
      const pending = shipment(both);
      await new Promise((r) => setTimeout(r, 20));
      const asked = v.recorded.map((r) => r.op);
      release();
      await pending;
      expect(asked, `${other} while ${held} is unanswered`).toContain(other);
      expect(asked).toContain(held);
    }
  });
});

// Credit family F-3a (f3-fe-lead-design.md D-9; §9 tests 22′, 23; RECONCILE R-19): the shipment page's Returns section, server
// half. Each test names its plant.
const servedReturn = (over: Record<string, unknown> = {}) => ({
  id: 'b7b2c3d4-0000-4000-8000-000000000001',
  sales_return_number: 'RET-000001',
  reason: 'defective',
  returned_at: '2026-03-05T11:00:00Z',
  fulfilment: { id: SHIPMENT, fulfilment_number: 'FUL-000003' },
  invoice: { id: 'a7b2c3d4-0000-4000-8000-000000000009', invoice_number: 'INV-SENTINEL' },
  credit_target: null,
  deducts: false,
  recorded_by: { id: 'u1', display_name: 'Wanda' },
  created_at: '2026-03-05T11:00:00Z',
  lines: [
    {
      id: 'l1',
      fulfilment_line: { id: 'fl1', sales_order_line: { id: 'sol1', line_number: 1 }, inventory_item: { id: 'i1', sku: 'SKU-1', name: 'Bolt' }, storage_location: { id: 'b1', code: 'BIN-SENTINEL' } },
      inventory_item: { id: 'i1', sku: 'SKU-1', name: 'Bolt' },
      quantity: '2.000000',
      storage_location: { id: 'b1', code: 'BIN-SENTINEL' },
      quantity_credited: '0.000000',
      unit_of_measure_code: 'EA',
    },
  ],
  ...over,
});
const withReturns = (items: unknown[]) => (op: string): Answer =>
  op === 'ListSalesReturns' ? { kind: 'ok', body: { items, next_cursor: null, previous_cursor: null, tenant_has_rows: true } } : defaultAnswer(op);

describe('/fulfilments/[id] — the Returns section, server half (Credit family F-3a, tests 22′, 23)', () => {
  // Plant P22-fetch (page.tsx): read ListSalesReturns whatever the viewer holds → red (the VIEWER seat holds no sales_return.view).
  it('22′ shown and fetched only for a ListSalesReturns holder: fulfilment_id is its one filter; without the code nothing is read and returns is null', async () => {
    v.answer = withReturns([servedReturn()]);
    const without = (await shipment(VIEWER)).props as { returns: unknown };
    expect(ops()).toEqual(new Set(['GetFulfilment']));
    expect(without.returns).toBeNull();
    v.recorded = [];
    const withCode = (await shipment([...VIEWER, 'sales_return.view'])).props as { returns: { kind: string }; canOpenReturn: boolean };
    expect(v.recorded.filter((r) => r.op === 'ListSalesReturns').map((r) => r.query)).toEqual([`fulfilment_id=${SHIPMENT}`]);
    expect(withCode.returns.kind).toBe('ok');
    expect(withCode.canOpenReturn).toBe(true);
  });

  // Plant P22-cut (lib/sales/returns.ts): return the served items unmapped → red (extra keys; the sentinels cross).
  it('22′ the rows cross cut to {id, number, returnedAt, reason, creditKey}: no invoice number, no bin code', async () => {
    v.answer = withReturns([servedReturn()]);
    const props = (await shipment(roleCodes('warehouse_operator'))).props as { returns: { kind: string; items: Record<string, unknown>[] } };
    expect(props.returns.kind).toBe('ok');
    expect(Object.keys(props.returns.items[0]!).sort()).toEqual(['creditKey', 'id', 'number', 'reason', 'returnedAt']);
    const crossed = JSON.stringify(props.returns);
    for (const sentinel of ['INV-SENTINEL', 'BIN-SENTINEL']) expect(crossed, sentinel).not.toContain(sentinel);
  });

  // Plant P23 (page.tsx): read GetSalesReturn once per listed row → red (the set grows).
  it('23 the read set: two listed returns still read only {GetFulfilment, ListSalesReturns} for the operator', async () => {
    v.answer = withReturns([servedReturn(), servedReturn({ id: 'b7b2c3d4-0000-4000-8000-000000000002', sales_return_number: 'RET-000002' })]);
    await shipment(roleCodes('warehouse_operator'));
    expect(ops()).toEqual(new Set(['GetFulfilment', 'ListSalesReturns']));
    expect(v.recorded.filter((r) => r.op === 'ListSalesReturns')).toHaveLength(1);
  });

  it('a 401 on the returns read → the session-ended notice', async () => {
    v.answer = (op) => (op === 'ListSalesReturns' ? { kind: 'session-ended' } : defaultAnswer(op));
    expect(await caught(shipment(roleCodes('warehouse_operator')))).toBeInstanceOf(Redirected);
  });
});
