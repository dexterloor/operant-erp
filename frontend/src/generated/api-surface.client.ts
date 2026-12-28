// GENERATED from ../contracts/ by scripts/build-api-surface.mjs. Do not edit by hand: run `npm run surface`. `npm run surface:check` (part of `npm run check`) fails on any difference.
// Client projection: read by src/lib/bff/surface.ts and nothing else (G-2). Imports nothing. Holds only the operations
// listed in scripts/api-surface.client-ops.json; no sign-in or reset (auth) template reaches the browser.

export type SurfacePermission = { readonly kind: 'all_of'; readonly codes: readonly string[] } | { readonly kind: 'none' } | { readonly kind: 'derived' };

export interface SurfaceOperation {
  readonly method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  readonly template: string;
  /** Path variable names in template order; each is a record id (contracts pathParameters.format). */
  readonly pathParams: readonly string[];
  readonly idempotencyKeyRequired: boolean;
  readonly permission: SurfacePermission;
  /** The media type of the file it answers with; absent when it answers JSON or nothing. */
  readonly produces?: string;
}

export interface BulkResource {
  readonly list: string;
  readonly delete: string;
  readonly restore: string;
  /** The one code the bulk gate checks for this resource. */
  readonly permission: string;
}

/** The wired operations only. */
export const CLIENT_OPERATIONS: Readonly<Record<string, SurfaceOperation>> = {
  ApprovePurchaseOrder: {
    method: 'POST',
    template: '/api/v1/purchase-orders/{id}/approval',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['purchase_order.approve'],
    },
  },
  AskAssistant: {
    method: 'POST',
    template: '/api/v1/ai/ask',
    pathParams: [],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['ai_assistant.use'],
    },
  },
  AssignRole: {
    method: 'POST',
    template: '/api/v1/users/{id}/roles',
    pathParams: ['id'],
    idempotencyKeyRequired: true,
    permission: {
      kind: 'all_of',
      codes: ['role.assign'],
    },
  },
  CancelPurchaseOrder: {
    method: 'POST',
    template: '/api/v1/purchase-orders/{id}/cancellation',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['purchase_order.cancel'],
    },
  },
  CancelRoleGrantProposal: {
    method: 'POST',
    template: '/api/v1/role-grant-proposals/{id}/cancellation',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['role.assign'],
    },
  },
  CancelSalesOrder: {
    method: 'POST',
    template: '/api/v1/sales-orders/{id}/cancellation',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['sales_order.cancel'],
    },
  },
  ChangePurchaseOrderExpectedDate: {
    method: 'POST',
    template: '/api/v1/purchase-orders/{id}/expected-date-change',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['purchase_order.edit'],
    },
  },
  ConfirmRoleGrantProposal: {
    method: 'POST',
    template: '/api/v1/role-grant-proposals/{id}/confirmation',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['role.assign'],
    },
  },
  ConfirmSalesOrder: {
    method: 'POST',
    template: '/api/v1/sales-orders/{id}/confirmation',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['sales_order.confirm'],
    },
  },
  CreateAdjustmentDecision: {
    method: 'POST',
    template: '/api/v1/sales-returns/{id}/adjustment-decisions',
    pathParams: ['id'],
    idempotencyKeyRequired: true,
    permission: {
      kind: 'all_of',
      codes: ['credit_note.issue'],
    },
  },
  CreateBulkArchival: {
    method: 'POST',
    template: '/api/v1/bulk/archivals',
    pathParams: [],
    idempotencyKeyRequired: true,
    permission: {
      kind: 'derived',
    },
  },
  CreateBulkRestoration: {
    method: 'POST',
    template: '/api/v1/bulk/restorations',
    pathParams: [],
    idempotencyKeyRequired: true,
    permission: {
      kind: 'derived',
    },
  },
  CreateBulkRoleAssignment: {
    method: 'POST',
    template: '/api/v1/bulk/role-assignments',
    pathParams: [],
    idempotencyKeyRequired: true,
    permission: {
      kind: 'all_of',
      codes: ['role.assign'],
    },
  },
  CreateCustomer: {
    method: 'POST',
    template: '/api/v1/customers',
    pathParams: [],
    idempotencyKeyRequired: true,
    permission: {
      kind: 'all_of',
      codes: ['customer.create'],
    },
  },
  CreateCustomerAddress: {
    method: 'POST',
    template: '/api/v1/customers/{id}/addresses',
    pathParams: ['id'],
    idempotencyKeyRequired: true,
    permission: {
      kind: 'all_of',
      codes: ['customer.edit'],
    },
  },
  CreateCustomerContact: {
    method: 'POST',
    template: '/api/v1/customers/{id}/contacts',
    pathParams: ['id'],
    idempotencyKeyRequired: true,
    permission: {
      kind: 'all_of',
      codes: ['customer.edit'],
    },
  },
  CreateExport: {
    method: 'POST',
    template: '/api/v1/exports',
    pathParams: [],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'derived',
    },
    produces: 'text/csv',
  },
  CreateFulfilment: {
    method: 'POST',
    template: '/api/v1/sales-orders/{id}/fulfilments',
    pathParams: ['id'],
    idempotencyKeyRequired: true,
    permission: {
      kind: 'all_of',
      codes: ['fulfilment.create'],
    },
  },
  CreateGoodsReceipt: {
    method: 'POST',
    template: '/api/v1/purchase-orders/{id}/goods-receipts',
    pathParams: ['id'],
    idempotencyKeyRequired: true,
    permission: {
      kind: 'all_of',
      codes: ['goods_receipt.create'],
    },
  },
  CreateItem: {
    method: 'POST',
    template: '/api/v1/items',
    pathParams: [],
    idempotencyKeyRequired: true,
    permission: {
      kind: 'all_of',
      codes: ['inventory_item.create'],
    },
  },
  CreatePurchaseOrder: {
    method: 'POST',
    template: '/api/v1/purchase-orders',
    pathParams: [],
    idempotencyKeyRequired: true,
    permission: {
      kind: 'all_of',
      codes: ['purchase_order.create'],
    },
  },
  CreatePurchaseOrderLine: {
    method: 'POST',
    template: '/api/v1/purchase-orders/{id}/lines',
    pathParams: ['id'],
    idempotencyKeyRequired: true,
    permission: {
      kind: 'all_of',
      codes: ['purchase_order.edit'],
    },
  },
  CreateRole: {
    method: 'POST',
    template: '/api/v1/roles',
    pathParams: [],
    idempotencyKeyRequired: true,
    permission: {
      kind: 'all_of',
      codes: ['role.create'],
    },
  },
  CreateRoleGrantProposal: {
    method: 'POST',
    template: '/api/v1/users/{id}/role-grant-proposals',
    pathParams: ['id'],
    idempotencyKeyRequired: true,
    permission: {
      kind: 'all_of',
      codes: ['role.assign'],
    },
  },
  CreateSalesOrder: {
    method: 'POST',
    template: '/api/v1/sales-orders',
    pathParams: [],
    idempotencyKeyRequired: true,
    permission: {
      kind: 'all_of',
      codes: ['sales_order.create'],
    },
  },
  CreateSalesOrderLine: {
    method: 'POST',
    template: '/api/v1/sales-orders/{id}/lines',
    pathParams: ['id'],
    idempotencyKeyRequired: true,
    permission: {
      kind: 'all_of',
      codes: ['sales_order.edit'],
    },
  },
  CreateSalesReturn: {
    method: 'POST',
    template: '/api/v1/fulfilments/{id}/sales-returns',
    pathParams: ['id'],
    idempotencyKeyRequired: true,
    permission: {
      kind: 'all_of',
      codes: ['sales_return.create'],
    },
  },
  CreateStockAdjustment: {
    method: 'POST',
    template: '/api/v1/stock-movements/adjustments',
    pathParams: [],
    idempotencyKeyRequired: true,
    permission: {
      kind: 'all_of',
      codes: ['stock_movement.adjust'],
    },
  },
  CreateStockTransfer: {
    method: 'POST',
    template: '/api/v1/stock-movements/transfers',
    pathParams: [],
    idempotencyKeyRequired: true,
    permission: {
      kind: 'all_of',
      codes: ['stock_movement.adjust'],
    },
  },
  CreateStorageLocation: {
    method: 'POST',
    template: '/api/v1/warehouses/{id}/locations',
    pathParams: ['id'],
    idempotencyKeyRequired: true,
    permission: {
      kind: 'all_of',
      codes: ['storage_location.create'],
    },
  },
  CreateSupplier: {
    method: 'POST',
    template: '/api/v1/suppliers',
    pathParams: [],
    idempotencyKeyRequired: true,
    permission: {
      kind: 'all_of',
      codes: ['supplier.create'],
    },
  },
  CreateSupplierProduct: {
    method: 'POST',
    template: '/api/v1/suppliers/{id}/products',
    pathParams: ['id'],
    idempotencyKeyRequired: true,
    permission: {
      kind: 'all_of',
      codes: ['supplier_product.edit'],
    },
  },
  CreateUser: {
    method: 'POST',
    template: '/api/v1/users',
    pathParams: [],
    idempotencyKeyRequired: true,
    permission: {
      kind: 'all_of',
      codes: ['app_user.create'],
    },
  },
  CreateWarehouse: {
    method: 'POST',
    template: '/api/v1/warehouses',
    pathParams: [],
    idempotencyKeyRequired: true,
    permission: {
      kind: 'all_of',
      codes: ['warehouse.create'],
    },
  },
  DeleteCustomer: {
    method: 'DELETE',
    template: '/api/v1/customers/{id}',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['customer.delete'],
    },
  },
  DeleteCustomerAddress: {
    method: 'DELETE',
    template: '/api/v1/customers/{id}/addresses/{addressId}',
    pathParams: ['id', 'addressId'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['customer.edit'],
    },
  },
  DeleteCustomerContact: {
    method: 'DELETE',
    template: '/api/v1/customers/{id}/contacts/{contactId}',
    pathParams: ['id', 'contactId'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['customer.edit'],
    },
  },
  DeleteItem: {
    method: 'DELETE',
    template: '/api/v1/items/{id}',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['inventory_item.delete'],
    },
  },
  DeletePurchaseOrder: {
    method: 'DELETE',
    template: '/api/v1/purchase-orders/{id}',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['purchase_order.delete'],
    },
  },
  DeletePurchaseOrderLine: {
    method: 'DELETE',
    template: '/api/v1/purchase-orders/{id}/lines/{lineId}',
    pathParams: ['id', 'lineId'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['purchase_order.edit'],
    },
  },
  DeleteRole: {
    method: 'DELETE',
    template: '/api/v1/roles/{id}',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['role.delete'],
    },
  },
  DeleteSalesOrder: {
    method: 'DELETE',
    template: '/api/v1/sales-orders/{id}',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['sales_order.delete'],
    },
  },
  DeleteSalesOrderLine: {
    method: 'DELETE',
    template: '/api/v1/sales-orders/{id}/lines/{lineId}',
    pathParams: ['id', 'lineId'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['sales_order.edit'],
    },
  },
  DeleteStorageLocation: {
    method: 'DELETE',
    template: '/api/v1/warehouses/{id}/locations/{locationId}',
    pathParams: ['id', 'locationId'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['storage_location.delete'],
    },
  },
  DeleteSupplier: {
    method: 'DELETE',
    template: '/api/v1/suppliers/{id}',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['supplier.delete'],
    },
  },
  DeleteSupplierProduct: {
    method: 'DELETE',
    template: '/api/v1/suppliers/{id}/products/{productId}',
    pathParams: ['id', 'productId'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['supplier_product.edit'],
    },
  },
  DeleteUser: {
    method: 'DELETE',
    template: '/api/v1/users/{id}',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['app_user.delete'],
    },
  },
  DeleteWarehouse: {
    method: 'DELETE',
    template: '/api/v1/warehouses/{id}',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['warehouse.delete'],
    },
  },
  GetAssistantTopics: {
    method: 'GET',
    template: '/api/v1/ai/topics',
    pathParams: [],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['ai_assistant.use'],
    },
  },
  GetCreditNote: {
    method: 'GET',
    template: '/api/v1/credit-notes/{id}',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['invoice.view'],
    },
  },
  GetCustomer: {
    method: 'GET',
    template: '/api/v1/customers/{id}',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['customer.view'],
    },
  },
  GetFulfilment: {
    method: 'GET',
    template: '/api/v1/fulfilments/{id}',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['fulfilment.view'],
    },
  },
  GetGoodsReceipt: {
    method: 'GET',
    template: '/api/v1/goods-receipts/{id}',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['goods_receipt.view'],
    },
  },
  GetInvoice: {
    method: 'GET',
    template: '/api/v1/invoices/{id}',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['invoice.view'],
    },
  },
  GetItem: {
    method: 'GET',
    template: '/api/v1/items/{id}',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['inventory_item.view'],
    },
  },
  GetPickList: {
    method: 'GET',
    template: '/api/v1/sales-orders/{id}/pick-list',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['fulfilment.view'],
    },
  },
  GetPurchaseOrder: {
    method: 'GET',
    template: '/api/v1/purchase-orders/{id}',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['purchase_order.view'],
    },
  },
  GetReorderSummary: {
    method: 'GET',
    template: '/api/v1/forecast/reorder/summary',
    pathParams: [],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['forecast.view'],
    },
  },
  GetRole: {
    method: 'GET',
    template: '/api/v1/roles/{id}',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['role.view'],
    },
  },
  GetSalesOrder: {
    method: 'GET',
    template: '/api/v1/sales-orders/{id}',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['sales_order.view'],
    },
  },
  GetSalesReturn: {
    method: 'GET',
    template: '/api/v1/sales-returns/{id}',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['sales_return.view'],
    },
  },
  GetSettings: {
    method: 'GET',
    template: '/api/v1/settings',
    pathParams: [],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['tenant_settings.view'],
    },
  },
  GetStockMovement: {
    method: 'GET',
    template: '/api/v1/stock-movements/{id}',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['stock_movement.view'],
    },
  },
  GetSupplier: {
    method: 'GET',
    template: '/api/v1/suppliers/{id}',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['supplier.view'],
    },
  },
  GetUser: {
    method: 'GET',
    template: '/api/v1/users/{id}',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['app_user.view'],
    },
  },
  GetWarehouse: {
    method: 'GET',
    template: '/api/v1/warehouses/{id}',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['warehouse.view'],
    },
  },
  IssueAdjustmentCreditNote: {
    method: 'POST',
    template: '/api/v1/invoices/{id}/credit-note-adjustments',
    pathParams: ['id'],
    idempotencyKeyRequired: true,
    permission: {
      kind: 'all_of',
      codes: ['credit_note.adjust'],
    },
  },
  IssueCreditNote: {
    method: 'POST',
    template: '/api/v1/invoices/{id}/credit-notes',
    pathParams: ['id'],
    idempotencyKeyRequired: true,
    permission: {
      kind: 'all_of',
      codes: ['credit_note.issue'],
    },
  },
  IssueInvoice: {
    method: 'POST',
    template: '/api/v1/fulfilments/{id}/invoices',
    pathParams: ['id'],
    idempotencyKeyRequired: true,
    permission: {
      kind: 'all_of',
      codes: ['invoice.issue'],
    },
  },
  ListAuditLogEntries: {
    method: 'GET',
    template: '/api/v1/audit-log',
    pathParams: [],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['audit_log.view'],
    },
  },
  ListAuditRecords: {
    method: 'GET',
    template: '/api/v1/audit-log/records',
    pathParams: [],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['audit_log.view_record'],
    },
  },
  ListCreditNotes: {
    method: 'GET',
    template: '/api/v1/credit-notes',
    pathParams: [],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['invoice.view'],
    },
  },
  ListCustomerAddresses: {
    method: 'GET',
    template: '/api/v1/customers/{id}/addresses',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['customer.view'],
    },
  },
  ListCustomerContacts: {
    method: 'GET',
    template: '/api/v1/customers/{id}/contacts',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['customer.view'],
    },
  },
  ListCustomers: {
    method: 'GET',
    template: '/api/v1/customers',
    pathParams: [],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['customer.view'],
    },
  },
  ListFulfilments: {
    method: 'GET',
    template: '/api/v1/fulfilments',
    pathParams: [],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['fulfilment.view'],
    },
  },
  ListGoodsReceipts: {
    method: 'GET',
    template: '/api/v1/goods-receipts',
    pathParams: [],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['goods_receipt.view'],
    },
  },
  ListInvoiceLines: {
    method: 'GET',
    template: '/api/v1/invoices/{id}/lines',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['invoice.view'],
    },
  },
  ListInvoices: {
    method: 'GET',
    template: '/api/v1/invoices',
    pathParams: [],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['invoice.view'],
    },
  },
  ListItems: {
    method: 'GET',
    template: '/api/v1/items',
    pathParams: [],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['inventory_item.view'],
    },
  },
  ListOfferedRoles: {
    method: 'GET',
    template: '/api/v1/users/{id}/offered-roles',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['role.assign'],
    },
  },
  ListPermissions: {
    method: 'GET',
    template: '/api/v1/permissions',
    pathParams: [],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['role.view'],
    },
  },
  ListPickQueueEntries: {
    method: 'GET',
    template: '/api/v1/pick-queue',
    pathParams: [],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['fulfilment.create'],
    },
  },
  ListPurchaseOrderLines: {
    method: 'GET',
    template: '/api/v1/purchase-orders/{id}/lines',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['purchase_order.view'],
    },
  },
  ListPurchaseOrders: {
    method: 'GET',
    template: '/api/v1/purchase-orders',
    pathParams: [],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['purchase_order.view'],
    },
  },
  ListReorderSuggestions: {
    method: 'GET',
    template: '/api/v1/forecast/reorder',
    pathParams: [],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['forecast.view', 'inventory_item.view', 'purchase_order.view', 'stock_level.view', 'supplier.view', 'supplier_product.view'],
    },
  },
  ListRoleGrantProposals: {
    method: 'GET',
    template: '/api/v1/role-grant-proposals',
    pathParams: [],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['role.assign'],
    },
  },
  ListRoles: {
    method: 'GET',
    template: '/api/v1/roles',
    pathParams: [],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['role.view'],
    },
  },
  ListSalesOrderLines: {
    method: 'GET',
    template: '/api/v1/sales-orders/{id}/lines',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['sales_order.view'],
    },
  },
  ListSalesOrders: {
    method: 'GET',
    template: '/api/v1/sales-orders',
    pathParams: [],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['sales_order.view'],
    },
  },
  ListSalesReturns: {
    method: 'GET',
    template: '/api/v1/sales-returns',
    pathParams: [],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['sales_return.view'],
    },
  },
  ListStockLevels: {
    method: 'GET',
    template: '/api/v1/stock',
    pathParams: [],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['stock_level.view'],
    },
  },
  ListStockMovements: {
    method: 'GET',
    template: '/api/v1/stock-movements',
    pathParams: [],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['stock_movement.view'],
    },
  },
  ListStorageLocations: {
    method: 'GET',
    template: '/api/v1/warehouses/{id}/locations',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['storage_location.view'],
    },
  },
  ListSupplierProducts: {
    method: 'GET',
    template: '/api/v1/suppliers/{id}/products',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['supplier_product.view'],
    },
  },
  ListSuppliers: {
    method: 'GET',
    template: '/api/v1/suppliers',
    pathParams: [],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['supplier.view'],
    },
  },
  ListUsers: {
    method: 'GET',
    template: '/api/v1/users',
    pathParams: [],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['app_user.view'],
    },
  },
  ListWarehouses: {
    method: 'GET',
    template: '/api/v1/warehouses',
    pathParams: [],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['warehouse.view'],
    },
  },
  PayInvoice: {
    method: 'POST',
    template: '/api/v1/invoices/{id}/payment',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['invoice.pay'],
    },
  },
  RejectRoleGrantProposal: {
    method: 'POST',
    template: '/api/v1/role-grant-proposals/{id}/rejection',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['role.assign'],
    },
  },
  RestoreCustomer: {
    method: 'POST',
    template: '/api/v1/customers/{id}/restoration',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['customer.delete'],
    },
  },
  RestoreItem: {
    method: 'POST',
    template: '/api/v1/items/{id}/restoration',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['inventory_item.delete'],
    },
  },
  RestorePurchaseOrder: {
    method: 'POST',
    template: '/api/v1/purchase-orders/{id}/restoration',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['purchase_order.delete'],
    },
  },
  RestorePurchaseOrderLine: {
    method: 'POST',
    template: '/api/v1/purchase-orders/{id}/lines/{lineId}/restoration',
    pathParams: ['id', 'lineId'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['purchase_order.edit'],
    },
  },
  RestoreRole: {
    method: 'POST',
    template: '/api/v1/roles/{id}/restoration',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['role.delete'],
    },
  },
  RestoreSalesOrder: {
    method: 'POST',
    template: '/api/v1/sales-orders/{id}/restoration',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['sales_order.delete'],
    },
  },
  RestoreSalesOrderLine: {
    method: 'POST',
    template: '/api/v1/sales-orders/{id}/lines/{lineId}/restoration',
    pathParams: ['id', 'lineId'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['sales_order.edit'],
    },
  },
  RestoreStorageLocation: {
    method: 'POST',
    template: '/api/v1/warehouses/{id}/locations/{locationId}/restoration',
    pathParams: ['id', 'locationId'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['storage_location.delete'],
    },
  },
  RestoreSupplier: {
    method: 'POST',
    template: '/api/v1/suppliers/{id}/restoration',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['supplier.delete'],
    },
  },
  RestoreUser: {
    method: 'POST',
    template: '/api/v1/users/{id}/restoration',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['app_user.delete'],
    },
  },
  RestoreWarehouse: {
    method: 'POST',
    template: '/api/v1/warehouses/{id}/restoration',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['warehouse.delete'],
    },
  },
  ReverseInvoicePayment: {
    method: 'POST',
    template: '/api/v1/invoices/{id}/payment-reversal',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['invoice.pay'],
    },
  },
  RevokeRole: {
    method: 'DELETE',
    template: '/api/v1/users/{id}/roles/{roleId}',
    pathParams: ['id', 'roleId'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['role.assign'],
    },
  },
  UpdateCustomer: {
    method: 'PATCH',
    template: '/api/v1/customers/{id}',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['customer.edit'],
    },
  },
  UpdateCustomerAddress: {
    method: 'PATCH',
    template: '/api/v1/customers/{id}/addresses/{addressId}',
    pathParams: ['id', 'addressId'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['customer.edit'],
    },
  },
  UpdateCustomerContact: {
    method: 'PATCH',
    template: '/api/v1/customers/{id}/contacts/{contactId}',
    pathParams: ['id', 'contactId'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['customer.edit'],
    },
  },
  UpdateItem: {
    method: 'PATCH',
    template: '/api/v1/items/{id}',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['inventory_item.edit'],
    },
  },
  UpdatePurchaseOrder: {
    method: 'PATCH',
    template: '/api/v1/purchase-orders/{id}',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['purchase_order.edit'],
    },
  },
  UpdatePurchaseOrderLine: {
    method: 'PATCH',
    template: '/api/v1/purchase-orders/{id}/lines/{lineId}',
    pathParams: ['id', 'lineId'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['purchase_order.edit'],
    },
  },
  UpdateRole: {
    method: 'PATCH',
    template: '/api/v1/roles/{id}',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['role.edit'],
    },
  },
  UpdateSalesOrder: {
    method: 'PATCH',
    template: '/api/v1/sales-orders/{id}',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['sales_order.edit'],
    },
  },
  UpdateSalesOrderLine: {
    method: 'PATCH',
    template: '/api/v1/sales-orders/{id}/lines/{lineId}',
    pathParams: ['id', 'lineId'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['sales_order.edit'],
    },
  },
  UpdateSettings: {
    method: 'PATCH',
    template: '/api/v1/settings',
    pathParams: [],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['tenant_settings.edit'],
    },
  },
  UpdateStorageLocation: {
    method: 'PATCH',
    template: '/api/v1/warehouses/{id}/locations/{locationId}',
    pathParams: ['id', 'locationId'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['storage_location.edit'],
    },
  },
  UpdateSupplier: {
    method: 'PATCH',
    template: '/api/v1/suppliers/{id}',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['supplier.edit'],
    },
  },
  UpdateSupplierProduct: {
    method: 'PATCH',
    template: '/api/v1/suppliers/{id}/products/{productId}',
    pathParams: ['id', 'productId'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['supplier_product.edit'],
    },
  },
  UpdateUser: {
    method: 'PATCH',
    template: '/api/v1/users/{id}',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['app_user.edit'],
    },
  },
  UpdateWarehouse: {
    method: 'PATCH',
    template: '/api/v1/warehouses/{id}',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['warehouse.edit'],
    },
  },
  VoidInvoice: {
    method: 'POST',
    template: '/api/v1/invoices/{id}/void',
    pathParams: ['id'],
    idempotencyKeyRequired: false,
    permission: {
      kind: 'all_of',
      codes: ['invoice.void'],
    },
  },
};

/** The resources that can be archived or restored in bulk. */
export const BULK: Readonly<Record<string, BulkResource>> = {
  customer: {
    list: 'ListCustomers',
    delete: 'DeleteCustomer',
    restore: 'RestoreCustomer',
    permission: 'customer.delete',
  },
  inventory_item: {
    list: 'ListItems',
    delete: 'DeleteItem',
    restore: 'RestoreItem',
    permission: 'inventory_item.delete',
  },
  purchase_order: {
    list: 'ListPurchaseOrders',
    delete: 'DeletePurchaseOrder',
    restore: 'RestorePurchaseOrder',
    permission: 'purchase_order.delete',
  },
  sales_order: {
    list: 'ListSalesOrders',
    delete: 'DeleteSalesOrder',
    restore: 'RestoreSalesOrder',
    permission: 'sales_order.delete',
  },
  storage_location: {
    list: 'ListStorageLocations',
    delete: 'DeleteStorageLocation',
    restore: 'RestoreStorageLocation',
    permission: 'storage_location.delete',
  },
  supplier: {
    list: 'ListSuppliers',
    delete: 'DeleteSupplier',
    restore: 'RestoreSupplier',
    permission: 'supplier.delete',
  },
  warehouse: {
    list: 'ListWarehouses',
    delete: 'DeleteWarehouse',
    restore: 'RestoreWarehouse',
    permission: 'warehouse.delete',
  },
};

/** The most ids one bulk request may carry. */
export const BULK_MAX_IDS: number = 50;

/** List operation → the resource its file is asked for under. */
export const EXPORTS = {
  ListCreditNotes: 'credit_note',
  ListCustomers: 'customer',
  ListFulfilments: 'fulfilment',
  ListGoodsReceipts: 'goods_receipt',
  ListInvoices: 'invoice',
  ListItems: 'inventory_item',
  ListPurchaseOrders: 'purchase_order',
  ListRoles: 'role',
  ListSalesOrders: 'sales_order',
  ListSalesReturns: 'sales_return',
  ListStockMovements: 'stock_movement',
  ListSuppliers: 'supplier',
  ListUsers: 'app_user',
  ListWarehouses: 'warehouse',
} as const satisfies Readonly<Record<string, string>>;

/** The wired operations that answer with a file. */
export type FileOperationId = 'CreateExport';

/** Sorted served property names of each schema a hand-written lib/api type mirrors (checked by test C-1). */
export const WIRE_FIELDS: Readonly<Record<string, readonly string[]>> = {
  ActorReference: ['display_name', 'id'],
  Assistant: ['parts'],
  'Assistant.AskAssistantInput': ['question'],
  'Assistant.parts[]': ['answer', 'cut_off', 'item_stock', 'items_to_reorder', 'link', 'note', 'outcome', 'purchases_on_the_way', 'read_as', 'sales_to_ship', 'topic', 'total'],
  'Assistant.parts[].item_stock[]': ['item_name', 'qty_on_hand', 'sku', 'unit_of_measure_code', 'warehouse'],
  'Assistant.parts[].items_to_reorder[]': ['item_name', 'lead_time_days', 'preferred_supplier', 'qty_on_hand_total', 'qty_on_order', 'reorder_point', 'reorder_quantity', 'sku', 'suggested_quantity', 'unit_of_measure_code'],
  'Assistant.parts[].purchases_on_the_way[]': ['days_late', 'expected_day', 'item_name', 'order_number', 'ordered_day', 'quantity_outstanding', 'sku', 'status', 'supplier', 'unit_of_measure_code', 'warehouse'],
  'Assistant.parts[].sales_to_ship[]': ['customer', 'customer_code', 'item_name', 'order_number', 'quantity_outstanding', 'sku', 'status', 'unit_of_measure_code', 'warehouse'],
  AssistantTopics: ['topics'],
  AuditLogEntry: ['actor', 'actor_label', 'event_type', 'id', 'ip_address', 'metadata', 'occurred_at', 'subject_id', 'subject_type'],
  'AuditLogEntry.actor': ['display_name', 'id'],
  AuditRecord: ['actor', 'actor_label', 'event_type', 'expected_date_change', 'id', 'note', 'occurred_at', 'subject_id', 'subject_type'],
  'AuditRecord.actor': ['display_name', 'id'],
  'AuditRecord.expected_date_change': ['new_expected_at', 'old_expected_at'],
  Collection: ['items', 'next_cursor', 'previous_cursor', 'tenant_has_rows'],
  CreditNote: ['credit_note_number', 'currency_code', 'customer', 'id', 'invoice', 'issued_at', 'issued_by', 'lines', 'reason', 'sales_return', 'total_amount'],
  'CreditNote.IssueAdjustmentCreditNoteInput': ['acknowledged_return_ids', 'lines', 'reason'],
  'CreditNote.IssueAdjustmentCreditNoteInput.lines[]': ['fulfilment_line_id', 'quantity'],
  'CreditNote.IssueCreditNoteInput': ['lines', 'reason', 'sales_return_id'],
  'CreditNote.IssueCreditNoteInput.lines[]': ['fulfilment_line_id', 'quantity'],
  'CreditNote.customer': ['code', 'id', 'name'],
  'CreditNote.invoice': ['id', 'invoice_number'],
  'CreditNote.issued_by': ['display_name', 'id'],
  'CreditNote.lines[]': ['amount', 'fulfilment_line', 'id', 'inventory_item', 'quantity', 'return_decisions', 'unit_of_measure_code'],
  'CreditNote.lines[].fulfilment_line': ['id', 'inventory_item', 'quantity', 'sales_order_line'],
  'CreditNote.sales_return': ['id', 'sales_return_number'],
  CreditNoteCollection: ['items', 'next_cursor', 'previous_cursor', 'tenant_has_rows'],
  Customer: ['archived_at', 'code', 'country_code', 'currency_code', 'id', 'name', 'payment_terms_days'],
  'Customer.CreateCustomerInput': ['code', 'country_code', 'currency_code', 'name', 'payment_terms_days'],
  'Customer.UpdateCustomerInput.jsonMergePatch': ['code', 'country_code', 'currency_code', 'name', 'payment_terms_days'],
  CustomerAddress: ['city', 'country_code', 'id', 'kind', 'line', 'postal_code'],
  'CustomerAddress.CreateCustomerAddressInput': ['city', 'country_code', 'kind', 'line', 'postal_code'],
  'CustomerAddress.UpdateCustomerAddressInput.jsonMergePatch': ['city', 'country_code', 'kind', 'line', 'postal_code'],
  CustomerContact: ['email', 'id', 'is_primary', 'name', 'phone'],
  'CustomerContact.CreateCustomerContactInput': ['email', 'is_primary', 'name', 'phone'],
  'CustomerContact.UpdateCustomerContactInput.jsonMergePatch': ['email', 'is_primary', 'name', 'phone'],
  Fulfilment: ['customer', 'fulfilment_number', 'id', 'lines', 'sales_order', 'shipped_at', 'shipped_by', 'warehouse'],
  'Fulfilment.CreateFulfilmentInput': ['lines', 'shipped_at'],
  'Fulfilment.CreateFulfilmentInput.lines[]': ['quantity', 'sales_order_line_id', 'storage_location_id'],
  'Fulfilment.customer': ['code', 'id', 'name'],
  'Fulfilment.lines[]': ['id', 'inventory_item', 'quantity', 'sales_order_line', 'storage_location', 'unit_of_measure_code'],
  'Fulfilment.lines[].inventory_item': ['id', 'name', 'sku'],
  'Fulfilment.lines[].sales_order_line': ['id', 'line_number'],
  'Fulfilment.lines[].storage_location': ['code', 'id'],
  'Fulfilment.sales_order': ['id', 'order_number'],
  'Fulfilment.shipped_by': ['display_name', 'id'],
  'Fulfilment.warehouse': ['id', 'name'],
  FulfilmentCollection: ['items', 'next_cursor', 'previous_cursor', 'tenant_has_rows'],
  GoodsReceipt: ['id', 'lines', 'purchase_order', 'receipt_number', 'received_at', 'received_by'],
  'GoodsReceipt.CreateGoodsReceiptInput': ['lines', 'received_at'],
  'GoodsReceipt.CreateGoodsReceiptInput.lines[]': ['purchase_order_line_id', 'quantity', 'storage_location_id'],
  'GoodsReceipt.lines[]': ['id', 'inventory_item', 'purchase_order_line', 'quantity', 'storage_location', 'unit_of_measure_code'],
  'GoodsReceipt.lines[].inventory_item': ['id', 'name', 'sku'],
  'GoodsReceipt.lines[].purchase_order_line': ['id', 'line_number'],
  'GoodsReceipt.lines[].storage_location': ['code', 'id'],
  'GoodsReceipt.purchase_order': ['id', 'order_number'],
  Invoice: ['amount_credited', 'amount_due', 'credited_in_full', 'currency_code', 'customer', 'due_at', 'fulfilment', 'id', 'invoice_number', 'issued_at', 'paid_at', 'paid_by', 'payment_ever_reversed', 'status', 'total_amount', 'version'],
  'Invoice.PayInvoiceInput': ['acknowledged_return_ids', 'expected_version', 'paid_at'],
  'Invoice.ReverseInvoicePaymentInput': ['expected_version', 'reason'],
  'Invoice.VoidInvoiceInput': ['reason'],
  'Invoice.customer': ['code', 'id', 'name'],
  'Invoice.fulfilment': ['fulfilment_number', 'id'],
  'Invoice.paid_by': ['display_name', 'id'],
  InvoiceCollection: ['items', 'next_cursor', 'previous_cursor', 'tenant_has_rows'],
  InvoiceLine: ['amount_billed', 'amount_credited', 'fulfilment_line', 'id', 'inventory_item', 'quantity_billed', 'quantity_credited', 'unit_of_measure_code', 'unit_price'],
  'InvoiceLine.fulfilment_line': ['id', 'inventory_item', 'quantity', 'sales_order_line'],
  'InvoiceLine.fulfilment_line.inventory_item': ['id', 'name', 'sku'],
  'InvoiceLine.fulfilment_line.sales_order_line': ['id', 'line_number'],
  'InvoiceLine.inventory_item': ['id', 'name', 'sku'],
  InvoiceLineCollection: ['items', 'next_cursor', 'previous_cursor', 'tenant_has_rows'],
  Item: ['archived_at', 'holds_stock', 'id', 'name', 'reorder_point', 'reorder_quantity', 'safety_stock', 'sku', 'supplier', 'unit_of_measure_code'],
  'Item.CreateItemInput': ['name', 'reorder_point', 'reorder_quantity', 'safety_stock', 'sku', 'supplier_id', 'unit_of_measure_code'],
  'Item.UpdateItemInput.jsonMergePatch': ['name', 'reorder_point', 'reorder_quantity', 'safety_stock', 'sku', 'supplier_id', 'unit_of_measure_code'],
  NamedReference: ['id', 'name'],
  OfferedRole: ['conflicts_with', 'id', 'margin_exposure_with', 'name', 'refusal', 'requires_owner_confirmation'],
  Permission: ['code', 'description', 'margin_side', 'module', 'sod_rows'],
  PickList: ['customer', 'id', 'lines', 'order_number', 'ship_to_city', 'ship_to_country_code', 'ship_to_line', 'ship_to_postal_code', 'status', 'warehouse'],
  'PickList.customer': ['code', 'id', 'name'],
  'PickList.lines[]': ['candidate_bins', 'inventory_item', 'quantity', 'quantity_fulfilled', 'quantity_outstanding', 'sales_order_line', 'unit_of_measure_code'],
  'PickList.lines[].candidate_bins[]': ['qty_on_hand', 'storage_location'],
  PickQueueEntry: ['customer', 'id', 'order_number', 'ordered_at', 'status', 'warehouse'],
  'PickQueueEntry.customer': ['code', 'id', 'name'],
  PurchaseOrder: ['archived_at', 'created_by', 'currency_code', 'expected_at', 'id', 'order_number', 'ordered_at', 'status', 'supplier', 'total_amount', 'version', 'warehouse'],
  'PurchaseOrder.ApprovePurchaseOrderInput': ['expected_at', 'expected_version'],
  'PurchaseOrder.CancelPurchaseOrderInput': ['reason'],
  'PurchaseOrder.ChangePurchaseOrderExpectedDateInput': ['expected_at', 'expected_version'],
  'PurchaseOrder.CreatePurchaseOrderInput': ['currency_code', 'expected_at', 'lines', 'supplier_id', 'warehouse_id'],
  'PurchaseOrder.UpdatePurchaseOrderInput.jsonMergePatch': ['expected_at', 'supplier_id', 'warehouse_id'],
  PurchaseOrderLine: ['archived_at', 'id', 'inventory_item', 'line_number', 'quantity', 'quantity_outstanding', 'quantity_received', 'unit_cost', 'unit_of_measure_code'],
  'PurchaseOrderLine.CreatePurchaseOrderLineInput': ['inventory_item_id', 'quantity', 'unit_cost'],
  'PurchaseOrderLine.UpdatePurchaseOrderLineInput.jsonMergePatch': ['quantity', 'unit_cost'],
  'PurchaseOrderLine.inventory_item': ['id', 'name', 'sku'],
  ReorderSuggestion: ['currency_code', 'id', 'inventory_item', 'lead_time_days', 'preferred_supplier', 'qty_on_hand_total', 'qty_on_order', 'reorder_point', 'reorder_quantity', 'suggested_quantity', 'unit_cost', 'unit_of_measure_code'],
  'ReorderSuggestion.inventory_item': ['id', 'name', 'sku'],
  'ReorderSuggestion.preferred_supplier': ['id', 'name'],
  ReorderSuggestionCollection: ['items', 'next_cursor', 'previous_cursor', 'tenant_has_rows'],
  ReorderSummary: ['items_below_reorder_point'],
  Role: ['archived_at', 'description', 'holder_count', 'id', 'is_system', 'margin_exposure', 'name', 'permission_codes'],
  'Role.CreateRoleInput': ['description', 'name', 'permission_codes'],
  'Role.UpdateRoleInput.jsonMergePatch': ['description', 'name', 'permission_codes'],
  RoleConflict: ['role', 'sod_row'],
  RoleGrantProposal: ['decided_at', 'decided_by', 'expires_at', 'id', 'is_expired', 'lapse_reason', 'permission_codes', 'proposed_at', 'proposed_by', 'reason', 'role', 'status', 'user'],
  RoleReference: ['id', 'name'],
  SalesOrder: ['archived_at', 'created_by', 'currency_code', 'customer', 'id', 'order_number', 'ordered_at', 'ship_to_city', 'ship_to_country_code', 'ship_to_line', 'ship_to_postal_code', 'status', 'total_amount', 'version', 'warehouse'],
  'SalesOrder.CancelSalesOrderInput': ['reason'],
  'SalesOrder.ConfirmSalesOrderInput': ['expected_version'],
  'SalesOrder.CreateSalesOrderInput': ['currency_code', 'customer_id', 'lines', 'ship_to_address_id', 'warehouse_id'],
  'SalesOrder.CreateSalesOrderInput.lines[]': ['inventory_item_id', 'quantity', 'unit_price'],
  'SalesOrder.UpdateSalesOrderInput.jsonMergePatch': ['customer_id', 'ship_to_address_id', 'warehouse_id'],
  'SalesOrder.customer': ['code', 'id', 'name'],
  SalesOrderLine: ['archived_at', 'id', 'inventory_item', 'line_number', 'quantity', 'quantity_fulfilled', 'quantity_outstanding', 'unit_of_measure_code', 'unit_price'],
  'SalesOrderLine.CreateSalesOrderLineInput': ['inventory_item_id', 'quantity', 'unit_price'],
  'SalesOrderLine.UpdateSalesOrderLineInput.jsonMergePatch': ['quantity', 'unit_price'],
  SalesReturn: ['adjustment_decision_owed', 'created_at', 'credit_blocked_by_payment', 'credit_target', 'customer', 'deducts', 'fulfilment', 'id', 'invoice', 'lines', 'reason', 'recorded_by', 'returned_at', 'sales_return_number'],
  'SalesReturn.CreateAdjustmentDecisionInput': ['acknowledged_return_ids', 'credit_note_line_id', 'kind', 'quantity', 'reverses_decision_id', 'sales_return_line_id'],
  'SalesReturn.CreateSalesReturnInput': ['lines', 'reason', 'returned_at'],
  'SalesReturn.CreateSalesReturnInput.lines[]': ['fulfilment_line_id', 'quantity', 'storage_location_id'],
  'SalesReturn.credit_target': ['id', 'invoice_number'],
  'SalesReturn.customer': ['code', 'id', 'name'],
  'SalesReturn.fulfilment': ['fulfilment_number', 'id'],
  'SalesReturn.invoice': ['id', 'invoice_number'],
  'SalesReturn.lines[]': ['adjustment_decisions', 'fulfilment_line', 'id', 'inventory_item', 'quantity', 'quantity_covered_by_adjustment', 'quantity_creditable', 'quantity_credited', 'storage_location', 'undecided_adjustments', 'unit_of_measure_code'],
  'SalesReturn.lines[].adjustment_decisions[]': ['credit_note', 'id', 'kind', 'quantity', 'recorded_at', 'recorded_by', 'reverses_decision_id', 'shipped_from'],
  'SalesReturn.lines[].fulfilment_line': ['id', 'inventory_item', 'sales_order_line', 'storage_location'],
  'SalesReturn.lines[].storage_location': ['code', 'id'],
  'SalesReturn.lines[].undecided_adjustments[]': ['credit_note', 'id', 'quantity_at_least', 'quantity_at_most', 'reason', 'shipped_from'],
  'SalesReturn.recorded_by': ['display_name', 'id'],
  SalesReturnCollection: ['items', 'next_cursor', 'previous_cursor', 'tenant_has_rows'],
  Settings: ['default_currency_code', 'display_name', 'workspace'],
  'Settings.UpdateSettingsInput.jsonMergePatch': ['display_name'],
  SodRowRef: ['half', 'id'],
  StockLevel: ['id', 'inventory_item', 'place_status', 'qty_on_hand', 'storage_location', 'unit_of_measure_code', 'version', 'warehouse'],
  'StockLevel.inventory_item': ['id', 'name', 'sku'],
  'StockLevel.place_status': ['location_archived', 'quarantine', 'warehouse_archived'],
  'StockLevel.storage_location': ['code', 'id'],
  'StockLevel.warehouse': ['id', 'name'],
  StockMovement: ['id', 'inventory_item', 'occurred_at', 'quantity', 'reason', 'source_id', 'source_type', 'storage_location', 'unit_of_measure_code'],
  'StockMovement.CreateStockAdjustmentInput': ['counted_quantity', 'inventory_item_id', 'note', 'storage_location_id', 'version'],
  'StockMovement.CreateStockTransferInput': ['destination_storage_location_id', 'inventory_item_id', 'note', 'quantity', 'source_storage_location_id'],
  'StockMovement.inventory_item': ['id', 'name', 'sku'],
  'StockMovement.storage_location': ['code', 'id'],
  StorageLocation: ['archived_at', 'code', 'id', 'kind'],
  'StorageLocation.CreateStorageLocationInput': ['code', 'kind'],
  'StorageLocation.UpdateStorageLocationInput.jsonMergePatch': ['code', 'kind'],
  Supplier: ['archived_at', 'code', 'country_code', 'currency_code', 'id', 'name', 'payment_terms_days'],
  'Supplier.CreateSupplierInput': ['code', 'country_code', 'currency_code', 'name', 'payment_terms_days'],
  'Supplier.UpdateSupplierInput.jsonMergePatch': ['code', 'country_code', 'currency_code', 'name', 'payment_terms_days'],
  SupplierItemReference: ['id', 'name', 'sku'],
  SupplierProduct: ['currency_code', 'id', 'inventory_item', 'item_archived', 'lead_time_days', 'minimum_order_quantity', 'supplier_sku', 'unit_cost', 'unit_of_measure_code'],
  'SupplierProduct.CreateSupplierProductInput': ['inventory_item_id', 'lead_time_days', 'minimum_order_quantity', 'supplier_sku', 'unit_cost'],
  'SupplierProduct.UpdateSupplierProductInput.jsonMergePatch': ['lead_time_days', 'minimum_order_quantity', 'supplier_sku', 'unit_cost'],
  SupplierReference: ['id', 'name'],
  User: ['archived_at', 'display_name', 'email', 'has_password', 'id', 'is_active', 'margin_exposure', 'roles'],
  'User.CreateUserInput': ['display_name', 'email'],
  'User.UpdateUserInput.jsonMergePatch': ['display_name', 'is_active'],
  'User.roles[]': ['id', 'name'],
  UserDisplayReference: ['display_name', 'id'],
  Warehouse: ['archived_at', 'code', 'country_code', 'id', 'name'],
  'Warehouse.CreateWarehouseInput': ['code', 'country_code', 'name'],
  'Warehouse.UpdateWarehouseInput.jsonMergePatch': ['code', 'country_code', 'name'],
};

/** Each served `enum` of a mirrored schema's property, in served order (Revision 7 A-21). */
export const WIRE_ENUMS: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
  'Assistant.parts[]': {
    link: ['overview', 'stock', 'items', 'purchase_orders', 'sales_orders', 'pick_queue'],
    outcome: ['answered', 'nothing_found', 'not_allowed', 'not_covered', 'unclear'],
    topic: ['items_to_reorder', 'item_stock', 'purchases_on_the_way', 'sales_to_ship'],
  },
  'Assistant.parts[].item_stock[]': {
    unit_of_measure_code: ['EA', 'BOX', 'KG', 'L', 'M'],
  },
  'Assistant.parts[].items_to_reorder[]': {
    unit_of_measure_code: ['EA', 'BOX', 'KG', 'L', 'M'],
  },
  'Assistant.parts[].purchases_on_the_way[]': {
    status: ['draft', 'ordered', 'partially_received', 'received', 'cancelled'],
    unit_of_measure_code: ['EA', 'BOX', 'KG', 'L', 'M'],
  },
  'Assistant.parts[].sales_to_ship[]': {
    status: ['confirmed', 'partially_fulfilled'],
    unit_of_measure_code: ['EA', 'BOX', 'KG', 'L', 'M'],
  },
  CreditNote: {
    reason: ['goods_returned', 'damaged_goods_kept', 'short_shipped'],
  },
  'CreditNote.IssueAdjustmentCreditNoteInput': {
    reason: ['damaged_goods_kept', 'short_shipped'],
  },
  'CreditNote.IssueCreditNoteInput': {
    reason: ['goods_returned'],
  },
  'CreditNote.lines[]': {
    unit_of_measure_code: ['EA', 'BOX', 'KG', 'L', 'M'],
  },
  'CustomerAddress.CreateCustomerAddressInput': {
    kind: ['billing', 'shipping'],
  },
  'CustomerAddress.UpdateCustomerAddressInput.jsonMergePatch': {
    kind: ['billing', 'shipping'],
  },
  'Fulfilment.lines[]': {
    unit_of_measure_code: ['EA', 'BOX', 'KG', 'L', 'M'],
  },
  'GoodsReceipt.lines[]': {
    unit_of_measure_code: ['EA', 'BOX', 'KG', 'L', 'M'],
  },
  Invoice: {
    status: ['issued', 'paid', 'overdue', 'void'],
  },
  InvoiceLine: {
    unit_of_measure_code: ['EA', 'BOX', 'KG', 'L', 'M'],
  },
  Item: {
    unit_of_measure_code: ['EA', 'BOX', 'KG', 'L', 'M'],
  },
  'Item.CreateItemInput': {
    unit_of_measure_code: ['EA', 'BOX', 'KG', 'L', 'M'],
  },
  'Item.UpdateItemInput.jsonMergePatch': {
    unit_of_measure_code: ['EA', 'BOX', 'KG', 'L', 'M'],
  },
  Permission: {
    margin_side: ['cost', 'sale', 'none'],
  },
  PickList: {
    status: ['confirmed', 'partially_fulfilled', 'fulfilled', 'cancelled'],
  },
  'PickList.lines[]': {
    unit_of_measure_code: ['EA', 'BOX', 'KG', 'L', 'M'],
  },
  PickQueueEntry: {
    status: ['confirmed', 'partially_fulfilled'],
  },
  PurchaseOrder: {
    status: ['draft', 'ordered', 'partially_received', 'received', 'cancelled'],
  },
  PurchaseOrderLine: {
    unit_of_measure_code: ['EA', 'BOX', 'KG', 'L', 'M'],
  },
  ReorderSuggestion: {
    unit_of_measure_code: ['EA', 'BOX', 'KG', 'L', 'M'],
  },
  SalesOrder: {
    status: ['draft', 'confirmed', 'partially_fulfilled', 'fulfilled', 'cancelled'],
  },
  SalesOrderLine: {
    unit_of_measure_code: ['EA', 'BOX', 'KG', 'L', 'M'],
  },
  SalesReturn: {
    reason: ['damaged_in_transit', 'wrong_item_shipped', 'defective', 'no_longer_wanted', 'other', 'recorded_in_error'],
  },
  'SalesReturn.CreateAdjustmentDecisionInput': {
    kind: ['same', 'distinct', 'reversal'],
  },
  'SalesReturn.CreateSalesReturnInput': {
    reason: ['damaged_in_transit', 'wrong_item_shipped', 'defective', 'no_longer_wanted', 'other', 'recorded_in_error'],
  },
  'SalesReturn.lines[]': {
    unit_of_measure_code: ['EA', 'BOX', 'KG', 'L', 'M'],
  },
  'SalesReturn.lines[].undecided_adjustments[]': {
    reason: ['damaged_goods_kept', 'short_shipped'],
  },
  SodRowRef: {
    half: ['preparing', 'controlled'],
  },
  StockLevel: {
    unit_of_measure_code: ['EA', 'BOX', 'KG', 'L', 'M'],
  },
  StockMovement: {
    unit_of_measure_code: ['EA', 'BOX', 'KG', 'L', 'M'],
  },
  StorageLocation: {
    kind: ['bin', 'shelf', 'zone', 'staging', 'quarantine'],
  },
  'StorageLocation.CreateStorageLocationInput': {
    kind: ['bin', 'shelf', 'zone', 'staging', 'quarantine'],
  },
  'StorageLocation.UpdateStorageLocationInput.jsonMergePatch': {
    kind: ['bin', 'shelf', 'zone', 'staging', 'quarantine'],
  },
  SupplierProduct: {
    unit_of_measure_code: ['EA', 'BOX', 'KG', 'L', 'M'],
  },
};
