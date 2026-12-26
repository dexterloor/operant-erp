import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
const link = vi.hoisted(() => ({ prefetch: new Map<string, unknown>() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {} }), usePathname: () => '/overview' }));
vi.mock('next/link', async () => {
  const { forwardRef } = await import('react');
  return {
    default: forwardRef<HTMLAnchorElement, { href: string; prefetch?: unknown; children: React.ReactNode }>(function Link({ href, prefetch, ...rest }, ref) {
      link.prefetch.set(href, prefetch);
      return <a ref={ref} href={href} {...rest} />;
    }),
  };
});
import { OverviewView, type OverviewViewProps } from '@/app/(app)/overview/OverviewView';
import type { ReorderSuggestion } from '@/lib/api/overview';
import type { OverviewLoad } from '@/lib/overview/load';
import { suggestion, uuid } from '../overview/suggestions';
import { renderWired } from './harness';

// Overview's links to a new purchase order, one per supplier with something to order.

afterEach(() => link.prefetch.clear());

const LABEL = 'Start a purchase order with the suggested quantities:';
const RIGHTS = { wantsList: true, canOpenItem: false, canOpenSupplier: false, canOpenItems: false, canEditItem: false, canOrder: true, proposalsWaiting: false };
const show = (rows: readonly ReorderSuggestion[], over: Partial<OverviewViewProps> = {}) => renderWired(<OverviewView initial={{ kind: 'list', rows, tenantHasRows: true }} {...RIGHTS} {...over} />);
const from = (n: number, supplier: number, name: string, over: Partial<ReorderSuggestion> = {}) => suggestion(n, { preferred_supplier: { id: uuid(2, supplier), name }, ...over });
/** One item from each of `n` suppliers, and a second one from the last. */
const suppliers = (n: number) => [...Array.from({ length: n }, (_, i) => from(i + 1, i + 1, `Supplier ${String.fromCharCode(65 + i)}`)), from(100, n, `Supplier ${String.fromCharCode(64 + n)}`)];
const links = () => within(screen.getByRole('list', { name: LABEL })).getAllByRole('link');
const showAll = () => screen.queryByRole('button', { name: 'Show all suppliers' });

describe('/overview — start a purchase order from the list', () => {
  it('one link per supplier with its number of items, to the new-order page with that supplier’s id; never read in advance; above the hints', async () => {
    show([from(1, 1, 'Acme Ltd'), from(2, 2, 'Bolt'), from(3, 1, 'Acme Ltd'), from(4, 1, 'Acme Ltd', { suggested_quantity: '0.000000' })]);
    expect(links().map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['Order from Acme Ltd (2 items)', `/purchase-orders/new?reorder_from=${uuid(2, 1)}`],
      ['Order from Bolt (1 item)', `/purchase-orders/new?reorder_from=${uuid(2, 2)}`],
    ]);
    for (const a of links()) expect(link.prefetch.get(a.getAttribute('href')!)).toBe(false);
    const hint = screen.getByText(/^Suggested quantity is enough/);
    expect(links()[0]!.compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect((await axe.run(document.body, { rules: { region: { enabled: false }, 'color-contrast': { enabled: false } } })).violations).toEqual([]);
  });

  it('none for a viewer who may not order, for a list nothing can be ordered from, or beside the number alone', () => {
    const { unmount } = show([from(1, 1, 'Acme Ltd')], { canOrder: false });
    expect(screen.queryByRole('list', { name: LABEL })).toBeNull();
    unmount();
    const second = show([from(1, 1, 'Acme Ltd', { suggested_quantity: '0.000000' })]);
    expect(screen.queryByText(LABEL)).toBeNull();
    second.unmount();
    const count: OverviewLoad = { kind: 'count', count: 3, list: 'none' };
    renderWired(<OverviewView initial={count} {...RIGHTS} />);
    expect(screen.queryByText(LABEL)).toBeNull();
  });

  it('five suppliers: all shown and no button', () => {
    show(suppliers(5));
    expect(links()).toHaveLength(5);
    expect(showAll()).toBeNull();
  });

  it('more than five: the first five, most items first; Show all suppliers keeps the order, goes, and leaves focus on the first link it revealed', async () => {
    show(suppliers(7));
    const first = ['Order from Supplier G (2 items)', ...['A', 'B', 'C', 'D'].map((c) => `Order from Supplier ${c} (1 item)`)];
    expect(links().map((a) => a.textContent)).toEqual(first);
    await userEvent.setup().click(showAll()!);
    expect(links().map((a) => a.textContent)).toEqual([...first, 'Order from Supplier E (1 item)', 'Order from Supplier F (1 item)']);
    expect(links()[5]).toHaveFocus();
    expect(showAll()).toBeNull();
  });
});
