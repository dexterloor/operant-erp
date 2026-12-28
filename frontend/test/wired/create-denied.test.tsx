import { screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }), usePathname: () => '/x' }));
import { NewPurchaseOrderDenied, ReceiveDenied } from '@/app/(app)/purchase-orders/PurchaseOrderStates';
import { NewSalesOrderDenied } from '@/app/(app)/sales-orders/SalesOrderStates';
import { renderWired } from './harness';

// A person refused one of these pages may well see the records it makes: the heading names what they can't do.
it.each([
  ['a new purchase order', <NewPurchaseOrderDenied key="p" operation="CreatePurchaseOrder" />, 'creating purchase orders'],
  ['a new sales order', <NewSalesOrderDenied key="s" operation="CreateSalesOrder" />, 'creating sales orders'],
  ['receiving, without recording', <ReceiveDenied key="r" operation="CreateGoodsReceipt" />, 'receiving deliveries'],
  ['receiving, without the locations', <ReceiveDenied key="l" operation="ListStorageLocations" />, 'receiving deliveries'],
])('%s: the heading names the action', (_name, el, action) => {
  renderWired(el);
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(`You don't have access to ${action}.`);
});
