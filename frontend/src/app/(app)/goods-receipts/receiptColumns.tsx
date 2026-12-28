import Link from 'next/link';
import { DateTime } from '@/components/ui/DateTime';
import { GOODS_RECEIPTS_LIST } from '@/copy/purchasing';
import type { GoodsReceipt } from '@/lib/api/purchasing';
import type { Column } from '../ArchivableList';

/**
 * One receipt row's columns (UX B-9), shared by the register and the order page's Receipts section (the same `purchasing`
 * family, R10-2 as amended by A-3: the one part that crosses the two route folders): Receipt (its number, a link to `/goods-receipts/[id]` only for a GetGoodsReceipt holder) · Purchase order
 * (the register only: its number, a link only for a GetPurchaseOrder holder — viewer reads receipts without orders) ·
 * Received (date and time, the viewer's zone) · Received by (`received_by.display_name`, or *Not recorded*) · Lines (a
 * count of the served lines, never a quantity sum). No cost: a receipt serves none (UX D-6).
 */
export function receiptColumns({ timeZone, canOpenReceipt, canOpenOrder, withOrder }: { timeZone: string; canOpenReceipt: boolean; canOpenOrder: boolean; withOrder: boolean }): Column<GoodsReceipt>[] {
  const receipt: Column<GoodsReceipt> = { header: GOODS_RECEIPTS_LIST.receipt, cell: (r) => (canOpenReceipt ? <Link href={`/goods-receipts/${r.id}`}>{r.receipt_number}</Link> : r.receipt_number) };
  const order: Column<GoodsReceipt> = { header: GOODS_RECEIPTS_LIST.purchaseOrder, cell: (r) => (canOpenOrder ? <Link href={`/purchase-orders/${r.purchase_order.id}`}>{r.purchase_order.order_number}</Link> : r.purchase_order.order_number) };
  const received: Column<GoodsReceipt> = { header: GOODS_RECEIPTS_LIST.received, cell: (r) => <DateTime value={r.received_at} form="date-time" timeZone={timeZone} /> };
  const receivedBy: Column<GoodsReceipt> = { header: GOODS_RECEIPTS_LIST.receivedBy, cell: (r) => r.received_by?.display_name ?? GOODS_RECEIPTS_LIST.receivedByUnknown };
  const lines: Column<GoodsReceipt> = { header: GOODS_RECEIPTS_LIST.lines, number: true, cell: (r) => String(r.lines.length) };
  return withOrder ? [receipt, order, received, receivedBy, lines] : [receipt, received, receivedBy, lines];
}
