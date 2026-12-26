import type { ReactElement } from 'react';
import { screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Read, ReadAnswer } from '@/lib/bff/reads';
import { listBody, suggestion, uuid } from '../overview/suggestions';
import { renderWired } from './harness';

// `/purchase-orders/new?reorder_from=`: the server page. The viewer's operations and the API's answers are the only inputs; the real
// loaders run over a recording read, so the operations listed are what the page asked for. And Overview's page, which offers the
// links to it: the same gates, one by one.

const v = vi.hoisted(() => ({
  /** By operation when set; else the real gates over `codes`. */
  may: null as ((operation: string) => boolean) | null,
  codes: [] as string[],
  asked: [] as string[],
  answers: {} as Record<string, unknown>,
  /** The address the viewer read was given for an ended session. */
  ended: '',
}));
vi.mock('@/app/(app)/currentViewer', async (actual) => ({
  ...(await actual<typeof import('@/app/(app)/currentViewer')>()),
  currentViewer: async (ended: string) => {
    v.ended = ended;
    return { session: { sid: 's' }, viewer: { id: 'viewer', permissionCodes: v.codes } };
  },
}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
  usePathname: () => '/purchase-orders/new',
}));
vi.mock('@/lib/bff/surface', async (actual) => {
  const real = await actual<typeof import('@/lib/bff/surface')>();
  return { ...real, viewerMay: (operation: string, codes: readonly string[]) => (v.may !== null ? v.may(operation) : real.viewerMay(operation, codes)) };
});
vi.mock('@/lib/bff/server/reads', () => ({
  serverRead: (): Read => async (operation) => {
    v.asked.push(operation);
    return (v.answers[operation] ?? { kind: 'server-error' }) as ReadAnswer;
  },
}));

const { default: NewPage } = await import('@/app/(app)/purchase-orders/new/page');
const { NewPurchaseOrderPage } = await import('@/app/(app)/purchase-orders/new/NewPurchaseOrderPage');
const { ReorderOrderDenied, ReorderOrderPage } = await import('@/app/(app)/purchase-orders/new/ReorderOrderPage');
const { NewPurchaseOrderDenied, NewPurchaseOrderUnknownSupplier, PurchaseOrdersDenied } = await import('@/app/(app)/purchase-orders/PurchaseOrderStates');
const { FilteredView } = await import('@/app/(app)/FilteredView');
const { sessionEndedPath } = await import('@/app/(app)/currentViewer');
const { default: OverviewPage } = await import('@/app/(app)/overview/page');

const ACME = uuid(2, 1);
const SUPPLIER = { id: ACME, code: 'ACME', name: 'Acme Ltd', country_code: 'GB', currency_code: 'EUR', payment_terms_days: 30, archived_at: null };
const SHOWN = { id: ACME, code: 'ACME', name: 'Acme Ltd', currency_code: 'EUR', archived_at: null };
const MAIN = { id: uuid(3, 1), code: 'MAIN', name: 'Main warehouse' };
const mine = suggestion(1);
const other = suggestion(2);
const ok = (body: unknown) => ({ kind: 'ok', body });

const NEEDED = ['GetPurchaseOrder', 'CreatePurchaseOrder', 'ListSuppliers', 'ListWarehouses', 'ListReorderSuggestions', 'GetSupplier'];
const READS = ['ListWarehouses', 'GetSupplier', 'ListReorderSuggestions'];
type Query = Record<string, string | string[] | undefined>;
const open = async (query: Query = { reorder_from: ACME }) => {
  const view = (await NewPage({ searchParams: Promise.resolve(query) })) as ReactElement<{ filterKey: string; children: ReactElement<Record<string, unknown>> }>;
  expect(view.type).toBe(FilteredView);
  return { key: view.props.filterKey, el: view.props.children };
};

beforeEach(() => {
  v.may = (operation) => NEEDED.includes(operation);
  v.codes = [];
  v.asked = [];
  v.answers = { ListWarehouses: ok({ items: [MAIN] }), GetSupplier: ok(SUPPLIER), ListReorderSuggestions: ok(listBody([mine, other])) };
});

describe('/purchase-orders/new?reorder_from= — what it reads and hands over', () => {
  it('reads the warehouses, the supplier and the suggestions, and hands over this supplier’s rows only', async () => {
    const { key, el } = await open();
    expect(el.type).toBe(ReorderOrderPage);
    expect(el.props).toEqual({ start: { kind: 'ok', supplier: SHOWN, rows: [mine] }, warehouses: { kind: 'ok', warehouses: [MAIN] }, canOpenItem: false, canEditLines: false });
    expect(v.asked).toEqual(READS);
    expect(key).toBe(`party:${ACME}`);
  });

  it('says whether the viewer may open an item and change a draft’s lines', async () => {
    v.may = (operation) => [...NEEDED, 'GetItem'].includes(operation);
    expect((await open()).el.props).toMatchObject({ canOpenItem: true, canEditLines: false });
    v.may = (operation) => [...NEEDED, 'UpdatePurchaseOrderLine'].includes(operation);
    expect((await open()).el.props).toMatchObject({ canOpenItem: false, canEditLines: true });
  });

  it.each<[string, Query]>([
    ['empty', { reorder_from: '' }],
    ['not an id', { reorder_from: 'acme' }],
    ['given twice', { reorder_from: [ACME, ACME] }],
  ])('%s: the unknown-supplier page, and nothing is read; its key differs from the empty page’s, so focus moves between them', async (_name, query) => {
    const { key, el } = await open(query);
    expect(el.type).toBe(NewPurchaseOrderUnknownSupplier);
    expect(v.asked).toEqual([]);
    expect(key).toBe('invalid');
    expect((await open({})).key).toBe('none');
    renderWired(el);
    expect(screen.getByText("This link asks for a supplier we don't recognise.")).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Start an empty order instead' })).toHaveAttribute('href', '/purchase-orders/new');
  });

  it('without the parameter: the ordinary page, one read, and neither extra gate is asked for', async () => {
    v.may = (operation) => NEEDED.slice(0, 4).includes(operation);
    const { el } = await open({});
    expect(el.type).toBe(NewPurchaseOrderPage);
    expect(el.props).toEqual({ warehouses: { kind: 'ok', warehouses: [MAIN] } });
    expect(v.asked).toEqual(['ListWarehouses']);
  });
});

describe('/purchase-orders/new?reorder_from= — the gates', () => {
  it.each(NEEDED)('without %s: denied, and nothing is read', async (missing) => {
    v.may = (operation) => operation !== missing && NEEDED.includes(operation);
    const { el } = await open();
    const at = NEEDED.indexOf(missing);
    expect(el.type).toBe(at === 0 ? PurchaseOrdersDenied : at < 4 ? NewPurchaseOrderDenied : ReorderOrderDenied);
    if (at > 0) expect(el.props.operation).toBe(missing);
    expect(v.asked).toEqual([]);
  });

  it('names the first permission the suggestions need that the viewer lacks, and offers the empty order', async () => {
    v.may = null;
    v.codes = ['purchase_order.view', 'purchase_order.create', 'supplier.view', 'warehouse.view', 'forecast.view', 'inventory_item.view', 'stock_level.view'];
    const { el } = await open();
    expect(el.type).toBe(ReorderOrderDenied);
    expect(el.props).toEqual({ operation: 'ListReorderSuggestions', code: 'supplier_product.view' });
    renderWired(el);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent("You don't have access to reorder suggestions.");
    expect(screen.getByRole('link', { name: 'Start an empty order instead' })).toHaveAttribute('href', '/purchase-orders/new');
    expect(screen.getByRole('link', { name: 'Go to your start page' })).toHaveAttribute('href', '/');
    expect(document.querySelector('em')!.textContent).not.toBe('');
  });
});

describe('/purchase-orders/new?reorder_from= — what the reads answer', () => {
  it.each(READS)('a 401 on %s goes to the session-ended notice, which returns to this supplier', async (operation) => {
    v.answers[operation] = { kind: 'session-ended' };
    const to = sessionEndedPath('/purchase-orders/new', { reorder_from: ACME });
    expect(decodeURIComponent(to)).toContain(`/purchase-orders/new?reorder_from=${ACME}`);
    await expect(open()).rejects.toThrow(`redirect ${to}`);
  });

  it('a session that ended before the page returns to this supplier too', async () => {
    await open();
    expect(v.ended).toBe(sessionEndedPath('/purchase-orders/new', { reorder_from: ACME }));
  });

  it('warehouses refused: ST-4b for ListWarehouses, as on the ordinary page; warehouses failed: the form’s own Retry', async () => {
    v.answers.ListWarehouses = { kind: 'forbidden' };
    const { el } = await open();
    expect(el.type).toBe(NewPurchaseOrderDenied);
    expect(el.props).toEqual({ operation: 'ListWarehouses' });
    v.answers.ListWarehouses = { kind: 'server-error' };
    expect((await open()).el.props).toMatchObject({ start: { kind: 'ok' }, warehouses: { kind: 'server-error' } });
  });

  const failed = (unreachable: boolean) => ({ kind: 'failed', unreachable });
  it.each<[string, Record<string, unknown>, unknown]>([
    ['the supplier isn’t found', { GetSupplier: { kind: 'not-found' } }, { kind: 'not-found' }],
    ['the supplier is archived', { GetSupplier: ok({ ...SUPPLIER, archived_at: '2026-01-01T00:00:00Z' }) }, { kind: 'archived', name: 'Acme Ltd' }],
    ['the supplier is archived and the suggestions failed', { GetSupplier: ok({ ...SUPPLIER, archived_at: '2026-01-01T00:00:00Z' }), ListReorderSuggestions: { kind: 'server-error' } }, { kind: 'archived', name: 'Acme Ltd' }],
    ['the supplier’s read failed', { GetSupplier: { kind: 'server-error' } }, failed(false)],
    ['the supplier’s read was lost', { GetSupplier: { kind: 'unreachable' } }, failed(true)],
    ['the supplier’s read was refused', { GetSupplier: { kind: 'forbidden' } }, failed(false)],
    ['another supplier came back', { GetSupplier: ok({ ...SUPPLIER, id: uuid(2, 9) }) }, failed(false)],
    ['the supplier has no currency', { GetSupplier: ok({ ...SUPPLIER, currency_code: null }) }, failed(false)],
    ['the suggestions failed', { ListReorderSuggestions: { kind: 'server-error' } }, failed(false)],
    ['the suggestions were lost', { ListReorderSuggestions: { kind: 'unreachable' } }, failed(true)],
    ['the suggestions were refused', { ListReorderSuggestions: { kind: 'forbidden' } }, failed(false)],
    ['part of the suggestions came', { ListReorderSuggestions: ok(listBody([mine], { next_cursor: 'x' })) }, failed(false)],
  ])('%s', async (_name, answers, start) => {
    Object.assign(v.answers, answers);
    const { el } = await open();
    expect(el.type).toBe(ReorderOrderPage);
    expect(el.props.start).toEqual(start);
  });
});

describe('/overview — the links are offered to the page’s own viewers (a link never leads to ST-4b)', () => {
  const canOrder = async (may: (operation: string) => boolean) => {
    v.may = (operation) => operation === 'GetReorderSummary' || may(operation);
    return ((await OverviewPage()) as ReactElement<{ canOrder: boolean }>).props.canOrder;
  };

  it('with every operation: yes', async () => {
    expect(await canOrder((operation) => NEEDED.includes(operation))).toBe(true);
  });

  it.each(NEEDED)('without %s: no', async (missing) => {
    v.answers.GetReorderSummary = ok({ items_below_reorder_point: 1 });
    expect(await canOrder((operation) => operation !== missing && NEEDED.includes(operation))).toBe(false);
  });
});
