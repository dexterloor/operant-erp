<?php

declare(strict_types=1);

namespace App\Tests\Architecture;

use App\Modules\Ai\ApiResource\State\AskAssistantProcessor;
use App\Modules\Ai\Application\Ask;
use App\Modules\Inventory\Application\ItemWriter;
use App\Modules\Purchasing\Application\GoodsReceiptWriter;
use App\Modules\Purchasing\Application\PurchaseOrderApproval;
use App\Modules\Purchasing\Application\PurchaseOrderDutySeparation;
use App\Modules\Purchasing\Application\PurchaseOrderExpectedDateChange;
use App\Modules\Purchasing\Application\PurchaseOrderWriter;
use App\Modules\Purchasing\Infrastructure\Entity\PurchaseOrder;
use App\Modules\Sales\Application\AdjustmentDecisionWriter;
use App\Modules\Sales\Application\CreditNoteWriter;
use App\Modules\Sales\Application\ExpectedInvoiceVersion;
use App\Modules\Sales\Application\FulfilmentWriter;
use App\Modules\Sales\Application\InvoiceIssuer;
use App\Modules\Sales\Application\SalesOrderWriter;
use App\Modules\Sales\Application\SalesReturnWriter;
use App\Modules\Sales\Infrastructure\Entity\SalesOrder;
use App\Modules\Suppliers\Application\SupplierProductWriter;
use App\SharedKernel\Display\FieldShape;
use PHPUnit\Framework\Attributes\Test;
use PHPUnit\Framework\TestCase;

/**
 * **BK-50 + BK-34** (`docs/session13/bk50-bk34-design.md`; `bk50-red.md` F-M4, F-L6): the sentences an order, a delivery,
 * a shipment, a return or a credit is refused with are written for the person who reads them.
 *
 * Two checks, and neither replaces the other:
 *
 *  - {@see self::everySentenceReadsAsWritten()} holds each sentence as a literal, `sprintf` templates included, so a typo
 *    or a swapped word is red. It does NOT prove which field or rule speaks the sentence: the HTTP tests do that, each
 *    with its own literal.
 *  - {@see self::noListedWriterSpeaksToADeveloper()} reads the string tokens of each listed writer and refuses the
 *    phrases the sentences were cleaned of, so a copied block cannot bring one back.
 *
 * **What the second check cannot see:** a phrase that reaches the writer through a constant in another file, or through a
 * `sprintf` argument. It reads this file's own strings and nothing else. It is a list of phrases that were wrong, not a
 * definition of plain words.
 *
 * *Mutation, run:* BK-50 M-7, M-8, M-18 (`docs/session13/bk50-build-progress.md`).
 */
final class RefusalSentencesTest extends TestCase
{
    /** Phrases that were in these writers' refusals and that no reader of a refusal can use. */
    private const FOR_DEVELOPERS = [
        'retry key', 'transitions', 'decimal string', 'has this id', 'names no row', 'No live ', 'newer line', 'ISO 4217',
        'Omit the field to mean now', 'The line at /lines', 'stored as', 'is already being processed', 'addresses are hers',
        'summed over this return', 'stock level can hold', 'different hand', 'Over-receipt',
    ];

    /** The credit and invoice writers keep "has this id" for ids only an API client can send (design §6), so fewer are refused. */
    private const FOR_DEVELOPERS_IN_CREDITS = ['decimal string', 'The line at /lines', 'Correct the order'];

    /** @return iterable<string, array{string, string}> label => the constant's value, the sentence */
    public static function sentences(): iterable
    {
        yield 'FieldShape::QUANTITY_SENTENCE' => [FieldShape::QUANTITY_SENTENCE, 'Enter a number greater than 0, for example 10 or 2.5. Use only digits and at most one decimal point, with 1 to 13 digits before the point and 1 to 6 after it.'];
        yield 'FieldShape::MONEY_SENTENCE' => [FieldShape::MONEY_SENTENCE, 'Enter 0 or a positive amount, for example 12.50. Use only digits and at most one decimal point, with 1 to 15 digits before the point and 1 to 4 after it.'];
        yield 'SupplierProductWriter::MOQ_SHAPE' => [SupplierProductWriter::MOQ_SHAPE, 'Enter a number greater than 0, for example 10 or 2.5. Use only digits and at most one decimal point, with 1 to 13 digits before the point and 1 to 6 after it.'];
        yield 'SupplierProductWriter::UNIT_COST_SHAPE' => [SupplierProductWriter::UNIT_COST_SHAPE, 'Enter 0 or a positive amount, for example 12.50. Use only digits and at most one decimal point, with 1 to 15 digits before the point and 1 to 4 after it.'];

        yield 'AskAssistantProcessor::BLANK' => [AskAssistantProcessor::BLANK, 'Type a question.'];
        yield 'AskAssistantProcessor::TOO_LONG' => [AskAssistantProcessor::TOO_LONG, 'A question can have at most 300 characters.'];
        yield 'AskAssistantProcessor::UNUSABLE' => [AskAssistantProcessor::UNUSABLE, "The question has a character that can't be used. Type it again."];
        yield 'Ask::NOT_INCLUDED' => [Ask::NOT_INCLUDED, "Ask isn't switched on for this workspace."];
        yield 'Ask::PERSON_DAY' => [Ask::PERSON_DAY, "You've asked %d questions today, which is the most for one person. You can ask again at 00:00 UTC."];
        yield 'Ask::WORKSPACE_DAY' => [Ask::WORKSPACE_DAY, 'This workspace has asked %d questions today, which is the most for one day. You can ask again at 00:00 UTC.'];
        yield 'Ask::ONE_AT_A_TIME' => [Ask::ONE_AT_A_TIME, "Your last question hasn't finished. Wait a minute, then ask again."];
        yield 'Ask::PERSON_MINUTE' => [Ask::PERSON_MINUTE, "You've asked %d questions in the last minute. Wait a minute, then ask again."];

        yield 'ItemWriter::HAS_OPEN_ORDERS' => [ItemWriter::HAS_OPEN_ORDERS, "This item still has %s, so it can't be deleted while it has any. Drafts count as open."];

        yield 'ExpectedInvoiceVersion::PAYMENT_NOT_RECORDED' => [ExpectedInvoiceVersion::PAYMENT_NOT_RECORDED, "This invoice has changed since you last checked it, so this request didn't record a payment. Check the invoice before you record one."];
        yield 'ExpectedInvoiceVersion::PAYMENT_NOT_REVERSED' => [ExpectedInvoiceVersion::PAYMENT_NOT_REVERSED, "This invoice has changed since you last checked it, so this request didn't reverse a payment. Check the invoice before you reverse one."];

        yield 'SalesOrder::CHANGED_SINCE_READ' => [SalesOrder::CHANGED_SINCE_READ, "This sales order has changed since you last checked it, so it hasn't been confirmed. Check it again before you confirm it."];
        yield 'SalesOrder::NO_LINES' => [SalesOrder::NO_LINES, "This sales order has no lines, so it can't be confirmed. It can be confirmed once it has at least one line."];
        yield 'SalesOrderWriter::NOT_A_DRAFT' => [SalesOrderWriter::NOT_A_DRAFT, "This sales order is no longer a draft, so it can't be changed."];
        yield 'SalesOrderWriter::DELETE_REFUSALS confirmed' => [SalesOrderWriter::DELETE_REFUSALS['confirmed'], "This sales order has been confirmed, so it can't be deleted. It can still be cancelled."];
        yield 'SalesOrderWriter::DELETE_REFUSALS partially_fulfilled' => [SalesOrderWriter::DELETE_REFUSALS['partially_fulfilled'], "This sales order has been partly shipped, so it can't be deleted. It can still be cancelled."];
        yield 'SalesOrderWriter::DELETE_REFUSALS fulfilled' => [SalesOrderWriter::DELETE_REFUSALS['fulfilled'], "This sales order has been shipped in full, so it can't be deleted."];
        yield 'SalesOrderWriter::DELETE_REFUSALS cancelled' => [SalesOrderWriter::DELETE_REFUSALS['cancelled'], "This sales order has been cancelled, so it can't be deleted."];
        yield 'SalesOrderWriter::CUSTOMER_UNKNOWN' => [SalesOrderWriter::CUSTOMER_UNKNOWN, "This customer is archived or isn't in this workspace, so it can't be chosen."];
        yield 'SalesOrderWriter::WAREHOUSE_UNKNOWN' => [SalesOrderWriter::WAREHOUSE_UNKNOWN, "This warehouse is archived or isn't in this workspace, so it can't be chosen."];
        yield 'SalesOrderWriter::ITEM_UNKNOWN' => [SalesOrderWriter::ITEM_UNKNOWN, "This item is archived or isn't in this workspace, so it can't go on a sales order."];
        yield 'SalesOrderWriter::CUSTOMER_OR_WAREHOUSE_UNKNOWN' => [SalesOrderWriter::CUSTOMER_OR_WAREHOUSE_UNKNOWN, "The customer or the warehouse chosen is archived or isn't in this workspace."];
        yield 'SalesOrderWriter::ADDRESS_UNKNOWN' => [SalesOrderWriter::ADDRESS_UNKNOWN, "This address isn't one of this customer's shipping addresses, so the order can't use it."];
        yield 'SalesOrderWriter::NEW_CUSTOMER_NEEDS_AN_ADDRESS' => [SalesOrderWriter::NEW_CUSTOMER_NEEDS_AN_ADDRESS, "Changing the customer needs a new shipping address too. Choose one of the new customer's shipping addresses."];
        yield 'SalesOrderWriter::CURRENCY_SHAPE' => [SalesOrderWriter::CURRENCY_SHAPE, 'Use the three-letter currency code, for example GBP.'];
        yield 'SalesOrderWriter::CURRENCY_UNKNOWN' => [SalesOrderWriter::CURRENCY_UNKNOWN, "This currency isn't supported yet."];
        yield 'SalesOrderWriter::TOTAL_OUT_OF_RANGE' => [SalesOrderWriter::TOTAL_OUT_OF_RANGE, "This line would make the order's total larger than an order can hold (15 digits before the decimal point). Lower the quantity or the unit price, or put some of it on another order."];
        yield 'SalesOrderWriter::KEY_SAVED_AT_THE_SAME_MOMENT' => [SalesOrderWriter::KEY_SAVED_AT_THE_SAME_MOMENT, 'Another request with the same Idempotency-Key was saved at the same moment, so nothing was saved from this one. Try again to get its result.'];
        yield 'SalesOrderWriter::QUANTITY_BELOW_SHIPPED' => [SalesOrderWriter::QUANTITY_BELOW_SHIPPED, "This line has already had %s shipped, so its quantity can't be lowered to %s."];
        yield 'SalesOrderWriter::RESTORE_LINE_ITS_NUMBER_TAKEN' => [SalesOrderWriter::RESTORE_LINE_ITS_NUMBER_TAKEN, "Another line on this order now has this line's number, so this line can't be restored. Delete that line first, or add this line again."];
        yield 'SalesOrderWriter::RESTORE_LINE_ITS_KEY_HELD' => [SalesOrderWriter::RESTORE_LINE_ITS_KEY_HELD, "Another line, on this order or another, was added with the same Idempotency-Key as this one, so this line can't be restored. If it's still needed, add it again with a new key."];
        yield 'SalesOrderWriter::RESTORE_WAREHOUSE_ARCHIVED' => [SalesOrderWriter::RESTORE_WAREHOUSE_ARCHIVED, "This order's warehouse is archived, so the order can't be restored. It can be restored once its warehouse is restored."];
        yield 'SalesOrderWriter::RESTORE_CUSTOMER_ARCHIVED' => [SalesOrderWriter::RESTORE_CUSTOMER_ARCHIVED, "This order's customer is archived, so the order can't be restored. It can be restored once its customer is restored."];
        yield 'SalesOrderWriter::RESTORE_ORDER_KEY_HELD' => [SalesOrderWriter::RESTORE_ORDER_KEY_HELD, "This order can't be restored, because another order was created with the same Idempotency-Key."];
        yield 'SalesOrderWriter::RESTORE_LINE_KEY_HELD' => [SalesOrderWriter::RESTORE_LINE_KEY_HELD, "This order can't be restored, because a line on another order was added with the same Idempotency-Key as one of this order's lines."];
        yield 'SalesOrderWriter::RESTORE_LINE_TOTAL_TOO_LARGE' => [SalesOrderWriter::RESTORE_LINE_TOTAL_TOO_LARGE, "Restoring this line would make the order's total larger than an order can hold, so it can't be restored. Lower or delete another line on this order first."];
        yield 'SalesOrderWriter::RESTORE_ITEMS_ARCHIVED' => [SalesOrderWriter::RESTORE_ITEMS_ARCHIVED, "One or more items on this order are archived, so the order can't be restored. Those items have to be restored first."];
        yield 'SalesOrderWriter::RESTORE_ONE_ITEM_ARCHIVED' => [SalesOrderWriter::RESTORE_ONE_ITEM_ARCHIVED, "Item %s on this order is archived, so the order can't be restored. That item has to be restored first."];
        yield 'SalesOrderWriter::RESTORE_SOME_ITEMS_ARCHIVED' => [SalesOrderWriter::RESTORE_SOME_ITEMS_ARCHIVED, "Items %s on this order are archived, so the order can't be restored. Those items have to be restored first."];
        yield 'SalesOrderWriter::RESTORE_MANY_ITEMS_ARCHIVED' => [SalesOrderWriter::RESTORE_MANY_ITEMS_ARCHIVED, "%d items on this order are archived, including %s, so the order can't be restored. Those items have to be restored first."];
        yield 'SalesOrderWriter::RESTORE_LINE_ITEM_ARCHIVED' => [SalesOrderWriter::RESTORE_LINE_ITEM_ARCHIVED, "This line's item is archived, so the line can't be restored. The item has to be restored first."];
        yield 'SalesOrderWriter::RESTORE_LINE_NAMED_ITEM_ARCHIVED' => [SalesOrderWriter::RESTORE_LINE_NAMED_ITEM_ARCHIVED, "This line's item, %s, is archived, so the line can't be restored. The item has to be restored first."];

        yield 'FulfilmentWriter::PICK_LOCATION_UNKNOWN' => [FulfilmentWriter::PICK_LOCATION_UNKNOWN, "This location isn't in this workspace, so stock can't be picked from it."];
        yield 'FulfilmentWriter::SHIPPED_IN_THE_FUTURE' => [FulfilmentWriter::SHIPPED_IN_THE_FUTURE, "The shipped date and time can't be in the future."];
        yield 'FulfilmentWriter::DUPLICATE_LINE' => [FulfilmentWriter::DUPLICATE_LINE, 'Line %d of this request already ships this order line from this location. Put the whole quantity on one line instead.'];

        yield 'SalesReturnWriter::WAREHOUSE_ARCHIVED' => [SalesReturnWriter::WAREHOUSE_ARCHIVED, "This order's warehouse is archived, so this return can't be recorded until the warehouse is restored."];
        yield 'SalesReturnWriter::RETURNED_QUANTITY_TOO_LARGE' => [SalesReturnWriter::RETURNED_QUANTITY_TOO_LARGE, "This item's quantity returned into this location, added up over this return, is more than the largest quantity that can be recorded."];
        yield 'SalesReturnWriter::SHIPPED_LINE_UNKNOWN' => [SalesReturnWriter::SHIPPED_LINE_UNKNOWN, "This line isn't on this shipment."];
        yield 'SalesReturnWriter::LOCATION_UNKNOWN' => [SalesReturnWriter::LOCATION_UNKNOWN, "This location isn't in this workspace, so it can't take the goods back."];
        yield 'SalesReturnWriter::RETURNED_IN_THE_FUTURE' => [SalesReturnWriter::RETURNED_IN_THE_FUTURE, "The returned date and time can't be in the future."];
        yield 'SalesReturnWriter::DUPLICATE_LINE' => [SalesReturnWriter::DUPLICATE_LINE, 'Line %d of this request already returns this shipped line. Put the whole quantity on one line, or record a second return for goods going to another location.'];
        yield 'SalesReturnWriter::ERROR_RETURNS_TO_ITS_LOCATION' => [SalesReturnWriter::ERROR_RETURNS_TO_ITS_LOCATION, 'A shipment recorded in error goes back to the location it was taken from. Line %d of this request left from a different location: use that location, or leave it out.'];
        yield 'SalesReturnWriter::PART_PAST_ITS_SHIPMENT' => [SalesReturnWriter::PART_PAST_ITS_SHIPMENT, 'Order line %d shipped from more than one location on this shipment, and line %d of this request returns only one of them. That part shipped %s and %s has already come back, so %s more cannot be returned against it.'];
        yield 'SalesReturnWriter::RETURN_ANOTHER_LOCATION' => [SalesReturnWriter::RETURN_ANOTHER_LOCATION, ' Goods from another location are still out. If these left from there, return them against its shipped line instead.'];

        yield 'InvoiceIssuer::TOTAL_BELOW_ZERO' => [InvoiceIssuer::TOTAL_BELOW_ZERO, "The lines of this shipment price to less than nothing, so no invoice can be issued for it. A price below zero can't be entered, so this order's data needs checking: ask your workspace administrator to look into it."];
        yield 'CreditNoteWriter::INVOICE_IS_PAID' => [CreditNoteWriter::INVOICE_IS_PAID, "This invoice has been paid, so it can't be credited."];
        yield 'CreditNoteWriter::DUPLICATE_LINE' => [CreditNoteWriter::DUPLICATE_LINE, 'Line %d of this request already credits this shipped line. Put the whole quantity on one line instead.'];
        yield 'CreditNoteWriter::PART_PAST_ITS_BILL' => [CreditNoteWriter::PART_PAST_ITS_BILL, 'Order line %d shipped from more than one location, and line %d of this request credits only one of them. That part was billed %s and %s of it has already been credited, so %s more cannot be credited against it.'];
        yield 'CreditNoteWriter::PART_IN_A_WAITING_RETURNS_ROOM' => [CreditNoteWriter::PART_IN_A_WAITING_RETURNS_ROOM, 'Order line %d shipped from more than one location, and line %d of this request credits only one of them. That part was billed %s; %s has been credited and %s came back on %s, still waiting. If the units you mean are the returned ones, credit the return instead. Otherwise adjust at most %s there, naming the return.'];
        yield 'CreditNoteWriter::PART_FULL_WHILE_A_RETURN_WAITS' => [CreditNoteWriter::PART_FULL_WHILE_A_RETURN_WAITS, 'Order line %d shipped from more than one location, and line %d of this request credits only one of them. Nothing on that part can be adjusted while %s waits; if these are the returned units, credit the return.'];
        yield 'CreditNoteWriter::PART_PAST_ITS_RETURN' => [CreditNoteWriter::PART_PAST_ITS_RETURN, 'This return brought back goods of order line %d that shipped from more than one location, and line %d of this request credits only one of them. There, %s came back and %s has already been credited%s, so %s more cannot be credited against it.'];
        yield 'CreditNoteWriter::CREDIT_ANOTHER_LOCATION' => [CreditNoteWriter::CREDIT_ANOTHER_LOCATION, ' Another location this order line shipped from still has room. If the units you mean left from there, credit its shipped line instead.'];
        yield 'CreditNoteWriter::AT_MOST_THERE' => [CreditNoteWriter::AT_MOST_THERE, ' At most %s can be credited there.'];
        yield 'CreditNoteWriter::NOTHING_MORE_THERE' => [CreditNoteWriter::NOTHING_MORE_THERE, ' Nothing more can be credited there.'];
        yield 'CreditNoteWriter::OWNER_CAN_CREDIT_ANOTHER_LOCATION' => [CreditNoteWriter::OWNER_CAN_CREDIT_ANOTHER_LOCATION, ' If none of the returned goods were credited before, an owner can credit more without a return, on a shipped line from another location.'];
        yield 'CreditNoteWriter::RETURN_HAS_UNITS_FROM_ANOTHER_LOCATION' => [CreditNoteWriter::RETURN_HAS_UNITS_FROM_ANOTHER_LOCATION, ' This return still has units to credit on that order line from another location.'];
        yield 'AdjustmentDecisionWriter::PAST_THE_CREDIT_LINE' => [AdjustmentDecisionWriter::PAST_THE_CREDIT_LINE, 'The line you chose on %s has %s units that are not yet matched to a return, so %s cannot be recorded as those units.'];
        yield 'AdjustmentDecisionWriter::REVERSAL_UNMASKS_A_CREDITED_RETURN' => [AdjustmentDecisionWriter::REVERSAL_UNMASKS_A_CREDITED_RETURN, "On order line %d, %s %s also credited for units that weren't matched to %s. Undoing this could pay for the same goods twice. If %s brought back different goods, name %s in acknowledged_return_ids to confirm. If you cannot, the total credited is not over; it may be short by up to %s units, and the product cannot repair that without paying twice."];

        yield 'PurchaseOrder::CHANGED_SINCE_READ' => [PurchaseOrder::CHANGED_SINCE_READ, "This purchase order has changed since you last checked it, so it hasn't been approved. Check it again before you approve it."];
        yield 'PurchaseOrder::NO_LINES' => [PurchaseOrder::NO_LINES, "This purchase order has no lines, so it can't be approved. It can be approved once it has at least one line."];
        yield 'PurchaseOrder::WAREHOUSE_ARCHIVED' => [PurchaseOrder::WAREHOUSE_ARCHIVED, "This order's warehouse has been archived, so the order can't be approved. It can be approved once the warehouse is restored or the order is moved to another warehouse, or the order can be deleted."];
        yield 'PurchaseOrder::SUPPLIER_ARCHIVED' => [PurchaseOrder::SUPPLIER_ARCHIVED, "This order's supplier has been archived, so the order can't be approved. It can be approved once the supplier is restored, or the order can be deleted."];
        yield 'PurchaseOrderApproval::ARCHIVED' => [PurchaseOrderApproval::ARCHIVED, "This purchase order is archived, so it can't be approved."];
        yield 'PurchaseOrderDutySeparation::MESSAGES approve' => [PurchaseOrderDutySeparation::MESSAGES['purchase_order.approve'], 'You raised this order. It needs a different approver.'];
        yield 'PurchaseOrderDutySeparation::MESSAGES cancel' => [PurchaseOrderDutySeparation::MESSAGES['purchase_order.cancel'], "You raised this order, so you can't cancel it yourself."];
        yield 'PurchaseOrderWriter::NOT_A_DRAFT' => [PurchaseOrderWriter::NOT_A_DRAFT, "This purchase order is no longer a draft, so it can't be changed."];
        yield 'PurchaseOrderWriter::EDIT_REFUSALS ordered' => [PurchaseOrderWriter::EDIT_REFUSALS['ordered'], 'This purchase order has been approved, so only its expected delivery can be changed.'];
        yield 'PurchaseOrderWriter::EDIT_REFUSALS partially_received' => [PurchaseOrderWriter::EDIT_REFUSALS['partially_received'], 'This purchase order has been approved, so only its expected delivery can be changed.'];
        yield 'PurchaseOrderExpectedDateChange::NOT_AWAITING_DELIVERY draft' => [PurchaseOrderExpectedDateChange::NOT_AWAITING_DELIVERY['draft'], "This purchase order hasn't been approved yet, so its expected delivery is changed on the draft."];
        yield 'PurchaseOrderExpectedDateChange::NOT_AWAITING_DELIVERY received' => [PurchaseOrderExpectedDateChange::NOT_AWAITING_DELIVERY['received'], "This purchase order has been received in full, so its expected delivery can't be changed."];
        yield 'PurchaseOrderExpectedDateChange::NOT_AWAITING_DELIVERY cancelled' => [PurchaseOrderExpectedDateChange::NOT_AWAITING_DELIVERY['cancelled'], "This purchase order has been cancelled, so its expected delivery can't be changed."];
        yield 'PurchaseOrderExpectedDateChange::CHANGED_SINCE_READ' => [PurchaseOrderExpectedDateChange::CHANGED_SINCE_READ, "This purchase order has changed since you last checked it, so its expected delivery hasn't been changed. Check it again before you change it."];
        yield 'PurchaseOrderWriter::DELETE_REFUSALS ordered' => [PurchaseOrderWriter::DELETE_REFUSALS['ordered'], "This purchase order has been approved, so it can't be deleted. It can still be cancelled."];
        yield 'PurchaseOrderWriter::DELETE_REFUSALS partially_received' => [PurchaseOrderWriter::DELETE_REFUSALS['partially_received'], "This purchase order has been partly received, so it can't be deleted. It can still be cancelled."];
        yield 'PurchaseOrderWriter::DELETE_REFUSALS received' => [PurchaseOrderWriter::DELETE_REFUSALS['received'], "This purchase order has been received in full, so it can't be deleted."];
        yield 'PurchaseOrderWriter::DELETE_REFUSALS cancelled' => [PurchaseOrderWriter::DELETE_REFUSALS['cancelled'], "This purchase order has been cancelled, so it can't be deleted."];
        yield 'PurchaseOrderWriter::SUPPLIER_UNKNOWN' => [PurchaseOrderWriter::SUPPLIER_UNKNOWN, "This supplier is archived or isn't in this workspace, so it can't be chosen."];
        yield 'PurchaseOrderWriter::WAREHOUSE_UNKNOWN' => [PurchaseOrderWriter::WAREHOUSE_UNKNOWN, "This warehouse is archived or isn't in this workspace, so it can't be chosen."];
        yield 'PurchaseOrderWriter::ITEM_UNKNOWN' => [PurchaseOrderWriter::ITEM_UNKNOWN, "This item is archived or isn't in this workspace, so it can't go on a purchase order."];
        yield 'PurchaseOrderWriter::SUPPLIER_OR_WAREHOUSE_UNKNOWN' => [PurchaseOrderWriter::SUPPLIER_OR_WAREHOUSE_UNKNOWN, "The supplier or the warehouse chosen is archived or isn't in this workspace."];
        yield 'PurchaseOrderWriter::SUPPLIER_DOES_NOT_LIST_THE_ITEM' => [PurchaseOrderWriter::SUPPLIER_DOES_NOT_LIST_THE_ITEM, "This order's supplier doesn't list %s in its catalogue, so it can't go on this order. It can be added once the item is in the supplier's catalogue."];
        yield 'PurchaseOrderWriter::CURRENCY_SHAPE' => [PurchaseOrderWriter::CURRENCY_SHAPE, 'Use the three-letter currency code, for example GBP.'];
        yield 'PurchaseOrderWriter::CURRENCY_UNKNOWN' => [PurchaseOrderWriter::CURRENCY_UNKNOWN, "This currency isn't supported yet."];
        yield 'PurchaseOrderWriter::TOTAL_OUT_OF_RANGE' => [PurchaseOrderWriter::TOTAL_OUT_OF_RANGE, "This line would make the order's total larger than an order can hold (15 digits before the decimal point). Lower the quantity or the unit cost, or put some of it on another order."];
        yield 'PurchaseOrderWriter::KEY_SAVED_AT_THE_SAME_MOMENT' => [PurchaseOrderWriter::KEY_SAVED_AT_THE_SAME_MOMENT, 'Another request with the same Idempotency-Key was saved at the same moment, so nothing was saved from this one. Try again to get its result.'];
        yield 'PurchaseOrderWriter::RESTORE_LINE_ITS_NUMBER_TAKEN' => [PurchaseOrderWriter::RESTORE_LINE_ITS_NUMBER_TAKEN, "Another line on this order now has this line's number, so this line can't be restored. Delete that line first, or add this line again."];
        yield 'PurchaseOrderWriter::RESTORE_LINE_ITS_KEY_HELD' => [PurchaseOrderWriter::RESTORE_LINE_ITS_KEY_HELD, "Another line, on this order or another, was added with the same Idempotency-Key as this one, so this line can't be restored. If it's still needed, add it again with a new key."];
        yield 'PurchaseOrderWriter::RESTORE_ORDER_KEY_HELD' => [PurchaseOrderWriter::RESTORE_ORDER_KEY_HELD, "This order can't be restored, because another order was created with the same Idempotency-Key."];
        yield 'PurchaseOrderWriter::RESTORE_LINE_KEY_HELD' => [PurchaseOrderWriter::RESTORE_LINE_KEY_HELD, "This order can't be restored, because a line on another order was added with the same Idempotency-Key as one of this order's lines."];
        yield 'PurchaseOrderWriter::RESTORE_ITEMS_ARCHIVED' => [PurchaseOrderWriter::RESTORE_ITEMS_ARCHIVED, "One or more items on this order are archived, so the order can't be restored. Those items have to be restored first."];
        yield 'PurchaseOrderWriter::RESTORE_ONE_ITEM_ARCHIVED' => [PurchaseOrderWriter::RESTORE_ONE_ITEM_ARCHIVED, "Item %s on this order is archived, so the order can't be restored. That item has to be restored first."];
        yield 'PurchaseOrderWriter::RESTORE_SOME_ITEMS_ARCHIVED' => [PurchaseOrderWriter::RESTORE_SOME_ITEMS_ARCHIVED, "Items %s on this order are archived, so the order can't be restored. Those items have to be restored first."];
        yield 'PurchaseOrderWriter::RESTORE_MANY_ITEMS_ARCHIVED' => [PurchaseOrderWriter::RESTORE_MANY_ITEMS_ARCHIVED, "%d items on this order are archived, including %s, so the order can't be restored. Those items have to be restored first."];
        yield 'PurchaseOrderWriter::RESTORE_LINE_ITEM_ARCHIVED' => [PurchaseOrderWriter::RESTORE_LINE_ITEM_ARCHIVED, "This line's item is archived, so the line can't be restored. The item has to be restored first."];
        yield 'PurchaseOrderWriter::RESTORE_LINE_NAMED_ITEM_ARCHIVED' => [PurchaseOrderWriter::RESTORE_LINE_NAMED_ITEM_ARCHIVED, "This line's item, %s, is archived, so the line can't be restored. The item has to be restored first."];

        yield 'GoodsReceiptWriter::OVER_RECEIVED' => [GoodsReceiptWriter::OVER_RECEIVED, 'Order line %d would reach %s received of %s ordered. Receiving more than was ordered is not accepted.'];
        yield 'GoodsReceiptWriter::LOCATION_UNKNOWN' => [GoodsReceiptWriter::LOCATION_UNKNOWN, "This location isn't in this workspace, so it can't take goods."];
        yield 'GoodsReceiptWriter::RECEIVED_IN_THE_FUTURE' => [GoodsReceiptWriter::RECEIVED_IN_THE_FUTURE, "The received date and time can't be in the future."];
        yield 'GoodsReceiptWriter::DUPLICATE_LINE' => [GoodsReceiptWriter::DUPLICATE_LINE, 'Line %d of this request already receives this order line into this location. Put the whole quantity on one line instead.'];
    }

    #[Test]
    public function everySentenceReadsAsWritten(): void
    {
        $actual = [];
        $expected = [];
        foreach (self::sentences() as $label => [$value, $sentence]) {
            self::assertArrayNotHasKey($label, $actual, $label.' is listed twice.');
            $actual[$label] = $value;
            $expected[$label] = $sentence;
        }

        self::assertSame($expected, $actual);
    }

    /** @return iterable<string, array{class-string, list<string>}> */
    public static function writers(): iterable
    {
        yield 'PurchaseOrderWriter' => [PurchaseOrderWriter::class, self::FOR_DEVELOPERS];
        yield 'GoodsReceiptWriter' => [GoodsReceiptWriter::class, self::FOR_DEVELOPERS];
        yield 'PurchaseOrderDutySeparation' => [PurchaseOrderDutySeparation::class, self::FOR_DEVELOPERS];
        yield 'PurchaseOrderExpectedDateChange' => [PurchaseOrderExpectedDateChange::class, self::FOR_DEVELOPERS];
        yield 'SalesOrderWriter' => [SalesOrderWriter::class, self::FOR_DEVELOPERS];
        yield 'FulfilmentWriter' => [FulfilmentWriter::class, self::FOR_DEVELOPERS];
        yield 'SalesReturnWriter' => [SalesReturnWriter::class, self::FOR_DEVELOPERS];
        yield 'CreditNoteWriter' => [CreditNoteWriter::class, self::FOR_DEVELOPERS_IN_CREDITS];
        yield 'AdjustmentDecisionWriter' => [AdjustmentDecisionWriter::class, self::FOR_DEVELOPERS_IN_CREDITS];
        yield 'InvoiceIssuer' => [InvoiceIssuer::class, self::FOR_DEVELOPERS_IN_CREDITS];
    }

    #[Test]
    public function noListedWriterSpeaksToADeveloper(): void
    {
        // Positive control: the scan sees a phrase in a plain string, in an interpolated one and in a heredoc, and not in a comment.
        $planted = "<?php\n// names no row\n\$a = 'No live customer';\n\$b = \"\$a newer line\";\n\$c = <<<T\nholds its retry key\nT;\n";
        self::assertSame(['line 3: No live ', 'line 4: newer line', 'line 6: retry key'], self::spokenToADeveloper($planted, self::FOR_DEVELOPERS)['found']);

        $found = [];
        foreach (self::writers() as $writer => [$class, $phrases]) {
            $scan = self::spokenToADeveloper((string) file_get_contents((string) (new \ReflectionClass($class))->getFileName()), $phrases);
            self::assertGreaterThan(5, $scan['strings'], $writer.' yields almost no strings: the scan reads nothing.');
            foreach ($scan['found'] as $hit) {
                $found[] = $writer.' '.$hit;
            }
        }

        self::assertSame([], $found, 'A refusal speaks to a developer again. Say what the person can do, in a public constant pinned above.');
    }

    /**
     * @param list<string> $phrases
     *
     * @return array{strings: int, found: list<string>}
     */
    private static function spokenToADeveloper(string $source, array $phrases): array
    {
        $strings = 0;
        $found = [];
        foreach (token_get_all($source) as $token) {
            if (!\is_array($token) || !\in_array($token[0], [\T_CONSTANT_ENCAPSED_STRING, \T_ENCAPSED_AND_WHITESPACE], true)) {
                continue;
            }
            ++$strings;
            foreach ($phrases as $phrase) {
                if (str_contains($token[1], $phrase)) {
                    $found[] = \sprintf('line %d: %s', $token[2], $phrase);
                }
            }
        }

        return ['strings' => $strings, 'found' => $found];
    }
}
