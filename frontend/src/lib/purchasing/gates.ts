// The operations a new purchase order needs, by name. Their codes come from the contract (`viewerMay`). Here, not in a route
// folder: Overview's page asks the same question before it offers a link (b4-architecture.md Revision 43), and a second copy of
// either list would let a link lead to ST-4b.

/**
 * PO-3: the operations `/purchase-orders/new` needs beyond GetPurchaseOrder, in the order they are checked — creating, and
 * the two reads its choices need (plan §2.4: without either, ST-4b, never an empty choice). The list offers its create
 * links only to a viewer who holds all of them (and GetPurchaseOrder), so a link never leads to ST-4b.
 */
export const NEW_ORDER_GATES = ['CreatePurchaseOrder', 'ListSuppliers', 'ListWarehouses'] as const;

/** What the same page needs as well when it starts from a supplier's reorder suggestions (`?reorder_from=`), in the order they are checked. */
export const REORDER_ORDER_GATES = ['ListReorderSuggestions', 'GetSupplier'] as const;
