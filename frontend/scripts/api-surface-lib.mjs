// The web app's view of the API (b3b-design.md §4; b4-architecture.md Revision 5 A-7). The two committed files under
// ../contracts/ are the only source: openapi.json (the served spec) and api-surface.json (gates, Idempotency-Key, bulk).
// This module turns them into two generated TypeScript modules:
//   src/generated/api-surface.server.ts  OPERATIONS (every operation, /auth/* included), PROXY_ALLOWLIST, SOURCE_SHA256
//   src/generated/api-surface.client.ts  CLIENT_OPERATIONS (only the wired ones), BULK, BULK_MAX_IDS, EXPORTS (each list a
//                                        file can be made from), WIRE_FIELDS, WIRE_ENUMS (Revision 7 A-21, §2 step 4.5)
// Pure functions only, so the drift test can call them without touching the disk. Everything that depends on the
// contract's key names or on API Platform's schema names lives here and nowhere else (b3b §4 items 1–5).
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FRONTEND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CONTRACTS_DIR = path.resolve(FRONTEND_DIR, '../contracts');
export const SERVER_PATH = path.join(FRONTEND_DIR, 'src/generated/api-surface.server.ts');
export const CLIENT_PATH = path.join(FRONTEND_DIR, 'src/generated/api-surface.client.ts');
export const CLIENT_OPS_PATH = path.join(FRONTEND_DIR, 'scripts/api-surface.client-ops.json');

const INPUTS = ['openapi.json', 'api-surface.json'];
const METHODS = ['get', 'post', 'put', 'patch', 'delete'];
const API_PREFIX = '/api/v1/';
const AUTH_PREFIX = '/api/v1/auth/';

/**
 * Operations a named BFF handler owns. The proxy must not reach them, or it would bypass the handler (today:
 * ChangePassword, whose handler deletes the session cookie; final RED L-7).
 */
const HANDLER_OWNED = ['ChangePassword'];

/**
 * Resources the server can export and this web app doesn't offer, so the browser never learns their names:
 * - `stock_level`: stock on hand offers no file here;
 * - `permission`: the permission list has no page of its own.
 */
const NOT_EXPORTED = ['permission', 'stock_level'];

/**
 * The hand-written lib/api types the C-1 parity test checks, and where each one's served schema sits in openapi.json.
 * A path is a list of keys from `components.schemas`; inline schemas (no component) are reached through their list.
 */
const MIRRORED = {
  User: ['User'],
  // People, Edit person (rename only): the person editor's merge-patch body; only `display_name` is ever sent.
  'User.UpdateUserInput.jsonMergePatch': ['User.UpdateUserInput.jsonMergePatch'],
  // People, Add person: the create's body; exactly `email` and `display_name` are sent.
  'User.CreateUserInput': ['User.CreateUserInput'],
  RoleReference: ['RoleReference'],
  'User.roles[]': ['User', 'properties', 'roles', 'items'],
  Role: ['Role'],
  // New role: the create's body.
  'Role.CreateRoleInput': ['Role.CreateRoleInput'],
  // Roles: Save details' body (and the permission boxes', which sends its one member alone).
  'Role.UpdateRoleInput.jsonMergePatch': ['Role.UpdateRoleInput.jsonMergePatch'],
  RoleGrantProposal: ['RoleGrantProposal'],
  UserDisplayReference: ['UserDisplayReference'],
  Permission: ['PermissionCollection', 'properties', 'items', 'items'],
  SodRowRef: ['PermissionCollection', 'properties', 'items', 'items', 'properties', 'sod_rows', 'items'],
  OfferedRole: ['OfferedRoleCollection', 'properties', 'items', 'items'],
  RoleConflict: ['OfferedRoleCollection', 'properties', 'items', 'items', 'properties', 'conflicts_with', 'items'],
  Collection: ['RoleCollection'],
  Warehouse: ['Warehouse'],
  'Warehouse.CreateWarehouseInput': ['Warehouse.CreateWarehouseInput'],
  'Warehouse.UpdateWarehouseInput.jsonMergePatch': ['Warehouse.UpdateWarehouseInput.jsonMergePatch'],
  StorageLocation: ['StorageLocation'],
  'StorageLocation.CreateStorageLocationInput': ['StorageLocation.CreateStorageLocationInput'],
  'StorageLocation.UpdateStorageLocationInput.jsonMergePatch': ['StorageLocation.UpdateStorageLocationInput.jsonMergePatch'],
  Item: ['Item'],
  SupplierReference: ['SupplierReference'],
  'Item.CreateItemInput': ['Item.CreateItemInput'],
  'Item.UpdateItemInput.jsonMergePatch': ['Item.UpdateItemInput.jsonMergePatch'],
  Customer: ['Customer'],
  CustomerContact: ['CustomerContact'],
  CustomerAddress: ['CustomerAddress'],
  // Customers C-2a: the editor's merge-patch body.
  'Customer.UpdateCustomerInput.jsonMergePatch': ['Customer.UpdateCustomerInput.jsonMergePatch'],
  // Customers C-3: New customer's body.
  'Customer.CreateCustomerInput': ['Customer.CreateCustomerInput'],
  // Customers C-4a: Add contact's body and Edit contact's merge-patch body.
  'CustomerContact.CreateCustomerContactInput': ['CustomerContact.CreateCustomerContactInput'],
  'CustomerContact.UpdateCustomerContactInput.jsonMergePatch': ['CustomerContact.UpdateCustomerContactInput.jsonMergePatch'],
  // Customers C-5a: Add address's body and Edit address's merge-patch body.
  'CustomerAddress.CreateCustomerAddressInput': ['CustomerAddress.CreateCustomerAddressInput'],
  'CustomerAddress.UpdateCustomerAddressInput.jsonMergePatch': ['CustomerAddress.UpdateCustomerAddressInput.jsonMergePatch'],
  Supplier: ['Supplier'],
  'Supplier.CreateSupplierInput': ['Supplier.CreateSupplierInput'],
  'Supplier.UpdateSupplierInput.jsonMergePatch': ['Supplier.UpdateSupplierInput.jsonMergePatch'],
  SupplierProduct: ['SupplierProduct'],
  SupplierItemReference: ['SupplierItemReference'],
  'SupplierProduct.UpdateSupplierProductInput.jsonMergePatch': ['SupplierProduct.UpdateSupplierProductInput.jsonMergePatch'],
  'SupplierProduct.CreateSupplierProductInput': ['SupplierProduct.CreateSupplierProductInput'],
  PurchaseOrder: ['PurchaseOrder'],
  'PurchaseOrder.CreatePurchaseOrderInput': ['PurchaseOrder.CreatePurchaseOrderInput'],
  'PurchaseOrder.UpdatePurchaseOrderInput.jsonMergePatch': ['PurchaseOrder.UpdatePurchaseOrderInput.jsonMergePatch'],
  'PurchaseOrderLine.UpdatePurchaseOrderLineInput.jsonMergePatch': ['PurchaseOrderLine.UpdatePurchaseOrderLineInput.jsonMergePatch'],
  'PurchaseOrder.CancelPurchaseOrderInput': ['PurchaseOrder.CancelPurchaseOrderInput'],
  'PurchaseOrder.ChangePurchaseOrderExpectedDateInput': ['PurchaseOrder.ChangePurchaseOrderExpectedDateInput'],
  'PurchaseOrder.ApprovePurchaseOrderInput': ['PurchaseOrder.ApprovePurchaseOrderInput'],
  PurchaseOrderLine: ['PurchaseOrderLine'],
  'PurchaseOrderLine.CreatePurchaseOrderLineInput': ['PurchaseOrderLine.CreatePurchaseOrderLineInput'],
  'PurchaseOrderLine.inventory_item': ['PurchaseOrderLine', 'properties', 'inventory_item'],
  NamedReference: ['NamedReference'],
  ActorReference: ['ActorReference'],
  GoodsReceipt: ['GoodsReceipt'],
  'GoodsReceipt.CreateGoodsReceiptInput': ['GoodsReceipt.CreateGoodsReceiptInput'],
  'GoodsReceipt.CreateGoodsReceiptInput.lines[]': ['GoodsReceipt.CreateGoodsReceiptInput', 'properties', 'lines', 'items'],
  'GoodsReceipt.purchase_order': ['GoodsReceipt', 'properties', 'purchase_order'],
  'GoodsReceipt.lines[]': ['GoodsReceipt', 'properties', 'lines', 'items'],
  'GoodsReceipt.lines[].purchase_order_line': ['GoodsReceipt', 'properties', 'lines', 'items', 'properties', 'purchase_order_line'],
  'GoodsReceipt.lines[].inventory_item': ['GoodsReceipt', 'properties', 'lines', 'items', 'properties', 'inventory_item'],
  'GoodsReceipt.lines[].storage_location': ['GoodsReceipt', 'properties', 'lines', 'items', 'properties', 'storage_location'],
  StockMovement: ['StockMovement'],
  'StockMovement.inventory_item': ['StockMovement', 'properties', 'inventory_item'],
  'StockMovement.storage_location': ['StockMovement', 'properties', 'storage_location'],
  // Stock ST-3a-1: Record count's body.
  'StockMovement.CreateStockAdjustmentInput': ['StockMovement.CreateStockAdjustmentInput'],
  // Stock ST-3c-1: Move's body.
  'StockMovement.CreateStockTransferInput': ['StockMovement.CreateStockTransferInput'],
  // Stock ST-2: the stock-on-hand row is served inline in its collection (no top-level schema of its own).
  StockLevel: ['StockLevelCollection', 'properties', 'items', 'items'],
  'StockLevel.inventory_item': ['StockLevelCollection', 'properties', 'items', 'items', 'properties', 'inventory_item'],
  'StockLevel.storage_location': ['StockLevelCollection', 'properties', 'items', 'items', 'properties', 'storage_location'],
  'StockLevel.warehouse': ['StockLevelCollection', 'properties', 'items', 'items', 'properties', 'warehouse'],
  'StockLevel.place_status': ['StockLevelCollection', 'properties', 'items', 'items', 'properties', 'place_status'],
  // Sales S-1a (sales-plan.md Revision 1c §1c-5 item 2): the queue row, served inline in its collection, and the pick list.
  PickQueueEntry: ['PickQueueEntryCollection', 'properties', 'items', 'items'],
  PickList: ['PickList'],
  'PickList.lines[]': ['PickList', 'properties', 'lines', 'items'],
  'PickList.lines[].candidate_bins[]': ['PickList', 'properties', 'lines', 'items', 'properties', 'candidate_bins', 'items'],
  // Sales S-1b (sales-plan.md Revision 1c §1c-1 L-5): the Ship write's body and its 201.
  Fulfilment: ['Fulfilment'],
  'Fulfilment.CreateFulfilmentInput': ['Fulfilment.CreateFulfilmentInput'],
  'Fulfilment.CreateFulfilmentInput.lines[]': ['Fulfilment.CreateFulfilmentInput', 'properties', 'lines', 'items'],
  // Shipments F-1a (f1-fe-lead-design.md D-8): the shipment's nested members, read by the register and the shipment page,
  // and the register's collection (ListFulfilments).
  'Fulfilment.sales_order': ['Fulfilment', 'properties', 'sales_order'],
  'Fulfilment.shipped_by': ['Fulfilment', 'properties', 'shipped_by'],
  'Fulfilment.lines[]': ['Fulfilment', 'properties', 'lines', 'items'],
  'Fulfilment.lines[].sales_order_line': ['Fulfilment', 'properties', 'lines', 'items', 'properties', 'sales_order_line'],
  'Fulfilment.lines[].inventory_item': ['Fulfilment', 'properties', 'lines', 'items', 'properties', 'inventory_item'],
  'Fulfilment.lines[].storage_location': ['Fulfilment', 'properties', 'lines', 'items', 'properties', 'storage_location'],
  // BK-53: whom the shipment went to and where it left from.
  'Fulfilment.customer': ['Fulfilment', 'properties', 'customer'],
  'Fulfilment.warehouse': ['Fulfilment', 'properties', 'warehouse'],
  FulfilmentCollection: ['FulfilmentCollection'],
  // Invoices F-2a (f2-fe-lead-design.md D-14): the invoice (GetInvoice; ListInvoices' item) and its nested members, the
  // register's collection, and the invoice page's lines (ListInvoiceLines' collection, its item and the item's members).
  Invoice: ['Invoice'],
  'Invoice.paid_by': ['Invoice', 'properties', 'paid_by'],
  'Invoice.fulfilment': ['Invoice', 'properties', 'fulfilment'],
  'Invoice.customer': ['Invoice', 'properties', 'customer'],
  InvoiceCollection: ['InvoiceCollection'],
  InvoiceLineCollection: ['InvoiceLineCollection'],
  InvoiceLine: ['InvoiceLineCollection', 'properties', 'items', 'items'],
  'InvoiceLine.fulfilment_line': ['InvoiceLineCollection', 'properties', 'items', 'items', 'properties', 'fulfilment_line'],
  'InvoiceLine.fulfilment_line.sales_order_line': ['InvoiceLineCollection', 'properties', 'items', 'items', 'properties', 'fulfilment_line', 'properties', 'sales_order_line'],
  'InvoiceLine.fulfilment_line.inventory_item': ['InvoiceLineCollection', 'properties', 'items', 'items', 'properties', 'fulfilment_line', 'properties', 'inventory_item'],
  'InvoiceLine.inventory_item': ['InvoiceLineCollection', 'properties', 'items', 'items', 'properties', 'inventory_item'],
  // Invoices F-2c: Record payment's body (PayInvoice; the app sends `{}`) and Reverse payment's (ReverseInvoicePayment).
  'Invoice.PayInvoiceInput': ['Invoice.PayInvoiceInput'],
  'Invoice.ReverseInvoicePaymentInput': ['Invoice.ReverseInvoicePaymentInput'],
  // Credit family F-3a (f3-fe-lead-design.md D-16): the return (GetSalesReturn; ListSalesReturns' item), its nested members,
  // the register's collection, and the record write's body (sent from F-3b).
  SalesReturn: ['SalesReturn'],
  'SalesReturn.fulfilment': ['SalesReturn', 'properties', 'fulfilment'],
  'SalesReturn.invoice': ['SalesReturn', 'properties', 'invoice'],
  'SalesReturn.credit_target': ['SalesReturn', 'properties', 'credit_target'],
  'SalesReturn.recorded_by': ['SalesReturn', 'properties', 'recorded_by'],
  'SalesReturn.lines[]': ['SalesReturn', 'properties', 'lines', 'items'],
  'SalesReturn.lines[].fulfilment_line': ['SalesReturn', 'properties', 'lines', 'items', 'properties', 'fulfilment_line'],
  'SalesReturn.lines[].storage_location': ['SalesReturn', 'properties', 'lines', 'items', 'properties', 'storage_location'],
  // BK-70: the credits a line still has to be compared with, and the decisions recorded on it.
  'SalesReturn.lines[].undecided_adjustments[]': ['SalesReturn', 'properties', 'lines', 'items', 'properties', 'undecided_adjustments', 'items'],
  'SalesReturn.lines[].adjustment_decisions[]': ['SalesReturn', 'properties', 'lines', 'items', 'properties', 'adjustment_decisions', 'items'],
  // BK-68: the customer on a return, and on a credit note below.
  'SalesReturn.customer': ['SalesReturn', 'properties', 'customer'],
  SalesReturnCollection: ['SalesReturnCollection'],
  'SalesReturn.CreateSalesReturnInput': ['SalesReturn.CreateSalesReturnInput'],
  'SalesReturn.CreateSalesReturnInput.lines[]': ['SalesReturn.CreateSalesReturnInput', 'properties', 'lines', 'items'],
  // Deciding whether goods that came back are units already credited: the write's body.
  'SalesReturn.CreateAdjustmentDecisionInput': ['SalesReturn.CreateAdjustmentDecisionInput'],
  // Credit family F-3d (R-6, FP-2): Issue credit note's body.
  'CreditNote.IssueCreditNoteInput': ['CreditNote.IssueCreditNoteInput'],
  'CreditNote.IssueCreditNoteInput.lines[]': ['CreditNote.IssueCreditNoteInput', 'properties', 'lines', 'items'],
  // Credit without a return: the write's body.
  'CreditNote.IssueAdjustmentCreditNoteInput': ['CreditNote.IssueAdjustmentCreditNoteInput'],
  'CreditNote.IssueAdjustmentCreditNoteInput.lines[]': ['CreditNote.IssueAdjustmentCreditNoteInput', 'properties', 'lines', 'items'],
  // Invoices F-2d (D-14, R-13): VoidInvoice's body.
  'Invoice.VoidInvoiceInput': ['Invoice.VoidInvoiceInput'],
  // Credit family F-3c (f3-fe-lead-design.md D-16): the credit note (GetCreditNote; ListCreditNotes' item), its nested members
  // and the register's collection. The write's body (IssueCreditNote) comes with F-3d.
  CreditNote: ['CreditNote'],
  'CreditNote.invoice': ['CreditNote', 'properties', 'invoice'],
  'CreditNote.sales_return': ['CreditNote', 'properties', 'sales_return'],
  'CreditNote.issued_by': ['CreditNote', 'properties', 'issued_by'],
  'CreditNote.lines[]': ['CreditNote', 'properties', 'lines', 'items'],
  'CreditNote.lines[].fulfilment_line': ['CreditNote', 'properties', 'lines', 'items', 'properties', 'fulfilment_line'],
  'CreditNote.customer': ['CreditNote', 'properties', 'customer'],
  CreditNoteCollection: ['CreditNoteCollection'],
  // Sales S-2 (sales-plan.md §5.2): the order (GetSalesOrder; ListSalesOrders' item) and its line (ListSalesOrderLines' item).
  SalesOrder: ['SalesOrder'],
  // Sales S-3 (sales-plan.md §1.3 R16): the create write's body and its optional nested lines (never sent by the app).
  'SalesOrder.CreateSalesOrderInput': ['SalesOrder.CreateSalesOrderInput'],
  'SalesOrder.CreateSalesOrderInput.lines[]': ['SalesOrder.CreateSalesOrderInput', 'properties', 'lines', 'items'],
  // Sales S-4a: the draft order header editor's merge-patch body (UpdateSalesOrder).
  'SalesOrder.UpdateSalesOrderInput.jsonMergePatch': ['SalesOrder.UpdateSalesOrderInput.jsonMergePatch'],
  // Sales S-4b1: Add line's body (CreateSalesOrderLine) and Save line's merge-patch body (UpdateSalesOrderLine).
  'SalesOrderLine.CreateSalesOrderLineInput': ['SalesOrderLine.CreateSalesOrderLineInput'],
  'SalesOrderLine.UpdateSalesOrderLineInput.jsonMergePatch': ['SalesOrderLine.UpdateSalesOrderLineInput.jsonMergePatch'],
  // BK-66: Confirm order's body.
  'SalesOrder.ConfirmSalesOrderInput': ['SalesOrder.ConfirmSalesOrderInput'],
  // Sales S-5b: Cancel order's body (CancelSalesOrder; the purchasing CancelPurchaseOrderInput twin).
  'SalesOrder.CancelSalesOrderInput': ['SalesOrder.CancelSalesOrderInput'],
  SalesOrderLine: ['SalesOrderLine'],
  // Sales S-2c (BK-48): the customer reference `{id, code, name}` on the order, the pick list and the queue row.
  'SalesOrder.customer': ['SalesOrder', 'properties', 'customer'],
  'PickList.customer': ['PickList', 'properties', 'customer'],
  'PickQueueEntry.customer': ['PickQueueEntryCollection', 'properties', 'items', 'items', 'properties', 'customer'],
  // Overview O-1: the page's one number.
  ReorderSummary: ['ReorderSummary'],
  // Overview O-2: the list behind the number (ListReorderSuggestions), its row, served inline, and the row's two references.
  ReorderSuggestionCollection: ['ReorderSuggestionCollection'],
  ReorderSuggestion: ['ReorderSuggestionCollection', 'properties', 'items', 'items'],
  'ReorderSuggestion.inventory_item': ['ReorderSuggestionCollection', 'properties', 'items', 'items', 'properties', 'inventory_item'],
  'ReorderSuggestion.preferred_supplier': ['ReorderSuggestionCollection', 'properties', 'items', 'items', 'properties', 'preferred_supplier'],
  // Workspace settings: the display name the top bar shows, the sign-in name and the default currency.
  Settings: ['Settings'],
  'Settings.UpdateSettingsInput.jsonMergePatch': ['Settings.UpdateSettingsInput.jsonMergePatch'],
  // Audit log: one row, and the person on it.
  AuditLogEntry: ['AuditLogEntryCollection', 'properties', 'items', 'items'],
  'AuditLogEntry.actor': ['AuditLogEntryCollection', 'properties', 'items', 'items', 'properties', 'actor'],
  // A record's History: one row, and the person on it.
  AuditRecord: ['AuditRecordCollection', 'properties', 'items', 'items'],
  'AuditRecord.actor': ['AuditRecordCollection', 'properties', 'items', 'items', 'properties', 'actor'],
  'AuditRecord.expected_date_change': ['AuditRecordCollection', 'properties', 'items', 'items', 'properties', 'expected_date_change'],
  // Ask: an answer's parts, the rows of its four lookups, a question's body, and what a person can ask about.
  Assistant: ['Assistant'],
  'Assistant.parts[]': ['Assistant', 'properties', 'parts', 'items'],
  'Assistant.parts[].items_to_reorder[]': ['Assistant', 'properties', 'parts', 'items', 'properties', 'items_to_reorder', 'items'],
  'Assistant.parts[].item_stock[]': ['Assistant', 'properties', 'parts', 'items', 'properties', 'item_stock', 'items'],
  'Assistant.parts[].purchases_on_the_way[]': ['Assistant', 'properties', 'parts', 'items', 'properties', 'purchases_on_the_way', 'items'],
  'Assistant.parts[].sales_to_ship[]': ['Assistant', 'properties', 'parts', 'items', 'properties', 'sales_to_ship', 'items'],
  'Assistant.AskAssistantInput': ['Assistant.AskAssistantInput'],
  AssistantTopics: ['AssistantTopics'],
};

const BANNER =
  'GENERATED from ../contracts/ by scripts/build-api-surface.mjs. Do not edit by hand: run `npm run surface`. `npm run surface:check` (part of `npm run check`) fails on any difference.';

/** Reads both inputs and the wired-operation list. A missing input throws: there is never an empty surface. */
export function readInputs(dir = CONTRACTS_DIR, clientOpsPath = CLIENT_OPS_PATH) {
  for (const name of INPUTS) {
    if (!existsSync(path.join(dir, name))) throw new Error(`contracts input missing: ${path.join(dir, name)}`);
  }
  const raw = Object.fromEntries(INPUTS.map((name) => [name, readFileSync(path.join(dir, name))]));
  return {
    openapi: JSON.parse(raw['openapi.json'].toString('utf8')),
    surface: JSON.parse(raw['api-surface.json'].toString('utf8')),
    sha256: Object.fromEntries(INPUTS.map((name) => [name, createHash('sha256').update(raw[name]).digest('hex')])),
    clientOps: JSON.parse(readFileSync(clientOpsPath, 'utf8')),
  };
}

const sortedKeys = (o) => Object.keys(o).sort();

/** The media type of an operation's file answer: its one 2xx content type when that isn't JSON; undefined otherwise. */
function producesOf(id, op) {
  const types = new Set(
    Object.entries(op.responses ?? {})
      .filter(([status]) => /^2\d\d$/.test(status))
      .flatMap(([, r]) => Object.keys(r.content ?? {})),
  );
  const files = [...types].filter((t) => !/^application\/(.+\+)?json$/.test(t));
  if (files.length === 0) return undefined;
  if (types.size !== 1) throw new Error(`${id}: a file answer must have exactly one content type, got ${[...types].join(', ')}`);
  return files[0];
}

function operationsOf(openapi, surface) {
  const ops = {};
  for (const template of sortedKeys(openapi.paths)) {
    if (!template.startsWith(API_PREFIX)) throw new Error(`template outside ${API_PREFIX}: ${template}`);
    for (const method of METHODS) {
      const op = openapi.paths[template][method];
      if (!op) continue;
      const id = op.operationId;
      if (!id) throw new Error(`no operationId: ${method} ${template}`);
      if (ops[id]) throw new Error(`duplicate operationId: ${id}`);
      const facts = surface.operations[id];
      if (!facts) throw new Error(`api-surface.json has no entry for ${id}`);
      const pathParams = [...template.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]);
      for (const p of pathParams) {
        if (!surface.pathParameters.names.includes(p)) throw new Error(`${id}: path parameter ${p} is not a declared name`);
      }
      const permission = facts.permission.kind === 'all_of' ? { kind: 'all_of', codes: [...facts.permission.codes] } : { kind: facts.permission.kind };
      const produces = producesOf(id, op);
      ops[id] = { method: method.toUpperCase(), template, pathParams, idempotencyKeyRequired: facts.idempotency_key_required === true, permission, ...(produces === undefined ? {} : { produces }) };
    }
  }
  const missing = sortedKeys(surface.operations).filter((id) => !ops[id]);
  if (missing.length) throw new Error(`api-surface.json names operations the spec does not: ${missing.join(', ')}`);
  return Object.fromEntries(sortedKeys(ops).map((id) => [id, ops[id]]));
}

function schemaAt(openapi, trail) {
  let node = openapi.components.schemas;
  for (const k of trail) {
    node = node?.[k];
    if (node === undefined) throw new Error(`schema path not found: ${trail.join('.')}`);
  }
  if (!node.properties) throw new Error(`schema has no properties: ${trail.join('.')}`);
  return node;
}

/**
 * Revision 7 A-21 (§2 step 4.5): each `enum` property of a mirrored schema, values in served order. Only schemas that
 * have one appear. An enum that is not a non-empty list of distinct strings throws. A `null` in the list is left out when the
 * property's own `type` allows null (it says "may be empty", and is no value to show), and throws otherwise. Served `default`s are not emitted:
 * the web app never preselects a served default (UX, `kind-preselection-ux.md`, step 4.5 D-1).
 */
function enumsOf(openapi) {
  const WIRE_ENUMS = {};
  for (const name of sortedKeys(MIRRORED)) {
    const props = schemaAt(openapi, MIRRORED[name]).properties;
    for (const prop of sortedKeys(props)) {
      const p = props[prop];
      if (p.enum === undefined) continue;
      const nullable = Array.isArray(p.type) && p.type.includes('null');
      const values = Array.isArray(p.enum) && nullable ? p.enum.filter((v) => v !== null) : p.enum;
      const ok = Array.isArray(values) && values.length > 0 && values.every((v) => typeof v === 'string') && new Set(values).size === values.length;
      if (!ok) throw new Error(`${name}.${prop}: enum must be a non-empty list of distinct strings`);
      (WIRE_ENUMS[name] ??= {})[prop] = [...values];
    }
  }
  return WIRE_ENUMS;
}

/**
 * List operation → the resource its file is asked for under. Each entry's gate must be its list's own: a file never needs
 * less than the page it's made from.
 */
function exportsOf(surface, operations) {
  for (const r of NOT_EXPORTED) if (!surface.export[r]) throw new Error(`not in the contract's exports: ${r}`);
  const EXPORTS = {};
  for (const resource of sortedKeys(surface.export)) {
    if (NOT_EXPORTED.includes(resource)) continue;
    const { list, permission } = surface.export[resource];
    const op = operations[list];
    if (!op) throw new Error(`export ${resource} names a list the contract doesn't have: ${list}`);
    if (EXPORTS[list]) throw new Error(`two exports of one list: ${list}`);
    const codes = op.permission.codes ?? [];
    if (codes.length !== 1 || codes[0] !== permission) throw new Error(`export ${resource} and ${list} have different gates`);
    EXPORTS[list] = resource;
  }
  return Object.fromEntries(sortedKeys(EXPORTS).map((list) => [list, EXPORTS[list]]));
}

/** The plain data both modules print; exported so tests can check it without parsing TypeScript. */
export function surfaceData(inputs, clientOps = inputs.clientOps) {
  const { openapi, surface } = inputs;
  const OPERATIONS = operationsOf(openapi, surface);
  const PROXY_ALLOWLIST = Object.entries(OPERATIONS)
    .filter(([id, o]) => !o.template.startsWith(AUTH_PREFIX) && !HANDLER_OWNED.includes(id))
    .map(([, o]) => ({ method: o.method, template: o.template }))
    .sort((a, b) => (a.template === b.template ? a.method.localeCompare(b.method) : a.template < b.template ? -1 : 1));
  const CLIENT_OPERATIONS = {};
  for (const id of [...clientOps].sort()) {
    const o = OPERATIONS[id];
    if (!o) throw new Error(`wired operation not in the contract: ${id}`);
    if (o.template.startsWith(AUTH_PREFIX)) throw new Error(`an /auth/ operation never reaches the client: ${id}`);
    CLIENT_OPERATIONS[id] = o;
  }
  const BULK = Object.fromEntries(
    sortedKeys(surface.bulk.resources).map((r) => {
      const b = surface.bulk.resources[r];
      return [r, { list: b.list, delete: b.delete, restore: b.restore, permission: b.permission }];
    }),
  );
  const BULK_MAX_IDS = surface.bulk.max_ids;
  if (!Number.isInteger(BULK_MAX_IDS) || BULK_MAX_IDS < 1) throw new Error('bulk.max_ids must be a positive integer');
  const WIRE_FIELDS = Object.fromEntries(sortedKeys(MIRRORED).map((name) => [name, sortedKeys(schemaAt(openapi, MIRRORED[name]).properties)]));
  const WIRE_ENUMS = enumsOf(openapi);
  const EXPORTS = exportsOf(surface, OPERATIONS);
  return {
    server: { OPERATIONS, PROXY_ALLOWLIST, SOURCE_SHA256: inputs.sha256 },
    client: { CLIENT_OPERATIONS, BULK, BULK_MAX_IDS, EXPORTS, WIRE_FIELDS, WIRE_ENUMS },
  };
}

/** A value as TypeScript source: single-quoted strings, sorted object keys already applied by the caller. */
function ts(value, indent = '') {
  const next = `${indent}  `;
  if (value === null) return 'null';
  if (typeof value === 'string') return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    if (value.every((v) => typeof v !== 'object' || v === null)) return `[${value.map((v) => ts(v)).join(', ')}]`;
    return `[\n${value.map((v) => `${next}${ts(v, next)},`).join('\n')}\n${indent}]`;
  }
  const entries = Object.entries(value);
  if (entries.length === 0) return '{}';
  const key = (k) => (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(k) ? k : ts(k));
  return `{\n${entries.map(([k, v]) => `${next}${key(k)}: ${ts(v, next)},`).join('\n')}\n${indent}}`;
}

const OPERATION_TYPES = `export type SurfacePermission = { readonly kind: 'all_of'; readonly codes: readonly string[] } | { readonly kind: 'none' } | { readonly kind: 'derived' };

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
`;

/** Both module texts and the data behind them. `clientOps` overrides the committed wired list (tests only). */
export function generate(inputs, clientOps = inputs.clientOps) {
  const data = surfaceData(inputs, clientOps);
  const fileOperations = Object.entries(data.client.CLIENT_OPERATIONS)
    .filter(([, o]) => o.produces !== undefined)
    .map(([id]) => ts(id));
  const server = `// ${BANNER}
// Server only: read by src/lib/bff/server/surface.ts and nothing else (G-2). Imports nothing.

${OPERATION_TYPES}
export interface ProxyRoute {
  readonly method: SurfaceOperation['method'];
  readonly template: string;
}

/** Every operation in the contract, /api/v1/auth/* included: apiUrl() validates against this. */
export const OPERATIONS: Readonly<Record<string, SurfaceOperation>> = ${ts(data.server.OPERATIONS)};

/** Every /api/v1/ operation except /api/v1/auth/* and the ones a named handler owns: what the proxy may forward. */
export const PROXY_ALLOWLIST: readonly ProxyRoute[] = ${ts(data.server.PROXY_ALLOWLIST)};

/** The sha256 of each contract input this module was generated from. */
export const SOURCE_SHA256: Readonly<Record<string, string>> = ${ts(data.server.SOURCE_SHA256)};
`;
  const client = `// ${BANNER}
// Client projection: read by src/lib/bff/surface.ts and nothing else (G-2). Imports nothing. Holds only the operations
// listed in scripts/api-surface.client-ops.json; no sign-in or reset (auth) template reaches the browser.

${OPERATION_TYPES}
export interface BulkResource {
  readonly list: string;
  readonly delete: string;
  readonly restore: string;
  /** The one code the bulk gate checks for this resource. */
  readonly permission: string;
}

/** The wired operations only. */
export const CLIENT_OPERATIONS: Readonly<Record<string, SurfaceOperation>> = ${ts(data.client.CLIENT_OPERATIONS)};

/** The resources that can be archived or restored in bulk. */
export const BULK: Readonly<Record<string, BulkResource>> = ${ts(data.client.BULK)};

/** The most ids one bulk request may carry. */
export const BULK_MAX_IDS: number = ${ts(data.client.BULK_MAX_IDS)};

/** List operation → the resource its file is asked for under. */
export const EXPORTS = ${ts(data.client.EXPORTS)} as const satisfies Readonly<Record<string, string>>;

/** The wired operations that answer with a file. */
export type FileOperationId = ${fileOperations.join(' | ') || 'never'};

/** Sorted served property names of each schema a hand-written lib/api type mirrors (checked by test C-1). */
export const WIRE_FIELDS: Readonly<Record<string, readonly string[]>> = ${ts(data.client.WIRE_FIELDS)};

/** Each served \`enum\` of a mirrored schema's property, in served order (Revision 7 A-21). */
export const WIRE_ENUMS: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = ${ts(data.client.WIRE_ENUMS)};
`;
  return { server, client, serverData: data.server, clientData: data.client };
}
