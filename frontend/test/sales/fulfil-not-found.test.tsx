import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Sales S-1a, the fulfil page's ST-5 link rule (UX `s1a-ux-copy.md` Revision 1 FINAL R1-1 "ST-5", RED M-2; commit RED
// `sales-s1a-commit-red.md` M-1), in D-5's list order from S-2 (s2-ux-copy.md Revision 1 — FINAL F-4 B-1): **Back to the
// list** → `/sales-orders` for a viewer who may use ListSalesOrders (the page is built), else → `/pick-queue` for a viewer
// who may use ListPickQueueEntries; everyone else gets **Go to your start page** → `/`. Both the states component and
// `not-found.tsx` (the viewer read mocked) are rendered.

const v = vi.hoisted(() => ({ codes: [] as string[] }));
vi.mock('@/app/(app)/currentViewer', async (actual) => ({
  ...(await actual<typeof import('@/app/(app)/currentViewer')>()),
  currentViewer: async () => ({ session: { sid: 's' }, viewer: { id: 'viewer', displayName: '', email: '', permissionCodes: v.codes } }),
}));

const { FulfilNotFound } = await import('@/app/(app)/sales-orders/[id]/fulfil/FulfilStates');
const { default: FulfilNotFoundPage } = await import('@/app/(app)/sales-orders/[id]/fulfil/not-found');

const onlyLink = () => {
  const links = screen.getAllByRole('link');
  expect(links).toHaveLength(1);
  return links[0]!;
};

afterEach(() => {
  v.codes = [];
});

describe('M-1 — the fulfil page’s ST-5 link follows the viewer’s queue gate', () => {
  it('M-1 FulfilNotFound with canQueue: one link, "Back to the list" → /pick-queue', () => {
    render(<FulfilNotFound canSalesOrders={false} canQueue />);
    const link = onlyLink();
    expect(link).toHaveAccessibleName('Back to the list');
    expect(link.getAttribute('href')).toBe('/pick-queue');
  });

  it('M-1 FulfilNotFound without canQueue: one link, "Go to your start page" → /', () => {
    render(<FulfilNotFound canSalesOrders={false} canQueue={false} />);
    const link = onlyLink();
    expect(link).toHaveAccessibleName('Go to your start page');
    expect(link.getAttribute('href')).toBe('/');
  });

  it('M-1 not-found.tsx for a queue holder (fulfilment.create) links to the queue', async () => {
    v.codes = ['fulfilment.create'];
    render(await FulfilNotFoundPage());
    expect(onlyLink().getAttribute('href')).toBe('/pick-queue');
    expect(onlyLink()).toHaveAccessibleName('Back to the list');
  });

  it('M-1 not-found.tsx for a viewer who may read pick lists but not the queue links to the start page', async () => {
    v.codes = ['fulfilment.view', 'inventory_item.view'];
    render(await FulfilNotFoundPage());
    expect(onlyLink().getAttribute('href')).toBe('/');
    expect(onlyLink()).toHaveAccessibleName('Go to your start page');
  });

  it('B-1 FulfilNotFound with canSalesOrders: one link, "Back to the list" → /sales-orders, ahead of the queue', () => {
    render(<FulfilNotFound canSalesOrders canQueue />);
    const link = onlyLink();
    expect(link).toHaveAccessibleName('Back to the list');
    expect(link.getAttribute('href')).toBe('/sales-orders');
  });

  it('B-1 not-found.tsx for a sales_rep (sales_order.view) links to the sales orders list', async () => {
    v.codes = ['sales_order.view'];
    render(await FulfilNotFoundPage());
    expect(onlyLink().getAttribute('href')).toBe('/sales-orders');
    expect(onlyLink()).toHaveAccessibleName('Back to the list');
  });

  it('B-1 not-found.tsx for an owner (sales_order.view and fulfilment.create) links to the sales orders list, not the queue', async () => {
    v.codes = ['sales_order.view', 'fulfilment.create'];
    render(await FulfilNotFoundPage());
    expect(onlyLink().getAttribute('href')).toBe('/sales-orders');
    expect(onlyLink()).toHaveAccessibleName('Back to the list');
  });
});
