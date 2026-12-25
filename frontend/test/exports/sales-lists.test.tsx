import { afterEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => nav, usePathname: () => '/x' }));
import { CreditNotesList } from '@/app/(app)/credit-notes/CreditNotesList';
import { ShipmentsList } from '@/app/(app)/fulfilments/ShipmentsList';
import { InvoicesList } from '@/app/(app)/invoices/InvoicesList';
import { SalesOrdersList } from '@/app/(app)/sales-orders/SalesOrdersList';
import { SalesReturnsList } from '@/app/(app)/sales-returns/SalesReturnsList';
import { SALES_ORDER_SEGMENTS, type CreditNote, type Fulfilment, type Invoice, type SalesOrder, type SalesReturn } from '@/lib/api/sales';
import type { PageRequest } from '@/lib/bff/reads';
import { loadCreditNotes } from '@/lib/sales/creditNotes';
import { INVOICE_SEGMENTS, loadInvoices } from '@/lib/sales/invoices';
import { customerFilter, loadSalesOrders } from '@/lib/sales/orders';
import { loadReturns } from '@/lib/sales/returns';
import { loadShipments, toShipmentRow } from '@/lib/sales/shipments';
import { walkPaged, type PagedCase } from './parity';

// Export CSV on the five sales registers (csv-export-red.md H-1; csv-export-sec.md S-2, S-3): one control each, named Export
// CSV, asking for the rows on screen. A register sends its search trimmed and in capitals, so that is what a file asks for.

afterEach(() => {
  vi.unstubAllGlobals();
  nav.replace.mockReset();
});

const FIRST: PageRequest = { q: '', cursor: null };
const paged = <T,>(row: T) => ({ kind: 'ok' as const, items: [row], nextCursor: 'n1', previousCursor: null, tenantHasRows: true });
const CUSTOMER = { id: 'c5b2c3d4-0000-4000-8000-000000000001', code: 'NW-01', name: 'Northwind' };
const PARTY = { id: CUSTOMER.id, customer: null };
const PERSON = { id: 'f1b2c3d4-0000-4000-8000-000000000001', display_name: 'Wanda Warehouse' };
const ITEM = { id: 'c1b2c3d4-0000-4000-8000-000000000001', sku: 'SKU-1', name: 'Bolt' };
const BIN = { id: 'c9b2c3d4-0000-4000-8000-000000000001', code: 'A-01' };
const SHIPMENT_REF = { id: 'e1b2c3d4-0000-4000-8000-000000000003', fulfilment_number: 'FUL-000003' };

const ORDER: SalesOrder = {
  id: 'd1b2c3d4-0000-4000-8000-000000000001',
  order_number: 'SO-000001',
  status: 'confirmed',
  customer: CUSTOMER,
  warehouse: { id: 'c6b2c3d4-0000-4000-8000-000000000001', name: 'Main warehouse' },
  currency_code: 'GBP',
  total_amount: '1234.5000',
  ordered_at: '2026-03-04T11:00:00Z',
  created_by: PERSON,
  ship_to_line: '1 High Street',
  ship_to_city: 'Leeds',
  ship_to_postal_code: 'LS1 1AA',
  ship_to_country_code: 'GB',
  archived_at: null,
  version: 1,
};
const SHIPMENT: Fulfilment = {
  ...SHIPMENT_REF,
  shipped_at: '2026-03-04T11:00:00Z',
  sales_order: { id: ORDER.id, order_number: 'SO-000001' },
  shipped_by: PERSON,
  lines: [{ id: 'a1b2c3d4-0000-4000-8000-000000000001', sales_order_line: { id: 'b1b2c3d4-0000-4000-8000-000000000001', line_number: 1 }, inventory_item: ITEM, quantity: '10.500000', storage_location: BIN, unit_of_measure_code: 'EA' }],
  customer: CUSTOMER,
  warehouse: ORDER.warehouse,
};
const RETURN: SalesReturn = {
  id: 'b7b2c3d4-0000-4000-8000-000000000001',
  sales_return_number: 'RET-000001',
  reason: 'damaged_in_transit',
  returned_at: '2026-03-05T11:00:00Z',
  fulfilment: SHIPMENT_REF,
  invoice: null,
  credit_target: null,
  deducts: false,
  recorded_by: PERSON,
  created_at: '2026-03-05T11:00:00Z',
  customer: CUSTOMER,
  lines: [
    {
      id: 'l1',
      fulfilment_line: { id: 'fl1', sales_order_line: { id: 'sol1', line_number: 4 }, inventory_item: ITEM, storage_location: BIN },
      inventory_item: ITEM,
      quantity: '2.500000',
      storage_location: BIN,
      quantity_credited: '0.000000',
      unit_of_measure_code: 'EA',
      quantity_covered_by_adjustment: '0.000000',
      adjustment_decisions: [],
    },
  ],
};
const INVOICE: Invoice = {
  id: 'a7b2c3d4-0000-4000-8000-000000000001',
  invoice_number: 'INV-000001',
  status: 'issued',
  total_amount: '1234.5000',
  currency_code: 'GBP',
  issued_at: '2026-03-04T11:00:00Z',
  due_at: '2026-04-03T11:00:00Z',
  paid_at: null,
  paid_by: null,
  fulfilment: SHIPMENT_REF,
  customer: CUSTOMER,
  amount_credited: '0.0000',
  amount_due: '1234.5000',
  credited_in_full: false,
};
const CREDIT: CreditNote = {
  id: 'c9b2c3d4-0000-4000-8000-000000000001',
  credit_note_number: 'CN-000001',
  reason: 'goods_returned',
  invoice: { id: INVOICE.id, invoice_number: 'INV-000001' },
  sales_return: { id: RETURN.id, sales_return_number: 'RET-000001' },
  currency_code: 'GBP',
  total_amount: '25.4300',
  issued_at: '2026-03-06T09:00:00Z',
  issued_by: PERSON,
  customer: CUSTOMER,
  lines: [
    {
      id: 'l1',
      fulfilment_line: { id: 'fl1', sales_order_line: { id: 'sol1', line_number: 4 }, inventory_item: ITEM, quantity: '9.000000' },
      inventory_item: ITEM,
      quantity: '2.500000',
      amount: '25.4300',
      unit_of_measure_code: 'EA',
      return_decisions: [],
    },
  ],
};

const FOR_CUSTOMER = { customer_id: CUSTOMER.id };
const invoices = (party?: typeof PARTY) => <InvoicesList initial={paged(INVOICE)} canOpenInvoice canOpenCustomer canListShipments party={party} />;
const creditNotes = (party?: typeof PARTY) => <CreditNotesList initial={paged(CREDIT)} canOpenCreditNote canOpenCustomer canOpenInvoice canOpenReturn canListReturns party={party} />;

/** Each case with the served filter that tells its segments apart, and every value of it. */
const CASES: (PagedCase & { segmentFilters?: Record<string, string>[] })[] = [
  {
    name: 'Sales orders',
    list: 'ListSalesOrders',
    ui: <SalesOrdersList initial={paged(ORDER)} rowLinks />,
    first: (read) => loadSalesOrders(read, false, FIRST, undefined, SALES_ORDER_SEGMENTS[0]),
    row: ORDER,
    search: { typed: ' so-0', sent: 'SO-0' },
    segments: 'Status',
    archived: true,
    segmentFilters: SALES_ORDER_SEGMENTS.map((status) => ({ status })),
  },
  {
    name: "One customer's sales orders",
    list: 'ListSalesOrders',
    ui: <SalesOrdersList initial={paged(ORDER)} rowLinks party={PARTY} />,
    first: (read) => loadSalesOrders(read, false, FIRST, undefined, SALES_ORDER_SEGMENTS[0], customerFilter(CUSTOMER.id)),
    row: ORDER,
    search: { typed: 'so-0', sent: 'SO-0' },
    segments: 'Status',
    archived: false,
    fixed: FOR_CUSTOMER,
    segmentFilters: SALES_ORDER_SEGMENTS.map((status) => ({ status })),
  },
  {
    name: 'Shipments',
    list: 'ListFulfilments',
    ui: <ShipmentsList initial={paged(toShipmentRow(SHIPMENT))} canOpenShipment canOpenOrder canOpenCustomer canOpenWarehouse canPickQueue={false} canListOrders={false} />,
    first: (read) => loadShipments(read, FIRST),
    row: SHIPMENT,
    search: { typed: 'ful-0', sent: 'FUL-0' },
    segments: null,
    archived: false,
  },
  {
    name: 'Returns, with the view only an invoice viewer has',
    list: 'ListSalesReturns',
    ui: <SalesReturnsList initial={paged(RETURN)} canSeePaymentBlock canOpenReturn canOpenCustomer canOpenShipment canListShipments />,
    first: (read) => loadReturns(read, FIRST, undefined, 'all'),
    row: RETURN,
    search: { typed: 'ret-0', sent: 'RET-0' },
    segments: 'Show',
    archived: false,
    segmentFilters: [{}, { creditable: 'true' }, { deducts: 'true' }, { credit_blocked_by_payment: 'true' }, { adjustment_decision_owed: 'true' }, { adjustment_decided: 'same' }],
  },
  {
    name: 'Invoices',
    list: 'ListInvoices',
    ui: invoices(),
    first: (read) => loadInvoices(read, FIRST, undefined, INVOICE_SEGMENTS[0]),
    row: INVOICE,
    search: { typed: 'inv-0', sent: 'INV-0' },
    segments: 'Status',
    archived: false,
    segmentFilters: INVOICE_SEGMENTS.map((status) => ({ status })),
  },
  {
    name: "One customer's invoices",
    list: 'ListInvoices',
    ui: invoices(PARTY),
    first: (read) => loadInvoices(read, FIRST, undefined, INVOICE_SEGMENTS[0], customerFilter(CUSTOMER.id)),
    row: INVOICE,
    search: { typed: 'inv-0', sent: 'INV-0' },
    segments: 'Status',
    archived: false,
    fixed: FOR_CUSTOMER,
    segmentFilters: INVOICE_SEGMENTS.map((status) => ({ status })),
  },
  { name: 'Credit notes', list: 'ListCreditNotes', ui: creditNotes(), first: (read) => loadCreditNotes(read, FIRST, undefined), row: CREDIT, search: { typed: 'cn-0', sent: 'CN-0' }, segments: null, archived: false },
  {
    name: "One customer's credit notes",
    list: 'ListCreditNotes',
    ui: creditNotes(PARTY),
    first: (read) => loadCreditNotes(read, FIRST, undefined, customerFilter(CUSTOMER.id)),
    row: CREDIT,
    search: { typed: 'cn-0', sent: 'CN-0' },
    segments: null,
    archived: false,
    fixed: FOR_CUSTOMER,
  },
];

describe('H-1, S-2: a sales register has one Export CSV, and it asks for the rows its last read asked for', () => {
  it.each(CASES)(
    '$name',
    async (c) => {
      const asked = await walkPaged(c);
      for (const filter of c.segmentFilters ?? []) {
        // Every segment was exported under its own filter, beside the search and the customer's.
        expect(asked.map((a) => a.filters)).toContainEqual({ ...c.fixed, ...filter, q: c.search!.sent });
      }
    },
    20_000,
  );
});
