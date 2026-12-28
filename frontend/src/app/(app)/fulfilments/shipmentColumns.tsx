import Link from 'next/link';
import { DateTime } from '@/components/ui/DateTime';
import { salesCustomerRef, SHIPMENTS_LIST } from '@/copy/sales';
import type { ShipmentRow } from '@/lib/sales/shipments';
import type { Column } from '../ArchivableList';

/**
 * One shipment row's columns (UX key 68): Shipment (its number, a link to `/fulfilments/[id]` only for a viewer passing
 * SHIPMENT_GATES, so no link leads to ST-4b) · Customer (`{code} — {name}`, so namesakes differ; a link only with
 * GetCustomer) · Sales order (its number, a link to the order only for one passing ORDER_GATES) · Warehouse (its name, a
 * link only with GetWarehouse) · Shipped (date and time, the viewer's zone) · Shipped by (never null on a shipment) · Lines (the row's
 * count, never a quantity or a sum). No money: a shipment serves none. Shared with the order page's Shipments section
 * (Shipments F-1b, R15-1 (b); `receiptColumns`' twin), which passes `withOrder: false`: the Sales order, Customer and
 * Warehouse columns would repeat the page (UX key 71). A customer or warehouse an older API didn't serve is an empty cell.
 */
export function shipmentColumns({ timeZone, canOpenShipment, canOpenOrder, canOpenCustomer = false, canOpenWarehouse = false, withOrder }: { timeZone: string; canOpenShipment: boolean; canOpenOrder: boolean; canOpenCustomer?: boolean; canOpenWarehouse?: boolean; withOrder: boolean }): Column<ShipmentRow>[] {
  const shipment: Column<ShipmentRow> = { header: SHIPMENTS_LIST.shipment, cell: (r) => (canOpenShipment ? <Link href={`/fulfilments/${r.id}`}>{r.fulfilment_number}</Link> : r.fulfilment_number) };
  const customer: Column<ShipmentRow> = {
    header: SHIPMENTS_LIST.customer,
    cell: (r) => {
      if (r.customer === null) return null;
      const text = salesCustomerRef(r.customer.code, r.customer.name);
      return canOpenCustomer ? <Link href={`/customers/${r.customer.id}`}>{text}</Link> : text;
    },
  };
  const warehouse: Column<ShipmentRow> = {
    header: SHIPMENTS_LIST.warehouse,
    cell: (r) => (r.warehouse !== null && canOpenWarehouse ? <Link href={`/warehouses/${r.warehouse.id}`}>{r.warehouse.name}</Link> : (r.warehouse?.name ?? null)),
  };
  const order: Column<ShipmentRow> = { header: SHIPMENTS_LIST.salesOrder, cell: (r) => (canOpenOrder ? <Link href={`/sales-orders/${r.sales_order.id}`}>{r.sales_order.order_number}</Link> : r.sales_order.order_number) };
  const shipped: Column<ShipmentRow> = { header: SHIPMENTS_LIST.shipped, cell: (r) => <DateTime value={r.shipped_at} form="date-time" timeZone={timeZone} /> };
  const shippedBy: Column<ShipmentRow> = { header: SHIPMENTS_LIST.shippedBy, cell: (r) => r.shipped_by.display_name };
  const lines: Column<ShipmentRow> = { header: SHIPMENTS_LIST.lines, number: true, cell: (r) => String(r.line_count) };
  return withOrder ? [shipment, customer, order, warehouse, shipped, shippedBy, lines] : [shipment, shipped, shippedBy, lines];
}
