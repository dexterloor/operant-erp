import { describe, expect, it } from 'vitest';
import type { AuditLogActor, AuditLogEntry, AuditRecord, ExpectedDateChange } from '@/lib/api/audit';
import type { Collection } from '@/lib/api/envelope';
import type { AskAssistantInput, AskLink, AskOutcome, AskPurchaseRow, AskReorderRow, AskSalesRow, AskStockRow, AskTopic, Assistant, AssistantPart, AssistantTopics } from '@/lib/api/ask';
import type { ReorderSuggestion, ReorderSuggestionCollection, ReorderSuggestionItem, ReorderSuggestionSupplier, ReorderSummary } from '@/lib/api/overview';
import type { Permission, SodRowRef } from '@/lib/api/permissions';
import type { RoleGrantProposal, UserDisplayReference } from '@/lib/api/proposals';
import type { CreateRoleInput, OfferedRole, Role, RoleConflict, UpdateRoleInput } from '@/lib/api/roles';
import type { Settings, UpdateSettingsInput } from '@/lib/api/settings';
import type { CreateUserInput, RoleReference, UpdateUserInput, User } from '@/lib/api/users';
import type { CreateItemInput, Item, SupplierReference, UpdateItemInput } from '@/lib/api/items';
import type { CreateCustomerAddressInput, CreateCustomerContactInput, CreateCustomerInput, Customer, CustomerAddress, CustomerContact, UpdateCustomerAddressInput, UpdateCustomerContactInput, UpdateCustomerInput } from '@/lib/api/customers';
import type { CreateSupplierInput, CreateSupplierProductInput, Supplier, SupplierItemReference, SupplierProduct, UpdateSupplierInput, UpdateSupplierProductInput } from '@/lib/api/suppliers';
import type { ActorReference, ApprovePurchaseOrderInput, CancelPurchaseOrderInput, ChangePurchaseOrderExpectedDateInput, CreateGoodsReceiptInput, CreateGoodsReceiptLineInput, CreatePurchaseOrderInput, CreatePurchaseOrderLineInput, GoodsReceipt, GoodsReceiptLine, GoodsReceiptLocationReference, GoodsReceiptOrderLineReference, GoodsReceiptOrderReference, NamedReference, PurchaseOrder, PurchaseOrderItemReference, PurchaseOrderLine, UpdatePurchaseOrderInput, UpdatePurchaseOrderLineInput } from '@/lib/api/purchasing';
import type { CreateStorageLocationInput, CreateWarehouseInput, StorageLocation, UpdateStorageLocationInput, UpdateWarehouseInput, Warehouse } from '@/lib/api/warehouses';
import type { CreditNote, CreditNoteCollection, CreditNoteLine, CreditNoteShipmentLine, IssueAdjustmentCreditNoteInput, IssueCreditNoteInput, IssueCreditNoteLineInput } from '@/lib/api/sales';
import type { AdjustmentDecision, CreateAdjustmentDecisionInput, CreateFulfilmentInput, CreateFulfilmentLineInput, CreateSalesOrderInput, CreateSalesOrderLineInput, CancelSalesOrderInput, ConfirmSalesOrderInput, Fulfilment, FulfilmentCollection, FulfilmentLine, FulfilmentOrderReference, Invoice, InvoiceCollection, SalesReturn, SalesReturnCollection, SalesReturnLine, SalesReturnShipmentLine, CreateSalesReturnInput, CreateSalesReturnLineInput, InvoiceLine, InvoiceLineCollection, InvoiceShipmentLine, InvoiceShipmentReference, PayInvoiceInput, ReverseInvoicePaymentInput, PickList, PickListBin, PickListLine, PickQueueEntry, ReturnBin, ReturnWarehouse, SalesActorReference, SalesCustomerReference, SalesOrder, SalesOrderLine, UpdateSalesOrderInput, UndecidedAdjustment, UpdateSalesOrderLineInput, VoidInvoiceInput, SalesNamedReference } from '@/lib/api/sales';
import type { CreateStockAdjustmentInput, CreateStockTransferInput, StockLevel, StockLevelItemReference, StockLevelLocationReference, StockLevelPlaceStatus, StockLevelWarehouseReference, StockMovement, StockMovementItemReference, StockMovementLocationReference } from '@/lib/api/stock';
// @ts-expect-error — plain ESM script without type declarations
import { readInputs } from '../../scripts/api-surface-lib.mjs';
import { mirroredSchemas, wireEnum, wireFields } from '@/lib/bff/surface';
import { PURCHASE_ORDER_STATUS } from '@/copy/purchasing';
import { SALES_STATUS } from '@/copy/sales';

// C-1 (b3b §14): every hand-written wire type in lib/api has exactly the served property names. The literal is a
// `Record<keyof T, true>`, so typecheck fails when the type gains or loses a member the literal does not list, and this
// test fails when the served schema and the type disagree. No codegen dependency (b3b §4).

const keysOf =
  <T>() =>
  (r: Record<keyof T, true>): string[] =>
    Object.keys(r).sort();

const MIRRORED: Record<string, string[]> = {
  User: keysOf<User>()({ id: true, email: true, display_name: true, is_active: true, archived_at: true, roles: true, margin_exposure: true, has_password: true }),
  RoleReference: keysOf<RoleReference>()({ id: true, name: true }),
  // The item of `User.roles` itself, not only the component of the same name: the served description now types it as
  // `{id, name}` (it was a list of nullable strings before d95d475), so the person's roles are checked from the
  // description rather than taken from the backend source by hand.
  'User.roles[]': keysOf<RoleReference>()({ id: true, name: true }),
  // Edit person and the account switch: the merge-patch body, mirrored exactly; each sends its one field alone (red M-4).
  'User.UpdateUserInput.jsonMergePatch': keysOf<UpdateUserInput>()({ display_name: true, is_active: true }),
  // Add person (add-person-design.md D-3): the create's body, exactly email and name; no role, switch or password member.
  'User.CreateUserInput': keysOf<CreateUserInput>()({ email: true, display_name: true }),
  // New role: the create's body.
  'Role.CreateRoleInput': keysOf<CreateRoleInput>()({ name: true, description: true, permission_codes: true }),
  Role: keysOf<Role>()({
    id: true,
    name: true,
    description: true,
    permission_codes: true,
    is_system: true,
    holder_count: true,
    margin_exposure: true,
    archived_at: true,
  }),
  'Role.UpdateRoleInput.jsonMergePatch': keysOf<UpdateRoleInput>()({ name: true, description: true, permission_codes: true }),
  RoleGrantProposal: keysOf<RoleGrantProposal>()({
    id: true,
    user: true,
    role: true,
    permission_codes: true,
    status: true,
    is_expired: true,
    proposed_by: true,
    proposed_at: true,
    expires_at: true,
    decided_by: true,
    decided_at: true,
    reason: true,
    lapse_reason: true,
  }),
  UserDisplayReference: keysOf<UserDisplayReference>()({ id: true, display_name: true }),
  Permission: keysOf<Permission>()({ code: true, module: true, description: true, sod_rows: true, margin_side: true }),
  SodRowRef: keysOf<SodRowRef>()({ id: true, half: true }),
  OfferedRole: keysOf<OfferedRole>()({
    id: true,
    name: true,
    conflicts_with: true,
    margin_exposure_with: true,
    refusal: true,
    requires_owner_confirmation: true,
  }),
  RoleConflict: keysOf<RoleConflict>()({ role: true, sod_row: true }),
  Collection: keysOf<Collection<unknown>>()({ items: true, next_cursor: true, previous_cursor: true, tenant_has_rows: true }),
  // Revision 7 A-18 (step 4.1): the warehouse and its update input; the create input and the location shapes join with
  // the commits that wire them.
  Warehouse: keysOf<Warehouse>()({ id: true, code: true, name: true, country_code: true, archived_at: true }),
  'Warehouse.CreateWarehouseInput': keysOf<CreateWarehouseInput>()({ code: true, name: true, country_code: true }),
  'Warehouse.UpdateWarehouseInput.jsonMergePatch': keysOf<UpdateWarehouseInput>()({ code: true, name: true, country_code: true }),
  StorageLocation: keysOf<StorageLocation>()({ id: true, code: true, kind: true, archived_at: true }),
  'StorageLocation.CreateStorageLocationInput': keysOf<CreateStorageLocationInput>()({ code: true, kind: true }),
  'StorageLocation.UpdateStorageLocationInput.jsonMergePatch': keysOf<UpdateStorageLocationInput>()({ code: true, kind: true }),
  // Items I-1 (Revision 8 R8-2): the item, its supplier reference, and both inputs (the create input is first sent at I-2).
  Item: keysOf<Item>()({ id: true, sku: true, name: true, unit_of_measure_code: true, reorder_point: true, reorder_quantity: true, safety_stock: true, supplier: true, archived_at: true, holds_stock: true }),
  SupplierReference: keysOf<SupplierReference>()({ id: true, name: true }),
  'Item.CreateItemInput': keysOf<CreateItemInput>()({ sku: true, name: true, unit_of_measure_code: true, supplier_id: true, reorder_point: true, reorder_quantity: true, safety_stock: true }),
  'Item.UpdateItemInput.jsonMergePatch': keysOf<UpdateItemInput>()({ sku: true, name: true, unit_of_measure_code: true, supplier_id: true, reorder_point: true, reorder_quantity: true, safety_stock: true }),
  // Suppliers S-1 (suppliers-plan.md §R1-3): the supplier and its update input; S-2 adds the create input.
  Supplier: keysOf<Supplier>()({ id: true, code: true, name: true, country_code: true, currency_code: true, payment_terms_days: true, archived_at: true }),
  'Supplier.UpdateSupplierInput.jsonMergePatch': keysOf<UpdateSupplierInput>()({ code: true, name: true, country_code: true, currency_code: true, payment_terms_days: true }),
  // S-2: the create input.
  'Supplier.CreateSupplierInput': keysOf<CreateSupplierInput>()({ code: true, name: true, country_code: true, currency_code: true, payment_terms_days: true }),
  // Suppliers S-3: the catalogue's two read shapes (suppliers-plan.md §R1-3).
  SupplierProduct: keysOf<SupplierProduct>()({ id: true, supplier_sku: true, inventory_item: true, unit_cost: true, currency_code: true, lead_time_days: true, minimum_order_quantity: true, unit_of_measure_code: true, item_archived: true }),
  SupplierItemReference: keysOf<SupplierItemReference>()({ id: true, sku: true, name: true }),
  // Suppliers S-4: Edit a catalogue entry's merge-patch body (suppliers-plan.md §R1-3).
  'SupplierProduct.UpdateSupplierProductInput.jsonMergePatch': keysOf<UpdateSupplierProductInput>()({ supplier_sku: true, unit_cost: true, lead_time_days: true, minimum_order_quantity: true }),
  // Suppliers S-5: Add to catalogue's body (suppliers-plan.md §R1-3).
  'SupplierProduct.CreateSupplierProductInput': keysOf<CreateSupplierProductInput>()({ inventory_item_id: true, supplier_sku: true, unit_cost: true, lead_time_days: true, minimum_order_quantity: true }),
  // Customers C-1 (customers-plan.md Revision 1 R1-8): the customer read shape (no G-36 column is served or mirrored).
  Customer: keysOf<Customer>()({ id: true, code: true, name: true, country_code: true, currency_code: true, payment_terms_days: true, archived_at: true }),
  // Customers C-1: the read-only Contacts and Addresses sections' rows (the contact's email and phone, never the customer's).
  CustomerContact: keysOf<CustomerContact>()({ id: true, name: true, email: true, phone: true, is_primary: true }),
  CustomerAddress: keysOf<CustomerAddress>()({ id: true, kind: true, line: true, city: true, postal_code: true, country_code: true }),
  // Customers C-2a (customers-plan.md Revision 1 R1-8): the editor's merge-patch body (`name` mirrored, never sent in C-2a).
  'Customer.CreateCustomerInput': keysOf<CreateCustomerInput>()({ code: true, name: true, country_code: true, currency_code: true, payment_terms_days: true }),
  'Customer.UpdateCustomerInput.jsonMergePatch': keysOf<UpdateCustomerInput>()({ code: true, name: true, country_code: true, currency_code: true, payment_terms_days: true }),
  // Customers C-4a (customers-plan-c4c5.md Revision 1 R1-2): Add contact's body and Edit contact's merge-patch body.
  'CustomerContact.CreateCustomerContactInput': keysOf<CreateCustomerContactInput>()({ name: true, email: true, phone: true, is_primary: true }),
  'CustomerContact.UpdateCustomerContactInput.jsonMergePatch': keysOf<UpdateCustomerContactInput>()({ name: true, email: true, phone: true, is_primary: true }),
  // Customers C-5a (customers-plan-c4c5.md Revision 1 R1-4): Add address's body and Edit address's merge-patch body.
  'CustomerAddress.CreateCustomerAddressInput': keysOf<CreateCustomerAddressInput>()({ kind: true, line: true, city: true, postal_code: true, country_code: true }),
  'CustomerAddress.UpdateCustomerAddressInput.jsonMergePatch': keysOf<UpdateCustomerAddressInput>()({ kind: true, line: true, city: true, postal_code: true, country_code: true }),
  // Purchase orders PO-1 (purchase-orders-plan.md §3; Revision 10 R10-2): the order, its line, the line's inline item
  // reference and the two references the order carries; each later commit adds the input it first sends.
  PurchaseOrder: keysOf<PurchaseOrder>()({ id: true, order_number: true, status: true, supplier: true, warehouse: true, currency_code: true, total_amount: true, ordered_at: true, expected_at: true, created_by: true, archived_at: true, version: true }),
  PurchaseOrderLine: keysOf<PurchaseOrderLine>()({ id: true, line_number: true, inventory_item: true, quantity: true, quantity_received: true, quantity_outstanding: true, unit_cost: true, archived_at: true, unit_of_measure_code: true }),
  'PurchaseOrderLine.inventory_item': keysOf<PurchaseOrderItemReference>()({ id: true, sku: true, name: true }),
  // Purchase orders PO-5: Add line's body (the new line row sends the chosen item and the two fields as typed).
  'PurchaseOrderLine.CreatePurchaseOrderLineInput': keysOf<CreatePurchaseOrderLineInput>()({ inventory_item_id: true, quantity: true, unit_cost: true }),
  NamedReference: keysOf<NamedReference>()({ id: true, name: true }),
  // Purchase orders PO-3: Create purchase order's body (the page sends supplier, warehouse and the supplier's currency only).
  'PurchaseOrder.CreatePurchaseOrderInput': keysOf<CreatePurchaseOrderInput>()({ supplier_id: true, warehouse_id: true, currency_code: true, expected_at: true, lines: true }),
  // Purchase orders PO-4a: the draft header's merge-patch body (the editor sends the changed warehouse only).
  'PurchaseOrder.UpdatePurchaseOrderInput.jsonMergePatch': keysOf<UpdatePurchaseOrderInput>()({ supplier_id: true, warehouse_id: true, expected_at: true }),
  // Purchase orders PO-4b: a line's merge-patch body (a row sends its changed quantity and unit cost only).
  'PurchaseOrderLine.UpdatePurchaseOrderLineInput.jsonMergePatch': keysOf<UpdatePurchaseOrderLineInput>()({ quantity: true, unit_cost: true }),
  ActorReference: keysOf<ActorReference>()({ id: true, display_name: true }),
  // Purchase orders PO-7: Cancel order's body (the dialog sends the reason as typed, or nothing).
  'PurchaseOrder.CancelPurchaseOrderInput': keysOf<CancelPurchaseOrderInput>()({ reason: true }),
  'PurchaseOrder.ChangePurchaseOrderExpectedDateInput': keysOf<ChangePurchaseOrderExpectedDateInput>()({ expected_at: true, expected_version: true }),
  // Purchase orders PO-8: Approve's body (the dialog sends `expected_version`, BK-40; the expected date is shown there, never sent).
  'PurchaseOrder.ApprovePurchaseOrderInput': keysOf<ApprovePurchaseOrderInput>()({ expected_at: true, expected_version: true }),
  // Goods receipts GR-1: the receipt (register, receipt page, the order page's section) and its inline references.
  'GoodsReceipt.CreateGoodsReceiptInput': keysOf<CreateGoodsReceiptInput>()({ lines: true, received_at: true }),
  'GoodsReceipt.CreateGoodsReceiptInput.lines[]': keysOf<CreateGoodsReceiptLineInput>()({ purchase_order_line_id: true, quantity: true, storage_location_id: true }),
  GoodsReceipt: keysOf<GoodsReceipt>()({ id: true, receipt_number: true, received_at: true, purchase_order: true, received_by: true, lines: true }),
  'GoodsReceipt.purchase_order': keysOf<GoodsReceiptOrderReference>()({ id: true, order_number: true }),
  'GoodsReceipt.lines[]': keysOf<GoodsReceiptLine>()({ id: true, purchase_order_line: true, inventory_item: true, quantity: true, storage_location: true, unit_of_measure_code: true }),
  'GoodsReceipt.lines[].purchase_order_line': keysOf<GoodsReceiptOrderLineReference>()({ id: true, line_number: true }),
  'GoodsReceipt.lines[].inventory_item': keysOf<PurchaseOrderItemReference>()({ id: true, sku: true, name: true }),
  'GoodsReceipt.lines[].storage_location': keysOf<GoodsReceiptLocationReference>()({ id: true, code: true }),
  // Stock ST-1 (stock-plan.md §1.1): the movement and its two inline references (read only). The movement carries its item's
  // unit since BK-41; the item reference has none.
  StockMovement: keysOf<StockMovement>()({ id: true, quantity: true, occurred_at: true, reason: true, source_type: true, source_id: true, inventory_item: true, storage_location: true, unit_of_measure_code: true }),
  'StockMovement.inventory_item': keysOf<StockMovementItemReference>()({ id: true, sku: true, name: true }),
  'StockMovement.storage_location': keysOf<StockMovementLocationReference>()({ id: true, code: true }),
  // Stock ST-3a-1: Record count's body.
  'StockMovement.CreateStockAdjustmentInput': keysOf<CreateStockAdjustmentInput>()({ inventory_item_id: true, storage_location_id: true, counted_quantity: true, version: true, note: true }),
  'StockMovement.CreateStockTransferInput': keysOf<CreateStockTransferInput>()({ inventory_item_id: true, source_storage_location_id: true, destination_storage_location_id: true, quantity: true, note: true }),
  // Stock ST-2 (stock-st2-plan.md §7.6): the stock-on-hand row (served inline in its collection) and its four parts.
  StockLevel: keysOf<StockLevel>()({ id: true, inventory_item: true, storage_location: true, warehouse: true, qty_on_hand: true, unit_of_measure_code: true, version: true, place_status: true }),
  'StockLevel.inventory_item': keysOf<StockLevelItemReference>()({ id: true, sku: true, name: true }),
  'StockLevel.storage_location': keysOf<StockLevelLocationReference>()({ id: true, code: true }),
  'StockLevel.warehouse': keysOf<StockLevelWarehouseReference>()({ id: true, name: true }),
  'StockLevel.place_status': keysOf<StockLevelPlaceStatus>()({ quarantine: true, location_archived: true, warehouse_archived: true }),
  // Sales S-1a (sales-plan.md Revision 1c §1c-5 item 2): the queue row (served inline) and the pick list, with its line and bin.
  PickQueueEntry: keysOf<PickQueueEntry>()({ id: true, order_number: true, status: true, ordered_at: true, customer: true, warehouse: true }),
  PickList: keysOf<PickList>()({ id: true, order_number: true, status: true, customer: true, warehouse: true, ship_to_line: true, ship_to_city: true, ship_to_postal_code: true, ship_to_country_code: true, lines: true }),
  'PickList.lines[]': keysOf<PickListLine>()({ sales_order_line: true, inventory_item: true, quantity: true, quantity_fulfilled: true, quantity_outstanding: true, unit_of_measure_code: true, candidate_bins: true }),
  'PickList.lines[].candidate_bins[]': keysOf<PickListBin>()({ storage_location: true, qty_on_hand: true }),
  // Sales S-1b (sales-plan.md Revision 1c §1c-1 L-5): the Ship write's body, its row, and its 201 (top level).
  Fulfilment: keysOf<Fulfilment>()({ id: true, fulfilment_number: true, shipped_at: true, sales_order: true, shipped_by: true, lines: true, customer: true, warehouse: true }),
  'Fulfilment.CreateFulfilmentInput': keysOf<CreateFulfilmentInput>()({ lines: true, shipped_at: true }),
  'Fulfilment.CreateFulfilmentInput.lines[]': keysOf<CreateFulfilmentLineInput>()({ sales_order_line_id: true, quantity: true, storage_location_id: true }),
  // Shipments F-1a (f1-fe-lead-design.md D-8, test 10): the shipment's typed members and the register's collection. No money
  // on any of them; each line carries its item's unit (BK-49); the item reference has none.
  'Fulfilment.sales_order': keysOf<FulfilmentOrderReference>()({ id: true, order_number: true }),
  'Fulfilment.shipped_by': keysOf<SalesActorReference>()({ id: true, display_name: true }),
  'Fulfilment.lines[]': keysOf<FulfilmentLine>()({ id: true, sales_order_line: true, inventory_item: true, quantity: true, storage_location: true, unit_of_measure_code: true }),
  'Fulfilment.lines[].sales_order_line': keysOf<FulfilmentLine['sales_order_line']>()({ id: true, line_number: true }),
  'Fulfilment.lines[].inventory_item': keysOf<FulfilmentLine['inventory_item']>()({ id: true, sku: true, name: true }),
  'Fulfilment.lines[].storage_location': keysOf<FulfilmentLine['storage_location']>()({ id: true, code: true }),
  // BK-53: whom the shipment went to and where it left from.
  'Fulfilment.customer': keysOf<SalesCustomerReference>()({ id: true, code: true, name: true }),
  'Fulfilment.warehouse': keysOf<SalesNamedReference>()({ id: true, name: true }),
  FulfilmentCollection: keysOf<FulfilmentCollection>()({ items: true, next_cursor: true, previous_cursor: true, tenant_has_rows: true }),
  // Invoices F-2a test 3 (f2-fe-lead-design.md §9): the invoice, its nested members, the register's collection and the lines.
  Invoice: keysOf<Invoice>()({ id: true, invoice_number: true, status: true, total_amount: true, currency_code: true, issued_at: true, due_at: true, paid_at: true, paid_by: true, fulfilment: true, customer: true, amount_credited: true, amount_due: true, credited_in_full: true, payment_ever_reversed: true, version: true }),
  'Invoice.paid_by': keysOf<NonNullable<Invoice['paid_by']>>()({ id: true, display_name: true }),
  'Invoice.fulfilment': keysOf<InvoiceShipmentReference>()({ id: true, fulfilment_number: true }),
  'Invoice.customer': keysOf<Invoice['customer']>()({ id: true, code: true, name: true }),
  InvoiceCollection: keysOf<InvoiceCollection>()({ items: true, next_cursor: true, previous_cursor: true, tenant_has_rows: true }),
  InvoiceLineCollection: keysOf<InvoiceLineCollection>()({ items: true, next_cursor: true, previous_cursor: true, tenant_has_rows: true }),
  InvoiceLine: keysOf<InvoiceLine>()({ id: true, fulfilment_line: true, inventory_item: true, quantity_billed: true, unit_price: true, amount_billed: true, quantity_credited: true, amount_credited: true, unit_of_measure_code: true }),
  'InvoiceLine.fulfilment_line': keysOf<InvoiceShipmentLine>()({ id: true, sales_order_line: true, inventory_item: true, quantity: true }),
  'InvoiceLine.fulfilment_line.sales_order_line': keysOf<InvoiceShipmentLine['sales_order_line']>()({ id: true, line_number: true }),
  'InvoiceLine.fulfilment_line.inventory_item': keysOf<InvoiceShipmentLine['inventory_item']>()({ id: true, sku: true, name: true }),
  'InvoiceLine.inventory_item': keysOf<InvoiceLine['inventory_item']>()({ id: true, sku: true, name: true }),
  // Invoices F-2d (D-14, R-13): VoidInvoice's body — `reason` only, required.
  'Invoice.VoidInvoiceInput': keysOf<VoidInvoiceInput>()({ reason: true }),
  // Credit family F-3c test 31a (f3-fe-lead-design.md §9, D-16): the credit note, its nested members and the register's
  // collection. `return_decisions` (an adjustment line's, never rendered: F3-R1) is optional in the type.
  CreditNote: keysOf<CreditNote>()({ id: true, credit_note_number: true, reason: true, invoice: true, sales_return: true, currency_code: true, total_amount: true, issued_at: true, issued_by: true, lines: true, customer: true }),
  'CreditNote.invoice': keysOf<CreditNote['invoice']>()({ id: true, invoice_number: true }),
  'CreditNote.sales_return': keysOf<NonNullable<CreditNote['sales_return']>>()({ id: true, sales_return_number: true }),
  'CreditNote.issued_by': keysOf<CreditNote['issued_by']>()({ id: true, display_name: true }),
  'CreditNote.lines[]': keysOf<CreditNoteLine>()({ id: true, fulfilment_line: true, inventory_item: true, quantity: true, amount: true, unit_of_measure_code: true, return_decisions: true }),
  'CreditNote.lines[].fulfilment_line': keysOf<CreditNoteShipmentLine>()({ id: true, sales_order_line: true, inventory_item: true, quantity: true }),
  // BK-68: the customer on a credit note, and on a return below.
  'CreditNote.customer': keysOf<SalesCustomerReference>()({ id: true, code: true, name: true }),
  CreditNoteCollection: keysOf<CreditNoteCollection>()({ items: true, next_cursor: true, previous_cursor: true, tenant_has_rows: true }),
  // Credit family F-3d test 38 (f3-fe-lead-design.md R-6, FP-2): Issue credit note's body, every member required.
  'CreditNote.IssueCreditNoteInput': keysOf<IssueCreditNoteInput>()({ reason: true, sales_return_id: true, lines: true }),
  'CreditNote.IssueCreditNoteInput.lines[]': keysOf<IssueCreditNoteLineInput>()({ fulfilment_line_id: true, quantity: true }),
  // Credit without a return: the write's body; its lines have the same two members.
  'CreditNote.IssueAdjustmentCreditNoteInput': keysOf<IssueAdjustmentCreditNoteInput>()({ reason: true, lines: true, acknowledged_return_ids: true }),
  'CreditNote.IssueAdjustmentCreditNoteInput.lines[]': keysOf<IssueCreditNoteLineInput>()({ fulfilment_line_id: true, quantity: true }),
  // Sales S-2 (sales-plan.md §5.2): the order and its line, read by the list and the read-only order page.
  SalesOrder: keysOf<SalesOrder>()({ id: true, order_number: true, status: true, customer: true, warehouse: true, currency_code: true, total_amount: true, ordered_at: true, created_by: true, ship_to_line: true, ship_to_city: true, ship_to_postal_code: true, ship_to_country_code: true, archived_at: true, version: true }),
  // Sales S-3 (sales-plan.md §1.3 R16): Create sales order's body and its optional nested lines.
  'SalesOrder.CreateSalesOrderInput': keysOf<CreateSalesOrderInput>()({ customer_id: true, warehouse_id: true, ship_to_address_id: true, currency_code: true, lines: true }),
  'SalesOrder.CreateSalesOrderInput.lines[]': keysOf<CreateSalesOrderLineInput>()({ inventory_item_id: true, quantity: true, unit_price: true }),
  // Sales S-4a (s4a-fe-lead-confirms.md F-2 G-2): the draft header editor's merge-patch body (all three optional).
  'SalesOrder.UpdateSalesOrderInput.jsonMergePatch': keysOf<UpdateSalesOrderInput>()({ customer_id: true, ship_to_address_id: true, warehouse_id: true }),
  // Sales S-4b1 (s4b-fe-lead-confirms.md F-2 G-2): Add line's body (the nested create line's type, reused) and Save line's merge patch.
  'SalesOrderLine.CreateSalesOrderLineInput': keysOf<CreateSalesOrderLineInput>()({ inventory_item_id: true, quantity: true, unit_price: true }),
  'SalesOrderLine.UpdateSalesOrderLineInput.jsonMergePatch': keysOf<UpdateSalesOrderLineInput>()({ quantity: true, unit_price: true }),
  // BK-66: Confirm order's one optional field.
  'SalesOrder.ConfirmSalesOrderInput': keysOf<ConfirmSalesOrderInput>()({ expected_version: true }),
  // Sales S-5b (s5b-commit-red.md M-3): Cancel order's body, the purchasing CancelPurchaseOrderInput twin.
  'SalesOrder.CancelSalesOrderInput': keysOf<CancelSalesOrderInput>()({ reason: true }),
  // Invoices F-2c (R-13): Record payment's and Reverse payment's bodies (the web app sends `{}` or `{ reason }`, with `expected_version` when a version is served, BK-69; F-3e adds the ids).
  'Invoice.PayInvoiceInput': keysOf<PayInvoiceInput>()({ paid_at: true, acknowledged_return_ids: true, expected_version: true }),
  'Invoice.ReverseInvoicePaymentInput': keysOf<ReverseInvoicePaymentInput>()({ reason: true, expected_version: true }),
  // Credit family F-3a test 3 (f3-fe-lead-design.md §9, D-16): the return, its nested members, the register's collection and
  // the record write's body (typed now, sent from F-3b). The `invoice.view`-only members are optional in the type.
  SalesReturn: keysOf<SalesReturn>()({ id: true, sales_return_number: true, reason: true, returned_at: true, fulfilment: true, invoice: true, credit_target: true, deducts: true, credit_blocked_by_payment: true, adjustment_decision_owed: true, recorded_by: true, created_at: true, lines: true, customer: true }),
  'SalesReturn.fulfilment': keysOf<SalesReturn['fulfilment']>()({ id: true, fulfilment_number: true }),
  'SalesReturn.invoice': keysOf<NonNullable<SalesReturn['invoice']>>()({ id: true, invoice_number: true }),
  'SalesReturn.credit_target': keysOf<NonNullable<SalesReturn['credit_target']>>()({ id: true, invoice_number: true }),
  'SalesReturn.recorded_by': keysOf<SalesReturn['recorded_by']>()({ id: true, display_name: true }),
  'SalesReturn.lines[]': keysOf<SalesReturnLine>()({ id: true, fulfilment_line: true, inventory_item: true, quantity: true, storage_location: true, quantity_credited: true, unit_of_measure_code: true, quantity_creditable: true, quantity_covered_by_adjustment: true, adjustment_decisions: true, undecided_adjustments: true }),
  'SalesReturn.lines[].fulfilment_line': keysOf<SalesReturnShipmentLine>()({ id: true, sales_order_line: true, inventory_item: true, storage_location: true }),
  'SalesReturn.lines[].storage_location': keysOf<SalesReturnLine['storage_location']>()({ id: true, code: true }),
  // BK-70: the credits a line still has to be compared with, and the decisions recorded on it.
  'SalesReturn.lines[].undecided_adjustments[]': keysOf<UndecidedAdjustment>()({ id: true, credit_note: true, reason: true, shipped_from: true, quantity_at_most: true, quantity_at_least: true }),
  'SalesReturn.lines[].adjustment_decisions[]': keysOf<AdjustmentDecision>()({ id: true, credit_note: true, shipped_from: true, kind: true, quantity: true, reverses_decision_id: true, recorded_by: true, recorded_at: true }),
  'SalesReturn.customer': keysOf<SalesCustomerReference>()({ id: true, code: true, name: true }),
  SalesReturnCollection: keysOf<SalesReturnCollection>()({ items: true, next_cursor: true, previous_cursor: true, tenant_has_rows: true }),
  'SalesReturn.CreateSalesReturnInput': keysOf<CreateSalesReturnInput>()({ reason: true, returned_at: true, lines: true }),
  'SalesReturn.CreateSalesReturnInput.lines[]': keysOf<CreateSalesReturnLineInput>()({ fulfilment_line_id: true, quantity: true, storage_location_id: true }),
  // Return decisions: the write's body.
  'SalesReturn.CreateAdjustmentDecisionInput': keysOf<CreateAdjustmentDecisionInput>()({ kind: true, sales_return_line_id: true, credit_note_line_id: true, quantity: true, reverses_decision_id: true, acknowledged_return_ids: true }),
  // Overview O-1: the page's one number.
  ReorderSummary: keysOf<ReorderSummary>()({ items_below_reorder_point: true }),
  // Overview O-2: the list behind the number, its row (served inline) and the row's two references.
  ReorderSuggestionCollection: keysOf<ReorderSuggestionCollection>()({ items: true, next_cursor: true, previous_cursor: true, tenant_has_rows: true }),
  ReorderSuggestion: keysOf<ReorderSuggestion>()({ id: true, inventory_item: true, unit_of_measure_code: true, qty_on_hand_total: true, qty_on_order: true, reorder_point: true, reorder_quantity: true, suggested_quantity: true, preferred_supplier: true, lead_time_days: true, unit_cost: true, currency_code: true }),
  'ReorderSuggestion.inventory_item': keysOf<ReorderSuggestionItem>()({ id: true, sku: true, name: true }),
  'ReorderSuggestion.preferred_supplier': keysOf<ReorderSuggestionSupplier>()({ id: true, name: true }),
  // Workspace settings: the display name the top bar shows, the sign-in name and the default currency.
  Settings: keysOf<Settings>()({ display_name: true, workspace: true, default_currency_code: true }),
  'Settings.UpdateSettingsInput.jsonMergePatch': keysOf<UpdateSettingsInput>()({ display_name: true }),
  // Audit log: one row, and the person on it.
  AuditLogEntry: keysOf<AuditLogEntry>()({ id: true, occurred_at: true, event_type: true, actor: true, actor_label: true, subject_type: true, subject_id: true, metadata: true, ip_address: true }),
  'AuditLogEntry.actor': keysOf<AuditLogActor>()({ id: true, display_name: true }),
  // A record's History: one row (no details and no address are served), and the person on it.
  AuditRecord: keysOf<AuditRecord>()({ id: true, occurred_at: true, event_type: true, actor: true, actor_label: true, subject_type: true, subject_id: true, expected_date_change: true, note: true }),
  'AuditRecord.actor': keysOf<AuditLogActor>()({ id: true, display_name: true }),
  'AuditRecord.expected_date_change': keysOf<ExpectedDateChange>()({ old_expected_at: true, new_expected_at: true }),
  // Sales S-2c (BK-48): the customer on an order, a pick list and a queue row is `{id, code, name}`; the warehouse stays
  // `{id, name}` (`SalesNamedReference`, BK-48 N-5), so only the customer reference is checked here.
  'SalesOrder.customer': keysOf<SalesCustomerReference>()({ id: true, code: true, name: true }),
  'PickList.customer': keysOf<SalesCustomerReference>()({ id: true, code: true, name: true }),
  'PickQueueEntry.customer': keysOf<SalesCustomerReference>()({ id: true, code: true, name: true }),
  // Ask: an answer, its parts, the rows of the four lookups, a question's body and the topics.
  Assistant: keysOf<Assistant>()({ parts: true }),
  'Assistant.parts[]': keysOf<AssistantPart>()({ outcome: true, topic: true, answer: true, read_as: true, note: true, total: true, cut_off: true, link: true, items_to_reorder: true, item_stock: true, purchases_on_the_way: true, sales_to_ship: true }),
  'Assistant.parts[].items_to_reorder[]': keysOf<AskReorderRow>()({ sku: true, item_name: true, unit_of_measure_code: true, qty_on_hand_total: true, qty_on_order: true, reorder_point: true, reorder_quantity: true, suggested_quantity: true, preferred_supplier: true, lead_time_days: true }),
  'Assistant.parts[].item_stock[]': keysOf<AskStockRow>()({ sku: true, item_name: true, unit_of_measure_code: true, warehouse: true, qty_on_hand: true }),
  'Assistant.parts[].purchases_on_the_way[]': keysOf<AskPurchaseRow>()({ order_number: true, status: true, supplier: true, warehouse: true, ordered_day: true, expected_day: true, days_late: true, sku: true, item_name: true, quantity_outstanding: true, unit_of_measure_code: true }),
  'Assistant.parts[].sales_to_ship[]': keysOf<AskSalesRow>()({ order_number: true, status: true, customer_code: true, customer: true, warehouse: true, sku: true, item_name: true, quantity_outstanding: true, unit_of_measure_code: true }),
  'Assistant.AskAssistantInput': keysOf<AskAssistantInput>()({ question: true }),
  AssistantTopics: keysOf<AssistantTopics>()({ topics: true }),
  SalesOrderLine: keysOf<SalesOrderLine>()({ id: true, line_number: true, inventory_item: true, quantity: true, quantity_fulfilled: true, quantity_outstanding: true, unit_price: true, unit_of_measure_code: true, archived_at: true }),
};

describe('C-1 — wire parity of the hand-written lib/api types', () => {
  it('the generated surface mirrors exactly the types this test checks', () => {
    expect([...mirroredSchemas()].sort()).toEqual(Object.keys(MIRRORED).sort());
  });

  it.each(Object.keys(MIRRORED))('%s has exactly the served property names', (name) => {
    expect(MIRRORED[name]).toEqual(wireFields(name));
  });

  it('an unknown name is an error, not an empty list', () => {
    expect(() => wireFields('NoSuchSchema')).toThrow(/NoSuchSchema/);
  });
});

// fe-mergeback-red.md L-4: `Permission.margin_side` is typed as a literal union, not `string` + `wireEnum()` (the LANDED note
// prescribed the union). The literal below is a `Record<union, true>`, so typecheck fails when the union gains or loses a
// member the literal does not list, and this test fails when the served enum and the union disagree. The tag's sentence map
// (`MARGIN_TAGS`) is held to the same served values in test/permissions/PermissionChecklist.test.tsx.
const MARGIN_SIDES: Record<Permission['margin_side'], true> = { cost: true, sale: true, none: true };

describe('C-1 — the literal unions of the hand-written lib/api types equal the served enums', () => {
  it('Permission.margin_side has exactly the served values', () => {
    expect(Object.keys(MARGIN_SIDES).sort()).toEqual(wireEnum('Permission', 'margin_side').sort());
  });

  // Ask. A topic or a link the server gains later turns this red on purpose: someone decides whether the panel shows its rows and
  // gives it words. Until then the panel shows it as sentences, which test/ask/results.test.ts holds.
  it('a part of an answer: its outcomes, topics and links are exactly the served values, and every topic can be offered', () => {
    const outcomes: Record<AskOutcome, true> = { answered: true, nothing_found: true, not_allowed: true, not_covered: true, unclear: true };
    const topics: Record<AskTopic, true> = { items_to_reorder: true, item_stock: true, purchases_on_the_way: true, sales_to_ship: true };
    const links: Record<AskLink, true> = { overview: true, stock: true, items: true, purchase_orders: true, sales_orders: true, pick_queue: true };
    expect(Object.keys(outcomes).sort()).toEqual(wireEnum('Assistant.parts[]', 'outcome').sort());
    expect(Object.keys(topics).sort()).toEqual(wireEnum('Assistant.parts[]', 'topic').sort());
    expect(Object.keys(links).sort()).toEqual(wireEnum('Assistant.parts[]', 'link').sort());
    const offered = readInputs().openapi.components.schemas.AssistantTopics.properties.topics.items.enum as string[];
    expect([...offered].sort()).toEqual(Object.keys(topics).sort());
  });
});

// BK-51 + BK-37 (`3e335ce`): the served `status` of `SalesOrder`, `PickList` and `PurchaseOrder` is an enum. The two status
// label maps are hand-written mirrors of it (purchase-orders-plan.md R-1, "until BK-37"): each map's keys equal its served
// enum, and every served pick-list status has a sales label. The maps' raw-value fallback stays for a value added later.
describe('C-1 — the status label maps cover exactly the served status enums', () => {
  it('SALES_STATUS has exactly the served SalesOrder statuses', () => {
    expect(Object.keys(SALES_STATUS).sort()).toEqual(wireEnum('SalesOrder', 'status').sort());
  });

  it('every served PickList status has a SALES_STATUS label', () => {
    for (const s of wireEnum('PickList', 'status')) expect(Object.keys(SALES_STATUS), s).toContain(s);
  });

  it("every status of a purchase in Ask's answer has a PURCHASE_ORDER_STATUS label", () => {
    for (const st of wireEnum('Assistant.parts[].purchases_on_the_way[]', 'status')) expect(Object.keys(PURCHASE_ORDER_STATUS), st).toContain(st);
  });

  it("every status of a sale in Ask's answer has a SALES_STATUS label", () => {
    for (const st of wireEnum('Assistant.parts[].sales_to_ship[]', 'status')) expect(Object.keys(SALES_STATUS), st).toContain(st);
  });

  it('PURCHASE_ORDER_STATUS has exactly the served PurchaseOrder statuses', () => {
    expect(Object.keys(PURCHASE_ORDER_STATUS).sort()).toEqual(wireEnum('PurchaseOrder', 'status').sort());
  });
});

// Credit family F-3b (AC-4, R17-3 (d)): the Record return page's bin walk keeps narrow cuts of two served shapes. Each kept name
// must be a served property of its source (a rename on the wire turns this red), and the cut keeps nothing else.
describe('C-1 — the narrow cuts of the Record return page', () => {
  it('ReturnWarehouse ⊂ Warehouse and ReturnBin ⊂ StorageLocation, exactly the names kept', () => {
    const warehouse = keysOf<ReturnWarehouse>()({ id: true, name: true });
    const bin = keysOf<ReturnBin>()({ id: true, code: true, kind: true });
    expect(warehouse).toEqual(['id', 'name']);
    expect(bin).toEqual(['code', 'id', 'kind']);
    for (const k of warehouse) expect(wireFields('Warehouse'), k).toContain(k);
    for (const k of bin) expect(wireFields('StorageLocation'), k).toContain(k);
  });
});
