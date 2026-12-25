import { fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }), usePathname: () => '/fulfilments/x' }));
import { peekArrivalTarget, takeArrivalTarget } from '@/app/(app)/arrivalTarget';
import { ShipmentPage } from '@/app/(app)/fulfilments/[id]/ShipmentPage';
import type { Fulfilment } from '@/lib/api/sales';
import { formatDateTime } from '@/lib/format/dates';
import { expectNoFileControl, renderWired, shownText, TZ } from './harness';

// Shipments F-1a, the shipment page's client half (f1-fe-lead-design.md D-4, D-5′; R-7 tests 32, 33, 34c; UX key 70). h1
// = the number; Sales order (a link only with canOpenOrder) · Shipped (date and time) · Shipped by; the Pick list link only
// with showPickListLink, leaving `{kind: 'shipment', id}` on a plain primary click; the read-only note; the lines in served
// order with each quantity's unit spoken (R15-4); no button, no money, no "available".

const ORDER = { id: 'd1b2c3d4-0000-4000-8000-000000000001', order_number: 'SO-000001' };
const ITEM_A = 'c1b2c3d4-0000-4000-8000-000000000001';
const ITEM_B = 'c1b2c3d4-0000-4000-8000-000000000002';
const F: Fulfilment = {
  id: 'e1b2c3d4-0000-4000-8000-000000000003',
  fulfilment_number: 'FUL-000003',
  shipped_at: '2026-03-04T11:00:00Z',
  sales_order: ORDER,
  shipped_by: { id: 'f1b2c3d4-0000-4000-8000-000000000001', display_name: 'Wanda Warehouse' },
  // Served out of line order on purpose (test 33: shown in served order, never sorted).
  lines: [
    { id: 'a1b2c3d4-0000-4000-8000-000000000002', sales_order_line: { id: 'b1b2c3d4-0000-4000-8000-000000000003', line_number: 3 }, inventory_item: { id: ITEM_B, sku: 'SKU-2', name: 'Gadget' }, quantity: '10.000000', storage_location: { id: 'c9b2c3d4-0000-4000-8000-000000000002', code: 'B-07' }, unit_of_measure_code: 'KG' },
    { id: 'a1b2c3d4-0000-4000-8000-000000000001', sales_order_line: { id: 'b1b2c3d4-0000-4000-8000-000000000001', line_number: 1 }, inventory_item: { id: ITEM_A, sku: 'SKU-1', name: 'Widget' }, quantity: '1234567890123.123456', storage_location: { id: 'c9b2c3d4-0000-4000-8000-000000000001', code: 'A-01' }, unit_of_measure_code: 'EA' },
  ],
};
const CUSTOMER = { id: 'c5b2c3d4-0000-4000-8000-000000000001', code: 'NW-01', name: 'Northwind' };
const WAREHOUSE = { id: 'c6b2c3d4-0000-4000-8000-000000000001', name: 'Main warehouse' };
const PICK = `/sales-orders/${ORDER.id}/fulfil`;
// Invoices F-2b: the three new props default to a viewer without ListInvoices or IssueInvoice (no section, no button), so
// these F-1a cases keep their meaning; the F-2b cases are in test/wired/shipment-invoices.test.tsx.
const show = (over: { canOpenOrder?: boolean; showPickListLink?: boolean } = {}) => renderWired(<ShipmentPage fulfilment={F} canOpenOrder={over.canOpenOrder ?? false} showPickListLink={over.showPickListLink ?? false} invoices={null} canIssue={false} canOpenInvoice={false} />);
const fact = (label: string) => {
  const dt = [...document.querySelectorAll('dt')].find((d) => d.textContent === label);
  return dt ? (dt.nextElementSibling as HTMLElement).textContent : null;
};
const rows = () => [...document.querySelectorAll('tbody tr')] as HTMLElement[];

afterEach(() => {
  takeArrivalTarget(PICK);
});

describe('/fulfilments/[id] — the shipment page (UX key 70)', () => {
  it('S-2 (csv-export-sec.md): no control exports, downloads or prints', () => {
    show({ canOpenOrder: true, showPickListLink: true });
    expectNoFileControl();
  });

  it('32 h1 is the shipment number; Sales order · Shipped (date and time) · Shipped by; the read-only note; no button, no input', () => {
    show();
    expect(screen.getByRole('heading', { level: 1, name: 'FUL-000003' })).toBeInTheDocument();
    expect(fact('Sales order')).toBe('SO-000001');
    expect(fact('Shipped')).toBe(formatDateTime('2026-03-04T11:00:00Z', TZ));
    expect(fact('Shipped by')).toBe('Wanda Warehouse');
    expect(screen.getByText("A shipment can't be changed or deleted.")).toBeInTheDocument();
    expect(screen.queryAllByRole('button')).toEqual([]);
    expect(document.querySelector('input, select, textarea, form')).toBeNull();
  });

  // Plants (ShipmentPage.tsx): show the customer's name alone → red; always link either → red; draw the fact when it isn't served → red.
  it('the customer by code and name, first, and the warehouse after the order; each a link only for a viewer who may open it; left out when an older API served neither', () => {
    const at = (over: { canOpenCustomer?: boolean; canOpenWarehouse?: boolean }) =>
      renderWired(<ShipmentPage fulfilment={{ ...F, customer: CUSTOMER, warehouse: WAREHOUSE }} canOpenOrder={false} {...over} showPickListLink={false} invoices={null} canIssue={false} canOpenInvoice={false} />);
    const facts = () => [...document.querySelectorAll('dt')].map((d) => d.textContent);
    const plain = at({});
    expect(facts()).toEqual(['Customer', 'Sales order', 'Warehouse', 'Shipped', 'Shipped by']);
    expect(fact('Customer')).toBe('NW-01 — Northwind');
    expect(fact('Warehouse')).toBe('Main warehouse');
    expect(document.querySelectorAll('dl a')).toHaveLength(0);
    plain.unmount();
    const customer = at({ canOpenCustomer: true });
    expect(screen.getByRole('link', { name: 'NW-01 — Northwind' })).toHaveAttribute('href', `/customers/${CUSTOMER.id}`);
    expect(screen.queryByRole('link', { name: 'Main warehouse' })).toBeNull();
    customer.unmount();
    const warehouse = at({ canOpenWarehouse: true });
    expect(screen.getByRole('link', { name: 'Main warehouse' })).toHaveAttribute('href', `/warehouses/${WAREHOUSE.id}`);
    expect(screen.queryByRole('link', { name: 'NW-01 — Northwind' })).toBeNull();
    warehouse.unmount();
    show();
    expect(facts()).toEqual(['Sales order', 'Shipped', 'Shipped by']);
  });

  it('32 the order number is a link to the order page only with canOpenOrder', () => {
    const { unmount } = show();
    expect(screen.queryByRole('link', { name: 'SO-000001' })).toBeNull();
    unmount();
    show({ canOpenOrder: true });
    expect(screen.getByRole('link', { name: 'SO-000001' })).toHaveAttribute('href', `/sales-orders/${ORDER.id}`);
  });

  // The server cannot send this. It exists only to tell "read from the line" from "looked up by item". Plant: look the
  // unit up by item id → red.
  it('two lines naming the same item with different codes: each quantity shows and speaks its own line’s unit', () => {
    const [a, b] = F.lines;
    renderWired(<ShipmentPage fulfilment={{ ...F, lines: [a!, { ...b!, inventory_item: a!.inventory_item }] }} canOpenOrder={false} showPickListLink={false} invoices={null} canIssue={false} canOpenInvoice={false} />);
    const units = rows().map((r) => r.querySelectorAll('td')[2]!);
    expect(units.map((c) => c.querySelector('[aria-hidden="true"]')!.textContent)).toEqual(['KG', 'EA']);
    expect(units.map((c) => c.querySelector('.visually-hidden')!.textContent)).toEqual(['kilograms', 'each']);
  });

  it('33 lines in served order: Order line · Item (sku — name, a link) · Quantity with its unit spoken · Picked from (no link)', () => {
    show();
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Order line', 'Item', 'Quantity', 'Picked from']);
    expect(screen.getByRole('heading', { level: 2, name: 'Lines' })).toBeInTheDocument();
    const [first, second] = rows();
    expect([...first!.querySelectorAll('td')].map((c) => shownText(c))).toEqual(['3', 'SKU-2 — Gadget', '10 KG', 'B-07']);
    expect([...second!.querySelectorAll('td')].map((c) => shownText(c))).toEqual(['1', 'SKU-1 — Widget', '1234567890123.123456 EA', 'A-01']);
    const qty = second!.querySelectorAll('td')[2]!;
    expect(qty.querySelector('[aria-hidden="true"]')!.textContent).toBe('EA');
    expect(qty.querySelector('.visually-hidden')!.textContent).toBe('each');
    expect(within(first!).getByRole('link', { name: 'SKU-2 — Gadget' })).toHaveAttribute('href', `/items/${ITEM_B}`);
    expect(within(first!).queryByRole('link', { name: 'B-07' })).toBeNull();
  });

  it('no money and no "available" or "in stock" anywhere on the page (R15-3)', () => {
    show({ canOpenOrder: true });
    expect(document.body.textContent ?? '').not.toMatch(/\bavailable\b|in stock/i);
    expect(document.body.textContent ?? '').not.toMatch(/GBP|EUR|USD|JPY|price|cost/i);
  });
});

describe('/fulfilments/[id] — the Pick list link (D-5′, R15-5; test 34c)', () => {
  it('34c shown only with showPickListLink: "Pick list for SO-000001" → the fulfil page, under the facts, before the read-only note', () => {
    const { unmount } = show();
    expect(screen.queryByRole('link', { name: /Pick list/ })).toBeNull();
    unmount();
    show({ showPickListLink: true });
    const link = screen.getByRole('link', { name: 'Pick list for SO-000001' });
    expect(link).toHaveAttribute('href', PICK);
    const note = screen.getByText("A shipment can't be changed or deleted.");
    expect(document.querySelector('dl')!.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(link.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('34c a plain primary click leaves {kind: "shipment", id} keyed by the fulfil href', () => {
    show({ showPickListLink: true });
    fireEvent.click(screen.getByRole('link', { name: 'Pick list for SO-000001' }), { button: 0 });
    expect(peekArrivalTarget(PICK)).toEqual({ kind: 'shipment', id: F.id });
  });

  it('34c a ctrl-click and a middle click leave nothing', () => {
    show({ showPickListLink: true });
    const link = screen.getByRole('link', { name: 'Pick list for SO-000001' });
    fireEvent.click(link, { button: 0, ctrlKey: true });
    expect(peekArrivalTarget(PICK)).toBeNull();
    fireEvent.click(link, { button: 1 });
    expect(peekArrivalTarget(PICK)).toBeNull();
  });
});
