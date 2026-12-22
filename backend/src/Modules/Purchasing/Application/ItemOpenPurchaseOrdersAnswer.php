<?php

declare(strict_types=1);

namespace App\Modules\Purchasing\Application;

use App\Modules\Inventory\Application\Port\Purchasing\ItemOpenPurchaseOrders;
use App\Modules\Inventory\Application\Port\Purchasing\OpenPurchaseOrders;
use Doctrine\ORM\EntityManagerInterface;

/**
 * **Purchasing's answer to {@see ItemOpenPurchaseOrders}** (BK-62): the live `purchase_order` rows in an open status
 * with a live line that names the item and still has some of it to receive. The open statuses are {@see
 * WarehouseOpenPurchaseOrdersCount::OPEN_STATUSES}, the module's one list, bound from the entity's constants (API-15).
 * One statement, inside the caller's transaction; it reads only Purchasing's tables (A-2), and RLS bounds it to the
 * workspace. **It locks nothing** (W-5, the item row amendment).
 *
 * **By line, not by order** (`PO` TO CONFIRM): a line received in full can move no more of the item, so it does not
 * count even while the rest of its order is open. Either item index can serve it, `purchase_order_line_tenant_item_idx`
 * (live lines) or `purchase_order_line_tenant_item_all_idx` (every line); the plan is measured, not assumed (`DATA`).
 */
final readonly class ItemOpenPurchaseOrdersAnswer implements ItemOpenPurchaseOrders
{
    /**
     * Public so a test reads the statement it pins, never a transcription. The window count is taken before `LIMIT`, so it
     * counts every matching order; `EXISTS` counts an order once however many of its lines match. No row means zero.
     */
    public const OPEN = <<<'SQL'
        SELECT po.order_number, count(*) OVER () AS open_orders
          FROM purchase_order po
         WHERE po.deleted_at IS NULL AND po.status = ANY(?::text[])
           AND EXISTS (SELECT 1 FROM purchase_order_line pol
                        WHERE pol.tenant_id = po.tenant_id AND pol.purchase_order_id = po.id
                          AND pol.inventory_item_id = ?::uuid AND pol.deleted_at IS NULL
                          AND pol.quantity_received < pol.quantity_ordered)
         ORDER BY po.order_number LIMIT 3
        SQL;

    /** `SupplierOpenPurchaseOrders::TENANT_GUC`'s reason: the answer FAILS OPEN. Public so the refusal tests name it. */
    public const TENANT_GUC = "SELECT NULLIF(current_setting('app.tenant_id', true), '')";

    public function openOrdersInside(EntityManagerInterface $em, string $itemId): OpenPurchaseOrders
    {
        self::refuseOutsideATenancyTransaction($em, 'ItemOpenPurchaseOrders');

        $rows = $em->getConnection()->fetchAllAssociative(self::OPEN, ['{'.implode(',', WarehouseOpenPurchaseOrdersCount::OPEN_STATUSES).'}', $itemId]);

        return new OpenPurchaseOrders(
            count: (int) ($rows[0]['open_orders'] ?? 0),
            firstNumbers: array_map(static fn (array $row): string => (string) $row['order_number'], $rows),
        );
    }

    /** The party ports' guard, copied (each module answers for itself; A-2): nesting level 0, then an empty tenant setting. */
    private static function refuseOutsideATenancyTransaction(EntityManagerInterface $em, string $port): void
    {
        // Through the EntityManager, never a typed `Connection` (A-10; the caller's own connection, S-7(b)).
        $connection = $em->getConnection();
        if (0 === $connection->getTransactionNestingLevel()) {
            throw new \LogicException($port.' needs the caller\'s open tenancy transaction: outside one, RLS hides every row and the answer is zero, which lets an item an open order still needs be deleted.');
        }
        $tenant = $connection->fetchOne(self::TENANT_GUC);
        if (null === $tenant || false === $tenant) {
            throw new \LogicException($port.' was called in a transaction with no tenant set: RLS would hide every row and the answer would be zero, which lets an item an open order still needs be deleted.');
        }
    }
}
