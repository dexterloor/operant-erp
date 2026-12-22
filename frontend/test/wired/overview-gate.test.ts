import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isValidElement, type ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Read, ReadAnswer } from '@/lib/bff/reads';

// Overview O-1 tests 5 and 6 (overview-design.md Revision 1 §3.2, §5; overview-o1-final-red.md L-5): the server page, with the
// viewer's codes and the API's answer as the only inputs. The REAL loader runs over a recording read, so the list of operations
// below is what the page really asked for.

const v = vi.hoisted(() => ({
  codes: [] as string[],
  operations: [] as string[],
  answer: { kind: 'ok', body: { items_below_reorder_point: 12 } } as unknown,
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
}));
vi.mock('@/lib/bff/server/reads', () => ({
  serverRead: (): Read => async (operation) => {
    v.operations.push(operation);
    return v.answer as ReadAnswer;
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
});

const open = async () => {
  const el = await Page();
  expect(isValidElement(el)).toBe(true);
  return el as ReactElement<Record<string, unknown>>;
};

describe('/overview — the page gate and its one read (test 5)', () => {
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
    expect(el.props).toEqual({ initial: { kind: 'ok', count: 12 } });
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
    expect(el.props).toEqual({ initial: { kind: 'server-error' } });
  });
});

// Test 6. The list of items behind the number is not part of this page yet. The slice that builds it (O-2) moves this test on
// purpose: a holder of every code the list needs still gets the number only.
describe('/overview — the number only, for everyone (test 6; O-2 moves it on purpose)', () => {
  const LIST_CODES = ['forecast.view', 'inventory_item.view', 'purchase_order.view', 'stock_level.view', 'supplier.view', 'supplier_product.view'];

  it('a holder of all six list codes gets exactly one read, GetReorderSummary', async () => {
    v.codes = LIST_CODES;
    const el = await open();
    expect(el.props).toEqual({ initial: { kind: 'ok', count: 12 } });
    expect(v.operations).toEqual(['GetReorderSummary']);
  });

  it('the summary is wired for the browser code, and the list is not', () => {
    const operations = JSON.parse(readFileSync(join(__dirname, '../../scripts/api-surface.client-ops.json'), 'utf8')) as string[];
    expect(operations).toContain('GetReorderSummary');
    expect(operations).not.toContain('ListReorderSuggestions');
  });
});
