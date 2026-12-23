import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isValidElement, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Read, ReadAnswer } from '@/lib/bff/reads';
import { listBody, suggestion, suggestions } from '../overview/suggestions';
import { renderWired } from './harness';

// Overview O-1 test 5 (overview-design.md Revision 1 §3.2, §5; overview-o1-final-red.md L-5) and Overview O-2 tests 1 to 3
// (overview-o2-build-brief.md §6, §10): the server page, with the viewer's codes, the API's answers and the time the list takes
// as the only inputs. The REAL loader runs over a recording read, so the list of operations
// below is what the page really asked for.

const v = vi.hoisted(() => ({
  codes: [] as string[],
  operations: [] as string[],
  answer: { kind: 'ok', body: { items_below_reorder_point: 12 } } as unknown,
  /** The list's own answer, and how long it takes on the page's clock. */
  list: { kind: 'server-error' } as unknown,
  listMs: 0,
  clock: 0,
}));
vi.mock('@/app/(app)/currentViewer', async (actual) => ({
  ...(await actual<typeof import('@/app/(app)/currentViewer')>()),
  currentViewer: async () => ({ session: { sid: 's' }, viewer: { id: 'viewer-id-from-the-server', permissionCodes: v.codes } }),
}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
  useRouter: () => ({ refresh: () => {} }),
  usePathname: () => '/overview',
}));
vi.mock('@/lib/bff/server/reads', () => ({
  serverRead: (): Read => async (operation) => {
    v.operations.push(operation);
    if (operation !== 'ListReorderSuggestions') return v.answer as ReadAnswer;
    v.clock += v.listMs;
    return v.list as ReadAnswer;
  },
}));

const { default: Page, metadata } = await import('@/app/(app)/overview/page');
const { OverviewDenied } = await import('@/app/(app)/overview/OverviewStates');
const { OverviewView } = await import('@/app/(app)/overview/OverviewView');
const { sessionEndedPath } = await import('@/app/(app)/currentViewer');

beforeEach(() => {
  v.codes = ['forecast.view'];
  v.operations = [];
  v.answer = { kind: 'ok', body: { items_below_reorder_point: 12 } };
  v.list = { kind: 'ok', body: listBody(suggestions(3)) };
  v.listMs = 0;
  v.clock = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => v.clock);
});
afterEach(() => {
  vi.restoreAllMocks();
});

/** What the view gets for a viewer who may only see the number. */
const NUMBER_ONLY = { wantsList: false, canOpenItem: false, canOpenSupplier: false, canOpenItems: false, canEditItem: false };
const SUMMARY = 'GetReorderSummary';
const LIST = 'ListReorderSuggestions';

const open = async () => {
  const el = await Page();
  expect(isValidElement(el)).toBe(true);
  return el as ReactElement<Record<string, unknown>>;
};

describe('/overview — the page gate and the number’s read (test 5)', () => {
  it('its title is Overview', () => {
    expect(metadata.title).toBe('Overview');
  });

  it.each([[[]], [['inventory_item.view', 'purchase_order.view', 'stock_level.view']]])('without forecast.view (%j) the page is denied and nothing is read', async (codes) => {
    v.codes = codes;
    expect((await open()).type).toBe(OverviewDenied);
    expect(v.operations).toEqual([]);
  });

  it('with forecast.view the view gets the number read', async () => {
    const el = await open();
    expect(el.type).toBe(OverviewView);
    expect(el.props).toEqual({ initial: { kind: 'count', count: 12, list: 'none' }, ...NUMBER_ONLY });
    expect(v.operations).toEqual([SUMMARY]);
  });

  it('a 401 goes to the session-ended notice, which returns to /overview', async () => {
    v.answer = { kind: 'session-ended' };
    const to = sessionEndedPath('/overview');
    expect(decodeURIComponent(to)).toContain('/overview');
    await expect(Page()).rejects.toThrow(`redirect ${to}`);
  });

  it('a 403 is denied', async () => {
    v.answer = { kind: 'forbidden' };
    expect((await open()).type).toBe(OverviewDenied);
  });

  it('a server error keeps the page, which then shows its region error', async () => {
    v.answer = { kind: 'server-error' };
    const el = await open();
    expect(el.type).toBe(OverviewView);
    expect(el.props).toEqual({ initial: { kind: 'server-error' }, ...NUMBER_ONLY });
  });
});

// Overview O-2 test 1. It replaces O-1's test 6, "the number only, for everyone", as that test's own comment said.
const LIST_CODES = ['forecast.view', 'inventory_item.view', 'purchase_order.view', 'stock_level.view', 'supplier.view', 'supplier_product.view'];

describe('/overview — who gets the list (O-2 test 1)', () => {
  it('a holder of all six codes: one read, the list, and the number is its rows', async () => {
    v.codes = LIST_CODES;
    const el = await open();
    expect(el.type).toBe(OverviewView);
    expect(el.props).toEqual({ initial: { kind: 'list', rows: suggestions(3), tenantHasRows: true }, wantsList: true, canOpenItem: true, canOpenSupplier: true, canOpenItems: true, canEditItem: false });
    expect(v.operations).toEqual([LIST]);
  });

  it.each(LIST_CODES.slice(1))('without %s: one read, the summary', async (missing) => {
    v.codes = LIST_CODES.filter((c) => c !== missing);
    const el = await open();
    expect(el.props).toMatchObject({ initial: { kind: 'count', count: 12, list: 'none' }, wantsList: false });
    expect(v.operations).toEqual([SUMMARY]);
  });

  it('without forecast.view: denied, and no read', async () => {
    v.codes = LIST_CODES.slice(1);
    expect((await open()).type).toBe(OverviewDenied);
    expect(v.operations).toEqual([]);
  });

  it('an item editor is told so', async () => {
    v.codes = [...LIST_CODES, 'inventory_item.edit'];
    expect((await open()).props).toMatchObject({ canEditItem: true });
  });

  it('both reads are wired for the browser code', () => {
    const operations = JSON.parse(readFileSync(join(__dirname, '../../scripts/api-surface.client-ops.json'), 'utf8')) as string[];
    expect(operations).toEqual(expect.arrayContaining([SUMMARY, LIST]));
  });
});

// O-2 test 2. The four default roles without every list code, written out (backend `DefaultRoles`). The list's answer holds a
// supplier and a cost, so a page that asked for it would show them.
const NUMBER_ROLES: Record<string, string[]> = {
  finance: ['invoice.view', 'invoice.pay', 'credit_note.issue', 'sales_return.view', 'forecast.view', 'ai_assistant.use', 'audit_log.view_record'],
  viewer: [
    ...['app_user.view', 'customer.view', 'forecast.view', 'fulfilment.view', 'goods_receipt.view', 'inventory_item.view', 'invoice.view', 'role.view', 'sales_order.view', 'sales_return.view'],
    ...['stock_level.view', 'stock_movement.view', 'storage_location.view', 'supplier.view', 'tenant_settings.view', 'warehouse.view', 'audit_log.view_record', 'ai_assistant.use'],
  ],
  warehouse_operator: [
    ...['purchase_order.view', 'goods_receipt.view', 'goods_receipt.create', 'fulfilment.view', 'fulfilment.create', 'stock_movement.view', 'stock_movement.adjust', 'stock_level.view', 'inventory_item.view'],
    ...['warehouse.view', 'warehouse.edit', 'storage_location.view', 'storage_location.edit', 'sales_return.view', 'sales_return.create', 'forecast.view', 'ai_assistant.use', 'audit_log.view_record'],
  ],
  sales_rep: [
    ...['sales_order.view', 'sales_order.create', 'sales_order.edit', 'sales_order.delete', 'sales_order.confirm', 'sales_order.cancel', 'fulfilment.view', 'invoice.view', 'invoice.issue', 'sales_return.view'],
    ...['customer.view', 'customer.create', 'customer.edit', 'customer.delete', 'inventory_item.view', 'stock_level.view', 'warehouse.view', 'forecast.view', 'ai_assistant.use', 'audit_log.view_record'],
  ],
};

describe('/overview — the roles that see the number only (O-2 test 2)', () => {
  it.each(Object.keys(NUMBER_ROLES))('%s: the number, no row in the props, and not a word about the list', async (role) => {
    v.codes = NUMBER_ROLES[role]!;
    const el = await open();
    expect(el.props.initial).toEqual({ kind: 'count', count: 12, list: 'none' });
    expect(el.props.wantsList).toBe(false);
    expect(v.operations).toEqual([SUMMARY]);
    const { container } = renderWired(el);
    expect(container.textContent).toContain('12 items need reordering');
    expect(container.textContent).not.toMatch(/suggest|supplier|cost|lead time/i);
  });
});

// O-2 test 3, the page's half. The clock is `performance.now`, which only the list moves.
describe('/overview — the first load when the list fails (O-2 test 3)', () => {
  const PARTIAL = { kind: 'ok', body: listBody([suggestion()], { next_cursor: 'abc' }) };
  beforeEach(() => {
    v.codes = LIST_CODES;
  });

  it.each<[string, number, unknown]>([
    ['quickly', 0, { kind: 'server-error' }],
    ['in 4,999 ms', 4_999, { kind: 'server-error' }],
    ['quickly, with part of a list', 0, PARTIAL],
  ])('%s: a second read, the number, and the list error under it', async (_, ms, answer) => {
    v.listMs = ms;
    v.list = answer;
    expect((await open()).props).toMatchObject({ initial: { kind: 'count', count: 12, list: 'failed' }, wantsList: true });
    expect(v.operations).toEqual([LIST, SUMMARY]);
  });

  it.each<[string, unknown]>([
    ['a server error', { kind: 'server-error' }],
    ['part of a list', PARTIAL],
  ])('%s after 5,000 ms: one read, and the page’s own error', async (_, answer) => {
    v.listMs = 5_000;
    v.list = answer;
    expect((await open()).props).toMatchObject({ initial: { kind: 'server-error' }, wantsList: true });
    expect(v.operations).toEqual([LIST]);
  });

  it('a refused list gives the number and no list error, even when the refusal was slow', async () => {
    v.listMs = 9_000;
    v.list = { kind: 'forbidden' };
    expect((await open()).props).toMatchObject({ initial: { kind: 'count', count: 12, list: 'none' } });
    expect(v.operations).toEqual([LIST, SUMMARY]);
  });

  it('a 401 on the list goes to the session-ended notice', async () => {
    v.list = { kind: 'session-ended' };
    await expect(Page()).rejects.toThrow(`redirect ${sessionEndedPath('/overview')}`);
    expect(v.operations).toEqual([LIST]);
  });

  it('the list fails, then the number is refused: denied', async () => {
    v.list = { kind: 'server-error' };
    v.answer = { kind: 'forbidden' };
    expect((await open()).type).toBe(OverviewDenied);
  });
});
