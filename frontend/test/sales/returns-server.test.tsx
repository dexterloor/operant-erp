import { isValidElement, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ROLES } from '@/components/preview/fixtures/roles';
import { renderWired, shownText } from '../wired/harness';

// Credit family F-3a, the server halves of `/sales-returns` and `/sales-returns/[id]` (f3-fe-lead-design.md D-4, D-5, D-15;
// §9 tests 6, 9, 11, 12, 14, 15, 17, 18, 19, 20). `@/lib/bff/server/reads` is mocked so `serverRead()` returns a RECORDING
// `Read`; the pages' `lib/sales` loaders are NOT mocked. `currentViewer` stays mocked. The returned elements are inspected by
// type and props (what reaches the client: booleans, never role names). Every fixture is a shape the server can serve (R-9).
// Each test names its plant.

const RETURN = 'b7b2c3d4-0000-4000-8000-000000000001';
const SHIPMENT = 'e1b2c3d4-0000-4000-8000-000000000003';
const ITEM_A = 'c1b2c3d4-0000-4000-8000-000000000001';
const ITEM_B = 'c1b2c3d4-0000-4000-8000-000000000002';

type Answer = { kind: 'ok'; body: unknown } | { kind: 'session-ended' | 'forbidden' | 'not-found' | 'server-error' | 'unreachable' };
const v = vi.hoisted(() => ({
  codes: [] as string[],
  recorded: [] as { op: string; params?: Readonly<Record<string, string>>; query?: string }[],
  answer: null as null | ((op: string, params?: Readonly<Record<string, string>>) => Answer),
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
  usePathname: () => '/sales-returns',
}));
vi.mock('@/lib/bff/server/reads', () => ({
  serverRead: () => async (op: string, req: { params?: Readonly<Record<string, string>>; query?: URLSearchParams } = {}) => {
    v.recorded.push({ op, params: req.params, query: req.query?.toString() });
    return v.answer!(op, req.params);
  },
}));

const { default: RegisterRoute } = await import('@/app/(app)/sales-returns/page');
const { default: ReturnRoute, generateMetadata } = await import('@/app/(app)/sales-returns/[id]/page');
const { SalesReturnsList } = await import('@/app/(app)/sales-returns/SalesReturnsList');
const { ReturnPage } = await import('@/app/(app)/sales-returns/[id]/ReturnPage');
const { ReturnsDenied } = await import('@/app/(app)/sales-returns/ReturnStates');

const line = (id: string, item: string, n: number) => ({
  id,
  fulfilment_line: { id: `f-${id}`, sales_order_line: { id: `s-${id}`, line_number: n }, inventory_item: { id: item, sku: `SKU-${n}`, name: 'Thing' }, storage_location: { id: 'b1', code: 'A-01' } },
  inventory_item: { id: item, sku: `SKU-${n}`, name: 'Thing' },
  quantity: '2.000000',
  storage_location: { id: 'b1', code: 'A-01' },
  quantity_credited: '0.000000',
  unit_of_measure_code: item === ITEM_B ? 'KG' : 'EA',
});
const salesReturn = (over: Record<string, unknown> = {}) => ({
  id: RETURN,
  sales_return_number: 'RET-000001',
  reason: 'defective',
  returned_at: '2026-03-05T11:00:00Z',
  fulfilment: { id: SHIPMENT, fulfilment_number: 'FUL-000003' },
  invoice: { id: 'a7b2c3d4-0000-4000-8000-000000000001', invoice_number: 'INV-000001' },
  credit_target: null,
  deducts: false,
  recorded_by: { id: 'u1', display_name: 'Wanda' },
  created_at: '2026-03-05T11:00:00Z',
  lines: [line('a1b2c3d4-0000-4000-8000-000000000001', ITEM_A, 1), line('a1b2c3d4-0000-4000-8000-000000000002', ITEM_A, 2), line('a1b2c3d4-0000-4000-8000-000000000003', ITEM_B, 3)],
  ...over,
});
const item = (id: string) => ({ id, sku: 'SKU', name: 'Thing', unit_of_measure_code: id === ITEM_B ? 'KG' : 'EA', supplier: { id: 's', name: 'Acme' }, holds_stock: true, reorder_point: '3.000000', reorder_quantity: '10.000000', archived_at: null });
const defaultAnswer = (op: string, params?: Readonly<Record<string, string>>): Answer => {
  if (op === 'ListSalesReturns') return { kind: 'ok', body: { items: [salesReturn()], next_cursor: null, previous_cursor: null, tenant_has_rows: true } };
  if (op === 'GetSalesReturn') return { kind: 'ok', body: salesReturn() };
  if (op === 'GetItem') return { kind: 'ok', body: item(params!.id!) };
  return { kind: 'server-error' };
};

const roleCodes = (name: string) => [...ROLES.find((r) => r.name === name && r.is_system)!.permission_codes];

beforeEach(() => {
  v.recorded = [];
  v.answer = defaultAnswer;
  v.codes = roleCodes('viewer');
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
async function register(codes: string[], query: Record<string, string> = {}): Promise<ReactElement> {
  v.codes = codes;
  const el = await RegisterRoute({ searchParams: Promise.resolve(query) });
  expect(isValidElement(el)).toBe(true);
  return el as ReactElement;
}
async function returnPage(codes: string[], id = RETURN): Promise<ReactElement> {
  v.codes = codes;
  const el = await ReturnRoute({ params: Promise.resolve({ id }) });
  expect(isValidElement(el)).toBe(true);
  return el as ReactElement;
}
const props = (el: ReactElement) => el.props as Record<string, unknown>;

describe('/sales-returns — the register’s server half (tests 9, 11, 12, 14, 15)', () => {
  it('9 page 1 of All by default: exactly one ListSalesReturns with no filter, no sort, no limit, no cursor, no q (plant: send creditable=true by default → red)', async () => {
    const el = await register(roleCodes('viewer'));
    expect(el.type).toBe(SalesReturnsList);
    expect(ops()).toEqual(['ListSalesReturns']);
    expect(v.recorded[0]!.query).toBe('');
    expect(props(el).initialView).toBe('all');
  });

  it('9 the addressed view sends its one served filter', async () => {
    await register(roleCodes('viewer'), { status: 'creditable' });
    expect(v.recorded[0]!.query).toBe('creditable=true');
    v.recorded = [];
    await register(roleCodes('viewer'), { status: 'deducts' });
    expect(v.recorded[0]!.query).toBe('deducts=true');
  });

  it('11 the payment view is offered and sent only for a ListInvoices holder; for anyone else the address falls back to All (plant: send it → red)', async () => {
    const operator = await register(roleCodes('warehouse_operator'), { status: 'blocked' });
    expect(v.recorded[0]!.query).toBe('');
    expect(props(operator)).toMatchObject({ initialView: 'all', canSeePaymentBlock: false });
    v.recorded = [];
    const finance = await register(roleCodes('finance'), { status: 'blocked' });
    expect(v.recorded[0]!.query).toBe('credit_blocked_by_payment=true');
    expect(props(finance)).toMatchObject({ initialView: 'blocked', canSeePaymentBlock: true });
    v.recorded = [];
    expect(props(await register(roleCodes('warehouse_operator'), { status: 'decision' })).initialView).toBe('all');
    expect(v.recorded[0]!.query).toBe('');
    v.recorded = [];
    expect(props(await register(roleCodes('finance'), { status: 'decision' })).initialView).toBe('decision');
    expect(v.recorded[0]!.query).toBe('adjustment_decision_owed=true');
    v.recorded = [];
    expect(props(await register(roleCodes('warehouse_operator'), { status: 'matched' })).initialView).toBe('all');
    expect(v.recorded[0]!.query).toBe('');
    v.recorded = [];
    expect(props(await register(roleCodes('finance'), { status: 'matched' })).initialView).toBe('matched');
    expect(v.recorded[0]!.query).toBe('adjustment_decided=same');
  });

  it('12 / 14 links per seat: return number for RETURN_GATES, shipment for SHIPMENT_GATES (plain for finance), Go to shipments for ListFulfilments holders (plants: link always → red for finance)', async () => {
    expect(props(await register(roleCodes('finance')))).toMatchObject({ canOpenReturn: true, canOpenShipment: false, canListShipments: false });
    expect(props(await register(roleCodes('warehouse_operator')))).toMatchObject({ canOpenReturn: true, canOpenShipment: true, canListShipments: true });
    expect(props(await register(roleCodes('owner')))).toMatchObject({ canOpenReturn: true, canOpenShipment: true, canListShipments: true });
  });

  it('15 without ListSalesReturns → ST-4b naming View sales returns, nothing read; 401 → the session-ended notice with its view; 403 → ST-4b (plants: each branch swapped → red)', async () => {
    const denied = await register(['inventory_item.view']);
    expect(denied.type).toBe(ReturnsDenied);
    expect(ops()).toEqual([]);
    v.answer = () => ({ kind: 'session-ended' });
    const e = await caught(register(roleCodes('viewer'), { status: 'creditable' }));
    expect(e).toBeInstanceOf(Redirected);
    expect((e as Redirected).to).toContain(encodeURIComponent('/sales-returns?status=creditable'));
    v.answer = () => ({ kind: 'forbidden' });
    expect((await register(roleCodes('viewer'))).type).toBe(ReturnsDenied);
  });

  it('the props carry no role name and exactly the register’s booleans', async () => {
    const el = await register(roleCodes('owner'));
    expect(Object.keys(props(el)).sort()).toEqual(['canListShipments', 'canOpenCustomer', 'canOpenReturn', 'canOpenShipment', 'canSeePaymentBlock', 'initial', 'initialView']);
  });

  // BK-68. Plants (either page.tsx): pass true, or another operation → red.
  it('the customer is a link only for a customer.view holder, on the register and on the page', async () => {
    const without = roleCodes('viewer').filter((c) => c !== 'customer.view');
    expect(props(await register(without)).canOpenCustomer).toBe(false);
    expect(props(await register([...without, 'customer.view'])).canOpenCustomer).toBe(true);
    expect(props(await returnPage(without)).canOpenCustomer).toBe(false);
    expect(props(await returnPage([...without, 'customer.view'])).canOpenCustomer).toBe(true);
  });
});

describe('/sales-returns/[id] — the return page’s server half (tests 17–20)', () => {
  it('17 a missing GetSalesReturn → ST-4b naming it, before isRecordId and before any read (plant: read first → red)', async () => {
    const el = await returnPage(['inventory_item.view'], 'not-a-record-id');
    expect(el.type).toBe(ReturnsDenied);
    expect(props(el).operation).toBe('GetSalesReturn');
    expect(ops()).toEqual([]);
  });

  it('17 a non-record id → ST-5 without a read; a 404 → ST-5; a 401 → the session-ended notice returning to the page; a 403 → ST-4b; other failures throw', async () => {
    expect(await caught(returnPage(roleCodes('viewer'), 'nope'))).toBeInstanceOf(NotFoundThrown);
    expect(ops()).toEqual([]);
    v.answer = () => ({ kind: 'not-found' });
    expect(await caught(returnPage(roleCodes('viewer')))).toBeInstanceOf(NotFoundThrown);
    v.answer = () => ({ kind: 'session-ended' });
    const e = await caught(returnPage(roleCodes('viewer')));
    expect(e).toBeInstanceOf(Redirected);
    expect((e as Redirected).to).toContain(encodeURIComponent(`/sales-returns/${RETURN}`));
    v.answer = () => ({ kind: 'forbidden' });
    expect((await returnPage(roleCodes('viewer'))).type).toBe(ReturnsDenied);
    v.answer = () => ({ kind: 'server-error' });
    const err = await caught(returnPage(roleCodes('viewer')));
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(NotFoundThrown);
  });

  it('18 the stamp invoice is a link only for INVOICE_GATES holders: plain for the warehouse operator (plant: link for the operator → red)', async () => {
    expect(props(await returnPage(roleCodes('warehouse_operator')))).toMatchObject({ canOpenInvoice: false, canOpenShipment: true });
    expect(props(await returnPage(roleCodes('finance')))).toMatchObject({ canOpenInvoice: true, canOpenShipment: false });
  });

  // R27-1. Plant (page.tsx): read the item again, for a GetItem holder or for anyone → red.
  it('19 the return, then its credit notes, and no item: the unit is on the line; GetItem decides only the item link', async () => {
    const el = await returnPage(roleCodes('viewer'));
    expect(el.type).toBe(ReturnPage);
    expect(ops()).toEqual(['GetSalesReturn', 'ListCreditNotes']);
    expect(props(el).canOpenItem).toBe(true);
    v.recorded = [];
    const fin = await returnPage(roleCodes('finance'));
    expect(fin.type).toBe(ReturnPage);
    expect(ops()).toEqual(['GetSalesReturn', 'ListCreditNotes']);
    expect(props(fin).canOpenItem).toBe(false);
  });

  // The server cannot send such a line. Plant (lib/sales/returns.ts): let a line without its unit through → red.
  it('20 one line without its unit: the page throws to the error page, not a redirect and not "not found"', async () => {
    const bare: Record<string, unknown> = { ...line('a1b2c3d4-0000-4000-8000-000000000001', ITEM_A, 1) };
    delete bare.unit_of_measure_code;
    v.answer = (op, p) => (op === 'GetSalesReturn' ? { kind: 'ok', body: salesReturn({ lines: [bare, line('a1b2c3d4-0000-4000-8000-000000000003', ITEM_B, 3)] }) } : defaultAnswer(op, p));
    const err = await caught(returnPage(roleCodes('viewer')));
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(Redirected);
    expect(err).not.toBeInstanceOf(NotFoundThrown);
    expect((err as Error).message).toBe('The return could not be read.');
  });

  it('the title is the return number for a gate holder, the register heading otherwise', async () => {
    v.codes = roleCodes('viewer');
    expect(await generateMetadata({ params: Promise.resolve({ id: RETURN }) })).toEqual({ title: 'RET-000001' });
    v.codes = ['inventory_item.view'];
    expect(await generateMetadata({ params: Promise.resolve({ id: RETURN }) })).toEqual({ title: 'Returns' });
  });
});

/** What the page draws for its first line, read from the rendered cells under their headings, and whether any item is a link. */
function linesShown(page: ReactElement): { cameBack: string | null; credited: string | null; itemLink: boolean } {
  const { container, unmount } = renderWired(page);
  const table = container.querySelector('table')!;
  const under = (heading: string) => {
    const at = [...table.querySelectorAll('th')].findIndex((h) => h.textContent === heading);
    const cell = at < 0 ? undefined : table.querySelector('tbody tr')?.querySelectorAll('td')[at];
    return cell === undefined ? null : shownText(cell);
  };
  const shown = { cameBack: under('Came back'), credited: under('Credited'), itemLink: container.querySelector('a[href^="/items/"]') !== null };
  unmount();
  return shown;
}

describe('test 6 — the per-seat matrix (D-15, F-3a columns), from the roles fixture', () => {
  // Nav Returns and the return page for every default seat that holds sales_return.view. Every one of them sees both quantities
  // with their unit (R27-1); finance gets no shipment link and no item link; the warehouse operator gets no invoice link and no
  // payment view. (Plants: give finance a shipment link on the return page → red; show the Invoice paid first view to
  // warehouse_operator → red; show a quantity column only when canOpenItem → red; always draw the item link → red.)
  const SEATS = ['owner', 'admin', 'warehouse_operator', 'sales_rep', 'finance', 'viewer'] as const;
  it.each(SEATS)('%s', async (name) => {
    const codes = roleCodes(name);
    expect(codes).toContain('sales_return.view');
    const reg = props(await register(codes));
    expect(reg.canOpenReturn).toBe(true);
    expect(reg.canSeePaymentBlock).toBe(name !== 'warehouse_operator');
    const el = await returnPage(codes);
    const page = props(el);
    expect(page.canOpenShipment).toBe(name !== 'finance');
    expect(linesShown(el)).toEqual({ cameBack: '2 EA', credited: '0 EA', itemLink: name !== 'finance' });
    expect(page.canOpenInvoice).toBe(name !== 'warehouse_operator');
  });
});

// Credit family F-3d (FP-12, R-6): Issue credit note renders only for IssueCreditNote AND ListInvoices (the invoice.view proxy:
// the body needs the served `quantity_creditable`). Per default seat, written out, never derived. Plant: drop the IssueCreditNote
// half → red. Every default seat holding credit_note.issue also holds invoice.view, so the ListInvoices half has no default-seat
// witness; the composed-seat case below is its witness (FP-12's plant; build/f3d-role-confirm.md D-6).
describe('F-3d — canIssueCredit per default seat', () => {
  const WANT: Readonly<Record<string, boolean>> = { owner: true, admin: false, warehouse_operator: false, sales_rep: false, finance: true, viewer: false };
  it.each(Object.keys(WANT))('%s', async (name) => {
    expect(props(await returnPage(roleCodes(name))).canIssueCredit).toBe(WANT[name]);
    // The same seats record decisions; what only an owner can record is said in the dialogs.
    expect(props(await returnPage(roleCodes(name))).canDecide).toBe(WANT[name]);
  });

  // FP-12's ListInvoices half (D-6): no default seat witnesses it (every credit_note.issue seat holds invoice.view), so a composed
  // seat does. Plant: drop `&& viewerMay('ListInvoices', codes)` in sales-returns/[id]/page.tsx → red.
  it('a composed seat: credit_note.issue + sales_return.view without invoice.view → false; with invoice.view → true', async () => {
    expect(props(await returnPage(['sales_return.view', 'credit_note.issue'])).canIssueCredit).toBe(false);
    expect(props(await returnPage(['sales_return.view', 'credit_note.issue', 'invoice.view'])).canIssueCredit).toBe(true);
    expect(props(await returnPage(['sales_return.view', 'credit_note.issue'])).canDecide).toBe(false);
    expect(props(await returnPage(['sales_return.view', 'credit_note.issue', 'invoice.view'])).canDecide).toBe(true);
  });
});
