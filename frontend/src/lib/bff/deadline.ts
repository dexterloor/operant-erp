// Per-action time limits (b3b-design.md §6.2 rule R-2 item 2; L-8): one deadline signal per user action, covering its
// request(s) and its re-read. Each figure lives here and nowhere else. A request aborted by its deadline resolves
// `unreachable`, which the surfaces render as R1-1 ("We can't tell whether…"): an aborted request may have committed.

export const ACTION_DEADLINES_MS = {
  /** Delete / Restore person, Save name and Switch off / on account: the request, and the re-read it may need. */
  personAction: 30_000,
  /**
   * Add a person: the request alone (the page navigates to the new person, which reads them). The server derives the
   * password seal's key material outside its transaction, so this is slower than a plain insert (add-person-design.md D-6).
   */
  personCreate: 30_000,
  /** Confirm / Reject / Withdraw, request + re-read. */
  proposalAction: 30_000,
  /** Checklist save, request + re-read. */
  checklistSave: 30_000,
  /** Create role: the request alone (the page goes to the new role, which reads it). */
  roleCreate: 30_000,
  /** Restore role: the request + the re-read after an already-restored answer. */
  roleRestore: 30_000,
  /** Delete role: the request + the GetRole re-read (the page turns deleted). */
  roleDelete: 30_000,
  /** Save a role's name and description: the request + the GetRole re-read. */
  roleDetailsSave: 30_000,
  /** Save roles: every request + the re-read. */
  saveRoles: 60_000,
  /** Save a warehouse: the request + the GetWarehouse re-read. */
  warehouseSave: 30_000,
  /** Restore a warehouse: the request + the GetWarehouse re-read. */
  warehouseRestore: 30_000,
  /** Create a warehouse: the request alone (the page navigates to the new warehouse, which reads it). */
  warehouseCreate: 30_000,
  /** Add a location: the request alone (the section re-reads its view after the dialog closes). */
  locationCreate: 30_000,
  /** Save a location's code and/or kind: the request alone (the section re-reads its view after the dialog closes). */
  locationSave: 30_000,
  /** Restore a location: the request alone (the section re-reads its view after). */
  locationRestore: 30_000,
  /** Delete a warehouse: the request + the GetWarehouse re-read (the page turns archived, §2 step 4.6). */
  warehouseDelete: 30_000,
  /** Delete a location: the request alone (the section re-reads its view after the dialog closes). */
  locationDelete: 30_000,
  /** Save an item: the request + the GetItem re-read (also after a refusal, to see whether the page was stale). */
  itemSave: 30_000,
  /** Restore an item: the request + the GetItem re-read. */
  itemRestore: 30_000,
  /** Delete an item: the request + the GetItem re-read (the page turns archived; items I-3). */
  itemDelete: 30_000,
  /** Create an item: the request alone (the page navigates to the new item, which reads it). */
  itemCreate: 30_000,
  /** Save a supplier: the request + the GetSupplier re-read (also after a refusal, to see whether the page was stale). */
  supplierSave: 30_000,
  /** Restore a supplier: the request + the GetSupplier re-read. */
  supplierRestore: 30_000,
  /** Delete a supplier (S-7): the request + the GetSupplier re-read (the page turns archived). */
  supplierDelete: 30_000,
  /** Create a supplier: the request alone (the page navigates to the new supplier, which reads it). */
  supplierCreate: 30_000,
  /**
   * Save a customer (Customers C-2a): the request + the GetCustomer re-read (also after a refusal without field
   * violations, to see whether the page was stale).
   */
  customerSave: 30_000,
  /**
   * Restore a customer (Customers C-2b): the request + the GetCustomer re-read; a shared-name refusal and its one
   * confirmed resend (R13-1) are two separate calls, each under its own deadline.
   */
  customerRestore: 30_000,
  /**
   * Create a customer (Customers C-3): the request alone (the page navigates to the new customer, which reads it); a
   * shared-name refusal and its one confirmed **Create anyway** resend are two separate calls, each under its own deadline.
   */
  customerCreate: 30_000,
  /**
   * Delete a customer (Customers C-6): the request + the GetCustomer re-read (the page turns archived, or reads it live
   * again when it was restored in between).
   */
  customerDelete: 30_000,
  /**
   * Add a customer contact (Customers C-4a): the request + the GetCustomer re-read after a refusal without field
   * violations (to see whether the customer was archived meanwhile). The section re-reads its contacts after the dialog
   * closes, under `reread`.
   */
  contactCreate: 30_000,
  /** Save a customer contact (Customers C-4a): the request + the GetCustomer re-read after a refusal, as for `contactCreate`. */
  contactSave: 30_000,
  /**
   * Remove a customer contact (Customers C-4b): the request + the GetCustomer re-read after a refusal (to see whether the
   * customer was archived meanwhile). The section re-reads its contacts after the dialog closes, under `reread`.
   */
  contactDelete: 30_000,
  /**
   * Add a customer address (Customers C-5a): the request + the GetCustomer re-read after a refusal without field
   * violations (to see whether the customer was archived meanwhile). The section re-reads its addresses after the dialog
   * closes, under `reread`.
   */
  addressCreate: 30_000,
  /** Save a customer address (Customers C-5a): the request + the GetCustomer re-read after a refusal, as for `addressCreate`. */
  addressSave: 30_000,
  /**
   * Remove a customer address (Customers C-5b): the request + the GetCustomer re-read after a refusal (to see whether the
   * customer was archived meanwhile). The section re-reads its addresses after the dialog closes, under `reread`.
   */
  addressDelete: 30_000,
  /**
   * Save a supplier catalogue entry: the request + the GetSupplier re-read after a refusal (to see whether the supplier
   * was archived meanwhile). The section re-reads its catalogue after the dialog closes, under its own deadline.
   */
  entrySave: 30_000,
  /**
   * Add a supplier catalogue entry (S-5): the request + the GetSupplier re-read after a refusal, as for `entrySave`. The
   * item choice list's reads and the section's re-read run under `reread`.
   */
  entryCreate: 30_000,
  /**
   * Remove a supplier catalogue entry (S-6): the request + the GetSupplier re-read after a refusal, as for `entrySave`.
   * The section re-reads its catalogue after the dialog closes, under `reread`.
   */
  entryDelete: 30_000,
  /**
   * Restore a deleted purchase-order draft (PO-2): the request + the GetPurchaseOrder re-read, and, for a
   * ListPurchaseOrderLines holder, the order's live lines (they came back with it).
   */
  orderRestore: 30_000,
  /** Create a purchase-order draft (PO-3): the request alone (the page navigates to the new order, which reads it). */
  orderCreate: 30_000,
  /**
   * Save a draft purchase order's header (PO-4a): the request + the GetPurchaseOrder re-read (also after a refusal, to see
   * whether the page was stale).
   */
  orderSave: 30_000,
  /** Add a line to a draft purchase order (PO-5): the request + the GetPurchaseOrder and lines re-read. */
  lineCreate: 30_000,
  /** Delete a draft purchase order's line (PO-5): the request + the GetPurchaseOrder and lines re-read. */
  lineDelete: 30_000,
  /**
   * Delete a draft purchase order (PO-6): the request + the GetPurchaseOrder re-read (and, when it reads live — restored in
   * between — its lines); also the re-read after P9's rule, to say what the order is now. The page's re-read after the
   * dialog closes runs under `reread`.
   */
  orderDelete: 30_000,
  /**
   * Cancel an ordered or partly received purchase order (PO-7): the request + the GetPurchaseOrder and lines re-read; also
   * the re-read after C2's status refusal, to say what the order is now. The page's re-read after the dialog closes runs
   * under `reread`.
   */
  orderCancel: 30_000,
  /** Change the expected delivery of an ordered or partly received purchase order: the request + the GetPurchaseOrder and lines re-read, also after it was refused as changed. */
  orderExpectedDate: 30_000,
  /**
   * Approve a draft purchase order (PO-8): the request + the GetPurchaseOrder and lines re-read; also the re-read after A2's
   * status refusal, to say what the order is now. The page's re-read after the dialog closes runs under `reread`.
   */
  orderApprove: 30_000,
  /**
   * Restore a deleted line of a draft purchase order (PO-9): the request + the GetPurchaseOrder, lines and deleted lines
   * re-read; also that re-read after a refusal, to see whether the line came back elsewhere or the page was stale.
   */
  lineRestore: 30_000,
  /**
   * Save a line of a draft purchase order (PO-4b): the PATCH + the GetPurchaseOrder, lines and (shown) deleted lines re-read
   * (BK-40); also that re-read after a refusal or a 404, to see whether the line or the page was stale.
   */
  /** GR-2: Record receipt — the request + the GetPurchaseOrder re-read (the arrival sentence's status) or, after a refusal, the order + lines + locations re-read. */
  receiptCreate: 30_000,
  lineSave: 30_000,
  /** Ship from the pick list (sales S-1b): the request + the pick list re-read after it (after a 201 and after a refusal). */
  fulfilmentCreate: 30_000,
  /** Create sales order (sales S-3): the request alone; the new order's page reads after the navigation. */
  salesOrderCreate: 30_000,
  /**
   * Save a draft sales order's header (sales S-4a): the request + the GetSalesOrder re-read and, for a ListSalesOrderLines
   * holder, its lines (also after a 409).
   */
  salesOrderSave: 30_000,
  /** Add line on a draft sales order (sales S-4b1): the request + the GetSalesOrder re-read and its lines (also after a 409). */
  salesLineCreate: 30_000,
  /** Save line on a draft sales order (sales S-4b1): the PATCH + the GetSalesOrder, lines and (shown) deleted lines re-read (BK-66), also after a 409. */
  salesLineSave: 30_000,
  salesLineDelete: 30_000,
  salesLineRestore: 30_000,
  /**
   * Cancel a confirmed or partly shipped sales order (sales S-5b): the request + the GetSalesOrder re-read and, for a
   * ListSalesOrderLines holder, its lines; also that re-read after the status guard's or the archived rule's refusal, to
   * say what the order is now. The page's re-read after the dialog closes runs under `reread`.
   */
  salesOrderCancel: 30_000,
  /**
   * Confirm a draft sales order (sales S-5a): the request + the GetSalesOrder re-read and, for a ListSalesOrderLines holder,
   * its lines; also that re-read after the status guard's or the archived rule's refusal, to say what the order is now. The
   * page's re-read after the dialog closes runs under `reread`.
   */
  salesOrderConfirm: 30_000,
  /**
   * Restore a deleted draft sales order (sales S-6a): the request + the GetSalesOrder re-read and, for a ListSalesOrderLines
   * holder, its lines (and a live draft's deleted lines for a Restore line holder); also that re-read after a refusal, to
   * say whether the order is live now. The editor's two choice reads after a restore run under `reread`.
   */
  salesOrderRestore: 30_000,
  /**
   * Delete a draft sales order (sales S-6b): the request + the GetSalesOrder re-read (a live draft's lines and
   * deleted lines when it reads live); also that re-read after the stale refusals. The page's re-read after the dialog
   * closes runs under `reread`.
   */
  salesOrderDelete: 30_000,
  /**
   * Issue an invoice from a shipment (Invoices F-2b, D-6): the request + the shipment's invoices re-read (first page) after an
   * already-invoiced refusal or a lost answer, for a viewer who may list them.
   */
  invoiceIssue: 30_000,
  /** Record payment (Invoices F-2c): `PayInvoice` and its one `GetInvoice` re-read. */
  invoicePay: 30_000,
  /** Reverse payment (Invoices F-2c): `ReverseInvoicePayment` and its one `GetInvoice` re-read. */
  invoiceReverse: 30_000,
  /**
   * Void an unpaid or overdue invoice (Invoices F-2d, D-8): the request + the GetInvoice re-read; also that re-read after the
   * status guard's refusal, to say what the invoice is now. The page's re-read after the dialog closes runs under `reread`.
   */
  invoiceVoid: 30_000,
  /**
   * Record a return from a shipment (Credit family F-3b, D-8 as replaced by R-5): `fulfilmentCreate`'s value (a resend waits at
   * the order lock); the request + the shipment's first page of returns re-read after an `idempotency-key-conflict`.
   */
  salesReturnCreate: 30_000,
  /**
   * Issue a credit note for a return (Credit family F-3d, R-6): the request + this return's first page of credit notes re-read
   * after an `idempotency-key-conflict` or a lost answer, for a viewer who may list them.
   */
  creditNoteIssue: 30_000,
  /** Credit an invoice without a return: the request alone. The page reads the lines before it, and what it needs after it, under `reread`. */
  adjustmentCredit: 30_000,
  /** Record or undo a decision on a return: the request alone; the page reads the return again under `reread`. */
  adjustmentDecision: 30_000,
  /** Record count (stock ST-3a-1): the request alone; the page reads its rows again after the form closes. */
  stockCount: 30_000,
  /** Move (stock ST-3c-1): the request alone; the page reads its rows again after the dialog closes. */
  stockMove: 30_000,
  /** Save display name (workspace settings): the request alone; the page refreshes itself after it. */
  settingsSave: 30_000,
  /**
   * Export a list to a file: the request alone. Above the BFF's own 60 s for a file, so a slow one ends with the BFF's
   * answer and not with the browser's.
   */
  listExport: 65_000,
  /**
   * Ask a question: the request alone. Above the 30 s the BFF gives this operation, so a slow answer ends with the BFF's and
   * not with the browser's. It is passed as the request's own limit (`CallOptions.limitMs`), not as a deadline beside it.
   */
  ask: 35_000,
  /** A bulk run (its re-read is outside the busy dialog, A-5). */
  bulkRun: 30_000,
  /** A re-read started by a button (Load roles again, the pager). */
  reread: 30_000,
} as const;

export interface Deadline {
  readonly signal: AbortSignal;
  /** Clears the timer; the signal is never aborted afterwards. */
  cancel(): void;
}

export function startDeadline(ms: number): Deadline {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return { signal: controller.signal, cancel: () => clearTimeout(timer) };
}
